import Lean
import ProofZoom.Types
import ProofZoom.Plumbing
import Lean.Meta.Instances
import Lean.Util.CollectAxioms

open Lean

namespace ProofZoom

/-- Location and type information for a declaration, before JSON encoding. -/
structure RawNode where
  name            : Name
  info            : ConstantInfo
  role            : String
  declarationKind : String
  module          : String
  isProjectLocal  : Bool
  source?         : Option SourceSpan
  isPlumbing      : Bool := false
  deriving Inhabited

structure RawEdge where
  fromName : Name
  toName   : Name
  kind     : String
  deriving BEq, Inhabited

structure RawGraph where
  target : Name
  nodes  : Array RawNode
  edges  : Array RawEdge

private structure BuildState where
  visited : NameSet := {}
  nodes   : Array RawNode := #[]
  edges   : Array RawEdge := #[]

private def moduleNameOf? (env : Environment) (name : Name) : Option Name :=
  match env.getModuleIdxFor? name with
  | some idx => env.header.moduleNames[idx]?
  | none => none

private def declarationKindOf (info : ConstantInfo) : String :=
  match info with
  | .axiomInfo _ => "axiom"
  | .defnInfo _ => "definition"
  | .thmInfo _ => "theorem"
  | .opaqueInfo _ => "opaque"
  | .quotInfo _ => "quotient"
  | .inductInfo _ => "inductive"
  | .ctorInfo _ => "constructor"
  | .recInfo _ => "recursor"

private def isProjectLocal (env : Environment) (projectModules : NameSet) (name : Name) : Bool :=
  match moduleNameOf? env name with
  | some m => projectModules.contains m
  | none => false

private def classifyRole (env : Environment) (projectModules : NameSet)
    (target : Name) (info : ConstantInfo) : String :=
  let name := info.name
  if name == ``sorryAx then
    "sorry"
  else
    let isLocalDecl := isProjectLocal env projectModules name
    match info with
    | .axiomInfo _ => "axiom"
    | .thmInfo _ =>
      if isLocalDecl then
        if name == target then "theorem" else "lemma"
      else
        "external"
    | .defnInfo _ =>
      if isLocalDecl then
        if Lean.Meta.isInstanceCore env name then "instance" else "def"
      else
        "external"
    | .inductInfo _ => if isLocalDecl then "inductive" else "external"
    | .ctorInfo _ => if isLocalDecl then "inductive" else "external"
    | .recInfo _ => if isLocalDecl then "inductive" else "external"
    | .opaqueInfo _ => if isLocalDecl then "def" else "external"
    | .quotInfo _ => "external"

private def findDeclarationRange? (env : Environment) (name : Name) :
    Option Lean.DeclarationRange :=
  match Lean.declRangeExt.find? env name (level := .private) with
  | some ranges => some ranges.range
  | none => (Lean.declRangeExt.find? env name (level := .server)).map (·.range)

private def sourceSpan? (env : Environment) (moduleFiles : NameMap String)
    (name : Name) : Option SourceSpan := do
  let modName ← moduleNameOf? env name
  let file ← moduleFiles.find? modName
  let r ← findDeclarationRange? env name
  return {
    file := file
    startLine := r.pos.line
    startColumn := r.pos.column
    endLine := r.endPos.line
    endColumn := r.endPos.column
  }

private def typeDeps (info : ConstantInfo) : Array Name :=
  info.type.getUsedConstants

private def proofDeps (info : ConstantInfo) : Array Name :=
  match info.value? (allowOpaque := true) with
  | some v => v.getUsedConstants
  | none =>
    match info with
    | .inductInfo v => v.ctors.toArray
    | _ => #[]

private def mkRawNode (env : Environment) (projectModules : NameSet)
    (moduleFiles : NameMap String) (target : Name) (info : ConstantInfo) : RawNode :=
  let name := info.name
  let isLocalDecl := isProjectLocal env projectModules name
  let moduleName := match moduleNameOf? env name with
    | some m => m.toString
    | none => ""
  {
    name := name
    info := info
    role := classifyRole env projectModules target info
    declarationKind := declarationKindOf info
    module := moduleName
    isProjectLocal := isLocalDecl
    source? := if isLocalDecl then sourceSpan? env moduleFiles name else none
    isPlumbing := false
  }

private def visitLeaf (env : Environment) (projectModules : NameSet)
    (moduleFiles : NameMap String) (target : Name) (name : Name)
    (st : BuildState) : BuildState :=
  if st.visited.contains name then
    st
  else
    let st := { st with visited := st.visited.insert name }
    match env.find? name with
    | none => st
    | some info =>
      let node := mkRawNode env projectModules moduleFiles target info
      { st with nodes := st.nodes.push node }

private partial def visit (env : Environment) (projectModules : NameSet)
    (moduleFiles : NameMap String) (target : Name) (name : Name)
    (st : BuildState) : BuildState :=
  if st.visited.contains name then
    st
  else
    let st := { st with visited := st.visited.insert name }
    match env.find? name with
    | none => st
    | some info =>
      let node := mkRawNode env projectModules moduleFiles target info
      let tDeps := (typeDeps info).filter fun d =>
        d != name && (env.find? d).isSome
      let pDeps := (proofDeps info).filter fun d =>
        d != name && (env.find? d).isSome
      let newEdges :=
        (tDeps.map fun d => { fromName := name, toName := d, kind := "type" : RawEdge }) ++
        (pDeps.map fun d => { fromName := name, toName := d, kind := "proof" : RawEdge })
      let edges := newEdges.foldl (init := st.edges) fun acc e => acc.push e
      let st := {
        st with
        nodes := st.nodes.push node
        edges := edges
      }
      let allDeps := tDeps ++ pDeps
      allDeps.foldl (fun st d =>
        if isProjectLocal env projectModules d then
          visit env projectModules moduleFiles target d st
        else
          visitLeaf env projectModules moduleFiles target d st) st

/-- Extract the project-local transitive dependency graph from an imported environment.
External constants are retained as leaf nodes but are not expanded. -/
def buildRawGraph (env : Environment) (projectModules : Array Name)
    (moduleFiles : NameMap String) (target : Name) : Except String RawGraph :=
  match env.find? target with
  | none => .error s!"target declaration not found: {target}"
  | some _ =>
    let projectSet : NameSet := projectModules.foldl (fun s m => s.insert m) {}
    let final := visit env projectSet moduleFiles target target {}
    let nodes := final.nodes.qsort fun a b =>
      a.name.toString < b.name.toString
    let sortedEdges := final.edges.qsort fun a b =>
      let ka := a.fromName.toString
      let kb := b.fromName.toString
      if ka != kb then ka < kb
      else
        let ta := a.toName.toString
        let tb := b.toName.toString
        if ta != tb then ta < tb
        else a.kind < b.kind
    let edges := sortedEdges.foldl (init := #[]) fun acc e =>
      match acc.back? with
      | some prev => if prev == e then acc else acc.push e
      | none => acc.push e
    pure { target := target, nodes := nodes, edges := edges }

private def normalizeStatement (s : String) : String :=
  let parts := (s.splitOn "\n").map (fun p => p.trimAscii.toString) |>.filter (fun p => !p.isEmpty)
  parts.foldl (fun acc p => if acc.isEmpty then p else acc ++ " " ++ p) ""

private def runMeta {α : Type} (env : Environment) (act : Meta.MetaM α) : IO α := do
  let ctx : Core.Context := { fileName := "<proofzoom>", fileMap := default }
  let s : Core.State := { env := env }
  let (a, _, _) ← Meta.MetaM.toIO act ctx s
  return a

private def runCore {α : Type} (env : Environment) (act : Core.CoreM α) : IO α := do
  let ctx : Core.Context := { fileName := "<proofzoom>", fileMap := default }
  let s : Core.State := { env := env }
  Core.CoreM.toIO' act ctx s

private def collectAxiomMap (env : Environment) (nodes : Array RawNode) :
    IO (NameMap (Array Name)) :=
  runCore env do
    let mut result : NameMap (Array Name) := {}
    for n in nodes do
      let axioms ← Lean.collectAxioms n.name
      result := result.insert n.name (axioms.qsort Name.lt)
    return result

private def isStandardAxiom (name : Name) : Bool :=
  name == ``propext || name == ``Quot.sound || name == ``Classical.choice

private def isNativeDecideTrustName (name : Name) : Bool :=
  isNativeDecideTrustAxiom name.toString

private def hasDirectTrustAxiom (info : ConstantInfo) : Bool :=
  isNativeDecideTrustName info.name ||
  info.type.getUsedConstants.any isNativeDecideTrustName ||
  match info.value? (allowOpaque := true) with
  | some v => v.getUsedConstants.any isNativeDecideTrustName
  | none => false

private def hasDirectSorry (info : ConstantInfo) : Bool :=
  info.type.getUsedConstants.contains ``sorryAx ||
  match info.value? (allowOpaque := true) with
  | some v => v.getUsedConstants.contains ``sorryAx
  | none => false

private def sortStrings (xs : Array String) : Array String :=
  xs.qsort fun a b => a < b

/-! ### Deterministic source snippets -/

private def isBlankLine (s : String) : Bool :=
  s.trimAscii.toString.isEmpty

private def recDropLeadingBlank : List String → List String
  | [] => []
  | l :: rest => if isBlankLine l then recDropLeadingBlank rest else l :: rest

private def recDropTrailingBlank (lines : List String) : List String :=
  (recDropLeadingBlank lines.reverse).reverse

private def recDropCommentEnd : List String → List String
  | [] => []
  | l :: rest =>
    if l.trimAscii.toString.endsWith "-/" then rest
    else recDropCommentEnd rest

private partial def recDropLeadingDocComment (lines : List String) : List String :=
  match recDropLeadingBlank lines with
  | [] => []
  | l :: rest =>
    let t := l.trimAscii.toString
    if t.startsWith "/--" then
      if t.endsWith "-/" then recDropLeadingDocComment rest
      else recDropLeadingDocComment (recDropCommentEnd rest)
    else if t.startsWith "--" then
      recDropLeadingDocComment rest
    else l :: rest

private def countLeadingSpaces (s : String) : Nat :=
  (s.toList.takeWhile fun c => c == ' ').length

private def stripLeadingChars : Nat → List Char → List Char
  | 0, cs => cs
  | _, [] => []
  | n, ' ' :: rest => stripLeadingChars (n - 1) rest
  | _, cs => cs

private def stripIndent (indent : Nat) (s : String) : String :=
  (String.ofList (stripLeadingChars indent s.toList)).trimAsciiEnd.toString

private def minLineIndent (lines : List String) : Nat :=
  let found := lines.foldl (fun acc l =>
    if isBlankLine l then acc
    else
      let n := countLeadingSpaces l
      match acc with
      | none => some n
      | some m => some (min m n)) none
  found.getD 0

private def recTakeThroughLine (p : String → Bool) : List String → List String
  | [] => []
  | l :: rest => if p l then [l] else l :: recTakeThroughLine p rest

private def capSnippetLines (theoremLike : Bool) (lines : List String) : List String :=
  let maxLines := 20
  if lines.length <= maxLines then lines
  else if theoremLike then
    let header := recTakeThroughLine (fun l =>
      let t := l.trimAscii.toString
      (t.splitOn ":=").length > 1 || t == "where" || t.endsWith " where" ||
        (t.splitOn " where ").length > 1) lines
    header.take maxLines
  else
    lines.take maxLines

private def extractSourceSnippet (theoremLike : Bool) (span : SourceSpan)
    (content : String) : Option String :=
  let allLines := content.splitOn "\n" |>.toArray
  let total := allLines.size
  let start := span.startLine
  let stop := min total span.endLine
  let rawLines :=
    if start < 1 || stop < start then []
    else
      (List.range (stop - start + 1)).filterMap fun off =>
        allLines[start - 1 + off]?
  let lines := rawLines |> recDropLeadingDocComment |> recDropTrailingBlank
  let lines :=
    let indent := minLineIndent lines
    lines.map (stripIndent indent) |> recDropTrailingBlank
  let lines := capSnippetLines theoremLike lines
  if lines.isEmpty then none
  else some (String.intercalate "\n" lines)

private def sourceSnippetForNode (projectRoot : System.FilePath) (rn : RawNode) :
    IO (Option String) := do
  if !rn.isProjectLocal then
    return none
  match rn.source? with
  | none => return none
  | some span =>
    let path := projectRoot / System.FilePath.mk span.file
    try
      if !(← path.pathExists) then
        return none
      let content ← IO.FS.readFile path
      let theoremLike := rn.role == "theorem" || rn.role == "lemma"
      return extractSourceSnippet theoremLike span content
    catch _ =>
      return none

/-! ### Deterministic structured signature parts -/

private def formatBinder (userName : Name) (typeStr : String) (bi : BinderInfo) : String :=
  let name :=
    match userName with
    | .anonymous => "_"
    | .str _ s => s
    | _ => userName.toString
  let lhs := s!"{name} : {typeStr}"
  match bi with
  | .default => s!"({lhs})"
  | .implicit => s!"\{{lhs}}"
  | .strictImplicit => s!"⦃{lhs}⦄"
  | .instImplicit => s!"[{lhs}]"

private def truncatePreview (maxChars : Nat) (s : String) : String :=
  let chars := s.toList
  if chars.length <= maxChars then s
  else
    String.ofList (chars.take (maxChars - 1)) ++ "…"

private def theoremSignatureParts (type : Expr) :
    Meta.MetaM TheoremSignatureParts := do
  Lean.Meta.forallTelescope type fun fvars body => do
    let mut binders : Array String := #[]
    let mut hypotheses : Array String := #[]
    for fvar in fvars do
      let decl ← Lean.Meta.getFVarLocalDecl fvar
      let fmt ← Lean.PrettyPrinter.ppExpr decl.type
      let typeStr := normalizeStatement fmt.pretty
      let entry := formatBinder decl.userName typeStr decl.binderInfo
      if ← Lean.Meta.isProp decl.type then
        hypotheses := hypotheses.push entry
      else
        binders := binders.push entry
    let bodyFmt ← Lean.PrettyPrinter.ppExpr body
    return {
      binders := binders
      hypotheses := hypotheses
      conclusion := normalizeStatement bodyFmt.pretty
    }

private def definitionSignatureParts (type : Expr) (value? : Option Expr) :
    Meta.MetaM DefinitionSignatureParts := do
  let (params, returnType) ←
    Lean.Meta.forallTelescope type fun fvars body => do
      let mut params : Array String := #[]
      for fvar in fvars do
        let decl ← Lean.Meta.getFVarLocalDecl fvar
        let fmt ← Lean.PrettyPrinter.ppExpr decl.type
        let typeStr := normalizeStatement fmt.pretty
        params := params.push (formatBinder decl.userName typeStr decl.binderInfo)
      let bodyFmt ← Lean.PrettyPrinter.ppExpr body
      return (params, normalizeStatement bodyFmt.pretty)
  let bodyPreview ← match value? with
    | none => pure none
    | some value =>
      try
        let preview ← Lean.Meta.lambdaTelescope value fun _ body => do
          let fmt ← Lean.PrettyPrinter.ppExpr body
          let s := normalizeStatement fmt.pretty
          if s.isEmpty then pure none else pure (some (truncatePreview 160 s))
        pure preview
      catch _ =>
        pure none
  return { params := params, returnType := returnType, bodyPreview := bodyPreview }

private def signaturePartsForNode (info : ConstantInfo) (role : String) :
    Meta.MetaM (Option SignatureParts) := do
  try
    match role with
    | "theorem" | "lemma" | "axiom" =>
      let parts ← theoremSignatureParts info.type
      return some (.theoremParts parts)
    | "def" | "inductive" | "instance" =>
      let parts ← definitionSignatureParts info.type (info.value? (allowOpaque := true))
      return some (.definitionParts parts)
    | _ => return none
  catch _ =>
    return none

private structure NodeMetadata where
  statement       : String
  signatureParts? : Option SignatureParts
  deriving Inhabited

private def collectNodeMetadata (env : Environment) (nodes : Array RawNode)
    (roles : Array String) : IO (Array NodeMetadata) :=
  runMeta env do
    let mut result := #[]
    for i in [:nodes.size] do
      let n := nodes[i]!
      let fmt ← Lean.PrettyPrinter.ppExpr n.info.type
      let stmt := normalizeStatement fmt.pretty
      let sig? ← signaturePartsForNode n.info roles[i]!
      result := result.push { statement := stmt, signatureParts? := sig? }
    return result

/-- Finalize a raw graph by running Lean's pretty printer, source comprehension
helpers, and axiom collector. -/
def finalizeGraph (env : Environment) (raw : RawGraph) (projectRoot : System.FilePath)
    (projectModules : Array Name) (toolchain : String) : IO Graph := do
  let axiomMap ← collectAxiomMap env raw.nodes
  let usesNativeFlags : Array Bool := raw.nodes.map fun rn =>
    let axiomNames := axiomMap.find? rn.name |>.getD #[]
    isNativeDecideTrustName rn.name ||
      hasDirectTrustAxiom rn.info || axiomNames.any isNativeDecideTrustName
  let plumbingInfo := Array.zipWith (fun (rn : RawNode) (usesNative : Bool) =>
    let plumbing? :=
      if usesNative then none
      else Plumbing.classify env raw.target rn.name rn.info rn.isProjectLocal
    let role := match plumbing? with
      | some _ => "plumbing"
      | none => rn.role
    (plumbing?, role)) raw.nodes usesNativeFlags
  let roles := plumbingInfo.map (·.2)
  let metadata ← collectNodeMetadata env raw.nodes roles
  let sourceSnippets ← raw.nodes.mapM (sourceSnippetForNode projectRoot)
  let mut nodes : Array Node := #[]
  for i in [:raw.nodes.size] do
    let rn := raw.nodes[i]!
    let (plumbing?, role) := plumbingInfo[i]!
    let nodeMeta := metadata[i]!
    let axiomNames := axiomMap.find? rn.name |>.getD #[]
    let axiomStrings := sortStrings (axiomNames.map Name.toString)
    let nonStandardStrings := sortStrings <|
      (axiomNames.filter fun a => !isStandardAxiom a && a != ``sorryAx).map Name.toString
    let hasSorry := rn.name == ``sorryAx || hasDirectSorry rn.info || axiomNames.contains ``sorryAx
    let usesNativeDecide := usesNativeFlags[i]!
    let isPlumbing := match plumbing? with
      | some _ => true
      | none => false
    nodes := nodes.push {
      id := rn.name.toString
      name := rn.name.toString
      role := role
      declarationKind := rn.declarationKind
      module := rn.module
      isProjectLocal := rn.isProjectLocal
      source? := rn.source?
      sourceSnippet? := sourceSnippets[i]!
      signatureParts? := nodeMeta.signatureParts?
      statement := nodeMeta.statement
      axioms := axiomStrings
      nonStandardAxioms := nonStandardStrings
      hasSorry := hasSorry
      usesNativeDecide := usesNativeDecide
      isPlumbing := isPlumbing
      plumbingReason := plumbing?
      prominence := 0
      prominenceBreakdown := ProminenceBreakdown.empty
      isLandmark := false
    }
  let edges := raw.edges.map fun e =>
    let fromId := e.fromName.toString
    let toId := e.toName.toString
    { id := s!"{fromId}:{e.kind}:{toId}"
      fromId := fromId
      toId := toId
      kind := e.kind
      isTransitive := false : Edge }
  let moduleNames := sortStrings (projectModules.map Name.toString)
  let plumbingCount := (nodes.filter fun n => n.isPlumbing).size
  let graphMeta : GraphMeta := {
    nodeCount := nodes.size
    edgeCount := edges.size
    plumbingCount := plumbingCount
    transitiveEdgeCount := 0
    clusterCount := 0
    landmarkCount := 0
    modules := moduleNames
    toolchain := toolchain
    leanVersion := Lean.versionString
  }
  return {
    schemaVersion := graphSchemaVersion
    generator := graphGenerator
    target := raw.target.toString
    nodes := nodes
    edges := edges
    landmarks := #[]
    clusters := #[]
    metaInfo := graphMeta
  }

end ProofZoom
