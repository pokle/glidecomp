import { describe, expect, it } from "vitest";
import { parsePenaltyDraft, type PenaltyDraft } from "./penalty-draft";
import { RULING_STRINGS as S } from "./ruling-strings";

const draft = (d: Partial<PenaltyDraft>): PenaltyDraft => ({
  kind: "penalty",
  percent: "",
  points: "",
  reason: "Airspace",
  ...d,
});

describe("parsePenaltyDraft", () => {
  it("takes a number above zero and a reason", () => {
    expect(parsePenaltyDraft(draft({ points: "10", reason: " Airspace " }))).toEqual({
      problems: { percent: undefined, points: undefined, reason: undefined },
      value: { points: 10, percent: 0, reason: "Airspace" },
    });
    expect(parsePenaltyDraft(draft({ points: "2,000" })).value?.points).toBe(2000);
    expect(parsePenaltyDraft(draft({ points: "2.5" })).value?.points).toBe(2.5);
    expect(parsePenaltyDraft(draft({ points: "10000" })).value?.points).toBe(10000);
  });

  it("refuses zero, a negative and past the server's cap, naming the cap", () => {
    for (const bad of ["abc", "0", "-5", "10001"]) {
      expect(parsePenaltyDraft(draft({ points: bad })).problems.points).toBe(S.pointsRefusal("10,000"));
    }
    expect(S.pointsRefusal("10,000")).toBe("Give a number above 0, up to 10,000.");
  });

  // #265: a percentage of the score (S7F §13.5).
  it("takes a percentage, alone or with points, and refuses one past 100", () => {
    expect(parsePenaltyDraft(draft({ percent: "10" })).value).toEqual({ points: 0, percent: 10, reason: "Airspace" });
    expect(parsePenaltyDraft(draft({ percent: "12.5%", points: "20" })).value).toEqual({
      points: 20,
      percent: 12.5,
      reason: "Airspace",
    });
    for (const bad of ["0", "-1", "101", "ten"]) {
      expect(parsePenaltyDraft(draft({ percent: bad })).problems.percent).toBe(S.percentRefusal);
    }
  });

  it("asks for a percentage or points when both are blank, in the task's unit", () => {
    const d = parsePenaltyDraft(draft({}));
    expect(d.problems.percent).toBe(S.amountRefusal(false));
    expect(d.value).toBeNull();
    expect(parsePenaltyDraft(draft({}), true).problems.percent).toBe(
      "Give a percentage, a number of metres, or both."
    );
  });

  // A bonus is a negative penalty (§13.5): the kind signs both numbers.
  it("gives a bonus negative numbers", () => {
    expect(parsePenaltyDraft(draft({ kind: "bonus", percent: "5", points: "20" })).value).toEqual({
      points: -20,
      percent: -5,
      reason: "Airspace",
    });
  });

  it("asks for a reason, in the kind's words", () => {
    const d = parsePenaltyDraft(draft({ points: "10", reason: "  " }));
    expect(d.problems.reason).toBe("Say why the penalty was given.");
    expect(d.value).toBeNull();
    expect(parsePenaltyDraft(draft({ kind: "bonus", points: "10", reason: "" })).problems.reason).toBe(
      "Say why the bonus was given."
    );
  });
});
