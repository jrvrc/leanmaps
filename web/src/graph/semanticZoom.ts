export type SemanticZoomLevel = "low" | "mid" | "high";
export type CardDetail = "minimal" | "compact" | "full";

export interface SemanticZoomInfo {
  level: SemanticZoomLevel;
  /** Cartographic tier label shown in the canvas HUD. */
  label: string;
  cardDetail: CardDetail;
  description: string;
}

export const ZOOM_LOW_MAX = 0.55;
export const ZOOM_MID_MAX = 0.95;

/**
 * Map a React Flow viewport zoom factor to a deterministic semantic zoom tier:
 * - low  (< 0.55): L0 Landmarks — title + role/warning badges only
 * - mid  (0.55 .. 0.95): L1 Chapters — badges + prominence + short hint
 * - high (> 0.95): L2 Detail — full card detail incl. statement preview
 */
export function semanticZoomFor(zoom: number): SemanticZoomInfo {
  if (!Number.isFinite(zoom) || zoom < ZOOM_LOW_MAX) {
    return {
      level: "low",
      label: "L0 Landmarks",
      cardDetail: "minimal",
      description: "Titles and role/warning badges only",
    };
  }
  if (zoom <= ZOOM_MID_MAX) {
    return {
      level: "mid",
      label: "L1 Chapters",
      cardDetail: "compact",
      description: "Titles, badges, prominence and source hint",
    };
  }
  return {
    level: "high",
    label: "L2 Detail",
    cardDetail: "full",
    description: "Full card detail with Lean statement preview",
  };
}

/** Compact, single-line statement preview for high-zoom declaration cards. */
export function statementPreview(statement: string, maxLength = 160): string {
  const normalized = statement.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}
