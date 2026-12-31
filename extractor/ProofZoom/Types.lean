namespace ProofZoom

structure SourceSpan where
  file        : String
  startLine   : Nat
  startColumn : Nat
  endLine     : Nat
  endColumn   : Nat
  deriving Repr, Inhabited, BEq

/-- Explainable components of the deterministic integer prominence score (0..1000). -/
structure ProminenceBreakdown where
  dominatorSubtreeSize : Nat
  subtreeScore         : Nat
  proofFanIn           : Nat
  fanInScore           : Nat
  localScore           : Nat
  hiddenProofSize      : Nat
  statementComplexity  : Nat
  compressionRatio     : Nat
  deriving Repr, Inhabited, BEq

def ProminenceBreakdown.empty : ProminenceBreakdown := {
  dominatorSubtreeSize := 1
  subtreeScore := 0
  proofFanIn := 0
  fanInScore := 0
  localScore := 0
  hiddenProofSize := 0
  statementComplexity := 1
  compressionRatio := 0
}

structure TheoremSignatureParts where
  binders    : Array String
  hypotheses : Array String
  conclusion : String
  deriving Repr, Inhabited, BEq

structure DefinitionSignatureParts where
  params      : Array String
  returnType  : String
  bodyPreview : Option String
  deriving Repr, Inhabited, BEq

inductive SignatureParts where
  | theoremParts (parts : TheoremSignatureParts)
  | definitionParts (parts : DefinitionSignatureParts)
  deriving Repr, Inhabited, BEq

/-- One pretty-printed goal in a deterministic L3 proof-state snapshot. -/
structure GoalState where
  caseName?    : Option String
  hypotheses   : Array String
  target       : String
  deriving Repr, Inhabited, BEq

structure ProofState where
  goals : Array GoalState
  deriving Repr, Inhabited, BEq

structure HypothesisChange where
  name   : String
  before : String
  after  : String
  deriving Repr, Inhabited, BEq

structure ProofStateDiff where
  addedHypotheses   : Array String
  removedHypotheses : Array String
  changedHypotheses : Array HypothesisChange
  goalBefore        : String
  goalAfter         : String
  deriving Repr, Inhabited, BEq

structure Node where
  id               : String
  name             : String
  role             : String
  declarationKind  : String
  module           : String
  isProjectLocal   : Bool
  source?          : Option SourceSpan
  sourceSnippet?   : Option String
  signatureParts?  : Option SignatureParts
  statement        : String
  axioms           : Array String
  nonStandardAxioms : Array String
  hasSorry         : Bool
  usesNativeDecide : Bool
  isPlumbing       : Bool
  plumbingReason   : Option String
  prominence       : Nat
  prominenceBreakdown : ProminenceBreakdown
  isLandmark       : Bool
  parentDecl?      : Option String := none
  stepKind?        : Option String := none
  stepOrder?       : Option Nat := none
  label?           : Option String := none
  stepName?        : Option String := none
  stateBefore?     : Option ProofState := none
  stateAfter?      : Option ProofState := none
  stateDiff?       : Option ProofStateDiff := none
  deriving Repr, Inhabited

structure Edge where
  id           : String
  fromId       : String
  toId         : String
  kind         : String
  isTransitive : Bool
  deriving Repr, Inhabited, BEq

/-- Compact deterministic summary of the exact crossing-edge boundary of a
cluster. Full boundary edge objects are never duplicated into clusters; the
viewer and verifier compute the exact union on demand from `memberIds` + the
top-level `edges` list. -/
structure BoundaryCounts where
  incoming      : Nat
  outgoing      : Nat
  incomingProof : Nat
  outgoingProof : Nat
  incomingType  : Nat
  outgoingType  : Nat
  deriving Repr, Inhabited, BEq

def BoundaryCounts.empty : BoundaryCounts := {
  incoming := 0
  outgoing := 0
  incomingProof := 0
  outgoingProof := 0
  incomingType := 0
  outgoingType := 0
}

/-- A dominator-tree chapter cluster with an explicit, honest boundary contract. -/
structure Cluster where
  id                     : String
  label                  : String
  rootId                 : String
  parentClusterId        : Option String
  depth                  : Nat
  memberIds              : Array String
  childClusterIds        : Array String
  boundaryCounts         : BoundaryCounts
  containsSorry          : Bool
  containsNonStandardAxiom : Bool
  containsNativeDecide   : Bool
  deriving Repr, Inhabited

structure GraphMeta where
  nodeCount            : Nat
  edgeCount            : Nat
  plumbingCount        : Nat
  transitiveEdgeCount  : Nat
  clusterCount         : Nat
  landmarkCount        : Nat
  modules              : Array String
  toolchain            : String
  leanVersion          : String
  deriving Repr, Inhabited

structure Graph where
  schemaVersion : String
  generator     : String
  target        : String
  nodes         : Array Node
  edges         : Array Edge
  landmarks     : Array String
  clusters      : Array Cluster
  metaInfo      : GraphMeta
  deriving Repr, Inhabited

def graphSchemaVersion : String := "3.0.0"

/-- Compiler-trust axioms introduced by `native_decide`. These are part of the
trust boundary just like `sorryAx` and custom axioms and are never plumbing. -/
def nativeDecideTrustAxioms : Array String :=
  #["Lean.ofReduceBool", "Lean.trustCompiler"]

/-- Recognize both modern compiler-trust axioms (`Lean.ofReduceBool`,
`Lean.trustCompiler`) and the generated auxiliary axiom emitted by Lean 4.37.1's
`native_decide` (e.g. `Foo._native.native_decide.ax_1_1`). -/
def isNativeDecideTrustAxiom (name : String) : Bool :=
  name == "Lean.ofReduceBool" || name == "Lean.trustCompiler" ||
    (name.splitOn ".").any (fun seg => seg == "_native") ||
    name.contains "_native.native_decide" || name.contains "_native.nativeDecide"

def graphGenerator : String := "leanmaps-extractor"

end ProofZoom
