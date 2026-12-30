import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import type { Graph } from "../types";
import {
  allClusterIds,
  collapseToL1ExpandedClusterIds,
  expandAllClusterIds,
  projectGraph,
  toggleClusterExpansion,
  type ProjectedGraph,
} from "./projection";

const ALL_VISIBLE = {
  showPlumbing: true,
  showExternal: true,
  showTransitive: true,
} as const;

function project(
  graph: Graph,
  overrides: Partial<Parameters<typeof projectGraph>[0]> = {},
): ProjectedGraph {
  return projectGraph({
    graph,
    layer: "both",
    ...ALL_VISIBLE,
    expandedClusterIds: expandAllClusterIds(graph),
    ...overrides,
  });
}

function edgeGroupKey(from: string, kind: string, to: string): string {
  return `${from}\u0000${kind}\u0000${to}`;
}

describe("graph projection", () => {
  it("a. collapsing clusters preserves exact external connectivity and bundle counts", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const projected = project(graph, {
      expandedClusterIds: collapseToL1ExpandedClusterIds(graph),
    });

    // At L1 the root theorem frame is expanded and chapter clusters are summaries.
    expect(projected.containers.map((container) => container.id)).toEqual([
      "cluster:Fixture.main_theorem",
    ]);
    const summaryIds = projected.nodes
      .filter((node) => node.kind === "cluster-summary")
      .map((node) => node.id);
    expect(summaryIds).toContain("cluster:Fixture.natLabel");
    expect(summaryIds).toContain("cluster:Fixture.twice_succ_eq");
    expect(summaryIds).toContain("cluster:Fixture.twice_zero");

    // Every visible declaration belongs to a rendered declaration or summary.
    for (const node of graph.nodes) {
      expect(projected.representativeByNodeId[node.id]).not.toBeNull();
    }

    const expectedGroups = new Map<string, { from: string; to: string; kind: string; ids: string[] }>();
    for (const edge of graph.edges) {
      const from = projected.representativeByNodeId[edge.from]!;
      const to = projected.representativeByNodeId[edge.to]!;
      if (from === to) continue; // folded internally into a summary node
      const key = edgeGroupKey(from, edge.kind, to);
      const group = expectedGroups.get(key) ?? { from, to, kind: edge.kind, ids: [] };
      group.ids.push(edge.id);
      expectedGroups.set(key, group);
    }

    expect(projected.edges).toHaveLength(expectedGroups.size);
    let sawBundledEdge = false;
    for (const [key, group] of expectedGroups) {
      const projectedEdge = projected.edges.find(
        (edge) =>
          edge.from === group.from && edge.to === group.to && edge.kind === group.kind,
      );
      expect(projectedEdge, `missing projected edge for ${key}`).toBeDefined();
      expect(projectedEdge!.count).toBe(group.ids.length);
      expect(projectedEdge!.edgeIds).toEqual([...group.ids].sort());
      if (group.ids.length > 1) sawBundledEdge = true;
    }
    expect(sawBundledEdge).toBe(true);
    expect(projected.stats.bundledEdgeCount).toBeGreaterThan(0);

    // Explicitly verify every boundary edge of every collapsed chapter still maps
    // to a projected edge incident on that summary node.
    for (const cluster of graph.clusters) {
      if (!summaryIds.includes(cluster.id)) continue;
      const memberSet = new Set(cluster.memberIds);
      for (const boundary of cluster.boundaryEdges) {
        const original = graph.edges.find((edge) => edge.id === boundary.id);
        expect(original).toBeDefined();
        const from = projected.representativeByNodeId[boundary.from]!;
        const to = projected.representativeByNodeId[boundary.to]!;
        expect(memberSet.has(boundary.from) ? from : to).toBe(cluster.id);
        const projectedEdge = projected.edges.find(
          (edge) =>
            edge.from === from &&
            edge.to === to &&
            edge.kind === boundary.kind &&
            edge.edgeIds.includes(boundary.id),
        );
        expect(projectedEdge).toBeDefined();
        expect(projectedEdge!.edgeIds).toContain(boundary.id);
      }
    }

    // Expanded all has one count-1 edge per original edge, same reachability.
    const fullyExpanded = project(graph);
    expect(fullyExpanded.edges).toHaveLength(graph.edges.length);
    expect(fullyExpanded.edges.every((edge) => edge.count === 1)).toBe(true);
  });

  it("b. layer switching isolates proof vs statement edges cleanly", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const proof = project(graph, { layer: "proof" });
    const statement = project(graph, { layer: "statement" });
    const both = project(graph, { layer: "both" });

    const proofIds = new Set(
      graph.edges.filter((edge) => edge.kind === "proof").map((edge) => edge.id),
    );
    const typeIds = new Set(
      graph.edges.filter((edge) => edge.kind === "type").map((edge) => edge.id),
    );

    expect(proof.edges.every((edge) => edge.kind === "proof")).toBe(true);
    expect(statement.edges.every((edge) => edge.kind === "type")).toBe(true);

    const collect = (projected: ProjectedGraph) =>
      new Set(projected.edges.flatMap((edge) => edge.edgeIds));

    expect(collect(proof)).toEqual(proofIds);
    expect(collect(statement)).toEqual(typeIds);
    expect(collect(both)).toEqual(new Set([...proofIds, ...typeIds]));

    // Statement layer must never leak proof edges, even when bundled.
    for (const edge of proof.edges) {
      expect(edgeIdsOf(statement).has(edge.edgeIds[0])).toBe(false);
    }

    // Transitive toggle also filters only redundant proof edges.
    const withoutTransitive = project(graph, { layer: "proof", showTransitive: false });
    const transitiveIds = new Set(
      graph.edges.filter((edge) => edge.isTransitive).map((edge) => edge.id),
    );
    for (const edge of withoutTransitive.edges) {
      for (const id of edge.edgeIds) expect(transitiveIds.has(id)).toBe(false);
    }
  });

  it("c. showPlumbing=false never hides target, sorry, sorryAx, or axiom nodes", () => {
    for (const [key, graph] of Object.entries(BUNDLED_GRAPHS)) {
      const projected = project(graph, {
        showPlumbing: false,
        showExternal: false,
      });
      const renderedDeclarations = new Set(
        projected.nodes
          .filter((node) => node.kind === "declaration")
          .map((node) => node.id),
      );
      const protectedIds = graph.nodes
        .filter(
          (node) =>
            node.id === graph.target ||
            node.name === "sorryAx" ||
            node.id === "sorryAx" ||
            node.role === "sorry" ||
            node.role === "axiom" ||
            node.declarationKind === "axiom",
        )
        .map((node) => node.id);

      expect(protectedIds.length).toBeGreaterThan(0);
      for (const id of protectedIds) {
        expect(renderedDeclarations.has(id), `${key}: ${id} must stay visible`).toBe(true);
        expect(projected.representativeByNodeId[id]).toBe(id);
      }

      // Non-protected plumbing nodes are actually hidden.
      const visiblePlumbing = projected.nodes.filter(
        (node) => node.kind === "declaration" && node.node.isPlumbing,
      );
      expect(visiblePlumbing).toHaveLength(0);
      if (graph.meta.plumbingCount > 0) {
        expect(projected.stats.foldedPlumbingCount).toBeGreaterThan(0);
      }
    }

    const sorryGraph = BUNDLED_GRAPHS.sorry_theorem;
    const sorryProjected = project(sorryGraph, {
      showPlumbing: false,
      showExternal: false,
    });
    expect(sorryProjected.representativeByNodeId["sorryAx"]).toBe("sorryAx");
    expect(sorryProjected.representativeByNodeId["Fixture.shift_eq_axiom"]).toBe(
      "Fixture.shift_eq_axiom",
    );
  });

  it("d. sorry_theorem surfaces containsSorry and containsNonStandardAxiom badges when chapters collapse", () => {
    const graph = BUNDLED_GRAPHS.sorry_theorem;
    const projected = project(graph, {
      expandedClusterIds: collapseToL1ExpandedClusterIds(graph),
    });

    const rootContainer = projected.containers.find(
      (container) => container.id === "cluster:Fixture.sorry_theorem",
    );
    expect(rootContainer).toBeDefined();
    expect(rootContainer!.containsSorry).toBe(true);
    expect(rootContainer!.containsNonStandardAxiom).toBe(true);

    const chapterSummary = projected.nodes.find(
      (node) => node.id === "cluster:Fixture.shift_eq_from_axiom",
    );
    expect(chapterSummary?.kind).toBe("cluster-summary");
    if (chapterSummary?.kind === "cluster-summary") {
      expect(chapterSummary.containsNonStandardAxiom).toBe(true);
      expect(chapterSummary.memberCount).toBe(2);
    }

    expect(projected.warnings.containsSorry).toBe(true);
    expect(projected.warnings.containsNonStandardAxiom).toBe(true);

    // sorryAx is a direct child of the root chapter and remains directly visible,
    // while the theorem itself carries both warning flags in its node card.
    const targetNode = projected.nodes.find((node) => node.id === graph.target);
    expect(targetNode?.kind).toBe("declaration");
    if (targetNode?.kind === "declaration") {
      expect(targetNode.containsSorry).toBe(true);
      expect(targetNode.containsNonStandardAxiom).toBe(true);
    }
    expect(projected.representativeByNodeId["sorryAx"]).toBe("sorryAx");
  });

  it("toggleClusterExpansion collapses descendants and re-expands children collapsed", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    expect(collapseToL1ExpandedClusterIds(graph)).toEqual([
      "cluster:Fixture.main_theorem",
    ]);
    expect(allClusterIds(graph)).toHaveLength(graph.clusters.length);

    let expanded: string[] = collapseToL1ExpandedClusterIds(graph);
    expanded = toggleClusterExpansion(graph, expanded, "cluster:Fixture.twice_succ_eq");
    expect(expanded).toContain("cluster:Fixture.twice_succ_eq");
    // Its nested children start collapsed.
    expect(expanded).not.toContain("cluster:Fixture.twice_add");
    expect(expanded).not.toContain("cluster:Fixture.add_assoc_local");

    expanded = toggleClusterExpansion(graph, expanded, "cluster:Fixture.twice_add");
    expect(expanded).toContain("cluster:Fixture.twice_add");
    expanded = toggleClusterExpansion(graph, expanded, "cluster:Fixture.twice_succ_eq");
    expect(expanded).not.toContain("cluster:Fixture.twice_succ_eq");
    expect(expanded).not.toContain("cluster:Fixture.twice_add");
    expect(expanded).toContain("cluster:Fixture.main_theorem");
  });
});

function edgeIdsOf(projected: ProjectedGraph): Set<string> {
  return new Set(projected.edges.flatMap((edge) => edge.edgeIds));
}
