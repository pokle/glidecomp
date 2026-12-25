// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * The climbs a race report stores for the report card (analysis v41), and
 * the one definition of a climb they share with the metrics.
 */

import { describe, it, expect } from 'bun:test';
import type { IGCFix } from '../src/igc-parser';
import { analyseAirborne, buildPilotClimbs, evaluateField } from '../src/analysis';
import { openDistanceField, along } from './open-distance-test-helpers';
import { BASE_TIME, circlingFixes, makeTestField, straightFixes } from './field-test-helpers';

/** Climb, glide, climb, glide: the climbs run 0–300 s and 905–1205 s. */
function twoClimbs(stepSeconds = 5): IGCFix[] {
  return [
    ...circlingFixes(0, 300, 0, 800, 2, stepSeconds),
    ...straightFixes(300 + stepSeconds, 595, 60, 1400, 12, -0.8, stepSeconds),
    ...circlingFixes(900 + stepSeconds, 300, 7_300, 900, 2, stepSeconds),
    ...straightFixes(1_200 + 2 * stepSeconds, 600, 7_360, 1500, 12, -0.8, stepSeconds),
  ];
}

const startedAt = (seconds: number) => ({
  sssReaching: {
    taskIndex: 1,
    time: new Date(BASE_TIME.getTime() + seconds * 1000),
    fixIndex: 0,
    latitude: 0,
    longitude: 0,
    altitude: 1000,
    selectionReason: 'last_before_next' as const,
    candidateCount: 1,
  },
});

describe('buildPilotClimbs', () => {
  it('stores each climb that ends after the start, and none before it', () => {
    const field = makeTestField([
      { name: 'early', fixes: twoClimbs(4), turnpointResult: startedAt(100) },
      { name: 'late', fixes: twoClimbs(4), turnpointResult: startedAt(600) },
      { name: 'never', fixes: twoClimbs(4) },
    ]);
    const climbs = buildPilotClimbs(field)!;
    // A pilot who never started has nothing to count from.
    expect(climbs.pilots.map((p) => p.trackFile)).toEqual(['early.igc', 'late.igc']);
    const [early, late] = climbs.pilots;
    // The climb they started in is kept whole.
    expect(early.climbs).toHaveLength(2);
    expect(early.climbs![0].fromMs).toBeLessThan(early.startMs);
    expect(late.climbs).toHaveLength(1);
    expect(late.climbs![0].fromMs).toBeGreaterThan(late.startMs);
    for (const c of early.climbs!) {
      expect(c.toMs).toBeGreaterThan(c.fromMs);
      expect(c.gainMeters).toBeGreaterThan(400);
      expect(c.climbRate).toBeGreaterThan(1.5);
    }
    expect(early.climbs![1].fromMs).toBeGreaterThanOrEqual(early.climbs![0].toMs);
  });

  it('says a coarse logger cannot show climbs, rather than showing none', () => {
    const field = makeTestField([
      { name: 'fine', fixes: twoClimbs(4), turnpointResult: startedAt(600) },
      { name: 'coarse', fixes: twoClimbs(10), turnpointResult: startedAt(600) },
    ]);
    const [fine, coarse] = buildPilotClimbs(field)!.pilots;
    expect(fine.climbs).not.toBeNull();
    expect(coarse.climbs).toBeNull();
    expect(coarse.fixIntervalSeconds).toBe(10);
  });

  it('is on a race report and never on an open-distance one', () => {
    const race = makeTestField([
      { name: 'a', fixes: twoClimbs(4), turnpointResult: startedAt(600) },
    ]);
    expect(evaluateField(race).climbs?.pilots).toHaveLength(1);
    const open = openDistanceField([
      { name: 'a', fixes: along([[0, 0], [1_500, 15_000]]) },
      { name: 'b', fixes: along([[0, 0], [1_000, 10_000]]) },
    ]);
    expect(evaluateField(open)).not.toHaveProperty('climbs');
  });
});

describe('analyseAirborne', () => {
  it('finds the same climbs the task analysis reads', () => {
    const fixes = twoClimbs(4);
    const field = makeTestField([{ name: 'a', fixes }]);
    const flight = analyseAirborne(fixes);
    expect(flight.thermals).toEqual(field.pilots[0].thermals);
    expect(flight.fixIntervalSeconds).toBe(field.pilots[0].fixIntervalSeconds);
    expect([flight.takeoffIndex, flight.landingIndex]).toEqual([
      field.pilots[0].takeoffIndex,
      field.pilots[0].landingIndex,
    ]);
  });
});
