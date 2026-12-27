/**
 * Forward-path construction and best-progress measurement.
 *
 * Given the raw crossings, builds a candidate turnpoint-reaching sequence for
 * a start crossing and measures a landed-out pilot's furthest progress toward
 * goal. The resolver tries these per start crossing and keeps the best.
 */

import type { XCTask } from './xctsk-parser';
import { fixAltitude, type IGCFix } from './igc-parser';
import { chordLowerBound, ecefOnEllipsoid, ellipsoidDistance, type EcefPoint } from './geo';
import {
  computeTurnpointDirections,
  optimizeRemainingRoute,
  type TurnpointDirection,
} from './task-optimizer';
import { computeGoalLine, distanceToGoalLine } from './goal-line';
import { withinAltitudeLimits } from './elevated-goal';
import type {
  CylinderCrossing,
  TurnpointReaching,
  BestProgress,
  NextTPMeasure,
} from './turnpoint-sequence-types';

/**
 * Build a forward path from an SSS crossing through subsequent turnpoints.
 *
 * Reaching a turnpoint is presence-based (FAI S7F §9 / FS semantics), on the
 * side of the boundary the turnpoint's direction requires: an ENTER cylinder
 * needs the pilot inside it at or after the previous reaching, an EXIT
 * cylinder (one the route arrives at from inside — see
 * {@link computeTurnpointDirections}) needs them outside it. For each TP
 * after SSS that means either the first qualifying boundary crossing
 * at/after the previous reaching time, or — when the pilot is already on
 * the required side at that moment — the previous reaching moment itself.
 *
 * @param startedInsideTP - Per task index: whether the track's FIRST fix lay
 *   inside that cylinder's detection edge (outer for ENTER cylinders, inner
 *   for EXIT). Only consulted for a cylinder with no crossing before the
 *   previous reaching (the pilot's inside/outside state never toggled, so it
 *   is the state at track start).
 * @param directions - Per task index: the required crossing direction
 *   ({@link computeTurnpointDirections}).
 */
interface BuildForwardPathParams {
  sssCrossing: CylinderCrossing;
  crossingsByTP: Map<number, CylinderCrossing[]>;
  /** Of those, the ones that can reach their turnpoint ({@link qualifyingCrossings}). */
  qualifyingByTP: Map<number, CylinderCrossing[]>;
  sssIdx: number;
  essIdx: number;
  goalIdx: number;
  startedInsideTP: boolean[];
  directions: TurnpointDirection[];
  /** Per task index: the §6.2.1 altitude limits, or null for none
   * ({@link effectiveAltitudeLimits}). Omitted = no turnpoint has any. */
  altitudeLimits?: ReadonlyArray<{ lower: number; upper: number } | null>;
  startSelectionReason?: TurnpointReaching['selectionReason'];
}

/**
 * One {@link TurnpointReaching}, anchored at a position (a crossing, or the
 * previous reaching for the presence-based case). Spelled once so the three
 * construction sites below cannot drift: `goalSemicircleCredited` is written
 * only when true, so the JSON payload stays absent otherwise.
 */
function reachingAt(
  taskIndex: number,
  at: Pick<TurnpointReaching, 'fixIndex' | 'time' | 'latitude' | 'longitude' | 'altitude'>,
  selectionReason: TurnpointReaching['selectionReason'],
  candidateCount: number,
  flags: { toleranceCredited: boolean; goalSemicircleCredited?: boolean },
): TurnpointReaching {
  return {
    taskIndex,
    fixIndex: at.fixIndex,
    time: at.time,
    latitude: at.latitude,
    longitude: at.longitude,
    altitude: at.altitude,
    selectionReason,
    candidateCount,
    toleranceCredited: flags.toleranceCredited,
    ...(flags.goalSemicircleCredited ? { goalSemicircleCredited: true } : {}),
  };
}

/**
 * The first position in a time-ordered list at or after an instant, or the
 * list's length when there is none. A binary search: the ranking of candidate
 * starts asks once per candidate.
 */
function firstAtOrAfter<T>(items: readonly T[], ms: number, timeOf: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timeOf(items[mid]) < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const crossingTime = (crossing: CylinderCrossing): number => crossing.time.getTime();
const fixTime = (fix: IGCFix): number => fix.time;

/**
 * The crossings of each turnpoint that can reach it: within its altitude
 * limits (§9.2.1) and, for an EXIT cylinder, outward. Still in time order.
 */
export function qualifyingCrossings(
  crossingsByTP: Map<number, CylinderCrossing[]>,
  directions: TurnpointDirection[],
): Map<number, CylinderCrossing[]> {
  return new Map([...crossingsByTP].map(([tpIdx, crossings]) => [
    tpIdx,
    crossings.filter(c =>
      !c.altitudeRejected && (directions[tpIdx] !== 'exit' || c.direction === 'exit')),
  ]));
}

export function buildForwardPath(params: BuildForwardPathParams): TurnpointReaching[] {
  const {
    sssCrossing,
    crossingsByTP,
    qualifyingByTP,
    sssIdx,
    essIdx,
    goalIdx,
    startedInsideTP,
    directions,
    altitudeLimits,
    startSelectionReason = 'last_before_next',
  } = params;
  const sequence: TurnpointReaching[] = [];
  const altitudeOutOfLimits = (tpIdx: number, altitude: number): boolean => {
    const limits = altitudeLimits?.[tpIdx];
    return limits != null && !withinAltitudeLimits(altitude, limits);
  };

  // Add SSS reaching
  sequence.push(reachingAt(
    sssCrossing.taskIndex,
    sssCrossing,
    startSelectionReason,
    crossingsByTP.get(sssIdx)?.length ?? 0,
    { toleranceCredited: sssCrossing.toleranceCredited },
  ));

  let prevReachingTime = sssCrossing.time.getTime();

  // For each subsequent task position
  for (let tpIdx = sssIdx + 1; tpIdx <= goalIdx; tpIdx++) {
    const tpCrossings = crossingsByTP.get(tpIdx) ?? [];
    const isESS = tpIdx === essIdx;
    const isExit = directions[tpIdx] === 'exit';

    // Presence-based reaching: if the pilot is already on the required side
    // of this cylinder's boundary at the moment the previous turnpoint is
    // reached, the turnpoint is reached at that same moment — no boundary
    // crossing required. For an ENTER cylinder the required side is inside:
    // the nested-cylinder case (e.g. a small final TP inside a big ESS/goal
    // ring), where the only crossing of the big cylinder happens BEFORE the
    // nested TP is tagged, and a pilot who then flies to goal without ever
    // exiting would otherwise be scored landed-out. For an EXIT cylinder the
    // required side is outside: a pilot who tagged the previous turnpoint
    // beyond this cylinder's boundary has already satisfied it. Crossings
    // toggle the pilot's inside/outside state, so the state at the previous
    // reaching is given by the last crossing strictly before it — or, when
    // no crossing precedes it, by where the track began. A crossing exactly
    // AT the previous reaching time is left to the crossing search below, so
    // the identical co-located ESS/goal cylinder keeps its 'first_crossing'
    // reaching from the shared boundary crossing.
    const nextCrossing = firstAtOrAfter(tpCrossings, prevReachingTime, crossingTime);
    const lastCrossingBefore = nextCrossing > 0 ? tpCrossings[nextCrossing - 1] : null;
    const insideAtPrevReaching = lastCrossingBefore
      ? lastCrossingBefore.direction === 'enter'
      : startedInsideTP[tpIdx];
    // With altitude limits (§9.2.1), being on the right side is not enough:
    // the reaching inherits the previous one's moment AND altitude, which
    // must lie within this turnpoint's limits too.
    const prevAltitude = sequence[sequence.length - 1].altitude;
    const satisfiedAtPrevReaching = (isExit
      ? !insideAtPrevReaching
      : insideAtPrevReaching) && !altitudeOutOfLimits(tpIdx, prevAltitude);

    if (satisfiedAtPrevReaching) {
      const prev = sequence[sequence.length - 1];
      sequence.push(reachingAt(
        tpIdx,
        prev,
        isExit ? 'already_outside' : 'already_inside',
        tpCrossings.length,
        {
          toleranceCredited: lastCrossingBefore?.toleranceCredited ?? false,
          goalSemicircleCredited: lastCrossingBefore?.goalSemicircleCredited,
        },
      ));
      continue; // reached at the same moment — prevReachingTime unchanged
    }

    // Find first qualifying crossing at or after the previous reaching time.
    // For an EXIT cylinder only outward crossings qualify — the pilot is
    // inside and must leave; an ENTER cylinder accepts the first crossing
    // (the pilot is outside, so it is necessarily inward).
    //
    // The comparison is >= (not >) so a turnpoint co-located with the
    // previous one is credited from the same physical boundary crossing.
    // The common case is the speed section ending at goal: ESS and goal are
    // the *same* cylinder (same centre and radius), so a single entry emits
    // two crossings — one per task index — carrying the identical
    // interpolated timestamp. A strict > would drop the goal crossing and
    // report a pilot who reached ESS as "landed out". A genuinely tighter
    // co-located cylinder still produces a strictly-later crossing (you
    // reach the wider ring first), so >= never over-credits: it only
    // rescues the identical-cylinder case.
    const qualifying = qualifyingByTP.get(tpIdx) ?? [];
    const nextQualifying = firstAtOrAfter(qualifying, prevReachingTime, crossingTime);
    const validCrossing = nextQualifying < qualifying.length ? qualifying[nextQualifying] : null;

    if (!validCrossing) {
      break; // Pilot didn't reach this TP
    }

    sequence.push(reachingAt(
      validCrossing.taskIndex,
      validCrossing,
      isESS ? 'first_crossing' : 'first_after_previous',
      tpCrossings.length,
      {
        toleranceCredited: validCrossing.toleranceCredited,
        goalSemicircleCredited: validCrossing.goalSemicircleCredited,
      },
    ));

    prevReachingTime = validCrossing.time.getTime();
  }

  return sequence;
}

/**
 * Build the list of remaining turnpoints and inter-TP leg distances
 * from the last reached task index to goal.
 */
export function buildRemainingPath(
  task: XCTask,
  lastReachedIndex: number,
  segmentDistances: number[],
): { remainingTPs: Array<{ lat: number; lon: number; radius: number }>; remainingLegDistances: number[] } {
  const remainingTPs: Array<{ lat: number; lon: number; radius: number }> = [];
  for (let i = lastReachedIndex + 1; i < task.turnpoints.length; i++) {
    const tp = task.turnpoints[i];
    remainingTPs.push({ lat: tp.waypoint.lat, lon: tp.waypoint.lon, radius: tp.radius });
  }

  // Leg distances between consecutive remaining TPs
  // segmentDistances[i] = optimized distance from task TP[i] to TP[i+1]
  // We need distances from TP[lastReachedIndex+1] to TP[lastReachedIndex+2], etc.
  const remainingLegDistances: number[] = [];
  for (let i = lastReachedIndex + 1; i < task.turnpoints.length - 1; i++) {
    remainingLegDistances.push(segmentDistances[i]);
  }

  return { remainingTPs, remainingLegDistances };
}

/**
 * How close to the true minimum the 'exact' best-progress search is
 * guaranteed to land (metres). Published competition distances carry 10 m
 * resolution and the tag-point approximation this search replaced erred by
 * 60–400 m, so 5 m is far inside both; a non-zero tolerance is what lets
 * the search skip a thermal's worth of near-identical fixes instead of
 * optimising every one of them.
 */
const BEST_PROGRESS_TOLERANCE_M = 5;

/**
 * The exact search's work budget (SEC-45). Pruning only rules out a fix
 * that is CLOSE to one already measured, so a track that keeps finding new
 * points about as far from goal as its best — a long contour-hugging
 * wander — forces a route optimisation per fix and a prune scan per fix
 * over everything measured so far. Uncapped, 60,000 such fixes (what the
 * 2 MiB upload limit admits) took 147 s, and the search runs server-side on
 * every upload, anonymous ones included.
 *
 * Two meters, both deterministic so a score never depends on the machine:
 *
 * - ROUTE units: each route optimisation costs max(16, n²) units, n being
 *   the number of zones still to fly — its cost grows about with n², from
 *   ~60 µs at 2 zones to ~6.5 ms at 49. That holds the worst case near or
 *   below a second at any route length the API admits.
 * - Prune COMPARISONS: one per measured fix scanned for each candidate.
 *
 * Over the 5,220 tracks of the bundled comps and the archive, the most any
 * landed-out flight used was ~6,000 route units (239 optimisations, 5 zones
 * to go) and 693,390 comparisons — the budgets sit at 16× and 28× that. A
 * search that exhausts either keeps its best point so far and says so
 * ({@link BestProgress.searchCapped}).
 */
const SEARCH_ROUTE_UNITS = 100_000;
const SEARCH_COMPARISONS = 20_000_000;

/**
 * Compute best progress for a non-goal pilot, the §9.3 measurement.
 *
 * Scans all fixes after the last reaching time and finds the one with the
 * minimum remaining distance to goal: "for every remaining track point, the
 * shortest distance to goal is calculated using the method described in
 * section 6.4.1" — a fresh shortest-path optimisation of the route
 * {point(fix), un-reached control zones…, goal}
 * ({@link optimizeRemainingRoute}), NOT the distance to a tag point frozen by
 * the launch-anchored task line. That cheaper measure ranks candidate starts
 * ({@link approxRemainingFrom}) and seeds this search.
 *
 * It is a small branch-and-bound, not a per-fix sweep: the approx measure
 * seeds the incumbent; a per-fix LOWER bound — the larger
 * of (edge distance to the next zone + the sum of centre-to-centre-minus-
 * radii minimums between remaining zones) and the straight edge distance
 * to goal, no path can beat either — prunes; evaluated fixes prune their
 * neighbours by the Lipschitz property (remaining distance between two
 * positions can differ by at most their separation). Fixes are evaluated
 * in ascending-bound order until no bound can improve the incumbent by
 * more than {@link BEST_PROGRESS_TOLERANCE_M}, or until the search's work
 * budget runs out ({@link SEARCH_ROUTE_UNITS}) — which no real flight comes
 * near, and which the result then records.
 *
 * @param task - The scoring task (already trimmed for the distance origin).
 * @param lastReachedIndex - Index of the last turnpoint reached.
 * @param remainingTPs - Turnpoints from lastReached+1 to goal (inclusive),
 *   each with lat/lon/radius (used by the heuristic and the bound).
 * @param remainingLegDistances - Optimized distances between consecutive
 *   remaining TPs (heuristic only).
 * @param nextMeasure - The cheap fix→next-turnpoint measure used by the
 *   seeding heuristic (see {@link NextTPMeasure}).
 * @param deadlineMs - The task deadline (FAI S7F §12.1): best distance is
 *   measured up until the pilot landed or the deadline, whichever comes
 *   first — fixes after it are not scanned. Null when the task has none.
 *   For a stopped task the caller folds the scored-window end (§13.4.4)
 *   into this same clip.
 * @param altitudeBonus - Stopped tasks only (S7F 2026 §13.4.6): credit the
 *   pilot's position at the task stop time — the LAST scanned fix, since
 *   the caller folds the scored-window end into `deadlineMs` — a bonus
 *   distance of glideRatio × (GNSS altitude − goalAltitude), clamped to the
 *   geometric remaining distance there, and pick the best EFFECTIVE
 *   remaining distance ("if the Bonus Distance exceeds the pilot's best
 *   distance up to Task Stop Time, it is used"). Earlier fixes never carry
 *   a bonus — the 2026 edition computes it only for the position at stop,
 *   "disregarding any better distances achieved previously". Null when no
 *   bonus applies (task not stopped, or the pilot landed before the stop).
 */
interface BestProgressParams {
  task: XCTask;
  lastReachedIndex: number;
  fixes: IGCFix[];
  lastReachingTime: number;
  remainingTPs: Array<{ lat: number; lon: number; radius: number }>;
  remainingLegDistances: number[];
  nextMeasure: NextTPMeasure;
  deadlineMs: number | null;
  altitudeBonus?: { glideRatio: number; goalAltitude: number } | null;
}

/**
 * The cheap measure of how far a fix has still to fly to the next zone, and
 * the lower bound on it. For every kind except 'tag' they are one number:
 * 'tag' alone aims at the frozen tag point, while its lower bound is the
 * nearest-edge distance.
 */
function boundToNext(
  fix: IGCFix,
  nextTP: { lat: number; lon: number; radius: number },
  nextMeasure: NextTPMeasure,
): number {
  if (nextMeasure.kind === 'goal-line') {
    return distanceToGoalLine(nextMeasure.line, fix.latitude, fix.longitude);
  }
  const dCentre = ellipsoidDistance(fix.latitude, fix.longitude, nextTP.lat, nextTP.lon);
  return nextMeasure.kind === 'exit-boundary'
    ? Math.max(0, nextTP.radius - dCentre)
    : Math.max(0, dCentre - nextTP.radius);
}

function distanceToTag(fix: IGCFix, point: { lat: number; lon: number }): number {
  return ellipsoidDistance(fix.latitude, fix.longitude, point.lat, point.lon);
}

/**
 * The cheap tag/edge measure of the remaining distance (the pre-§9.3
 * behaviour: fix→next turnpoint by {@link NextTPMeasure}, plus the task
 * line's frozen legs), for the resolver's candidate-start RANKING loop. Many
 * candidate sequences each need a comparable distance there, and a
 * few-hundred-metre approximation cannot realistically reorder candidates
 * whose distances differ by whole turnpoints.
 *
 * Returns a function: the least remaining distance over the fixes at or after
 * an instant, or null when no fix is. The candidates differ only in that
 * instant, so the least value from each fix on is worked out once, backwards,
 * and a candidate costs one search.
 *
 * @param earliestMs - No instant asked for is before this one.
 */
export function approxRemainingFrom(
  params: Omit<
    BestProgressParams,
    'task' | 'lastReachedIndex' | 'lastReachingTime'
  > & { earliestMs: number },
): (lastReachingMs: number) => number | null {
  const {
    fixes, earliestMs, remainingTPs, remainingLegDistances,
    nextMeasure, deadlineMs, altitudeBonus = null,
  } = params;
  let interTPDistance = 0;
  for (const d of remainingLegDistances) interTPDistance += d;
  const nextTP = remainingTPs[0];

  const begin = firstAtOrAfter(fixes, earliestMs, fixTime);
  // §12.1: flying after the task deadline earns no further distance.
  let end = begin;
  while (end < fixes.length && !(deadlineMs !== null && fixes[end].time > deadlineMs)) end++;

  const leastFrom = new Float64Array(end - begin);
  let least = Infinity;
  for (let i = end - 1; i >= begin; i--) {
    const fix = fixes[i];
    const geometric = interTPDistance + (nextMeasure.kind === 'tag'
      ? distanceToTag(fix, nextMeasure.point)
      : boundToNext(fix, nextTP, nextMeasure));
    // §13.4.6: only the position at the stop, the last fix scanned, carries one.
    const bonus = altitudeBonus && i === end - 1
      ? Math.min(geometric, bonusDistance(fix, altitudeBonus))
      : 0;
    least = Math.min(least, geometric - bonus);
    leastFrom[i - begin] = least;
  }

  return (lastReachingMs) => {
    const i = firstAtOrAfter(fixes, lastReachingMs, fixTime);
    return i < end ? leastFrom[i - begin] : null;
  };
}

/** The §13.4.6 bonus distance at a fix, before it is held to the distance left. */
function bonusDistance(
  fix: IGCFix,
  bonus: { glideRatio: number; goalAltitude: number },
): number {
  return bonus.glideRatio * Math.max(0, fixAltitude(fix) - bonus.goalAltitude);
}

export function computeBestProgress(params: BestProgressParams): BestProgress | null {
  const {
    task,
    lastReachedIndex,
    fixes,
    lastReachingTime,
    remainingTPs,
    remainingLegDistances,
    nextMeasure,
    deadlineMs,
    altitudeBonus = null,
  } = params;
  // Sum of optimised leg distances between remaining TPs (heuristic term).
  let interTPDistance = 0;
  for (const d of remainingLegDistances) {
    interTPDistance += d;
  }
  // Lower-bound term: no path visiting the remaining zones in order can
  // have an inter-zone leg shorter than centre distance minus both radii.
  let minInterZone = 0;
  for (let i = 0; i + 1 < remainingTPs.length; i++) {
    const a = remainingTPs[i];
    const b = remainingTPs[i + 1];
    minInterZone += Math.max(
      0,
      ellipsoidDistance(a.lat, a.lon, b.lat, b.lon) - a.radius - b.radius,
    );
  }
  // Straight-to-goal lower bound pieces: the goal zone's
  // centre/radius, or its LINE geometry.
  const goalTP = remainingTPs[remainingTPs.length - 1];
  const goalLine =
    nextMeasure.kind === 'goal-line' ? nextMeasure.line : computeGoalLine(task);

  const nextTP = remainingTPs[0];

  // §13.4.6 (2026): the altitude bonus belongs ONLY to the pilot's position
  // at the task stop time — the last eligible fix, since the caller folds
  // the scored-window end into deadlineMs. Find that index first so the
  // per-fix cap can be zero everywhere else.
  let lastEligibleIndex = -1;
  if (altitudeBonus) {
    for (let i = 0; i < fixes.length; i++) {
      const t = fixes[i].time;
      if (t < lastReachingTime) continue;
      if (deadlineMs !== null && t > deadlineMs) break;
      lastEligibleIndex = i;
    }
  }
  const capFor = (fix: IGCFix, index: number): number =>
    altitudeBonus && index === lastEligibleIndex ? bonusDistance(fix, altitudeBonus) : 0;

  // Pass 1 — cheap scan: the approx value for every eligible fix, whose
  // least one seeds the incumbent, plus the lower bound used for pruning.
  interface Candidate { index: number; lb: number }
  const candidates: Candidate[] = [];
  let seed: { index: number; value: number } | null = null;
  for (let i = 0; i < fixes.length; i++) {
    const fix = fixes[i];
    // Strictly BEFORE the reaching is excluded; a fix exactly AT the
    // reaching moment is the pilot's position when the turnpoint was
    // completed, and measuring the remaining task from there is valid. The
    // distinction only bites when a crossing interpolates exactly onto a
    // fix — e.g. a fix landing precisely on a cylinder's nominal radius.
    if (fix.time < lastReachingTime) continue;
    // §12.1: flying after the task deadline earns no further distance.
    // (For a stopped task the caller folds the §13.4.4 window end in here.)
    if (deadlineMs !== null && fix.time > deadlineMs) break;

    const lbNext = boundToNext(fix, nextTP, nextMeasure);
    const heuristicNext =
      nextMeasure.kind === 'tag' ? distanceToTag(fix, nextMeasure.point) : lbNext;
    const cap = capFor(fix, i);
    const geometric = heuristicNext + interTPDistance;
    const heuristic = geometric - Math.min(geometric, cap);
    if (!seed || heuristic < seed.value) seed = { index: i, value: heuristic };

    const lbGoal = goalLine
      ? distanceToGoalLine(goalLine, fix.latitude, fix.longitude)
      : Math.max(
          0,
          ellipsoidDistance(fix.latitude, fix.longitude, goalTP.lat, goalTP.lon) - goalTP.radius,
        );
    const lb = Math.max(0, Math.max(lbNext + minInterZone, lbGoal) - cap);
    candidates.push({ index: i, lb });
  }
  if (!seed) return null;

  // Exact effective remaining distance at one fix.
  const exactAt = (i: number): {
    eff: number; geom: number; bonus: number; line: { lat: number; lon: number }[];
  } => {
    const fix = fixes[i];
    const route = optimizeRemainingRoute(task, lastReachedIndex, {
      lat: fix.latitude,
      lon: fix.longitude,
    });
    // remainingTPs is non-empty here, so a route always exists.
    const geometric = route ? route.distance : 0;
    const bonus = altitudeBonus ? Math.min(geometric, capFor(fix, i)) : 0;
    return { eff: geometric - bonus, geom: geometric, bonus, line: route ? route.line : [] };
  };

  // Pass 2 — seed the incumbent with the approx argmin, then evaluate
  // candidates in ascending lower-bound order until no remaining bound can
  // improve the incumbent by more than the tolerance. Each evaluated fix
  // also prunes later ones by the Lipschitz property: the GEOMETRIC
  // remaining distance between two positions differs by at most their
  // separation, so eff(fix) ≥ geom(evaluated) − separation − cap(fix).
  // Ties go to the earliest fix, matching the previous scan.
  //
  // Each prune comparison first takes the straight-line chord between the
  // two fixes, which can never exceed their geodesic separation: when the
  // chord alone puts the fix out of reach, the Vincenty call could not
  // have ruled it out either, so it is skipped. The margin covers float
  // rounding and the Andoyer-Lambert fallback's 2 ppm, so every decision is
  // the one the full comparison makes.
  //
  // The work is metered (SEARCH_ROUTE_UNITS, SEARCH_COMPARISONS). Out of
  // budget, the search stops at the next candidate and keeps its best so
  // far. Candidates run in ascending lower-bound order and every pruned fix
  // was within TOL of the incumbent, so no fix it never examined can be
  // closer to goal than that candidate's bound.
  const TOL = BEST_PROGRESS_TOLERANCE_M;
  const routeCost = Math.max(16, remainingTPs.length * remainingTPs.length);
  const maxRoutes = Math.max(1, Math.floor(SEARCH_ROUTE_UNITS / routeCost));
  let routes = 1;
  let comparisons = 0;
  let capped: { routesMeasured: number; lowerBound: number } | null = null;

  let best = { index: seed.index, ...exactAt(seed.index) };
  const evaluated: Array<{ lat: number; lon: number; geom: number; ecef: EcefPoint }> = [
    {
      lat: fixes[seed.index].latitude,
      lon: fixes[seed.index].longitude,
      geom: best.geom,
      ecef: ecefOnEllipsoid(fixes[seed.index].latitude, fixes[seed.index].longitude),
    },
  ];
  candidates.sort((a, b) => a.lb - b.lb);
  search: for (const c of candidates) {
    if (c.lb >= best.eff - TOL) break;
    if (c.index === seed.index) continue;
    const fix = fixes[c.index];
    const capHere = capFor(fix, c.index);
    const here = ecefOnEllipsoid(fix.latitude, fix.longitude);
    let ruledOut = false;
    for (const e of evaluated) {
      if (++comparisons > SEARCH_COMPARISONS) {
        capped = { routesMeasured: routes, lowerBound: c.lb };
        break search;
      }
      // The separation at or below which `e` rules this fix out.
      const reach = e.geom - capHere - (best.eff - TOL);
      const chord = chordLowerBound(e.ecef, here);
      if (chord - (0.01 + 1e-5 * chord) > reach) continue;
      const sep = ellipsoidDistance(e.lat, e.lon, fix.latitude, fix.longitude);
      if (e.geom - sep - capHere >= best.eff - TOL) {
        ruledOut = true;
        break;
      }
    }
    if (ruledOut) continue;
    if (routes >= maxRoutes) {
      capped = { routesMeasured: routes, lowerBound: c.lb };
      break;
    }
    routes++;
    const e = exactAt(c.index);
    evaluated.push({ lat: fix.latitude, lon: fix.longitude, geom: e.geom, ecef: here });
    if (e.eff < best.eff - 1e-6 || (Math.abs(e.eff - best.eff) <= 1e-6 && c.index < best.index)) {
      best = { index: c.index, ...e };
    }
  }

  const fix = fixes[best.index];
  return {
    fixIndex: best.index,
    time: new Date(fix.time),
    latitude: fix.latitude,
    longitude: fix.longitude,
    distanceToGoal: best.eff,
    ...(best.line.length >= 2 ? { remainingRoute: best.line } : {}),
    ...(altitudeBonus
      ? { altitudeBonus: best.bonus, altitude: fixAltitude(fix) }
      : {}),
    ...(capped ? { searchCapped: capped } : {}),
  };
}
