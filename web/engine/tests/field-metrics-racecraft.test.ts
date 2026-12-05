/**
 * Race-craft metric family tests (Stage 1 package P5, metrics 19–23).
 *
 * The synthetic field drives the metrics through hand-crafted
 * `turnpointResult` overrides — chosen crossing times produce known delays,
 * leg times, and horserace deltas — plus one real-fixes pilot (alpha) whose
 * detected thermal exercises `race.final_glide_init`. A final smoke test runs
 * the family over the real kosci-loop-t1 field.
 */

import { describe, it, expect } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { parseIGC } from '../src/igc-parser';
import { parseXCTask, type XCTask } from '../src/xctsk-parser';
import { calculateOptimizedTaskDistance } from '../src/task-optimizer';
import { scoreTask, resolveCompGapParams, type PilotFlight } from '../src/gap-scoring';
import type { TurnpointReaching } from '../src/turnpoint-sequence-types';
import { ellipsoidDistance } from '../src/geo';
import {
  buildFieldContext,
  evaluateField,
  type FieldContext,
  type MetricOutput,
} from '../src/analysis';
import { spearman } from '../src/analysis/stats';
import { RACECRAFT_METRICS } from '../src/analysis/metrics/racecraft';
import {
  makeTestField,
  straightFixes,
  circlingFixes,
  BASE_TIME,
  TEST_ORIGIN,
  DEG_LAT_PER_M,
  DEG_LON_PER_M,
} from './field-test-helpers';
import { createFix } from './test-helpers';

// ---------------------------------------------------------------------------
// Synthetic field
// ---------------------------------------------------------------------------

/**
 * A race with two speed-section legs: TAKEOFF, SSS (5 km), MIDTP (10 km),
 * ESS (15 km), GOALWP (22 km east). The long final leg keeps the
 * final-glide-init distance gate (1.5× last-leg distance) satisfiable.
 */
const tp = (
  eastMeters: number,
  radius: number,
  name: string,
  type?: 'TAKEOFF' | 'SSS' | 'ESS',
) => ({
  ...(type ? { type } : {}),
  radius,
  waypoint: {
    name,
    lat: TEST_ORIGIN.lat,
    lon: TEST_ORIGIN.lon + eastMeters * DEG_LON_PER_M,
    altSmoothed: 300,
  },
});

function makeRaceTask(): XCTask {
  return {
    taskType: 'CLASSIC',
    version: 1,
    turnpoints: [
      tp(0, 400, 'LAUNCH', 'TAKEOFF'),
      tp(5_000, 2_000, 'START', 'SSS'),
      tp(10_000, 400, 'MIDTP'),
      tp(15_000, 400, 'END', 'ESS'),
      tp(22_000, 200, 'GOALWP'),
    ],
    sss: { type: 'RACE', direction: 'ENTER' },
    goal: { type: 'CYLINDER' },
  };
}

const GATE_SECONDS = 600;
const gateTime = new Date(BASE_TIME.getTime() + GATE_SECONDS * 1000);

function reach(
  taskIndex: number,
  seconds: number,
  eastMeters: number,
  altitude: number,
): TurnpointReaching {
  return {
    taskIndex,
    fixIndex: 0,
    time: new Date(BASE_TIME.getTime() + seconds * 1000),
    latitude: TEST_ORIGIN.lat,
    longitude: TEST_ORIGIN.lon + eastMeters * DEG_LON_PER_M,
    altitude,
    selectionReason: 'first_after_previous',
    candidateCount: 1,
  };
}

function seqResult(sequence: TurnpointReaching[], essTaskIndex: number | null) {
  return {
    sequence,
    sssReaching: sequence[0] ?? null,
    essReaching:
      essTaskIndex === null
        ? null
        : (sequence.find((r) => r.taskIndex === essTaskIndex) ?? null),
    startGate: { time: gateTime, index: 0, gateCount: 1 },
  };
}

function buildSyntheticField(): FieldContext {
  // alpha (rank 1, wins both legs): real climb near goal for final_glide_init.
  const alphaFixes = [
    ...straightFixes(0, 700, 0, 1200, 20, 0), // → 14 km east at t=700
    ...circlingFixes(710, 300, 14_000, 1200, 2), // climb to ~1800 m, exit t=1010
    ...straightFixes(1020, 400, 14_000, 1800, 15, -2.5), // glide out and land
  ];
  const alphaSeq = [
    reach(1, 610, 5_000, 1450),
    reach(2, 1210, 10_000, 1300),
    reach(3, 1810, 15_000, 1500),
    reach(4, 1900, 22_000, 400),
  ];
  // bravo (rank 2): +60 s on each leg, low at ESS.
  const bravoSeq = [
    reach(1, 640, 5_000, 1300),
    reach(2, 1300, 10_000, 1200),
    reach(3, 1960, 15_000, 500),
  ];
  // charlie (rank 3): slow first leg, never reaches ESS.
  const charlieSeq = [reach(1, 700, 5_000, 1200), reach(2, 1500, 10_000, 900)];

  return makeTestField(
    [
      { name: 'alpha', fixes: alphaFixes, turnpointResult: seqResult(alphaSeq, 3) },
      {
        name: 'bravo',
        fixes: straightFixes(0, 1500, 0, 1500, 12, -0.5),
        turnpointResult: seqResult(bravoSeq, 3),
      },
      {
        name: 'charlie',
        fixes: straightFixes(0, 1500, 0, 1400, 10, -0.6),
        turnpointResult: seqResult(charlieSeq, null),
      },
      // delta (rank 4): never started — the universal null case.
      { name: 'delta', fixes: straightFixes(0, 600, 0, 800, 12, -0.5) },
    ],
    { task: makeRaceTask() },
  );
}

const field = buildSyntheticField();

function metric(id: string) {
  const m = RACECRAFT_METRICS.find((m) => m.id === id);
  expect(m).toBeDefined();
  return m!;
}

function valueOf(out: MetricOutput, trackFile: string): number | null {
  const entry = out.perPilot.find((v) => v.trackFile === trackFile);
  expect(entry).toBeDefined();
  return entry!.value;
}

describe('racecraft metric family (contract)', () => {
  it('registers the five metrics with one perPilot entry per pilot', () => {
    expect(RACECRAFT_METRICS.map((m) => m.id)).toEqual([
      'race.start_delay',
      'race.leg_time_lost',
      'race.time_behind',
      'race.ess_margin',
      'race.final_glide_init',
    ]);
    for (const m of RACECRAFT_METRICS) {
      expect(m.family).toBe('racecraft');
      expect((m.shortLabel ?? '').length).toBeLessThanOrEqual(10);
      const out = m.compute(field);
      expect(out.perPilot.length).toBe(field.pilots.length);
      const files = new Set(out.perPilot.map((v) => v.trackFile));
      expect(files.size).toBe(field.pilots.length);
    }
  });
});

describe('race.start_delay', () => {
  const out = metric('race.start_delay').compute(field);

  it('measures gate → crossing seconds, null when never started', () => {
    expect(valueOf(out, 'alpha.igc')).toBe(10);
    expect(valueOf(out, 'bravo.igc')).toBe(40);
    expect(valueOf(out, 'charlie.igc')).toBe(100);
    expect(valueOf(out, 'delta.igc')).toBeNull(); // null case: no start
  });

  it('emits a start-execution table for started pilots in rank order', () => {
    const table = out.extraTables![0];
    expect(table.title).toBe('Start execution');
    expect(table.columns.length).toBe(5);
    expect(table.rows.length).toBe(3);
    expect(table.rows.map((r) => r[0])).toEqual(['alpha', 'bravo', 'charlie']);
    expect(table.rows.map((r) => r[1])).toEqual(['0:10', '0:40', '1:40']);
    // Crossing altitudes come straight from the sssReaching.
    expect(table.rows[0][2]).toBe('1450');
    // Behind-at-start cells are km strings (grid-based; value depends on fixes).
    for (const row of table.rows) {
      expect(row[4]).toMatch(/^(—|-?\d+\.\d)$/);
    }
  });
});

describe('race.leg_time_lost (waterfall)', () => {
  const out = metric('race.leg_time_lost').compute(field);

  it('sums losses vs the top-N mean leg time', () => {
    // Leg SSS→MIDTP: alpha 600, bravo 660, charlie 800 → mean 686.67.
    // Leg MIDTP→ESS: alpha 600, bravo 660 → mean 630.
    expect(valueOf(out, 'alpha.igc')).toBe(0);
    expect(valueOf(out, 'bravo.igc')).toBeCloseTo(30, 6);
    expect(valueOf(out, 'charlie.igc')).toBeCloseTo(800 - (600 + 660 + 800) / 3, 6);
    expect(valueOf(out, 'delta.igc')).toBeNull(); // null case: no completed leg
  });

  it('renders the waterfall vs the winner with signed m:ss cells', () => {
    const table = out.extraTables![0];
    expect(table.columns.map((c) => c.header)).toEqual([
      'Pilot',
      'SSS→MIDTP',
      'MIDTP→ESS',
      'Total',
    ]);
    expect(table.rows).toEqual([
      ['alpha', '+0:00', '+0:00', '+0:00'],
      ['bravo', '+1:00', '+1:00', '+2:00'],
      ['charlie', '+3:20', '—', '+3:20'],
    ]);
    expect(table.footnotes!.length).toBeGreaterThan(0);
  });

  it('emits the structured waterfall series as the table’s data twin', () => {
    const series = out.extraSeries![0];
    if (series.kind !== 'waterfall') throw new Error('kind');
    expect(series.kind).toBe('waterfall');
    expect(series.yUnit).toBe('s');
    expect(series.xLabels).toEqual(['SSS→MIDTP', 'MIDTP→ESS']);
    // Same pilots and the same numbers the table's m:ss cells were formatted
    // from — signed seconds vs the winner, null = leg not completed.
    expect(series.perPilot).toEqual([
      { trackFile: 'alpha.igc', points: [0, 0] },
      { trackFile: 'bravo.igc', points: [60, 60] },
      { trackFile: 'charlie.igc', points: [200, null] },
    ]);
  });
});

describe('race.time_behind (horserace)', () => {
  const out = metric('race.time_behind').compute(field);

  it('scores minutes behind the leader at ESS', () => {
    expect(valueOf(out, 'alpha.igc')).toBe(0);
    // bravo: elapsed 1360 s vs alpha's 1210 s → 150 s = 2.5 min behind.
    expect(valueOf(out, 'bravo.igc')).toBeCloseTo(2.5, 6);
    expect(valueOf(out, 'charlie.igc')).toBeNull(); // null case: no ESS
    expect(valueOf(out, 'delta.igc')).toBeNull(); // null case: no start
  });

  it('renders per-turnpoint minutes behind with — for unreached turnpoints', () => {
    const table = out.extraTables![0];
    expect(table.columns.map((c) => c.header)).toEqual([
      'Pilot',
      'START',
      'MIDTP',
      'END',
      'GOALWP',
    ]);
    expect(table.rows).toEqual([
      ['alpha', '0.0', '0.0', '0.0', '0.0'],
      ['bravo', '0.5', '1.5', '2.5', '—'],
      ['charlie', '1.5', '4.8', '—', '—'],
    ]);
  });

  it('says in its explanation that it is a check on the analysis', () => {
    expect(metric('race.time_behind').explanation).toContain(
      'It is here as a check on the analysis: if it did not follow the ranks, the numbers would be wrong.',
    );
  });

  it('emits the structured horserace series as the table’s data twin', () => {
    const series = out.extraSeries![0];
    if (series.kind !== 'horserace') throw new Error('kind');
    expect(series.kind).toBe('horserace');
    expect(series.yUnit).toBe('min');
    expect(series.xLabels).toEqual(['START', 'MIDTP', 'END', 'GOALWP']);
    expect(series.perPilot.map((p) => p.trackFile)).toEqual([
      'alpha.igc',
      'bravo.igc',
      'charlie.igc',
    ]);
    // Raw minutes behind — the numbers the table's 1-decimal cells came from.
    expect(series.perPilot[0].points).toEqual([0, 0, 0, 0]);
    expect(series.perPilot[1].points.slice(0, 3)).toEqual([0.5, 1.5, 2.5]);
    expect(series.perPilot[1].points[3]).toBeNull();
    expect(series.perPilot[2].points[2]).toBeNull();
    for (const p of series.perPilot) {
      expect(p.points.length).toBe(series.xLabels.length);
    }
  });
});

describe('race.ess_margin', () => {
  const out = metric('race.ess_margin').compute(field);
  const goalWp = field.task.turnpoints[4].waypoint;
  // Both ESS pilots crossed at the ESS waypoint, 7 km short of goal.
  const essLon = TEST_ORIGIN.lon + 15_000 * DEG_LON_PER_M;
  const distToGoal = ellipsoidDistance(TEST_ORIGIN.lat, essLon, goalWp.lat, goalWp.lon);
  const required = 300 + distToGoal / 2.5; // PG stopped glide ratio 2.5 (S7F 2026 §13.4.6), goal alt 300 m

  it('measures altitude above the required final glide (PG ratio 2.5)', () => {
    expect(valueOf(out, 'alpha.igc')).toBeCloseTo(1500 - required, 6);
    expect(valueOf(out, 'bravo.igc')).toBeCloseTo(500 - required, 6);
    expect(valueOf(out, 'bravo.igc')!).toBeLessThan(0); // bravo arrived below glide
    expect(valueOf(out, 'charlie.igc')).toBeNull(); // null case: no ESS
    expect(valueOf(out, 'delta.igc')).toBeNull();
  });

  it('summarises top-N vs rest margins', () => {
    expect(out.fieldSummary![0]).toContain('ESS altitude margin');
  });
});

describe('race.final_glide_init', () => {
  // Alpha's climb is at 14 km east, past MIDTP (10 km). The shared field's
  // sequence times MIDTP after that climb (it drives the leg-time tests), so
  // this block re-times it to match the track: everything up to MIDTP was
  // reached on the run out, and the remaining route is ESS then goal.
  const glideField = makeTestField(
    [
      {
        name: 'alpha',
        fixes: field.pilots.find((p) => p.trackFile === 'alpha.igc')!.fixes,
        turnpointResult: seqResult(
          [reach(1, 250, 5_000, 1200), reach(2, 500, 10_000, 1200), reach(3, 1810, 15_000, 1500)],
          3,
        ),
      },
      { name: 'bravo', fixes: straightFixes(0, 1500, 0, 1500, 12, -0.5), turnpointResult: seqResult([reach(1, 640, 5_000, 1300)], null) },
      { name: 'delta', fixes: straightFixes(0, 600, 0, 800, 12, -0.5) },
    ],
    { task: makeRaceTask() },
  );
  const out = metric('race.final_glide_init').compute(glideField);

  it('computes the required glide ratio at the last climb, to the goal cylinder\'s edge', () => {
    const alpha = glideField.pilots.find((p) => p.trackFile === 'alpha.igc')!;
    expect(alpha.thermals.length).toBeGreaterThan(0);
    const lastThermal = alpha.thermals[alpha.thermals.length - 1];
    const exitFix = alpha.fixes[lastThermal.endIndex];
    const goal = glideField.task.turnpoints[4];
    // ESS lies on the straight line to goal, so the route is that line, and
    // it ends at the goal cylinder's edge, not its centre.
    const dist =
      ellipsoidDistance(exitFix.latitude, exitFix.longitude, goal.waypoint.lat, goal.waypoint.lon) -
      goal.radius;
    const expected = dist / (lastThermal.endAltitude - 300);
    expect(valueOf(out, 'alpha.igc')).toBeCloseTo(expected, 3);
    const note = out.perPilot.find((v) => v.trackFile === 'alpha.igc')!.note!;
    expect(note).toContain('left last climb');
  });

  it('routes through a turnpoint still ahead, not straight to goal (review 6.2)', () => {
    // The same climb with MIDTP (10 km, behind the pilot) not yet reached:
    // the glide still to fly goes back to its edge (10.4 km) and then out to
    // goal (21.8 km) — about 3.6 + 11.4 km, not the 8 km straight line —
    // which is past the 1.5 × 7 km gate, so the value is not applicable.
    const behind = makeTestField(
      [
        {
          name: 'alpha',
          fixes: field.pilots.find((p) => p.trackFile === 'alpha.igc')!.fixes,
          turnpointResult: seqResult([reach(1, 250, 5_000, 1200)], null),
        },
      ],
      { task: makeRaceTask() },
    );
    const v = metric('race.final_glide_init').compute(behind);
    expect(valueOf(v, 'alpha.igc')).toBeNull();
  });

  it('counts a climb after ESS: the final glide ends at goal (review 6.2)', () => {
    // ESS at 12 km, reached on the run out at t=600; the climb at 14 km comes
    // after it and before goal at 22 km, so it IS the last climb.
    const task = makeRaceTask();
    task.turnpoints[3] = tp(12_000, 400, 'END', 'ESS');
    const afterEss = makeTestField(
      [
        {
          name: 'alpha',
          fixes: field.pilots.find((p) => p.trackFile === 'alpha.igc')!.fixes,
          turnpointResult: seqResult(
            [reach(1, 250, 5_000, 1200), reach(2, 500, 10_000, 1200), reach(3, 600, 12_000, 1200)],
            3,
          ),
        },
      ],
      { task },
    );
    expect(valueOf(metric('race.final_glide_init').compute(afterEss), 'alpha.igc')).not.toBeNull();
  });

  it('is null without a qualifying post-SSS climb or without a start', () => {
    expect(valueOf(out, 'bravo.igc')).toBeNull(); // started, but never climbed
    expect(valueOf(out, 'delta.igc')).toBeNull(); // never started
  });
});

describe('race.final_glide_init through the air', () => {
  // A 1 Hz climb whose circles drift east at `driftMps`, the line to goal.
  const driftClimb = (start: number, seconds: number, east: number, alt: number, driftMps: number) => {
    const fixes = [];
    for (let t = 0; t <= seconds; t++) {
      const angle = (2 * Math.PI * t) / 20;
      fixes.push(
        createFix(
          start + t,
          TEST_ORIGIN.lat + 60 * Math.sin(angle) * DEG_LAT_PER_M,
          TEST_ORIGIN.lon + (east + driftMps * t + 60 * Math.cos(angle)) * DEG_LON_PER_M,
          alt + 2 * t,
        ),
      );
    }
    return fixes;
  };
  // Run 12 km east, climb 300 s to 1800 m, glide east at 15 m/s through ESS
  // (15 km) toward goal (22 km).
  const pilot = (name: string, driftMps: number) => {
    const exitEast = 12_000 + driftMps * 300;
    const essAt = 920 + (15_000 - exitEast) / 15;
    return {
      name,
      fixes: [
        ...straightFixes(0, 600, 0, 1200, 20, 0, 1),
        ...driftClimb(610, 300, 12_000, 1200, driftMps),
        ...straightFixes(920, 600, exitEast, 1800, 15, -2, 1),
      ],
      turnpointResult: seqResult(
        [reach(1, 250, 5_000, 1200), reach(2, 500, 10_000, 1200), reach(3, essAt, 15_000, 1500)],
        3,
      ),
    };
  };
  const field = makeTestField([pilot('drifter', 4), pilot('still', 0)], { task: makeRaceTask() });
  const out = metric('race.final_glide_init').compute(field);
  const table = out.extraTables?.find((t) => t.title === 'Final glide through the air');
  const row = (name: string) => table!.rows.find((r) => r[0] === name)!;

  it('lists each pilot over the ground, the tailwind, and through the air', () => {
    expect(table!.columns.map((c) => c.header)).toEqual([
      'Pilot',
      'Over the ground',
      'Tailwind (km/h)',
      'Through the air',
    ]);
    expect(table!.footnotes).toEqual(['A negative tailwind is a headwind.']);
    expect(row('drifter')[1]).toBe(valueOf(out, 'drifter.igc')!.toFixed(1));
  });

  it('takes a tailwind off the committed ratio, and leaves still air alone', () => {
    // 4 m/s of drift = +14 km/h along the line to goal.
    expect(Number(row('drifter')[2])).toBeGreaterThanOrEqual(12);
    expect(Number(row('drifter')[2])).toBeLessThanOrEqual(16);
    // Through the air the glide needs |û − W/vg| of the ground ratio: with
    // vg ≈ 14 m/s and W = 4 m/s that is about 0.7.
    const ground = Number(row('drifter')[1]);
    expect(Number(row('drifter')[3]) / ground).toBeGreaterThan(0.6);
    expect(Number(row('drifter')[3]) / ground).toBeLessThan(0.8);
    expect(Math.abs(Number(row('still')[2]))).toBeLessThanOrEqual(1);
    expect(Number(row('still')[3])).toBeCloseTo(Number(row('still')[1]), 0);
  });

  it('counts how many glides the wind changed by 10% or more', () => {
    expect(out.fieldSummary).toEqual([
      'Through the air, the wind changed the committed glide by 10% or more for 1 of 2 pilots.',
    ]);
  });

  it('leaves the metric value itself as the ratio over the ground', () => {
    const drifter = field.pilots.find((p) => p.trackFile === 'drifter.igc')!;
    const last = drifter.thermals[drifter.thermals.length - 1];
    const exit = drifter.fixes[last.endIndex];
    const goal = field.task.turnpoints[4];
    const expected =
      (ellipsoidDistance(exit.latitude, exit.longitude, goal.waypoint.lat, goal.waypoint.lon) - goal.radius) /
      (last.endAltitude - 300);
    expect(valueOf(out, 'drifter.igc')).toBeCloseTo(expected, 3);
  });
});

describe('race.final_glide_init distance-gate anchoring (#626)', () => {
  // Alpha's shape from the synthetic field: climb to ~1800 m at 14 km east,
  // then glide. The task variants below move goal to 15 km east, so the
  // climb exits ~1 km short of goal.
  const alphaFixes = [
    ...straightFixes(0, 700, 0, 1200, 20, 0),
    ...circlingFixes(710, 300, 14_000, 1200, 2),
    ...straightFixes(1020, 400, 14_000, 1800, 15, -2.5),
  ];
  const preEssSeq = [
    reach(1, 250, 5_000, 1450),
    reach(2, 500, 10_000, 1300),
    reach(3, 1810, 15_000, 1500),
  ];

  function expectedRatio(field: FieldContext, goalIdx: number): number {
    const alpha = field.pilots.find((p) => p.trackFile === 'alpha.igc')!;
    expect(alpha.thermals.length).toBeGreaterThan(0);
    const lastThermal = alpha.thermals[alpha.thermals.length - 1];
    const exitFix = alpha.fixes[lastThermal.endIndex];
    const goal = field.task.turnpoints[goalIdx];
    const dist =
      ellipsoidDistance(exitFix.latitude, exitFix.longitude, goal.waypoint.lat, goal.waypoint.lon) -
      goal.radius;
    return dist / (lastThermal.endAltitude - 300);
  }

  it('computes when ESS and goal are co-located (zero-length final leg)', () => {
    // The standard "ESS at goal" layout: the goal cylinder sits on the same
    // waypoint as ESS, so the final ESS→goal leg is zero-length. The gate
    // must anchor to the MIDTP→ESS leg, not to 1.5 × 0.
    const task: XCTask = {
      taskType: 'CLASSIC',
      version: 1,
      turnpoints: [
        tp(0, 400, 'LAUNCH', 'TAKEOFF'),
        tp(5_000, 2_000, 'START', 'SSS'),
        tp(10_000, 400, 'MIDTP'),
        tp(15_000, 400, 'END', 'ESS'),
        tp(15_000, 400, 'GOALWP'),
      ],
      sss: { type: 'RACE', direction: 'ENTER' },
      goal: { type: 'CYLINDER' },
    };
    const seq = [...preEssSeq, reach(4, 1900, 15_000, 400)];
    const field = makeTestField(
      [{ name: 'alpha', fixes: alphaFixes, turnpointResult: seqResult(seq, 3) }],
      { task },
    );
    const out = metric('race.final_glide_init').compute(field);
    expect(valueOf(out, 'alpha.igc')).toBeCloseTo(expectedRatio(field, 4), 3);
  });

  it('computes when ESS is itself the final turnpoint', () => {
    const task: XCTask = {
      taskType: 'CLASSIC',
      version: 1,
      turnpoints: [
        tp(0, 400, 'LAUNCH', 'TAKEOFF'),
        tp(5_000, 2_000, 'START', 'SSS'),
        tp(10_000, 400, 'MIDTP'),
        tp(15_000, 400, 'END', 'ESS'),
      ],
      sss: { type: 'RACE', direction: 'ENTER' },
      goal: { type: 'CYLINDER' },
    };
    const field = makeTestField(
      [{ name: 'alpha', fixes: alphaFixes, turnpointResult: seqResult(preEssSeq, 3) }],
      { task },
    );
    const out = metric('race.final_glide_init').compute(field);
    expect(valueOf(out, 'alpha.igc')).toBeCloseTo(expectedRatio(field, 3), 3);
  });

  it('stays not-applicable for everyone when no leg clears 1 km', () => {
    const task: XCTask = {
      taskType: 'CLASSIC',
      version: 1,
      turnpoints: [
        tp(0, 400, 'LAUNCH', 'TAKEOFF'),
        tp(500, 200, 'START', 'SSS'),
        tp(800, 100, 'END', 'ESS'),
        tp(800, 100, 'GOALWP'),
      ],
      sss: { type: 'RACE', direction: 'ENTER' },
      goal: { type: 'CYLINDER' },
    };
    const seq = [reach(1, 610, 500, 1450), reach(2, 1810, 800, 1500)];
    const field = makeTestField(
      [{ name: 'alpha', fixes: alphaFixes, turnpointResult: seqResult(seq, 2) }],
      { task },
    );
    const out = metric('race.final_glide_init').compute(field);
    for (const v of out.perPilot) expect(v.value).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Real-field smoke test (kosci-loop-t1)
// ---------------------------------------------------------------------------

const KOSCI_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../samples/comps/kosci-loop-t1',
);

/** Score kosci-loop-t1 (deterministic synthetic PG race) and build the field. */
function buildKosciField(): FieldContext {
  const entries = readdirSync(KOSCI_DIR);
  const taskFile = entries.find((f) => f.endsWith('.xctsk'))!;
  const task = parseXCTask(readFileSync(join(KOSCI_DIR, taskFile), 'utf-8'));

  const pilots: PilotFlight[] = entries
    .filter((f) => f.endsWith('.igc'))
    .sort()
    .map((f) => {
      const igc = parseIGC(readFileSync(join(KOSCI_DIR, f), 'utf-8'));
      return { pilotName: igc.header.pilot || f, trackFile: join(KOSCI_DIR, f), fixes: igc.fixes };
    });

  const gapParams = resolveCompGapParams('pg', { scoring: 'PG' });
  gapParams.nominalDistance = 0.7 * calculateOptimizedTaskDistance(task);
  const result = scoreTask(task, pilots, gapParams);
  return buildFieldContext(task, pilots, result, 'pg');
}

describe('racecraft over kosci-loop-t1 (smoke)', () => {
  it('produces the horserace/waterfall and a sane time_behind correlation', () => {
    const kosci = buildKosciField();
    const report = evaluateField(kosci, RACECRAFT_METRICS);
    for (const m of report.metrics) {
      expect(m.error).toBeUndefined();
      expect(m.perPilot.length).toBe(kosci.pilots.length);
    }

    const behind = report.metrics.find((m) => m.id === 'race.time_behind')!;
    expect(behind.correlation).not.toBeNull();
    // Only ~7 of 44 pilots reach ESS on kosci-t1, and the fastest-at-ESS
    // pilots are the ones who then bombed on the return leg — so the
    // whole-field |ρ| is deterministic but moderate, not ≈1.
    expect(behind.correlation!.absRho).toBeGreaterThan(0.3);
    // The real sanity check: among pilots who MADE GOAL, rank is decided by
    // speed, so time behind at ESS must reproduce their order almost exactly.
    const valueByTrackFile = new Map(behind.perPilot.map((v) => [v.trackFile, v.value]));
    const goalPairs = kosci.pilots
      .map((p) => ({ p, v: valueByTrackFile.get(p.trackFile) ?? null }))
      .filter(({ p, v }) => p.score.madeGoal && v !== null);
    expect(goalPairs.length).toBeGreaterThanOrEqual(3);
    const rhoGoal = spearman(
      goalPairs.map(({ v }) => v!),
      goalPairs.map(({ p }) => p.score.rank),
    );
    expect(rhoGoal).toBeGreaterThan(0.9);
    expect(behind.extraTables![0].rows.length).toBeGreaterThan(0);

    const waterfall = report.metrics.find((m) => m.id === 'race.leg_time_lost')!;
    expect(waterfall.extraTables![0].rows.length).toBeGreaterThan(0);
    expect(waterfall.extraTables![0].columns.length).toBeGreaterThan(2);
  }, 120_000);
});
