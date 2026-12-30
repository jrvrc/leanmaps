import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import { collapseToL1ExpandedClusterIds, projectGraph } from "../graph/projection";
import { layoutProjectedGraph } from "./elkLayout";

describe("ELK compound layout", () => {
  it("lays out nested expanded clusters deterministically with parent-relative coordinates", async () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const projected = projectGraph({
      graph,
      layer: "both",
      showPlumbing: false,
      showTransitive: false,
      showExternal: true,
      expandedClusterIds: collapseToL1ExpandedClusterIds(graph),
    });

    const first = await layoutProjectedGraph(projected);
    const second = await layoutProjectedGraph(projected);
    expect(second).toEqual(first);

    const rootContainer = first.nodes.find(
      (node) => node.id === "cluster:Fixture.main_theorem",
    );
    expect(rootContainer?.kind).toBe("cluster-container");
    expect(rootContainer?.parentId).toBeNull();

    const chapterSummary = first.nodes.find(
      (node) => node.id === "cluster:Fixture.natLabel",
    );
    expect(chapterSummary?.kind).toBe("cluster-summary");
    expect(chapterSummary?.parentId).toBe("cluster:Fixture.main_theorem");

    for (const node of first.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      expect(node.width).toBeGreaterThan(0);
      expect(node.height).toBeGreaterThan(0);
    }
  });

  it("builds nested compound containers when inner chapters are expanded", async () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const projected = projectGraph({
      graph,
      layer: "both",
      showPlumbing: false,
      showTransitive: false,
      showExternal: false,
      expandedClusterIds: [
        "cluster:Fixture.main_theorem",
        "cluster:Fixture.twice_succ_eq",
        "cluster:Fixture.twice_add",
      ],
    });

    const layout = await layoutProjectedGraph(projected);
    const inner = layout.nodes.find(
      (node) => node.id === "cluster:Fixture.twice_add",
    );
    expect(inner?.kind).toBe("cluster-container");
    expect(inner?.parentId).toBe("cluster:Fixture.twice_succ_eq");
  });
});
