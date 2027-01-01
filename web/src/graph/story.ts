import type { Cluster, Graph, GraphNode } from "../types";
import { displayClusterLabel, shortDisplayName } from "./display";
import {
  PLAIN_TRUST_MESSAGES,
  findGlossaryTerms,
  plainStatementForNode,
  plainTrustStatus,
  type PlainTrustItem,
  type PlainTrustStatus,
} from "./plain";
import {
  proofShapeForNode,
  type ProofShapeInfo,
} from "./proofShape";

export type StoryStopKind = "question" | "cast" | "beat" | "turning-point" | "audit";

export interface StoryStop {
  id: string;
  kind: StoryStopKind;
  title: string;
  subtitle: string;
  /** Plain-English narrative for this stop. */
  body: string;
  /** Optional short plain-language lines (cast entries / audit findings). */
  bulletPoints: string[];
  /** Graph node ids relevant to this stop, sorted deterministically. */
  nodeIds: string[];
  trust: PlainTrustStatus;
  shape: ProofShapeInfo | null;
  glossary: string[];
  condensedNote: string | null;
}

export interface StoryWalkthrough {
  target: string;
  stops: StoryStop[];
  beatsTotal: number;
  beatsShown: number;
  omittedBeats: number;
  condensed: boolean;
  note: string | null;
}

/** Keep big proofs readable by capping the supporting plot beats. */
export const STORY_MAX_BEATS = 8;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedUnique(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareStrings);
}

function isPlumbingNode(node: GraphNode): boolean {
  return node.isPlumbing || node.role === "plumbing";
}

function isSupportingLemma(node: GraphNode): boolean {
  return node.role === "theorem" || node.role === "lemma";
}

function isDefinitionNode(node: GraphNode): boolean {
  return (
    node.role === "def" ||
    node.role === "inductive" ||
    node.role === "instance" ||
    ["definition", "inductive", "constructor"].includes(node.declarationKind)
  );
}

function computeReachableFromTarget(graph: Graph): Set<string> {
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const start = nodeIds.has(graph.target) ? graph.target : graph.nodes[0]?.id;
  if (!start) return new Set();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge.to);
    outgoing.set(edge.from, list);
  }
  for (const list of outgoing.values()) list.sort(compareStrings);
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const next of outgoing.get(current) ?? []) {
      if (!seen.has(next) && nodeIds.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

function verifiedTrust(): PlainTrustStatus {
  return {
    verified: true,
    tone: "verified",
    headline: PLAIN_TRUST_MESSAGES.verified,
    items: [],
    text: `${PLAIN_TRUST_MESSAGES.verified}.`,
  };
}

function combineTrustStatuses(statuses: readonly PlainTrustStatus[]): PlainTrustStatus {
  const items: PlainTrustItem[] = [];
  const seenKinds = new Set<string>();
  for (const status of statuses) {
    for (const item of status.items) {
      const key = `${item.kind}:${item.message}:${item.detail ?? ""}`;
      if (seenKinds.has(key)) continue;
      seenKinds.add(key);
      items.push(item);
    }
  }
  if (items.length === 0) return verifiedTrust();
  const tone: PlainTrustStatus["tone"] = items.some((item) => item.kind === "sorry")
    ? "danger"
    : items.some((item) => item.kind === "axiom")
      ? "warning"
      : "trust";
  const messages = [...new Set(items.map((item) => item.message))];
  return {
    verified: false,
    tone,
    headline: messages[0]!,
    items,
    text: `${messages.join(". ")}.`,
  };
}

function glossaryFor(nodes: readonly GraphNode[]): string[] {
  return findGlossaryTerms(
    nodes
      .map((node) => [node.statement, node.sourceSnippet, node.label].filter(Boolean).join(" "))
      .join(" "),
  );
}

function clusterRootMap(graph: Graph): Map<string, Cluster> {
  const clusters = [...graph.clusters].sort((a, b) => compareStrings(a.id, b.id));
  const byRoot = new Map<string, Cluster>();
  for (const cluster of clusters) {
    if (!byRoot.has(cluster.rootId)) byRoot.set(cluster.rootId, cluster);
  }
  return byRoot;
}

/**
 * Deterministic topological order (dependencies first, then dependents) over
 * the selected supporting beats. Edges point `from (uses) -> to (used)`, so
 * `to` must appear before `from`.
 */
function orderBeatsForward(
  beats: readonly GraphNode[],
  graph: Graph,
): GraphNode[] {
  const byId = new Map(beats.map((node) => [node.id, node]));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const node of beats) {
    indegree.set(node.id, 0);
    dependents.set(node.id, []);
  }
  const pairs = new Set<string>();
  for (const edge of graph.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to) continue;
    const pair = `${edge.to}\u0000${edge.from}`;
    if (pairs.has(pair)) continue;
    pairs.add(pair);
    indegree.set(edge.from, (indegree.get(edge.from) ?? 0) + 1);
    dependents.get(edge.to)!.push(edge.from);
  }
  for (const list of dependents.values()) list.sort(compareStrings);
  const comparator = (a: GraphNode, b: GraphNode): number => {
    if (a.prominence !== b.prominence) return a.prominence - b.prominence;
    return compareStrings(a.id, b.id);
  };
  const ready = beats.filter((node) => (indegree.get(node.id) ?? 0) === 0).sort(comparator);
  const ordered: GraphNode[] = [];
  while (ready.length > 0) {
    const next = ready.shift()!;
    ordered.push(next);
    for (const dependentId of dependents.get(next.id) ?? []) {
      const remaining = (indegree.get(dependentId) ?? 0) - 1;
      indegree.set(dependentId, remaining);
      if (remaining === 0) {
        const dep = byId.get(dependentId);
        if (dep) {
          ready.push(dep);
          ready.sort(comparator);
        }
      }
    }
  }
  if (ordered.length < beats.length) {
    // Defensive fallback for malformed cyclic input: append deterministically.
    const seen = new Set(ordered.map((node) => node.id));
    for (const node of [...beats].sort(comparator)) {
      if (!seen.has(node.id)) ordered.push(node);
    }
  }
  return ordered;
}

function selectBeatCandidates(
  graph: Graph,
  reachable: ReadonlySet<string>,
): { all: GraphNode[]; selected: GraphNode[]; omitted: number } {
  const all = graph.nodes
    .filter(
      (node) =>
        reachable.has(node.id) &&
        node.isProjectLocal &&
        !isPlumbingNode(node) &&
        node.role !== "step" &&
        isSupportingLemma(node) &&
        node.id !== graph.target &&
        node.name !== graph.target,
    )
    .sort((a, b) => {
      if (a.prominence !== b.prominence) return b.prominence - a.prominence;
      return compareStrings(a.id, b.id);
    });
  const selected =
    all.length > STORY_MAX_BEATS ? all.slice(0, STORY_MAX_BEATS) : [...all];
  return { all, selected, omitted: all.length - selected.length };
}

function trustAuditStop(
  graph: Graph,
  reachable: readonly GraphNode[],
): StoryStop {
  const trustNodes = reachable.filter((node) => !plainTrustStatus(node).verified);
  const statuses = trustNodes.map((node) => plainTrustStatus(node));
  const trust = combineTrustStatuses(statuses);
  const sorryIds = sortedUnique(
    trustNodes
      .filter((node) => plainTrustStatus(node).items.some((item) => item.kind === "sorry"))
      .map((node) => node.id),
  );
  const nativeIds = sortedUnique(
    trustNodes
      .filter((node) =>
        plainTrustStatus(node).items.some((item) => item.kind === "native_decide"),
      )
      .map((node) => node.id),
  );
  const customAxioms = sortedUnique(
    trustNodes.flatMap((node) => node.nonStandardAxioms ?? []),
  );
  const customAxiomNodes = sortedUnique(
    trustNodes
      .filter((node) =>
        plainTrustStatus(node).items.some((item) => item.kind === "axiom"),
      )
      .map((node) => node.id),
  );

  const bulletPoints: string[] = [];
  if (sorryIds.length > 0) {
    bulletPoints.push(
      `Unfinished proof gap (\`sorry\`): ${sorryIds.map((id) => `\`${id}\``).join(", ")}.`,
    );
  }
  if (nativeIds.length > 0) {
    bulletPoints.push(
      `Trusts the compiler instead of a step-by-step proof (\`native_decide\`): ${nativeIds
        .map((id) => `\`${id}\``)
        .join(", ")}.`,
    );
  }
  if (customAxiomNodes.length > 0 || customAxioms.length > 0) {
    const assumptions =
      customAxioms.length > 0
        ? customAxioms.map((name) => `\`${name}\``).join(", ")
        : "a non-standard axiom";
    const where =
      customAxiomNodes.length > 0
        ? ` (used at ${customAxiomNodes.map((id) => `\`${id}\``).join(", ")})`
        : "";
    bulletPoints.push(
      `Relies on an unproven assumption (\`axiom\`): ${assumptions}${where}.`,
    );
  }
  const clean = trustNodes.length === 0;
  const glossary = clean
    ? []
    : findGlossaryTerms(
        `${clean ? "" : "sorry axiom native_decide"} ${customAxioms.join(" ")}`,
      );
  return {
    id: "story:audit",
    kind: "audit",
    title: "The Audit Check",
    subtitle: clean ? "Trust boundary: clean" : "Trust boundary: needs attention",
    body: clean
      ? "Zero unproven gaps — every step is fully checked by Lean."
      : "This proof is not fully checked yet. The trust boundary items below are part of the argument, not hidden plumbing.",
    bulletPoints,
    nodeIds: trustNodes.length > 0 ? sortedUnique(trustNodes.map((node) => node.id)) : [graph.target],
    trust,
    shape: null,
    glossary,
    condensedNote: null,
  };
}

/**
 * Build a deterministic, linear “museum audio guide” walkthrough of a proof:
 * question -> cast -> supporting beats in dependency order -> turning point ->
 * trust audit. Purely derived from the loaded graph JSON; no LLM calls.
 */
export function buildStoryWalkthrough(graph: Graph): StoryWalkthrough {
  const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
  const reachable = computeReachableFromTarget(graph);
  const reachableNodes = graph.nodes.filter((node) => reachable.has(node.id));
  const targetNode = nodeMap.get(graph.target) ?? null;
  const targetLabel = targetNode
    ? shortDisplayName(targetNode.name, targetNode.module)
    : graph.target;

  const stops: StoryStop[] = [];

  // 1. The Question.
  if (targetNode) {
    stops.push({
      id: "story:question",
      kind: "question",
      title: "The Question",
      subtitle: targetLabel,
      body: plainStatementForNode(targetNode),
      bulletPoints: [],
      nodeIds: [targetNode.id],
      trust: plainTrustStatus(targetNode),
      shape: proofShapeForNode(targetNode, graph),
      glossary: glossaryFor([targetNode]),
      condensedNote: null,
    });
  } else {
    const trust = verifiedTrust();
    stops.push({
      id: "story:question",
      kind: "question",
      title: "The Question",
      subtitle: graph.target,
      body: `The graph does not include the target declaration ${graph.target}.`,
      bulletPoints: [],
      nodeIds: [],
      trust,
      shape: null,
      glossary: [],
      condensedNote: null,
    });
  }

  // 2. The Cast of Characters (local definitions only; no plumbing/externals).
  const castNodes = graph.nodes
    .filter(
      (node) =>
        reachable.has(node.id) &&
        node.isProjectLocal &&
        !isPlumbingNode(node) &&
        node.role !== "step" &&
        node.id !== graph.target &&
        node.name !== graph.target &&
        isDefinitionNode(node),
    )
    .sort((a, b) => {
      if (a.prominence !== b.prominence) return b.prominence - a.prominence;
      return compareStrings(a.id, b.id);
    });
  const castTrust = combineTrustStatuses(castNodes.map((node) => plainTrustStatus(node)));
  stops.push({
    id: "story:cast",
    kind: "cast",
    title: "The Cast of Characters",
    subtitle:
      castNodes.length === 0
        ? "No extra local definitions"
        : `${castNodes.length} local definition${castNodes.length === 1 ? "" : "s"}`,
    body:
      castNodes.length === 0
        ? "No extra local definitions are needed to read this question."
        : "These local definitions are the vocabulary used by the proof:",
    bulletPoints: castNodes.map(
      (node) =>
        `\`${shortDisplayName(node.name, node.module)}\` — ${plainStatementForNode(node)}`,
    ),
    nodeIds: castNodes.map((node) => node.id),
    trust: castTrust,
    shape: null,
    glossary: glossaryFor(castNodes),
    condensedNote: null,
  });

  // 3. The Plot Beats (forward dependency order, capped).
  const beatSelection = selectBeatCandidates(graph, reachable);
  const orderedBeats = orderBeatsForward(beatSelection.selected, graph);
  const clusterByRoot = clusterRootMap(graph);
  const omittedBeats = beatSelection.omitted;
  const condensedNote =
    omittedBeats > 0
      ? `Condensed: showing the top ${orderedBeats.length} of ${beatSelection.all.length} supporting lemmas.`
      : null;
  orderedBeats.forEach((node, index) => {
    const cluster = clusterByRoot.get(node.id);
    const clusterLabel = cluster ? displayClusterLabel(cluster, nodeMap) : null;
    const title = `Beat ${index + 1}: ${shortDisplayName(node.name, node.module)}`;
    const subtitle =
      clusterLabel && clusterLabel !== shortDisplayName(node.name, node.module)
        ? `${node.role} · chapter: ${clusterLabel}`
        : node.role;
    stops.push({
      id: `story:beat:${node.id}`,
      kind: "beat",
      title,
      subtitle,
      body: plainStatementForNode(node),
      bulletPoints: [],
      nodeIds: [node.id],
      trust: plainTrustStatus(node),
      shape: proofShapeForNode(node, graph),
      glossary: glossaryFor([node]),
      condensedNote: index === orderedBeats.length - 1 ? condensedNote : null,
    });
  });

  // 4. The Turning Point (highest-prominence non-target supporting lemma).
  const turningCandidates = beatSelection.all;
  const turningNode =
    turningCandidates.length > 0
      ? [...turningCandidates].sort((a, b) => {
          if (a.prominence !== b.prominence) return b.prominence - a.prominence;
          return compareStrings(a.id, b.id);
        })[0]!
      : null;
  if (turningNode) {
    stops.push({
      id: "story:turning-point",
      kind: "turning-point",
      title: "The Turning Point",
      subtitle: `${shortDisplayName(turningNode.name, turningNode.module)} · prominence ${turningNode.prominence}`,
      body: `The highest-prominence supporting lemma is \`${shortDisplayName(
        turningNode.name,
        turningNode.module,
      )}\` (prominence ${turningNode.prominence}). ${plainStatementForNode(turningNode)}`,
      bulletPoints: [],
      nodeIds: [turningNode.id],
      trust: plainTrustStatus(turningNode),
      shape: proofShapeForNode(turningNode, graph),
      glossary: glossaryFor([turningNode]),
      condensedNote: null,
    });
  } else {
    const trust = targetNode ? plainTrustStatus(targetNode) : verifiedTrust();
    stops.push({
      id: "story:turning-point",
      kind: "turning-point",
      title: "The Turning Point",
      subtitle: "No separate supporting lemma",
      body: "There is no separate supporting lemma in this proof; the target carries the argument on its own.",
      bulletPoints: [],
      nodeIds: targetNode ? [targetNode.id] : [],
      trust,
      shape: targetNode ? proofShapeForNode(targetNode, graph) : null,
      glossary: [],
      condensedNote: null,
    });
  }

  // 5. The Audit Check.
  stops.push(trustAuditStop(graph, reachableNodes));

  return {
    target: graph.target,
    stops,
    beatsTotal: beatSelection.all.length,
    beatsShown: orderedBeats.length,
    omittedBeats,
    condensed: omittedBeats > 0,
    note: condensedNote,
  };
}
