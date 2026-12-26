/**
 * Turnpoint-sequence data types.
 *
 * The transparency vocabulary produced by the sequence resolver — crossings,
 * reachings, best-progress, gates, deadlines — plus the cylinder-tolerance
 * constants and their JSON round-trip variants. Shared by the crossing
 * detector, the path builder, and the resolver.
 */

import type { GoalLine } from './goal-line';

/**
 * Absolute cylinder tolerance in metres (S7F 2026 §9.1.1): the band is ±5 m
 * around the nominal radius. The relative (percentage) tolerance of earlier
 * editions was fixed at 0% by the 2025 Plenary, so this IS the whole band —
 * and scoring no longer honours a task file's declared `cylinderTolerance`
 * either (owner decision, 2026-08-09,
 * docs/2026-08-09-s7f-2026-migration-plan.md): every task is evaluated at
 * the spec band. The field is still parsed so task files round-trip.
 */
export const MIN_CYLINDER_TOLERANCE_M = 5;

/**
 * Outer edge of a cylinder's tolerance band (§9.1.1): the radius at which an
 * entry cylinder is credited. Shared by crossing detection, the
 * presence-based reaching check and the goal control zone (§9.2.3 sends the
 * semicircle behind a goal line to this same calculation), so every one of
 * them uses the same notion of "inside".
 */
export function outerDetectionRadius(radius: number): number {
  return radius + MIN_CYLINDER_TOLERANCE_M;
}

/**
 * Inner edge of a cylinder's tolerance band (§9.1.1): the radius at which an
 * EXIT cylinder is credited — the pilot leaving is credited a touch early
 * rather than a touch late. Applies to the EXIT start and to inferred exit
 * turnpoints (see {@link computeTurnpointDirections}). Clamped at 0 for a
 * cylinder smaller than the band.
 */
export function innerDetectionRadius(radius: number): number {
  return Math.max(0, radius - MIN_CYLINDER_TOLERANCE_M);
}

// ---------------------------------------------------------------------------
// Raw crossing detection
// ---------------------------------------------------------------------------

/**
 * A single boundary crossing of a turnpoint cylinder.
 *
 * Recorded when consecutive tracklog fixes lie on opposite sides of a
 * cylinder boundary. Crossings are tracked per task position (index into
 * XCTask.turnpoints[]), NOT per waypoint — the same waypoint appearing
 * at two task positions produces independent crossings.
 *
 * For a task with a goal LINE (S7F §6.2.3.1), crossings of the goal task
 * position use the same shape: the boundary is the goal line + its control
 * semicircle instead of a circle, `distanceToCenter` is measured to the
 * goal waypoint (the line's midpoint), and 'enter'/'exit' mean crossing
 * into/out of the region beyond the line.
 */
export interface CylinderCrossing {
  /** Index into XCTask.turnpoints[] (task position, not waypoint identity) */
  taskIndex: number;

  /** Index of the fix AFTER the boundary transition in the IGCFix[] array */
  fixIndex: number;

  /** Interpolated time at the cylinder boundary */
  time: Date;

  /** Interpolated latitude at the cylinder boundary */
  latitude: number;

  /** Interpolated longitude at the cylinder boundary */
  longitude: number;

  /** Whether the pilot crossed inward (enter) or outward (exit) */
  direction: 'enter' | 'exit';

  /** Interpolated GNSS altitude at the cylinder boundary (meters) */
  altitude: number;

  /** Distance from the crossing point to the cylinder center (meters) */
  distanceToCenter: number;

  /**
   * True when the crossing counts only because of the control zone's
   * tolerance band: for a cylinder, the §9.1.1 band — the track came within
   * the tolerance of the cylinder edge but never physically crossed the
   * nominal radius during this band episode; for a goal LINE, the §9.1.3 line
   * band — the track crossed within tolerance of the line (beside it, or
   * just past an end) without crossing the line itself. Lets the UI explain
   * a near-miss that was credited by tolerance.
   */
  toleranceCredited: boolean;

  /**
   * Goal-LINE tasks only: true when this goal crossing was detected on the
   * control semicircle's arc rather than on the goal line itself — a fix in
   * the semicircle behind the line counts as goal (S7F §9.2.3), which
   * rescues a line crossing that fell between two fixes or a tracklog gap
   * at the line. Lets the UI explain why goal was credited without a line
   * crossing. Absent for cylinder turnpoints and for line crossings.
   */
  goalSemicircleCredited?: boolean;

  /**
   * True when the turnpoint has altitude limits (S7F 2026 §6.2.1) and this
   * crossing's altitude lies outside them ± 5 m (§9.2.1): it is not a
   * potential valid crossing, so it never credits the turnpoint. It still
   * changes which side of the boundary the pilot is on. Absent otherwise.
   */
  altitudeRejected?: true;
}

// ---------------------------------------------------------------------------
// Resolved sequence
// ---------------------------------------------------------------------------

/**
 * The Elevated Goal facts one pilot's result carries (S7F 2026 §6.2.3.2,
 * §13.1) — enough for the report card to print the arithmetic.
 */
export interface ElevatedGoalInfo {
  /** Published goal waypoint altitude (m AMSL). */
  goalAltitude: number;
  /** Metres above it for full time points (capped at 1000). */
  elevation: number;
  /** The task file's value, when the 1000 m cap changed it. */
  declaredElevation?: number;
  /**
   * The task index of a declared ESS the Elevated Goal replaced — it
   * "implicitly also serves as the End of Speed Section". Absent when the
   * route declared no ESS or declared it on goal.
   */
  replacedEssIndex?: number;
  /** Goal pilots only: the altitude (m) of the goal reaching. */
  crossingAltitude?: number;
  /** Goal pilots only: §13.1 GoalAltitudeFactor applied to time points. */
  goalAltitudeFactor?: number;
}

/**
 * A scored turnpoint reaching — one entry in the resolved sequence.
 *
 * "Reaching" is the CIVL GAP term for when a turnpoint is officially
 * achieved for scoring purposes. The algorithm selects one reaching from
 * potentially many raw crossings per task position.
 */
export interface TurnpointReaching {
  /** Index into XCTask.turnpoints[] */
  taskIndex: number;

  /** Fix index in the IGCFix[] array */
  fixIndex: number;

  /** Reaching time (interpolated crossing time) */
  time: Date;

  /** Latitude at the crossing point */
  latitude: number;

  /** Longitude at the crossing point */
  longitude: number;

  /** Interpolated GNSS altitude at the crossing point (meters) */
  altitude: number;

  /**
   * Why this crossing was selected over other candidates.
   * Designed to be explainable to pilots:
   * - 'last_before_next': SSS rule — last crossing before continuing to next TP
   *   (multi-gate races, time trials and ungated races)
   * - 'first_after_gate': SSS rule for a race with a single start gate — the
   *   first crossing after the gate, whatever came later (S7F 2026 §9.2.4)
   * - 'first_after_previous': Standard rule — first crossing after previous TP reached
   * - 'first_crossing': ESS rule — always first crossing, no re-tries
   * - 'already_inside': Presence rule — the pilot was already inside this
   *   ENTER cylinder when the previous turnpoint was reached (nested or
   *   overlapping cylinders), so it is credited at that same moment with no
   *   crossing
   * - 'already_outside': Presence rule for an EXIT cylinder — the pilot was
   *   already outside it when the previous turnpoint was reached (they tagged
   *   the previous turnpoint beyond this cylinder's boundary), so it is
   *   credited at that same moment with no crossing
   * - 'track_start': No-SSS fallback only — the track began outside the first
   *   turnpoint's cylinder with no crossing, so the first fix anchors the start
   */
  selectionReason: 'last_before_next' | 'first_after_gate' | 'first_after_previous' | 'first_crossing' | 'already_inside' | 'already_outside' | 'track_start';

  /**
   * How many candidate crossings existed for this task position.
   * Helps the UI explain: "3 crossings detected, this one was selected because..."
   */
  candidateCount: number;

  /**
   * True when this reaching was credited by the control zone's tolerance
   * band — §9.1.1 for a cylinder, §9.1.3 for a goal line — rather than a
   * physical crossing of the nominal boundary. Copied from the underlying
   * {@link CylinderCrossing}. Absent for the no-crossing 'track_start'
   * anchor.
   */
  toleranceCredited?: boolean;

  /**
   * Goal-LINE tasks only: this goal reaching was credited by a fix in the
   * control semicircle behind the line, not a line crossing. Copied from
   * the underlying {@link CylinderCrossing} — see it for the rule.
   */
  goalSemicircleCredited?: boolean;
}

// ---------------------------------------------------------------------------
// Distance and progress
// ---------------------------------------------------------------------------

/**
 * Furthest progress past the last reached turnpoint.
 * Used for distance scoring when the pilot doesn't make goal.
 *
 * Per CIVL GAP: flown distance = task distance − shortest remaining
 * distance to goal. This records the tracklog point where that remaining
 * distance was minimized.
 */
export interface BestProgress {
  /** Fix index where minimum remaining distance occurs */
  fixIndex: number;

  /** Time at the best progress point */
  time: Date;

  /** Latitude at the best progress point */
  latitude: number;

  /** Longitude at the best progress point */
  longitude: number;

  /**
   * Shortest remaining distance to goal from this point (meters). For a
   * stopped task with an altitude bonus (§13.4.6) this is the EFFECTIVE
   * remaining distance — geometric distance minus {@link altitudeBonus} —
   * so `flownDistance = taskDistance − distanceToGoal` stays true.
   */
  distanceToGoal: number;

  /**
   * The measured remaining route (§9.3/§7.2): the optimised line from
   * this point through each un-reached control zone to goal — the very
   * geometry {@link distanceToGoal} was summed over, exported so the map
   * draws exactly what the scorer measured. First element is this point.
   * Absent on payloads cached before the field existed; consumers fall
   * back to the task line's tag points.
   */
  remainingRoute?: { lat: number; lon: number }[];

  /**
   * Stopped tasks only (§13.4.6): the altitude-bonus distance credited at
   * this point — glideRatio × (GNSS altitude − goal altitude), clamped to
   * the geometric remaining distance. Absent when no bonus applied.
   */
  altitudeBonus?: number;

  /** Stopped tasks only: GNSS altitude (m) at the best progress point. */
  altitude?: number;

  /**
   * Present only when the exact search ran out of its work budget before it
   * could prove this was the best point (SEC-45). No real flight comes close
   * to the budget; a track that does has an extraordinary number of points
   * about equally far from goal. The point reported is still exact — the
   * remaining distance really measured from a real fix — so the pilot is
   * never over-credited, but a point the search never checked could have
   * had a remaining distance as low as `lowerBound` (metres).
   */
  searchCapped?: { routesMeasured: number; lowerBound: number };
}

/**
 * Per-leg distance breakdown for transparency.
 * One entry per task leg (between consecutive turnpoints in the task).
 */
export interface LegDistance {
  /** Task index of the leg start turnpoint */
  fromTaskIndex: number;

  /** Task index of the leg end turnpoint */
  toTaskIndex: number;

  /** Optimized leg distance in meters (shortest path touching cylinder edges) */
  distance: number;

  /** Whether the pilot completed this leg (reached the toTaskIndex turnpoint) */
  completed: boolean;
}

// ---------------------------------------------------------------------------
// Start gates
// ---------------------------------------------------------------------------

/**
 * The start gate that defined a pilot's official start time in a gated
 * race to goal (FAI S7F §9.2.4.1): the last gate at or before the pilot's
 * start-cylinder crossing. Early starters (§13.3) are anchored to the
 * first gate.
 */
export interface StartGateTaken {
  /** The gate time — the pilot's official start time. */
  time: Date;
  /** Index into the task's sorted gate list (0 = first gate). */
  index: number;
  /** How many gates the task defines. */
  gateCount: number;
}

/**
 * An early start ("jumping the gun", FAI S7F §13.3): the pilot's scored
 * start-cylinder crossing happened before the first start gate opened.
 * How this reshapes the score is sport-specific and decided by the scorer
 * (PG: scored launch→SSS only; HG: penalty or minimum distance) — the
 * sequence result just reports the facts.
 */
export interface EarlyStart {
  /** The scored (last) start-cylinder crossing. */
  crossingTime: Date;
  /** When the first start gate opened. */
  firstGateTime: Date;
  /** How many seconds before the first gate the pilot started. */
  secondsEarly: number;
}

// ---------------------------------------------------------------------------
// Task deadline and launch window
// ---------------------------------------------------------------------------

/**
 * The task deadline as applied to this flight (FAI S7F §9.2, §9.3,
 * §12.1): crossings after the deadline don't count toward the sequence, and
 * a landed-out pilot's best distance is measured only up to it. Present on
 * the result whenever the task defines an enforceable deadline, so the
 * score explanation can state the cutoff and point at any ignored
 * crossings (which remain in {@link TurnpointSequenceResult.crossings}).
 */
export interface TaskDeadlineInfo {
  /** The absolute task deadline, resolved onto the flight's day. */
  time: Date;

  /**
   * Boundary crossings recorded after the deadline — still listed in
   * `crossings` for transparency, but excluded from sequence resolution.
   */
  crossingsAfter: number;

  /**
   * True when the tracklog continues past the deadline. Distance and
   * crossings from that part of the track earn nothing (§12.1); the flag
   * lets the explanation say so without re-scanning the fixes.
   */
  trackContinuesPastDeadline: boolean;
}

/**
 * The launch window's open time as applied to this flight (FAI S7F §9.3,
 * from the task's `takeoff.timeOpen`). A start-cylinder crossing before the
 * window opens proves the pilot was airborne before launching was allowed,
 * so such crossings cannot validate a start. Present whenever the task
 * defines an enforceable window open time.
 */
export interface LaunchWindowInfo {
  /** When the launch window opened, resolved onto the flight's day. */
  openTime: Date;

  /**
   * Start-cylinder crossings before the window opened, excluded from start
   * validation (they remain in `crossings` for transparency).
   */
  droppedStartCrossings: number;
}

// ---------------------------------------------------------------------------
// Stopped task (FAI S7F §13.4)
// ---------------------------------------------------------------------------

/**
 * How a stopped task is applied to one flight's sequence resolution
 * (FAI S7F §13.4). Passed to resolveTurnpointSequence when the task was
 * stopped; the resolver clips the scored flight to the pilot's scored time
 * window (§13.4.4), scores a pilot at/after ESS for their complete flight
 * (§13.4.5), and credits the altitude bonus (§13.4.6).
 */
export interface StopResolutionOptions {
  /** The resolved task stop time (epoch ms) — see resolveTaskStop (§13.4.1). */
  stopTimeMs: number;

  /**
   * This pilot's scored-window end (epoch ms, §13.4.4). Defaults to
   * `stopTimeMs` — the single-start-gate common window. For multi-gate /
   * elapsed-time tasks pass the per-pilot window end from
   * resolveScoredWindowEnds.
   */
  windowEndMs?: number;

  /** §13.4.6 altitude-bonus glide ratio: 5.0 HG, 4.0 PG. */
  glideRatio: number;

  /** Goal altitude (m GNSS) the altitude bonus is measured above. */
  goalAltitude: number;
}

/**
 * How the task stop shaped this flight's scoring (§13.4) — present on the
 * result whenever the task was scored as stopped, so the score explanation
 * can narrate the stop time, the clipped window, and any altitude bonus.
 */
export interface TaskStopInfo {
  /** The task stop time the field was scored against (§13.4.1). */
  stopTime: Date;

  /** This pilot's scored-window end (§13.4.4; equals stopTime for a common window). */
  windowEnd: Date;

  /**
   * True when the pilot reached ESS within their scored window. Since the
   * 2026 edition this is transparency only — §13.4.5 truncates EVERY pilot
   * at the stop; it decides which §13.4.5 case (between ESS and goal) the
   * pilot falls under, never an exemption from the clip.
   */
  essBeforeStop: boolean;

  /**
   * True when the tracklog reaches the scored-window end — the pilot was
   * still flying at the stop, making them eligible for the §13.4.6 altitude
   * bonus (and counted as "still flying" in the §13.4.3 stopped validity).
   */
  flyingAtStop: boolean;

  /**
   * Boundary crossings after the scored-window end, excluded from sequence
   * resolution (they remain in `crossings` for transparency). Crossings
   * already past the task deadline are not double-counted here.
   */
  crossingsAfterStop: number;

  /**
   * §13.4.6 altitude bonus folded into flownDistance (meters); 0 when the
   * pilot landed before the stop, made goal, or the bonus never helped.
   */
  altitudeBonus: number;

  /** GNSS altitude (m) at the scored best point, when a bonus applied. */
  bestPointAltitude?: number;

  /** The glide ratio the bonus used (5.0 HG / 4.0 PG). */
  glideRatio: number;

  /** The goal altitude (m) the bonus was measured above. */
  goalAltitude: number;
}

// ---------------------------------------------------------------------------
// Complete result
// ---------------------------------------------------------------------------

/**
 * Complete result of turnpoint sequence resolution for one flight.
 *
 * Designed for transparency — contains all data needed to explain
 * the scoring decision to the pilot in the UI: raw crossings, resolved
 * sequence with selection reasons, distance breakdown per leg, and
 * speed section timing.
 */
export interface TurnpointSequenceResult {
  /** All raw cylinder crossings detected across all task positions, sorted by time */
  crossings: CylinderCrossing[];

  /**
   * Resolved sequence of turnpoint reachings in task order.
   * Only includes turnpoints that were actually reached.
   * Each entry includes selectionReason explaining why that crossing was chosen.
   */
  sequence: TurnpointReaching[];

  /** The scored start (SSS reaching), or null if pilot never started */
  sssReaching: TurnpointReaching | null;

  /** The ESS reaching, or null if ESS not reached */
  essReaching: TurnpointReaching | null;

  /** True if the pilot completed the entire task (reached goal) */
  madeGoal: boolean;

  /** Index of last reached TP in XCTask.turnpoints[], -1 if none reached */
  lastTurnpointReached: number;

  /** Best progress past last reached TP; null if made goal or never started */
  bestProgress: BestProgress | null;

  // --- Distance scoring ---

  /**
   * Total optimized task distance in meters (from the first turnpoint to
   * goal via cylinder edges). When the first turnpoint is a TAKEOFF, the
   * launch→SSS leg is included; pass a task trimmed to the SSS to exclude
   * it (see taskForDistanceOrigin in gap-scoring).
   */
  taskDistance: number;

  /**
   * Scored flown distance in meters.
   * - Goal pilots: taskDistance
   * - Non-goal: taskDistance - bestProgress.distanceToGoal
   * - No start: 0
   */
  flownDistance: number;

  /**
   * Per-leg distance breakdown. One entry per consecutive turnpoint pair.
   * Shows optimized distance and whether the pilot completed each leg.
   */
  legs: LegDistance[];

  // --- Speed scoring ---

  /**
   * Speed section time in seconds. Null if SSS or ESS not reached.
   *
   * In a gated race to goal (RACE type with start gates) the clock runs
   * from the start gate taken (see {@link startGate}) to the ESS reaching
   * (FAI S7F §9.4) — not from the pilot's actual crossing. For elapsed-time
   * tasks and races without usable gates it is ESS reaching time minus SSS
   * reaching time.
   *
   * Always a whole number of seconds: §9.4 sets one second as the smallest
   * unit of time, so both ends are rounded to the nearest second before the
   * subtraction (see {@link speedSectionClock}). The crossings themselves
   * keep their interpolated precision for everything else.
   */
  speedSectionTime: number | null;

  /**
   * The two whole-second instants {@link speedSectionTime} was measured
   * between (FAI S7F §9.4), as epoch milliseconds: the official start (the
   * gate taken, or the SSS reaching) and the ESS reaching, each rounded to
   * the nearest second. `essMs − startMs` is exactly
   * `speedSectionTime × 1000`, so the report card can print the subtraction
   * as the scorer did it. Present exactly when speedSectionTime is non-null.
   */
  speedSectionClock?: { startMs: number; essMs: number };

  /**
   * Present for gated races when the pilot started: the gate that defined
   * their official start time (§9.2.4.1) — the last gate at or before their
   * crossing, or the first gate for early starters. Absent for elapsed-time
   * tasks, races without gates, and pilots who never started.
   */
  startGate?: StartGateTaken;

  /**
   * Present when the pilot's scored start crossing was before the first
   * start gate (§13.3 "jumping the gun"). The sequence and distances are
   * still resolved from the actual flight; the sport-specific consequences
   * (PG launch→SSS distance, HG penalty) are applied by the scorer.
   */
  earlyStart?: EarlyStart;

  /**
   * How the start was anchored when the task defines no SSS-typed turnpoint
   * (a common task-setting mistake that would otherwise zero every score):
   * - 'first_turnpoint' — crossings of the first turnpoint (usually the
   *   TAKEOFF) acted as the start
   * - 'track_start' — the track began outside the first turnpoint's cylinder
   *   with no crossing (e.g. the logger started after launch), so the first
   *   fix anchored the sequence
   * Absent when the task has an explicit SSS turnpoint.
   */
  startFallback?: 'first_turnpoint' | 'track_start';

  /**
   * Set when the task defines no ESS-typed turnpoint (the other half of the
   * mis-set-task trap): the speed section is taken to end at goal — the last
   * turnpoint — per the usual race-to-goal convention, so speed-section
   * times, time points, and arrival order still exist. Absent when the task
   * has an explicit ESS turnpoint.
   */
  essFallback?: 'last_turnpoint';

  /**
   * Present when the task's goal is an Elevated Goal (S7F 2026 §6.2.3.2):
   * see {@link ElevatedGoalInfo}.
   */
  elevatedGoal?: ElevatedGoalInfo;

  /**
   * Present when the task defines an enforceable goal deadline (§9.2):
   * crossings after it were excluded from the sequence and best-progress
   * distance was measured only up to it. See {@link TaskDeadlineInfo}.
   */
  deadline?: TaskDeadlineInfo;

  /**
   * Present when the task defines an enforceable launch-window open time
   * (§9.3): start crossings before it cannot validate a start. See
   * {@link LaunchWindowInfo}.
   */
  launchWindow?: LaunchWindowInfo;

  /**
   * Present when the task was scored as stopped (§13.4): how the stop
   * shaped this flight — the scored window, the §13.4.5 complete-flight
   * exemption, and any §13.4.6 altitude bonus. See {@link TaskStopInfo}.
   */
  stopInfo?: TaskStopInfo;
}

/**
 * How the CHEAP fix→next-turnpoint measure works. This is no longer the scored measurement: the scored remaining
 * distance is the §9.3 per-fix route optimisation (`optimizeRemainingRoute`
 * in task-optimizer.ts), and these measures serve the candidate-start
 * ranking loop (`approxRemainingFrom`) and the seeding heuristic of the exact
 * search (`computeBestProgress`), both in turnpoint-sequence-path.ts.
 * - 'tag': to the optimizer's tag point on the cylinder — keeps the
 *   remaining route continuous with the onward optimized legs. The default
 *   for an intermediate ENTER turnpoint.
 * - 'edge': to the cylinder's nearest boundary point from outside. Used for
 *   a cylinder goal (no onward leg — the pilot only needs to reach it) and
 *   for the ENTER turnpoint right after a reached EXIT cylinder: the
 *   pilot's outbound bearing through the exit was their own choice, and on
 *   a rotationally symmetric task the tag bearing is arbitrary, so pinning
 *   the return to the tag would under-credit any pilot who flew a
 *   different bearing.
 * - 'exit-boundary': to the cylinder's nearest boundary point from inside
 *   (radius − distance-to-centre) — the next un-reached turnpoint is an
 *   EXIT cylinder the pilot has yet to leave.
 * - 'goal-line': to the nearest point on a LINE goal (S7F §6.2.3.1).
 */
export type NextTPMeasure =
  | { kind: 'tag'; point: { lat: number; lon: number } }
  | { kind: 'edge' }
  | { kind: 'exit-boundary' }
  | { kind: 'goal-line'; line: GoalLine };

// ---------------------------------------------------------------------------
// JSON wire form
// ---------------------------------------------------------------------------

/** {@link CylinderCrossing} as it arrives over JSON — `time` serialized. */
export type CylinderCrossingJSON = Omit<CylinderCrossing, 'time'> & {
  time: string | number;
};

/** {@link TurnpointReaching} as it arrives over JSON — `time` serialized. */
export type TurnpointReachingJSON = Omit<TurnpointReaching, 'time'> & {
  time: string | number;
};

/** {@link BestProgress} as it arrives over JSON — `time` serialized. */
export type BestProgressJSON = Omit<BestProgress, 'time'> & {
  time: string | number;
};

/** {@link StartGateTaken} as it arrives over JSON — `time` serialized. */
export type StartGateTakenJSON = Omit<StartGateTaken, 'time'> & {
  time: string | number;
};

/** {@link EarlyStart} as it arrives over JSON — `Date`s serialized. */
export type EarlyStartJSON = Omit<EarlyStart, 'crossingTime' | 'firstGateTime'> & {
  crossingTime: string | number;
  firstGateTime: string | number;
};

/** {@link TaskDeadlineInfo} as it arrives over JSON — `time` serialized. */
export type TaskDeadlineInfoJSON = Omit<TaskDeadlineInfo, 'time'> & {
  time: string | number;
};

/** {@link LaunchWindowInfo} as it arrives over JSON — `openTime` serialized. */
export type LaunchWindowInfoJSON = Omit<LaunchWindowInfo, 'openTime'> & {
  openTime: string | number;
};

/** {@link TaskStopInfo} as it arrives over JSON — `Date`s serialized. */
export type TaskStopInfoJSON = Omit<TaskStopInfo, 'stopTime' | 'windowEnd'> & {
  stopTime: string | number;
  windowEnd: string | number;
};

/**
 * {@link TurnpointSequenceResult} as it arrives over JSON. `Date` fields
 * serialize to ISO strings (JSON.stringify's default) or epoch milliseconds;
 * {@link reviveTurnpointSequenceResult} turns either back into `Date`s.
 * This is the wire format of the competition API's per-pilot analysis
 * endpoint, which feeds the score-details explanation.
 */
export interface TurnpointSequenceResultJSON
  extends Omit<
    TurnpointSequenceResult,
    'crossings' | 'sequence' | 'sssReaching' | 'essReaching' | 'bestProgress'
    | 'startGate' | 'earlyStart' | 'deadline' | 'launchWindow' | 'stopInfo'
  > {
  crossings: CylinderCrossingJSON[];
  sequence: TurnpointReachingJSON[];
  sssReaching: TurnpointReachingJSON | null;
  essReaching: TurnpointReachingJSON | null;
  bestProgress: BestProgressJSON | null;
  startGate?: StartGateTakenJSON;
  earlyStart?: EarlyStartJSON;
  deadline?: TaskDeadlineInfoJSON;
  launchWindow?: LaunchWindowInfoJSON;
  stopInfo?: TaskStopInfoJSON;
}
