import { describe, expect, it } from "vitest";
import {
  BUNDLE_FORMAT_VERSION,
  bundleReaderReadText,
  createRemoteBundleReader,
  decodeSkeletonToGraph,
  loadBundleDetailShard,
  loadBundleFromReader,
  mergeDetailShard,
  normalizeLocalBundlePaths,
  parseBundleManifestJson,
  parseDetailShardJson,
  parseSkeletonJson,
  type BundleManifest,
  type BundleReader,
  type DetailShard,
  type SkeletonShard,
} from "./bundle";

const BASE_META = {
  nodeCount: 3,
  edgeCount: 2,
  plumbingCount: 0,
  transitiveEdgeCount: 0,
  clusterCount: 1,
  landmarkCount: 1,
  modules: ["Demo"],
  toolchain: "leanprover/lean4:v4.37.1",
  leanVersion: "4.37.1",
};

const BASE_NODE = {
  role: "lemma" as const,
  declarationKind: "theorem" as const,
  module: "Demo",
  isProjectLocal: true,
  source: null,
  statementPreview: "preview",
  axioms: [],
  nonStandardAxioms: [],
  hasSorry: false,
  usesNativeDecide: false,
  isPlumbing: false,
  plumbingReason: null,
  prominence: 100,
  prominenceBreakdown: {
    dominatorSubtreeSize: 1,
    subtreeScore: 0,
    proofFanIn: 0,
    fanInScore: 0,
    localScore: 1000 as const,
    hiddenProofSize: 0,
    statementComplexity: 1,
    compressionRatio: 0,
  },
  isLandmark: false,
};

function makeSkeleton(): SkeletonShard {
  return {
    bundleFormatVersion: BUNDLE_FORMAT_VERSION,
    schemaVersion: "3.0.0",
    generator: "leanmaps-extractor",
    target: "Demo.main",
    nodes: [
      {
        ...BASE_NODE,
        index: 0,
        id: "Demo.main",
        name: "Demo.main",
        role: "theorem",
        isLandmark: true,
        usesNativeDecide: true,
      },
      {
        ...BASE_NODE,
        index: 1,
        id: "Demo.helper",
        name: "Demo.helper",
      },
      {
        ...BASE_NODE,
        index: 2,
        id: "Demo.main#step:0",
        name: "have h",
        role: "step",
        declarationKind: "step",
        parentIndex: 0,
        stepKind: "have",
        stepOrder: 0,
        label: "have h",
        stepName: "h",
      },
    ],
    edges: [
      [0, 1, 1],
      [0, 1, 0],
    ],
    landmarks: [0],
    clusters: [
      {
        id: "cluster:Demo.main",
        label: "Demo.main",
        rootIndex: 0,
        parentClusterIndex: null,
        depth: 0,
        memberIndices: [0, 1, 2],
        childClusterIndices: [],
        boundaryCounts: {
          incoming: 0,
          outgoing: 0,
          incomingProof: 0,
          outgoingProof: 0,
          incomingType: 0,
          outgoingType: 0,
        },
        containsSorry: false,
        containsNonStandardAxiom: false,
        containsNativeDecide: true,
      },
    ],
    meta: BASE_META,
  };
}

function makeManifest(): BundleManifest {
  return {
    bundleFormatVersion: BUNDLE_FORMAT_VERSION,
    schemaVersion: "3.0.0",
    generator: "leanmaps-extractor",
    target: "Demo.main",
    title: "Demo.main",
    skeleton: { file: "skeleton.json.gz", bytes: 100 },
    stats: {
      nodeCount: 3,
      edgeCount: 2,
      clusterCount: 1,
      landmarkCount: 1,
      plumbingCount: 0,
      transitiveEdgeCount: 0,
      declarationCount: 2,
      stepCount: 1,
      moduleCount: 1,
    },
    trustBoundary: {
      hasSorry: false,
      containsNonStandardAxiom: false,
      usesNativeDecide: true,
      nonStandardAxiomCount: 0,
      usesNativeDecideCount: 1,
      compilerTrustAxioms: [],
    },
    modules: [
      { module: "Demo", file: "details/Demo.json.gz", bytes: 50, nodeCount: 3, isProjectModule: true },
    ],
    l0: {
      target: "Demo.main",
      landmarks: [
        {
          index: 0,
          id: "Demo.main",
          name: "Demo.main",
          role: "theorem",
          module: "Demo",
          prominence: 100,
          hasSorry: false,
          usesNativeDecide: true,
        },
      ],
    },
  };
}

const DETAIL: DetailShard = {
  bundleFormatVersion: BUNDLE_FORMAT_VERSION,
  schemaVersion: "3.0.0",
  module: "Demo",
  slug: "Demo",
  nodes: [
    {
      index: 0,
      id: "Demo.main",
      statement: "theorem Demo.main : True",
      sourceSnippet: "theorem main : True := trivial",
      signatureParts: { binders: [], hypotheses: [], conclusion: "True" },
    },
    {
      index: 2,
      id: "Demo.main#step:0",
      statement: "have h : True",
      stateBefore: { goals: [{ hypotheses: [], target: "True" }] },
      stateAfter: { goals: [] },
      stateDiff: {
        addedHypotheses: [],
        removedHypotheses: [],
        changedHypotheses: [],
        goalBefore: "⊢ True",
        goalAfter: "no goals",
      },
    },
  ],
};

function textReader(files: Record<string, string>): BundleReader {
  return {
    describePath: (p) => `memory:${p}`,
    readBytes: async (p) => {
      const value = files[p];
      if (value === undefined) throw new Error(`missing ${p}`);
      return new TextEncoder().encode(value);
    },
  };
}

describe("integer-indexed sharded bundle", () => {
  it("decodes integer-indexed skeleton nodes/edges/clusters back to string ids", () => {
    const skeleton = makeSkeleton();
    const parsed = parseSkeletonJson(JSON.stringify(skeleton));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const graph = decodeSkeletonToGraph(parsed.value);
    expect(graph.schemaVersion).toBe("3.0.0");
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "Demo.main",
      "Demo.helper",
      "Demo.main#step:0",
    ]);
    expect(graph.nodes[2]?.parentDecl).toBe("Demo.main");
    expect(graph.nodes[0]?.usesNativeDecide).toBe(true);
    expect(graph.nodes[0]?.statement).toBe("preview");
    expect(graph.nodes[0]?.sourceSnippet).toBeUndefined();
    expect(graph.nodes[0]?.signatureParts).toBeUndefined();
    expect(graph.nodes[2]?.stateDiff).toBeUndefined();

    expect(graph.edges).toEqual([
      {
        id: "Demo.main:proof:Demo.helper",
        from: "Demo.main",
        to: "Demo.helper",
        kind: "proof",
        isTransitive: false,
      },
      {
        id: "Demo.main:type:Demo.helper",
        from: "Demo.main",
        to: "Demo.helper",
        kind: "type",
        isTransitive: false,
      },
    ]);
    expect(graph.landmarks).toEqual(["Demo.main"]);
    expect(graph.clusters[0]?.memberIds).toEqual([
      "Demo.main",
      "Demo.helper",
      "Demo.main#step:0",
    ]);
    expect(graph.clusters[0]?.containsNativeDecide).toBe(true);
  });

  it("rejects skeleton shards that repeat memberIds strings or leak heavy detail fields", () => {
    const badMembers = makeSkeleton() as unknown as Record<string, unknown>;
    const clusters = badMembers.clusters as Array<Record<string, unknown>>;
    clusters[0] = { ...clusters[0], memberIds: ["Demo.main"] };
    delete clusters[0].memberIndices;
    expect(parseSkeletonJson(JSON.stringify(badMembers)).ok).toBe(false);

    const heavy = makeSkeleton() as unknown as Record<string, unknown>;
    const nodes = heavy.nodes as Array<Record<string, unknown>>;
    nodes[0] = { ...nodes[0], statement: "full theorem text" };
    expect(parseSkeletonJson(JSON.stringify(heavy)).ok).toBe(false);

    const outOfRange = makeSkeleton();
    outOfRange.edges = [[0, 99, 1]];
    expect(() => decodeSkeletonToGraph(outOfRange)).toThrow(/out-of-range/);
  });

  it("lazily merges detail shards into skeleton nodes (idempotent, index-checked)", () => {
    const baseGraph = decodeSkeletonToGraph(makeSkeleton());
    expect(parseDetailShardJson(JSON.stringify(DETAIL)).ok).toBe(true);
    const merged = mergeDetailShard(baseGraph, DETAIL);
    expect(merged).not.toBe(baseGraph);
    expect(merged.nodes[0]?.statement).toBe("theorem Demo.main : True");
    expect(merged.nodes[0]?.sourceSnippet).toBe("theorem main : True := trivial");
    expect(merged.nodes[0]?.signatureParts).toEqual({
      binders: [],
      hypotheses: [],
      conclusion: "True",
    });
    expect(merged.nodes[2]?.statement).toBe("have h : True");
    expect(merged.nodes[2]?.stateDiff?.goalAfter).toBe("no goals");
    // Helper node without detail stays on its skeleton preview.
    expect(merged.nodes[1]?.statement).toBe("preview");
    // Re-merging is idempotent.
    expect(mergeDetailShard(merged, DETAIL).nodes).toEqual(merged.nodes);
    // Wrong format version errors clearly.
    expect(parseDetailShardJson('{"bundleFormatVersion":"9.0.0"}').ok).toBe(false);
  });

  it("loads manifest + skeleton first and fetches details only when requested", async () => {
    const manifest = makeManifest();
    const skeleton = makeSkeleton();
    const reader = textReader({
      "manifest.json": JSON.stringify(manifest),
      "skeleton.json.gz": JSON.stringify(skeleton),
      "details/Demo.json.gz": JSON.stringify(DETAIL),
    });
    const loaded = await loadBundleFromReader(reader);
    expect(loaded.manifest.target).toBe("Demo.main");
    expect(loaded.graph.nodes[0]?.statement).toBe("preview");
    const detail = await loadBundleDetailShard(reader, loaded.manifest, "Demo");
    const merged = mergeDetailShard(loaded.graph, detail);
    expect(merged.nodes[0]?.statement).toBe("theorem Demo.main : True");
    await expect(loadBundleDetailShard(reader, loaded.manifest, "Missing")).rejects.toThrow(
      /no detail shard/,
    );
    expect(await bundleReaderReadText(reader, "manifest.json")).toContain("Demo.main");
  });

  it("validates manifest shape and resolves remote shard URLs relative to manifest.json", async () => {
    const manifest = makeManifest();
    expect(parseBundleManifestJson(JSON.stringify(manifest)).ok).toBe(true);
    const bad = { ...manifest, bundleFormatVersion: "9.9.9" };
    expect(parseBundleManifestJson(JSON.stringify(bad)).ok).toBe(false);
    const badPath = {
      ...manifest,
      modules: [{ ...manifest.modules[0]!, file: "../escape.json.gz" }],
    };
    expect(parseBundleManifestJson(JSON.stringify(badPath)).ok).toBe(false);

    const requested: string[] = [];
    const reader = createRemoteBundleReader(
      "https://example.com/maps/run/manifest.json",
      (async (input: string | URL | Request) => {
        const url = String(input);
        requested.push(url);
        const body =
          url.endsWith("manifest.json")
            ? JSON.stringify(manifest)
            : url.endsWith("skeleton.json.gz")
              ? JSON.stringify(makeSkeleton())
              : JSON.stringify(DETAIL);
        return new Response(body, { status: 200 });
      }) as typeof fetch,
    );
    const loaded = await loadBundleFromReader(reader);
    expect(requested).toEqual([
      "https://example.com/maps/run/manifest.json",
      "https://example.com/maps/run/skeleton.json.gz",
    ]);
    const detail = await loadBundleDetailShard(reader, loaded.manifest, "Demo");
    expect(requested[2]).toBe("https://example.com/maps/run/details/Demo.json.gz");
    expect(detail.module).toBe("Demo");
  });

  it("normalizes local folder selections with stripped root folder prefixes", () => {
    const normalized = normalizeLocalBundlePaths([
      { name: "README.md", relativePath: "bundle/README.md" },
      { name: "manifest.json", relativePath: "bundle/manifest.json" },
      { name: "skeleton.json.gz", relativePath: "bundle/skeleton.json.gz" },
      { name: "Demo.json.gz", relativePath: "bundle/details/Demo.json.gz" },
    ]);
    expect([...normalized.keys()].sort()).toEqual([
      "details/Demo.json.gz",
      "manifest.json",
      "skeleton.json.gz",
    ]);
  });
});
