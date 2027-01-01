import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import type { Graph, GraphNode } from "../types";
import { buildStoryWalkthrough, STORY_MAX_BEATS } from "./story";

function node(id: string, role: GraphNode["role"], patch: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    name: id,
    role,
    declarationKind: role === "theorem" || role === "lemma" ? "theorem" : "definition",
    module: id.includes(".") ? id.slice(0, id.indexOf(".")) : "Demo",
    isProjectLocal: true,
    source: null,
    statement: "True",
    axioms: [],
    nonStandardAxioms: [],
    hasSorry: false,
    usesNativeDecide: false,
    isPlumbing: false,
    plumbingReason: null,
    prominence: 100,
    prominenceBreakdown: {
      dominatorSubtreeSize: 1,
      subtreeScore: 100,
      proofFanIn: 0,
      fanInScore: 0,
      localScore: 1000,
      hiddenProofSize: 0,
      statementComplexity: 1,
      compressionRatio: 0,
    },
    isLandmark: false,
    ...patch,
  };
}

function syntheticGraph(nodes: GraphNode[], edges: Graph["edges"], target: string): Graph {
  return {
    schemaVersion: "3.0.0",
    generator: "leanmaps-extractor",
    target,
    nodes,
    edges,
    landmarks: [target],
    clusters: [],
    meta: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      plumbingCount: nodes.filter((n) => n.isPlumbing).length,
      transitiveEdgeCount: 0,
      clusterCount: 0,
      landmarkCount: 1,
      modules: ["Demo"],
      toolchain: "leanprover/lean4:v4.37.1",
      leanVersion: "4.37.1",
    },
  };
}

describe("Story Mode walkthrough (story.ts)", () => {
  it("builds the ordered Sqrt2 story: question, cast, forward beats, turning point, audit", () => {
    const graph = BUNDLED_GRAPHS.sqrt2_irrational;
    const story = buildStoryWalkthrough(graph);
    expect(story.target).toBe("Sqrt2.irrational_sqrt_two");
    expect(story.stops[0]!.kind).toBe("question");
    expect(story.stops[0]!.nodeIds).toEqual(["Sqrt2.irrational_sqrt_two"]);
    expect(story.stops[0]!.body).toContain("There are no");
    expect(story.stops[0]!.trust.verified).toBe(true);
    expect(story.stops[0]!.shape?.kind).toBe("contradiction");

    expect(story.stops[1]!.kind).toBe("cast");
    expect(story.stops[1]!.nodeIds).toEqual(
      expect.arrayContaining(["Sqrt2.IsEven", "Sqrt2.IsOdd"]),
    );
    for (const id of story.stops[1]!.nodeIds) {
      expect(id.startsWith("Sqrt2.")).toBe(true);
      expect(id).not.toContain("._proof_");
    }

    const beats = story.stops.filter((stop) => stop.kind === "beat");
    expect(beats.length).toBeGreaterThan(0);
    expect(beats.length).toBeLessThanOrEqual(STORY_MAX_BEATS);
    // Forward logical order: prerequisites appear before dependents.
    const beatIndex = new Map(beats.map((stop, index) => [stop.nodeIds[0]!, index]));
    for (const edge of graph.edges) {
      if (!beatIndex.has(edge.from) || !beatIndex.has(edge.to)) continue;
      expect(beatIndex.get(edge.to)!).toBeLessThan(beatIndex.get(edge.from)!);
    }
    for (const beat of beats) {
      expect(beat.nodeIds[0]).not.toContain("._proof_");
      const node = graph.nodes.find((candidate) => candidate.id === beat.nodeIds[0])!;
      expect(node.isPlumbing).toBe(false);
      expect(node.role === "theorem" || node.role === "lemma").toBe(true);
    }

    const turning = story.stops.find((stop) => stop.kind === "turning-point")!;
    expect(turning.nodeIds).toEqual(["Sqrt2.isEven_of_square_isEven"]);
    expect(turning.body).toContain("prominence 549");

    const audit = story.stops[story.stops.length - 1]!;
    expect(audit.kind).toBe("audit");
    expect(audit.body).toContain("Zero unproven gaps");
    expect(audit.trust.verified).toBe(true);
    expect(story.condensed).toBe(false);
  });

  it("caps large proofs and records a condensation note", () => {
    const story = buildStoryWalkthrough(BUNDLED_GRAPHS.main_theorem);
    const beats = story.stops.filter((stop) => stop.kind === "beat");
    expect(beats.length).toBeLessThanOrEqual(STORY_MAX_BEATS);
    expect(story.condensed).toBe(true);
    expect(story.omittedBeats).toBeGreaterThan(0);
    expect(story.note).toContain("Condensed");
    const lastBeat = beats[beats.length - 1]!;
    expect(lastBeat.condensedNote).toBe(story.note);
  });

  it("cleans sorry_theorem with an explicit trust audit", () => {
    const graph = BUNDLED_GRAPHS.sorry_theorem;
    const story = buildStoryWalkthrough(graph);
    const audit = story.stops[story.stops.length - 1]!;
    expect(audit.kind).toBe("audit");
    expect(audit.body).not.toContain("Zero unproven gaps");
    expect(audit.bulletPoints.join("\n")).toContain("sorry");
    expect(audit.bulletPoints.join("\n")).toContain("Fixture.shift_eq_axiom");
    expect(audit.trust.verified).toBe(false);
    expect(audit.nodeIds).toEqual(
      expect.arrayContaining(["Fixture.sorry_theorem", "sorryAx", "Fixture.shift_eq_axiom"]),
    );
    expect(story.stops[0]!.trust.verified).toBe(false);
    expect(story.stops[0]!.trust.items.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["sorry", "axiom"]),
    );
  });

  it("audits native_decide and skips plumbing/external nodes in cast and beats", () => {
    const graph = syntheticGraph(
      [
        node("Demo.target", "theorem", {
          statement: "∀ n : Nat, n = n",
          usesNativeDecide: true,
          axioms: ["Demo.target._native.native_decide.ax_1"],
          prominence: 750,
        }),
        node("Demo.helper", "lemma", {
          statement: "∀ n : Nat, n = n",
          prominence: 300,
        }),
        node("Demo.defn", "def", {
          statement: "Nat → Nat",
          prominence: 200,
        }),
        node("Demo.plumb", "plumbing", {
          statement: "True",
          isPlumbing: true,
          prominence: 5,
        }),
        node("Demo.ext", "external", {
          statement: "True",
          isProjectLocal: false,
          prominence: 1,
        }),
      ],
      [
        { id: "e1", from: "Demo.target", to: "Demo.helper", kind: "proof", isTransitive: false },
        { id: "e2", from: "Demo.helper", to: "Demo.plumb", kind: "proof", isTransitive: false },
        { id: "e3", from: "Demo.target", to: "Demo.defn", kind: "proof", isTransitive: false },
        { id: "e4", from: "Demo.helper", to: "Demo.ext", kind: "type", isTransitive: false },
      ],
      "Demo.target",
    );
    const story = buildStoryWalkthrough(graph);
    const cast = story.stops.find((stop) => stop.kind === "cast")!;
    expect(cast.nodeIds).toEqual(["Demo.defn"]);
    const beats = story.stops.filter((stop) => stop.kind === "beat");
    expect(beats.map((stop) => stop.nodeIds[0])).toEqual(["Demo.helper"]);
    const audit = story.stops.find((stop) => stop.kind === "audit")!;
    expect(audit.bulletPoints.join("\n")).toContain("native_decide");
    expect(audit.bulletPoints.join("\n")).toContain("Demo.target");
    expect(audit.trust.items.map((item) => item.kind)).toContain("native_decide");
  });

  it("is deterministic across repeated builds", () => {
    for (const key of ["sqrt2_irrational", "main_theorem", "sorry_theorem"] as const) {
      const a = buildStoryWalkthrough(BUNDLED_GRAPHS[key]);
      const b = buildStoryWalkthrough(BUNDLED_GRAPHS[key]);
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    }
  });
});
