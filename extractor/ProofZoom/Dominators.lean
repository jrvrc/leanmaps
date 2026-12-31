import Lean
import ProofZoom.Types

open Lean

namespace ProofZoom.Dominators

private abbrev BoolMap := Std.TreeMap String Bool
private abbrev ArrayMap := Std.TreeMap String (Array String)

/-- Dominator information for the proof graph rooted at the target theorem. -/
structure Info where
  target              : String
  reachable           : Array String
  dominators          : Std.TreeMap String BoolMap
  immediateDominators : Std.TreeMap String String
  deriving Inhabited

private def sortDedupe (xs : Array String) : Array String :=
  xs.qsort (fun a b => a < b) |>.foldl (init := #[]) fun acc x =>
    match acc.back? with
    | some last => if last == x then acc else acc.push x
    | none => acc.push x

private def normalizeMap (m : ArrayMap) : ArrayMap :=
  m.foldl (init := ({} : ArrayMap)) fun acc k xs =>
    acc.insert k (sortDedupe xs)

private def buildProofGraphs (g : Graph) :
    ArrayMap × ArrayMap :=
  let nodeSet := g.nodes.foldl (init := ({} : BoolMap)) fun s n => s.insert n.id true
  let rawAdj := g.edges.foldl (init := ({} : ArrayMap)) fun acc e =>
    if e.kind == "proof" && nodeSet.contains e.fromId && nodeSet.contains e.toId then
      acc.insert e.fromId ((acc.get? e.fromId |>.getD #[]).push e.toId)
    else
      acc
  let rawPred := g.edges.foldl (init := ({} : ArrayMap)) fun acc e =>
    if e.kind == "proof" && nodeSet.contains e.fromId && nodeSet.contains e.toId then
      acc.insert e.toId ((acc.get? e.toId |>.getD #[]).push e.fromId)
    else
      acc
  (normalizeMap rawAdj, normalizeMap rawPred)

private partial def reachDfs (adj : ArrayMap) (stack : List String)
    (seen : BoolMap) : BoolMap :=
  match stack with
  | [] => seen
  | u :: rest =>
    if seen.get? u |>.getD false then
      reachDfs adj rest seen
    else
      let next := (adj.get? u |>.getD #[]).toList
      reachDfs adj (next ++ rest) (seen.insert u true)

private def setEqual (a b : BoolMap) : Bool :=
  a.size == b.size &&
  a.toList.all fun (k, _) => b.contains k

private def intersectSets (sets : Array BoolMap) : BoolMap :=
  match sets.toList with
  | [] => {}
  | first :: rest =>
    rest.foldl (init := first) fun acc s =>
      acc.filter fun k _ => s.contains k

private partial def iterateDominators (reachable : Array String) (target : String)
    (preds : ArrayMap) (dom : Std.TreeMap String BoolMap) :
    Std.TreeMap String BoolMap :=
  let next := reachable.foldl (init := dom) fun acc u =>
    if u == target then
      acc
    else
      let ps := (preds.get? u |>.getD #[]).filter fun p => dom.contains p
      let inter := intersectSets (ps.map fun p => dom.get? p |>.getD {})
      let newDom := inter.insert u true
      let old := acc.get? u |>.getD {}
      if setEqual old newDom then acc else acc.insert u newDom
  let stable := reachable.all fun u =>
    setEqual (dom.get? u |>.getD {}) (next.get? u |>.getD {})
  if stable then
    next
  else
    iterateDominators reachable target preds next

private def computeImmediateDominators (target : String)
    (reachable : Array String) (dom : Std.TreeMap String BoolMap) :
    Std.TreeMap String String :=
  reachable.foldl (init := ({} : Std.TreeMap String String)) fun acc u =>
    if u == target then
      acc
    else
      let du := dom.get? u |>.getD {}
      let strict := (du.toArray.filter fun (k, _) => k != u).map fun (k, _) => k
      let candidate? := strict.find? fun d =>
        let dd := dom.get? d |>.getD {}
        strict.all fun x => x == d || dd.contains x
      match candidate? with
      | some d => acc.insert u d
      | none => acc

/--
Build the dominator tree on the proof graph rooted at `g.target`.
A node `d` dominates `u` iff every proof path from `u` to the target
(equivalently every target-rooted path to `u` in the dependency graph)
passes through `d`. Only nodes proof-reachable from the target are included.
-/
def build (g : Graph) : Info :=
  let (adj, preds) := buildProofGraphs g
  let reachableSet := reachDfs adj [g.target] {}
  let reachable := (g.nodes.filter fun n => reachableSet.contains n.id).map (·.id)
  let allNodes := reachable.foldl (init := ({} : BoolMap)) fun s id => s.insert id true
  let initial := reachable.foldl (init := ({} : Std.TreeMap String BoolMap)) fun m id =>
    if id == g.target then
      m.insert id (({} : BoolMap).insert id true)
    else
      m.insert id allNodes
  let dom := iterateDominators reachable g.target preds initial
  let idom := computeImmediateDominators g.target reachable dom
  {
    target := g.target
    reachable := reachable
    dominators := dom
    immediateDominators := idom
  }

def isReachable (info : Info) (id : String) : Bool :=
  info.reachable.contains id

def subtreeIds (info : Info) (root : String) : Array String :=
  info.reachable.filter fun u =>
    match info.dominators.get? u with
    | some ds => ds.contains root
    | none => false

def subtreeSize (info : Info) (root : String) : Nat :=
  (subtreeIds info root).size

def immediateDominator? (info : Info) (id : String) : Option String :=
  info.immediateDominators.get? id

end ProofZoom.Dominators
