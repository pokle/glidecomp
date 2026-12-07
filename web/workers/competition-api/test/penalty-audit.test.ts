import { describe, expect, it } from "vitest";
import { describePenalty, describePenaltyChange } from "../src/penalty-audit";

describe("describePenaltyChange", () => {
  const none = { points: 0, reason: null };
  it("names each kind of change", () => {
    expect(describePenaltyChange("Jo", none, { points: 10, reason: "Airspace" })).toBe(
      "Gave Jo a penalty of 10 pts: Airspace"
    );
    expect(
      describePenaltyChange("Jo", { points: 10, reason: "A" }, { points: 15, reason: "B" })
    ).toBe("Changed Jo's penalty from 10 to 15 pts: B");
    expect(
      describePenaltyChange("Jo", { points: 10, reason: "A" }, { points: 10, reason: "B" })
    ).toBe("Changed the reason for Jo's 10 pt penalty to: B");
    expect(describePenaltyChange("Jo", { points: 10, reason: "A" }, none)).toBe(
      "Removed Jo's penalty of 10 pts"
    );
  });

  it("says nothing when nothing changed, a reason without points included", () => {
    expect(describePenaltyChange("Jo", { points: 10, reason: "A" }, { points: 10, reason: " A " })).toBeNull();
    expect(describePenaltyChange("Jo", none, { points: 0, reason: "stray" })).toBeNull();
  });

  it("speaks in metres on an open-distance task", () => {
    expect(describePenaltyChange("Jo", none, { points: 2000, reason: "Late" }, "m")).toBe(
      "Gave Jo a penalty of 2000 m: Late"
    );
  });

  // #265: a percentage of the score (S7F §13.5), and a negative value of
  // either kind is a bonus.
  it("names a percentage as %, and a negative value as a bonus", () => {
    expect(describePenaltyChange("Jo", none, { points: 0, percent: 10, reason: "Airspace" })).toBe(
      "Gave Jo a penalty of 10%: Airspace"
    );
    expect(describePenaltyChange("Jo", none, { points: -50, reason: "Helped a pilot" })).toBe(
      "Gave Jo a bonus of 50 pts: Helped a pilot"
    );
    expect(describePenaltyChange("Jo", none, { points: 20, percent: 10, reason: "A" })).toBe(
      "Gave Jo a penalty of 10% and 20 pts: A"
    );
    expect(describePenaltyChange("Jo", none, { points: -20, percent: 10, reason: "A" })).toBe(
      "Gave Jo a penalty of 10% and a bonus of 20 pts: A"
    );
    expect(
      describePenaltyChange("Jo", { points: 0, percent: 10, reason: "A" }, { points: 0, percent: 15, reason: "A" })
    ).toBe("Changed Jo's penalty from 10 to 15%: A");
    expect(
      describePenaltyChange("Jo", { points: 0, percent: 10, reason: "A" }, { points: 0, percent: 10, reason: "B" })
    ).toBe("Changed the reason for Jo's 10% penalty to: B");
    expect(
      describePenaltyChange("Jo", { points: 10, reason: "A" }, { points: 0, percent: 10, reason: "A" })
    ).toBe("Changed Jo's penalty of 10 pts to a penalty of 10%: A");
    expect(
      describePenaltyChange("Jo", { points: 10, reason: "A" }, { points: -10, reason: "B" })
    ).toBe("Changed Jo's penalty of 10 pts to a bonus of 10 pts: B");
    expect(describePenaltyChange("Jo", { points: 0, percent: -5, reason: "A" }, none)).toBe(
      "Removed Jo's bonus of 5%"
    );
    expect(
      describePenaltyChange("Jo", { points: 0, percent: 10, reason: "A" }, { points: 0, percent: 10, reason: "A" })
    ).toBeNull();
  });

  it("names a track's penalty in passing, for the move route", () => {
    expect(describePenalty({ points: 5 })).toBe("penalty of 5 points");
    expect(describePenalty({ points: 0, percent: 10 })).toBe("penalty of 10%");
    expect(describePenalty({ points: 0, percent: 0 })).toBeNull();
  });
});
