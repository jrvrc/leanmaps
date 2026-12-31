import LeanMaps.Types
import Lean

open Lean

namespace LeanMaps

private def sourceToJson (s : SourceSpan) : Json :=
  Json.mkObj [
    ("file", Json.str s.file),
    ("startLine", Json.num (JsonNumber.fromNat s.startLine)),
    ("startColumn", Json.num (JsonNumber.fromNat s.startColumn)),
    ("endLine", Json.num (JsonNumber.fromNat s.endLine)),
    ("endColumn", Json.num (JsonNumber.fromNat s.endColumn))
  ]

private def stringArrayToJson (xs : Array String) : Json :=
  Json.arr (xs.map Json.str)

private def prominenceBreakdownToJson (b : ProminenceBreakdown) : Json :=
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

private def theoremSignaturePartsToJson (p : TheoremSignatureParts) : Json :=
  Json.mkObj [
    ("binders", stringArrayToJson p.binders),
    ("hypotheses", stringArrayToJson p.hypotheses),
    ("conclusion", Json.str p.conclusion)
  ]

private def definitionSignaturePartsToJson (p : DefinitionSignatureParts) : Json :=
  let fields := [
    ("params", stringArrayToJson p.params),
    ("returnType", Json.str p.returnType)
  ]
  let fields := match p.bodyPreview with
    | some b => fields ++ [("bodyPreview", Json.str b)]
    | none => fields
  Json.mkObj fields

private def signaturePartsToJson : SignatureParts → Json
  | .theoremParts p => theoremSignaturePartsToJson p
  | .definitionParts p => definitionSignaturePartsToJson p

private def goalStateToJson (g : GoalState) : Json :=
  let fields := [
    ("hypotheses", stringArrayToJson g.hypotheses),
    ("target", Json.str g.target)
  ]
  let fields := match g.caseName? with
    | some c => fields ++ [("caseName", Json.str c)]
    | none => fields
  Json.mkObj fields

private def proofStateToJson (s : ProofState) : Json :=
  Json.mkObj [
    ("goals", Json.arr (s.goals.map goalStateToJson))
  ]

private def hypothesisChangeToJson (c : HypothesisChange) : Json :=
  Json.mkObj [
    ("name", Json.str c.name),
    ("before", Json.str c.before),
    ("after", Json.str c.after)
  ]

private def proofStateDiffToJson (d : ProofStateDiff) : Json :=
  Json.mkObj [
    ("addedHypotheses", stringArrayToJson d.addedHypotheses),
    ("removedHypotheses", stringArrayToJson d.removedHypotheses),
    ("changedHypotheses", Json.arr (d.changedHypotheses.map hypothesisChangeToJson)),
    ("goalBefore", Json.str d.goalBefore),
    ("goalAfter", Json.str d.goalAfter)
  ]

private def nodeToJson (n : Node) : Json :=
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

private def edgeToJson (e : Edge) : Json :=
  Json.mkObj [
    ("id", Json.str e.id),
    ("from", Json.str e.fromId),
    ("to", Json.str e.toId),
    ("kind", Json.str e.kind),
    ("isTransitive", Json.bool e.isTransitive)
  ]

private def boundaryCountsToJson (b : BoundaryCounts) : Json :=
  Json.mkObj [
    ("incoming", Json.num (JsonNumber.fromNat b.incoming)),
    ("outgoing", Json.num (JsonNumber.fromNat b.outgoing)),
    ("incomingProof", Json.num (JsonNumber.fromNat b.incomingProof)),
    ("outgoingProof", Json.num (JsonNumber.fromNat b.outgoingProof)),
    ("incomingType", Json.num (JsonNumber.fromNat b.incomingType)),
    ("outgoingType", Json.num (JsonNumber.fromNat b.outgoingType))
  ]

private def clusterToJson (c : Cluster) : Json :=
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
    ("containsNonStandardAxiom", Json.bool c.containsNonStandardAxiom)
  ]

private def metaToJson (m : GraphMeta) : Json :=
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

end LeanMaps
