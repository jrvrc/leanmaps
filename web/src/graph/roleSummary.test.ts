import { describe, expect, it } from "vitest";
import { buildRoleSummary, summarizeNode } from "./roleSummary";

describe("deterministic role summary", () => {
  it("produces the shared-definition style summary", () => {
    const summary = buildRoleSummary({
      role: "def",
      isLandmark: false,
      hasSorry: false,
      nonStandardAxioms: [],
      incomingCount: 2,
      outgoingCount: 1,
      outgoingNames: ["Nat"],
    });
    expect(summary).toBe("Shared definition used by 2 nodes; depends on Nat");
  });

  it("summarizes target theorem dependencies and zero-usage wording", () => {
    expect(
      buildRoleSummary({
        role: "theorem",
        isLandmark: true,
        hasSorry: false,
        nonStandardAxioms: [],
        incomingCount: 0,
        outgoingCount: 0,
      }),
    ).toBe("Target theorem not used by any node; depends on nothing; landmark");

    expect(
      buildRoleSummary({
        role: "lemma",
        isLandmark: false,
        hasSorry: false,
        nonStandardAxioms: [],
        incomingCount: 1,
        outgoingCount: 4,
        outgoingNames: ["Fixture.twice", "Nat", "Fixture.quad", "Fixture.quad"],
      }),
    ).toBe(
      "Lemma used by 1 node; depends on Fixture.quad, Fixture.twice, Nat +1 more",
    );
  });

  it("includes chapter, landmark, sorry and non-standard axiom flags deterministically", () => {
    const input = {
      role: "axiom" as const,
      isLandmark: true,
      hasSorry: true,
      nonStandardAxioms: ["Z.custom", "A.custom"],
      incomingCount: 3,
      outgoingCount: 2,
    };
    const summary = buildRoleSummary({ ...input, chapterMemberCount: 4 });
    expect(summary).toBe(
      "Shared axiom used by 3 nodes; depends on 2 nodes; roots chapter (4 members); landmark; contains sorry; uses non-standard axioms A.custom, Z.custom",
    );
    expect(buildRoleSummary({ ...input, chapterMemberCount: null })).toBe(summaryWithoutChapter());
  });
});

function summaryWithoutChapter(): string {
  return "Shared axiom used by 3 nodes; depends on 2 nodes; landmark; contains sorry; uses non-standard axioms A.custom, Z.custom";
}

describe("summarizeNode wrapper", () => {
  it("derives summary fields from node metadata", () => {
    const summary = summarizeNode(
      {
        role: "inductive",
        isLandmark: false,
        hasSorry: false,
        nonStandardAxioms: [],
      },
      { incomingCount: 1, outgoingCount: 1, outgoingNames: ["Nat"] },
      3,
    );
    expect(summary).toBe(
      "Inductive type used by 1 node; depends on Nat; roots chapter (3 members)",
    );
  });
});
