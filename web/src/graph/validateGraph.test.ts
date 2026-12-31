import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import { computeBoundaryEdges } from "./boundary";
import { parseGraphJson, validateGraphJson } from "./validateGraph";

function cloneMain(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(BUNDLED_GRAPHS.main_theorem)) as Record<string, unknown>;
}

describe("local JSON graph validation", () => {
  it("accepts the bundled schema-valid graph", () => {
    for (const graph of Object.values(BUNDLED_GRAPHS)) {
      const result = validateGraphJson(JSON.parse(JSON.stringify(graph)));
      expect(result.ok).toBe(true);
    }
  });

  it("rejects wrong versions, malformed nodes, and dangling edges with clear messages", () => {
    const badVersion = cloneMain();
    badVersion.schemaVersion = "0.9.0";
    const versionResult = validateGraphJson(badVersion);
    expect(versionResult.ok).toBe(false);
    if (!versionResult.ok) {
      expect(versionResult.errors.some((error) => error.includes("schemaVersion"))).toBe(true);
    }

    const badNode = cloneMain();
    const nodes = badNode.nodes as Array<Record<string, unknown>>;
    nodes[0]!.role = "not-a-role";
    const nodeResult = validateGraphJson(badNode);
    expect(nodeResult.ok).toBe(false);
    if (!nodeResult.ok) {
      expect(nodeResult.errors.some((error) => error.includes("/nodes/0/role"))).toBe(true);
    }

    const badEdge = cloneMain();
    const edges = badEdge.edges as Array<Record<string, unknown>>;
    edges[0]!.to = "Missing.node";
    const edgeResult = validateGraphJson(badEdge);
    expect(edgeResult.ok).toBe(false);
    if (!edgeResult.ok) {
      expect(edgeResult.errors.some((error) => error.includes("references unknown node"))).toBe(
        true,
      );
    }
  });

  it("validates optional comprehension metadata", () => {
    const graph = cloneMain();
    const nodes = graph.nodes as Array<Record<string, unknown>>;
    const local = nodes.find((node) => typeof node.sourceSnippet === "string");
    expect(local).toBeDefined();
    expect(local && "signatureParts" in local).toBe(true);

    const badSnippet = cloneMain();
    (badSnippet.nodes as Array<Record<string, unknown>>)[0]!.sourceSnippet = "";
    const snippetResult = validateGraphJson(badSnippet);
    expect(snippetResult.ok).toBe(false);

    const badSignature = cloneMain();
    (badSignature.nodes as Array<Record<string, unknown>>)[0]!.signatureParts = {
      binders: [],
      params: [],
    };
    const signatureResult = validateGraphJson(badSignature);
    expect(signatureResult.ok).toBe(false);
    if (!signatureResult.ok) {
      expect(
        signatureResult.errors.some((error) => error.includes("signatureParts")),
      ).toBe(true);
    }
  });

  it("validates L3 step metadata and rejects malformed step payloads", () => {
    const graph = cloneMain();
    const nodes = graph.nodes as Array<Record<string, unknown>>;
    const step = nodes.find((node) => node.role === "step");
    expect(step).toBeDefined();
    expect(step && "stateDiff" in step).toBe(true);

    const badKind = cloneMain();
    const badStep = (badKind.nodes as Array<Record<string, unknown>>).find(
      (node) => node.role === "step",
    )!;
    badStep.stepKind = "bogus";
    const kindResult = validateGraphJson(badKind);
    expect(kindResult.ok).toBe(false);
    if (!kindResult.ok) {
      expect(kindResult.errors.some((error) => error.includes("stepKind"))).toBe(true);
    }

    const missingDiff = cloneMain();
    const missingStep = (missingDiff.nodes as Array<Record<string, unknown>>).find(
      (node) => node.role === "step",
    )!;
    delete missingStep.stateDiff;
    const missingResult = validateGraphJson(missingDiff);
    expect(missingResult.ok).toBe(false);

    const badGoal = cloneMain();
    const badGoalStep = (badGoal.nodes as Array<Record<string, unknown>>).find(
      (node) => node.role === "step",
    )!;
    (badGoalStep.stateDiff as Record<string, unknown>).goalBefore = "";
    const goalResult = validateGraphJson(badGoal);
    expect(goalResult.ok).toBe(false);
  });

  it("accepts older declaration-only v1.1/v1.2 graphs and normalizes legacy v1.3 boundaryEdges", () => {
    const main = BUNDLED_GRAPHS.main_theorem;
    const current = cloneMain();
    const nodes = (current.nodes as Array<Record<string, unknown>>).filter(
      (node) => node.role !== "step",
    );
    for (const node of nodes) {
      delete node.parentDecl;
      delete node.stepKind;
      delete node.stepOrder;
      delete node.label;
      delete node.stepName;
      delete node.stateBefore;
      delete node.stateAfter;
      delete node.stateDiff;
    }
    const clusters = (current.clusters as Array<Record<string, unknown>>).map((cluster) => {
      const memberIds = (cluster.memberIds as string[]).filter((id) => !id.includes("#step:"));
      const legacyEdges = computeBoundaryEdges(main.edges, memberIds);
      const copy: Record<string, unknown> = { ...cluster, memberIds, boundaryEdges: legacyEdges };
      delete copy.boundaryCounts;
      return copy;
    });
    for (const version of ["1.1.0", "1.2.0", "1.3.0"] as const) {
      const legacy = { ...current, schemaVersion: version, nodes, clusters };
      const result = validateGraphJson(legacy);
      expect(result.ok, `schemaVersion ${version}`).toBe(true);
      if (result.ok) {
        expect(result.graph.schemaVersion).toBe(version);
        for (const cluster of result.graph.clusters) {
          expect("boundaryEdges" in cluster).toBe(false);
          expect(cluster.boundaryCounts.outgoing + cluster.boundaryCounts.incoming).toBeGreaterThanOrEqual(0);
        }
      }
    }
    // v1.1 nodes may omit comprehension metadata entirely.
    const v11 = {
      ...current,
      schemaVersion: "1.1.0",
      nodes: nodes.map((node) => {
        const copy = { ...node };
        delete copy.sourceSnippet;
        delete copy.signatureParts;
        return copy;
      }),
      clusters,
    };
    expect(validateGraphJson(v11).ok).toBe(true);
  });

  it("validates v2.0.0 compact boundaryCounts and rejects duplicated legacy boundaryEdges", () => {
    const missing = cloneMain();
    const cluster = (missing.clusters as Array<Record<string, unknown>>)[0]!;
    delete cluster.boundaryCounts;
    const missingResult = validateGraphJson(missing);
    expect(missingResult.ok).toBe(false);
    if (!missingResult.ok) {
      expect(missingResult.errors.some((error) => error.includes("boundaryCounts"))).toBe(true);
    }

    const badCount = cloneMain();
    const badCluster = (badCount.clusters as Array<Record<string, unknown>>)[0]!;
    (badCluster.boundaryCounts as Record<string, unknown>).incoming = -1;
    expect(validateGraphJson(badCount).ok).toBe(false);

    const duplicated = cloneMain();
    const dupCluster = (duplicated.clusters as Array<Record<string, unknown>>)[0]!;
    dupCluster.boundaryEdges = [];
    const dupResult = validateGraphJson(duplicated);
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) {
      expect(dupResult.errors.some((error) => error.includes("unexpected property"))).toBe(true);
    }
  });

  it("requires and normalizes v3 trust-boundary flags (usesNativeDecide / containsNativeDecide)", () => {
    const graph = cloneMain();
    const nodes = graph.nodes as Array<Record<string, unknown>>;
    const clusters = graph.clusters as Array<Record<string, unknown>>;
    expect(nodes.every((node) => typeof node.usesNativeDecide === "boolean")).toBe(true);
    expect(clusters.every((cluster) => typeof cluster.containsNativeDecide === "boolean")).toBe(
      true,
    );

    const missingNodeFlag = cloneMain();
    delete (missingNodeFlag.nodes as Array<Record<string, unknown>>)[0]!.usesNativeDecide;
    const missingNodeResult = validateGraphJson(missingNodeFlag);
    expect(missingNodeResult.ok).toBe(false);
    if (!missingNodeResult.ok) {
      expect(missingNodeResult.errors.some((error) => error.includes("usesNativeDecide"))).toBe(true);
    }

    const missingClusterFlag = cloneMain();
    delete (missingClusterFlag.clusters as Array<Record<string, unknown>>)[0]!
      .containsNativeDecide;
    const missingClusterResult = validateGraphJson(missingClusterFlag);
    expect(missingClusterResult.ok).toBe(false);
    if (!missingClusterResult.ok) {
      expect(
        missingClusterResult.errors.some((error) => error.includes("containsNativeDecide")),
      ).toBe(true);
    }

    // Legacy v2.0.0 lacks trust flags; the viewer defaults them to false and keeps compact counts.
    const legacyV2 = cloneMain();
    legacyV2.schemaVersion = "2.0.0";
    for (const node of legacyV2.nodes as Array<Record<string, unknown>>) {
      delete node.usesNativeDecide;
    }
    for (const cluster of legacyV2.clusters as Array<Record<string, unknown>>) {
      delete cluster.containsNativeDecide;
    }
    const legacyResult = validateGraphJson(legacyV2);
    expect(legacyResult.ok).toBe(true);
    if (legacyResult.ok) {
      expect(legacyResult.graph.schemaVersion).toBe("2.0.0");
      expect(legacyResult.graph.nodes.every((node) => node.usesNativeDecide === false)).toBe(true);
      expect(
        legacyResult.graph.clusters.every((cluster) => cluster.containsNativeDecide === false),
      ).toBe(true);
    }
  });

  it("reports invalid JSON text clearly", () => {
    const result = parseGraphJson("{not json");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/invalid JSON/i);
    }
  });
});
