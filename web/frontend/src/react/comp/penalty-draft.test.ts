import { describe, expect, it } from "vitest";
import { parsePenaltyDraft } from "./penalty-draft";

describe("parsePenaltyDraft", () => {
  it("takes a number above zero and a reason", () => {
    expect(parsePenaltyDraft("10", " Airspace ", false)).toEqual({
      problems: { points: undefined, reason: undefined },
      value: { points: 10, reason: "Airspace" },
    });
    expect(parsePenaltyDraft("2,000", "Late", true).value).toEqual({ points: 2000, reason: "Late" });
    expect(parsePenaltyDraft("2.5", "Late", false).value?.points).toBe(2.5);
  });

  it("refuses no number, zero, a negative and past the server's cap", () => {
    for (const bad of ["", "abc", "0", "-5", "10001"]) {
      expect(parsePenaltyDraft(bad, "x", false).problems.points).toBe("Give the number of points.");
    }
    expect(parsePenaltyDraft("", "x", true).problems.points).toBe("Give the number of metres.");
  });

  it("asks for a reason", () => {
    const d = parsePenaltyDraft("10", "  ", false);
    expect(d.problems.reason).toBe("Say why the penalty was given.");
    expect(d.value).toBeNull();
  });
});
