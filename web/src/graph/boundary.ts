import type { BoundaryCounts, BoundaryEdge, GraphEdge } from "../types";

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function emptyBoundaryCounts(): BoundaryCounts {
  return {
    incoming: 0,
    outgoing: 0,
    incomingProof: 0,
    outgoingProof: 0,
    incomingType: 0,
    outgoingType: 0,
  };
}

/**
 * Exact sorted crossing-edge union for a cluster member set, computed on
 * demand from the top-level edge list (never duplicated in cluster JSON).
 */
export function computeBoundaryEdges(
  edges: readonly GraphEdge[],
  memberIds: Iterable<string>,
): BoundaryEdge[] {
  const memberSet = memberIds instanceof Set ? (memberIds as Set<string>) : new Set(memberIds);
  const boundary: BoundaryEdge[] = [];
  for (const edge of edges) {
    const fromInside = memberSet.has(edge.from);
    const toInside = memberSet.has(edge.to);
    if (fromInside === toInside) continue;
    boundary.push({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      direction: fromInside ? "outgoing" : "incoming",
    });
  }
  boundary.sort((a, b) => {
    const byFrom = compareStrings(a.from, b.from);
    if (byFrom !== 0) return byFrom;
    const byTo = compareStrings(a.to, b.to);
    if (byTo !== 0) return byTo;
    const byKind = compareStrings(a.kind, b.kind);
    if (byKind !== 0) return byKind;
    return compareStrings(a.id, b.id);
  });
  return boundary;
}

export function countsFromBoundaryEdges(edges: readonly BoundaryEdge[]): BoundaryCounts {
  const counts = emptyBoundaryCounts();
  for (const edge of edges) {
    if (edge.direction === "outgoing") {
      counts.outgoing += 1;
      if (edge.kind === "proof") counts.outgoingProof += 1;
      else counts.outgoingType += 1;
    } else {
      counts.incoming += 1;
      if (edge.kind === "proof") counts.incomingProof += 1;
      else counts.incomingType += 1;
    }
  }
  return counts;
}

export function computeBoundaryCounts(
  edges: readonly GraphEdge[],
  memberIds: Iterable<string>,
): BoundaryCounts {
  return countsFromBoundaryEdges(computeBoundaryEdges(edges, memberIds));
}

export function boundaryCountsEqual(a: BoundaryCounts, b: BoundaryCounts): boolean {
  return (
    a.incoming === b.incoming &&
    a.outgoing === b.outgoing &&
    a.incomingProof === b.incomingProof &&
    a.outgoingProof === b.outgoingProof &&
    a.incomingType === b.incomingType &&
    a.outgoingType === b.outgoingType
  );
}
