/**
 * Shaping one pilot class's engine result into the API response: penalties,
 * ranking, and the transparency extras the report card reads.
 */

import { applyOfficialPenalty } from "@glidecomp/engine";
import type {
  GapTaskScoreCore,
  GAPParameters,
  LeadingTimes,
  StoppedTaskScore,
  TaskScoreCore,
} from "@glidecomp/engine";
import { encodeId } from "../sqids";
import type {
  ClassLeadingTimes,
  ClassScore,
  ClassValidityInputs,
  ExcludedPilot,
  FurthestPoint,
  PilotScoreEntry,
} from "./types";

/** The engine's leading clock in wire shape (camelCase → snake_case). */
function classLeadingTimes(times: LeadingTimes): ClassLeadingTimes {
  return {
    first_start_ms: times.firstStartMs,
    last_ess_ms: times.lastESSMs,
    last_outlanding_ms: times.lastOutlandingMs,
    deadline_ms: times.deadlineMs,
    stop_time_ms: times.stopTimeMs,
    max_time_ms: times.maxTimeMs,
    max_time_source: times.maxTimeSource,
  };
}

/**
 * Rank competition scores by total score, sharing ranks on ties.
 *
 * S7A §5.2.5.1/§5.2.5.4: the overall competition ranking orders pilots by total
 * score descending, and "pilots with the same score are ranked in the same
 * position" — ties are permitted, with no tie-break. Equality is on the
 * *published* total, which S7F 2026 §15 gives to one decimal place (a 2025
 * change — whole points was the older AirScore convention), so 812.4 and
 * 811.6 are two ranks, while sums that differ only past the first decimal
 * share one. Returns a new array sorted best-first with a 1-based `rank`
 * assigned (e.g. 1, 2, 2, 4), mirroring the engine's per-task tie handling in
 * gap-scoring.ts.
 */
export function rankByTotalScore<T extends { total_score: number }>(
  pilots: T[]
): Array<T & { rank: number }> {
  const ranked = [...pilots]
    .sort((a, b) => b.total_score - a.total_score)
    .map((p) => ({ ...p, rank: 0 }));
  for (let i = 0; i < ranked.length; i++) {
    ranked[i].rank =
      i > 0 &&
      toTenth(ranked[i].total_score) === toTenth(ranked[i - 1].total_score)
        ? ranked[i - 1].rank
        : i + 1;
  }
  return ranked;
}

/** A total as published: one decimal place (S7F §15). */
function toTenth(x: number): number {
  return Math.round(x * 10) / 10;
}

/**
 * Standard competition ranking (1, 2, 2, 4) over an already-sorted list:
 * consecutive entries with equal scores share the earlier rank.
 */
function sharedRanks(sortedScores: number[]): number[] {
  const ranks: number[] = [];
  for (let i = 0; i < sortedScores.length; i++) {
    ranks.push(i > 0 && sortedScores[i] === sortedScores[i - 1] ? ranks[i - 1] : i + 1);
  }
  return ranks;
}

/**
 * An empty class result — used when a class has no scored tracks. Any pilot
 * whose track was withheld for data quality is still seated, at 0: a class
 * whose ONLY track hard-failed must not silently lose its competitor.
 */
export function emptyClassScore(
  pilotClass: string,
  excluded: ExcludedPilot[] = [],
  alphabet = ""
): ClassScore {
  return {
    pilot_class: pilotClass,
    task_validity: noValidity(),
    available_points: noPoints(),
    pilots: excluded.map((e) => excludedPilotEntry(e, 1, alphabet)),
  };
}

/**
 * The neutral "no GAP points were on offer" wire values, published where the
 * engine result has none: an empty class, and an open-distance class (whose
 * engine result types them null — the wire fields stay required so cached
 * pre-change bodies and new ones share a shape, and zeros are the one reading
 * that cannot inflate anything).
 */
function noValidity(): ClassScore["task_validity"] {
  return { launch: 0, distance: 0, time: 0, task: 0 };
}

function noPoints(): ClassScore["available_points"] {
  return { distance: 0, time: 0, leading: 0, arrival: 0, total: 0 };
}

/**
 * The scores row for a pilot whose tracklog was withheld: zero everywhere,
 * with the reasons attached so the scores table and the score-detail page can
 * say WHY rather than showing an unexplained 0.
 */
function excludedPilotEntry(
  excluded: ExcludedPilot,
  rank: number,
  alphabet: string
): PilotScoreEntry {
  return {
    rank,
    comp_pilot_id: encodeId(alphabet, excluded.comp_pilot_id),
    pilot_name: excluded.pilot_name,
    made_goal: false,
    reached_ess: false,
    flown_distance: 0,
    speed_section_time: null,
    distance_points: 0,
    distance_linear_points: 0,
    distance_difficulty_points: 0,
    time_points: 0,
    leading_points: 0,
    arrival_points: 0,
    penalty_points: 0,
    penalty_percent: 0,
    penalty_percent_of: null,
    penalty_reason: null,
    total_score: 0,
    early_start_seconds: null,
    early_start_outcome: null,
    jump_the_gun_penalty: null,
    stopped_altitude_bonus: null,
    goal_altitude_factor: null,
    time_points_before_goal_altitude: null,
    leading_coefficient: null,
    arrival_position: null,
    ess_time_ms: null,
    track_excluded: { reasons: excluded.reasons, overrulable: excluded.overrulable },
  };
}

/** What the scorer knows about a pilot that the engine result does not. */
export interface PilotMeta {
  comp_pilot_id: number;
  penalty_points: number;
  /** Percent of the score taken off (negative: added), S7F §13.5. */
  penalty_percent: number;
  penalty_reason: string | null;
  /** Open distance only — see PilotScoreEntry.furthest_point. */
  furthest_point?: FurthestPoint | null;
}

/**
 * Index a class's analysed pilots by track file, for pairing back to engine
 * results. scoreFlights()/scoreOpenDistanceFlights() sort pilotScores by rank,
 * so the output order does NOT match the input order — pair each score back to
 * its pilot by trackFile (the unique igc_filename), never by array index.
 */
export function pilotMetaByTrackFile(
  pilots: Array<PilotMeta & { flight: { trackFile: string } }>
): Map<string, PilotMeta> {
  return new Map(
    pilots.map((p) => [
      p.flight.trackFile,
      {
        comp_pilot_id: p.comp_pilot_id,
        penalty_points: p.penalty_points,
        penalty_percent: p.penalty_percent,
        penalty_reason: p.penalty_reason,
        ...(p.furthest_point !== undefined ? { furthest_point: p.furthest_point } : {}),
      },
    ])
  );
}

/**
 * Apply penalties, re-rank, and shape one class's engine result into the API
 * response. Shared by the GAP and open-distance paths — they share the
 * per-pilot score shape, while the open-distance arm types its non-existent
 * GAP validity/point pool as null (published as the neutral zeros below).
 */
export function buildClassScore(
  pilotClass: string,
  result: Pick<TaskScoreCore, "taskValidity" | "availablePoints" | "pilotScores"> & {
    stopped?: StoppedTaskScore;
    leadingTimes?: LeadingTimes;
  },
  pilotMeta: Map<string, PilotMeta>,
  alphabet: string,
  // Pilots whose tracklogs a HARD data-quality finding withheld from
  // scoring. Appended AFTER the sort, so the scored field's ranks are exactly
  // what they would be if these tracks had never been uploaded, and the
  // withheld pilots take the ranks below them.
  excluded: ExcludedPilot[] = [],
  // Transparency extras the GAP path supplies and the open-distance path does
  // not (it has no validity story and ignores GAP parameters).
  transparency?: { validity_inputs: ClassValidityInputs; gap_params: GAPParameters }
): ClassScore {
  const withPenalties = result.pilotScores.map((ps) => {
    const pilot = pilotMeta.get(ps.trackFile)!;
    // FAI S7F §13.5: the scorekeeper's percentage, then absolute, penalty or
    // bonus, then rounded to one decimal place (rounding is done after
    // penalties) and floored at zero (the lowest score a pilot can attain is
    // 0). ps.totalScore is already the §12 one-decimal total, with any
    // jump-the-gun deduction (§13.3, first in §13.5's order) inside it.
    const { finalScore } = applyOfficialPenalty(ps.totalScore, {
      percent: pilot.penalty_percent,
      points: pilot.penalty_points,
    });
    return {
      pilotScore: ps,
      comp_pilot_id: pilot.comp_pilot_id,
      penalty_points: pilot.penalty_points,
      penalty_percent: pilot.penalty_percent,
      penalty_reason: pilot.penalty_reason,
      furthest_point: pilot.furthest_point,
      finalScore,
    };
  });

  // Stable: equal finals keep the engine's order (its distance tie-break).
  withPenalties.sort((a, b) => b.finalScore - a.finalScore);
  // Equal published totals share a rank (S7A §5.2.5.4), exactly as the
  // engine ranks them; numbering 1..n here used to turn the engine's #2, #2,
  // #2 into #2, #3, #4 — and every task ties at minimum distance.
  const ranks = sharedRanks(withPenalties.map((p) => p.finalScore));

  const pilots: PilotScoreEntry[] = withPenalties.map((p, i) => ({
    rank: ranks[i],
    comp_pilot_id: encodeId(alphabet, p.comp_pilot_id),
    pilot_name: p.pilotScore.pilotName,
    made_goal: p.pilotScore.madeGoal,
    reached_ess: p.pilotScore.reachedESS,
    flown_distance: p.pilotScore.flownDistance,
    speed_section_time: p.pilotScore.speedSectionTime,
    distance_points: p.pilotScore.distancePoints,
    distance_linear_points: p.pilotScore.distanceLinearPoints,
    distance_difficulty_points: p.pilotScore.distanceDifficultyPoints,
    time_points: p.pilotScore.timePoints,
    leading_points: p.pilotScore.leadingPoints,
    arrival_points: p.pilotScore.arrivalPoints,
    penalty_points: p.penalty_points,
    penalty_percent: p.penalty_percent,
    // The score the percentage was taken from, so the report card can print
    // "10% of 812.4" (report card rule (a)). Null with no percentage.
    penalty_percent_of: p.penalty_percent ? p.pilotScore.totalScore : null,
    penalty_reason: p.penalty_reason,
    total_score: p.finalScore,
    early_start_seconds: p.pilotScore.earlyStartSeconds ?? null,
    early_start_outcome: p.pilotScore.earlyStartOutcome ?? null,
    jump_the_gun_penalty: p.pilotScore.jumpTheGunPenalty ?? null,
    stopped_altitude_bonus: p.pilotScore.stoppedAltitudeBonus ?? null,
    goal_altitude_factor: p.pilotScore.goalAltitudeFactor ?? null,
    time_points_before_goal_altitude: p.pilotScore.timePointsBeforeGoalAltitude ?? null,
    // Only meaningful where leading is scored; elsewhere the engine leaves it
    // at 0 (or Infinity for a pilot with no valid start), and publishing that
    // would invite the page to explain a number that decided nothing.
    leading_coefficient:
      transparency && transparency.gap_params.useLeading &&
      Number.isFinite(p.pilotScore.leadingCoefficient)
        ? p.pilotScore.leadingCoefficient
        : null,
    arrival_position: p.pilotScore.arrivalPosition ?? null,
    ess_time_ms: p.pilotScore.essTimeMs ?? null,
    track_excluded: null,
    // Only the open-distance path supplies one; a GAP body keeps its shape.
    ...(p.furthest_point !== undefined ? { furthest_point: p.furthest_point } : {}),
  }));

  // Withheld pilots all score 0, so they share the one rank below the field.
  const excludedRank = pilots.length + 1;
  for (const e of excluded) {
    pilots.push(excludedPilotEntry(e, excludedRank, alphabet));
  }

  return {
    pilot_class: pilotClass,
    // Null on the open-distance arm of TaskScoreCore — no GAP validity or
    // point pool exists to publish, so the wire carries the neutral zeros.
    task_validity: result.taskValidity ?? noValidity(),
    available_points: result.availablePoints ?? noPoints(),
    pilots,
    ...(transparency
      ? {
          // The edition label rides with the GAP transparency data (open
          // distance is not scored under S7F, so it carries none).
          rules_edition: "s7f-2026" as const,
          validity_inputs: transparency.validity_inputs,
          gap_params: transparency.gap_params,
        }
      : {}),
    // Only where leading was actually scored: the engine leaves the clock
    // off the result entirely when it wasn't, and publishing a maxTime that
    // decided nothing would invite the page to explain it.
    ...(result.leadingTimes
      ? { leading_times: classLeadingTimes(result.leadingTimes) }
      : {}),
    ...(result.stopped
      ? {
          stopped: {
            stop_time_ms: result.stopped.stopTimeMs,
            scored_window_seconds: result.stopped.scoredWindowSeconds,
            minimum_run_seconds: result.stopped.minimumRunSeconds,
            requirement_met: result.stopped.requirementMet,
            stopped_validity: result.stopped.stoppedValidity,
            time_points_reduction: result.stopped.timePointsReduction,
            num_landed_before_stop: result.stopped.numLandedBeforeStop,
          },
        }
      : {}),
  };
}

/**
 * The validity/weight inputs for one scored class, from the engine result.
 *
 * `mean_distance_over_minimum` is recomputed here rather than read off the
 * engine, but from the same array `calculateDistanceValidity` was handed:
 * `PilotScore.flownDistance` is the scored distance with the minimum-distance
 * floor already applied, which is exactly what the validity ran on.
 */
export function validityInputs(
  result: Pick<GapTaskScoreCore, "stats" | "weights" | "pilotScores">,
  params: GAPParameters
): ClassValidityInputs {
  const s = result.stats;
  const overMinimum = result.pilotScores.reduce(
    (sum, p) => sum + Math.max(0, p.flownDistance - params.minimumDistance),
    0
  );
  return {
    num_present: s.numPresent,
    num_flying: s.numFlying,
    num_in_goal: s.numInGoal,
    num_reached_ess: s.numReachedESS,
    best_distance: s.bestDistance,
    best_time: s.bestTime,
    goal_ratio: s.goalRatio,
    task_distance: s.taskDistance,
    mean_distance_over_minimum:
      s.numFlying > 0 ? overMinimum / s.numFlying : 0,
    weights: result.weights,
  };
}
