/**
 * Turnpoint Sequence Resolution
 *
 * Implements the CIVL GAP turnpoint sequence algorithm: given a competition
 * task and a GPS tracklog, finds the valid sequence of turnpoint crossings
 * that represents the pilot's scored flight.
 *
 * The algorithm is designed for transparency — all raw crossings, selection
 * reasons, and distance breakdowns are returned so the scoring decision can
 * be explained to pilots in the UI.
 *
 * The crossing detection lives in ./turnpoint-sequence-crossings, the
 * candidate-path/best-progress helpers in ./turnpoint-sequence-path, and the
 * shared data types/constants in ./turnpoint-sequence-types; this module
 * resolves the scored sequence and revives it from JSON, and re-exports the
 * vocabulary so the public API and existing imports are unchanged.
 *
 * @see /docs/event-detection/turnpoint-sequence-algorithms-research.md
 * @see FAI Sporting Code Section 7F (CIVL GAP)
 */

import type { XCTask } from './xctsk-parser';
import { fixAltitude, type IGCFix } from './igc-parser';
import { detectLandingIndex } from './takeoff-landing-detector';
import { DEFAULT_THRESHOLDS } from './thresholds';
import { ellipsoidDistance, isInsideCylinder } from './geo';
import { getSSSIndex, getEffectiveSSSIndex, getESSIndex, getEffectiveESSIndex, getGoalIndex } from './xctsk-parser';
import { effectiveAltitudeLimits, goalAltitudeFactor, resolveElevatedGoal, withinAltitudeLimits } from './elevated-goal';
import {
  calculateOptimizedTaskLine,
  computeTurnpointDirections,
  type TurnpointDirection,
} from './task-optimizer';
import {
  computeGoalLine,
  goalZoneRadius,
  isInGoalSemicircle,
  type GoalLine,
} from './goal-line';
import {
  resolveStartGates,
  resolveTimeTrialGate,
  gateIndexForCrossing,
  resolveTaskDeadline,
  resolveLaunchWindowOpen,
} from './time-gates';
import {
  outerDetectionRadius,
  innerDetectionRadius,
  detectCylinderCrossings,
} from './turnpoint-sequence-crossings';
import {
  buildForwardPath,
  qualifyingCrossings,
  buildRemainingPath,
  approxRemainingFrom,
  computeBestProgress,
} from './turnpoint-sequence-path';
import type {
  CylinderCrossing,
  TurnpointReaching,
  BestProgress,
  LegDistance,
  StartGateTaken,
  EarlyStart,
  TaskDeadlineInfo,
  LaunchWindowInfo,
  StopResolutionOptions,
  TaskStopInfo,
  TurnpointSequenceResult,
  TurnpointSequenceResultJSON,
  NextTPMeasure,
  ElevatedGoalInfo,
} from './turnpoint-sequence-types';

export { MIN_CYLINDER_TOLERANCE_M } from './turnpoint-sequence-types';
export type {
  ElevatedGoalInfo,
  CylinderCrossing,
  TurnpointReaching,
  BestProgress,
  LegDistance,
  StartGateTaken,
  EarlyStart,
  TaskDeadlineInfo,
  LaunchWindowInfo,
  StopResolutionOptions,
  TaskStopInfo,
  TurnpointSequenceResult,
  CylinderCrossingJSON,
  TurnpointReachingJSON,
  BestProgressJSON,
  StartGateTakenJSON,
  EarlyStartJSON,
  TaskDeadlineInfoJSON,
  LaunchWindowInfoJSON,
  TaskStopInfoJSON,
  TurnpointSequenceResultJSON,
} from './turnpoint-sequence-types';
export { detectCylinderCrossings } from './turnpoint-sequence-crossings';

/**
 * Resolve the turnpoint sequence for a flight against a competition task.
 *
 * Algorithm (per CIVL GAP / Section 7F):
 * 1. Detect all cylinder crossings per task position
 * 2. Enforce the task deadline (§9.2): crossings after the goal deadline
 *    are excluded from sequence resolution (and best-progress distance is
 *    measured only up to the deadline, §12.1); the full crossing list is
 *    still returned so ignored crossings can be explained
 * 3. Enforce the launch window's open time (§9.3): SSS crossings before
 *    takeoff.timeOpen prove the pilot was airborne before launching was
 *    allowed and cannot validate a start
 * 4. For gated races and gated time trials: drop SSS crossings before the
 *    first start gate (§9.2, §6.3.2 — a start can't validate before the gate
 *    opens); when every crossing is pre-gate, or no later one leads to a
 *    turnpoint, resolve from them anyway and report earlyStart
 * 5. For SSS in a race with a single start gate: the first crossing after
 *    the gate (§9.2.4 — no re-start); otherwise the last valid crossing
 *    before continuing to next TP
 * 6. For other TPs (ESS and goal included): use first valid crossing after
 *    previous TP reached — outward for an EXIT cylinder (one the route
 *    arrives at from inside, see computeTurnpointDirections) — or, when the
 *    pilot is already on the required side of the boundary at the previous
 *    reaching (nested/overlapping cylinders), credit it at that same moment
 *    (presence-based reaching, §9)
 * 7. For ESS: always first crossing (no re-tries)
 * 8. For multi-gate races, time trials and ungated races: iterate SSS
 *    crossings, keep best path (most TPs reached, then most flown distance,
 *    then latest SSS)
 * 9. Race: snap the start time to the last gate ≤ crossing (§9.2.4.1) and
 *    time the speed section from the gate (§9.4). Time trial: the start time
 *    is the pilot's own crossing
 * 10. Compute optimized leg distances and flown distance
 *
 * @param task - The competition task definition
 * @param fixes - The pilot's GPS tracklog
 * @param options - Optional stopped-task context (FAI S7F 2026 §13.4): when
 *   `options.stop` is set the scored flight is clipped to the pilot's
 *   scored time window (§13.4.4/§13.4.5 — nothing after the stop earns
 *   points, for anyone), and a pilot still flying at the window end earns
 *   the §13.4.6 altitude bonus at their stop-time position. The result then
 *   carries {@link TaskStopInfo} for transparency.
 * @returns Complete sequence result with scoring data and explanations
 */
export function resolveTurnpointSequence(
  task: XCTask,
  fixes: IGCFix[],
  options?: { stop?: StopResolutionOptions | null },
): TurnpointSequenceResult {
  const stop = options?.stop ?? null;
  if (!stop) return resolveSequenceOnce(task, fixes, null);

  const windowEndMs = stop.windowEndMs ?? stop.stopTimeMs;
  const bonusOpts = { glideRatio: stop.glideRatio, goalAltitude: stop.goalAltitude };
  const flyingAtStop = isFlyingAtStop(fixes, windowEndMs);

  let result: TurnpointSequenceResult;
  let bonusApplied = false;
  let clipped = false;
  if (!flyingAtStop) {
    // Landed before the window end: nothing to clip, no altitude bonus.
    result = resolveSequenceOnce(task, fixes, null);
  } else {
    // §13.4.5 (2026): EVERY pilot is scored only up to the window end —
    // there is no longer an exemption for pilots at/after ESS. Crossings
    // after it can't count, distance is measured only up to it, and the
    // §13.4.6 bonus is taken at the stop-time position.
    result = resolveSequenceOnce(task, fixes, { windowEndMs, altitudeBonus: bonusOpts });
    bonusApplied = true;
    clipped = true;
  }
  // Transparency only (the report card says which case a pilot was in):
  // whether ESS had been reached within the scored window.
  const essBeforeStop = result.essReaching !== null &&
    result.essReaching.time.getTime() <= windowEndMs;

  // Crossings excluded by the stop clip (those already past the task
  // deadline are the deadline's, not the stop's).
  const deadlineMs = result.deadline ? result.deadline.time.getTime() : null;
  const crossingsAfterStop = clipped
    ? result.crossings.filter(c => {
        const t = c.time.getTime();
        return t > windowEndMs && (deadlineMs === null || t <= deadlineMs);
      }).length
    : 0;

  const stopInfo: TaskStopInfo = {
    stopTime: new Date(stop.stopTimeMs),
    windowEnd: new Date(windowEndMs),
    essBeforeStop,
    flyingAtStop,
    crossingsAfterStop,
    altitudeBonus: bonusApplied ? (result.bestProgress?.altitudeBonus ?? 0) : 0,
    ...(bonusApplied && result.bestProgress?.altitude !== undefined
      ? { bestPointAltitude: result.bestProgress.altitude }
      : {}),
    glideRatio: stop.glideRatio,
    goalAltitude: stop.goalAltitude,
  };
  return { ...result, stopInfo };
}

/**
 * "Still flying at the stop" (§13.4.3, §13.4.6): the pilot had not landed by
 * the scored-window end. Where the tracklog ends is not enough — a logger
 * left running on the ground reaches the window end too, and the §13.4.6
 * bonus is height above GOAL, not above the landing field, so a pilot landed
 * on a hillside above goal would collect a large bonus (and drop out of the
 * landed-before-stop count stopped-task validity uses). So the landing is
 * detected from the track itself: flying at the stop means the track reaches
 * the window end AND the last sustained flight indication is at or after it.
 * A track that is still airborne at its final fixes (the detector puts the
 * landing on one of the last two) is judged by where it ends, as before.
 */
function isFlyingAtStop(fixes: IGCFix[], windowEndMs: number): boolean {
  if (fixes.length === 0 || fixes[fixes.length - 1].time < windowEndMs) {
    return false;
  }
  const landingIdx = detectLandingIndex(fixes, DEFAULT_THRESHOLDS);
  if (landingIdx === null || landingIdx >= fixes.length - 2) return true;
  return fixes[landingIdx].time >= windowEndMs;
}

/**
 * The clip a stopped task places on one flight's resolution: crossings
 * after `windowEndMs` are excluded and best-progress stops scanning there
 * (null = no clip, used for the §13.4.5 complete-flight case); when
 * `altitudeBonus` is set the best-progress scan credits the §13.4.6 bonus.
 */
interface StopClip {
  windowEndMs: number | null;
  altitudeBonus: { glideRatio: number; goalAltitude: number } | null;
}

/**
 * One resolution pass — the stop-unaware algorithm (see the public wrapper).
 *
 * The body is the pipeline the algorithm summary on
 * {@link resolveTurnpointSequence} sets out. Each phase is one of the private
 * steps below it, which carries the FAI citation for the rule it applies.
 */
/**
 * Round an instant to the nearest whole second, as epoch milliseconds. FAI
 * S7F §9.4: "The smallest unit for time measurement is one second." Applied
 * to each end of the speed section rather than to their difference, so the
 * time is exactly the subtraction of the two clock readings a reader sees.
 */
export function toWholeSecondMs(ms: number): number {
  return Math.round(ms / 1000) * 1000;
}

function resolveSequenceOnce(
  task: XCTask,
  fixes: IGCFix[],
  stopClip: StopClip | null,
): TurnpointSequenceResult {
  const geometry = computeTaskGeometry(task);
  const anchors = resolveTaskAnchors(task);
  const { directions, segmentDistances, taskDistance } = geometry;
  const allCrossings = detectCylinderCrossings(task, fixes, directions);

  // Build legs with default completed = false
  const legs: LegDistance[] = segmentDistances.map((dist, i) => ({
    fromTaskIndex: i,
    toTaskIndex: i + 1,
    distance: dist,
    completed: false,
  }));

  const startedInsideTP = resolveTrackStartInside(task, fixes, geometry, anchors);
  const allSSSCrossings = collectStartCrossings(allCrossings, anchors);
  const timing = resolveTimingWindow({ task, fixes, anchors, allSSSCrossings, stopClip });
  const { gates, timeTrialGateMs, deadlineMs, clipMs } = timing;

  // The crossings the sequence may be built from: everything at or before
  // the scored-flight end. The full list (allCrossings) is still returned
  // for transparency — the explanation shows ignored crossings with the
  // reason. Dropping only the time-sorted tail never corrupts the
  // inside/outside state the presence-based reaching logic derives from
  // earlier crossings.
  const scoredCrossings = clipMs === null
    ? allCrossings
    : allCrossings.filter(c => c.time.getTime() <= clipMs);
  const deadlineInfo = describeTaskDeadline(deadlineMs, allCrossings, fixes);
  const crossingsByTP = groupCrossingsByTurnpoint(scoredCrossings);
  const qualifyingByTP = qualifyingCrossings(crossingsByTP, geometry.directions);

  const { sssCrossings, preGateCrossings, launchWindowInfo, startSelectionReason } = resolveStartCrossings({
    task, fixes, anchors, allSSSCrossings, timing,
  });

  const startFallback = anchors.sssIsFallback
    ? (startSelectionReason === 'track_start' ? 'track_start' as const : 'first_turnpoint' as const)
    : undefined;

  // The optional transparency fields both return shapes share — spread so an
  // absent field stays absent (not undefined-valued) in the JSON payload.
  const optionalFields = {
    ...(startFallback ? { startFallback } : {}),
    ...(anchors.essIsFallback ? { essFallback: 'last_turnpoint' as const } : {}),
    ...(deadlineInfo ? { deadline: deadlineInfo } : {}),
    ...(launchWindowInfo ? { launchWindow: launchWindowInfo } : {}),
    ...(anchors.elevatedGoal ? { elevatedGoal: anchors.elevatedGoal } : {}),
  };

  if (sssCrossings.length === 0) {
    return {
      crossings: allCrossings,
      sequence: [],
      sssReaching: null,
      essReaching: null,
      madeGoal: false,
      lastTurnpointReached: -1,
      bestProgress: null,
      taskDistance,
      flownDistance: 0,
      legs,
      speedSectionTime: null,
      ...optionalFields,
    };
  }

  const scan: ProgressScan = {
    task,
    fixes,
    geometry,
    goalIdx: anchors.goalIdx,
    nextMeasureFor: nextTPMeasurer(geometry, anchors),
    clipMs,
    altitudeBonus: stopClip?.altitudeBonus ?? null,
  };

  // A race with a single start gate has no re-start: "a control zone's
  // validation time is always the first crossing time after the start gate
  // time" (S7F 2026 §9.2.4). The best-path search is the multi-gate and
  // time-trial rule, and here it would let a later crossing — a pilot who
  // went back into the cylinder and out again — replace the first one,
  // moving the reported start and the leading window that opens at it
  // (§12.3.1). The first crossing never reaches fewer turnpoints than a
  // later one: every later reaching is the first after the one before it.
  const singleGateMs = gates?.length === 1 ? gates[0] : null;
  let sequence = singleGateMs !== null && sssCrossings[0].time.getTime() >= singleGateMs
    ? buildForwardPath({
        sssCrossing: sssCrossings[0], crossingsByTP, qualifyingByTP,
        sssIdx: anchors.sssIdx, essIdx: anchors.essIdx, goalIdx: anchors.goalIdx,
        startedInsideTP, directions: geometry.directions, altitudeLimits: geometry.altitudeLimits,
        startSelectionReason: 'first_after_gate',
      })
    : chooseBestSequence({
        sssCrossings, crossingsByTP, qualifyingByTP, anchors, geometry,
        startedInsideTP, startSelectionReason, scan,
      });
  // A crossing after the gate that leads nowhere — on an out-and-return,
  // the pilot flying back INTO the start cylinder on the way to goal — is
  // not where they "continued to fly through the remainder of the task"
  // (§6.3). Since every crossing counts whatever its direction (§6.2.1), it
  // must not displace a pre-gate start the pilot actually raced from: that
  // start resolves as an early one (§13.3), as it would with no later
  // crossing at all.
  if (sequence.length <= 1 && preGateCrossings.length > 0) {
    const early = chooseBestSequence({
      sssCrossings: preGateCrossings, crossingsByTP, qualifyingByTP, anchors, geometry,
      startedInsideTP, startSelectionReason, scan,
    });
    if (early.length > sequence.length) sequence = early;
  }
  const reachedTaskIndices = new Set(sequence.map(r => r.taskIndex));

  // Mark completed legs
  for (const leg of legs) {
    leg.completed = reachedTaskIndices.has(leg.toTaskIndex);
  }

  // Extract SSS and ESS reachings
  const sssReaching = sequence.find(r => r.taskIndex === anchors.sssIdx) ?? null;
  const essReaching = sequence.find(r => r.taskIndex === anchors.essIdx) ?? null;

  const madeGoal = sequence.length > 0 &&
    sequence[sequence.length - 1].taskIndex === anchors.goalIdx;

  const lastTurnpointReached = sequence.length > 0
    ? sequence[sequence.length - 1].taskIndex
    : -1;

  // Flown distance, with the best-progress fix a non-goal pilot is measured to
  const { bestProgress, flownDistance } = measureSequenceDistance(scan, sequence);

  // A race snaps the start to a gate (§9.2.4.1). A time trial times each
  // pilot from their own crossing, so only a crossing before its gate — a
  // failed start (§13.3) — takes the gate, exactly as an early racer does.
  const gateTaken = !sssReaching
    ? null
    : gates
      ? snapToStartGate(gates, sssReaching)
      : timeTrialGateMs !== null && sssReaching.time.getTime() < timeTrialGateMs
        ? snapToStartGate([timeTrialGateMs], sssReaching)
        : null;
  const startGate = gateTaken?.startGate;
  const earlyStart = gateTaken?.earlyStart;

  // Speed section time: from the start gate taken when the race has gates
  // (§9.4), otherwise from the pilot's actual crossing (elapsed time). §9.4
  // makes one second the smallest unit, so each end is rounded to the
  // nearest second first (issue #586).
  let speedSectionTime: number | null = null;
  let speedSectionClock: { startMs: number; essMs: number } | undefined;
  if (sssReaching && essReaching) {
    const startMs = toWholeSecondMs(
      startGate ? startGate.time.getTime() : sssReaching.time.getTime(),
    );
    const essMs = toWholeSecondMs(essReaching.time.getTime());
    speedSectionTime = (essMs - startMs) / 1000;
    speedSectionClock = { startMs, essMs };
  }

  // §13.1: a goal pilot under an Elevated Goal keeps GoalAltitudeFactor of
  // their time points, by the altitude of the goal reaching. Every crossing
  // validates goal (§9.2.3.2) — only the points depend on the altitude.
  const goalReaching = madeGoal ? sequence[sequence.length - 1] : null;
  const elevatedGoalInfo = anchors.elevatedGoal
    ? goalReaching
      ? {
          ...anchors.elevatedGoal,
          crossingAltitude: goalReaching.altitude,
          goalAltitudeFactor: goalAltitudeFactor(goalReaching.altitude, anchors.elevatedGoal),
        }
      : anchors.elevatedGoal
    : undefined;

  return {
    crossings: allCrossings,
    sequence,
    sssReaching,
    essReaching,
    madeGoal,
    lastTurnpointReached,
    bestProgress,
    taskDistance,
    flownDistance,
    legs,
    speedSectionTime,
    ...(speedSectionClock ? { speedSectionClock } : {}),
    ...(startGate ? { startGate } : {}),
    ...(earlyStart ? { earlyStart } : {}),
    ...optionalFields,
    ...(elevatedGoalInfo ? { elevatedGoal: elevatedGoalInfo } : {}),
  };
}

// ---------------------------------------------------------------------------
// The pipeline's steps. Each is private to this module and pure in its
// inputs; the FAI citation for a step lives with the step.
// ---------------------------------------------------------------------------

/**
 * The task's fixed geometry — the same for every pilot, computed once per
 * resolution pass.
 */
interface TaskGeometry {
  /** The optimized task line: one optimal tag point per turnpoint. */
  optimizedLine: { lat: number; lon: number }[];
  /** Per task index: the direction a crossing must have to count. */
  directions: TurnpointDirection[];
  /** segmentDistances[i] = optimized distance from task TP[i] to TP[i+1]. */
  segmentDistances: number[];
  /** The optimized task distance — the sum of the segments. */
  taskDistance: number;
  /** Per task index: the §6.2.1 altitude limits, or null for none. */
  altitudeLimits: Array<{ lower: number; upper: number } | null>;
}

/**
 * Optimized task line (one tag point per turnpoint), computed once. The
 * tag points feed best-progress's cheap measure (candidate-start
 * ranking and the exact search's seed — the scored remaining distance is
 * the §9.3 per-fix route optimisation). It also determines each
 * turnpoint's crossing direction: a cylinder containing the previous tag
 * point is an EXIT cylinder, reached by flying out of it.
 */
function computeTaskGeometry(task: XCTask): TaskGeometry {
  const optimizedLine = calculateOptimizedTaskLine(task);
  const directions = computeTurnpointDirections(task, optimizedLine);
  const segmentDistances: number[] = [];
  for (let i = 1; i < optimizedLine.length; i++) {
    segmentDistances.push(ellipsoidDistance(
      optimizedLine[i - 1].lat, optimizedLine[i - 1].lon,
      optimizedLine[i].lat, optimizedLine[i].lon,
    ));
  }
  const taskDistance = segmentDistances.reduce((sum, d) => sum + d, 0);
  const altitudeLimits = task.turnpoints.map((_, i) => effectiveAltitudeLimits(task, i));
  return { optimizedLine, directions, segmentDistances, taskDistance, altitudeLimits };
}

/** Where the scored flight starts and ends on the route. */
interface TaskAnchors {
  sssIdx: number;
  /** The first turnpoint is standing in for a start the task never declared. */
  sssIsFallback: boolean;
  essIdx: number;
  /** Goal is standing in for an end of speed section the task never declared. */
  essIsFallback: boolean;
  goalIdx: number;
  /**
   * Non-null when the task ends at a goal LINE (S7F §6.2.3.1): reaching
   * (§9.2.3) and remaining-distance for the goal position use line geometry.
   */
  goalLine: GoalLine | null;
  /** The task's Elevated Goal (§6.2.3.2), or null; see ElevatedGoalInfo. */
  elevatedGoal: ElevatedGoalInfo | null;
}

function resolveTaskAnchors(task: XCTask): TaskAnchors {
  // Tasks are supposed to mark one turnpoint as SSS, but hand-built tasks
  // often omit it. Without a start anchor every pilot would score zero, so
  // when the SSS is missing the first turnpoint (usually the take-off) acts
  // as the start — see getEffectiveSSSIndex.
  const explicitSSSIdx = getSSSIndex(task);
  const sssIdx = getEffectiveSSSIndex(task);
  const sssIsFallback = explicitSSSIdx < 0 && sssIdx >= 0;
  // Same idea for the ESS: when missing, the speed section ends at goal —
  // otherwise time/arrival/leading points exist that no pilot can earn and
  // every goal pilot ties on distance alone. See getEffectiveESSIndex.
  const explicitESSIdx = getESSIndex(task);
  const essIdx = getEffectiveESSIndex(task);
  // An Elevated Goal is the ESS by rule (§6.2.3.2), not by fallback.
  const elevatedGoal = resolveElevatedGoal(task);
  const essIsFallback = explicitESSIdx < 0 && essIdx >= 0 && !elevatedGoal;
  const goalIdx = getGoalIndex(task);
  const goalLine = computeGoalLine(task);
  return {
    sssIdx, sssIsFallback, essIdx, essIsFallback, goalIdx, goalLine,
    elevatedGoal: elevatedGoal
      ? {
          ...elevatedGoal,
          ...(explicitESSIdx >= 0 && explicitESSIdx !== goalIdx
            ? { replacedEssIndex: explicitESSIdx }
            : {}),
        }
      : null,
  };
}

/**
 * Where the track began relative to each cylinder's detection edge.
 *
 * Feeds the presence-based reaching check in buildForwardPath for the
 * cylinder-never-crossed case (e.g. a goal cylinder so large the whole
 * flight stays inside it). The edge matches crossing detection: outer for
 * ENTER cylinders, inner for EXIT cylinders — so the state machine and
 * the track-start state always agree on which side of the band a fix is.
 */
function resolveTrackStartInside(
  task: XCTask,
  fixes: IGCFix[],
  { directions }: TaskGeometry,
  { goalIdx, goalLine }: TaskAnchors,
): boolean[] {
  return task.turnpoints.map((tp, tpIdx) => {
    if (fixes.length === 0) return false;
    // A LINE goal has no interior; "inside" is the control semicircle, taken
    // at the same §9.2.3/§9.1.1 band radius crossing detection uses.
    if (goalLine && tpIdx === goalIdx) {
      return isInGoalSemicircle(
        goalLine, fixes[0].latitude, fixes[0].longitude,
        goalZoneRadius(goalLine),
      );
    }
    const edge = directions[tpIdx] === 'exit'
      ? innerDetectionRadius(tp.radius)
      : outerDetectionRadius(tp.radius);
    return ellipsoidDistance(
      fixes[0].latitude, fixes[0].longitude,
      tp.waypoint.lat, tp.waypoint.lon,
    ) <= edge;
  });
}

/**
 * Every crossing of the start cylinder, in either direction. S7F 2026 §6.2.1:
 * "The direction in which such a crossing occurs is irrelevant … pilots are
 * not bound to those indications" — a task's declared `sss.direction` only
 * explains the intended route, so it never discards a start. (The start is
 * still the LAST crossing before continuing, §6.3.1.)
 */
function collectStartCrossings(
  allCrossings: CylinderCrossing[],
  { sssIdx }: TaskAnchors,
): CylinderCrossing[] {
  // A start crossing outside the start's altitude limits (§9.2.1) is not a
  // start at all — it validates nothing, so it opens no sequence.
  return sssIdx >= 0
    ? allCrossings.filter(c => c.taskIndex === sssIdx && !c.altitudeRejected)
    : [];
}

/** The times that bound one pilot's scored flight. */
interface TimingWindow {
  /** Sorted absolute start-gate times (§6.3.1/§9.2); null when ungated. */
  gates: number[] | null;
  /** A time trial's start gate (§6.3.2); null for a race or when undeclared. */
  timeTrialGateMs: number | null;
  /** When the start opens: the first race gate or the time-trial gate. */
  startOpenMs: number | null;
  /** The goal deadline (§9.2); null when there is none or it is mis-set. */
  deadlineMs: number | null;
  /** The launch window's open time (§9.3); null when it doesn't apply. */
  windowOpenMs: number | null;
  /** The scored-flight end: the deadline and a stop's window end, whichever is first. */
  clipMs: number | null;
}

interface TimingWindowParams {
  task: XCTask;
  fixes: IGCFix[];
  anchors: TaskAnchors;
  /** Every SSS crossing, either direction, in time order. */
  allSSSCrossings: CylinderCrossing[];
  stopClip: StopClip | null;
}

function resolveTimingWindow(params: TimingWindowParams): TimingWindow {
  const { task, fixes, anchors, allSSSCrossings, stopClip } = params;
  const { sssIsFallback } = anchors;

  // Start gates (RACE tasks, §6.3.1/§9.2; a time trial's single gate,
  // §6.3.2): resolved before the timing clips below — the deadline's mis-set
  // guard compares against the start's opening.
  // The reference instant (any SSS crossing, else the first fix) only
  // places the gates' time-of-day on the right calendar day. Gates describe
  // the configured start cylinder, so they don't apply in fallback-start
  // mode.
  const gateReferenceMs = allSSSCrossings.length > 0
    ? allSSSCrossings[0].time.getTime()
    : (fixes.length > 0 ? fixes[0].time : null);
  const gates = !sssIsFallback && gateReferenceMs !== null
    ? resolveStartGates(task, gateReferenceMs)
    : null;
  const timeTrialGateMs = !sssIsFallback && gateReferenceMs !== null
    ? resolveTimeTrialGate(task, gateReferenceMs)
    : null;
  const startOpenMs = gates ? gates[0] : timeTrialGateMs;

  // Task deadline (§9.2): crossings after the goal deadline cannot count,
  // and best-progress distance is measured only up to it (§9.3, §13.2).
  // Resolved near the END of the flight — the deadline bounds the end of
  // the scoring window. A deadline at or before the first start gate is a
  // task-setting mistake (nobody could score anything) and is ignored, in
  // the same spirit as the SSS/ESS fallbacks for mis-set tasks.
  let deadlineMs = fixes.length > 0
    ? resolveTaskDeadline(task, fixes[fixes.length - 1].time)
    : null;
  if (deadlineMs !== null && startOpenMs !== null && deadlineMs <= startOpenMs) deadlineMs = null;

  // Launch window open (§9.3, takeoff.timeOpen): a start crossing before
  // the window opens proves the pilot was airborne before launching was
  // allowed, so it cannot validate a start. Like gates, the window
  // describes the configured task, so it doesn't apply in fallback-start
  // mode; an open time at/after the deadline or after the first gate is a
  // task-setting mistake and is ignored.
  let windowOpenMs = !sssIsFallback && fixes.length > 0
    ? resolveLaunchWindowOpen(task, fixes[0].time)
    : null;
  if (windowOpenMs !== null && deadlineMs !== null && windowOpenMs >= deadlineMs) {
    windowOpenMs = null;
  }
  if (windowOpenMs !== null && startOpenMs !== null && windowOpenMs > startOpenMs) {
    windowOpenMs = null;
  }

  // The scored-flight end: the task deadline and — for a stopped task — the
  // pilot's scored-window end (§13.4.4), whichever comes first. Crossings
  // after it can't count and best-progress distance stops there.
  const stopEndMs = stopClip?.windowEndMs ?? null;
  const clipMs = deadlineMs === null
    ? stopEndMs
    : stopEndMs === null
      ? deadlineMs
      : Math.min(deadlineMs, stopEndMs);

  return { gates, timeTrialGateMs, startOpenMs, deadlineMs, windowOpenMs, clipMs };
}

/**
 * The deadline as the explanation reports it (§9.2): how many crossings it
 * ignored, and whether the pilot kept flying past it. Counted over ALL
 * crossings, not the scored ones — the ignored crossings are the finding.
 */
function describeTaskDeadline(
  deadlineMs: number | null,
  allCrossings: CylinderCrossing[],
  fixes: IGCFix[],
): TaskDeadlineInfo | undefined {
  if (deadlineMs === null) return undefined;
  const crossingsAfter = allCrossings.reduce(
    (n, c) => n + (c.time.getTime() > deadlineMs ? 1 : 0), 0,
  );
  return {
    time: new Date(deadlineMs),
    crossingsAfter,
    trackContinuesPastDeadline:
      fixes.length > 0 && fixes[fixes.length - 1].time > deadlineMs,
  };
}

/** Group scored crossings by taskIndex, each list left in time order. */
function groupCrossingsByTurnpoint(
  scoredCrossings: CylinderCrossing[],
): Map<number, CylinderCrossing[]> {
  const crossingsByTP = new Map<number, CylinderCrossing[]>();
  for (const crossing of scoredCrossings) {
    const arr = crossingsByTP.get(crossing.taskIndex);
    if (arr) {
      arr.push(crossing);
    } else {
      crossingsByTP.set(crossing.taskIndex, [crossing]);
    }
  }
  return crossingsByTP;
}

interface StartCrossingsParams {
  task: XCTask;
  fixes: IGCFix[];
  anchors: TaskAnchors;
  allSSSCrossings: CylinderCrossing[];
  timing: TimingWindow;
}

interface StartCrossings {
  /** The start crossings a sequence may be built from, in time order. */
  sssCrossings: CylinderCrossing[];
  /**
   * Pre-gate crossings set aside because a crossing after the gate exists
   * (empty when none were set aside). The caller falls back to them only
   * when no post-gate crossing leads anywhere.
   */
  preGateCrossings: CylinderCrossing[];
  launchWindowInfo: LaunchWindowInfo | undefined;
  /** How the chosen start reaching is explained on the report card. */
  startSelectionReason: TurnpointReaching['selectionReason'];
}

/**
 * Start validation order: deadline clip (the caller's), launch-window open,
 * then gates (a race's first gate, or a time trial's gate). Pre-window
 * crossings are dropped
 * outright (§9.3 — launching before the window has no scored-with-penalty
 * provision); pre-gate crossings are used only when EVERY crossing is
 * pre-gate, the §13.3 "jumped the gun" case (HG scores the complete flight
 * with a penalty; the PG launch→SSS clamp happens in the scorer) with
 * earlyStart reporting the facts — or when no post-gate crossing leads
 * anywhere (the caller's fallback, via `preGateCrossings`).
 */
function resolveStartCrossings(params: StartCrossingsParams): StartCrossings {
  const { task, fixes, anchors, allSSSCrossings, timing } = params;
  const { sssIdx, sssIsFallback } = anchors;
  const { startOpenMs, windowOpenMs, clipMs } = timing;

  let sssCrossings = clipMs === null
    ? allSSSCrossings
    : allSSSCrossings.filter(c => c.time.getTime() <= clipMs);
  let droppedStartCrossings = 0;
  if (windowOpenMs !== null) {
    const beforeCount = sssCrossings.length;
    sssCrossings = sssCrossings.filter(c => c.time.getTime() >= windowOpenMs);
    droppedStartCrossings = beforeCount - sssCrossings.length;
  }
  const launchWindowInfo: LaunchWindowInfo | undefined = windowOpenMs !== null
    ? { openTime: new Date(windowOpenMs), droppedStartCrossings }
    : undefined;
  let preGateCrossings: CylinderCrossing[] = [];
  if (startOpenMs !== null && sssCrossings.length > 0) {
    const legal = sssCrossings.filter(c => c.time.getTime() >= startOpenMs);
    if (legal.length > 0) {
      preGateCrossings = sssCrossings.filter(c => c.time.getTime() < startOpenMs);
      sssCrossings = legal;
    }
  }

  // Fallback start with no crossings: if the track began outside the first
  // turnpoint's cylinder (e.g. the logger started after launch) there is no
  // boundary to cross, so the first fix anchors the sequence — mirroring
  // open-distance scoring's take-off origin. A track that began inside and
  // never crossed out means the pilot never left launch: no start.
  let startSelectionReason: TurnpointReaching['selectionReason'] = 'last_before_next';
  if (sssIsFallback && sssCrossings.length === 0 && fixes.length > 0) {
    const startTP = task.turnpoints[sssIdx];
    const first = fixes[0];
    const startedInside = isInsideCylinder(
      first.latitude, first.longitude,
      startTP.waypoint.lat, startTP.waypoint.lon, startTP.radius,
    );
    // With altitude limits (§9.2.1) the stand-in crossing is held to them
    // like any other: a first fix outside them starts nothing.
    const limits = effectiveAltitudeLimits(task, sssIdx);
    const withinLimits = !limits || withinAltitudeLimits(fixAltitude(first), limits);
    if (!startedInside && withinLimits) {
      sssCrossings = [{
        taskIndex: sssIdx,
        fixIndex: 0,
        time: new Date(first.time),
        latitude: first.latitude,
        longitude: first.longitude,
        altitude: fixAltitude(first),
        direction: 'exit',
        distanceToCenter: ellipsoidDistance(
          first.latitude, first.longitude,
          startTP.waypoint.lat, startTP.waypoint.lon,
        ),
        toleranceCredited: false,
      }];
      startSelectionReason = 'track_start';
    }
  }

  return { sssCrossings, preGateCrossings, launchWindowInfo, startSelectionReason };
}

/**
 * How best-progress's cheap measure takes the fix→next-turnpoint
 * distance for a pilot whose last reached turnpoint is lastReachedIdx —
 * see NextTPMeasure (the scored measurement is the §9.3 per-fix route
 * optimisation; this ranks candidate starts and seeds the exact search).
 * The nearest-edge rule after an exit cylinder applies only to INFERRED
 * exit turnpoints, not the declared-EXIT start: after a normal exit start
 * the onward route is asymmetric and well-determined, so the tag point is
 * the better approximation there.
 */
function nextTPMeasurer(
  { directions, optimizedLine }: TaskGeometry,
  { sssIdx, goalIdx, goalLine }: TaskAnchors,
): (lastReachedIdx: number) => NextTPMeasure {
  return (lastReachedIdx: number): NextTPMeasure => {
    const nextIdx = lastReachedIdx + 1;
    if (directions[nextIdx] === 'exit') return { kind: 'exit-boundary' };
    if (nextIdx >= goalIdx) {
      return goalLine ? { kind: 'goal-line', line: goalLine } : { kind: 'edge' };
    }
    if (directions[lastReachedIdx] === 'exit' && lastReachedIdx !== sssIdx) {
      return { kind: 'edge' };
    }
    return { kind: 'tag', point: optimizedLine[nextIdx] };
  };
}

/**
 * Everything the flown-distance measurement depends on, fixed for the whole
 * pass — so the candidate loop and the final answer measure identically.
 */
interface ProgressScan {
  task: XCTask;
  fixes: IGCFix[];
  geometry: TaskGeometry;
  goalIdx: number;
  nextMeasureFor: (lastReachedIdx: number) => NextTPMeasure;
  /** The scored-flight end (§12.1, §13.4.4): the scan stops there. */
  clipMs: number | null;
  /** The §13.4.6 stopped-task altitude bonus; null when none applies. */
  altitudeBonus: { glideRatio: number; goalAltitude: number } | null;
}

/**
 * How far along the task a resolved sequence flew.
 *
 * A goal pilot flew the whole task. Anyone who reached at least one
 * turnpoint is credited to their best progress — the scanned fix with the
 * least remaining distance to goal — and gets that fix returned for the
 * explanation. A pilot with no reaching flew no scored distance.
 *
 * This is the measurement that scores, the §9.3 per-fix shortest-path
 * optimisation ({@link computeBestProgress}). Candidate starts are ranked
 * against each other by {@link approxFlownDistances} instead.
 */
function measureSequenceDistance(
  scan: ProgressScan,
  sequence: TurnpointReaching[],
): { bestProgress: BestProgress | null; flownDistance: number } {
  const { task, fixes, geometry, goalIdx, nextMeasureFor, clipMs, altitudeBonus } = scan;
  const madeGoal = sequence.length > 0 &&
    sequence[sequence.length - 1].taskIndex === goalIdx;
  if (madeGoal) return { bestProgress: null, flownDistance: geometry.taskDistance };
  if (sequence.length === 0) return { bestProgress: null, flownDistance: 0 };

  const lastReaching = sequence[sequence.length - 1];
  const { remainingTPs, remainingLegDistances } =
    buildRemainingPath(task, lastReaching.taskIndex, geometry.segmentDistances);
  const bestProgress = computeBestProgress({
    task,
    lastReachedIndex: lastReaching.taskIndex,
    fixes,
    lastReachingTime: lastReaching.time.getTime(),
    remainingTPs,
    remainingLegDistances,
    nextMeasure: nextMeasureFor(lastReaching.taskIndex),
    deadlineMs: clipMs,
    altitudeBonus,
  });
  return {
    bestProgress,
    flownDistance: bestProgress
      ? geometry.taskDistance - bestProgress.distanceToGoal
      : 0,
  };
}

/**
 * How far along the task each candidate sequence flew, by the cheap tag/edge
 * measure: for ranking candidate start choices against each other, where
 * hundreds of exact optimisations per pilot would buy nothing (candidates
 * differ by whole turnpoints, not metres). The fixes are measured once per
 * turnpoint last reached, however many candidates share it.
 *
 * @param earliestMs - The earliest candidate's start.
 */
function approxFlownDistances(
  scan: ProgressScan,
  earliestMs: number,
): (sequence: TurnpointReaching[]) => number {
  const { task, fixes, geometry, goalIdx, nextMeasureFor, clipMs, altitudeBonus } = scan;
  const remainingAfter = new Map<number, (lastReachingMs: number) => number | null>();
  return (sequence) => {
    const { taskIndex, time } = sequence[sequence.length - 1];
    if (taskIndex === goalIdx) return geometry.taskDistance;
    let remainingFrom = remainingAfter.get(taskIndex);
    if (!remainingFrom) {
      remainingFrom = approxRemainingFrom({
        ...buildRemainingPath(task, taskIndex, geometry.segmentDistances),
        fixes,
        earliestMs,
        nextMeasure: nextMeasureFor(taskIndex),
        deadlineMs: clipMs,
        altitudeBonus,
      });
      remainingAfter.set(taskIndex, remainingFrom);
    }
    const remaining = remainingFrom(time.getTime());
    return remaining === null ? 0 : geometry.taskDistance - remaining;
  };
}

interface BestSequenceParams {
  /** Non-empty: the caller returns the no-start result before getting here. */
  sssCrossings: CylinderCrossing[];
  crossingsByTP: Map<number, CylinderCrossing[]>;
  qualifyingByTP: Map<number, CylinderCrossing[]>;
  anchors: TaskAnchors;
  geometry: TaskGeometry;
  startedInsideTP: boolean[];
  startSelectionReason: TurnpointReaching['selectionReason'];
  scan: ProgressScan;
}

/**
 * For multi-gate races, time trials and ungated races (a single-gate race
 * takes its first crossing after the gate instead, §9.2.4): iterate the SSS
 * crossings, try each,
 * and keep the best path — most TPs reached, then most flown distance, then
 * latest SSS (step 8 of the algorithm on {@link resolveTurnpointSequence}).
 */
function chooseBestSequence(params: BestSequenceParams): TurnpointReaching[] {
  const {
    sssCrossings, crossingsByTP, qualifyingByTP, anchors, geometry,
    startedInsideTP, startSelectionReason, scan,
  } = params;
  const { sssIdx, essIdx, goalIdx } = anchors;

  // Iterate SSS crossings backwards, try each, keep best path
  let bestSequence: TurnpointReaching[] | null = null;
  let bestTPs = 0;
  let bestFlownDist = 0;
  let bestSSSTime = 0;
  // Ranking only — the winner is re-measured with the exact §9.3 measurement
  // by the caller (measureSequenceDistance).
  const flownDistanceOf = approxFlownDistances(scan, sssCrossings[0].time.getTime());

  for (let i = sssCrossings.length - 1; i >= 0; i--) {
    const sssCrossing = sssCrossings[i];
    const candidateSequence = buildForwardPath({
      sssCrossing, crossingsByTP, qualifyingByTP, sssIdx, essIdx, goalIdx,
      startedInsideTP, directions: geometry.directions, altitudeLimits: geometry.altitudeLimits, startSelectionReason,
    });

    const tpsReached = candidateSequence.length;
    const candidateFlownDist = flownDistanceOf(candidateSequence);
    const candidateSSSTime = sssCrossing.time.getTime();

    // Compare: most TPs → most distance → latest SSS
    const isBetter =
      tpsReached > bestTPs ||
      (tpsReached === bestTPs && candidateFlownDist > bestFlownDist) ||
      (tpsReached === bestTPs && candidateFlownDist === bestFlownDist && candidateSSSTime > bestSSSTime);

    if (!bestSequence || isBetter) {
      bestSequence = candidateSequence;
      bestTPs = tpsReached;
      bestFlownDist = candidateFlownDist;
      bestSSSTime = candidateSSSTime;
    }
  }

  return bestSequence!;
}

/**
 * Start-gate snapping (§9.2.4.1): the pilot's official start time is the
 * last gate at or before their crossing; a crossing after the last gate
 * takes the last gate; an early starter is anchored to the first gate.
 */
function snapToStartGate(
  gates: number[],
  sssReaching: TurnpointReaching,
): { startGate: StartGateTaken; earlyStart?: EarlyStart } {
  const crossingMs = sssReaching.time.getTime();
  const gateIdx = gateIndexForCrossing(gates, crossingMs);
  if (gateIdx < 0) {
    return {
      startGate: { time: new Date(gates[0]), index: 0, gateCount: gates.length },
      earlyStart: {
        crossingTime: sssReaching.time,
        firstGateTime: new Date(gates[0]),
        secondsEarly: (gates[0] - crossingMs) / 1000,
      },
    };
  }
  return {
    startGate: { time: new Date(gates[gateIdx]), index: gateIdx, gateCount: gates.length },
  };
}

/** Revive a JSON-round-tripped {@link TurnpointSequenceResult}. */
export function reviveTurnpointSequenceResult(
  raw: TurnpointSequenceResultJSON,
): TurnpointSequenceResult {
  const revive = <T extends { time: string | number }>(
    v: T,
  ): Omit<T, 'time'> & { time: Date } => ({ ...v, time: new Date(v.time) });
  const { startGate, earlyStart, deadline, launchWindow, stopInfo, ...rest } = raw;
  return {
    ...rest,
    crossings: raw.crossings.map(revive),
    sequence: raw.sequence.map(revive),
    sssReaching: raw.sssReaching ? revive(raw.sssReaching) : null,
    essReaching: raw.essReaching ? revive(raw.essReaching) : null,
    bestProgress: raw.bestProgress ? revive(raw.bestProgress) : null,
    ...(startGate ? { startGate: revive(startGate) } : {}),
    ...(earlyStart
      ? {
          earlyStart: {
            ...earlyStart,
            crossingTime: new Date(earlyStart.crossingTime),
            firstGateTime: new Date(earlyStart.firstGateTime),
          },
        }
      : {}),
    ...(deadline ? { deadline: revive(deadline) } : {}),
    ...(launchWindow
      ? {
          launchWindow: {
            ...launchWindow,
            openTime: new Date(launchWindow.openTime),
          },
        }
      : {}),
    ...(stopInfo
      ? {
          stopInfo: {
            ...stopInfo,
            stopTime: new Date(stopInfo.stopTime),
            windowEnd: new Date(stopInfo.windowEnd),
          },
        }
      : {}),
  };
}
