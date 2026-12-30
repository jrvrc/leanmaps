import { describe, expect, it } from "vitest";
import {
  computeTraceCone,
  computeTraceHighlight,
  shortestDependencyPath,
  updateTraceSelection,
  type TraceEdge,
} from "./trace";

const EDGES: TraceEdge[] = [
  { id: "a->b", from: "a", to: "b" },
  { id: "a->c", from: "a", to: "c" },
  { id: "b->d", from: "b", to: "d" },
  { id: "c->d", from: "c", to: "d" },
  { id: "d->e", from: "d", to: "e" },
  { id: "x->d", from: "x", to: "d" },
];

describe("trace cones", () => {
  it("computes upstream (what uses it) and downstream (what it depends on) cones", () => {
    const cone = computeTraceCone(EDGES, "d");
    expect(cone.upstream).toEqual(["a", "b", "c", "x"]);
    expect(cone.downstream).toEqual(["e"]);
    expect(cone.nodeIds).toEqual(["a", "b", "c", "d", "e", "x"]);

    const leaf = computeTraceCone(EDGES, "e");
    expect(leaf.upstream).toEqual(["a", "b", "c", "d", "x"]);
    expect(leaf.downstream).toEqual([]);
  });

  it("highlights one selected node's cones plus every edge staying inside them", () => {
    const highlight = computeTraceHighlight(EDGES, ["a"]);
    expect(highlight.mode).toBe("cone");
    expect(highlight.highlightedNodeIds).toEqual(["a", "b", "c", "d", "e"]);
    expect(highlight.highlightedEdgeIds).toEqual(["a->b", "a->c", "b->d", "c->d", "d->e"]);
    expect(highlight.upstream).toEqual([]);
    expect(highlight.downstream).toEqual(["b", "c", "d", "e"]);

    const middle = computeTraceHighlight(EDGES, ["b"]);
    // Sibling c and dependent x are outside b's cone; only a -> b -> d/e remains.
    expect(middle.highlightedNodeIds).toEqual(["a", "b", "d", "e"]);
    expect(middle.highlightedEdgeIds).toEqual(["a->b", "b->d", "d->e"]);
    expect(middle.highlightedEdgeIds).not.toContain("x->d");
  });
});

describe("trace shortest dependency path", () => {
  it("finds the deterministic shortest directed path and hop count", () => {
    expect(shortestDependencyPath(EDGES, "a", "e")).toEqual(["a", "b", "d", "e"]);
    expect(shortestDependencyPath(EDGES, "e", "a")).toBeNull();
    expect(shortestDependencyPath(EDGES, "a", "a")).toEqual(["a"]);

    const highlight = computeTraceHighlight(EDGES, ["a", "e"]);
    expect(highlight.mode).toBe("path");
    expect(highlight.path).toEqual(["a", "b", "d", "e"]);
    expect(highlight.hops).toBe(3);
    expect(highlight.highlightedNodeIds).toEqual(["a", "b", "d", "e"]);
    expect(highlight.highlightedEdgeIds).toEqual(["a->b", "b->d", "d->e"]);
  });

  it("reports no path when the selected direction does not connect", () => {
    const highlight = computeTraceHighlight(EDGES, ["e", "a"]);
    expect(highlight.mode).toBe("path");
    expect(highlight.path).toBeNull();
    expect(highlight.hops).toBeNull();
    expect(highlight.highlightedEdgeIds).toEqual([]);
    expect(highlight.highlightedNodeIds).toEqual(["a", "e"]);
  });

  it("updates a two-node Source -> Target selection deterministically", () => {
    expect(updateTraceSelection([], "a")).toEqual(["a"]);
    expect(updateTraceSelection(["a"], "a")).toEqual(["a"]);
    expect(updateTraceSelection(["a"], "e")).toEqual(["a", "e"]);
    expect(updateTraceSelection(["a", "e"], "b")).toEqual(["b"]);
    expect(computeTraceHighlight(EDGES, []).mode).toBe("none");
  });
});
