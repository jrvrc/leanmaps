import type {
  BoundaryCounts,
  Cluster,
  DeclarationKind,
  Graph,
  GraphEdge,
  GraphMeta,
  GraphNode,
  NodeRole,
  ProofState,
  ProofStateDiff,
  ProminenceBreakdown,
  SignatureParts,
  SourceSpan,
  StepKind,
} from "../types";
import { decodeGraphBytes } from "./remoteSource";

export const BUNDLE_FORMAT_VERSION = "1.0.0" as const;

export interface BundleStats {
  nodeCount: number;
  edgeCount: number;
  clusterCount: number;
  landmarkCount: number;
  plumbingCount: number;
  transitiveEdgeCount: number;
  declarationCount: number;
  stepCount: number;
  moduleCount: number;
}

export interface BundleTrustBoundary {
  hasSorry: boolean;
  containsNonStandardAxiom: boolean;
  usesNativeDecide: boolean;
  nonStandardAxiomCount: number;
  usesNativeDecideCount: number;
  compilerTrustAxioms: string[];
}

export interface BundleModuleEntry {
  module: string;
  file: string;
  bytes: number;
  nodeCount: number;
  isProjectModule: boolean;
}

export interface BundleManifest {
  bundleFormatVersion: "1.0.0";
  schemaVersion: string;
  generator: string;
  target: string;
  title: string;
  skeleton: { file: string; bytes: number };
  stats: BundleStats;
  trustBoundary: BundleTrustBoundary;
  modules: BundleModuleEntry[];
  l0: {
    target: string;
    landmarks: Array<{
      index: number;
      id: string;
      name: string;
      role: NodeRole;
      module: string;
      prominence: number;
      hasSorry: boolean;
      usesNativeDecide: boolean;
    }>;
  };
}

export interface SkeletonNode {
  index: number;
  id: string;
  name: string;
  role: NodeRole;
  declarationKind: DeclarationKind;
  module: string;
  isProjectLocal: boolean;
  source: SourceSpan | null;
  statementPreview: string;
  axioms: string[];
  nonStandardAxioms: string[];
  hasSorry: boolean;
  usesNativeDecide: boolean;
  isPlumbing: boolean;
  plumbingReason: string | null;
  prominence: number;
  prominenceBreakdown: ProminenceBreakdown;
  isLandmark: boolean;
  parentIndex?: number;
  stepKind?: StepKind;
  stepOrder?: number;
  label?: string;
  stepName?: string;
}

export interface SkeletonCluster {
  id: string;
  label: string;
  rootIndex: number;
  parentClusterIndex: number | null;
  depth: number;
  memberIndices: number[];
  childClusterIndices: number[];
  boundaryCounts: BoundaryCounts;
  containsSorry: boolean;
  containsNonStandardAxiom: boolean;
  containsNativeDecide: boolean;
}

export interface SkeletonShard {
  bundleFormatVersion: "1.0.0";
  schemaVersion: string;
  generator: string;
  target: string;
  nodes: SkeletonNode[];
  edges: Array<[number, number, number]>;
  landmarks: number[];
  clusters: SkeletonCluster[];
  meta: GraphMeta;
}

export interface DetailNode {
  index: number;
  id: string;
  statement: string;
  sourceSnippet?: string;
  signatureParts?: SignatureParts;
  stateBefore?: ProofState;
  stateAfter?: ProofState;
  stateDiff?: ProofStateDiff;
}

export interface DetailShard {
  bundleFormatVersion: "1.0.0";
  schemaVersion: string;
  module: string;
  slug: string;
  nodes: DetailNode[];
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pushError(errors: string[], path: string, message: string): void {
  if (errors.length < 40) errors.push(`${path}: ${message}`);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function checkKeys(
  value: JsonObject,
  required: readonly string[],
  allowed: readonly string[],
  path: string,
  errors: string[],
): boolean {
  let ok = true;
  for (const key of required) {
    if (!(key in value)) {
      pushError(errors, path, `missing required property "${key}"`);
      ok = false;
    }
  }
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      pushError(errors, path, `unexpected property "${key}"`);
      ok = false;
    }
  }
  return ok;
}

function validateManifestValue(input: unknown, errors: string[]): input is BundleManifest {
  if (!isObject(input)) {
    pushError(errors, "/", "manifest must be a JSON object");
    return false;
  }
  const ok = checkKeys(
    input,
    [
      "bundleFormatVersion",
      "schemaVersion",
      "generator",
      "target",
      "title",
      "skeleton",
      "stats",
      "trustBoundary",
      "modules",
      "l0",
    ],
    [
      "bundleFormatVersion",
      "schemaVersion",
      "generator",
      "target",
      "title",
      "skeleton",
      "stats",
      "trustBoundary",
      "modules",
      "l0",
    ],
    "/",
    errors,
  );
  if (input.bundleFormatVersion !== BUNDLE_FORMAT_VERSION) {
    pushError(
      errors,
      "/bundleFormatVersion",
      `must equal "${BUNDLE_FORMAT_VERSION}"`,
    );
  }
  if (typeof input.schemaVersion !== "string" || input.schemaVersion.length === 0) {
    pushError(errors, "/schemaVersion", "must be a non-empty string");
  }
  if (input.generator !== "leanmaps-extractor") {
    pushError(errors, "/generator", 'must equal "leanmaps-extractor"');
  }
  if (typeof input.target !== "string" || input.target.length === 0) {
    pushError(errors, "/target", "must be a non-empty string");
  }
  if (!isObject(input.skeleton) || typeof input.skeleton.file !== "string") {
    pushError(errors, "/skeleton", "must be an object with a file path");
  }
  if (!isObject(input.stats)) {
    pushError(errors, "/stats", "must be an object");
  }
  if (!isObject(input.trustBoundary)) {
    pushError(errors, "/trustBoundary", "must be an object");
  }
  if (!Array.isArray(input.modules)) {
    pushError(errors, "/modules", "must be an array");
  } else {
    input.modules.forEach((entry, index) => {
      const path = `/modules/${index}`;
      if (!isObject(entry)) {
        pushError(errors, path, "must be an object");
        return;
      }
      if (typeof entry.module !== "string") pushError(errors, `${path}/module`, "must be a string");
      if (typeof entry.file !== "string" || !entry.file.startsWith("details/")) {
        pushError(errors, `${path}/file`, 'must be a "details/..." path');
      }
      if (!Number.isInteger(entry.bytes) || (entry.bytes as number) < 0) {
        pushError(errors, `${path}/bytes`, "must be a non-negative integer");
      }
    });
  }
  if (!isObject(input.l0) || !Array.isArray(input.l0.landmarks)) {
    pushError(errors, "/l0", "must be an object with a landmarks array");
  }
  return ok && errors.length === 0;
}

export function parseBundleManifestJson(text: string): ParseResult<BundleManifest> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`invalid manifest JSON: ${detail}`] };
  }
  const errors: string[] = [];
  if (!validateManifestValue(parsed, errors)) return { ok: false, errors };
  return { ok: true, value: parsed };
}

function validateSkeletonValue(input: unknown, errors: string[]): input is SkeletonShard {
  if (!isObject(input)) {
    pushError(errors, "/", "skeleton must be a JSON object");
    return false;
  }
  if (input.bundleFormatVersion !== BUNDLE_FORMAT_VERSION) {
    pushError(errors, "/bundleFormatVersion", `must equal "${BUNDLE_FORMAT_VERSION}"`);
  }
  if (input.generator !== "leanmaps-extractor") {
    pushError(errors, "/generator", 'must equal "leanmaps-extractor"');
  }
  if (typeof input.target !== "string" || input.target.length === 0) {
    pushError(errors, "/target", "must be a non-empty string");
  }
  if (!Array.isArray(input.nodes)) {
    pushError(errors, "/nodes", "must be an array");
  } else {
    input.nodes.forEach((node, expectedIndex) => {
      const path = `/nodes/${expectedIndex}`;
      if (!isObject(node)) {
        pushError(errors, path, "must be an object");
        return;
      }
      if (node.index !== expectedIndex) {
        pushError(errors, `${path}/index`, `must equal array position ${expectedIndex}`);
      }
      for (const key of [
        "id",
        "name",
        "role",
        "declarationKind",
        "module",
        "statementPreview",
        "usesNativeDecide",
        "prominence",
        "prominenceBreakdown",
        "hasSorry",
        "isProjectLocal",
        "isPlumbing",
        "isLandmark",
      ] as const) {
        if (!(key in node)) pushError(errors, path, `missing required property "${key}"`);
      }
      if (!isStringArray(node.axioms)) pushError(errors, `${path}/axioms`, "must be string[]");
      if (!isStringArray(node.nonStandardAxioms)) {
        pushError(errors, `${path}/nonStandardAxioms`, "must be string[]");
      }
      if ("sourceSnippet" in node || "signatureParts" in node || "statement" in node) {
        pushError(
          errors,
          path,
          "skeleton nodes must omit heavy detail fields (sourceSnippet/statement/signatureParts)",
        );
      }
      if (
        "stateBefore" in node ||
        "stateAfter" in node ||
        "stateDiff" in node
      ) {
        pushError(errors, path, "skeleton nodes must omit InfoTree step bodies/diffs");
      }
    });
  }
  if (!Array.isArray(input.edges)) {
    pushError(errors, "/edges", "must be an array of [srcIdx, dstIdx, flags] integer tuples");
  } else {
    input.edges.forEach((edge, index) => {
      if (
        !Array.isArray(edge) ||
        edge.length !== 3 ||
        !edge.every((value) => Number.isInteger(value) && (value as number) >= 0)
      ) {
        pushError(errors, `/edges/${index}`, "must be a 3-integer tuple [srcIdx, dstIdx, flags]");
      } else if ((edge[2] as number) > 3) {
        pushError(errors, `/edges/${index}/2`, "flags must be in 0..3");
      }
    });
  }
  if (!Array.isArray(input.landmarks)) {
    pushError(errors, "/landmarks", "must be an array of integer node indices");
  }
  if (!Array.isArray(input.clusters)) {
    pushError(errors, "/clusters", "must be an array");
  } else {
    input.clusters.forEach((cluster, index) => {
      const path = `/clusters/${index}`;
      if (!isObject(cluster)) {
        pushError(errors, path, "must be an object");
        return;
      }
      if (!Array.isArray(cluster.memberIds) && !Array.isArray(cluster.memberIndices)) {
        pushError(errors, path, "must use integer memberIndices");
      }
      if (Array.isArray(cluster.memberIds)) {
        pushError(errors, `${path}/memberIds`, "skeleton clusters must not repeat node id strings");
      }
      if (typeof cluster.containsNativeDecide !== "boolean") {
        pushError(errors, `${path}/containsNativeDecide`, "must be a boolean");
      }
      if (!isObject(cluster.boundaryCounts)) {
        pushError(errors, `${path}/boundaryCounts`, "must be an object");
      }
    });
  }
  if (!isObject(input.meta)) pushError(errors, "/meta", "must be an object");
  return errors.length === 0;
}

export function parseSkeletonJson(text: string): ParseResult<SkeletonShard> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`invalid skeleton JSON: ${detail}`] };
  }
  const errors: string[] = [];
  if (!validateSkeletonValue(parsed, errors)) return { ok: false, errors };
  return { ok: true, value: parsed };
}

export function parseDetailShardJson(text: string): ParseResult<DetailShard> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`invalid detail shard JSON: ${detail}`] };
  }
  const errors: string[] = [];
  if (!isObject(parsed)) {
    return { ok: false, errors: ["/: detail shard must be a JSON object"] };
  }
  if (parsed.bundleFormatVersion !== BUNDLE_FORMAT_VERSION) {
    pushError(errors, "/bundleFormatVersion", `must equal "${BUNDLE_FORMAT_VERSION}"`);
  }
  if (typeof parsed.module !== "string") pushError(errors, "/module", "must be a string");
  if (typeof parsed.slug !== "string" || parsed.slug.length === 0) {
    pushError(errors, "/slug", "must be a non-empty string");
  }
  if (!Array.isArray(parsed.nodes)) {
    pushError(errors, "/nodes", "must be an array");
  } else {
    parsed.nodes.forEach((node, i) => {
      const path = `/nodes/${i}`;
      if (!isObject(node)) {
        pushError(errors, path, "must be an object");
        return;
      }
      if (!Number.isInteger(node.index) || (node.index as number) < 0) {
        pushError(errors, `${path}/index`, "must be a non-negative integer");
      }
      if (typeof node.id !== "string" || node.id.length === 0) {
        pushError(errors, `${path}/id`, "must be a non-empty string");
      }
      if (typeof node.statement !== "string") {
        pushError(errors, `${path}/statement`, "must be a string");
      }
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: parsed as unknown as DetailShard };
}

/**
 * Decode the integer-indexed skeleton into a viewer Graph. Heavy fields stay
 * empty until a detail shard is lazily merged for the node's module.
 */
export function decodeSkeletonToGraph(skeleton: SkeletonShard): Graph {
  if (skeleton.nodes.length !== skeleton.meta.nodeCount) {
    throw new Error(
      `skeleton node count mismatch: ${skeleton.nodes.length} nodes vs meta.nodeCount ${skeleton.meta.nodeCount}`,
    );
  }
  const byIndex = [...skeleton.nodes].sort((a, b) => a.index - b.index);
  const nodeIds = byIndex.map((node) => node.id);
  const edgeTuples = skeleton.edges.map(([fromIdx, toIdx, flags], index) => {
    const from = nodeIds[fromIdx];
    const to = nodeIds[toIdx];
    if (from === undefined || to === undefined) {
      throw new Error(`skeleton edge ${index} references out-of-range node index`);
    }
    const kind: GraphEdge["kind"] = (flags & 1) === 1 ? "proof" : "type";
    const isTransitive = (flags & 2) === 2;
    return {
      id: `${from}:${kind}:${to}`,
      from,
      to,
      kind,
      isTransitive,
    } satisfies GraphEdge;
  });

  const nodes: GraphNode[] = byIndex.map((node) => {
    const parentDecl =
      node.parentIndex !== undefined ? nodeIds[node.parentIndex] : undefined;
    const graphNode: GraphNode = {
      id: node.id,
      name: node.name,
      role: node.role,
      declarationKind: node.declarationKind,
      module: node.module,
      isProjectLocal: node.isProjectLocal,
      source: node.source,
      statement: node.statementPreview ?? "",
      axioms: [...node.axioms].sort(),
      nonStandardAxioms: [...node.nonStandardAxioms].sort(),
      hasSorry: node.hasSorry,
      usesNativeDecide: node.usesNativeDecide,
      isPlumbing: node.isPlumbing,
      plumbingReason: node.plumbingReason,
      prominence: node.prominence,
      prominenceBreakdown: node.prominenceBreakdown,
      isLandmark: node.isLandmark,
    };
    if (parentDecl !== undefined) graphNode.parentDecl = parentDecl;
    if (node.stepKind !== undefined) graphNode.stepKind = node.stepKind;
    if (node.stepOrder !== undefined) graphNode.stepOrder = node.stepOrder;
    if (node.label !== undefined) graphNode.label = node.label;
    if (node.stepName !== undefined) graphNode.stepName = node.stepName;
    return graphNode;
  });

  const clusters: Cluster[] = skeleton.clusters.map((cluster, clusterIndex) => {
    const rootId = nodeIds[cluster.rootIndex];
    if (rootId === undefined) {
      throw new Error(`skeleton cluster ${cluster.id} references invalid rootIndex`);
    }
    const parentClusterId =
      cluster.parentClusterIndex === null
        ? null
        : skeleton.clusters[cluster.parentClusterIndex]?.id ?? null;
    if (cluster.parentClusterIndex !== null && parentClusterId === null) {
      throw new Error(
        `skeleton cluster ${clusterIndex} references invalid parentClusterIndex`,
      );
    }
    const memberIds = cluster.memberIndices.map((idx) => {
      const id = nodeIds[idx];
      if (id === undefined) {
        throw new Error(`skeleton cluster ${cluster.id} references invalid member index ${idx}`);
      }
      return id;
    });
    const childClusterIds = cluster.childClusterIndices.map((idx) => {
      const child = skeleton.clusters[idx];
      if (!child) {
        throw new Error(`skeleton cluster ${cluster.id} references invalid child cluster index ${idx}`);
      }
      return child.id;
    });
    return {
      id: cluster.id,
      label: cluster.label,
      rootId,
      parentClusterId,
      depth: cluster.depth,
      memberIds,
      childClusterIds,
      boundaryCounts: cluster.boundaryCounts,
      containsSorry: cluster.containsSorry,
      containsNonStandardAxiom: cluster.containsNonStandardAxiom,
      containsNativeDecide: cluster.containsNativeDecide,
    };
  });

  return {
    schemaVersion: "3.0.0",
    generator: "leanmaps-extractor",
    target: skeleton.target,
    nodes,
    edges: edgeTuples,
    landmarks: skeleton.landmarks.map((idx) => {
      const id = nodeIds[idx];
      if (id === undefined) {
        throw new Error(`skeleton landmark references invalid node index ${idx}`);
      }
      return id;
    }),
    clusters,
    meta: skeleton.meta,
  };
}

/** Lazily merge one detail shard into the skeleton-decoded graph. Pure + idempotent. */
export function mergeDetailShard(graph: Graph, shard: DetailShard): Graph {
  const detailsByIndex = new Map<number, DetailNode>();
  for (const detail of shard.nodes) {
    detailsByIndex.set(detail.index, detail);
  }
  let changed = false;
  const nodes = graph.nodes.map((node, index) => {
    const detail = detailsByIndex.get(index);
    if (!detail || detail.id !== node.id) return node;
    changed = true;
    return {
      ...node,
      statement: detail.statement,
      ...(detail.sourceSnippet !== undefined ? { sourceSnippet: detail.sourceSnippet } : {}),
      ...(detail.signatureParts !== undefined ? { signatureParts: detail.signatureParts } : {}),
      ...(detail.stateBefore !== undefined ? { stateBefore: detail.stateBefore } : {}),
      ...(detail.stateAfter !== undefined ? { stateAfter: detail.stateAfter } : {}),
      ...(detail.stateDiff !== undefined ? { stateDiff: detail.stateDiff } : {}),
    };
  });
  if (!changed) return graph;
  return { ...graph, nodes };
}

export function formatBundleErrors(errors: string[]): string {
  const shown = errors.slice(0, 4).join(" · ");
  return errors.length > 4 ? `${shown} · +${errors.length - 4} more` : shown;
}

/** A minimal file reader abstraction shared by remote ?bundle= and local folder bundles. */
export interface BundleReader {
  readBytes(relativePath: string): Promise<Uint8Array>;
  describePath(relativePath: string): string;
}

export async function bundleReaderReadText(
  reader: BundleReader,
  relativePath: string,
): Promise<string> {
  const bytes = await reader.readBytes(relativePath);
  return decodeGraphBytes(bytes, relativePath);
}

export interface BundleLoadResult {
  manifest: BundleManifest;
  skeleton: SkeletonShard;
  graph: Graph;
}

export async function loadBundleFromReader(reader: BundleReader): Promise<BundleLoadResult> {
  let manifestText: string;
  try {
    manifestText = await bundleReaderReadText(reader, "manifest.json");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not read manifest.json from ${reader.describePath("manifest.json")}: ${detail}`);
  }
  const manifestResult = parseBundleManifestJson(manifestText);
  if (!manifestResult.ok) {
    throw new Error(`invalid bundle manifest: ${formatBundleErrors(manifestResult.errors)}`);
  }
  const manifest = manifestResult.value;
  let skeletonText: string;
  try {
    skeletonText = await bundleReaderReadText(reader, manifest.skeleton.file);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `could not read skeleton shard ${manifest.skeleton.file}: ${detail}`,
    );
  }
  const skeletonResult = parseSkeletonJson(skeletonText);
  if (!skeletonResult.ok) {
    throw new Error(
      `invalid skeleton shard ${manifest.skeleton.file}: ${formatBundleErrors(skeletonResult.errors)}`,
    );
  }
  let graph: Graph;
  try {
    graph = decodeSkeletonToGraph(skeletonResult.value);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not decode skeleton shard: ${detail}`);
  }
  return { manifest, skeleton: skeletonResult.value, graph };
}

export function moduleEntryForNode(
  manifest: BundleManifest,
  moduleName: string,
): BundleModuleEntry | null {
  return manifest.modules.find((entry) => entry.module === moduleName) ?? null;
}

export async function loadBundleDetailShard(
  reader: BundleReader,
  manifest: BundleManifest,
  moduleName: string,
): Promise<DetailShard> {
  const entry = moduleEntryForNode(manifest, moduleName);
  if (!entry) {
    throw new Error(`bundle manifest has no detail shard for module "${moduleName}"`);
  }
  let text: string;
  try {
    text = await bundleReaderReadText(reader, entry.file);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not read detail shard ${entry.file}: ${detail}`);
  }
  const result = parseDetailShardJson(text);
  if (!result.ok) {
    throw new Error(`invalid detail shard ${entry.file}: ${formatBundleErrors(result.errors)}`);
  }
  if (result.value.module !== moduleName) {
    throw new Error(
      `detail shard ${entry.file} is for module "${result.value.module}", expected "${moduleName}"`,
    );
  }
  return result.value;
}

/** Normalize a local folder/file selection into manifest-relative paths. */
export function normalizeLocalBundlePaths(
  files: Array<{ name: string; relativePath?: string }>,
): Map<string, number> {
  const entries = files.map((file, index) => ({
    index,
    path: (file.relativePath || file.name).replace(/\\/g, "/").replace(/^\.?\//, ""),
  }));
  const manifest = entries.find((entry) => entry.path === "manifest.json" || entry.path.endsWith("/manifest.json"));
  if (manifest) {
    const prefix = manifest.path.slice(0, manifest.path.length - "manifest.json".length);
    const result = new Map<string, number>();
    for (const entry of entries) {
      const relative = prefix && entry.path.startsWith(prefix)
        ? entry.path.slice(prefix.length)
        : entry.path;
      if (relative === "manifest.json" || relative.startsWith("details/") || relative === "skeleton.json.gz") {
        result.set(relative, entry.index);
      }
    }
    return result;
  }
  const result = new Map<string, number>();
  for (const entry of entries) {
    const relative = entry.path.replace(/^[^/]+\/(?=manifest\.json$|details\/|skeleton\.json\.gz$)/, "");
    if (relative === "manifest.json" || relative.startsWith("details/") || relative === "skeleton.json.gz") {
      result.set(relative, entry.index);
    }
  }
  return result;
}

/** Remote bundle reader: resolves shard paths relative to the manifest URL. */
export function createRemoteBundleReader(
  manifestUrl: string,
  fetchImpl: typeof fetch | undefined = typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
): BundleReader {
  return {
    describePath: (relativePath) => new URL(relativePath, manifestUrl).href,
    readBytes: async (relativePath) => {
      const url = new URL(relativePath, manifestUrl).href;
      if (!fetchImpl) throw new Error("fetch is not available in this browser");
      let response: Response;
      try {
        response = await fetchImpl(url, {
          redirect: "follow",
          headers: { Accept: "application/json, application/gzip, application/octet-stream, */*" },
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `could not fetch ${url}: ${detail}. Check the URL, network access, and whether the host allows cross-origin (CORS) requests.`,
        );
      }
      if (!response.ok) {
        const statusText = response.statusText ? ` ${response.statusText}` : "";
        throw new Error(`could not fetch ${url}: HTTP ${response.status}${statusText}`);
      }
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`could not read response body from ${url}: ${detail}`);
      }
    },
  };
}

/** Local bundle reader backed by a map of relative path -> File. */
export function createLocalBundleReader(files: Map<string, File>): BundleReader {
  return {
    describePath: (relativePath) => `local bundle file ${relativePath}`,
    readBytes: async (relativePath) => {
      const file = files.get(relativePath);
      if (!file) throw new Error(`selected folder does not contain ${relativePath}`);
      return new Uint8Array(await file.arrayBuffer());
    },
  };
}
