import { describe, expect, it } from "vitest";
import {
  clampStoryIndex,
  loadLensPreference,
  parseLensParam,
  parseStoryIndexParam,
  saveLensPreference,
  withViewParams,
  type StorageLike,
} from "./urlView";

function memoryStorage(initial: Record<string, string> = {}): StorageLike & {
  values: Record<string, string>;
} {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => (key in values ? values[key]! : null),
    setItem: (key, value) => {
      values[key] = value;
    },
    removeItem: (key) => {
      delete values[key];
    },
  };
}

describe("View URL params + lens preference (urlView.ts)", () => {
  it("validates ?lens=plain/lean and ignores invalid values", () => {
    expect(parseLensParam("?lens=plain")).toBe("plain");
    expect(parseLensParam("?lens=lean")).toBe("lean");
    expect(parseLensParam("?lens=robot")).toBeNull();
    expect(parseLensParam("?story=2")).toBeNull();
    expect(parseLensParam("")).toBeNull();
  });

  it("validates and clamps ?story=<index>", () => {
    expect(parseStoryIndexParam("?story=0")).toBe(0);
    expect(parseStoryIndexParam("?story=3")).toBe(3);
    expect(parseStoryIndexParam("?story=-1")).toBeNull();
    expect(parseStoryIndexParam("?story=abc")).toBeNull();
    expect(parseStoryIndexParam("?story=1.5")).toBeNull();
    expect(parseStoryIndexParam("?story=99", 7)).toBe(6);
    expect(parseStoryIndexParam("?story=2", 7)).toBe(2);
    expect(parseStoryIndexParam("?story=2", 0)).toBeNull();
    expect(clampStoryIndex(99, 5)).toBe(4);
    expect(clampStoryIndex(null, 5)).toBeNull();
    expect(clampStoryIndex(2, 0)).toBeNull();
  });

  it("persists lens preference in localStorage and reads legacy keys", () => {
    const storage = memoryStorage();
    expect(loadLensPreference(storage)).toBe("lean");
    saveLensPreference(storage, "plain");
    expect(storage.values["proofzoom.lens"]).toBe("plain");
    expect(loadLensPreference(storage)).toBe("plain");
    saveLensPreference(storage, "lean");
    expect(loadLensPreference(storage)).toBe("lean");
    const legacy = memoryStorage({ "leanmaps.lens": "plain" });
    expect(loadLensPreference(legacy)).toBe("plain");
  });

  it("updates lens/story params while preserving source and bundle params", () => {
    const base = "?source=https%3A%2F%2Fexample.test%2Fmap.json.gz&story=2";
    const plain = withViewParams(base, "plain", 4);
    const params = new URLSearchParams(plain);
    expect(params.get("source")).toBe("https://example.test/map.json.gz");
    expect(params.get("lens")).toBe("plain");
    expect(params.get("story")).toBe("4");
    const lean = withViewParams(plain, "lean", null);
    const leanParams = new URLSearchParams(lean);
    expect(leanParams.get("source")).toBe("https://example.test/map.json.gz");
    expect(leanParams.has("lens")).toBe(false);
    expect(leanParams.has("story")).toBe(false);
    expect(withViewParams("", "lean", null)).toBe("");
  });
});
