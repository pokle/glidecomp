import { describe, expect, it } from "vitest";
import type { TaskScoreCore } from "@glidecomp/engine";
import { buildClassScore, type PilotMeta } from "../src/scoring/class-score";

// FAI S7F 2026 §13.5 on the published class score (#265): the percentage
// first, then the points, rounded to 0.1 after both, floored at 0, and the
// field re-ranked on the result.

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function pilotScore(trackFile: string, totalScore: number) {
  return {
    trackFile,
    pilotName: trackFile,
    totalScore,
    madeGoal: false,
    reachedESS: false,
    flownDistance: 0,
    speedSectionTime: null,
    distancePoints: totalScore,
    distanceLinearPoints: totalScore,
    distanceDifficultyPoints: 0,
    timePoints: 0,
    leadingPoints: 0,
    arrivalPoints: 0,
    leadingCoefficient: 0,
  };
}

function score(pilots: Array<[string, number, Partial<PilotMeta>]>) {
  const result = {
    taskValidity: null,
    availablePoints: null,
    pilotScores: pilots.map(([f, s]) => pilotScore(f, s)),
  } as unknown as Pick<TaskScoreCore, "taskValidity" | "availablePoints" | "pilotScores">;
  const meta = new Map<string, PilotMeta>(
    pilots.map(([f, , m], i) => [
      f,
      { comp_pilot_id: i + 1, penalty_points: 0, penalty_percent: 0, penalty_reason: null, ...m },
    ])
  );
  return buildClassScore("open", result, meta, ALPHABET).pilots;
}

describe("buildClassScore: official penalties (S7F §13.5)", () => {
  it("takes a percentage of the score, and publishes what it was taken from", () => {
    const [p] = score([["a", 812.4, { penalty_percent: 10, penalty_reason: "Airspace" }]]);
    // 812.4 × (1 − 0.10) = 731.16 → 731.2
    expect(p.total_score).toBe(731.2);
    expect(p.penalty_percent).toBe(10);
    expect(p.penalty_percent_of).toBe(812.4);
  });

  it("applies the percentage before the points", () => {
    const [p] = score([["a", 500, { penalty_percent: 10, penalty_points: 50 }]]);
    // (500 × 0.9) − 50 = 400, not (500 − 50) × 0.9 = 405
    expect(p.total_score).toBe(400);
  });

  it("adds a bonus of either kind, and the zero floor never caps it", () => {
    expect(score([["a", 500, { penalty_percent: -10 }]])[0].total_score).toBe(550);
    expect(score([["a", 0, { penalty_points: -25 }]])[0].total_score).toBe(25);
  });

  it("floors a penalty at zero", () => {
    expect(score([["a", 100, { penalty_percent: 50, penalty_points: 80 }]])[0].total_score).toBe(0);
    expect(score([["a", 100, { penalty_percent: 100 }]])[0].total_score).toBe(0);
  });

  it("re-ranks on the result", () => {
    const pilots = score([
      ["a", 900, { penalty_percent: 20 }], // 720
      ["b", 800, {}],
    ]);
    expect(pilots.map((p) => [p.pilot_name, p.rank, p.total_score])).toEqual([
      ["b", 1, 800],
      ["a", 2, 720],
    ]);
  });

  it("leaves a pilot with no percentage exactly as before", () => {
    for (const [s, pts] of [
      [812.4, 0],
      [812.4, 12.5],
      [33.3, 33.35],
      [0.1, -0.05],
      [999.9, 1000],
    ] as const) {
      const [p] = score([["a", s, { penalty_points: pts }]]);
      expect(p.total_score).toBe(Math.max(0, Math.round((s - pts) * 10) / 10));
      expect(p.penalty_percent_of).toBeNull();
    }
  });
});
