// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Every pilot against the furthest flight of an open-distance task, over the
 * ground both covered. See {@link TaskBenchmark} in types.ts for what it is
 * and what it is not.
 *
 * THE SHARED STRETCH. Distance is measured from the edge of the take-off
 * cylinder, as the scorer and the ring race do. For a pilot X and the
 * benchmark B:
 *
 *   - it starts where the LATER STARTER began: 0 when both left the
 *     cylinder, and the distance at take-off of whichever of them took off
 *     outside it;
 *   - it ends at the furthest distance BOTH reached, which is X's own
 *     furthest unless X is tied with B.
 *
 * Each pilot's part of it runs from the FIRST time they were at the near end
 * to the FIRST time they were at the far end — the same "first reached"
 * reading as the ring race (metrics/distance.ts), on fixes thinned to one
 * every 10 s and interpolated between the two either side. A pilot who went
 * out, came back and went out again is therefore timed to the first time they
 * got that far, and everything they did before it counts.
 *
 * It is compared by DISTANCE and never by the clock, so a track from another
 * day, or a pilot who took off two hours later, is compared the same way.
 *
 * Pure: a function of the field context. It mutates nothing.
 */

import { ellipsoidDistance } from '../geo';
import { fixAltitude as altOf } from '../igc-parser';
import { fixMsAt, taskWindowFixRange } from './metrics/util';
import type {
  BenchmarkRow,
  BenchmarkStretch,
  FieldContext,
  PilotAnalysisContext,
  TaskBenchmark,
} from './types';

/** One point of a pilot's progress every this many seconds — the ring race's step. */
const STEP_SECONDS = 10;

/** Under this much shared ground a comparison is a few seconds of flying. */
export const BENCHMARK_MIN_SHARED_METERS = 1_000;

/** Distances along the shared stretch at which the two tracks are set side by side. */
const SEPARATION_SAMPLES = 10;

/** A pilot's time on task as a line of progress away from the cylinder. */
interface Progress {
  p: PilotAnalysisContext;
  /** Fix indices kept, epoch ms of each, and metres beyond the cylinder's edge at each. */
  indices: number[];
  ms: number[];
  beyond: number[];
  /** Where the window opened, never below 0, and the furthest it got. */
  startMeters: number;
  maxMeters: number;
  startMs: number;
  endMs: number;
}

function progressOf(field: FieldContext, p: PilotAnalysisContext): Progress | null {
  const takeoff = field.task.turnpoints[0];
  const range = taskWindowFixRange(p);
  if (!takeoff || range === null || range.end <= range.start) return null;
  const startMs = fixMsAt(p, range.start);
  const endMs = fixMsAt(p, range.end);
  if (endMs <= startMs) return null;

  const indices = [range.start];
  let lastMs = startMs;
  for (let i = range.start + 1; i < range.end; i++) {
    const t = fixMsAt(p, i);
    if (t - lastMs >= STEP_SECONDS * 1000) {
      indices.push(i);
      lastMs = t;
    }
  }
  indices.push(range.end);

  const { lat, lon } = takeoff.waypoint;
  const beyond = indices.map(
    (i) => ellipsoidDistance(lat, lon, p.fixes[i].latitude, p.fixes[i].longitude) - takeoff.radius,
  );
  // A pilot who left the cylinder began at its edge: the window opens on the
  // first fix outside it, a few metres past, and that is not a start of
  // their own. Only a take-off OUTSIDE the cylinder begins further out.
  const takeoffFix = p.fixes[p.takeoffIndex];
  const takeoffOutside =
    takeoffFix !== undefined &&
    ellipsoidDistance(lat, lon, takeoffFix.latitude, takeoffFix.longitude) > takeoff.radius;
  const startMeters = takeoffOutside ? Math.max(0, beyond[0]) : 0;
  return {
    p,
    indices,
    ms: indices.map((i) => fixMsAt(p, i)),
    beyond,
    startMeters,
    maxMeters: Math.max(...beyond),
    startMs,
    endMs,
  };
}

/**
 * The first time the pilot was `meters` from the cylinder's edge, and the
 * kept fix at or after it. A distance at or inside where the window opened
 * is the window's own start. Null when they never got that far.
 */
function firstReach(pr: Progress, meters: number): { ms: number; at: number } | null {
  if (meters <= pr.beyond[0]) return { ms: pr.startMs, at: 0 };
  for (let j = 1; j < pr.beyond.length; j++) {
    if (pr.beyond[j] >= meters) {
      const d0 = pr.beyond[j - 1];
      const d1 = pr.beyond[j];
      const f = d1 > d0 ? (meters - d0) / (d1 - d0) : 1;
      return { ms: pr.ms[j - 1] + f * (pr.ms[j] - pr.ms[j - 1]), at: j };
    }
  }
  return null;
}

/**
 * One flight's figures between two instants. Each names its inputs:
 *
 *  - `seconds`: the two instants.
 *  - `climbSeconds` / `glideSeconds` / `searchSeconds`: the overlap of each
 *    flight-phase interval (phase-partition.ts) with that time — the same
 *    partition `decision.search_fraction` reads.
 *  - `thermals`: detected thermals whose first fix is in that time.
 *  - `climbRate`: for those thermals, exit altitude minus entry altitude,
 *    summed, over their summed duration. A thermal entered in the stretch
 *    counts whole, though the pilot may leave it past the stretch's end.
 *  - `glideSpeed`: for the detected glides whose first fix is in that time,
 *    summed distance over summed duration — the reading of `glide.speed`.
 *  - `lowestBandPct`: the lowest fix altitude in that time, placed in the
 *    day's working band (working-band.ts), as `decision.altitude_floor` is.
 */
function stretchFigures(
  field: FieldContext,
  p: PilotAnalysisContext,
  fromMs: number,
  toMs: number,
): BenchmarkStretch {
  let climbMs = 0;
  let glideMs = 0;
  let searchMs = 0;
  for (const iv of p.phases) {
    const overlap = Math.min(iv.endMs, toMs) - Math.max(iv.startMs, fromMs);
    if (overlap <= 0) continue;
    if (iv.phase === 'climb') climbMs += overlap;
    else if (iv.phase === 'glide') glideMs += overlap;
    else searchMs += overlap;
  }

  const inStretch = (fixIndex: number): boolean => {
    if (p.fixes[fixIndex] === undefined) return false;
    const t = fixMsAt(p, fixIndex);
    return t >= fromMs && t < toMs;
  };

  let thermals = 0;
  let gain = 0;
  let climbSeconds = 0;
  for (const t of p.thermals) {
    if (!inStretch(t.startIndex)) continue;
    thermals++;
    gain += t.endAltitude - t.startAltitude;
    climbSeconds += t.duration;
  }

  let glideMeters = 0;
  let glideSeconds = 0;
  for (const g of p.glides) {
    if (!(g.duration > 0) || !inStretch(g.startIndex)) continue;
    glideMeters += g.distance;
    glideSeconds += g.duration;
  }

  let low = Infinity;
  for (let i = 0; i < p.fixes.length; i++) {
    const t = fixMsAt(p, i);
    if (t < fromMs) continue;
    if (t > toMs) break;
    low = Math.min(low, altOf(p.fixes[i]));
  }

  return {
    seconds: (toMs - fromMs) / 1000,
    thermals,
    climbSeconds: climbMs / 1000,
    glideSeconds: glideMs / 1000,
    searchSeconds: searchMs / 1000,
    climbRate: climbSeconds > 0 ? gain / climbSeconds : null,
    glideSpeed: glideSeconds > 0 ? (glideMeters / glideSeconds) * 3.6 : null,
    lowestBandPct: isFinite(low) ? 100 * field.workingBand.bandFraction(low) : null,
  };
}

/** Scored distance to the 0.1 km a reader is shown: equal there is a tie. */
function shownTenths(p: PilotAnalysisContext): number {
  return Math.round(p.score.flownDistance / 100);
}

/**
 * The benchmark view of an open-distance field, or null where there is none
 * to give: not an open-distance task, or fewer than two pilots with time on
 * task. A pilot with no track (a manual flight) is not in the field at all,
 * so the benchmark is the furthest MEASURED flight; the report's own ranks
 * say whether anyone is placed ahead of it.
 */
export function buildBenchmark(field: FieldContext): TaskBenchmark | null {
  if (field.scoreResult.format !== 'open-distance') return null;

  const progress = new Map<string, Progress>();
  for (const p of field.pilots) {
    const pr = progressOf(field, p);
    if (pr) progress.set(p.trackFile, pr);
  }
  if (progress.size < 2) return null;

  // The furthest; of those tied to 0.1 km, the one who took the least time.
  const measured = [...progress.values()];
  const best = Math.max(...measured.map((pr) => shownTenths(pr.p)));
  const tied = measured
    .filter((pr) => shownTenths(pr.p) === best)
    .sort(
      (a, b) =>
        a.endMs - a.startMs - (b.endMs - b.startMs) || a.p.trackFile.localeCompare(b.p.trackFile),
    );
  const bench = tied[0];
  const b = bench.p;

  const rows: BenchmarkRow[] = [];
  for (const p of field.pilots) {
    if (p.trackFile === b.trackFile) continue;
    const pr = progress.get(p.trackFile);
    if (!pr) {
      rows.push({ trackFile: p.trackFile, reason: 'no-window' });
      continue;
    }
    const fromMeters = Math.max(pr.startMeters, bench.startMeters);
    const toMeters = Math.min(pr.maxMeters, bench.maxMeters);
    const pilotFrom = firstReach(pr, fromMeters);
    const pilotTo = firstReach(pr, toMeters);
    const benchFrom = firstReach(bench, fromMeters);
    const benchTo = firstReach(bench, toMeters);
    if (
      toMeters - fromMeters < BENCHMARK_MIN_SHARED_METERS ||
      !pilotFrom ||
      !pilotTo ||
      !benchFrom ||
      !benchTo ||
      pilotTo.ms <= pilotFrom.ms ||
      benchTo.ms <= benchFrom.ms
    ) {
      rows.push({ trackFile: p.trackFile, reason: 'no-shared-distance' });
      continue;
    }

    // Where each was when they first got to the same distance, at evenly
    // spread distances: the kept fix at or after it, so no position is made
    // up between two fixes.
    let separation = 0;
    let samples = 0;
    for (let k = 1; k <= SEPARATION_SAMPLES; k++) {
      const d = fromMeters + ((toMeters - fromMeters) * k) / SEPARATION_SAMPLES;
      const x = firstReach(pr, d);
      const y = firstReach(bench, d);
      if (!x || !y) continue;
      const fx = p.fixes[pr.indices[x.at]];
      const fy = b.fixes[bench.indices[y.at]];
      separation += ellipsoidDistance(fx.latitude, fx.longitude, fy.latitude, fy.longitude);
      samples++;
    }

    rows.push({
      trackFile: p.trackFile,
      fromMeters,
      toMeters,
      pilot: stretchFigures(field, p, pilotFrom.ms, pilotTo.ms),
      benchmark: stretchFigures(field, b, benchFrom.ms, benchTo.ms),
      ...(samples > 0 ? { meanSeparationMeters: separation / samples } : {}),
      beyond: {
        meters: Math.max(0, bench.maxMeters - toMeters),
        seconds: Math.max(0, (bench.endMs - benchTo.ms) / 1000),
      },
    });
  }

  return {
    kind: 'furthest',
    trackFile: b.trackFile,
    ...(tied.length > 1 ? { tiedWith: tied.slice(1).map((pr) => pr.p.trackFile) } : {}),
    scoredMeters: b.score.flownDistance,
    whole: {
      ...stretchFigures(field, b, bench.startMs, bench.endMs),
      meters: bench.maxMeters,
    },
    rows,
  };
}
