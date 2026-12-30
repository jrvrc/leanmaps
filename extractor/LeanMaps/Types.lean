namespace LeanMaps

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

structure BoundaryEdge where
  id        : String
  fromId    : String
  toId      : String
  kind      : String
  direction : String
  deriving Repr, Inhabited, BEq

/-- A dominator-tree chapter cluster with an explicit, honest boundary contract. -/
structure Cluster where
  id                     : String
  label                  : String
  rootId                 : String
  parentClusterId        : Option String
  depth                  : Nat
  memberIds              : Array String
  childClusterIds        : Array String
  boundaryEdges          : Array BoundaryEdge
  containsSorry          : Bool
  containsNonStandardAxiom : Bool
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

def graphSchemaVersion : String := "1.3.0"

def graphGenerator : String := "leanmaps-extractor"

end LeanMaps
