import Lean
import LeanMaps.Types
import LeanMaps.Plumbing
import Lean.Meta.Instances
import Lean.Util.CollectAxioms

open Lean

namespace LeanMaps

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
      let st := {
        st with
        nodes := st.nodes.push node
        edges := st.edges ++ newEdges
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
    let edges := final.edges.foldl (init := #[]) fun acc e =>
      if acc.contains e then acc else acc.push e
    let edges := edges.qsort fun a b =>
      let ka := a.fromName.toString
      let kb := b.fromName.toString
      if ka != kb then ka < kb
      else
        let ta := a.toName.toString
        let tb := b.toName.toString
        if ta != tb then ta < tb
        else a.kind < b.kind
    pure { target := target, nodes := nodes, edges := edges }

private def normalizeStatement (s : String) : String :=
  let parts := (s.splitOn "\n").map (fun p => p.trimAscii.toString) |>.filter (fun p => !p.isEmpty)
  parts.foldl (fun acc p => if acc.isEmpty then p else acc ++ " " ++ p) ""

private def runMeta {α : Type} (env : Environment) (act : Meta.MetaM α) : IO α := do
  let ctx : Core.Context := { fileName := "<leanmaps>", fileMap := default }
  let s : Core.State := { env := env }
  let (a, _, _) ← Meta.MetaM.toIO act ctx s
  return a

private def runCore {α : Type} (env : Environment) (act : Core.CoreM α) : IO α := do
  let ctx : Core.Context := { fileName := "<leanmaps>", fileMap := default }
  let s : Core.State := { env := env }
  Core.CoreM.toIO' act ctx s

private def prettyStatements (env : Environment) (nodes : Array RawNode) :
    IO (Array String) :=
  runMeta env do
    nodes.mapM fun n => do
      let fmt ← Lean.PrettyPrinter.ppExpr n.info.type
      return normalizeStatement fmt.pretty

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

private def hasDirectSorry (info : ConstantInfo) : Bool :=
  info.type.getUsedConstants.contains ``sorryAx ||
  match info.value? (allowOpaque := true) with
  | some v => v.getUsedConstants.contains ``sorryAx
  | none => false

private def sortStrings (xs : Array String) : Array String :=
  xs.qsort fun a b => a < b

/-- Finalize a raw graph by running Lean's pretty printer and axiom collector. -/
def finalizeGraph (env : Environment) (raw : RawGraph) (projectModules : Array Name)
    (toolchain : String) : IO Graph := do
  let statements ← prettyStatements env raw.nodes
  let axiomMap ← collectAxiomMap env raw.nodes
  let mut nodes : Array Node := #[]
  for i in [:raw.nodes.size] do
    let rn := raw.nodes[i]!
    let stmt := statements[i]!
    let axiomNames := axiomMap.find? rn.name |>.getD #[]
    let axiomStrings := sortStrings (axiomNames.map Name.toString)
    let nonStandardStrings := sortStrings <|
      (axiomNames.filter fun a => !isStandardAxiom a && a != ``sorryAx).map Name.toString
    let hasSorry := rn.name == ``sorryAx || hasDirectSorry rn.info || axiomNames.contains ``sorryAx
    let plumbing? := Plumbing.classify env raw.target rn.name rn.info rn.isProjectLocal
    let role := match plumbing? with
      | some _ => "plumbing"
      | none => rn.role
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
      statement := stmt
      axioms := axiomStrings
      nonStandardAxioms := nonStandardStrings
      hasSorry := hasSorry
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

end LeanMaps
