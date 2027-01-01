import type { ProofShapeInfo, ProofShapeKind } from "../graph/proofShape";
import type { PlainTrustStatus } from "../graph/plain";
import { GlossaryText } from "./GlossaryTerm";

interface ProofShapeDiagramProps {
  kind: ProofShapeKind;
  compact?: boolean;
  label?: string;
}

function ShapeSvg({ kind }: { kind: ProofShapeKind }) {
  switch (kind) {
    case "induction":
      return (
        <>
          <rect x="4" y="6" width="8" height="16" rx="2" />
          <rect x="16" y="6" width="8" height="16" rx="2" transform="rotate(9 20 14)" />
          <rect x="28" y="6" width="8" height="16" rx="2" transform="rotate(18 32 14)" />
          <rect x="40" y="6" width="8" height="16" rx="2" transform="rotate(27 44 14)" />
          <path d="M52 14h8m-3-3 3 3-3 3" />
        </>
      );
    case "contradiction":
      return (
        <>
          <circle cx="7" cy="14" r="3.2" />
          <path d="M10.5 14H25" />
          <path d="M25 14 40 7h7" />
          <path d="M25 14 42 23" />
          <path d="M45 18.5l6 6m0-6-6 6" className="shape-danger" />
          <circle cx="51" cy="7" r="2.4" className="shape-ok" />
        </>
      );
    case "cases":
      return (
        <>
          <circle cx="8" cy="14" r="3.2" />
          <path d="M11.5 14H25M25 14 42 5M25 14h17M25 14 42 23" />
          <circle cx="46" cy="5" r="2.5" />
          <circle cx="46" cy="14" r="2.5" />
          <circle cx="46" cy="23" r="2.5" />
          <path d="M51 14h8" />
        </>
      );
    case "calc":
      return (
        <>
          <rect x="3" y="17" width="10" height="7" rx="2" />
          <rect x="17" y="12" width="10" height="7" rx="2" />
          <rect x="31" y="8" width="10" height="7" rx="2" />
          <rect x="45" y="3" width="12" height="7" rx="2" />
          <path d="M13 15.5 17 14M27 10.5 31 9.5M41 6.5 45 5.5" />
        </>
      );
    case "automation":
      return (
        <>
          <rect x="8" y="4" width="44" height="20" rx="5" />
          <rect x="14" y="8" width="32" height="5" rx="1.5" className="shape-fill-soft" />
          <circle cx="17" cy="18.5" r="1.5" />
          <circle cx="25" cy="18.5" r="1.5" />
          <circle cx="33" cy="18.5" r="1.5" />
          <circle cx="41" cy="18.5" r="1.5" />
          <path d="M54 6l3-2m-1 6 3-1" className="shape-spark" />
        </>
      );
    case "direct":
    default:
      return (
        <>
          <circle cx="10" cy="14" r="4" />
          <path d="M14.5 14H49m-4-3 4 3-4 3" />
          <circle cx="54" cy="14" r="4" />
        </>
      );
  }
}

/** Tiny inline SVG analogy for a proof shape (no icon library, no filters). */
export function ProofShapeDiagram({ kind, compact = false, label }: ProofShapeDiagramProps) {
  return (
    <svg
      className={`proof-shape-svg kind-${kind} ${compact ? "is-compact" : ""}`}
      viewBox="0 0 64 28"
      width={compact ? 48 : 64}
      height={compact ? 21 : 28}
      role="img"
      aria-label={label ?? `${kind} proof shape diagram`}
    >
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <ShapeSvg kind={kind} />
      </g>
    </svg>
  );
}

export function ProofShapeBadge({
  shape,
  compact = false,
}: {
  shape: ProofShapeInfo;
  compact?: boolean;
}) {
  return (
    <span className={`proof-shape-badge kind-${shape.kind} ${compact ? "is-compact" : ""}`}>
      <ProofShapeDiagram kind={shape.kind} compact={compact} label={shape.label} />
      <span className="proof-shape-badge-text">
        <strong>{shape.tagline}</strong>
        {!compact ? <span>{shape.description}</span> : null}
      </span>
    </span>
  );
}

export function ProofShapeCard({ shape }: { shape: ProofShapeInfo }) {
  return (
    <div className={`proof-shape-card kind-${shape.kind}`}>
      <div className="proof-shape-card-visual">
        <ProofShapeDiagram kind={shape.kind} label={shape.label} />
      </div>
      <div className="proof-shape-card-copy">
        <div className="proof-shape-card-title">{shape.label}</div>
        <div className="proof-shape-card-description">
          <GlossaryText text={shape.description} />
        </div>
      </div>
    </div>
  );
}

interface TrustTrafficLightProps {
  trust: Pick<PlainTrustStatus, "tone">;
  compact?: boolean;
}

/** Three-light trust traffic-light: green verified, amber assumption, red sorry. */
export function TrustTrafficLight({ trust, compact = false }: TrustTrafficLightProps) {
  const activeIndex = trust.tone === "verified" ? 0 : trust.tone === "danger" ? 2 : 1;
  return (
    <svg
      className={`trust-light ${compact ? "is-compact" : ""}`}
      viewBox="0 0 44 16"
      width={compact ? 34 : 44}
      height={compact ? 13 : 16}
      role="img"
      aria-label={`Trust status: ${trust.tone}`}
    >
      <circle cx="8" cy="8" r="4.6" fill="#16a34a" opacity={activeIndex === 0 ? 1 : 0.18} />
      <circle cx="22" cy="8" r="4.6" fill="#d97706" opacity={activeIndex === 1 ? 1 : 0.18} />
      <circle cx="36" cy="8" r="4.6" fill="#dc2626" opacity={activeIndex === 2 ? 1 : 0.18} />
    </svg>
  );
}

export function TrustStatusPill({
  trust,
  compact = false,
}: {
  trust: PlainTrustStatus;
  compact?: boolean;
}) {
  return (
    <span className={`plain-trust-pill tone-${trust.tone} ${compact ? "is-compact" : ""}`}>
      <TrustTrafficLight trust={trust} compact={compact} />
      <span>{compact ? trust.headline : trust.text}</span>
    </span>
  );
}
