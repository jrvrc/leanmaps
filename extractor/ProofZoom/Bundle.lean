import Lean
import ProofZoom.Types
import ProofZoom.Json
import ProofZoom.Gzip

open Lean

namespace ProofZoom.Bundle

private abbrev NatMap := Std.TreeMap String Nat
private abbrev StringMap := Std.TreeMap String String
private abbrev NatArrayMap := Std.TreeMap String (Array Nat)
private abbrev ClusterIndexMap := Std.TreeMap String Nat

def bundleFormatVersion : String := "1.0.0"

private def isSlugChar (c : Char) : Bool :=
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
    (c >= '0' && c <= '9') || c == '_' || c == '-'

private def slugBase (moduleName : String) : String :=
  let mapped := moduleName.toList.map fun c => if isSlugChar c then c else '_'
  if mapped.isEmpty then "_unassigned" else String.ofList mapped

private def truncatePreview (maxChars : Nat) (s : String) : String :=
  let parts := (s.splitOn "\n").map (fun p => p.trimAscii.toString) |>.filter (fun p => !p.isEmpty)
  let joined := parts.foldl (fun acc p => if acc.isEmpty then p else acc ++ " " ++ p) ""
  let chars := joined.toList
  if chars.length <= maxChars then joined
  else String.ofList (chars.take (maxChars - 1)) ++ "…"

private def natJson (n : Nat) : Json := Json.num (JsonNumber.fromNat n)

private def optStringField (fields : List (String × Json)) (key : String)
    (value? : Option String) : List (String × Json) :=
  match value? with
  | some v => fields ++ [(key, Json.str v)]
  | none => fields

private def compactNodeToJson (idxMap : NatMap) (i : Nat) (n : Node) : Json :=
  let fields := [
    ("index", natJson i),
    ("id", Json.str n.id),
    ("name", Json.str n.name),
    ("role", Json.str n.role),
    ("declarationKind", Json.str n.declarationKind),
    ("module", Json.str n.module),
    ("isProjectLocal", Json.bool n.isProjectLocal),
    ("source", match n.source? with
      | some s => ProofZoom.sourceToJson s
      | none => Json.null),
    ("statementPreview", Json.str (truncatePreview 220 n.statement)),
    ("axioms", ProofZoom.stringArrayToJson n.axioms),
    ("nonStandardAxioms", ProofZoom.stringArrayToJson n.nonStandardAxioms),
    ("hasSorry", Json.bool n.hasSorry),
    ("usesNativeDecide", Json.bool n.usesNativeDecide),
    ("isPlumbing", Json.bool n.isPlumbing),
    ("plumbingReason", match n.plumbingReason with
      | some r => Json.str r
      | none => Json.null),
    ("prominence", natJson n.prominence),
    ("prominenceBreakdown", ProofZoom.prominenceBreakdownToJson n.prominenceBreakdown),
    ("isLandmark", Json.bool n.isLandmark)
  ]
  let fields := match n.parentDecl? with
    | some parentId =>
      match idxMap.get? parentId with
      | some pi => fields ++ [("parentIndex", natJson pi)]
      | none => fields
    | none => fields
  let fields := optStringField fields "stepKind" n.stepKind?
  let fields := match n.stepOrder? with
    | some order => fields ++ [("stepOrder", natJson order)]
    | none => fields
  let fields := optStringField fields "label" n.label?
  let fields := optStringField fields "stepName" n.stepName?
  Json.mkObj fields

private def detailNodeToJson (i : Nat) (n : Node) : Json :=
  let fields := [
    ("index", natJson i),
    ("id", Json.str n.id),
    ("statement", Json.str n.statement)
  ]
  let fields := optStringField fields "sourceSnippet" n.sourceSnippet?
  let fields := match n.signatureParts? with
    | some parts => fields ++ [("signatureParts", ProofZoom.signaturePartsToJson parts)]
    | none => fields
  let fields := match n.stateBefore? with
    | some s => fields ++ [("stateBefore", ProofZoom.proofStateToJson s)]
    | none => fields
  let fields := match n.stateAfter? with
    | some s => fields ++ [("stateAfter", ProofZoom.proofStateToJson s)]
    | none => fields
  let fields := match n.stateDiff? with
    | some d => fields ++ [("stateDiff", ProofZoom.proofStateDiffToJson d)]
    | none => fields
  Json.mkObj fields

private def edgeTupleToJson (idxMap : NatMap) (e : Edge) : Json :=
  let fromIdx := idxMap.get? e.fromId |>.getD 0
  let toIdx := idxMap.get? e.toId |>.getD 0
  let flags := (if e.kind == "proof" then 1 else 0) + (if e.isTransitive then 2 else 0)
  Json.arr #[natJson fromIdx, natJson toIdx, natJson flags]

private def compactClusterToJson (nodeIdx : NatMap) (clusterIdx : ClusterIndexMap)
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

private structure ShardInfo where
  moduleName : String
  slug       : String
  file       : String
  bytes      : Nat
  nodeCount  : Nat
  isProject  : Bool

private def buildModuleSlugMap (modules : Array String) : StringMap := Id.run do
  let mut used : NatMap := {}
  let mut result : StringMap := {}
  for m in modules do
    let base := slugBase m
    let prev := used.get? base |>.getD 0
    let slug := if prev == 0 then base else s!"{base}_{prev + 1}"
    used := used.insert base (prev + 1)
    result := result.insert m slug
  return result

def trustBoundaryJson (g : Graph) : Json :=
  let hasSorry := g.nodes.any fun n =>
    n.hasSorry || n.role == "sorry" || n.name == "sorryAx"
  let nonStandardCount := (g.nodes.filter fun n => n.nonStandardAxioms.size > 0).size
  let nativeCount := (g.nodes.filter fun n => n.usesNativeDecide).size
  let fixedTrust := (nativeDecideTrustAxioms.filter fun a =>
    g.nodes.any fun n => n.name == a || n.id == a || n.axioms.contains a)
  let generatedTrust := (g.nodes.filter fun n =>
    n.role == "axiom" && isNativeDecideTrustAxiom n.name).map fun n => n.name
  let sortedTrust := (fixedTrust ++ generatedTrust).qsort fun a b => a < b
  let trustAxioms := sortedTrust.foldl (init := #[]) fun acc a =>
    match acc.back? with
    | some last => if last == a then acc else acc.push a
    | none => acc.push a
  Json.mkObj [
    ("hasSorry", Json.bool hasSorry),
    ("containsNonStandardAxiom", Json.bool (nonStandardCount > 0)),
    ("usesNativeDecide", Json.bool (nativeCount > 0)),
    ("nonStandardAxiomCount", natJson nonStandardCount),
    ("usesNativeDecideCount", natJson nativeCount),
    ("compilerTrustAxioms", ProofZoom.stringArrayToJson trustAxioms)
  ]

private def l0Json (g : Graph) (nodeIdx : NatMap) : Json :=
  let nodeMap := g.nodes.foldl (init := ({} : Std.TreeMap String Node)) fun m n =>
    m.insert n.id n
  let landmarkJson := g.landmarks.filterMap fun id =>
    match nodeMap.get? id with
    | none => none
    | some n =>
      some <| Json.mkObj [
        ("index", natJson (nodeIdx.get? id |>.getD 0)),
        ("id", Json.str n.id),
        ("name", Json.str n.name),
        ("role", Json.str n.role),
        ("module", Json.str n.module),
        ("prominence", natJson n.prominence),
        ("hasSorry", Json.bool n.hasSorry),
        ("usesNativeDecide", Json.bool n.usesNativeDecide)
      ]
  Json.mkObj [
    ("target", Json.str g.target),
    ("landmarks", Json.arr landmarkJson)
  ]

/-- Remove stale detail shards from a previous run so the bundle directory is
exactly reproducible from the emitted files. -/
private def cleanDetailsDir (detailsDir : System.FilePath) : IO Unit := do
  let entries ← detailsDir.readDir
  for entry in entries do
    if !(← entry.path.isDir) && entry.fileName.endsWith ".json.gz" then
      IO.FS.removeFile entry.path

/--
Write a deterministic, byte-identical sharded tile bundle into `dir`:
- `manifest.json` (tiny entry point with stats, trust summary, module shards, L0)
- `skeleton.json.gz` (integer-indexed declaration DAG + cluster hierarchy, compact nodes)
- `details/<module-slug>.json.gz` (heavy statement/snippet/signature/step details)
-/
def writeBundle (g : Graph) (dir : System.FilePath) : IO Unit := do
  let detailsDir := dir / "details"
  IO.FS.createDirAll detailsDir
  cleanDetailsDir detailsDir

  let nodeIdx : NatMap := Id.run do
    let mut m : NatMap := {}
    for i in [:g.nodes.size] do
      m := m.insert g.nodes[i]!.id i
    return m
  let clusterIdx : ClusterIndexMap := Id.run do
    let mut m : ClusterIndexMap := {}
    for i in [:g.clusters.size] do
      m := m.insert g.clusters[i]!.id i
    return m
  let moduleNodes : NatArrayMap := Id.run do
    let mut m : NatArrayMap := {}
    for i in [:g.nodes.size] do
      let modName := g.nodes[i]!.module
      let prev := m.get? modName |>.getD #[]
      m := m.insert modName (prev.push i)
    return m
  let modules := moduleNodes.toArray.map (·.1)
  let moduleSlugs := buildModuleSlugMap modules
  let projectModules : Std.TreeMap String Bool := Id.run do
    let mut m : Std.TreeMap String Bool := {}
    for n in g.nodes do
      if n.isProjectLocal then
        m := m.insert n.module true
    return m

  let mut shardInfos : Array ShardInfo := #[]
  for moduleName in modules do
    let indices := moduleNodes.get? moduleName |>.getD #[]
    let slug := moduleSlugs.get? moduleName |>.getD (slugBase moduleName)
    let relFile := s!"details/{slug}.json.gz"
    let detailNodesJson := indices.map fun i =>
      detailNodeToJson i g.nodes[i]!
    let shardJson := Json.mkObj [
      ("bundleFormatVersion", Json.str bundleFormatVersion),
      ("schemaVersion", Json.str graphSchemaVersion),
      ("module", Json.str moduleName),
      ("slug", Json.str slug),
      ("nodes", Json.arr detailNodesJson)
    ]
    let text := shardJson.pretty ++ "\n"
    let gz := Gzip.gzipText text
    IO.FS.writeBinFile (dir / relFile) gz
    shardInfos := shardInfos.push {
      moduleName := moduleName
      slug := slug
      file := relFile
      bytes := gz.size
      nodeCount := indices.size
      isProject := projectModules.contains moduleName
    }

  let skeletonNodesJson := (List.range g.nodes.size |>.toArray).map fun i =>
    compactNodeToJson nodeIdx i g.nodes[i]!
  let edgeTuples := g.edges.map (edgeTupleToJson nodeIdx)
  let landmarkIndices := g.landmarks.map fun id =>
    natJson (nodeIdx.get? id |>.getD 0)
  let compactClusters := g.clusters.map (compactClusterToJson nodeIdx clusterIdx)
  let skeletonJson := Json.mkObj [
    ("bundleFormatVersion", Json.str bundleFormatVersion),
    ("schemaVersion", Json.str graphSchemaVersion),
    ("generator", Json.str graphGenerator),
    ("target", Json.str g.target),
    ("nodes", Json.arr skeletonNodesJson),
    ("edges", Json.arr edgeTuples),
    ("landmarks", Json.arr landmarkIndices),
    ("clusters", Json.arr compactClusters),
    ("meta", ProofZoom.metaToJson g.metaInfo)
  ]
  let skeletonText := skeletonJson.pretty ++ "\n"
  let skeletonGz := Gzip.gzipText skeletonText
  IO.FS.writeBinFile (dir / "skeleton.json.gz") skeletonGz

  let stepCount := (g.nodes.filter fun n => n.role == "step").size
  let statsJson := Json.mkObj [
    ("nodeCount", natJson g.metaInfo.nodeCount),
    ("edgeCount", natJson g.metaInfo.edgeCount),
    ("clusterCount", natJson g.metaInfo.clusterCount),
    ("landmarkCount", natJson g.metaInfo.landmarkCount),
    ("plumbingCount", natJson g.metaInfo.plumbingCount),
    ("transitiveEdgeCount", natJson g.metaInfo.transitiveEdgeCount),
    ("declarationCount", natJson (g.nodes.size - stepCount)),
    ("stepCount", natJson stepCount),
    ("moduleCount", natJson modules.size)
  ]
  let modulesJson := shardInfos.map fun s => Json.mkObj [
    ("module", Json.str s.moduleName),
    ("file", Json.str s.file),
    ("bytes", natJson s.bytes),
    ("nodeCount", natJson s.nodeCount),
    ("isProjectModule", Json.bool s.isProject)
  ]
  let manifestJson := Json.mkObj [
    ("bundleFormatVersion", Json.str bundleFormatVersion),
    ("schemaVersion", Json.str graphSchemaVersion),
    ("generator", Json.str graphGenerator),
    ("target", Json.str g.target),
    ("title", Json.str g.target),
    ("skeleton", Json.mkObj [
      ("file", Json.str "skeleton.json.gz"),
      ("bytes", natJson skeletonGz.size)
    ]),
    ("stats", statsJson),
    ("trustBoundary", trustBoundaryJson g),
    ("modules", Json.arr modulesJson),
    ("l0", l0Json g nodeIdx)
  ]
  IO.FS.writeFile (dir / "manifest.json") (manifestJson.pretty ++ "\n")

end ProofZoom.Bundle
