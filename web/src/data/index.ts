import type { Graph } from "../types";
import {
  BUNDLED_GRAPH_KEYS,
  BUNDLED_GRAPH_LABELS,
  type BundledGraphKey,
} from "./meta";
import sqrt2GraphJson from "./sqrt2_irrational.json";
import mainGraphJson from "./main_theorem.json";
import sorryGraphJson from "./sorry_theorem.json";

export { BUNDLED_GRAPH_KEYS, BUNDLED_GRAPH_LABELS };
export type { BundledGraphKey };

/**
 * Synchronous bundled fixtures for unit tests and Node scripts.
 * Runtime code loads the much smaller gzipped copies lazily via `./bundled`.
 */
export const BUNDLED_GRAPHS: Record<BundledGraphKey, Graph> = {
  sqrt2_irrational: sqrt2GraphJson as unknown as Graph,
  main_theorem: mainGraphJson as unknown as Graph,
  sorry_theorem: sorryGraphJson as unknown as Graph,
};
