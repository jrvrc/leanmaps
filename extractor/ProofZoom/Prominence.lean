import Lean
import ProofZoom.Types
import ProofZoom.Dominators

open Lean

namespace ProofZoom.Prominence

private abbrev NatMap := Std.TreeMap String Nat

private def statementComplexity (statement : String) : Nat :=
  let tokens := (statement.splitOn " ").foldl (init := 0) fun acc part =>
    if part.isEmpty then acc else acc + 1
  max 1 tokens

private def proofFanInMap (g : Graph) : NatMap :=
  g.edges.foldl (init := ({} : NatMap)) fun acc e =>
    if e.kind == "proof" then
      acc.insert e.toId ((acc.get? e.toId |>.getD 0) + 1)
    else
      acc

/--
Compute deterministic prominence on a 0..1000 integer scale.
Weights: dominator subtree 300, proof fan-in 250, project-locality 200,
compression ratio 250. All component scores are also 0..1000 integers.
-/
private def enrichNode (target : String) (totalNodes : Nat) (fanInMap : NatMap)
    (di : Dominators.Info) (n : Node) : Node :=
  let rawSubtree := if Dominators.isReachable di n.id then Dominators.subtreeSize di n.id else 1
  let subtreeSize := max 1 rawSubtree
  let hiddenProofSize := subtreeSize - 1
  let proofFanIn := fanInMap.get? n.id |>.getD 0
  let stmtComplexity := statementComplexity n.statement
  let subtreeScore := Nat.min 1000 ((subtreeSize * 1000) / totalNodes)
  let fanInScore := Nat.min 1000 (proofFanIn * 200)
  let localScore := if n.isProjectLocal then 1000 else 0
  let compressionRatio := Nat.min 1000 ((hiddenProofSize * 1000) / stmtComplexity)
  let prominence :=
    (300 * subtreeScore + 250 * fanInScore + 200 * localScore + 250 * compressionRatio) / 1000
  let breakdown : ProminenceBreakdown := {
    dominatorSubtreeSize := subtreeSize
    subtreeScore := subtreeScore
    proofFanIn := proofFanIn
    fanInScore := fanInScore
    localScore := localScore
    hiddenProofSize := hiddenProofSize
    statementComplexity := stmtComplexity
    compressionRatio := compressionRatio
  }
  let special :=
    n.id == target ||
    n.role == "axiom" ||
    n.role == "sorry" ||
    n.name == "sorryAx" ||
    n.hasSorry ||
    n.usesNativeDecide ||
    n.nonStandardAxioms.size > 0
  let bottleneck := subtreeSize > 1
  let highProminence := n.isProjectLocal && prominence >= 500
  let keyDef := n.isProjectLocal && n.role == "def" && proofFanIn >= 2
  let isLandmark := special ||
    (!n.isPlumbing && (bottleneck || highProminence || keyDef))
  {
    n with
    prominence := prominence
    prominenceBreakdown := breakdown
    isLandmark := isLandmark
  }

def apply (g : Graph) (di : Dominators.Info) : Graph :=
  let declarationNodes := g.nodes.filter fun n => n.role != "step"
  let totalNodes := max 1 declarationNodes.size
  let fanInMap := proofFanInMap g
  let nodes := g.nodes.map fun n =>
    if n.role == "step" then n
    else enrichNode g.target totalNodes fanInMap di n
  let landmarks := (nodes.filter fun n => n.isLandmark).map fun n => n.id
  {
    g with
    nodes := nodes
    landmarks := landmarks
  }

end ProofZoom.Prominence
