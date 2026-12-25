/**
 * One flight in cross-section: what the report card's height chart draws,
 * worked out from the tracklog the page has already downloaded. Pure.
 *
 * What a climb is comes from the engine (`analyseAirborne`), the same
 * function the task analysis runs, so this chart and the climbs chart beside
 * it agree.
 */
import {
  analyseAirborne,
  fixAltitude,
  THERMAL_EDGE_MAX_INTERVAL_S,
  type IGCFix,
} from "@glidecomp/engine";
import type { Point } from "../charts/track-cleaning";

/** Points of ground asked for along a flight. About one for every 2 px of a
 * phone's chart and 4 px of a wide one. */
const GROUND_SAMPLES = 180;

export interface GroundSample {
  ms: number;
  lat: number;
  lon: number;
}

export interface FlightProfile {
  /** Fix indexes of take-off and landing: the ends of the chart. */
  fromIndex: number;
  toIndex: number;
  /** Fix index ranges spent climbing, in order. Empty with `coarseSeconds`. */
  climbs: Array<{ startIndex: number; endIndex: number }>;
  /** Set when the logger records too seldom to show where climbs start and
   * stop: how often it recorded. */
  coarseSeconds: number | null;
  /** The highest fix. */
  topIndex: number;
  /** Where to ask for the ground, evenly spread over the flight. */
  ground: GroundSample[];
}

/** Null for a track too short to draw. */
export function flightProfile(fixes: IGCFix[]): FlightProfile | null {
  if (fixes.length < 2) return null;
  const { takeoffIndex, landingIndex, thermals, fixIntervalSeconds } = analyseAirborne(fixes);
  if (landingIndex - takeoffIndex < 1) return null;
  const coarse =
    fixIntervalSeconds !== null && fixIntervalSeconds > THERMAL_EDGE_MAX_INTERVAL_S;

  let topIndex = takeoffIndex;
  for (let i = takeoffIndex; i <= landingIndex; i++) {
    if (fixAltitude(fixes[i]) > fixAltitude(fixes[topIndex])) topIndex = i;
  }

  const count = Math.min(GROUND_SAMPLES, landingIndex - takeoffIndex + 1);
  const ground: GroundSample[] = [];
  for (let s = 0; s < count; s++) {
    const i = Math.round(takeoffIndex + (s / (count - 1)) * (landingIndex - takeoffIndex));
    const fix = fixes[i];
    ground.push({ ms: fix.time, lat: fix.latitude, lon: fix.longitude });
  }

  return {
    fromIndex: takeoffIndex,
    toIndex: landingIndex,
    climbs: coarse
      ? []
      : thermals.map(({ startIndex, endIndex }) => ({ startIndex, endIndex })),
    coarseSeconds: coarse ? fixIntervalSeconds : null,
    topIndex,
    ground,
  };
}

/** A stretch of the track as [epoch ms, metres], inclusive. */
export function heights(fixes: IGCFix[], fromIndex: number, toIndex: number): Point[] {
  const out: Point[] = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    out.push([fixes[i].time, fixAltitude(fixes[i])]);
  }
  return out;
}

/** The ground as runs of known heights. A tile that would not load leaves a
 * break: no ground is drawn there, rather than a line across it. */
export function groundRuns(samples: GroundSample[], metres: (number | null)[]): Point[][] {
  const runs: Point[][] = [];
  let run: Point[] = [];
  samples.forEach((s, i) => {
    const m = metres[i];
    if (m == null) {
      if (run.length > 1) runs.push(run);
      run = [];
    } else {
      run.push([s.ms, m]);
    }
  });
  if (run.length > 1) runs.push(run);
  return runs;
}

/** Height of the ground at a moment, between the two samples around it; null
 * where it is not known. */
export function groundAt(runs: Point[][], ms: number): number | null {
  for (const run of runs) {
    if (ms < run[0][0] || ms > run[run.length - 1][0]) continue;
    for (let i = 1; i < run.length; i++) {
      const [t0, h0] = run[i - 1];
      const [t1, h1] = run[i];
      if (ms <= t1) return t1 === t0 ? h1 : h0 + ((ms - t0) / (t1 - t0)) * (h1 - h0);
    }
  }
  return null;
}

const MINUTE = 60_000;

/** Round clock times inside a span, no more than `max` of them. Round in every
 * zone up to the quarter hour, because offsets are quarter hours too. */
export function clockTicks([from, to]: [number, number], max: number): number[] {
  for (const step of [1, 2, 5, 15, 30, 60, 120, 180, 360]) {
    const ms = step * MINUTE;
    const ticks: number[] = [];
    for (let t = Math.ceil(from / ms) * ms; t <= to; t += ms) ticks.push(t);
    if (ticks.length <= max) return ticks;
  }
  return [];
}
