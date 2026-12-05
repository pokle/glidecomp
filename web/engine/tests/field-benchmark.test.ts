// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * The benchmark view (analysis v38): every pilot against the furthest flight
 * of an open-distance task, LIKE FOR LIKE over the ground both covered.
 *
 * The furthest pilot flew further, so whole-flight totals mislead. These
 * tests hold the shared stretch itself: where it starts and ends, that each
 * pilot is timed to the FIRST time they got that far, what is counted inside
 * it, and what is left for "beyond". And the cases with no comparison to
 * give: a tie, no time on task, a take-off outside the cylinder, a track
 * from another day, one pilot, a race.
 */

import { describe, it, expect } from 'bun:test';
import type { IGCFix } from '../src/igc-parser';
import {
  BENCHMARK_MIN_SHARED_METERS,
  buildBenchmark,
  evaluateField,
  type BenchmarkRow,
  type FieldContext,
} from '../src/analysis';
import {
  CYLINDER_RADIUS,
  along,
  openDistanceField,
} from './open-distance-test-helpers';
import { circlingFixes, makeTestField, straightFixes } from './field-test-helpers';

/** Out east at `mps` for `seconds`, then a short way back so the landing is not the furthest fix. */
const outEast = (mps: number, seconds: number, startSeconds = 0): Array<[number, number]> => [
  [startSeconds, 0],
  [startSeconds + seconds, mps * seconds],
  [startSeconds + seconds + 60, mps * seconds - 300],
];

const rowFor = (field: FieldContext, name: string): BenchmarkRow => {
  const row = buildBenchmark(field)!.rows.find((r) => r.trackFile === `${name}.igc`);
  expect(row).toBeDefined();
  return row!;
};

/** A climb over launch, then `legs` of glide-and-climb going east at 12 m/s. */
function climbingFlight(legs: number, glideSeconds: number, startSeconds = 0): IGCFix[] {
  const fixes: IGCFix[] = [...circlingFixes(startSeconds, 300, 0, 800, 2, 5)];
  let t = startSeconds + 305;
  let east = 60;
  for (let i = 0; i < legs; i++) {
    fixes.push(...straightFixes(t, glideSeconds, east, 1400, 12, -0.8, 5));
    t += glideSeconds + 5;
    east += 12 * glideSeconds + 60;
    fixes.push(...circlingFixes(t, 300, east, 1400 - 0.8 * glideSeconds, 2, 5));
    t += 305;
    east += 60;
  }
  fixes.push(...straightFixes(t, glideSeconds, east, 1400, 12, -0.8, 5));
  return fixes;
}

describe('buildBenchmark: who the benchmark is', () => {
  it('is the pilot who flew furthest, and every other pilot has a row', () => {
    const field = openDistanceField([
      { name: 'short', fixes: along(outEast(10, 1_500)) },
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'mid', fixes: along(outEast(10, 2_000)) },
    ]);
    const b = buildBenchmark(field)!;
    expect(b.kind).toBe('furthest');
    expect(b.trackFile).toBe('far.igc');
    expect(b.tiedWith).toBeUndefined();
    expect(b.rows.map((r) => r.trackFile).sort()).toEqual(['mid.igc', 'short.igc']);
    // The benchmark's whole flight: 30 km less the cylinder, in 3000 s less
    // the time to cross the cylinder.
    expect(b.whole.meters).toBeCloseTo(30_000 - CYLINDER_RADIUS, -2);
    // The headline distance is the scorer's own, for the benchmark pilot.
    expect(b.scoredMeters).toBe(field.pilots.find((p) => p.trackFile === b.trackFile)!.score.flownDistance);
    expect(Math.abs(b.whole.seconds - (3_000 - CYLINDER_RADIUS / 10))).toBeLessThanOrEqual(10);
  });

  it('breaks a tie for furthest by the shorter time on task, and names the tie', () => {
    const field = openDistanceField([
      { name: 'slow', fixes: along(outEast(5, 4_000)) },
      { name: 'fast', fixes: along(outEast(10, 2_000)) },
      { name: 'short', fixes: along(outEast(10, 1_000)) },
    ]);
    const b = buildBenchmark(field)!;
    expect(b.trackFile).toBe('fast.igc');
    expect(b.tiedWith).toEqual(['slow.igc']);
    // The tied pilot is compared like anyone: the same ground, twice the time.
    const row = rowFor(field, 'slow');
    expect(row.pilot!.seconds / row.benchmark!.seconds).toBeCloseTo(2, 1);
    expect(row.beyond!.meters).toBeLessThan(50);
  });

  it('gives nothing for one pilot, and nothing for a race', () => {
    expect(
      buildBenchmark(openDistanceField([{ name: 'solo', fixes: along(outEast(10, 2_000)) }])),
    ).toBeNull();
    const race = makeTestField([
      { name: 'p1', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
      { name: 'p2', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
    ]);
    expect(buildBenchmark(race)).toBeNull();
    // And the race report carries no such field: it is what it was.
    expect('benchmark' in evaluateField(race)).toBe(false);
  });

  it('is in the report of an open-distance task', () => {
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'short', fixes: along(outEast(10, 1_500)) },
    ]);
    const report = evaluateField(field);
    expect(report.benchmark).toEqual(buildBenchmark(field)!);
    // Stored as JSON, it comes back as it went in.
    expect(JSON.parse(JSON.stringify(report.benchmark))).toEqual(report.benchmark);
  });
});

describe('buildBenchmark: the shared stretch', () => {
  it('ends where the shorter flight ended, and times both to that distance', () => {
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'short', fixes: along(outEast(10, 1_500)) },
    ]);
    const row = rowFor(field, 'short');
    expect(row.reason).toBeUndefined();
    expect(row.fromMeters).toBe(0);
    expect(row.toMeters).toBeCloseTo(15_000 - CYLINDER_RADIUS, -2);
    // Same speed over the same ground: the same time, to a 10 s step.
    expect(row.pilot!.seconds).toBeCloseTo(row.benchmark!.seconds, -1);
    expect(Math.abs(row.pilot!.seconds - (15_000 - CYLINDER_RADIUS) / 10)).toBeLessThanOrEqual(10);
    // What the benchmark did after it: 15 km more, in 1500 s.
    expect(row.beyond!.meters).toBeCloseTo(15_000, -2);
    expect(row.beyond!.seconds).toBeCloseTo(1_500, -1);
    // Both flew the same line.
    expect(row.meanSeparationMeters!).toBeLessThan(150);
  });

  it('shows a slower pilot taking longer over the same ground, not fewer totals', () => {
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'slow', fixes: along(outEast(5, 2_000)) },
    ]);
    const row = rowFor(field, 'slow');
    expect(row.toMeters).toBeCloseTo(10_000 - CYLINDER_RADIUS, -2);
    expect(row.pilot!.seconds / row.benchmark!.seconds).toBeCloseTo(2, 1);
  });

  it('times a pilot to the FIRST time they got that far', () => {
    // Out to 12 km, back to 6 km, out again to 12.5 km: 12.5 km is first
    // reached on the second trip, and all of the wandering counts.
    const wanderer = along([
      [0, 0],
      [1_200, 12_000],
      [1_800, 6_000],
      [2_450, 12_500],
      [2_510, 12_200],
    ]);
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'wanderer', fixes: wanderer },
    ]);
    const row = rowFor(field, 'wanderer');
    expect(row.toMeters).toBeCloseTo(12_500 - CYLINDER_RADIUS, -2);
    expect(Math.abs(row.pilot!.seconds - (2_450 - CYLINDER_RADIUS / 10))).toBeLessThanOrEqual(10);
    expect(Math.abs(row.benchmark!.seconds - (12_500 - CYLINDER_RADIUS) / 10)).toBeLessThanOrEqual(10);
  });

  it('counts only the thermals of the shared stretch, for both pilots', () => {
    // Both climb and glide the same way; one goes on for three more legs.
    const field = openDistanceField([
      { name: 'far', fixes: climbingFlight(5, 300) },
      { name: 'short', fixes: climbingFlight(2, 300) },
    ]);
    const b = buildBenchmark(field)!;
    expect(b.trackFile).toBe('far.igc');
    const row = rowFor(field, 'short');
    // Over the whole flight the benchmark took more thermals…
    expect(b.whole.thermals).toBeGreaterThan(row.pilot!.thermals);
    // …but over the same ground, the same number, give or take the climb
    // each is in when it reaches the far end.
    expect(Math.abs(row.benchmark!.thermals - row.pilot!.thermals)).toBeLessThanOrEqual(1);
    expect(row.benchmark!.thermals).toBeLessThan(b.whole.thermals);
    expect(row.pilot!.climbRate!).toBeCloseTo(2, 0);
    expect(row.benchmark!.climbRate!).toBeCloseTo(2, 0);
    // The time is divided by phase, and the parts do not exceed the whole.
    const s = row.pilot!;
    expect(s.climbSeconds).toBeGreaterThan(0);
    expect(s.glideSeconds).toBeGreaterThan(0);
    expect(s.climbSeconds + s.glideSeconds + s.searchSeconds).toBeLessThanOrEqual(s.seconds + 1);
    expect(s.glideSpeed!).toBeGreaterThan(30);
    expect(s.lowestBandPct).not.toBeNull();
  });

  it('starts where the later starter began, for a take-off outside the cylinder', () => {
    // Takes off 5 km east of the take-off point and flies on east.
    const outside = along([
      [0, 5_000],
      [1_000, 15_000],
      [1_060, 14_700],
    ]);
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'outside', fixes: outside },
    ]);
    const row = rowFor(field, 'outside');
    expect(row.reason).toBeUndefined();
    expect(row.fromMeters!).toBeGreaterThan(3_000);
    expect(row.fromMeters!).toBeLessThan(6_000);
    // Both at 10 m/s from there to 15 km.
    expect(row.pilot!.seconds).toBeCloseTo(row.benchmark!.seconds, -1.5);
    expect(row.benchmark!.seconds).toBeCloseTo((row.toMeters! - row.fromMeters!) / 10, -1);
  });

  it('compares a track from another day the same way: by distance, not by the clock', () => {
    const threeDays = 3 * 86_400;
    const sameDay = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'short', fixes: along(outEast(8, 1_500)) },
    ]);
    const otherDay = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'short', fixes: along(outEast(8, 1_500, -threeDays)) },
    ]);
    const a = rowFor(sameDay, 'short');
    const b = rowFor(otherDay, 'short');
    expect(b.toMeters).toBeCloseTo(a.toMeters!, 3);
    expect(b.pilot!.seconds).toBeCloseTo(a.pilot!.seconds, 3);
    expect(b.benchmark!.seconds).toBeCloseTo(a.benchmark!.seconds, 3);
    expect(b.beyond).toEqual(a.beyond);
  });
});

describe('buildBenchmark: no comparison to give', () => {
  it('says a pilot who never left the cylinder has no time on task', () => {
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'mid', fixes: along(outEast(10, 2_000)) },
      { name: 'stayed', fixes: along([[0, 0], [300, 400], [600, 200]]) },
    ]);
    expect(rowFor(field, 'stayed')).toEqual({ trackFile: 'stayed.igc', reason: 'no-window' });
  });

  it('says so when the two covered under a kilometre of the same ground', () => {
    const justOut = along([[0, 0], [150, CYLINDER_RADIUS + 400], [210, CYLINDER_RADIUS + 300]]);
    const field = openDistanceField([
      { name: 'far', fixes: along(outEast(10, 3_000)) },
      { name: 'mid', fixes: along(outEast(10, 2_000)) },
      { name: 'justout', fixes: justOut },
    ]);
    expect(BENCHMARK_MIN_SHARED_METERS).toBe(1_000);
    expect(rowFor(field, 'justout')).toEqual({
      trackFile: 'justout.igc',
      reason: 'no-shared-distance',
    });
  });
});
