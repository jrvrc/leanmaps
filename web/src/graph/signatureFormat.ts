import type {
  DefinitionSignatureParts,
  SignatureParts,
  TheoremSignatureParts,
} from "../types";

export interface TheoremSignatureView {
  kind: "theorem";
  binders: string[];
  hypotheses: string[];
  conclusion: string;
  /** Given entries in canonical order: binders followed by hypotheses. */
  given: string[];
  /** Alias for conclusion, matching the structured `Proves` section. */
  proves: string;
}

export interface DefinitionSignatureView {
  kind: "definition";
  params: string[];
  returnType: string;
  bodyPreview: string | null;
}

export type SignatureView = TheoremSignatureView | DefinitionSignatureView;

export function isTheoremSignatureParts(
  parts: SignatureParts,
): parts is TheoremSignatureParts {
  const candidate = parts as Partial<TheoremSignatureParts>;
  return (
    Array.isArray(candidate.binders) &&
    Array.isArray(candidate.hypotheses) &&
    typeof candidate.conclusion === "string"
  );
}

export function isDefinitionSignatureParts(
  parts: SignatureParts,
): parts is DefinitionSignatureParts {
  const candidate = parts as Partial<DefinitionSignatureParts>;
  return Array.isArray(candidate.params) && typeof candidate.returnType === "string";
}

/** Normalize optional extractor signature parts into a render-ready view. */
export function toSignatureView(
  parts: SignatureParts | null | undefined,
): SignatureView | null {
  if (!parts) return null;
  if (isTheoremSignatureParts(parts)) {
    const binders = [...parts.binders];
    const hypotheses = [...parts.hypotheses];
    const given = [...binders, ...hypotheses];
    return {
      kind: "theorem",
      binders,
      hypotheses,
      conclusion: parts.conclusion,
      given,
      proves: parts.conclusion,
    };
  }
  if (isDefinitionSignatureParts(parts)) {
    return {
      kind: "definition",
      params: [...parts.params],
      returnType: parts.returnType,
      bodyPreview: typeof parts.bodyPreview === "string" ? parts.bodyPreview : null,
    };
  }
  return null;
}

/** Format a theorem/definition signature as one deterministic Line. */
export function formatSignatureParts(parts: SignatureParts): string {
  const view = toSignatureView(parts);
  if (!view) return "";
  if (view.kind === "theorem") {
    return view.given.length > 0
      ? `${view.given.join(" ")} ⊢ ${view.proves}`
      : view.proves;
  }
  return view.params.length > 0
    ? `${view.params.join(" ")} → ${view.returnType}`
    : view.returnType;
}
