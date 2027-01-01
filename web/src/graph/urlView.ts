import type { ReadingLens } from "./plain";

const LENS_STORAGE_KEY = "proofzoom.lens";
const LEGACY_LENS_STORAGE_KEY = "leanmaps.lens";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Parse `?lens=plain|lean`; invalid or missing values return null (ignored). */
export function parseLensParam(search: string): ReadingLens | null {
  const value = new URLSearchParams(search).get("lens");
  if (value === "plain" || value === "lean") return value;
  return null;
}

/**
 * Parse and validate `?story=<index>`. Missing, non-integer, or negative
 * values are ignored (return null). When a stop count is supplied, a valid
 * non-negative index is clamped to the available range.
 */
export function parseStoryIndexParam(search: string, stopCount?: number): number | null {
  const raw = new URLSearchParams(search).get("story");
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) return null;
  if (stopCount !== undefined) {
    if (!Number.isFinite(stopCount) || stopCount <= 0) return null;
    return Math.min(value, Math.floor(stopCount) - 1);
  }
  return value;
}

/** Clamp a story index against a concrete walkthrough stop count. */
export function clampStoryIndex(index: number | null, stopCount: number): number | null {
  if (index === null) return null;
  if (!Number.isFinite(stopCount) || stopCount <= 0) return null;
  if (!Number.isSafeInteger(index) || index < 0) return null;
  return Math.min(index, Math.floor(stopCount) - 1);
}

export function loadLensPreference(storage: StorageLike | null): ReadingLens {
  if (!storage) return "lean";
  try {
    const stored =
      storage.getItem(LENS_STORAGE_KEY) ?? storage.getItem(LEGACY_LENS_STORAGE_KEY);
    return stored === "plain" ? "plain" : "lean";
  } catch {
    return "lean";
  }
}

export function saveLensPreference(storage: StorageLike | null, lens: ReadingLens): void {
  if (!storage) return;
  try {
    storage.setItem(LENS_STORAGE_KEY, lens);
    storage.removeItem(LEGACY_LENS_STORAGE_KEY);
  } catch {
    // Local storage is optional; the lens still works for this session.
  }
}

/**
 * Update only the `lens` / `story` query parameters while preserving every
 * other parameter (`?source=`, `?bundle=`, etc.). Returns a query string
 * including the leading `?`, or an empty string when no params remain.
 */
export function withViewParams(
  search: string,
  lens: ReadingLens,
  storyIndex: number | null,
): string {
  const params = new URLSearchParams(search);
  if (lens === "plain") params.set("lens", "plain");
  else params.delete("lens");
  if (storyIndex === null) params.delete("story");
  else params.set("story", String(Math.max(0, Math.floor(storyIndex))));
  const text = params.toString();
  return text ? `?${text}` : "";
}
