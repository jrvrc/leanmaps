import type { Graph } from "../types";
import mainGraphJson from "./main_theorem.json";
import sorryGraphJson from "./sorry_theorem.json";

export const BUNDLED_GRAPH_KEYS = ["main_theorem", "sorry_theorem"] as const;
export type BundledGraphKey = (typeof BUNDLED_GRAPH_KEYS)[number];

export const BUNDLED_GRAPH_LABELS: Record<BundledGraphKey, string> = {
  main_theorem: "Fixture.main_theorem",
  sorry_theorem: "Fixture.sorry_theorem",
};

export const BUNDLED_GRAPHS: Record<BundledGraphKey, Graph> = {
  main_theorem: mainGraphJson as unknown as Graph,
  sorry_theorem: sorryGraphJson as unknown as Graph,
};
