import Lean
import ProofZoom.Types

open Lean

namespace ProofZoom.TransitiveReduction

private abbrev StrMap (α : Type) := Std.TreeMap String α

private def sortDedupe (xs : Array String) : Array String :=
  xs.qsort (fun a b => a < b) |>.foldl (init := #[]) fun acc x =>
    match acc.back? with
    | some last => if last == x then acc else acc.push x
    | none => acc.push x

private def buildLocalProofAdj (g : Graph) : StrMap (Array String) × Array String :=
  let localIds := (g.nodes.filter (fun n => n.isProjectLocal)).map (fun n => n.id)
  let localSet := localIds.foldl (init := ({} : StrMap Bool)) fun s id => s.insert id true
  let raw := g.edges.foldl (init := ({} : StrMap (Array String))) fun acc e =>
    if e.kind == "proof" && localSet.contains e.fromId && localSet.contains e.toId then
      let xs := acc.get? e.fromId |>.getD #[]
      acc.insert e.fromId (xs.push e.toId)
    else
      acc
  let normalized := raw.foldl (init := ({} : StrMap (Array String))) fun acc k xs =>
    acc.insert k (sortDedupe xs)
  (normalized, localIds.qsort (fun a b => a < b))

private partial def kahnProcess (nodeCount : Nat) (adj : StrMap (Array String))
    (queue : List String) (indeg : StrMap Nat) (processed : Nat) : Bool :=
  if processed == nodeCount then
    true
  else
    match queue with
    | [] => false
    | u :: rest =>
      let (indeg', newZeros) :=
        (adj.get? u |>.getD #[]).foldl (init := (indeg, ([] : List String)))
          fun (m, zeros) v =>
            let d := m.get? v |>.getD 0
            if d > 0 then
              let nd := d - 1
              (m.insert v nd, if nd == 0 then zeros ++ [v] else zeros)
            else
              (m, zeros)
      kahnProcess nodeCount adj (rest ++ newZeros) indeg' (processed + 1)

private def isAcyclic (nodes : Array String) (adj : StrMap (Array String)) : Bool :=
  let initialIndeg := nodes.foldl (init := ({} : StrMap Nat)) fun m n => m.insert n 0
  let indeg := nodes.foldl (init := initialIndeg) fun m u =>
    (adj.get? u |>.getD #[]).foldl (init := m) fun m' v =>
      m'.insert v ((m'.get? v |>.getD 0) + 1)
  let queue : List String :=
    (nodes.filter fun n => (indeg.get? n |>.getD 0) == 0).toList
  kahnProcess nodes.size adj queue indeg 0

private partial def reachesAvoiding (adj : StrMap (Array String))
    (start goal forbidFrom forbidTo : String) : Bool :=
  let rec go (stack : List String) (visited : StrMap Bool) : Bool :=
    match stack with
    | [] => false
    | u :: rest =>
      if u == goal then
        true
      else if visited.get? u |>.getD false then
        go rest visited
      else
        let neighbors := (adj.get? u |>.getD #[]).filter fun v =>
          !(u == forbidFrom && v == forbidTo)
        go (neighbors.toList ++ rest) (visited.insert u true)
  go [start] {}

/--
Mark redundant project-local `proof` edges with `isTransitive := true`.
Type edges are never touched. If the local proof graph contains a cycle
(unexpected), reduction is skipped defensively rather than risking reachability.
-/
def markTransitiveEdges (g : Graph) : Graph :=
  let (adj, localIds) := buildLocalProofAdj g
  if isAcyclic localIds adj then
    let isLocalProofEdge (e : Edge) : Bool :=
      e.kind == "proof" &&
      localIds.contains e.fromId &&
      localIds.contains e.toId
    let edges := g.edges.map fun e =>
      if isLocalProofEdge e then
        let redundant := reachesAvoiding adj e.fromId e.toId e.fromId e.toId
        { e with isTransitive := redundant }
      else
        e
    { g with edges := edges }
  else
    g

end ProofZoom.TransitiveReduction
