import type { NodeRole } from "./types";

export const ROLE_LABELS: Record<NodeRole, string> = {
  theorem: "theorem",
  lemma: "lemma",
  def: "def",
  inductive: "inductive",
  axiom: "axiom",
  sorry: "sorry",
  instance: "instance",
  plumbing: "plumbing",
  external: "external",
  local: "local",
  step: "step",
};

export const ROLE_CLASS: Record<NodeRole, string> = {
  theorem: "role-theorem",
  lemma: "role-lemma",
  def: "role-def",
  inductive: "role-inductive",
  axiom: "role-axiom",
  sorry: "role-sorry",
  instance: "role-instance",
  plumbing: "role-plumbing",
  external: "role-external",
  local: "role-local",
  step: "role-step",
};

export const EDGE_COLORS = {
  proof: "#2457d6",
  type: "#0f7a6d",
} as const;
