import ProofZoom.Types
import ProofZoom.TransitiveReduction
import ProofZoom.Dominators
import ProofZoom.Clusters
import ProofZoom.Prominence

namespace ProofZoom.Analysis

/-- Run all deterministic graph analyses and refresh derived metadata counts. -/
def analyze (g : Graph) : Graph :=
  let g := TransitiveReduction.markTransitiveEdges g
  let di := Dominators.build g
  -- Prominence must be available before synthetic chapter groups are named, so
  -- grouped chapters can pick their top non-plumbing lemmas deterministically.
  let g := Prominence.apply g di
  let g := Clusters.apply g di
  let graphMeta : GraphMeta := {
    g.metaInfo with
    nodeCount := g.nodes.size
    edgeCount := g.edges.size
    plumbingCount := (g.nodes.filter fun n => n.isPlumbing).size
    transitiveEdgeCount := (g.edges.filter fun e => e.isTransitive).size
    clusterCount := g.clusters.size
    landmarkCount := g.landmarks.size
  }
  { g with metaInfo := graphMeta }

end ProofZoom.Analysis
