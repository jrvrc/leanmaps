import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import type { GraphEdge } from "../types";
import {
  boundaryCountsEqual,
  computeBoundaryCounts,
  computeBoundaryEdges,
  countsFromBoundaryEdges,
} from "./boundary";

describe("on-demand cluster boundary computation", () => {
  it("computes the exact sorted crossing-edge union with directions", () => {
    const edges: GraphEdge[] = [
      { id: "b:proof:c", from: "b", to: "c", kind: "proof", isTransitive: false },
      { id: "a:type:b", from: "a", to: "b", kind: "type", isTransitive: false },
      { id: "a:proof:c", from: "a", to: "c", kind: "proof", isTransitive: false },
      { id: "c:type:a", from: "c", to: "a", kind: "type", isTransitive: false },
      { id: "a:proof:b", from: "a", to: "b", kind: "proof", isTransitive: false },
      { id: "b:type:a", from: "b", to: "a", kind: "type", isTransitive: false },
    ];
    const boundary = computeBoundaryEdges(edges, ["a", "b"]);
    expect(boundary).toEqual([
      { id: "a:proof:c", from: "a", to: "c", kind: "proof", direction: "outgoing" },
      { id: "b:proof:c", from: "b", to: "c", kind: "proof", direction: "outgoing" },
      { id: "c:type:a", from: "c", to: "a", kind: "type", direction: "incoming" },
    ]);
    expect(computeBoundaryCounts(edges, ["a", "b"])).toEqual({
      incoming: 1,
      outgoing: 2,
      incomingProof: 0,
      outgoingProof: 2,
      incomingType: 1,
      outgoingType: 0,
    });
  });

  it("only counts edges with exactly one endpoint inside the member set", () => {
    const edges: GraphEdge[] = [
      { id: "a:proof:b", from: "a", to: "b", kind: "proof", isTransitive: false },
      { id: "a:proof:c", from: "a", to: "c", kind: "proof", isTransitive: false },
      { id: "c:proof:d", from: "c", to: "d", kind: "proof", isTransitive: false },
    ];
    const counts = computeBoundaryCounts(edges, ["a", "b"]);
    expect(counts).toEqual({
      incoming: 0,
      outgoing: 1,
      incomingProof: 0,
      outgoingProof: 1,
      incomingType: 0,
      outgoingType: 0,
    });
    expect(boundaryCountsEqual(counts, countsFromBoundaryEdges(computeBoundaryEdges(edges, ["a", "b"])))).toBe(
      true,
    );
  });

  it("matches every bundled cluster boundaryCounts exactly when recomputed on demand", () => {
    for (const [name, graph] of Object.entries(BUNDLED_GRAPHS)) {
      expect(graph.clusters.length, name).toBeGreaterThan(0);
      for (const cluster of graph.clusters) {
        expect("boundaryEdges" in cluster, `${name}: ${cluster.id}`).toBe(false);
        const computed = computeBoundaryCounts(graph.edges, cluster.memberIds);
        expect(computed, `${name}: ${cluster.id}`).toEqual(cluster.boundaryCounts);
        const boundary = computeBoundaryEdges(graph.edges, cluster.memberIds);
        expect(countsFromBoundaryEdges(boundary), `${name}: ${cluster.id}`).toEqual(
          cluster.boundaryCounts,
        );
      }
    }
  });
});
