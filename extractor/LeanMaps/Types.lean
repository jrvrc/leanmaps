namespace LeanMaps

structure SourceSpan where
  file        : String
  startLine   : Nat
  startColumn : Nat
  endLine     : Nat
  endColumn   : Nat
  deriving Repr, Inhabited, BEq

structure Node where
  id               : String
  name             : String
  role             : String
  declarationKind  : String
  module           : String
  isProjectLocal   : Bool
  source?          : Option SourceSpan
  statement        : String
  axioms           : Array String
  nonStandardAxioms : Array String
  hasSorry         : Bool
  isPlumbing       : Bool
  deriving Repr, Inhabited

structure Edge where
  id           : String
  fromId       : String
  toId         : String
  kind         : String
  isTransitive : Bool
  deriving Repr, Inhabited, BEq

structure GraphMeta where
  nodeCount  : Nat
  edgeCount  : Nat
  modules    : Array String
  toolchain  : String
  leanVersion : String
  deriving Repr, Inhabited

structure Graph where
  schemaVersion : String
  generator     : String
  target        : String
  nodes         : Array Node
  edges         : Array Edge
  metaInfo      : GraphMeta
  deriving Repr, Inhabited

def graphSchemaVersion : String := "1.0.0"

def graphGenerator : String := "leanmaps-extractor"

end LeanMaps
