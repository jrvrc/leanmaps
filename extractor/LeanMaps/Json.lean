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

private def nodeToJson (n : Node) : Json :=
  Json.mkObj [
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
    ("isPlumbing", Json.bool n.isPlumbing)
  ]

private def edgeToJson (e : Edge) : Json :=
  Json.mkObj [
    ("id", Json.str e.id),
    ("from", Json.str e.fromId),
    ("to", Json.str e.toId),
    ("kind", Json.str e.kind),
    ("isTransitive", Json.bool e.isTransitive)
  ]

private def metaToJson (m : GraphMeta) : Json :=
  Json.mkObj [
    ("nodeCount", Json.num (JsonNumber.fromNat m.nodeCount)),
    ("edgeCount", Json.num (JsonNumber.fromNat m.edgeCount)),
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
    ("meta", metaToJson g.metaInfo)
  ]

end LeanMaps
