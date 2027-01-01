import { describe, expect, it } from "vitest";
import { BUNDLED_GRAPHS } from "../data";
import {
  GLOSSARY_TERMS,
  LEAN_GLOSSARY,
  PLAIN_TRUST_MESSAGES,
  findGlossaryTerms,
  glossaryEntry,
  plainNodeSummary,
  plainStatementForNode,
  plainTrustStatus,
  plainTrustStatusForCluster,
  plainifyLean,
  plainifyType,
} from "./plain";

describe("Plain reading lens (plain.ts)", () => {
  it("rewrites quantifiers and common Lean types into everyday English", () => {
    expect(plainifyLean("∀ (n : Nat), n = n")).toBe(
      "For every whole number `n`, `n` equals `n`.",
    );
    expect(plainifyLean("∀ (x : Int), x + 0 = x")).toBe(
      "For every integer `x`, `x + 0` equals `x`.",
    );
    expect(plainifyLean("∀ (b : Bool), b = b")).toBe(
      "For every truth value `b`, `b` equals `b`.",
    );
    expect(plainifyLean("∀ (p : Prop), p → p")).toBe(
      "For every proposition `p`, if `p` holds, then `p` holds.",
    );
    expect(plainifyLean("∀ {α : Type}, α = α")).toBe(
      "For every type `α`, `α` equals `α`.",
    );
    expect(plainifyLean("∀ (xs : List Nat), xs = xs")).toBe(
      "For every list of whole numbers `xs`, `xs` equals `xs`.",
    );
    expect(plainifyLean("∀ (a b : Nat), a + b = b + a")).toBe(
      "For all whole numbers `a` and `b`, `a + b` equals `b + a`.",
    );
    expect(plainifyLean("∀ a b : Nat, a + b = b + a")).toBe(
      "For all whole numbers `a` and `b`, `a + b` equals `b + a`.",
    );
  });

  it("rewrites connectives, comparisons, and the featured Sqrt2 statement", () => {
    expect(plainifyLean("∀ n : Nat, n ≠ 0 → n ≤ n ∧ n ≥ 0")).toBe(
      "For every whole number `n`, if `n` is not zero, then `n` is at most `n` and `n` is at least `0`.",
    );
    expect(plainifyLean("∀ n : Nat, n ∣ n ↔ n = n")).toBe(
      "For every whole number `n`, `n` divides `n` if and only if `n` equals `n`.",
    );
    expect(plainifyLean("∀ n : Nat, n = 0 ∨ n ≠ 0")).toBe(
      "For every whole number `n`, `n` equals zero or `n` is not zero.",
    );
    expect(plainifyLean("¬ ∃ a b : Nat, b ≠ 0 ∧ a * a = 2 * (b * b)")).toBe(
      "There are no whole numbers `a` and `b` such that `b` is not zero and `a * a` equals `2 * (b * b)`.",
    );
    expect(plainifyLean("¬∃ a b, b ≠ 0 ∧ a * a = 2 * (b * b)")).toBe(
      "There are no `a` and `b` such that `b` is not zero and `a * a` equals `2 * (b * b)`.",
    );
    const target = BUNDLED_GRAPHS.sqrt2_irrational.nodes.find(
      (node) => node.id === "Sqrt2.irrational_sqrt_two",
    )!;
    const plain = plainStatementForNode(target);
    expect(plain).toContain("There are no `a` and `b`");
    expect(plain).toContain("`b` is not zero");
    expect(plain).toContain("`a * a` equals `2 * (b * b)`");
    expect(plain).not.toContain("∃");
    expect(plain).not.toContain("∧");
  });

  it("handles negation, goals, rfl, implications, and existential chains", () => {
    expect(plainifyLean("¬ (a = b)")).toBe("It is not true that `a` equals `b`.");
    expect(plainifyLean("⊢ n + 0 = n")).toBe(
      "The goal is `n + 0` equals `n`.",
    );
    expect(plainifyLean("rfl")).toBe(
      "Reflexivity closes the goal because both sides are the same.",
    );
    const descent = BUNDLED_GRAPHS.sqrt2_irrational.nodes.find(
      (node) => node.id === "Sqrt2.descent_step",
    )!;
    const plain = plainStatementForNode(descent);
    expect(plain).toContain("if `b` is not zero and `a * a` equals `2 * (b * b)`");
    expect(plain).toContain("there exist `k` and `l` such that");
    expect(plain).toContain("`k` is less than `a`");
  });

  it("renders function/type signatures instead of pretending they are implications", () => {
    expect(plainifyType("Nat → Prop")).toBe("A function from `Nat` to `Prop`.");
    expect(plainifyType("Nat → Nat")).toBe("A function from `Nat` to `Nat`.");
    expect(plainifyType("(α : Sort u) → Bool → α")).toBe(
      "For every type `α`, a function from `Bool` to `α`.",
    );
    expect(plainifyType("{α : Type} → Nat → Fixture.Labeled α")).toBe(
      "For every type `α`, a function from `Nat` to `Fixture.Labeled α`.",
    );
    const isEven = BUNDLED_GRAPHS.sqrt2_irrational.nodes.find(
      (node) => node.id === "Sqrt2.IsEven",
    )!;
    expect(plainStatementForNode(isEven)).toBe("A function from `Nat` to `Prop`.");
  });

  it("falls back gracefully on complex expressions without dropping identifiers", () => {
    const expr = "∀ (f : Nat → Nat) (h : ∀ x, f x = x), ∃ y, f y = y ∧ Custom.predicate (f y)";
    const plain = plainifyLean(expr);
    expect(plain).toContain("`f`");
    expect(plain).toContain("`Custom.predicate (f y)`");
    expect(plain).toContain("there exists");
    expect(plain.endsWith(".")).toBe(true);
    // Never throws or produces empty output on weird input.
    expect(plainifyLean("((")).not.toBe("");
    expect(plainifyLean("")).toBe("(no statement)");
  });

  it("explains trust boundaries deterministically", () => {
    expect(
      plainTrustStatus({
        role: "theorem",
        name: "Demo.ok",
        id: "Demo.ok",
        hasSorry: false,
        axioms: ["propext"],
        nonStandardAxioms: [],
        usesNativeDecide: false,
      }).headline,
    ).toBe(PLAIN_TRUST_MESSAGES.verified);
    const sorry = plainTrustStatus({
      role: "theorem",
      name: "Demo.bad",
      id: "Demo.bad",
      hasSorry: true,
      axioms: ["sorryAx"],
      nonStandardAxioms: [],
      usesNativeDecide: false,
    });
    expect(sorry.verified).toBe(false);
    expect(sorry.text).toContain(PLAIN_TRUST_MESSAGES.sorry);
    const axiom = plainTrustStatus({
      role: "axiom",
      name: "Demo.ax",
      id: "Demo.ax",
      hasSorry: false,
      axioms: ["Demo.ax"],
      nonStandardAxioms: ["Demo.ax"],
      usesNativeDecide: false,
    });
    expect(axiom.text).toContain(PLAIN_TRUST_MESSAGES.axiom);
    const native = plainTrustStatus({
      role: "theorem",
      name: "Demo.native",
      id: "Demo.native",
      hasSorry: false,
      axioms: ["Demo._native.native_decide.ax_1"],
      nonStandardAxioms: [],
      usesNativeDecide: true,
    });
    expect(native.text).toContain(PLAIN_TRUST_MESSAGES.native_decide);
    const cluster = plainTrustStatusForCluster({
      containsSorry: true,
      containsNonStandardAxiom: true,
      containsNativeDecide: true,
    });
    expect(cluster.items.map((item) => item.kind)).toEqual([
      "sorry",
      "axiom",
      "native_decide",
    ]);
  });

  it("summarizes nodes and exposes a glossary for key Lean symbols", () => {
    const target = BUNDLED_GRAPHS.sqrt2_irrational.nodes.find(
      (node) => node.id === "Sqrt2.irrational_sqrt_two",
    )!;
    const summary = plainNodeSummary(target);
    expect(summary.statement).toContain("There are no");
    expect(summary.trust.verified).toBe(true);
    expect(summary.glossary).toEqual(expect.arrayContaining(["∃", "¬", "∧", "≠"]));

    const required = [
      "∀",
      "∃",
      "→",
      "↔",
      "¬",
      "∣",
      "⊢",
      "rfl",
      "sorry",
      "axiom",
      "native_decide",
      "omega",
      "simp",
      "induction",
      "cases",
    ];
    for (const term of required) {
      expect(glossaryEntry(term)?.meaning.length).toBeGreaterThan(10);
      expect(GLOSSARY_TERMS).toContain(term);
    }
    expect(LEAN_GLOSSARY["∀"].category).toBe("logic");
    expect(findGlossaryTerms("induction n; sorry")).toEqual(
      expect.arrayContaining(["induction", "sorry"]),
    );
    // Word-boundary aware: "sorry" inside "sorryAx" still counts, but text should be deterministic.
    expect(findGlossaryTerms("∀ n, ∃ k, k = n")).toEqual(["∀", "∃"]);
  });

  it("is deterministic across repeated calls", () => {
    const text = "∀ (a b : Nat), a ≠ b → ∃ c, a ≤ c ∧ b ≤ c";
    const a = plainifyLean(text);
    const b = plainifyLean(text);
    expect(a).toBe(b);
    const graph = BUNDLED_GRAPHS.main_theorem;
    const first = graph.nodes.map((node) => plainStatementForNode(node));
    const second = graph.nodes.map((node) => plainStatementForNode(node));
    expect(second).toEqual(first);
  });
});
