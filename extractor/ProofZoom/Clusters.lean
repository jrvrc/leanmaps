import Lean
import ProofZoom.Types
import ProofZoom.Dominators

open Lean

namespace ProofZoom.Clusters

private abbrev BoolMap := Std.TreeMap String Bool
private abbrev StringArrayMap := Std.TreeMap String (Array String)
private abbrev OptionStringMap := Std.TreeMap String (Option String)
private abbrev ClusterMap := Std.TreeMap String Cluster

/--
Maximum number of direct child items (nodes or child clusters) a chapter
cluster may expose before a deterministic secondary grouping pass splits its
siblings into sub-chapters. Small proofs stay flat.
-/
def maxDirectChildren : Nat := 10

/--
Clusters below this member count are considered tiny proofs and stay flat even
if they expose many sibling nodes, preserving the original compact fixture
chapter tree.
-/
def minMembersForGrouping : Nat := 64

private def clusterId (rootId : String) : String :=
  "cluster:" ++ rootId

private partial def nearestClusterAncestor (di : Dominators.Info)
    (rootSet : BoolMap) (id : String) : Option String :=
  match Dominators.immediateDominator? di id with
  | none => none
  | some parent =>
    if rootSet.contains parent then
      some parent
    else
      nearestClusterAncestor di rootSet parent

/-- Count exact crossing edges for a member set in one pass without copying or
storing any edge objects. The exact crossing-edge union is reconstructed on
demand in the viewer / verifier from `memberIds` + the graph's `edges`. -/
private def countBoundary (g : Graph) (memberSet : BoolMap) : BoundaryCounts :=
  g.edges.foldl (init := BoundaryCounts.empty) fun acc e =>
    let fromInside := memberSet.contains e.fromId
    let toInside := memberSet.contains e.toId
    if fromInside == toInside then
      acc
    else if fromInside then
      if e.kind == "proof" then
        { acc with outgoing := acc.outgoing + 1, outgoingProof := acc.outgoingProof + 1 }
      else
        { acc with outgoing := acc.outgoing + 1, outgoingType := acc.outgoingType + 1 }
    else
      if e.kind == "proof" then
        { acc with incoming := acc.incoming + 1, incomingProof := acc.incomingProof + 1 }
      else
        { acc with incoming := acc.incoming + 1, incomingType := acc.incomingType + 1 }

private def nodeMemberFlags (nodeMap : Std.TreeMap String Node)
    (members : Array String) : Bool × Bool × Bool :=
  members.foldl (init := (false, false, false)) fun (sorryFlag, axiomFlag, nativeFlag) id =>
    match nodeMap.get? id with
    | none => (sorryFlag, axiomFlag, nativeFlag)
    | some n =>
      let sorryHere := n.hasSorry || n.role == "sorry" || n.name == "sorryAx"
      let axiomHere := n.nonStandardAxioms.size > 0
      let nativeHere := n.usesNativeDecide || isNativeDecideTrustAxiom n.name ||
        n.axioms.any isNativeDecideTrustAxiom
      (sorryFlag || sorryHere, axiomFlag || axiomHere, nativeFlag || nativeHere)

private def sortedMembers (xs : Array String) : Array String :=
  xs.qsort (fun a b => a < b) |>.foldl (init := #[]) fun acc x =>
    match acc.back? with
    | some last => if last == x then acc else acc.push x
    | none => acc.push x

private def shortNodeName (name : String) : String :=
  match (name.splitOn ".").reverse with
  | last :: _ => if last.isEmpty then name else last
  | [] => name

private def stripBracketIndex (s : String) : String :=
  match s.splitOn " [" with
  | first :: _ => first.trimAscii.toString
  | [] => s

private def isSemanticChapterNode (n : Node) : Bool :=
  n.role != "step" && !n.isPlumbing && n.role != "plumbing"

private def distinctShortNames (limit : Nat) (nodes : Array Node) : Array String :=
  let sorted := nodes.qsort fun a b =>
    if a.prominence != b.prominence then
      a.prominence > b.prominence
    else
      a.id < b.id
  sorted.foldl (init := #[]) fun acc n =>
    if acc.size >= limit then
      acc
    else
      let s := shortNodeName n.name
      if s.isEmpty || acc.contains s then acc else acc.push s

/--
Deterministically name a synthetic grouped chapter after its top one or two
highest-prominence non-plumbing lemma short names. Raw `[2/2.6/7]` chunk indices
are never used as the primary title; the part chain remains only in the
cluster id for a subtle secondary badge in the viewer.
-/
private def chapterNamePool (nodeMap : Std.TreeMap String Node)
    (members : Array String) : Array Node :=
  let semantic := members.filterMap fun id =>
    match nodeMap.get? id with
    | some n => if isSemanticChapterNode n then some n else none
    | none => none
  let localLemmas := semantic.filter fun n =>
    n.isProjectLocal && (n.role == "theorem" || n.role == "lemma")
  let anyLemmas := semantic.filter fun n => n.role == "theorem" || n.role == "lemma"
  if !localLemmas.isEmpty then localLemmas
  else if !anyLemmas.isEmpty then anyLemmas
  else semantic

private def syntheticGroupLabel (nodeMap : Std.TreeMap String Node)
    (members : Array String) (fallback : String) : String :=
  let names := distinctShortNames 2 (chapterNamePool nodeMap members)
  if names.size >= 2 then
    s!"{names[0]!} & {names[1]!}"
  else if names.size == 1 then
    if members.size > 1 then s!"{names[0]!} & helpers" else names[0]!
  else
    let base := shortNodeName (stripBracketIndex fallback)
    if base.isEmpty then "Group" else s!"{base} helpers"

/-! ### Deterministic secondary grouping over flat sibling sets -/

private inductive GroupTree where
  | leafNode (id : String)
  | leafCluster (clusterId : String)
  | group (key : String) (label : String) (children : Array GroupTree)

private structure GItem where
  id   : String
  path : List String
  tree : GroupTree

private def joinPath (segments : List String) : String :=
  String.intercalate "." segments

private def nameSegments (name : String) : List String :=
  (name.splitOn ".").filter fun s => !s.isEmpty

private def takeSegs : Nat → List String → List String
  | 0, _ => []
  | _ + 1, [] => []
  | n + 1, x :: xs => x :: takeSegs n xs

private def dropSegs : Nat → List String → List String
  | 0, xs => xs
  | _ + 1, [] => []
  | n + 1, _ :: xs => dropSegs n xs

private def dropLastSeg (xs : List String) : List String :=
  match xs.reverse with
  | [] => []
  | _ :: rest => rest.reverse

/-- Deterministic module/namespace path used for secondary chapter labels. -/
private def nodePath (n : Node) : List String :=
  if n.role == "step" then
    let modSegs := nameSegments n.module
    if modSegs.isEmpty then dropLastSeg (nameSegments n.name) else modSegs
  else
    let modSegs := nameSegments n.module
    let nameSegs := nameSegments n.name
    if modSegs.isEmpty then
      dropLastSeg nameSegs
    else if n.isProjectLocal then
      let extra :=
        if takeSegs modSegs.length nameSegs == modSegs then
          dropLastSeg (dropSegs modSegs.length nameSegs)
        else
          []
      modSegs ++ extra
    else
      modSegs

private def commonPrefix (paths : List (List String)) : List String :=
  match paths with
  | [] => []
  | first :: rest =>
    let rec go (acc : List String) (cur : List String) : List String :=
      match cur with
      | [] => acc.reverse
      | seg :: segs =>
        if rest.all (fun p =>
            match p with
            | s :: _ => s == seg
            | [] => false) then
          go (seg :: acc) segs
        else
          acc.reverse
    go [] first

private partial def stripPrefix (pre : List String) (xs : List String) : List String :=
  match pre, xs with
  | [], _ => xs
  | _, [] => []
  | p :: ps, x :: rest => if p == x then stripPrefix ps rest else xs

private def arraySlice {α : Type} (xs : Array α) (start stop : Nat) : Array α :=
  ((List.range (stop - start)).filterMap (fun off => xs[start + off]?)).toArray

private def powNat (base exp : Nat) : Nat :=
  match exp with
  | 0 => 1
  | n + 1 => powNat base n * base

private partial def buildChunkTree (items : Array GItem) (baseLabel : String)
    (partChain : String) (maxFanout : Nat) : Array GroupTree := Id.run do
  let sorted := items.qsort fun a b =>
    let pa := joinPath a.path
    let pb := joinPath b.path
    if pa != pb then pa < pb else a.id < b.id
  let n := sorted.size
  if n <= maxFanout then
    return sorted.map (·.tree)
  let mut level := 1
  while powNat maxFanout (level + 1) < n do
    level := level + 1
  let childCapacity := powNat maxFanout level
  let chunkCount := (n + childCapacity - 1) / childCapacity
  let chunkSize := (n + chunkCount - 1) / chunkCount
  let mut out : Array GroupTree := #[]
  for i in [:chunkCount] do
    let start := i * chunkSize
    let stop := Nat.min n (start + chunkSize)
    if start < stop then
      let chunk := arraySlice sorted start stop
      let nextChain :=
        if partChain.isEmpty then s!"{i + 1}/{chunkCount}"
        else s!"{partChain}.{i + 1}/{chunkCount}"
      -- Keep only the owning chapter as fallback context; emitTrees derives the
      -- primary title from the chunk's top non-plumbing lemma short names and
      -- the part chain stays solely in the cluster id for a secondary badge.
      let label := baseLabel
      let children :=
        if chunk.size <= maxFanout then
          chunk.map (·.tree)
        else
          buildChunkTree chunk baseLabel nextChain maxFanout
      out := out.push (GroupTree.group nextChain label children)
  return out

private partial def groupForest (items : Array GItem) (maxFanout : Nat)
    (baseLabel : String) : Array GroupTree :=
  buildChunkTree items baseLabel "" maxFanout

private partial def freshGroupId (cmap : ClusterMap) (base : String)
    (suffix : Nat) : String :=
  let id := if suffix == 0 then base else s!"{base}#{suffix}"
  if cmap.contains id then freshGroupId cmap base (suffix + 1) else id

private def clusterDepths (cmap : ClusterMap) (fuel : Nat) (id : String) : Nat :=
  match fuel with
  | 0 => 0
  | n + 1 =>
    match cmap.get? id with
    | none => 0
    | some c =>
      match c.parentClusterId with
      | none => 0
      | some parentId => 1 + clusterDepths cmap n parentId

private structure EmitResult where
  cmap          : ClusterMap
  childClusters : Array String
  directNodes   : Array String
deriving Inhabited

private partial def emitTrees (g : Graph) (nodeMap : Std.TreeMap String Node)
    (parentId : String) (trees : List GroupTree) (cmap : ClusterMap)
    (childClusters : Array String) (directNodes : Array String) : EmitResult :=
  match trees with
  | [] => { cmap := cmap, childClusters := childClusters, directNodes := directNodes }
  | tree :: rest =>
    match tree with
    | .leafNode id =>
      emitTrees g nodeMap parentId rest cmap childClusters (directNodes.push id)
    | .leafCluster cid =>
      let cmap := match cmap.get? cid with
        | some c => cmap.insert cid { c with parentClusterId := some parentId }
        | none => cmap
      emitTrees g nodeMap parentId rest cmap (childClusters.push cid) directNodes
    | .group key fallbackLabel children =>
      let baseId := s!"{parentId}#group:{key}"
      let groupId := freshGroupId cmap baseId 0
      let sub := emitTrees g nodeMap groupId children.toList cmap #[] #[]
      let childMemberIds := sub.childClusters.foldl (init := #[]) fun acc cid =>
        match sub.cmap.get? cid with
        | some c => acc ++ c.memberIds
        | none => acc
      let members := sortedMembers (sub.directNodes ++ childMemberIds)
      let baseLabel := syntheticGroupLabel nodeMap members fallbackLabel
      let childLabels := sub.childClusters.filterMap fun cid =>
        match sub.cmap.get? cid with
        | some c => some c.label
        | none => none
      let label :=
        if childLabels.contains baseLabel then
          let primary := distinctShortNames 1 (chapterNamePool nodeMap members)
          match primary[0]? with
          | some name =>
            let alt := if members.size > 1 then s!"{name} & helpers" else name
            if alt != baseLabel && !childLabels.contains alt then alt
            else s!"{baseLabel} group"
          | none => s!"{baseLabel} group"
        else baseLabel
      let rootId :=
        match sub.directNodes[0]? with
        | some id => id
        | none =>
          match sub.childClusters[0]? with
          | some childCid =>
            match sub.cmap.get? childCid with
            | some child => child.rootId
            | none => members[0]?.getD parentId
          | none => members[0]?.getD parentId
      let childIds := sortedMembers sub.childClusters
      let cluster : Cluster := {
        id := groupId
        label := label
        rootId := rootId
        parentClusterId := some parentId
        depth := 0
        memberIds := members
        childClusterIds := childIds
        boundaryCounts := BoundaryCounts.empty
        containsSorry := false
        containsNonStandardAxiom := false
        containsNativeDecide := false
      }
      let cmap := sub.cmap.insert groupId cluster
      emitTrees g nodeMap parentId rest cmap (childClusters.push groupId) directNodes

/--
Process a base dominator cluster after its child clusters, inserting
deterministic secondary group chapters whenever its direct children exceed
`maxDirectChildren`. The cluster root node always stays a direct member so the
owning declaration remains the visible chapter anchor; other siblings (including
step nodes when needed) are grouped deterministically.
-/
private partial def processCluster (g : Graph) (nodeMap : Std.TreeMap String Node)
    (baseChildMap : StringArrayMap) (directNodesMap : StringArrayMap)
    (cid : String) (cmap : ClusterMap) : ClusterMap :=
  let baseChildIds := baseChildMap.get? cid |>.getD #[]
  let cmap := baseChildIds.foldl (init := cmap) fun m childCid =>
    processCluster g nodeMap baseChildMap directNodesMap childCid m
  match cmap.get? cid with
  | none => cmap
  | some current =>
    let directNodes := directNodesMap.get? cid |>.getD #[]
    let protectedNodes := directNodes.filter fun id => id == current.rootId
    let groupableNodes := directNodes.filter fun id =>
      !(protectedNodes.contains id)
    let nodeItems := groupableNodes.map fun id =>
      let path := match nodeMap.get? id with
        | some n => nodePath n
        | none => []
      { id := id, path := path, tree := GroupTree.leafNode id : GItem }
    let clusterItems := baseChildIds.map fun childCid =>
      let path := match cmap.get? childCid with
        | some c =>
          match nodeMap.get? c.rootId with
          | some n => nodePath n
          | none => []
        | none => []
      { id := childCid, path := path, tree := GroupTree.leafCluster childCid : GItem }
    let groupable := nodeItems ++ clusterItems
    let totalDirect := protectedNodes.size + groupable.size
    if totalDirect <= maxDirectChildren || groupable.isEmpty ||
        (current.parentClusterId.isNone &&
          current.memberIds.size < minMembersForGrouping) then
      let cmap := baseChildIds.foldl (init := cmap) fun m childCid =>
        match m.get? childCid with
        | some c => m.insert childCid { c with parentClusterId := some cid }
        | none => m
      match cmap.get? cid with
      | none => cmap
      | some c =>
        cmap.insert cid {
          c with
          parentClusterId := current.parentClusterId
          childClusterIds := sortedMembers baseChildIds
        }
    else
      let allowed := Nat.max 1 (maxDirectChildren - protectedNodes.size)
      let topTrees :=
        if groupable.size <= allowed then
          groupable.map (·.tree)
        else if allowed <= 1 then
          let inner := groupForest groupable maxDirectChildren current.label
          if inner.size == 1 then inner
          else #[GroupTree.group "grouped" s!"{current.label} [grouped]" inner]
        else
          groupForest groupable allowed current.label
      let emitted := emitTrees g nodeMap cid topTrees.toList cmap #[] #[]
      let childIds := sortedMembers emitted.childClusters
      match emitted.cmap.get? cid with
      | none => emitted.cmap
      | some c =>
        emitted.cmap.insert cid {
          c with
          parentClusterId := current.parentClusterId
          childClusterIds := childIds
        }

/--
Build deterministic dominator-tree chapter clusters plus secondary sibling
groups. A cluster is created for every proof-reachable node whose dominator
subtree contains at least two nodes. Its members are exactly the nodes it
dominates (plus owned L3 steps); singleton nodes remain L2 individual nodes.
Coverage flags and compact exact crossing-edge boundary counts are derived
from final member sets, so every dominator and secondary cluster stays honest
without duplicating boundary edge objects into the JSON.
-/
def build (g : Graph) (di : Dominators.Info) : Array Cluster :=
  let nodeMap := g.nodes.foldl (init := ({} : Std.TreeMap String Node)) fun m n =>
    m.insert n.id n
  let stepNodes := g.nodes.filter fun n => n.role == "step"
  let stepParentMap : StringArrayMap :=
    stepNodes.foldl (init := ({} : StringArrayMap)) fun m n =>
      match n.parentDecl? with
      | some parent => m.insert parent ((m.get? parent |>.getD #[]).push n.id)
      | none => m
  let hasSteps (id : String) : Bool :=
    match stepParentMap.get? id with
    | some xs => !xs.isEmpty
    | none => false
  let isPlumbingRoot (id : String) : Bool :=
    match nodeMap.get? id with
    | some n => n.isPlumbing || n.role == "plumbing"
    | none => false
  -- Never create standalone chapters rooted at folded plumbing/compiler
  -- auxiliaries; their descendants remain honest members of the nearest
  -- non-plumbing chapter and are hidden when plumbing is folded.
  let bases := di.reachable.filter fun r =>
    !isPlumbingRoot r && (Dominators.subtreeSize di r >= 2 || hasSteps r)
  let roots := bases.qsort (fun a b => a < b)
  let rootSet := roots.foldl (init := ({} : BoolMap)) fun s r => s.insert r true
  let parents : OptionStringMap := roots.foldl (init := ({} : OptionStringMap)) fun m r =>
    m.insert r (nearestClusterAncestor di rootSet r)
  let childrenRaw : StringArrayMap := roots.foldl (init := ({} : StringArrayMap)) fun m r =>
    match parents.get? r with
    | some (some p) =>
      let cid := clusterId r
      m.insert p ((m.get? p |>.getD #[]).push cid)
    | _ => m
  let children := childrenRaw.foldl (init := ({} : StringArrayMap)) fun acc k xs =>
    acc.insert k (xs.qsort (fun a b => a < b))
  let baseClusters : Array Cluster := roots.map fun rootId =>
    let baseMembers := Dominators.subtreeIds di rootId
    let baseSet := baseMembers.foldl (init := ({} : BoolMap)) fun s id => s.insert id true
    let ownedSteps := g.nodes.filterMap fun n =>
      if n.role == "step" then
        match n.parentDecl? with
        | some parent => if baseSet.contains parent then some n.id else none
        | none => none
      else none
    let members := sortedMembers (baseMembers ++ ownedSteps)
    let (containsSorry, containsNonStandardAxiom, containsNativeDecide) :=
      nodeMemberFlags nodeMap members
    let label := match nodeMap.get? rootId with
      | some n =>
        if !n.name.isEmpty then n.name
        else if !n.statement.isEmpty then n.statement
        else rootId
      | none => rootId
    {
      id := clusterId rootId
      label := label
      rootId := rootId
      parentClusterId := (parents.get? rootId |>.join).map clusterId
      depth := 0
      memberIds := members
      childClusterIds := children.get? rootId |>.getD #[]
      boundaryCounts := BoundaryCounts.empty
      containsSorry := containsSorry
      containsNonStandardAxiom := containsNonStandardAxiom
      containsNativeDecide := containsNativeDecide
    }
  let baseMap : ClusterMap := baseClusters.foldl (init := ({} : ClusterMap)) fun m c =>
    m.insert c.id c
  let baseChildMap : StringArrayMap := baseClusters.foldl (init := ({} : StringArrayMap)) fun m c =>
    m.insert c.id (children.get? c.rootId |>.getD #[])
  let directNodesMap : StringArrayMap := baseClusters.foldl (init := ({} : StringArrayMap)) fun m c =>
    let nested := c.childClusterIds.foldl (init := ({} : BoolMap)) fun s childCid =>
      match baseMap.get? childCid with
      | some child => child.memberIds.foldl (fun s id => s.insert id true) s
      | none => s
    let direct := c.memberIds.filter fun id => !nested.contains id
    m.insert c.id direct
  let topRoots := (baseClusters.filter fun c => c.parentClusterId.isNone).map (·.id)
  let finalMap := topRoots.foldl (init := baseMap) fun m cid =>
    processCluster g nodeMap baseChildMap directNodesMap cid m
  let fuel := finalMap.toArray.size + 1
  let finalized := finalMap.toArray.map fun (id, c) =>
    let memberSet := c.memberIds.foldl (init := ({} : BoolMap)) fun s mid => s.insert mid true
    let boundaryCounts := countBoundary g memberSet
    let (containsSorry, containsNonStandardAxiom, containsNativeDecide) :=
      nodeMemberFlags nodeMap c.memberIds
    { c with
      depth := clusterDepths finalMap fuel id
      childClusterIds := sortedMembers c.childClusterIds
      boundaryCounts := boundaryCounts
      containsSorry := containsSorry
      containsNonStandardAxiom := containsNonStandardAxiom
      containsNativeDecide := containsNativeDecide }
  finalized.qsort fun a b => a.id < b.id

def apply (g : Graph) (di : Dominators.Info) : Graph :=
  { g with clusters := build g di }

end ProofZoom.Clusters
