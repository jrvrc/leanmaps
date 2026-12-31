import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import type { Graph, GraphEdge, GraphNode } from "../types";
import {
  fileNodeIdentity,
  mappedFileEdges,
  projectFilesGraph,
} from "./filesProjection";
import { projectGraph } from "./projection";

function makeNode(overrides: Partial<GraphNode> & { id: string; name: string }): GraphNode {
  return {
    role: "lemma",
    declarationKind: "theorem",
    module: overrides.name.split(".")[0] ?? "",
    isProjectLocal: true,
    source: null,
    statement: "",
    axioms: [],
    nonStandardAxioms: [],
    hasSorry: false,
    usesNativeDecide: false,
    isPlumbing: false,
    plumbingReason: null,
    prominence: 0,
    prominenceBreakdown: {
      dominatorSubtreeSize: 1,
      subtreeScore: 0,
      proofFanIn: 0,
      fanInScore: 0,
      localScore: 1000,
      hiddenProofSize: 0,
      statementComplexity: 1,
      compressionRatio: 0,
    },
    isLandmark: false,
    ...overrides,
  };
}

function makeEdge(from: string, to: string, kind: "proof" | "type"): GraphEdge {
  return {
    id: `${from}:${kind}:${to}`,
    from,
    to,
    kind,
    isTransitive: false,
  };
}

function syntheticGraph(): Graph {
  const nodes: GraphNode[] = [
    makeNode({
      id: "A.B.C.main",
      name: "A.B.C.main",
      role: "theorem",
      module: "A.B.C",
      source: { file: "A/B/C.lean", startLine: 1, startColumn: 0, endLine: 5, endColumn: 0 },
      prominence: 900,
    }),
    makeNode({
      id: "A.B.C.helper",
      name: "A.B.C.helper",
      module: "A.B.C",
      source: { file: "A/B/C.lean", startLine: 7, startColumn: 0, endLine: 9, endColumn: 0 },
      prominence: 400,
    }),
    makeNode({
      id: "A.B.D.other",
      name: "A.B.D.other",
      module: "A.B.D",
      source: { file: "A/B/D.lean", startLine: 1, startColumn: 0, endLine: 5, endColumn: 0 },
      nonStandardAxioms: ["evilAxiom"],
      prominence: 600,
    }),
    makeNode({
      id: "A.E.util",
      name: "A.E.util",
      role: "def",
      declarationKind: "definition",
      module: "A.E",
      source: { file: "A/E.lean", startLine: 1, startColumn: 0, endLine: 4, endColumn: 0 },
      prominence: 300,
    }),
    makeNode({
      id: "Root.attr",
      name: "Root.attr",
      module: "Root",
      source: { file: "Root.lean", startLine: 1, startColumn: 0, endLine: 3, endColumn: 0 },
      isPlumbing: true,
      role: "plumbing",
      plumbingReason: "test plumbing",
      prominence: 10,
    }),
    makeNode({
      id: "External.core",
      name: "External.core",
      role: "external",
      declarationKind: "definition",
      module: "External",
      isProjectLocal: false,
      source: null,
      prominence: 100,
    }),
    makeNode({
      id: "A.B.C.main#step:0",
      name: "A.B.C.main.step",
      role: "step",
      declarationKind: "step",
      module: "A.B.C",
      source: { file: "A/B/C.lean", startLine: 3, startColumn: 2, endLine: 3, endColumn: 20 },
      parentDecl: "A.B.C.main",
    }),
  ];
  const edges: GraphEdge[] = [
    makeEdge("A.B.C.main", "A.B.C.helper", "proof"),
    makeEdge("A.B.C.main", "A.B.D.other", "proof"),
    makeEdge("A.B.C.helper", "A.B.D.other", "type"),
    makeEdge("A.B.C.main", "A.E.util", "proof"),
    makeEdge("A.B.D.other", "External.core", "type"),
    makeEdge("A.B.C.main#step:0", "A.B.D.other", "proof"),
  ];
  return {
    schemaVersion: "2.0.0",
    generator: "leanmaps-extractor",
    target: "A.B.C.main",
    nodes,
    edges,
    landmarks: [],
    clusters: [],
    meta: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      plumbingCount: 1,
      transitiveEdgeCount: 0,
      clusterCount: 0,
      landmarkCount: 0,
      modules: ["A.B.C", "A.B.D", "A.E", "Root"],
      toolchain: "test",
      leanVersion: "test",
    },
  };
}

describe("Files & imports projection", () => {
  it("collapses project-local declarations into file nodes grouped by nested folders", () => {
    const graph = syntheticGraph();
    const files = projectFilesGraph(graph);

    expect(files.layer).toBe("files");
    expect(files.nodes.every((node) => node.kind === "file")).toBe(true);
    expect(files.nodes.map((node) => node.id)).toEqual([
      "file:A/B/C.lean",
      "file:A/B/D.lean",
      "file:A/E.lean",
      "file:Root.lean",
    ]);
    expect(
      files.nodes.map((node) => (node.kind === "file" ? node.declarationCount : -1)),
    ).toEqual([2, 1, 1, 1]);
    expect(files.representativeByNodeId["External.core"]).toBeNull();
    expect(files.representativeByNodeId["A.B.C.main#step:0"]).toBeNull();
    expect(files.representativeByNodeId["A.B.C.main"]).toBe("file:A/B/C.lean");

    expect(files.containers.map((container) => container.id)).toEqual([
      "folder:A",
      "folder:A/B",
    ]);
    expect(files.containers.map((container) => container.kind)).toEqual([
      "folder-container",
      "folder-container",
    ]);
    const folderA = files.containers.find((container) => container.id === "folder:A")!;
    const folderAB = files.containers.find((container) => container.id === "folder:A/B")!;
    expect(folderA.kind === "folder-container" && folderA.fileCount).toBe(3);
    expect(folderAB.kind === "folder-container" && folderAB.parentContainerId).toBe("folder:A");
    expect(folderAB.kind === "folder-container" && folderAB.depth).toBe(1);

    const fileC = files.nodes.find((node) => node.id === "file:A/B/C.lean")!;
    expect(fileC.parentContainerId).toBe("folder:A/B");
    expect(fileC.kind === "file" && fileC.isTargetFile).toBe(true);
    expect(fileC.kind === "file" && fileC.folder).toBe("A/B");
    const fileD = files.nodes.find((node) => node.id === "file:A/B/D.lean")!;
    expect(fileD.kind === "file" && fileD.containsNonStandardAxiom).toBe(true);
    expect(fileD.kind === "file" && fileD.prominence).toBe(600);
  });

  it("aggregates cross-file proof and type dependencies with exact counts", () => {
    const graph = syntheticGraph();
    const files = projectFilesGraph(graph);
    expect(files.edges.map((edge) => [edge.from, edge.kind, edge.to, edge.count])).toEqual([
      ["file:A/B/C.lean", "proof", "file:A/B/D.lean", 1],
      ["file:A/B/C.lean", "type", "file:A/B/D.lean", 1],
      ["file:A/B/C.lean", "proof", "file:A/E.lean", 1],
    ]);
    const first = files.edges.find(
      (edge) => edge.from === "file:A/B/C.lean" && edge.to === "file:A/B/D.lean" && edge.kind === "proof",
    )!;
    expect(first.edgeIds).toEqual(["A.B.C.main:proof:A.B.D.other"]);
    expect(first.isFileEdge).toBe(true);
    expect(files.representativeByNodeId["A.B.C.helper"]).toBe("file:A/B/C.lean");
    expect(mappedFileEdges(graph)).toHaveLength(3);
  });

  it("reports deterministic stats and works with the declaration-map file filter", () => {
    const graph = syntheticGraph();
    const files = projectFilesGraph(graph);
    expect(files.stats.fileCount).toBe(4);
    expect(files.stats.folderCount).toBe(2);
    expect(files.stats.projectedEdgeCount).toBe(3);

    const filtered = projectGraph({
      graph,
      layer: "both",
      showPlumbing: true,
      showTransitive: true,
      showExternal: true,
      fileFilter: fileNodeIdentity("A/B/C.lean").fileKey,
      expandedClusterIds: [],
    });
    const renderedIds = filtered.nodes
      .filter((node) => node.kind === "declaration")
      .map((node) => node.id)
      .sort();
    expect(renderedIds).toEqual(["A.B.C.helper", "A.B.C.main"]);
  });

  it("projects the bundled demos with exact cross-file edge conservation", () => {
    for (const [name, graph] of Object.entries(BUNDLED_GRAPHS)) {
      const files = projectFilesGraph(graph);
      expect(files.nodes.length, name).toBeGreaterThan(0);
      const represented = files.edges.reduce((sum, edge) => sum + edge.count, 0);
      expect(represented, name).toBe(mappedFileEdges(graph).length);
      for (const file of files.nodes) {
        if (file.kind !== "file") continue;
        expect(file.declarations).toEqual([...file.declarations].sort());
        expect(file.declarationCount).toBe(file.declarations.length);
      }
      if (name === "sqrt2_irrational") {
        // Source-less compiler auxiliary lemmas inherit Sqrt2.lean via module.
        expect(files.nodes.map((node) => node.id)).toEqual(["file:Sqrt2.lean"]);
      }
    }
  });
});
