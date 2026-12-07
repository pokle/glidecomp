/**
 * The penalties and bonuses an official applies to a pilot's task score
 * (FAI S7F 2026 §13.5), after the engine has scored the flight.
 *
 * Two kinds, and a pilot may carry both:
 *
 *   finalScore = score − absolutePenalty
 *   finalScore = score × (1 − percentagePenalty)
 *
 * §13.5 applies them in a fixed order: (HG only) jump the gun, then the
 * percentage, then the absolute points. Jump the gun is the engine's own
 * deduction and is already inside `score` (gap-scoring.ts, §13.3), so this
 * starts from there. A negative value of either kind is a bonus.
 *
 * "After the application of penalties, scores are again rounded to one
 * decimal place. The lowest score a pilot can attain in a task, regardless of
 * any incurred penalties, is zero points." The floor applies to the result,
 * so it stops a penalty taking a score below 0 and never caps a bonus.
 *
 * The backend calls this (competition-api scoring/class-score.ts), and the
 * report card prints the same arithmetic from the published figures, so this
 * file is a scoring root (web/scripts/scoring-fingerprint.ts).
 *
 * Issue #265.
 */

export interface OfficialPenalty {
  /** Percent of the score: 10 takes 10% off, −10 adds 10%. 0 for none. */
  percent: number;
  /** Points off (metres off, on an open-distance task); negative adds. */
  points: number;
}

export interface PenalisedScore {
  /** The score after both kinds, rounded to 0.1 and floored at 0. */
  finalScore: number;
  /** What the percentage took off (negative: added), unrounded:
   * `score × percent / 100`. 0 when there is no percentage. */
  percentPoints: number;
}

/**
 * Apply an official's percentage, then absolute, penalty or bonus to a task
 * score (S7F §13.5). With no percentage this is exactly the old
 * `max(0, round(score − points, 1 dp))`, digit for digit.
 */
export function applyOfficialPenalty(
  score: number,
  penalty: OfficialPenalty,
): PenalisedScore {
  const percentPoints = penalty.percent ? (score * penalty.percent) / 100 : 0;
  const penalised = score - percentPoints - penalty.points;
  return {
    finalScore: Math.max(0, Math.round(penalised * 10) / 10),
    percentPoints,
  };
}
