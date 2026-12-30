import Lean
import LeanMaps.Types
import LeanMaps.Dominators

open Lean

namespace LeanMaps.Clusters

private abbrev BoolMap := Std.TreeMap String Bool
private abbrev StringArrayMap := Std.TreeMap String (Array String)
private abbrev OptionStringMap := Std.TreeMap String (Option String)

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

private partial def clusterDepth (parents : OptionStringMap) (id : String) : Nat :=
  match parents.get? id with
  | some (some parent) => 1 + clusterDepth parents parent
  | _ => 0

private def sortBoundary (xs : Array BoundaryEdge) : Array BoundaryEdge :=
  xs.qsort fun a b =>
    if a.fromId != b.fromId then a.fromId < b.fromId
    else if a.toId != b.toId then a.toId < b.toId
    else if a.kind != b.kind then a.kind < b.kind
    else a.id < b.id

private def buildBoundary (g : Graph) (memberSet : BoolMap) : Array BoundaryEdge :=
  let edges := g.edges.filterMap fun e =>
    let fromInside := memberSet.contains e.fromId
    let toInside := memberSet.contains e.toId
    if fromInside != toInside then
      some {
        id := e.id
        fromId := e.fromId
        toId := e.toId
        kind := e.kind
        direction := if fromInside then "outgoing" else "incoming"
      }
    else
      none
  sortBoundary edges

private def nodeMemberFlags (nodeMap : Std.TreeMap String Node)
    (members : Array String) : Bool × Bool :=
  members.foldl (init := (false, false)) fun (sorryFlag, axiomFlag) id =>
    match nodeMap.get? id with
    | none => (sorryFlag, axiomFlag)
    | some n =>
      let sorryHere := n.hasSorry || n.role == "sorry" || n.name == "sorryAx"
      let axiomHere := n.nonStandardAxioms.size > 0
      (sorryFlag || sorryHere, axiomFlag || axiomHere)

/--
Build deterministic dominator-tree chapter clusters. A cluster is created for
every proof-reachable node whose dominator subtree contains at least two nodes.
Its members are exactly the nodes it dominates; singleton nodes remain L2
individual nodes. Coverage flags are derived from members, so they propagate
to every ancestor cluster automatically.
-/
private def sortedMembers (xs : Array String) : Array String :=
  xs.qsort (fun a b => a < b) |>.foldl (init := #[]) fun acc x =>
    match acc.back? with
    | some last => if last == x then acc else acc.push x
    | none => acc.push x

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
  let bases := di.reachable.filter fun r =>
    Dominators.subtreeSize di r >= 2 || hasSteps r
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
  roots.map fun rootId =>
    let baseMembers := Dominators.subtreeIds di rootId
    let baseSet := baseMembers.foldl (init := ({} : BoolMap)) fun s id => s.insert id true
    let ownedSteps := g.nodes.filterMap fun n =>
      if n.role == "step" then
        match n.parentDecl? with
        | some parent => if baseSet.contains parent then some n.id else none
        | none => none
      else none
    let members := sortedMembers (baseMembers ++ ownedSteps)
    let memberSet := members.foldl (init := ({} : BoolMap)) fun s id => s.insert id true
    let boundary := buildBoundary g memberSet
    let (containsSorry, containsNonStandardAxiom) := nodeMemberFlags nodeMap members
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
      depth := clusterDepth parents rootId
      memberIds := members
      childClusterIds := children.get? rootId |>.getD #[]
      boundaryEdges := boundary
      containsSorry := containsSorry
      containsNonStandardAxiom := containsNonStandardAxiom
    }

def apply (g : Graph) (di : Dominators.Info) : Graph :=
  { g with clusters := build g di }

end LeanMaps.Clusters
