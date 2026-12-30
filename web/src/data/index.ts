import type { Graph } from "../types";
import sqrt2GraphJson from "./sqrt2_irrational.json";
import mainGraphJson from "./main_theorem.json";
import sorryGraphJson from "./sorry_theorem.json";

export const BUNDLED_GRAPH_KEYS = [
  "sqrt2_irrational",
  "main_theorem",
  "sorry_theorem",
] as const;
export type BundledGraphKey = (typeof BUNDLED_GRAPH_KEYS)[number];

export const BUNDLED_GRAPH_LABELS: Record<BundledGraphKey, string> = {
  sqrt2_irrational: "Irrationality of √2 (featured)",
  main_theorem: "Fixture.main_theorem",
  sorry_theorem: "Fixture.sorry_theorem",
};

export const BUNDLED_GRAPHS: Record<BundledGraphKey, Graph> = {
  sqrt2_irrational: sqrt2GraphJson as unknown as Graph,
  main_theorem: mainGraphJson as unknown as Graph,
  sorry_theorem: sorryGraphJson as unknown as Graph,
};
