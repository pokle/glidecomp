import { describe, expect, it } from "vitest";
import type { PilotScoreEntry } from "../comp/types";
import { fmtPoints, pointsSplit } from "./points-split";

const entry = (over: Partial<PilotScoreEntry> = {}): PilotScoreEntry =>
  ({
    distance_points: 485.56,
    time_points: 420.08,
    leading_points: 0,
    arrival_points: 0,
    penalty_points: 0,
    total_score: 905.6,
    ...over,
  }) as PilotScoreEntry;
const offer = { distance: 485.56, time: 514.44, leading: 0, arrival: 0, total: 1000 };

describe("pointsSplit", () => {
  it("states what was earned and lost, to the published tenth", () => {
    const split = pointsSplit(entry(), offer)!;
    expect(split.parts).toEqual([
      { id: "distance", label: "Distance", earned: 485.6, available: 485.6, lost: 0 },
      { id: "time", label: "Time", earned: 420.1, available: 514.4, lost: 94.3 },
    ]);
    expect(split.penalty).toBe(0);
  });

  it("counts every kind of penalty, and a bonus as points added", () => {
    const all = entry({
      penalty_points: 10,
      jump_the_gun_penalty: 36.8,
      penalty_percent: 5,
      penalty_percent_of: 900,
    });
    expect(pointsSplit(all, offer)!.penalty).toBe(91.8);
    expect(pointsSplit(entry({ penalty_points: -20 }), offer)!.penalty).toBe(-20);
  });

  it("has nothing to draw with nothing on offer", () => {
    // An open-distance task publishes zeros here.
    const none = { distance: 0, time: 0, leading: 0, arrival: 0, total: 0 };
    expect(pointsSplit(entry(), none)).toBeNull();
    expect(pointsSplit(entry(), undefined)).toBeNull();
  });
});

describe("fmtPoints", () => {
  it("drops a trailing zero", () => {
    expect(fmtPoints(1000)).toBe("1000");
    expect(fmtPoints(94.34)).toBe("94.3");
  });
});
