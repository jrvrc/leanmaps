import LeanMaps.Types
import LeanMaps.TransitiveReduction
import LeanMaps.Dominators
import LeanMaps.Clusters
import LeanMaps.Prominence

namespace LeanMaps.Analysis

/-- Run all deterministic graph analyses and refresh derived metadata counts. -/
def analyze (g : Graph) : Graph :=
  let g := TransitiveReduction.markTransitiveEdges g
  let di := Dominators.build g
  let g := Clusters.apply g di
  let g := Prominence.apply g di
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

end LeanMaps.Analysis
