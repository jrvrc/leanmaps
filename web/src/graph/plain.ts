import type { Cluster, GraphNode } from "../types";

/**
 * Deterministic Plain-reading rule engine for v0.6.0.
 *
 * This module contains no model calls and no randomness: the same Lean text
 * always produces the same everyday-English reading. It deliberately keeps
 * unknown identifiers verbatim inside backticks and never invents facts that
 * are not present in the Lean expression.
 */

export type ReadingLens = "plain" | "lean";

export type GlossaryCategory = "logic" | "connective" | "proof" | "tactic" | "trust";

export interface GlossaryEntry {
  term: string;
  meaning: string;
  category: GlossaryCategory;
}

export const LEAN_GLOSSARY: Record<string, GlossaryEntry> = {
  "∀": {
    term: "∀",
    category: "logic",
    meaning: "For every — introduces something the claim must hold for.",
  },
  "∃": {
    term: "∃",
    category: "logic",
    meaning: "There exists — says at least one example can be found.",
  },
  "→": {
    term: "→",
    category: "connective",
    meaning: "Implies — if the left side holds, then the right side must hold.",
  },
  "↔": {
    term: "↔",
    category: "connective",
    meaning: "If and only if — both directions hold, so the two sides mean the same thing.",
  },
  "¬": {
    term: "¬",
    category: "logic",
    meaning: "Not — the statement right after it is false.",
  },
  "∧": {
    term: "∧",
    category: "connective",
    meaning: "And — both statements connected by it must be true.",
  },
  "∨": {
    term: "∨",
    category: "connective",
    meaning: "Or — at least one of the connected statements is true.",
  },
  "≠": {
    term: "≠",
    category: "connective",
    meaning: "Is not equal to — the two sides are different values.",
  },
  "≤": {
    term: "≤",
    category: "connective",
    meaning: "Is at most — the left side is less than or equal to the right side.",
  },
  "≥": {
    term: "≥",
    category: "connective",
    meaning: "Is at least — the left side is greater than or equal to the right side.",
  },
  "∣": {
    term: "∣",
    category: "connective",
    meaning: "Divides — a ∣ b means b is a whole-number multiple of a.",
  },
  "⊢": {
    term: "⊢",
    category: "proof",
    meaning: "Goal marker — the statement Lean is currently trying to prove.",
  },
  rfl: {
    term: "rfl",
    category: "proof",
    meaning: "Reflexivity — proves an equality because both sides are the same.",
  },
  sorry: {
    term: "sorry",
    category: "trust",
    meaning: "A placeholder that admits the proof without actually proving it.",
  },
  axiom: {
    term: "axiom",
    category: "trust",
    meaning: "An assumption accepted without proof.",
  },
  native_decide: {
    term: "native_decide",
    category: "trust",
    meaning: "Trusts compiled code to check a finite claim instead of a step-by-step proof.",
  },
  omega: {
    term: "omega",
    category: "tactic",
    meaning: "Lean's automatic solver for simple arithmetic and linear inequalities.",
  },
  simp: {
    term: "simp",
    category: "tactic",
    meaning: "A tactic that simplifies expressions using known rewrite rules.",
  },
  induction: {
    term: "induction",
    category: "tactic",
    meaning: "Proof by induction: prove the base case, then show each next case follows.",
  },
  cases: {
    term: "cases",
    category: "tactic",
    meaning: "Splits the goal into all possible cases and asks you to check each one.",
  },
  calc: {
    term: "calc",
    category: "proof",
    meaning: "A chain of equalities or inequalities written one transformation per line.",
  },
  rw: {
    term: "rw",
    category: "tactic",
    meaning: "Rewrite — replaces part of the goal using a known equality.",
  },
  exact: {
    term: "exact",
    category: "tactic",
    meaning: "Closes the goal immediately using an existing proof or fact.",
  },
  have: {
    term: "have",
    category: "proof",
    meaning: "Introduces an intermediate fact that the rest of the proof can use.",
  },
};

/** Terms sorted longest-first for deterministic greedy inline scanning. */
export const GLOSSARY_TERMS: string[] = Object.keys(LEAN_GLOSSARY).sort((a, b) => {
  if (a.length !== b.length) return b.length - a.length;
  return a < b ? -1 : a > b ? 1 : 0;
});

export function glossaryEntry(term: string): GlossaryEntry | undefined {
  return LEAN_GLOSSARY[term];
}

/** Deterministic list of glossary terms present in a piece of Lean text. */
export function findGlossaryTerms(text: string): string[] {
  const found: string[] = [];
  for (const term of Object.keys(LEAN_GLOSSARY).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (containsGlossaryTerm(text, term)) found.push(term);
  }
  return found;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_']/.test(ch);
}

function containsGlossaryTerm(text: string, term: string): boolean {
  if (!text.includes(term)) return false;
  if (!/^[A-Za-z_]/.test(term)) return true;
  let index = text.indexOf(term);
  while (index >= 0) {
    const before = index > 0 ? text[index - 1] : undefined;
    const after = index + term.length < text.length ? text[index + term.length] : undefined;
    if (!isWordChar(before) && !isWordChar(after)) return true;
    index = text.indexOf(term, index + 1);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Lightweight structural scanning helpers (no parser dependency)
// ---------------------------------------------------------------------------

function matchingCloseIndex(text: string, start: number): number {
  const open = text[start];
  const close = open === "(" ? ")" : open === "{" ? "}" : open === "[" ? "]" : "";
  if (!close) return -1;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripOuterParens(text: string): { inner: string; wrapped: boolean } {
  let s = text.trim();
  let wrapped = false;
  for (;;) {
    if (!s.startsWith("(") || !s.endsWith(")")) break;
    if (matchingCloseIndex(s, 0) !== s.length - 1) break;
    s = s.slice(1, -1).trim();
    wrapped = true;
  }
  return { inner: s, wrapped };
}

function splitTopLevel(text: string, op: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth = Math.max(0, depth - 1);
    if (depth !== 0) continue;
    if (text.startsWith(op, i)) {
      const before = text.slice(start, i).trim();
      if (before.length > 0) parts.push(before);
      start = i + op.length;
      i += op.length - 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function hasTopLevel(text: string, op: string): boolean {
  return splitTopLevel(text, op).length > 1;
}

interface LocatedOp {
  index: number;
  op: string;
}

function findTopLevelComparison(text: string): LocatedOp | null {
  const ops = ["≠", "≤", "≥", "∣", "=", "<", ">"] as const;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth = Math.max(0, depth - 1);
    if (depth !== 0) continue;
    for (const op of ops) {
      if (!text.startsWith(op, i)) continue;
      if (op === "=") {
        const prev = text[i - 1];
        const next = text[i + 1];
        if (prev === ":" || prev === "=" || prev === "<" || prev === ">" || prev === "!") continue;
        if (next === "=" || next === ">") continue;
      }
      if (op === "<" || op === ">") {
        if (text[i - 1] === "=" || text[i + 1] === "=") continue;
      }
      return { index: i, op };
    }
  }
  return null;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text[0]!.toUpperCase() + text.slice(1);
}

function ensurePeriod(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function formatNameList(names: readonly string[]): string {
  const wrapped = names.map((name) => `\`${name}\``);
  if (wrapped.length <= 1) return wrapped[0] ?? "";
  if (wrapped.length === 2) return `${wrapped[0]} and ${wrapped[1]}`;
  return `${wrapped.slice(0, -1).join(", ")}, and ${wrapped[wrapped.length - 1]}`;
}

function withArticle(noun: string): string {
  if (/^[aeiou]/i.test(noun)) return `an ${noun}`;
  return `a ${noun}`;
}

// ---------------------------------------------------------------------------
// Binder / type vocabulary
// ---------------------------------------------------------------------------

interface TypeDescription {
  singular: string;
  plural: string;
}

function describeType(type: string | null): TypeDescription | null {
  if (!type) return null;
  const normalized = collapseWhitespace(type);
  const plain = stripOuterParens(normalized).inner;
  if (plain === "Nat") return { singular: "whole number", plural: "whole numbers" };
  if (plain === "Int") return { singular: "integer", plural: "integers" };
  if (plain === "Bool") return { singular: "truth value", plural: "truth values" };
  if (plain === "Prop") return { singular: "proposition", plural: "propositions" };
  if (/^(Type|Sort)(\s|$)/.test(plain)) return { singular: "type", plural: "types" };
  if (plain === "String") return { singular: "text string", plural: "text strings" };
  if (plain === "Char") return { singular: "character", plural: "characters" };
  if (plain === "Rat") return { singular: "rational number", plural: "rational numbers" };
  if (plain === "Real") return { singular: "real number", plural: "real numbers" };
  if (plain.startsWith("List ")) {
    const inner = describeType(plain.slice(5).trim());
    if (inner) {
      return {
        singular: `list of ${inner.singular === "type" ? "types" : inner.plural}`,
        plural: `lists of ${inner.singular === "type" ? "types" : inner.plural}`,
      };
    }
  }
  if (plain.startsWith("Option ")) {
    const inner = describeType(plain.slice(7).trim());
    if (inner) {
      return {
        singular: `optional ${inner.singular}`,
        plural: `optional ${inner.plural}`,
      };
    }
  }
  return {
    singular: `value of type \`${plain}\``,
    plural: `values of type \`${plain}\``,
  };
}

interface BinderGroup {
  names: string[];
  type: string | null;
}

function parseBinderContent(content: string): BinderGroup | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  const colon = trimmed.indexOf(":");
  if (colon < 0) {
    const names = trimmed.split(/\s+/).filter(Boolean);
    return names.length > 0 ? { names, type: null } : null;
  }
  const names = trimmed
    .slice(0, colon)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const type = trimmed.slice(colon + 1).trim() || null;
  return names.length > 0 ? { names, type } : null;
}

function parseBinderGroups(binderText: string): BinderGroup[] {
  const groups: BinderGroup[] = [];
  let i = 0;
  while (i < binderText.length) {
    while (i < binderText.length && /\s/.test(binderText[i]!)) i += 1;
    if (i >= binderText.length) break;
    const ch = binderText[i]!;
    if (ch === "(" || ch === "{") {
      const close = matchingCloseIndex(binderText, i);
      if (close < 0) break;
      const group = parseBinderContent(binderText.slice(i + 1, close));
      if (group) groups.push(group);
      i = close + 1;
      continue;
    }
    // Bare binder syntax such as `a b : Nat` or simply `a b`.
    const rest = binderText.slice(i);
    const colon = rest.indexOf(":");
    if (colon >= 0) {
      const before = rest.slice(0, colon).trim();
      const after = rest.slice(colon + 1).trim();
      const names = before.split(/\s+/).filter(Boolean);
      if (names.length > 0) groups.push({ names, type: after || null });
      break;
    }
    const names = rest.split(/\s+/).filter(Boolean);
    if (names.length > 0) groups.push({ names, type: null });
    break;
  }
  return groups;
}

type QuantifierKind = "forall" | "exists";

interface QuantifierExpression {
  kind: QuantifierKind;
  groups: BinderGroup[];
  body: string;
}

function parseQuantifier(expr: string): QuantifierExpression | null {
  const trimmed = expr.trim();
  const head = trimmed[0];
  if (head !== "∀" && head !== "∃") return null;
  const kind: QuantifierKind = head === "∀" ? "forall" : "exists";
  const rest = trimmed.slice(1).trimStart();
  let depth = 0;
  let comma = -1;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i]!;
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      comma = i;
      break;
    }
  }
  if (comma < 0) return null;
  const binderText = rest.slice(0, comma).trim();
  const body = rest.slice(comma + 1).trim();
  const groups = parseBinderGroups(binderText);
  if (groups.length === 0 || !body) return null;
  return { kind, groups, body };
}

function renderQuantifier(
  quantifier: QuantifierExpression,
  negated: boolean,
): string {
  const totalNames = quantifier.groups.reduce((sum, group) => sum + group.names.length, 0);
  const items: string[] = [];
  for (const group of quantifier.groups) {
    const names = formatNameList(group.names);
    const type = describeType(group.type);
    if (!type) {
      items.push(names);
    } else if (group.names.length === 1) {
      items.push(`${type.singular} ${names}`);
    } else {
      items.push(`${type.plural} ${names}`);
    }
  }
  const joined = items.join(" and ");
  let prefix: string;
  if (quantifier.kind === "forall") {
    if (negated) {
      prefix = `it is not true that for ${items.map((item) => `every ${item}`).join(" and ")}`;
    } else if (quantifier.groups.length === 1 && totalNames === 1) {
      prefix = `for every ${joined}`;
    } else if (quantifier.groups.length === 1) {
      prefix = `for all ${joined}`;
    } else {
      prefix = `for ${quantifier.groups
        .map((group, index) => {
          const type = describeType(group.type);
          const names = formatNameList(group.names);
          const noun = !type ? names : group.names.length === 1 ? `${type.singular} ${names}` : `${type.plural} ${names}`;
          const determiner = group.names.length === 1 ? "every" : "all";
          return `${index === 0 ? determiner : `and ${determiner}`} ${noun}`;
        })
        .join(" ")}`;
    }
  } else if (negated) {
    if (quantifier.groups.length === 1 && totalNames === 1) {
      prefix = `there is no ${joined}`;
    } else {
      prefix = `there are no ${joined}`;
    }
  } else if (quantifier.groups.length === 1 && totalNames === 1) {
    const group = quantifier.groups[0]!;
    const type = describeType(group.type);
    const name = formatNameList(group.names);
    if (!type) {
      prefix = `there exists ${name}`;
    } else if (type.singular.startsWith("value of type")) {
      prefix = `there exists ${withArticle(type.singular)} ${name}`;
    } else {
      prefix = `there exists ${withArticle(type.singular)} ${name}`;
    }
  } else {
    const pluralPhrase = quantifier.groups
      .map((group) => {
        const type = describeType(group.type);
        const names = formatNameList(group.names);
        return type ? `${type.plural} ${names}` : names;
      })
      .join(" and ");
    prefix = `there exist ${pluralPhrase}`;
  }
  const body = renderExpression(quantifier.body);
  if (quantifier.kind === "forall") {
    return `${prefix}, ${body}`;
  }
  return `${prefix} such that ${body}`;
}

// ---------------------------------------------------------------------------
// Proposition / type renderer
// ---------------------------------------------------------------------------

function looksLikeTypeAtom(text: string): boolean {
  const trimmed = stripOuterParens(text).inner;
  if (!trimmed) return false;
  if (/^(Nat|Int|Bool|Prop|Type|Sort|String|Char|Rat|Real|Unit|Empty)(\s|$)/.test(trimmed)) {
    return true;
  }
  if (/^List(\s|$)/.test(trimmed) || /^Option(\s|$)/.test(trimmed)) return true;
  return false;
}

function isLikelyTypeExpression(text: string): boolean {
  const trimmed = stripOuterParens(text).inner;
  if (!trimmed) return false;
  if (hasTopLevel(trimmed, "→")) {
    const parts = splitTopLevel(trimmed, "→");
    return parts.every((part) => {
      const stripped = stripOuterParens(part).inner;
      if (stripped.startsWith("(") || stripped.startsWith("{")) return true;
      return looksLikeTypeAtom(stripped);
    });
  }
  return false;
}

function renderOperand(text: string): string {
  const normalized = collapseWhitespace(text);
  return normalized ? `\`${normalized}\`` : "`_`";
}

function renderComparison(expr: string, located: LocatedOp): string {
  const leftRaw = expr.slice(0, located.index).trim();
  const rightRaw = expr.slice(located.index + located.op.length).trim();
  const left = renderOperand(leftRaw);
  const right = renderOperand(rightRaw);
  if (located.op === "≠" && rightRaw === "0") return `${left} is not zero`;
  if (located.op === "=" && rightRaw === "0") return `${left} equals zero`;
  switch (located.op) {
    case "=":
      return `${left} equals ${right}`;
    case "≠":
      return `${left} is not equal to ${right}`;
    case "≤":
      return `${left} is at most ${right}`;
    case "≥":
      return `${left} is at least ${right}`;
    case "<":
      return `${left} is less than ${right}`;
    case ">":
      return `${left} is greater than ${right}`;
    case "∣":
      return `${left} divides ${right}`;
    default:
      return `${left} ${located.op} ${right}`;
  }
}

function renderArrowChain(expr: string): string {
  const parts = splitTopLevel(expr, "→");
  const antecedents = parts.slice(0, -1);
  const conclusion = parts[parts.length - 1]!;
  const renderedAntecedents = antecedents.map((part) => renderExpression(part));
  const joinedAntecedents =
    renderedAntecedents.length === 1
      ? renderedAntecedents[0]!
      : renderedAntecedents.join(" and ");
  return `if ${joinedAntecedents}, then ${renderExpression(conclusion)}`;
}

function renderExpressionCore(expr: string): string {
  const trimmed = expr.trim();
  if (!trimmed) return "";

  // Goal marker.
  if (trimmed.startsWith("⊢")) {
    const rest = trimmed.slice(1).trim();
    return rest ? `the goal is ${renderExpression(rest)}` : "the goal";
  }

  // Negation, with a readable special case for ¬∃.
  if (trimmed.startsWith("¬")) {
    const inner = trimmed.slice(1).trim();
    const innerStripped = stripOuterParens(inner).inner;
    const quantifier = parseQuantifier(innerStripped);
    if (quantifier?.kind === "exists") {
      return renderQuantifier(quantifier, true);
    }
    if (quantifier?.kind === "forall") {
      return renderQuantifier(quantifier, true);
    }
    return `it is not true that ${renderExpression(innerStripped)}`;
  }

  // Quantifiers.
  const quantifier = parseQuantifier(trimmed);
  if (quantifier) return renderQuantifier(quantifier, false);

  // Logical connectives, lowest precedence first.
  if (hasTopLevel(trimmed, "↔")) {
    const parts = splitTopLevel(trimmed, "↔").map((part) => renderExpression(part));
    return parts.join(" if and only if ");
  }
  if (hasTopLevel(trimmed, "→")) {
    return renderArrowChain(trimmed);
  }
  if (hasTopLevel(trimmed, "∨")) {
    const parts = splitTopLevel(trimmed, "∨").map((part) => renderExpression(part));
    return parts.join(" or ");
  }
  if (hasTopLevel(trimmed, "∧")) {
    const parts = splitTopLevel(trimmed, "∧").map((part) => renderExpression(part));
    return parts.join(" and ");
  }

  // Equality and comparison formulas.
  const comparison = findTopLevelComparison(trimmed);
  if (comparison) return renderComparison(trimmed, comparison);

  // A standalone proposition or atom.
  if (trimmed === "True") return "the claim is trivially true (`True`)";
  if (trimmed === "False") return "a contradiction (`False`)";
  if (trimmed === "rfl") return "reflexivity closes the goal because both sides are the same";
  const normalized = collapseWhitespace(trimmed);
  return `\`${normalized}\` holds`;
}

function renderExpression(expr: string): string {
  const { inner, wrapped } = stripOuterParens(expr);
  if (!inner) return "";
  const rendered = renderExpressionCore(inner);
  if (
    wrapped &&
    (hasTopLevel(inner, "∨") ||
      hasTopLevel(inner, "∧") ||
      hasTopLevel(inner, "→") ||
      hasTopLevel(inner, "↔"))
  ) {
    return `(${rendered})`;
  }
  return rendered;
}

function renderTypeExpression(expr: string): string {
  const trimmed = stripOuterParens(expr).inner;
  if (!trimmed) return "an unknown type";
  if (hasTopLevel(trimmed, "→")) {
    const parts = splitTopLevel(trimmed, "→");
    const leadingBinders: BinderGroup[] = [];
    let argStart = 0;
    // Consecutive leading binder groups like `(α : Sort u) → ...` describe a
    // generic function; pull them out so the sentence stays natural.
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i]!.trim();
      if (
        (part.startsWith("(") && part.endsWith(")")) ||
        (part.startsWith("{") && part.endsWith("}"))
      ) {
        const groups = parseBinderGroups(part);
        if (groups.every((group) => group.type !== null)) {
          leadingBinders.push(...groups);
          argStart = i + 1;
          continue;
        }
      }
      break;
    }
    const remaining = parts.slice(argStart);
    if (remaining.length === 0) return "a type";
    if (remaining.length === 1) {
      const head = leadingBinders.length > 0 ? `${renderTypeBinders(leadingBinders)}, ` : "";
      return `${head}a value of type \`${remaining[0]}\``;
    }
    const args = remaining.slice(0, -1).map((part) => `\`${collapseWhitespace(part)}\``);
    const ret = `\`${collapseWhitespace(remaining[remaining.length - 1]!)}\``;
    const argPhrase =
      args.length === 1 ? args[0]! : `${args.slice(0, -1).join(", ")} and ${args[args.length - 1]}`;
    const fnPhrase =
      args.length === 1
        ? `a function from ${argPhrase} to ${ret}`
        : `a function taking ${argPhrase} and returning ${ret}`;
    if (leadingBinders.length > 0) {
      return `for ${renderTypeBinders(leadingBinders)}, ${fnPhrase}`;
    }
    return fnPhrase;
  }
  return `a value of type \`${collapseWhitespace(trimmed)}\``;
}

function renderTypeBinders(groups: readonly BinderGroup[]): string {
  return groups
    .map((group) => {
      const type = describeType(group.type);
      const names = formatNameList(group.names);
      if (!type) return names;
      if (group.names.length === 1) return `every ${type.singular} ${names}`;
      return `all ${type.plural} ${names}`;
    })
    .join(" and ");
}

function detectContext(statement: string): "proposition" | "type" {
  const trimmed = statement.trim();
  if (!trimmed) return "proposition";
  if (/[∀∃¬∧∨↔⊢]/.test(trimmed)) return "proposition";
  if (findTopLevelComparison(trimmed) !== null) return "proposition";
  if (hasTopLevel(trimmed, "→")) {
    return isLikelyTypeExpression(trimmed) ? "type" : "proposition";
  }
  if (trimmed.includes(":=")) return "proposition";
  return "proposition";
}

export interface PlainStatementOptions {
  /** Force type-signature reading for definitions/inductive declarations. */
  context?: "auto" | "proposition" | "type";
}

/**
 * Rewrite a Lean statement into an everyday-English sentence. Unknown
 * identifiers stay verbatim inside backticks; nothing is silently dropped.
 */
export function plainifyLean(statement: string, options: PlainStatementOptions = {}): string {
  const trimmed = collapseWhitespace(statement);
  if (!trimmed) return "(no statement)";
  if (trimmed === "sorry") return "Contains an unfinished gap (`sorry`).";
  try {
    const context =
      options.context === "type" || (options.context !== "proposition" && detectContext(trimmed) === "type")
        ? "type"
        : "proposition";
    const rendered =
      context === "type" ? renderTypeExpression(trimmed) : renderExpression(trimmed);
    return ensurePeriod(capitalizeFirst(rendered));
  } catch {
    // Defensive fallback: preserve the exact Lean rather than risk a broken claim.
    return ensurePeriod(`Lean expression: \`${collapseWhitespace(statement)}\``);
  }
}

export function plainifyType(typeExpression: string): string {
  return plainifyLean(typeExpression, { context: "type" });
}

export function plainifyProposition(statement: string): string {
  return plainifyLean(statement, { context: "proposition" });
}

// ---------------------------------------------------------------------------
// Trust-boundary explanations
// ---------------------------------------------------------------------------

export type PlainTrustKind = "verified" | "sorry" | "axiom" | "native_decide";

export interface PlainTrustItem {
  kind: Exclude<PlainTrustKind, "verified">;
  message: string;
  detail?: string;
}

export interface PlainTrustStatus {
  verified: boolean;
  tone: "verified" | "danger" | "warning" | "trust";
  headline: string;
  items: PlainTrustItem[];
  text: string;
}

export const PLAIN_TRUST_MESSAGES = {
  verified: "Fully checked by Lean",
  sorry: "Contains an unfinished gap (`sorry`)",
  axiom: "Relies on an unproven assumption (`axiom`)",
  native_decide: "Trusts the compiler instead of a step-by-step proof",
} as const;

const NATIVE_TRUST_AXIOM_NAMES = new Set(["Lean.ofReduceBool", "Lean.trustCompiler"]);

function isNativeTrustName(name: string): boolean {
  if (NATIVE_TRUST_AXIOM_NAMES.has(name)) return true;
  if (name.split(".").includes("_native")) return true;
  return name.includes("_native.native_decide") || name.includes("_native.nativeDecide");
}

function buildPlainTrustStatus(items: PlainTrustItem[]): PlainTrustStatus {
  if (items.length === 0) {
    return {
      verified: true,
      tone: "verified",
      headline: PLAIN_TRUST_MESSAGES.verified,
      items: [],
      text: `${PLAIN_TRUST_MESSAGES.verified}.`,
    };
  }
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

export type TrustNodeInput = Pick<
  GraphNode,
  "role" | "name" | "id" | "hasSorry" | "axioms" | "nonStandardAxioms" | "usesNativeDecide"
> &
  Partial<Pick<GraphNode, "declarationKind">>;

export function plainTrustStatus(node: TrustNodeInput): PlainTrustStatus {
  const items: PlainTrustItem[] = [];
  const axioms = node.axioms ?? [];
  const nonStandard = node.nonStandardAxioms ?? [];
  const isSorryNode =
    node.hasSorry ||
    node.role === "sorry" ||
    node.name === "sorryAx" ||
    node.id === "sorryAx" ||
    axioms.includes("sorryAx");
  if (isSorryNode) {
    items.push({ kind: "sorry", message: PLAIN_TRUST_MESSAGES.sorry });
  }
  const nativeNames = [node.name, ...axioms];
  const usesNative =
    Boolean(node.usesNativeDecide) || nativeNames.some((name) => isNativeTrustName(name));
  if (usesNative) {
    items.push({ kind: "native_decide", message: PLAIN_TRUST_MESSAGES.native_decide });
  }
  const isAxiomNode = node.role === "axiom" || node.declarationKind === "axiom";
  if (nonStandard.length > 0 || (isAxiomNode && !isSorryNode && !usesNative)) {
    const axiomDetails = nonStandard.length > 0 ? nonStandard : [node.name];
    items.push({
      kind: "axiom",
      message: PLAIN_TRUST_MESSAGES.axiom,
      detail: `assumes: ${axiomDetails.join(", ")}`,
    });
  }
  return buildPlainTrustStatus(items);
}

export function plainTrustStatusForCluster(
  cluster: Pick<Cluster, "containsSorry" | "containsNonStandardAxiom" | "containsNativeDecide">,
): PlainTrustStatus {
  const items: PlainTrustItem[] = [];
  if (cluster.containsSorry) {
    items.push({ kind: "sorry", message: PLAIN_TRUST_MESSAGES.sorry });
  }
  if (cluster.containsNonStandardAxiom) {
    items.push({ kind: "axiom", message: PLAIN_TRUST_MESSAGES.axiom });
  }
  if (cluster.containsNativeDecide) {
    items.push({ kind: "native_decide", message: PLAIN_TRUST_MESSAGES.native_decide });
  }
  return buildPlainTrustStatus(items);
}

// ---------------------------------------------------------------------------
// Step summaries
// ---------------------------------------------------------------------------

export type PlainStepInput = Pick<GraphNode, "role" | "stepKind" | "label" | "stepName" | "statement" | "sourceSnippet">;

const AUTOMATION_TACTICS = [
  "omega",
  "simp",
  "ring",
  "linarith",
  "norm_num",
  "decide",
  "native_decide",
  "tauto",
  "aesop",
] as const;

/** Everyday-English summary for an L3 proof step or tactic line. */
export function plainStepSummary(node: PlainStepInput): string {
  const source = collapseWhitespace(node.sourceSnippet || node.statement || node.label || node.stepName || "");
  const lower = source.toLowerCase();
  const stepKind = node.stepKind;
  if (lower.includes("sorry")) return "This step leaves an unfinished gap (`sorry`).";
  if (stepKind === "induction" || /\binduction\b/.test(lower)) {
    return "Set up a proof by induction: prove the base case, then the step case.";
  }
  if (stepKind === "calc" || /\bcalc\b/.test(lower)) {
    return "Chain the equalities one transformation at a time.";
  }
  if (stepKind === "cases" || stepKind === "match" || stepKind === "branch") {
    return "Split into all possible cases and handle each branch.";
  }
  if (/\b(rcases|cases|match)\b/.test(lower)) {
    return "Split the situation into cases and unpack the parts.";
  }
  if (AUTOMATION_TACTICS.some((tactic) => new RegExp(`\\b${tactic}\\b`).test(lower))) {
    return "Routine step checked automatically by a Lean tactic.";
  }
  if (/\brfl\b/.test(lower)) {
    return "Reflexivity: both sides are the same, so the goal is closed.";
  }
  if (stepKind === "have" || /^\s*have\b/.test(source)) {
    const named = node.stepName ? ` \`${node.stepName}\`` : "";
    return `Introduce an intermediate fact${named} that later steps can use.`;
  }
  if (stepKind === "let") return "Name a local helper value for later steps.";
  if (/\b(rw|rewrite)\b/.test(lower)) return "Rewrite the goal using a known equality.";
  if (/^\s*(intro|rintro)\b/.test(lower)) return "Introduce the assumptions or cases named in the goal.";
  if (/^\s*exact\b/.test(lower)) return "Finish the goal using an earlier result.";
  if (lower.includes("native_decide")) {
    return PLAIN_TRUST_MESSAGES.native_decide;
  }
  if (source.length > 0) {
    return `Proof step: ${plainifyLean(source)}`;
  }
  return "Proof step from the Lean proof script.";
}

/** Plain statement for a graph node, selecting proposition vs. type reading. */
export function plainStatementForNode(node: Pick<GraphNode, "role" | "declarationKind" | "statement" | "stepKind" | "label" | "stepName" | "sourceSnippet">): string {
  if (node.role === "step") return plainStepSummary(node);
  const isTypeContext =
    node.role === "def" ||
    node.role === "inductive" ||
    node.role === "instance" ||
    ["definition", "inductive", "constructor", "recursor", "opaque", "quotient"].includes(
      node.declarationKind,
    );
  return plainifyLean(node.statement, { context: isTypeContext ? "type" : "proposition" });
}

export interface PlainNodeSummary {
  statement: string;
  trust: PlainTrustStatus;
  glossary: string[];
}

export function plainNodeSummary(
  node: Pick<
    GraphNode,
    | "role"
    | "declarationKind"
    | "name"
    | "id"
    | "statement"
    | "stepKind"
    | "label"
    | "stepName"
    | "sourceSnippet"
    | "hasSorry"
    | "axioms"
    | "nonStandardAxioms"
    | "usesNativeDecide"
  >,
): PlainNodeSummary {
  const statement = plainStatementForNode(node);
  const trust = plainTrustStatus(node);
  const glossary = findGlossaryTerms(
    [node.statement, node.sourceSnippet, node.label].filter(Boolean).join(" "),
  );
  return { statement, trust, glossary };
}
