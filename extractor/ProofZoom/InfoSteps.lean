import Lean
import ProofZoom.Types

open Lean Lean.Elab Lean.Meta

namespace ProofZoom.InfoSteps

private abbrev StringMap (α : Type) := Std.TreeMap String α

private def sortStrings (xs : Array String) : Array String :=
  xs.qsort fun a b => a < b

private def sortDedupe (xs : Array String) : Array String :=
  (sortStrings xs).foldl (init := #[]) fun acc x =>
    match acc.back? with
    | some last => if last == x then acc else acc.push x
    | none => acc.push x

private def stringToName (s : String) : Name :=
  s.splitOn "." |>.foldl (fun n part =>
    if part.isEmpty then n else Name.str n part) Name.anonymous

/-! ### Deterministic proof-state normalization -/

private def isDigitChar (c : Char) : Bool :=
  c >= '0' && c <= '9'

private partial def dropDigits : List Char → List Char
  | c :: rest => if isDigitChar c then dropDigits rest else c :: rest
  | [] => []

private partial def normalizeChars : List Char → String
  | [] => ""
  | '✝' :: rest => normalizeChars rest
  | '_' :: 'u' :: 'n' :: 'i' :: 'q' :: '.' :: rest =>
    let rest' := dropDigits rest
    if rest'.length == rest.length then
      "_uniq." ++ normalizeChars rest
    else
      "_uniq" ++ normalizeChars rest'
  | '?' :: 'm' :: '.' :: rest =>
    let rest' := dropDigits rest
    if rest'.length == rest.length then
      "?m." ++ normalizeChars rest
    else
      "?m" ++ normalizeChars rest'
  | '?' :: 'm' :: '_' :: rest =>
    let rest' := dropDigits rest
    if rest'.length == rest.length then
      "?m_" ++ normalizeChars rest
    else
      "?m" ++ normalizeChars rest'
  | c :: rest => (String.ofList [c]) ++ normalizeChars rest

private def normalizeEphemeralNames (s : String) : String :=
  normalizeChars s.toList

private def normalizeExprText (s : String) : String :=
  let parts :=
    (s.splitOn "\n").map (fun p => p.trimAscii.toString) |>.filter (fun p => !p.isEmpty)
  let joined := parts.foldl (fun acc p => if acc.isEmpty then p else acc ++ " " ++ p) ""
  normalizeEphemeralNames joined

private def normalizedName (n : Name) : String :=
  let s := n.simpMacroScopes.toString
  if s.isEmpty then "_" else normalizeEphemeralNames s

private def truncateText (maxChars : Nat) (s : String) : String :=
  let chars := s.toList
  if chars.length <= maxChars then s
  else (String.ofList (chars.take (maxChars - 1))) ++ "…"

private def firstLineCompact (maxChars : Nat) (s : String) : String :=
  let lines :=
    (s.splitOn "\n").map (fun p => p.trimAscii.toString) |>.filter (fun p => !p.isEmpty)
  let first := lines.headD ""
  truncateText maxChars first

private def compactStatement (s : String) : String :=
  let normalized := normalizeExprText s
  truncateText 400 normalized

/-! ### Proof snapshot extraction from InfoTree contexts -/

private def goalStateForMVar (ctx : ContextInfo) (mctx : MetavarContext)
    (mvarId : MVarId) : IO (Option GoalState) := do
  let ctx := { ctx with mctx := mctx }
  try
    ctx.runMetaM {} do
      match (← getMCtx).findDecl? mvarId with
      | none => return none
      | some mvarDecl =>
        let opts ← getOptions
        withLCtx mvarDecl.lctx mvarDecl.localInstances do
          let (hyps, _) ← mvarDecl.lctx.foldlM (init := (#[], ())) fun (acc, _) localDecl => do
            let skip :=
              (!pp.auxDecls.get opts && localDecl.isAuxDecl) ||
              (!pp.implementationDetailHyps.get opts && localDecl.isImplementationDetail)
            if skip then
              return (acc, ())
            match localDecl with
            | .cdecl _ _ userName type .. =>
              let ty ← instantiateMVars type
              let tyFmt ← ppExpr ty
              let line :=
                s!"{normalizedName userName} : {normalizeExprText tyFmt.pretty}"
              return (acc.push line, ())
            | .ldecl _ _ userName type (nondep := true) .. =>
              let ty ← instantiateMVars type
              let tyFmt ← ppExpr ty
              let line :=
                s!"{normalizedName userName} : {normalizeExprText tyFmt.pretty}"
              return (acc.push line, ())
            | .ldecl _ _ userName type val (nondep := false) .. =>
              let ty ← instantiateMVars type
              let val ← instantiateMVars val
              let tyFmt ← ppExpr ty
              let valFmt ← ppExpr val
              let line :=
                s!"{normalizedName userName} : {normalizeExprText tyFmt.pretty} := {normalizeExprText valFmt.pretty}"
              return (acc.push line, ())
          let target ← instantiateMVars mvarDecl.type
          let targetFmt ← ppExpr target
          let userName := mvarDecl.userName.simpMacroScopes
          let caseName? :=
            if userName.isAnonymous then none
            else some (normalizeEphemeralNames userName.toString)
          return some {
            caseName? := caseName?
            hypotheses := sortDedupe hyps
            target := normalizeExprText targetFmt.pretty
          }
  catch _ =>
    return none

private def snapshotGoalsOrdered (ctx : ContextInfo) (mctx : MetavarContext)
    (goals : List MVarId) : IO (Array GoalState) := do
  let mut out := #[]
  for g in goals do
    match ← goalStateForMVar ctx mctx g with
    | some gs => out := out.push gs
    | none => pure ()
  return out

private def goalSortKey (g : GoalState) : String :=
  (g.caseName?.getD "") ++ "\u0000" ++ g.target ++ "\u0000" ++
    String.intercalate "\n" g.hypotheses.toList

private def proofStateOfGoalArray (ordered : Array GoalState) : ProofState :=
  { goals := ordered.qsort fun a b => goalSortKey a < goalSortKey b }

private def orderedGoalsEqual (a b : Array GoalState) : Bool :=
  a.size == b.size &&
    (List.range a.size).all fun i =>
      let ga := a[i]!
      let gb := b[i]!
      ga.caseName? == gb.caseName? && ga.target == gb.target &&
        ga.hypotheses == gb.hypotheses

private def goalSummary (ordered : Array GoalState) : String :=
  if ordered.isEmpty then
    "no goals"
  else
    let parts := ordered.map fun g =>
      let pfx := match g.caseName? with
        | some c => s!"case {c} ⊢ "
        | none => "⊢ "
      pfx ++ g.target
    String.intercalate "\n" parts.toList

private def hypName (h : String) : String :=
  match h.splitOn " : " with
  | n :: _ => n
  | [] => h

private def proofStateDiff (beforeOrdered afterOrdered : Array GoalState) : ProofStateDiff := Id.run do
  let beforeHyps := sortDedupe (beforeOrdered.flatMap (·.hypotheses))
  let afterHyps := sortDedupe (afterOrdered.flatMap (·.hypotheses))
  let buildMap (hs : Array String) : StringMap String :=
    hs.foldl (init := ({} : StringMap String)) fun m h =>
      let n := hypName h
      match m.get? n with
      | some existing => if h < existing then m.insert n h else m
      | none => m.insert n h
  let beforeMap := buildMap beforeHyps
  let afterMap := buildMap afterHyps
  let names := sortDedupe <|
    (beforeMap.toArray.map (fun p => p.1)) ++ (afterMap.toArray.map (fun p => p.1))
  let mut added : Array String := #[]
  let mut removed : Array String := #[]
  let mut changed : Array HypothesisChange := #[]
  for n in names do
    match beforeMap.get? n, afterMap.get? n with
    | none, some h => added := added.push h
    | some h, none => removed := removed.push h
    | some b, some a =>
      if a != b then
        changed := changed.push { name := n, before := b, after := a }
    | none, none => pure ()
  return {
    addedHypotheses := added
    removedHypotheses := removed
    changedHypotheses := changed
    goalBefore := goalSummary beforeOrdered
    goalAfter := goalSummary afterOrdered
  }

/-! ### Syntax helpers -/

private def syntaxText (stx : Syntax) : String :=
  (stx.getSubstring? (withLeading := false) (withTrailing := false)).map (fun s => s.toString) |>.getD ""

private def syntaxSpan? (fileMap : FileMap) (relFile : String) (stx : Syntax) : Option SourceSpan := do
  let start ← stx.getPos?
  let stop := stx.getTailPos?.getD start
  let p1 := fileMap.toPosition start
  let p2 := fileMap.toPosition stop
  return {
    file := relFile
    startLine := p1.line
    startColumn := p1.column
    endLine := p2.line
    endColumn := p2.column
  }

private partial def collectSyntaxByKind (pred : Name → Bool) (stx : Syntax)
    (acc : Array Syntax) : Array Syntax :=
  let acc := if pred stx.getKind then acc.push stx else acc
  match stx with
  | .node _ _ args => args.foldl (fun a child => collectSyntaxByKind pred child a) acc
  | _ => acc

private def isAltKind (kind : Name) : Bool :=
  let s := kind.toString
  s.endsWith "inductionAlt" || s.endsWith "matchAlt"

private def extractLocalName (text : String) : Option String :=
  let trimmed := text.trimAscii.toString
  let rest :=
    if trimmed.startsWith "have " then (trimmed.drop 5).toString
    else if trimmed.startsWith "let " then (trimmed.drop 4).toString
    else ""
  let rest := rest.trimAscii.toString
  if rest.isEmpty then none
  else
    let token :=
      (rest.splitOn " ").headD "" |> fun s =>
        s.splitOn ":" |>.headD ""
    let token := token.trimAscii.toString
    if token.isEmpty || token == "_" || token.startsWith "(" then none
    else some token

/-! ### Tactic record collection -/

private structure RawTacticRecord where
  kind  : String
  text  : String
  span? : Option SourceSpan
  before : Array GoalState
  after : Array GoalState
  stx   : Syntax

private def structuralStepKind? (kind : String) : Option String :=
  if kind.endsWith "tacticHave__" then some "have"
  else if kind.endsWith "tacticLet__" then some "let"
  else if kind.endsWith ".induction" || kind.endsWith ".funInduction" then some "induction"
  else if kind.endsWith ".cases" || kind.endsWith ".funCases" then some "cases"
  else if kind.endsWith ".match" then some "match"
  else if kind == "Lean.calcTactic" then some "calc"
  else none

private def isWrapperTacticKind (kind : String) : Bool :=
  kind == "by" ||
  kind.contains "byTactic" ||
  kind.contains "tacticSeq" ||
  kind.endsWith ".paren" ||
  kind == "null" ||
  kind.endsWith ".null" ||
  kind == "Lean.Parser.Tactic.«;»" ||
  kind.contains "withAnnotateState" ||
  kind.contains "withReducible" ||
  kind.endsWith ".first" ||
  kind.contains "tacticTry" ||
  kind.endsWith ".skip" ||
  kind.endsWith ".eqRefl" ||
  kind.endsWith ".applyRfl"

private def isAsciiLetter (c : Char) : Bool :=
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')

private def isBranchAnnotationTactic (ti : TacticInfo) : Bool :=
  let text := syntaxText ti.stx |>.trimAscii.toString
  text.startsWith "|" && ti.goalsBefore.length > 0

private def shouldCollectTactic (ti : TacticInfo) : Bool :=
  let kind := ti.stx.getKind.toString
  if (structuralStepKind? kind).isSome then
    true
  else if isBranchAnnotationTactic ti then
    true
  else
    let text := syntaxText ti.stx |>.trimAscii.toString
    !text.isEmpty &&
      text != "by" &&
      isAsciiLetter (text.toList.headD ' ') &&
      !isWrapperTacticKind kind &&
      ti.goalsBefore.length > 0

private def recordFromTactic (ctx : ContextInfo) (fileMap : FileMap) (relFile : String)
    (ti : TacticInfo) : IO RawTacticRecord := do
  let before ← snapshotGoalsOrdered ctx ti.mctxBefore ti.goalsBefore
  let after ← snapshotGoalsOrdered ctx ti.mctxAfter ti.goalsAfter
  let text := syntaxText ti.stx
  return {
    kind := ti.stx.getKind.toString
    text := text
    span? := syntaxSpan? fileMap relFile ti.stx
    before := before
    after := after
    stx := ti.stx
  }

private partial def walkInfoTree (fileMap : FileMap) (relFile : String)
    (ctx? : Option ContextInfo) (tree : InfoTree)
    (acc : Array RawTacticRecord) : IO (Array RawTacticRecord) := do
  match tree with
  | .context i t =>
    walkInfoTree fileMap relFile (i.mergeIntoOuter? ctx?) t acc
  | .node i cs =>
    let mut acc := acc
    match i with
    | .ofTacticInfo ti =>
      match ctx? with
      | some ctx =>
        if shouldCollectTactic ti then
          let rec ← recordFromTactic ctx fileMap relFile ti
          acc := acc.push rec
      | none => pure ()
    | _ => pure ()
    let childCtx? := i.updateContext? ctx?
    for c in cs do
      acc ← walkInfoTree fileMap relFile childCtx? c acc
    return acc
  | .hole _ => return acc

/-! ### Source enrichment -/

private def isBlank (s : String) : Bool := s.trimAscii.toString.isEmpty

private def extractSnippet (span : SourceSpan) (content : String) : Option String := do
  let lines := content.splitOn "\n" |>.toArray
  let total := lines.size
  let start := span.startLine
  let stop := min total span.endLine
  if start < 1 || stop < start then
    none
  else
    let raw :=
      (List.range (stop - start + 1)).filterMap fun off =>
        lines[start - 1 + off]?
    let raw := raw.dropWhile isBlank |>.reverse.dropWhile isBlank |>.reverse
    let raw := raw.map (fun l => l.trimAsciiEnd.toString)
    if raw.isEmpty then none
    else some (String.intercalate "\n" (raw.take 20))

private def spanSortKey (span? : Option SourceSpan) : String :=
  match span? with
  | none => "999999:999999:999999:999999"
  | some s => s!"{s.startLine}:{s.startColumn}:{s.endLine}:{s.endColumn}"

private def spanContains (outer inner : SourceSpan) : Bool :=
  let startsBeforeOrEq (a b : SourceSpan) : Bool :=
    a.startLine < b.startLine || (a.startLine == b.startLine && a.startColumn <= b.startColumn)
  let endsAfterOrEq (a b : SourceSpan) : Bool :=
    a.endLine > b.endLine || (a.endLine == b.endLine && a.endColumn >= b.endColumn)
  startsBeforeOrEq outer inner && endsAfterOrEq outer inner &&
    !(outer.startLine == inner.startLine && outer.startColumn == inner.startColumn &&
      outer.endLine == inner.endLine && outer.endColumn == inner.endColumn)

private def recordKey (r : RawTacticRecord) : String :=
  s!"{spanSortKey r.span?}\u0000{r.kind}\u0000{r.text}"

private def compareSpan? (a b : Option SourceSpan) : Ordering :=
  match a, b with
  | none, none => .eq
  | none, some _ => .gt
  | some _, none => .lt
  | some x, some y =>
    if x.startLine != y.startLine then
      if x.startLine < y.startLine then .lt else .gt
    else if x.startColumn != y.startColumn then
      if x.startColumn < y.startColumn then .lt else .gt
    else if x.endLine != y.endLine then
      if x.endLine < y.endLine then .lt else .gt
    else if x.endColumn != y.endColumn then
      if x.endColumn < y.endColumn then .lt else .gt
    else .eq

private def sortRecords (records : Array RawTacticRecord) : Array RawTacticRecord :=
  let deduped :=
    records.foldl (init := (#[], ({} : StringMap Bool))) fun (acc, seen) r =>
      let k := recordKey r
      if seen.contains k then (acc, seen)
      else (acc.push r, seen.insert k true)
  deduped.1.qsort fun a b =>
    match compareSpan? a.span? b.span? with
    | .lt => true
    | .gt => false
    | .eq =>
      if a.kind != b.kind then a.kind < b.kind
      else if a.text != b.text then a.text < b.text
      else a.before.size < b.before.size

private structure StepCandidate where
  kind : String
  label : String
  statement : String
  name? : Option String
  span? : Option SourceSpan
  before : Array GoalState
  after : Array GoalState
  seq : Nat

private def labelForRecord (backend : String) (text : String) (stx : Syntax) : String :=
  if backend == "calc" then
    let steps := collectSyntaxByKind (fun k =>
      let s := k.toString
      s.endsWith ".calcStep" || s.endsWith ".calcFirstStep") stx #[]
    let n := steps.size
    if n <= 1 then "calc" else s!"calc ({n} steps)"
  else
    firstLineCompact 96 text

private def statementForRecord (text : String) : String :=
  compactStatement text

private def buildCandidates (fileMap : FileMap) (relFile : String) (records : Array RawTacticRecord)
    : Array StepCandidate := Id.run do
  let sorted := sortRecords records
  let structural := sorted.filter fun r => (structuralStepKind? r.kind).isSome
  let branchRecords := sorted.filter fun r =>
    r.text.trimAscii.toString.startsWith "|" && (structuralStepKind? r.kind).isNone
  let strictlyInsideStructural (r : RawTacticRecord) : Bool :=
    match r.span? with
    | none => false
    | some rs =>
      structural.any fun outer =>
        match outer.span? with
        | none => false
        | some os =>
          let sameKey := outer.kind == r.kind &&
            outer.span?.isSome && rs == os && outer.text == r.text
          !sameKey && spanContains os rs
  let mut selected : Array RawTacticRecord := #[]
  for r in sorted do
    let trimmedText := r.text.trimAscii.toString
    if (structuralStepKind? r.kind).isSome then
      let nested := structural.any fun outer =>
        if outer.kind == r.kind && recordKey outer == recordKey r then
          false
        else
          match outer.span?, r.span? with
          | some os, some rs => spanContains os rs
          | _, _ => false
      if !nested then selected := selected.push r
    else if !trimmedText.isEmpty &&
        trimmedText != "by" &&
        !trimmedText.startsWith "|" &&
        isAsciiLetter (trimmedText.toList.headD ' ') &&
        !strictlyInsideStructural r &&
        !r.before.isEmpty &&
        (r.after.isEmpty || !orderedGoalsEqual r.before r.after) then
      selected := selected.push r
  let mut candidates : Array StepCandidate := #[]
  let mut seq := 0
  for r in selected do
    let backend := (structuralStepKind? r.kind).getD "tactic"
    let label := labelForRecord backend r.text r.stx
    let statement := statementForRecord r.text
    let name? :=
      if backend == "have" || backend == "let" then extractLocalName r.text else none
    let beforeState := r.before
    let afterState := r.after
    candidates := candidates.push {
      kind := backend
      label := label
      statement := statement
      name? := name?
      span? := r.span?
      before := beforeState
      after := afterState
      seq := seq
    }
    seq := seq + 1
    if backend == "induction" || backend == "cases" || backend == "match" then
      let alts := collectSyntaxByKind isAltKind r.stx #[]
      let altSpecs := alts.map fun alt =>
        let text := syntaxText alt
        let label := firstLineCompact 96 text
        let span? := syntaxSpan? fileMap relFile alt
        (label, span?)
      let branchCount := max altSpecs.size r.after.size
      if altSpecs.size > 0 || r.after.size > 1 then
        for i in [:branchCount] do
          let (branchLabel, branchSpan?) :=
            if h : i < altSpecs.size then
              let spec := altSpecs[i]
              let chosen := if spec.1.isEmpty then "| branch" else spec.1
              (chosen, spec.2)
            else
              let gName :=
                if h2 : i < r.after.size then
                  r.after[i].caseName?.getD s!"branch {i + 1}"
                else
                  s!"branch {i + 1}"
              (s!"| {gName}", r.span?)
          let singleAfter : Array GoalState :=
            if h : i < r.after.size then #[r.after[i]!] else r.after
          let matchedBranch? : Option RawTacticRecord :=
            match branchSpan? with
            | some sp =>
              branchRecords.find? fun (br : RawTacticRecord) =>
                match br.span? with
                | some bs =>
                  bs.startLine == sp.startLine && bs.startColumn == sp.startColumn &&
                    (match r.span? with
                     | some rs => spanContains rs bs
                     | none => true)
                | none => false
            | none => none
          let branchBefore :=
            match matchedBranch? with
            | some br => br.before
            | none => beforeState
          let branchAfter :=
            match matchedBranch? with
            | some br => br.after
            | none => singleAfter
          candidates := candidates.push {
            kind := "branch"
            label := branchLabel
            statement := branchLabel
            name? := none
            span? := branchSpan?
            before := branchBefore
            after := branchAfter
            seq := seq
          }
          seq := seq + 1
  return candidates.qsort fun a b =>
    match compareSpan? a.span? b.span? with
    | .lt => true
    | .gt => false
    | .eq => a.seq < b.seq

/-! ### File elaboration -/

private structure FileElabResult where
  pairs   : Array (Syntax × InfoTree)
  fileMap : FileMap
  content : String

private def elaborateSourceFile (root : System.FilePath) (relFile : String)
    (moduleName : Name) : IO (Option FileElabResult) := do
  try
    let path := root / System.FilePath.mk relFile
    if !(← path.pathExists) then
      return none
    let content ← IO.FS.readFile path
    let inputCtx := Parser.mkInputContext content relFile
    let (header, parserState, headerMsgs) ← Parser.parseHeader inputCtx
    let opts : Options := {}
    let imports := Elab.HeaderSyntax.imports header
    let (env, msgLog) ← Elab.processHeaderCore
      (Elab.HeaderSyntax.startPos header)
      imports
      (Elab.HeaderSyntax.isModule header)
      opts
      headerMsgs
      inputCtx
      (mainModule := moduleName)
    if msgLog.hasErrors then
      return none
    let cmdState := Command.mkState env msgLog opts
    let st ← Elab.IO.processCommands inputCtx parserState cmdState
    if st.commandState.messages.hasErrors then
      return none
    let mut pairs := #[]
    for i in [:st.commands.size] do
      let cmd := st.commands[i]!
      if let some tree := st.commandState.infoState.trees[i]? then
        pairs := pairs.push (cmd, tree)
    return some { pairs := pairs, fileMap := inputCtx.fileMap, content := content }
  catch _ =>
    return none

private def findDeclarationForCommand (declNodes : Array Node) (span : SourceSpan) : Option Node :=
  declNodes.find? fun n =>
    match n.source? with
    | some s =>
      s.file == span.file &&
        s.startLine == span.startLine &&
        s.startColumn == span.startColumn
    | none => false

private def stepOrderPrefix (parentId : String) : String :=
  parentId ++ "#step:"

private def buildStepNodes (decl : Node) (content : String)
    (candidates : Array StepCandidate) : Array Node := Id.run do
  let mut nodes : Array Node := #[]
  let mut order := 0
  for c in candidates do
    let beforeOrdered := c.before
    let afterOrdered := c.after
    let stateBefore := proofStateOfGoalArray beforeOrdered
    let stateAfter := proofStateOfGoalArray afterOrdered
    let diff := proofStateDiff beforeOrdered afterOrdered
    let snippet? := match c.span? with
      | some span => extractSnippet span content
      | none => none
    let id := s!"{stepOrderPrefix decl.id}{order}"
    nodes := nodes.push {
      id := id
      name := c.label
      role := "step"
      declarationKind := "step"
      module := decl.module
      isProjectLocal := true
      source? := c.span?
      sourceSnippet? := snippet?
      signatureParts? := none
      statement := c.statement
      axioms := #[]
      nonStandardAxioms := #[]
      hasSorry := false
      usesNativeDecide := false
      isPlumbing := false
      plumbingReason := none
      prominence := 0
      prominenceBreakdown := ProminenceBreakdown.empty
      isLandmark := false
      parentDecl? := some decl.id
      stepKind? := some c.kind
      stepOrder? := some order
      label? := some c.label
      stepName? := c.name?
      stateBefore? := some stateBefore
      stateAfter? := some stateAfter
      stateDiff? := some diff
    }
    order := order + 1
  return nodes

/--
Extract deterministic L3 proof-step nodes for one project module/source file.
Used by the isolated `--steps-module` worker process so each module's `InfoTree`
elaboration lives in its own short-lived process and releases all RAM on exit.
Elaboration failure is swallowed and yields an empty array (graceful fallback).
-/
def extractModuleSteps (allNodes : Array Node) (projectRoot : System.FilePath)
    (moduleName : Name) (relFile : String) : IO (Array Node) := do
  let declNodes := allNodes.filter fun n =>
    n.isProjectLocal && n.declarationKind == "theorem" && n.role != "step" &&
      n.module == moduleName.toString &&
      match n.source? with
      | some s => s.file == relFile
      | none => false
  if declNodes.isEmpty then
    return #[]
  let existingStepParents : StringMap Bool :=
    allNodes.foldl (init := ({} : StringMap Bool)) fun s n =>
      if n.role == "step" then
        match n.parentDecl? with
        | some p => s.insert p true
        | none => s
      else s
  let result? ← elaborateSourceFile projectRoot relFile moduleName
  match result? with
  | none => return #[]
  | some result =>
    let mut stepNodes : Array Node := #[]
    for (cmd, tree) in result.pairs do
      let cmdSpan? := syntaxSpan? result.fileMap relFile cmd
      match cmdSpan? with
      | none => continue
      | some cmdSpan =>
        match findDeclarationForCommand declNodes cmdSpan with
        | none => continue
        | some decl =>
          if existingStepParents.contains decl.id then
            continue
          let records ← walkInfoTree result.fileMap relFile none tree #[]
          let candidates := buildCandidates result.fileMap relFile records
          let built := buildStepNodes decl result.content candidates
          stepNodes := stepNodes ++ built
    return stepNodes.qsort fun a b => a.id < b.id

/--
Collect deterministic internal proof-step nodes for project-local theorem/lemma
declarations by elaborating their source files with Lean's frontend and walking
the resulting `InfoTree`s. Elaboration failures are swallowed so declaration-level
extraction always succeeds.
-/
def attachSteps (g : Graph) (projectRoot : System.FilePath) : IO Graph := do
  let declNodes := g.nodes.filter fun n =>
    n.isProjectLocal && n.declarationKind == "theorem" && n.role != "step" &&
      (n.source?.isSome)
  let files := sortDedupe (declNodes.filterMap fun n => n.source?.map (·.file))
  let mut stepNodes : Array Node := #[]
  for relFile in files do
    let nodesInFile := declNodes.filter fun n =>
      match n.source? with
      | some s => s.file == relFile
      | none => false
    if nodesInFile.isEmpty then
      continue
    let moduleName := stringToName nodesInFile[0]!.module
    let result? ← elaborateSourceFile projectRoot relFile moduleName
    match result? with
    | none => continue
    | some result =>
      for (cmd, tree) in result.pairs do
        let cmdSpan? := syntaxSpan? result.fileMap relFile cmd
        match cmdSpan? with
        | none => continue
        | some cmdSpan =>
          match findDeclarationForCommand nodesInFile cmdSpan with
          | none => continue
          | some decl =>
            if (g.nodes.find? fun n => n.role == "step" && n.parentDecl? == some decl.id).isSome then
              continue
            let records ← walkInfoTree result.fileMap relFile none tree #[]
            let candidates := buildCandidates result.fileMap relFile records
            let built := buildStepNodes decl result.content candidates
            stepNodes := stepNodes ++ built
  if stepNodes.isEmpty then
    return g
  else
    let allNodes := (g.nodes ++ stepNodes).qsort fun a b => a.id < b.id
    return { g with nodes := allNodes }

end ProofZoom.InfoSteps
