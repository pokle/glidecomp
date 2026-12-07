import { describe, expect, it } from "vitest";
import { describePenaltyChange } from "../src/penalty-audit";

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
});
