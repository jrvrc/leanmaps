import { describe, expect, it } from "vitest";
import { semanticZoomFor, statementPreview } from "./semanticZoom";

describe("semantic zoom tiers", () => {
  it("maps viewport zoom to L0/L1/L2 tiers at the documented thresholds", () => {
    expect(semanticZoomFor(0.2).level).toBe("low");
    expect(semanticZoomFor(0.2).label).toBe("L0 Landmarks");
    expect(semanticZoomFor(0.2).cardDetail).toBe("minimal");
    expect(semanticZoomFor(0.549).level).toBe("low");

    expect(semanticZoomFor(0.55).level).toBe("mid");
    expect(semanticZoomFor(0.55).label).toBe("L1 Chapters");
    expect(semanticZoomFor(0.55).cardDetail).toBe("compact");
    expect(semanticZoomFor(0.95).level).toBe("mid");

    expect(semanticZoomFor(0.951).level).toBe("high");
    expect(semanticZoomFor(1.4).label).toBe("L2 Detail");
    expect(semanticZoomFor(1.4).cardDetail).toBe("full");
  });

  it("collapses whitespace and truncates statement previews", () => {
    expect(statementPreview("  ∀ n,\n  n = n  ")).toBe("∀ n, n = n");
    const long = statementPreview("abcdefghij", 6);
    expect(long).toBe("abcde…");
    expect(long.length).toBe(6);
  });
});
