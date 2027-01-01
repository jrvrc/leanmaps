import type { Cluster, GraphNode } from "../types";
import { statementPreview } from "./semanticZoom";

const RAW_INDEX_RE = /\s*\[[^\]]*\d+\s*\/\s*\d+[^\]]*\]/g;
const GROUPED_SUFFIX_RE = /\s*\[\s*grouped\s*\]/gi;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Strip a redundant leading module qualifier (for example `Sqrt2.`) from a
 * declaration's bold display title. External declarations whose names do not
 * start with their defining module keep their natural short namespace.
 */
export function shortDisplayName(name: string, module?: string): string {
  if (module && module.length > 0 && name.startsWith(`${module}.`)) {
    return name.slice(module.length + 1);
  }
  return name;
}

export function topMemberShortNames(
  cluster: Cluster,
  nodeMap: ReadonlyMap<string, GraphNode>,
  limit: number,
  options: { excludeRoot?: boolean; preferLocal?: boolean } = {},
): string[] {
  const excludeRoot = options.excludeRoot !== false;
  const preferLocal = options.preferLocal !== false;
  const members = cluster.memberIds
    .filter((id) => !excludeRoot || id !== cluster.rootId)
    .map((id) => nodeMap.get(id))
    .filter((node): node is GraphNode => Boolean(node))
    .filter(
      (node) => node.role !== "step" && !node.isPlumbing && node.role !== "plumbing",
    );
  const localLemmas = members.filter(
    (node) => node.isProjectLocal && (node.role === "theorem" || node.role === "lemma"),
  );
  const anyLemmas = members.filter(
    (node) => node.role === "theorem" || node.role === "lemma",
  );
  const pool = preferLocal
    ? localLemmas.length > 0
      ? localLemmas
      : anyLemmas.length > 0
        ? anyLemmas
        : members
    : members;
  const sorted = [...pool].sort((a, b) => {
    if (a.prominence !== b.prominence) return b.prominence - a.prominence;
    return compareStrings(a.id, b.id);
  });
  const names: string[] = [];
  for (const node of sorted) {
    const name = shortDisplayName(node.name, node.module);
    if (!name || names.includes(name)) continue;
    names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

/**
 * Deterministic display label for a chapter cluster. Legacy `[2/2.6/7]`
 * synthetic chunk labels are never shown as the primary title: they are
 * replaced with the top non-plumbing member short names. Base declaration
 * chapters display their short declaration name.
 */
export function displayClusterLabel(
  cluster: Cluster,
  nodeMap?: ReadonlyMap<string, GraphNode>,
): string {
  const raw = cluster.label.trim();
  const hadRawIndex = /\[\s*\d+(?:[./]\d+)*\s*\]/.test(raw);
  if (hadRawIndex && nodeMap) {
    const names = topMemberShortNames(cluster, nodeMap, 2);
    if (names.length >= 2) return `${names[0]} & ${names[1]}`;
    if (names.length === 1) {
      return cluster.memberIds.length > 1 ? `${names[0]} & helpers` : names[0];
    }
  }
  const cleaned = raw
    .replace(RAW_INDEX_RE, "")
    .replace(GROUPED_SUFFIX_RE, "")
    .trim();
  const rootNode = nodeMap?.get(cluster.rootId);
  if (rootNode && raw === rootNode.name) {
    return shortDisplayName(rootNode.name, rootNode.module);
  }
  if (cleaned.length > 0 && cleaned === cluster.rootId) {
    return cleaned.split(".").pop() ?? cleaned;
  }
  if (cleaned.length > 0) return cleaned;
  if (rootNode) return shortDisplayName(rootNode.name, rootNode.module);
  const parts = cluster.rootId.split(".");
  return parts[parts.length - 1] || "Chapter";
}

/** Parse the subtle `Part 6/7` badge from a synthetic group cluster id. */
export function partLabelFromClusterId(clusterId: string): string | null {
  const marker = "#group:";
  const index = clusterId.indexOf(marker);
  if (index < 0) return null;
  const chain = clusterId.slice(index + marker.length);
  const part = chain.split(".").pop() ?? chain;
  const match = /^(\d+)\/(\d+)$/.exec(part);
  if (!match) return null;
  const total = Number(match[2]);
  if (!Number.isFinite(total) || total <= 1) return null;
  return `Part ${match[1]}/${match[2]}`;
}

/** Concise deterministic subtitle for a collapsed chapter card. */
export function chapterSubtitle(
  cluster: Cluster,
  nodeMap: ReadonlyMap<string, GraphNode>,
): string {
  const localMembers = cluster.memberIds
    .filter((id) => id !== cluster.rootId)
    .map((id) => nodeMap.get(id))
    .filter((node): node is GraphNode => Boolean(node))
    .filter(
      (node) =>
        node.isProjectLocal &&
        node.role !== "step" &&
        !node.isPlumbing &&
        node.role !== "plumbing",
    )
    .sort((a, b) => {
      if (a.prominence !== b.prominence) return b.prominence - a.prominence;
      return compareStrings(a.id, b.id);
    });
  const localNames: string[] = [];
  for (const node of localMembers) {
    const name = shortDisplayName(node.name, node.module);
    if (!name || localNames.includes(name)) continue;
    localNames.push(name);
    if (localNames.length >= 3) break;
  }
  if (localNames.length > 0) return `Includes: ${localNames.join(", ")}`;
  const rootNode = nodeMap.get(cluster.rootId);
  if (rootNode?.statement) {
    const preview = statementPreview(rootNode.statement, 72);
    if (preview.length > 0) return preview;
  }
  const names = topMemberShortNames(cluster, nodeMap, 3);
  if (names.length > 0) return `Includes: ${names.join(", ")}`;
  return "Expand to inspect";
}
