import ProofZoom.Types
import Lean

open Lean

namespace ProofZoom

def sourceToJson (s : SourceSpan) : Json :=
  Json.mkObj [
    ("file", Json.str s.file),
    ("startLine", Json.num (JsonNumber.fromNat s.startLine)),
    ("startColumn", Json.num (JsonNumber.fromNat s.startColumn)),
    ("endLine", Json.num (JsonNumber.fromNat s.endLine)),
    ("endColumn", Json.num (JsonNumber.fromNat s.endColumn))
  ]

def stringArrayToJson (xs : Array String) : Json :=
  Json.arr (xs.map Json.str)

def prominenceBreakdownToJson (b : ProminenceBreakdown) : Json :=
  Json.mkObj [
    ("dominatorSubtreeSize", Json.num (JsonNumber.fromNat b.dominatorSubtreeSize)),
    ("subtreeScore", Json.num (JsonNumber.fromNat b.subtreeScore)),
    ("proofFanIn", Json.num (JsonNumber.fromNat b.proofFanIn)),
    ("fanInScore", Json.num (JsonNumber.fromNat b.fanInScore)),
    ("localScore", Json.num (JsonNumber.fromNat b.localScore)),
    ("hiddenProofSize", Json.num (JsonNumber.fromNat b.hiddenProofSize)),
    ("statementComplexity", Json.num (JsonNumber.fromNat b.statementComplexity)),
    ("compressionRatio", Json.num (JsonNumber.fromNat b.compressionRatio))
  ]

def theoremSignaturePartsToJson (p : TheoremSignatureParts) : Json :=
  Json.mkObj [
    ("binders", stringArrayToJson p.binders),
    ("hypotheses", stringArrayToJson p.hypotheses),
    ("conclusion", Json.str p.conclusion)
  ]

def definitionSignaturePartsToJson (p : DefinitionSignatureParts) : Json :=
  let fields := [
    ("params", stringArrayToJson p.params),
    ("returnType", Json.str p.returnType)
  ]
  let fields := match p.bodyPreview with
    | some b => fields ++ [("bodyPreview", Json.str b)]
    | none => fields
  Json.mkObj fields

def signaturePartsToJson : SignatureParts → Json
  | .theoremParts p => theoremSignaturePartsToJson p
  | .definitionParts p => definitionSignaturePartsToJson p

def goalStateToJson (g : GoalState) : Json :=
  let fields := [
    ("hypotheses", stringArrayToJson g.hypotheses),
    ("target", Json.str g.target)
  ]
  let fields := match g.caseName? with
    | some c => fields ++ [("caseName", Json.str c)]
    | none => fields
  Json.mkObj fields

def proofStateToJson (s : ProofState) : Json :=
  Json.mkObj [
    ("goals", Json.arr (s.goals.map goalStateToJson))
  ]

def hypothesisChangeToJson (c : HypothesisChange) : Json :=
  Json.mkObj [
    ("name", Json.str c.name),
    ("before", Json.str c.before),
    ("after", Json.str c.after)
  ]

def proofStateDiffToJson (d : ProofStateDiff) : Json :=
  Json.mkObj [
    ("addedHypotheses", stringArrayToJson d.addedHypotheses),
    ("removedHypotheses", stringArrayToJson d.removedHypotheses),
    ("changedHypotheses", Json.arr (d.changedHypotheses.map hypothesisChangeToJson)),
    ("goalBefore", Json.str d.goalBefore),
    ("goalAfter", Json.str d.goalAfter)
  ]

def nodeToJson (n : Node) : Json :=
  let fields := [
    ("id", Json.str n.id),
    ("name", Json.str n.name),
    ("role", Json.str n.role),
    ("declarationKind", Json.str n.declarationKind),
    ("module", Json.str n.module),
    ("isProjectLocal", Json.bool n.isProjectLocal),
    ("source", match n.source? with
      | some s => sourceToJson s
      | none => Json.null),
    ("statement", Json.str n.statement),
    ("axioms", stringArrayToJson n.axioms),
    ("nonStandardAxioms", stringArrayToJson n.nonStandardAxioms),
    ("hasSorry", Json.bool n.hasSorry),
    ("usesNativeDecide", Json.bool n.usesNativeDecide),
    ("isPlumbing", Json.bool n.isPlumbing),
    ("plumbingReason", match n.plumbingReason with
      | some r => Json.str r
      | none => Json.null),
    ("prominence", Json.num (JsonNumber.fromNat n.prominence)),
    ("prominenceBreakdown", prominenceBreakdownToJson n.prominenceBreakdown),
    ("isLandmark", Json.bool n.isLandmark)
  ]
  let fields := match n.sourceSnippet? with
    | some s => fields ++ [("sourceSnippet", Json.str s)]
    | none => fields
  let fields := match n.signatureParts? with
    | some p => fields ++ [("signatureParts", signaturePartsToJson p)]
    | none => fields
  let fields := match n.parentDecl? with
    | some parent => fields ++ [("parentDecl", Json.str parent)]
    | none => fields
  let fields := match n.stepKind? with
    | some kind => fields ++ [("stepKind", Json.str kind)]
    | none => fields
  let fields := match n.stepOrder? with
    | some order => fields ++ [("stepOrder", Json.num (JsonNumber.fromNat order))]
    | none => fields
  let fields := match n.label? with
    | some label => fields ++ [("label", Json.str label)]
    | none => fields
  let fields := match n.stepName? with
    | some name => fields ++ [("stepName", Json.str name)]
    | none => fields
  let fields := match n.stateBefore? with
    | some s => fields ++ [("stateBefore", proofStateToJson s)]
    | none => fields
  let fields := match n.stateAfter? with
    | some s => fields ++ [("stateAfter", proofStateToJson s)]
    | none => fields
  let fields := match n.stateDiff? with
    | some d => fields ++ [("stateDiff", proofStateDiffToJson d)]
    | none => fields
  Json.mkObj fields

def edgeToJson (e : Edge) : Json :=
  Json.mkObj [
    ("id", Json.str e.id),
    ("from", Json.str e.fromId),
    ("to", Json.str e.toId),
    ("kind", Json.str e.kind),
    ("isTransitive", Json.bool e.isTransitive)
  ]

def boundaryCountsToJson (b : BoundaryCounts) : Json :=
  Json.mkObj [
    ("incoming", Json.num (JsonNumber.fromNat b.incoming)),
    ("outgoing", Json.num (JsonNumber.fromNat b.outgoing)),
    ("incomingProof", Json.num (JsonNumber.fromNat b.incomingProof)),
    ("outgoingProof", Json.num (JsonNumber.fromNat b.outgoingProof)),
    ("incomingType", Json.num (JsonNumber.fromNat b.incomingType)),
    ("outgoingType", Json.num (JsonNumber.fromNat b.outgoingType))
  ]

def clusterToJson (c : Cluster) : Json :=
  Json.mkObj [
    ("id", Json.str c.id),
    ("label", Json.str c.label),
    ("rootId", Json.str c.rootId),
    ("parentClusterId", match c.parentClusterId with
      | some p => Json.str p
      | none => Json.null),
    ("depth", Json.num (JsonNumber.fromNat c.depth)),
    ("memberIds", stringArrayToJson c.memberIds),
    ("childClusterIds", stringArrayToJson c.childClusterIds),
    ("boundaryCounts", boundaryCountsToJson c.boundaryCounts),
    ("containsSorry", Json.bool c.containsSorry),
    ("containsNonStandardAxiom", Json.bool c.containsNonStandardAxiom),
    ("containsNativeDecide", Json.bool c.containsNativeDecide)
  ]

def metaToJson (m : GraphMeta) : Json :=
  Json.mkObj [
    ("nodeCount", Json.num (JsonNumber.fromNat m.nodeCount)),
    ("edgeCount", Json.num (JsonNumber.fromNat m.edgeCount)),
    ("plumbingCount", Json.num (JsonNumber.fromNat m.plumbingCount)),
    ("transitiveEdgeCount", Json.num (JsonNumber.fromNat m.transitiveEdgeCount)),
    ("clusterCount", Json.num (JsonNumber.fromNat m.clusterCount)),
    ("landmarkCount", Json.num (JsonNumber.fromNat m.landmarkCount)),
    ("modules", stringArrayToJson m.modules),
    ("toolchain", Json.str m.toolchain),
    ("leanVersion", Json.str m.leanVersion)
  ]

def graphToJson (g : Graph) : Json :=
  Json.mkObj [
    ("schemaVersion", Json.str g.schemaVersion),
    ("generator", Json.str g.generator),
    ("target", Json.str g.target),
    ("nodes", Json.arr (g.nodes.map nodeToJson)),
    ("edges", Json.arr (g.edges.map edgeToJson)),
    ("landmarks", stringArrayToJson g.landmarks),
    ("clusters", Json.arr (g.clusters.map clusterToJson)),
    ("meta", metaToJson g.metaInfo)
  ]

def graphToJsonText (g : Graph) : String :=
  (graphToJson g).pretty ++ "\n"

def nodesToJson (nodes : Array Node) : Json :=
  Json.arr (nodes.map nodeToJson)

def nodesToJsonText (nodes : Array Node) : String :=
  (nodesToJson nodes).pretty ++ "\n"

/-! ### Minimal deterministic decoders for worker IPC (base graph + step nodes) -/

private def optField? (obj : Std.TreeMap.Raw String Json compare) (key : String) :
    Option Json :=
  match obj.get? key with
  | some Json.null => none
  | other => other

private def decodeStringArray (j : Json) : Except String (Array String) := do
  let arr ← j.getArr?
  arr.mapM fun x => x.getStr?

private def decodeSourceSpan (j : Json) : Except String SourceSpan := do
  return {
    file := ← (← j.getObjVal? "file").getStr?
    startLine := ← (← j.getObjVal? "startLine").getNat?
    startColumn := ← (← j.getObjVal? "startColumn").getNat?
    endLine := ← (← j.getObjVal? "endLine").getNat?
    endColumn := ← (← j.getObjVal? "endColumn").getNat?
  }

private def decodeProminenceBreakdown (j : Json) : Except String ProminenceBreakdown := do
  return {
    dominatorSubtreeSize := ← (← j.getObjVal? "dominatorSubtreeSize").getNat?
    subtreeScore := ← (← j.getObjVal? "subtreeScore").getNat?
    proofFanIn := ← (← j.getObjVal? "proofFanIn").getNat?
    fanInScore := ← (← j.getObjVal? "fanInScore").getNat?
    localScore := ← (← j.getObjVal? "localScore").getNat?
    hiddenProofSize := ← (← j.getObjVal? "hiddenProofSize").getNat?
    statementComplexity := ← (← j.getObjVal? "statementComplexity").getNat?
    compressionRatio := ← (← j.getObjVal? "compressionRatio").getNat?
  }

private def decodeSignatureParts (j : Json) : Except String SignatureParts := do
  let obj ← j.getObj?
  if obj.get? "binders" |>.isSome then
    return .theoremParts {
      binders := ← decodeStringArray (← j.getObjVal? "binders")
      hypotheses := ← decodeStringArray (← j.getObjVal? "hypotheses")
      conclusion := ← (← j.getObjVal? "conclusion").getStr?
    }
  else
    let bodyPreview? ← match optField? obj "bodyPreview" with
      | some v => pure (some (← v.getStr?))
      | none => pure none
    return .definitionParts {
      params := ← decodeStringArray (← j.getObjVal? "params")
      returnType := ← (← j.getObjVal? "returnType").getStr?
      bodyPreview := bodyPreview?
    }

private def decodeGoalState (j : Json) : Except String GoalState := do
  let obj ← j.getObj?
  let caseName? ← match optField? obj "caseName" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  return {
    caseName? := caseName?
    hypotheses := ← decodeStringArray (← j.getObjVal? "hypotheses")
    target := ← (← j.getObjVal? "target").getStr?
  }

private def decodeProofState (j : Json) : Except String ProofState := do
  let goalsJson ← (← j.getObjVal? "goals").getArr?
  let goals ← goalsJson.mapM decodeGoalState
  return { goals := goals }

private def decodeProofStateDiff (j : Json) : Except String ProofStateDiff := do
  let changesJson ← (← j.getObjVal? "changedHypotheses").getArr?
  let changes ← changesJson.mapM fun c => do
    return {
      name := ← (← c.getObjVal? "name").getStr?
      before := ← (← c.getObjVal? "before").getStr?
      after := ← (← c.getObjVal? "after").getStr?
    }
  return {
    addedHypotheses := ← decodeStringArray (← j.getObjVal? "addedHypotheses")
    removedHypotheses := ← decodeStringArray (← j.getObjVal? "removedHypotheses")
    changedHypotheses := changes
    goalBefore := ← (← j.getObjVal? "goalBefore").getStr?
    goalAfter := ← (← j.getObjVal? "goalAfter").getStr?
  }

private def getStr (j : Json) (key : String) : Except String String := do
  (← j.getObjVal? key).getStr?

private def getBool (j : Json) (key : String) : Except String Bool := do
  (← j.getObjVal? key).getBool?

private def getNat (j : Json) (key : String) : Except String Nat := do
  (← j.getObjVal? key).getNat?

private def decodeNode (j : Json) : Except String Node := do
  let obj ← j.getObj?
  let source? ← match optField? obj "source" with
    | some v => pure (some (← decodeSourceSpan v))
    | none => pure none
  let sourceSnippet? ← match optField? obj "sourceSnippet" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let signatureParts? ← match optField? obj "signatureParts" with
    | some v => pure (some (← decodeSignatureParts v))
    | none => pure none
  let plumbingReason ← match optField? obj "plumbingReason" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let parentDecl? ← match optField? obj "parentDecl" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let stepKind? ← match optField? obj "stepKind" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let stepOrder? ← match optField? obj "stepOrder" with
    | some v => pure (some (← v.getNat?))
    | none => pure none
  let label? ← match optField? obj "label" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let stepName? ← match optField? obj "stepName" with
    | some v => pure (some (← v.getStr?))
    | none => pure none
  let stateBefore? ← match optField? obj "stateBefore" with
    | some v => pure (some (← decodeProofState v))
    | none => pure none
  let stateAfter? ← match optField? obj "stateAfter" with
    | some v => pure (some (← decodeProofState v))
    | none => pure none
  let stateDiff? ← match optField? obj "stateDiff" with
    | some v => pure (some (← decodeProofStateDiff v))
    | none => pure none
  return {
    id := ← getStr j "id"
    name := ← getStr j "name"
    role := ← getStr j "role"
    declarationKind := ← getStr j "declarationKind"
    module := ← getStr j "module"
    isProjectLocal := ← getBool j "isProjectLocal"
    source? := source?
    sourceSnippet? := sourceSnippet?
    signatureParts? := signatureParts?
    statement := ← getStr j "statement"
    axioms := ← decodeStringArray (← j.getObjVal? "axioms")
    nonStandardAxioms := ← decodeStringArray (← j.getObjVal? "nonStandardAxioms")
    hasSorry := ← getBool j "hasSorry"
    usesNativeDecide := ← getBool j "usesNativeDecide"
    isPlumbing := ← getBool j "isPlumbing"
    plumbingReason := plumbingReason
    prominence := ← getNat j "prominence"
    prominenceBreakdown := ← decodeProminenceBreakdown (← j.getObjVal? "prominenceBreakdown")
    isLandmark := ← getBool j "isLandmark"
    parentDecl? := parentDecl?
    stepKind? := stepKind?
    stepOrder? := stepOrder?
    label? := label?
    stepName? := stepName?
    stateBefore? := stateBefore?
    stateAfter? := stateAfter?
    stateDiff? := stateDiff?
  }

def parseNodesJson (j : Json) : Except String (Array Node) := do
  let arr ← j.getArr?
  arr.mapM decodeNode

def parseNodesJsonText (text : String) : Except String (Array Node) := do
  let j ← Json.parse text
  parseNodesJson j

def parseGraphNodesJsonText (text : String) : Except String (Array Node) := do
  let j ← Json.parse text
  let nodesJson ← j.getObjVal? "nodes"
  parseNodesJson nodesJson

end ProofZoom
