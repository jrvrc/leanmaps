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

/** Public (gzip-compressed) fixture files, fetched lazily on demand. */
export const BUNDLED_GRAPH_DATA_PATHS: Record<BundledGraphKey, string> = {
  sqrt2_irrational: "./data/sqrt2_irrational.json.gz",
  main_theorem: "./data/main_theorem.json.gz",
  sorry_theorem: "./data/sorry_theorem.json.gz",
};
