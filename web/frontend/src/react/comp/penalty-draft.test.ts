import { describe, expect, it } from "vitest";
import { parsePenaltyDraft } from "./penalty-draft";
import { RULING_STRINGS as S } from "./ruling-strings";

describe("parsePenaltyDraft", () => {
  it("takes a number above zero and a reason", () => {
    expect(parsePenaltyDraft("10", " Airspace ")).toEqual({
      problems: { points: undefined, reason: undefined },
      value: { points: 10, reason: "Airspace" },
    });
    expect(parsePenaltyDraft("2,000", "Late").value).toEqual({ points: 2000, reason: "Late" });
    expect(parsePenaltyDraft("2.5", "Late").value?.points).toBe(2.5);
    expect(parsePenaltyDraft("10000", "Late").value?.points).toBe(10000);
  });

  it("refuses no number, zero, a negative and past the server's cap, naming the cap", () => {
    for (const bad of ["", "abc", "0", "-5", "10001"]) {
      expect(parsePenaltyDraft(bad, "x").problems.points).toBe(S.pointsRefusal("10,000"));
    }
    expect(S.pointsRefusal("10,000")).toBe("Give a number above 0, up to 10,000.");
  });

  it("asks for a reason", () => {
    const d = parsePenaltyDraft("10", "  ");
    expect(d.problems.reason).toBe(S.reasonRefusal);
    expect(d.value).toBeNull();
  });
});
