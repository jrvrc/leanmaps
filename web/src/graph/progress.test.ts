import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import {
  clearUnderstoodIds,
  computeProgressSummary,
  graphIdentityHash,
  isTrackableNode,
  loadUnderstoodIds,
  progressStorageKey,
  saveUnderstoodIds,
  toggleUnderstoodId,
  trackableNodeIds,
  type StorageLike,
} from "./progress";

class MemoryStorage implements StorageLike {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  dump(): Record<string, string> {
    return Object.fromEntries(this.values);
  }
}

describe("understood progress helpers", () => {
  it("builds a deterministic graph identity key scoped by target and content", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const hash = graphIdentityHash(graph);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(graphIdentityHash(JSON.parse(JSON.stringify(graph)))).toBe(hash);
    expect(progressStorageKey(graph)).toContain(graph.target);
    expect(progressStorageKey(graph)).toContain(hash);
    expect(progressStorageKey(BUNDLED_GRAPHS.sorry_theorem)).not.toBe(
      progressStorageKey(graph),
    );
  });

  it("toggles ids immutably and persists only trackable nodes", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const storage = new MemoryStorage();
    const trackable = trackableNodeIds(graph);
    expect(trackable.length).toBeGreaterThan(0);
    expect(trackable.every((id) => isTrackableNode(graph.nodes.find((node) => node.id === id)!))).toBe(
      true,
    );

    const step = graph.nodes.find((node) => node.role === "step");
    const external = graph.nodes.find((node) => node.role === "external");
    const target = graph.target;

    let ids = new Set<string>();
    ids = toggleUnderstoodId(ids, target);
    expect(ids.has(target)).toBe(true);
    const toggledOff = toggleUnderstoodId(ids, target);
    expect(toggledOff.has(target)).toBe(false);
    expect(ids.has(target)).toBe(true);

    saveUnderstoodIds(storage, graph, [target, target, ...(step ? [step.id] : []), ...(external ? [external.id] : [])]);
    const key = progressStorageKey(graph);
    expect(storage.getItem(key)).toBe(JSON.stringify([target]));
    expect([...loadUnderstoodIds(storage, graph)]).toEqual([target]);

    // Corrupt storage degrades gracefully to empty.
    storage.setItem(key, "{not json");
    expect(loadUnderstoodIds(storage, graph).size).toBe(0);
    storage.setItem(key, JSON.stringify({ [target]: true, "unknown.node": true }));
    expect([...loadUnderstoodIds(storage, graph)]).toEqual([target]);

    clearUnderstoodIds(storage, graph);
    expect(storage.getItem(key)).toBeNull();

    // Legacy `leanmaps.*` progress keys remain readable and migrate on next save.
    const legacyKey = `${key.replace("proofzoom.understood.v1", "leanmaps.understood.v1")}`;
    storage.setItem(legacyKey, JSON.stringify([target]));
    expect([...loadUnderstoodIds(storage, graph)]).toEqual([target]);
    saveUnderstoodIds(storage, graph, [target]);
    expect(storage.getItem(legacyKey)).toBeNull();
    expect(storage.getItem(key)).toBe(JSON.stringify([target]));
  });

  it("computes overall and per-chapter progress counts", () => {
    const graph = BUNDLED_GRAPHS.main_theorem;
    const trackable = trackableNodeIds(graph);
    const overallOnly = computeProgressSummary(graph, new Set());
    expect(overallOnly.overall).toEqual({ done: 0, total: trackable.length });
    expect(Object.keys(overallOnly.byClusterId)).toHaveLength(graph.clusters.length);

    const understood = new Set([graph.target]);
    const summary = computeProgressSummary(graph, understood);
    expect(summary.overall).toEqual({ done: 1, total: trackable.length });
    const rootCluster = graph.clusters.find((cluster) => cluster.rootId === graph.target)!;
    expect(summary.byClusterId[rootCluster.id]).toEqual({ done: 1, total: rootCluster.memberIds.filter((id) => trackable.includes(id)).length });
  });
});
