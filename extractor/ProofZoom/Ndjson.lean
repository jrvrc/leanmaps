import Lean
import ProofZoom.Types
import ProofZoom.Json
import ProofZoom.Bundle

open Lean

namespace ProofZoom.Ndjson

/-- Streaming Phase-1 export format version. -/
def streamFormatVersion : String := "1.0.0"

private abbrev NatMap := Std.TreeMap String Nat
private abbrev NatArrayMap := Std.TreeMap String (Array Nat)
private abbrev StringMap := Std.TreeMap String String
private abbrev BoolMap := Std.TreeMap String Bool

private def natJson (n : Nat) : Json := Json.num (JsonNumber.fromNat n)

private def addField (j : Json) (key : String) (value : Json) : Json :=
  match j with
  | .obj kvs => .obj (kvs.insert key value)
  | other => other

private def isSortedBy {α : Type} [Inhabited α] (key : α → String) (xs : Array α) : Bool := Id.run do
  for i in [1:xs.size] do
    if key xs[i - 1]! > key xs[i]! then
      return false
  return true

private def putLine (h : IO.FS.Handle) (text : String) : IO Unit := do
  h.putStr text
  h.putStr "\n"

private def nodeLine (idx : Nat) (n : Node) : Json :=
  addField (nodeToJson n) "index" (natJson idx)

private def edgeLine (idxMap : NatMap) (e : Edge) : Json :=
  let fromIdx := idxMap.get? e.fromId |>.getD 0
  let toIdx := idxMap.get? e.toId |>.getD 0
  Json.mkObj [
    ("fromIndex", natJson fromIdx),
    ("toIndex", natJson toIdx),
    ("kind", Json.str e.kind),
    ("isTransitive", Json.bool e.isTransitive)
  ]

private def clusterLine (idx : Nat) (nodeIdx : NatMap) (clusterIdx : NatMap)
    (c : Cluster) : Json :=
  let rootIdx := nodeIdx.get? c.rootId |>.getD 0
  let parentIdx : Json :=
    match c.parentClusterId with
    | some pid =>
      match clusterIdx.get? pid with
      | some i => natJson i
      | none => Json.null
    | none => Json.null
  let memberIndices := c.memberIds.map fun mid =>
    natJson (nodeIdx.get? mid |>.getD 0)
  let childIndices := c.childClusterIds.map fun cid =>
    natJson (clusterIdx.get? cid |>.getD 0)
  Json.mkObj [
    ("index", natJson idx),
    ("id", Json.str c.id),
    ("label", Json.str c.label),
    ("rootIndex", natJson rootIdx),
    ("parentClusterIndex", parentIdx),
    ("depth", natJson c.depth),
    ("memberIndices", Json.arr memberIndices),
    ("childClusterIndices", Json.arr childIndices),
    ("boundaryCounts", ProofZoom.boundaryCountsToJson c.boundaryCounts),
    ("containsSorry", Json.bool c.containsSorry),
    ("containsNonStandardAxiom", Json.bool c.containsNonStandardAxiom),
    ("containsNativeDecide", Json.bool c.containsNativeDecide)
  ]

private structure ModuleStats where
  nodeCount        : Nat
  declarationCount : Nat
  stepCount        : Nat
  isProjectModule  : Bool
  sourceFile       : String

private def collectModuleStats (nodes : Array Node) : Std.TreeMap String ModuleStats := Id.run do
  let mut stats : Std.TreeMap String ModuleStats := {}
  for n in nodes do
    let prev := stats.get? n.module
    let cur := match prev with
      | some s => s
      | none => { nodeCount := 0, declarationCount := 0, stepCount := 0,
                  isProjectModule := false, sourceFile := "" : ModuleStats }
    let next : ModuleStats := {
      cur with
      nodeCount := cur.nodeCount + 1
      declarationCount := cur.declarationCount + (if n.role == "step" then 0 else 1)
      stepCount := cur.stepCount + (if n.role == "step" then 1 else 0)
      isProjectModule := cur.isProjectModule || n.isProjectLocal
      sourceFile :=
        if cur.sourceFile.isEmpty then
          match n.source? with
          | some span => span.file
          | none => ""
        else cur.sourceFile
    }
    stats := stats.insert n.module next
  return stats

/--
Stream a graph as canonical sorted NDJSON files (`nodes.ndjson`, `edges.ndjson`,
`clusters.ndjson`, `modules.ndjson`, `meta.json`) for the offline DuckDB/Parquet
indexer. Each record is written with `Json.compress` directly to a buffered
handle so no single giant JSON document is ever materialized in memory.
-/
def writeStreamNdjson (g : Graph) (dir : System.FilePath) : IO Unit := do
  IO.FS.createDirAll dir
  let nodes :=
    if isSortedBy (fun (n : Node) => n.id) g.nodes then g.nodes
    else g.nodes.qsort fun a b => a.id < b.id
  let clusters :=
    if isSortedBy (fun (c : Cluster) => c.id) g.clusters then g.clusters
    else g.clusters.qsort fun a b => a.id < b.id

  let nodeIdx : NatMap := Id.run do
    let mut m : NatMap := {}
    for i in [:nodes.size] do
      m := m.insert nodes[i]!.id i
    return m
  let clusterIdx : NatMap := Id.run do
    let mut m : NatMap := {}
    for i in [:clusters.size] do
      m := m.insert clusters[i]!.id i
    return m
  let moduleStats := collectModuleStats nodes

  IO.FS.withFile (dir / "nodes.ndjson") .write fun h => do
    for i in [:nodes.size] do
      putLine h ((nodeLine i nodes[i]!).compress)

  IO.FS.withFile (dir / "edges.ndjson") .write fun h => do
    for e in g.edges do
      putLine h ((edgeLine nodeIdx e).compress)

  IO.FS.withFile (dir / "clusters.ndjson") .write fun h => do
    for i in [:clusters.size] do
      putLine h ((clusterLine i nodeIdx clusterIdx clusters[i]!).compress)

  IO.FS.withFile (dir / "modules.ndjson") .write fun h => do
    let entries := moduleStats.toArray.qsort fun a b => a.1 < b.1
    for (moduleName, s) in entries do
      let line := Json.mkObj [
        ("module", Json.str moduleName),
        ("file", Json.str s.sourceFile),
        ("nodeCount", natJson s.nodeCount),
        ("declarationCount", natJson s.declarationCount),
        ("stepCount", natJson s.stepCount),
        ("isProjectModule", Json.bool s.isProjectModule)
      ]
      putLine h line.compress

  let metaJson := Json.mkObj [
    ("streamFormatVersion", Json.str streamFormatVersion),
    ("schemaVersion", Json.str g.schemaVersion),
    ("generator", Json.str g.generator),
    ("target", Json.str g.target),
    ("meta", ProofZoom.metaToJson g.metaInfo),
    ("trustBoundary", ProofZoom.Bundle.trustBoundaryJson g),
    ("nodeCount", natJson nodes.size),
    ("edgeCount", natJson g.edges.size),
    ("clusterCount", natJson clusters.size)
  ]
  IO.FS.writeFile (dir / "meta.json") (metaJson.pretty ++ "\n")

end ProofZoom.Ndjson
