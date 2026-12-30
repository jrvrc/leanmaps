import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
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

  it("reports invalid JSON text clearly", () => {
    const result = parseGraphJson("{not json");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/invalid JSON/i);
    }
  });
});
