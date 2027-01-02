// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * The open-distance metrics (analysis v35): the distance-craft family that
 * takes race craft's place, the low-save RATE that replaces the count, and
 * the distance `decision.km_between_climbs` divides on a task with no course.
 *
 * Tracks are drawn by hand so every expected number is worked out here from
 * the track, not read back from the code under test. Distances come out of
 * the WGS84 ellipsoid and the fixtures lay metres out on a flat grid, so a
 * figure is checked to a fraction of a percent, not to the last digit.
 */
import { describe, it, expect } from 'bun:test';
import type { IGCFix } from '../src/igc-parser';
import { ellipsoidDistance } from '../src/geo';
import {
  ALL_METRICS,
  aggregateComp,
  evaluateField,
  metricCopy,
  metricsForFormat,
  renderTaskAnalysis,
  type CategoricalReportSeries,
  type CompTaskResult,
  type FieldContext,
  type TaskAnalysisReport,
} from '../src/analysis';
import { ringDistances } from '../src/analysis/metrics/distance';
import { HOUR_MS, hourStartMs } from '../src/analysis/util';
import {
  CYLINDER_RADIUS,
  along,
  openDistanceField,
  pilot,
  valueFor,
} from './open-distance-test-helpers';
import {
  makeTestField,
  straightFixes,
  circlingFixes,
  createFix,
  BASE_TIME,
  TEST_ORIGIN,
  DEG_LAT_PER_M,
  DEG_LON_PER_M,
} from './field-test-helpers';

const metric = (report: TaskAnalysisReport, id: string) => {
  const m = report.metrics.find((x) => x.id === id);
  expect(m, id).toBeDefined();
  return m!;
};

/** A pilot's window in seconds and their scored distance in metres. */
function flown(field: FieldContext, name: string) {
  const p = pilot(field, name);
  expect(p.taskWindow).not.toBeNull();
  return {
    p,
    seconds: (p.taskWindow!.endMs - p.taskWindow!.startMs) / 1000,
    meters: p.score.flownDistance,
  };
}

/** Out east at `mps` for `seconds`, then a short way back so the landing is not the furthest fix. */
const outEast = (mps: number, seconds: number, startSeconds = 0): Array<[number, number]> => [
  [startSeconds, 0],
  [startSeconds + seconds, mps * seconds],
  [startSeconds + seconds + 60, mps * seconds - 300],
];

// ---------------------------------------------------------------------------
// Which report a metric is on
// ---------------------------------------------------------------------------

describe('metricsForFormat', () => {
  it('gives a race everything but the open-distance metrics', () => {
    const race = metricsForFormat(ALL_METRICS, false).map((m) => m.id);
    expect(race.some((id) => id.startsWith('dist.'))).toBe(false);
    expect(race).not.toContain('decision.low_save_rate');
    expect(race).toContain('decision.low_saves');
    expect(race).toContain('race.time_behind');
  });

  it('gives open distance its own family, and neither the course metrics nor the count', () => {
    const od = metricsForFormat(ALL_METRICS, true);
    expect(od.filter((m) => m.family === 'distance').map((m) => m.id)).toEqual([
      'dist.speed_made_good',
      'dist.time_on_task',
      'dist.launch_time',
      'dist.day_left',
      'dist.direction',
      'dist.track_efficiency',
      'dist.ring_time_behind',
      'dist.band_time_lost',
    ]);
    expect(od.some((m) => m.needsCourse)).toBe(false);
    expect(od.map((m) => m.id)).not.toContain('decision.low_saves');
    expect(od.map((m) => m.id)).toContain('decision.low_save_rate');
  });

  it('keeps every short label inside a table column', () => {
    for (const m of ALL_METRICS.filter((x) => x.openDistance === 'only')) {
      expect(m.shortLabel, m.id).toBeDefined();
      expect(m.shortLabel!.length, m.id).toBeLessThanOrEqual(10);
    }
  });
});

// ---------------------------------------------------------------------------
// Faster or longer: the score taken apart
// ---------------------------------------------------------------------------

describe('dist.speed_made_good and dist.time_on_task', () => {
  it('are the scored distance over the window, and the window', () => {
    const field = openDistanceField([
      { name: 'a', fixes: along(outEast(12, 3_000)) },
      { name: 'b', fixes: along(outEast(10, 2_400)) },
      { name: 'c', fixes: along(outEast(10, 1_200)) },
    ]);
    const report = evaluateField(field);
    for (const name of ['a', 'b', 'c']) {
      const { seconds, meters } = flown(field, name);
      expect(valueFor(report, 'dist.time_on_task', name)).toBeCloseTo(seconds / 60, 9);
      expect(valueFor(report, 'dist.speed_made_good', name)).toBeCloseTo(
        meters / 1000 / (seconds / 3600),
        9,
      );
    }
    // 'a' flew 36 km east at 12 m/s (43.2 km/h); the window opens a little
    // way out and the distance is counted from the cylinder's edge.
    expect(valueFor(report, 'dist.speed_made_good', 'a')!).toBeGreaterThan(42.5);
    expect(valueFor(report, 'dist.speed_made_good', 'a')!).toBeLessThan(43.5);
    // Speed × time is the score: the two parts multiply back to it.
    const speed = valueFor(report, 'dist.speed_made_good', 'b')!;
    const minutes = valueFor(report, 'dist.time_on_task', 'b')!;
    expect((speed * minutes) / 60).toBeCloseTo(flown(field, 'b').meters / 1000, 6);
  });

  it('are the two parts of the score, kept out of the behaviour ranking', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(12, 3_000)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
      ]),
    );
    expect(metric(report, 'dist.speed_made_good').outcome).toBe(true);
    expect(metric(report, 'dist.time_on_task').outcome).toBe(true);
    expect(report.metrics.filter((m) => m.outcome).map((m) => m.id)).toEqual([
      'dist.speed_made_good',
      'dist.time_on_task',
    ]);
  });

  it('says the field flew LONGER when everyone flew at one speed', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(10, 3_600)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
        { name: 'c', fixes: along(outEast(10, 1_200)) },
      ]),
    );
    const summary = metric(report, 'dist.speed_made_good').fieldSummary!;
    expect(summary[0]).toContain('mostly flew longer');
    expect(summary[0]).toMatch(/time on task accounts for (9\d|100)% of the spread/);
    expect(summary[1]).toMatch(/^Speeds made good ran from \d+\.\d to \d+\.\d km\/h/);
  });

  it('says the field flew FASTER when everyone flew for one time', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(14, 2_400)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
        { name: 'c', fixes: along(outEast(7, 2_400)) },
      ]),
    );
    const summary = metric(report, 'dist.speed_made_good').fieldSummary!;
    expect(summary[0]).toContain('mostly flew faster');
  });

  it('gives no speed to a flight of under ten minutes, which still has a time', () => {
    const field = openDistanceField([
      { name: 'a', fixes: along(outEast(10, 2_400)) },
      { name: 'hop', fixes: along(outEast(10, 400)) },
    ]);
    const report = evaluateField(field);
    expect(flown(field, 'hop').seconds).toBeLessThan(600);
    expect(valueFor(report, 'dist.speed_made_good', 'hop')).toBeNull();
    expect(valueFor(report, 'dist.time_on_task', 'hop')).not.toBeNull();
  });

  it('has nothing for a pilot who never left the cylinder', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(10, 2_400)) },
        { name: 'stayed', fixes: along([[0, 0], [300, 600], [600, 0]]) },
      ]),
    );
    expect(valueFor(report, 'dist.speed_made_good', 'stayed')).toBeNull();
    expect(valueFor(report, 'dist.time_on_task', 'stayed')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Launch time
// ---------------------------------------------------------------------------

describe('dist.launch_time', () => {
  it('is the minutes after the first take-off in the field', () => {
    const field = openDistanceField([
      { name: 'first', fixes: along(outEast(10, 1_200, 0)) },
      { name: 'second', fixes: along(outEast(10, 2_400, 600)) },
      { name: 'third', fixes: along(outEast(10, 3_000, 1_500)) },
    ]);
    const report = evaluateField(field);
    const takeoff = (name: string) => {
      const p = pilot(field, name);
      return p.fixes[p.takeoffIndex].time;
    };
    expect(valueFor(report, 'dist.launch_time', 'first')).toBe(0);
    expect(valueFor(report, 'dist.launch_time', 'second')).toBeCloseTo(
      (takeoff('second') - takeoff('first')) / 60_000,
      9,
    );
    // Ten and twenty-five minutes later, give or take the take-off detector.
    expect(valueFor(report, 'dist.launch_time', 'second')!).toBeCloseTo(10, 0);
    expect(valueFor(report, 'dist.launch_time', 'third')!).toBeCloseTo(25, 0);
    expect(metric(report, 'dist.launch_time').direction).toBe('neutral');
  });

  it('does not let a track from another day be the first pilot', () => {
    // Three days early: the wrong file sent in for this task.
    const threeDays = 3 * 86_400;
    const field = openDistanceField([
      { name: 'first', fixes: along(outEast(10, 1_200, 0)) },
      { name: 'second', fixes: along(outEast(10, 2_400, 600)) },
      { name: 'third', fixes: along(outEast(10, 3_000, 1_500)) },
      { name: 'wrongday', fixes: along(outEast(10, 1_200, -threeDays)) },
    ]);
    const report = evaluateField(field);
    expect(valueFor(report, 'dist.launch_time', 'wrongday')).toBeNull();
    expect(valueFor(report, 'dist.launch_time', 'first')).toBe(0);
    expect(valueFor(report, 'dist.launch_time', 'second')!).toBeCloseTo(10, 0);
    expect(metric(report, 'dist.launch_time').fieldSummary).toEqual([
      'One pilot took off more than 12 hours from the rest of the field and has no value. ' +
        'Such a track is probably from another day.',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Day left
// ---------------------------------------------------------------------------

/** A climb over launch, then `legs` of glide-and-climb going east, 12 m/s. */
function climbingFlight(
  legs: number,
  glideSeconds: number,
  startSeconds = 0,
  interval = 5,
): IGCFix[] {
  const fixes: IGCFix[] = [...circlingFixes(startSeconds, 300, 0, 800, 2, interval)];
  let t = startSeconds + 305;
  let east = 60;
  for (let i = 0; i < legs; i++) {
    fixes.push(...straightFixes(t, glideSeconds, east, 1400, 12, -0.8, interval));
    t += glideSeconds + 5;
    east += 12 * glideSeconds + 60;
    fixes.push(...circlingFixes(t, 300, east, 1400 - 0.8 * glideSeconds, 2, interval));
    t += 305;
    east += 60;
  }
  fixes.push(...straightFixes(t, glideSeconds, east, 1400, 12, -0.8, interval));
  return fixes;
}

describe('dist.day_left', () => {
  /** The rule, worked again here: the end of the last hour holding 20% or
   * more of the busiest hour's climbs. */
  function expectedEndOfLift(field: FieldContext): number {
    const counts = new Map<number, number>();
    for (const shared of field.sharedThermals) {
      for (const use of shared.uses) {
        const h = hourStartMs(use.startMs);
        counts.set(h, (counts.get(h) ?? 0) + 1);
      }
    }
    const busiest = Math.max(...counts.values());
    const kept = [...counts.entries()].filter(([, n]) => n >= 0.2 * busiest).map(([h]) => h);
    return Math.max(...kept) + HOUR_MS;
  }

  it('is the minutes from the furthest point to the end of the day’s lift', () => {
    const field = openDistanceField([
      { name: 'a', fixes: climbingFlight(3, 700) },
      { name: 'b', fixes: climbingFlight(2, 600) },
      { name: 'c', fixes: climbingFlight(1, 500) },
    ]);
    const report = evaluateField(field);
    const end = expectedEndOfLift(field);
    for (const name of ['a', 'b', 'c']) {
      const p = pilot(field, name);
      expect(valueFor(report, 'dist.day_left', name)).toBeCloseTo(
        (end - p.taskWindow!.endMs) / 60_000,
        9,
      );
    }
    // Who flew furthest stopped latest, so had the least day left.
    expect(valueFor(report, 'dist.day_left', 'a')!).toBeLessThan(
      valueFor(report, 'dist.day_left', 'c')!,
    );
    const table = metric(report, 'dist.day_left').extraTables![0];
    expect(table.title).toBe('End of the day’s lift');
    expect(table.rows[1][1]).toEqual({ t: new Date(end).toISOString() });
  });

  it('does not let one late climb stretch the day', () => {
    // Five pilots climb in the first hour; one of them takes a last, lone
    // climb in the next. One climb is under a fifth of the busiest hour's.
    const short = (name: string) => ({ name, fixes: climbingFlight(1, 400) });
    const late = { name: 'late', fixes: climbingFlight(3, 1_000) };
    const field = openDistanceField([late, short('b'), short('c'), short('d'), short('e')]);
    const firstHour = hourStartMs(BASE_TIME.getTime());
    const counts = new Map<number, number>();
    for (const shared of field.sharedThermals) {
      for (const use of shared.uses) {
        const h = hourStartMs(use.startMs);
        counts.set(h, (counts.get(h) ?? 0) + 1);
      }
    }
    const lateHour = Math.max(...counts.keys());
    expect(lateHour).toBeGreaterThan(firstHour);
    expect(counts.get(lateHour)! < 0.2 * Math.max(...counts.values())).toBe(true);

    const report = evaluateField(field);
    const end = expectedEndOfLift(field);
    expect(end).toBeLessThanOrEqual(lateHour);
    // The late pilot was still going after the day "ended": a negative value.
    expect(valueFor(report, 'dist.day_left', 'late')!).toBeLessThan(0);
  });

  it('has no value on a day with no climbs at all', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(12, 3_000)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
      ]),
    );
    expect(valueFor(report, 'dist.day_left', 'a')).toBeNull();
    expect(metric(report, 'dist.day_left').extraTables).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Direction
// ---------------------------------------------------------------------------

/**
 * Circles whose centre drifts east at `driftMps` — a climb in a westerly —
 * then a glide away on `bearingDeg` at 12 m/s for `glideSeconds`, and a
 * short way back.
 */
function driftThenGlide(bearingDeg: number, glideSeconds: number, driftMps = 4): IGCFix[] {
  const fixes: IGCFix[] = [];
  const radius = 60;
  const climbSeconds = 400;
  for (let t = 0; t <= climbSeconds; t += 2) {
    const angle = (2 * Math.PI * t) / 20;
    fixes.push(
      createFix(
        t,
        TEST_ORIGIN.lat + radius * Math.sin(angle) * DEG_LAT_PER_M,
        TEST_ORIGIN.lon + (driftMps * t + radius * Math.cos(angle)) * DEG_LON_PER_M,
        800 + 2 * t,
      ),
    );
  }
  const east0 = driftMps * climbSeconds;
  const rad = (bearingDeg * Math.PI) / 180;
  const total = glideSeconds + 60;
  for (let t = 5; t <= total; t += 5) {
    // Out for glideSeconds, then back along the same line.
    const d = t <= glideSeconds ? 12 * t : 12 * glideSeconds - 5 * (t - glideSeconds);
    fixes.push(
      createFix(
        climbSeconds + t,
        TEST_ORIGIN.lat + d * Math.cos(rad) * DEG_LAT_PER_M,
        TEST_ORIGIN.lon + (east0 + d * Math.sin(rad)) * DEG_LON_PER_M,
        1600 - 0.5 * t,
      ),
    );
  }
  return fixes;
}

describe('dist.direction', () => {
  it('is the angle between the scored line and straight downwind', () => {
    const field = openDistanceField([
      { name: 'downwind', fixes: driftThenGlide(90, 2_400) },
      { name: 'across', fixes: driftThenGlide(0, 2_000) },
      { name: 'between', fixes: driftThenGlide(45, 1_600) },
    ]);
    const report = evaluateField(field);
    const m = metric(report, 'dist.direction');
    // The climbs drifted east at 4 m/s: a wind of about 14 km/h from 270°.
    expect(m.fieldSummary!.join(' ')).toMatch(/Straight downwind was towards E: the whole-task wind was [\d.]+ km\/h from W\./);
    const angle = (name: string) => valueFor(report, 'dist.direction', name)!;
    expect(angle('downwind')).toBeLessThan(8);
    // 'across' flew north from where the climb left it, 1.6 km east of the
    // centre the scored line is drawn from, so a little under 90°.
    expect(angle('across')).toBeGreaterThan(75);
    expect(angle('across')).toBeLessThan(95);
    expect(angle('between')).toBeGreaterThan(30);
    expect(angle('between')).toBeLessThan(50);
    expect(m.fieldSummary![0]).toMatch(/^The 3 scored lines of 5 km or more ran towards [NESW]{1,3} on average, /);
  });

  it('has no value without a wind, and says why', () => {
    const report = evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(12, 3_000)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
      ]),
    );
    expect(valueFor(report, 'dist.direction', 'a')).toBeNull();
    const summary = metric(report, 'dist.direction').fieldSummary!;
    // Both flew due east.
    expect(summary[0]).toContain('ran towards E on average');
    expect(summary[1]).toBe('No angle to the wind: the field’s circling gave no wind estimate.');
  });

  it('has no value for a scored line of under 5 km', () => {
    const field = openDistanceField([
      { name: 'far', fixes: driftThenGlide(90, 2_400) },
      { name: 'near', fixes: driftThenGlide(90, 120) },
    ]);
    expect(pilot(field, 'near').score.flownDistance).toBeLessThan(5_000);
    const report = evaluateField(field);
    expect(valueFor(report, 'dist.direction', 'near')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Track efficiency
// ---------------------------------------------------------------------------

describe('dist.track_efficiency', () => {
  it('is 100% for a straight flight and less for one that doubles back', () => {
    const field = openDistanceField([
      { name: 'straight', fixes: along(outEast(10, 3_000)) },
      {
        name: 'dogleg',
        // 20 km out, 5 km back, then out to 30 km: 40 km flown for 30.
        fixes: along([
          [0, 0],
          [2_000, 20_000],
          [2_500, 15_000],
          [4_000, 30_000],
          [4_060, 29_700],
        ]),
      },
    ]);
    const report = evaluateField(field);
    expect(valueFor(report, 'dist.track_efficiency', 'straight')!).toBeCloseTo(100, 3);
    // The window opens at 1,100 m east: 28.9 km straight over 38.9 km flown.
    expect(valueFor(report, 'dist.track_efficiency', 'dogleg')!).toBeCloseTo(
      (100 * 28_900) / 38_900,
      1,
    );
  });

  it('does not count circling as path', () => {
    const field = openDistanceField([
      { name: 'a', fixes: climbingFlight(3, 700) },
      { name: 'b', fixes: climbingFlight(2, 600) },
    ]);
    const report = evaluateField(field);
    expect(pilot(field, 'a').thermals.length).toBeGreaterThan(2);
    // Fifteen minutes of 60 m circles is 28 km of flying round in them.
    expect(valueFor(report, 'dist.track_efficiency', 'a')!).toBeGreaterThan(97);
  });

  it('leaves out a logger slower than the 10 s the path is read at', () => {
    const coarse: IGCFix[] = [];
    for (let t = 0; t <= 3_000; t += 20) {
      coarse.push(createFix(t, TEST_ORIGIN.lat, TEST_ORIGIN.lon + 10 * t * DEG_LON_PER_M, 1500));
    }
    const report = evaluateField(
      openDistanceField([
        { name: 'fine', fixes: along(outEast(10, 3_000)) },
        { name: 'coarse', fixes: coarse },
      ]),
    );
    const m = metric(report, 'dist.track_efficiency');
    const idx = report.pilots.findIndex((p) => p.trackFile === 'coarse.igc');
    expect(m.perPilot[idx].value).toBeNull();
    expect(m.perPilot[idx].note).toContain('instrument records every 20 s');
    expect(valueFor(report, 'dist.track_efficiency', 'fine')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------

describe('ringDistances', () => {
  it('cuts the furthest flight into round steps, twelve rings at most', () => {
    expect(ringDistances(89_200)).toEqual([10, 20, 30, 40, 50, 60, 70, 80].map((k) => k * 1000));
    expect(ringDistances(34_950)).toEqual([5, 10, 15, 20, 25, 30].map((k) => k * 1000));
    expect(ringDistances(120_500)).toHaveLength(12);
    // A thirteenth 10 km ring is one too many: the next step up is 25 km.
    expect(ringDistances(130_000)).toEqual([25, 50, 75, 100, 125].map((k) => k * 1000));
    expect(ringDistances(4_200)).toEqual([500, 1000, 1500, 2000, 2500, 3000, 3500, 4000]);
  });

  it('draws none when nobody got as far as the first', () => {
    expect(ringDistances(0)).toEqual([]);
    expect(ringDistances(300)).toEqual([]);
  });
});

describe('the ring race and the band waterfall', () => {
  // Due east at a steady speed, so a ring's crossing time is arithmetic:
  // a ring r metres past the edge is at r + 1,050 m east.
  //   a  12 m/s to 36 km   window opens at 90 s  (1,080 m)
  //   b  10 m/s to 24 km   window opens at 110 s (1,100 m)
  //   c  10 m/s to 12 km   window opens at 110 s
  const field = () =>
    openDistanceField([
      { name: 'a', fixes: along(outEast(12, 3_000)) },
      { name: 'b', fixes: along(outEast(10, 2_400)) },
      { name: 'c', fixes: along(outEast(10, 1_200)) },
    ]);
  const elapsed = (mps: number, opensAt: number, ring: number) =>
    (ring + CYLINDER_RADIUS) / mps - opensAt;
  const series = (report: TaskAnalysisReport, id: string) =>
    metric(report, id).extraSeries![0] as CategoricalReportSeries;
  const points = (s: CategoricalReportSeries, name: string) =>
    s.perPilot.find((p) => p.trackFile === `${name}.igc`)!.points;

  it('draws 5 km rings out to the furthest flight', () => {
    const s = series(evaluateField(field()), 'dist.ring_time_behind');
    expect(s.kind).toBe('horserace');
    expect(s.id).toBe('dist.ring_time_behind.horserace');
    expect(s.xLabels).toEqual(['5 km', '10 km', '15 km', '20 km', '25 km', '30 km']);
    expect(s.xDistancesMeters).toEqual([5_000, 10_000, 15_000, 20_000, 25_000, 30_000]);
    expect(s.yUnit).toBe('min');
  });

  it('times each pilot to each ring, against the fastest there', () => {
    const report = evaluateField(field());
    const s = series(report, 'dist.ring_time_behind');
    // 'a' is fastest everywhere; 'b' and 'c' fly the same line at 10 m/s.
    expect(points(s, 'a')).toEqual([0, 0, 0, 0, 0, 0]);
    const behind = (ring: number) => (elapsed(10, 110, ring) - elapsed(12, 90, ring)) / 60;
    const b = points(s, 'b');
    expect(b[0]!).toBeCloseTo(behind(5_000), 1);
    expect(b[3]!).toBeCloseTo(behind(20_000), 1);
    // 'b' scored about 22.9 km and 'c' about 10.9 km: no ring past those.
    expect(b.slice(4)).toEqual([null, null]);
    expect(points(s, 'c').slice(2)).toEqual([null, null, null, null]);
    expect(points(s, 'c')[1]!).toBeCloseTo(behind(10_000), 1);
  });

  it('reads the value at the furthest ring half the field reached', () => {
    const report = evaluateField(field());
    const m = metric(report, 'dist.ring_time_behind');
    // Three pilots: two reached 20 km, one reached 25 km.
    expect(m.fieldSummary).toEqual([
      'The value is read at the 20 km ring, which 2 of 3 pilots reached.',
    ]);
    expect(valueFor(report, 'dist.ring_time_behind', 'a')).toBe(0);
    expect(valueFor(report, 'dist.ring_time_behind', 'b')!).toBeCloseTo(
      (elapsed(10, 110, 20_000) - elapsed(12, 90, 20_000)) / 60,
      1,
    );
    expect(valueFor(report, 'dist.ring_time_behind', 'c')).toBeNull();
  });

  it('times each band against the winner, and names its edges', () => {
    const report = evaluateField(field());
    const s = series(report, 'dist.band_time_lost');
    expect(s.kind).toBe('waterfall');
    expect(s.xLabels[0]).toBe('0 km→5 km');
    expect(s.xLabels[5]).toBe('25 km→30 km');
    expect(s.xDistancesMeters).toEqual([0, 5_000, 10_000, 15_000, 20_000, 25_000, 30_000]);
    expect(s.yUnit).toBe('s');
    // The winner against themselves.
    expect(points(s, 'a')).toEqual([0, 0, 0, 0, 0, 0]);
    // 5 km at 10 m/s is 500 s, at 12 m/s 416.7 s.
    expect(points(s, 'b')[1]!).toBeCloseTo(500 - 5_000 / 12, 0);
    expect(points(s, 'b')[4]).toBeNull();
  });

  it('gives the MEAN loss for each band against the three fastest, not the sum', () => {
    const report = evaluateField(field());
    // Band times in seconds. First band: from the window's own start.
    const first = { a: elapsed(12, 90, 5_000), b: elapsed(10, 110, 5_000) };
    const fast = 5_000 / 12;
    const slow = 500;
    const lossesB = [
      first.b - (first.a + first.b + first.b) / 3, // a, b and c crossed it
      slow - (fast + slow + slow) / 3,
      slow - (fast + slow) / 2, // only a and b got this far
      slow - (fast + slow) / 2,
    ];
    const meanMinutes = lossesB.reduce((x, y) => x + y, 0) / lossesB.length / 60;
    expect(valueFor(report, 'dist.band_time_lost', 'b')!).toBeCloseTo(meanMinutes, 1);
    // The fastest through every band loses nothing.
    expect(valueFor(report, 'dist.band_time_lost', 'a')).toBe(0);
    const idx = report.pilots.findIndex((p) => p.trackFile === 'b.igc');
    expect(metric(report, 'dist.band_time_lost').perPilot[idx].note).toBe('over 4 bands');
  });

  it('does not time a ring the pilot took off beyond', () => {
    // Takes off 8 km east of the centre: 6.95 km past the edge already.
    const outside: Array<[number, number]> = [
      [0, 8_000],
      [2_000, 28_000],
      [2_060, 27_700],
    ];
    const f = openDistanceField([
      { name: 'a', fixes: along(outEast(12, 3_000)) },
      { name: 'out', fixes: along(outside) },
    ]);
    const report = evaluateField(f);
    const race = points(series(report, 'dist.ring_time_behind'), 'out');
    expect(race[0]).toBeNull(); // the 5 km ring
    expect(race[1]).not.toBeNull(); // the 10 km ring
    const bands = points(series(report, 'dist.band_time_lost'), 'out');
    expect(bands[0]).toBeNull();
    expect(bands[1]).toBeNull(); // 5→10 km: no instant at its near edge
    expect(bands[2]).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The decision family on open distance
// ---------------------------------------------------------------------------

describe('decision metrics on an open-distance task', () => {
  const field = () =>
    openDistanceField([
      { name: 'a', fixes: climbingFlight(3, 700) },
      { name: 'b', fixes: climbingFlight(2, 600) },
      { name: 'c', fixes: climbingFlight(1, 300) },
    ]);

  it('gives low saves as a rate for each hour on task', () => {
    const f = field();
    const report = evaluateField(f);
    const m = metric(report, 'decision.low_save_rate');
    expect(m.unit).toBe('/h');
    for (const name of ['a', 'b']) {
      const { seconds } = flown(f, name);
      expect(seconds).toBeGreaterThanOrEqual(1_800);
      const count = valueFor(report, 'decision.low_save_rate', name)! * (seconds / 3600);
      // A whole number of saves, whatever it is.
      expect(Math.abs(count - Math.round(count))).toBeLessThan(1e-9);
      const idx = report.pilots.findIndex((p) => p.trackFile === `${name}.igc`);
      expect(m.perPilot[idx].note).toMatch(
        Math.round(count) === 0 ? /^no low save in \d+ min$/ : new RegExp(`^${Math.round(count)} low save`),
      );
    }
    // Under half an hour on task: one save would read as two an hour or more.
    expect(flown(f, 'c').seconds).toBeLessThan(1_800);
    expect(valueFor(report, 'decision.low_save_rate', 'c')).toBeNull();
  });

  it('divides the straight line of the window by its climbs', () => {
    // A 1 s logger: this metric leaves out one that records every 5 s.
    const f = openDistanceField([
      { name: 'a', fixes: climbingFlight(3, 700, 0, 1) },
      { name: 'b', fixes: climbingFlight(2, 600, 0, 1) },
    ]);
    const report = evaluateField(f);
    const { p } = flown(f, 'a');
    const first = p.fixes.find((x) => x.time >= p.taskWindow!.startMs)!;
    const last = [...p.fixes].reverse().find((x) => x.time <= p.taskWindow!.endMs)!;
    const line = ellipsoidDistance(first.latitude, first.longitude, last.latitude, last.longitude);
    expect(line).toBeGreaterThan(20_000);
    const climbs = p.thermals.filter((t) => {
      const ms = p.fixes[t.startIndex].time;
      return ms >= p.taskWindow!.startMs && ms <= p.taskWindow!.endMs;
    }).length;
    expect(climbs).toBeGreaterThan(0);
    expect(valueFor(report, 'decision.km_between_climbs', 'a')).toBeCloseTo(line / 1000 / climbs, 9);
  });

  it('explains that distance for an open-distance report only', () => {
    const od = metric(evaluateField(field()), 'decision.km_between_climbs');
    expect(od.explanation).toContain('straight-line distance from the start of the pilot’s time on task');
    expect(od.explanation).not.toContain('scored flown distance');

    const race = metric(
      evaluateField(
        makeTestField([
          { name: 'p1', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
          { name: 'p2', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
        ]),
      ),
      'decision.km_between_climbs',
    );
    expect(race.explanation).toContain('scored flown distance');
  });
});

// ---------------------------------------------------------------------------
// The text report and the comp aggregate
// ---------------------------------------------------------------------------

describe('open-distance report text', () => {
  const report = () =>
    evaluateField(
      openDistanceField([
        { name: 'a', fixes: climbingFlight(3, 700) },
        { name: 'b', fixes: climbingFlight(2, 600) },
        { name: 'c', fixes: climbingFlight(1, 500) },
      ]),
    );

  it('prints the family, and the two parts of the score apart from the behaviours', () => {
    const text = renderTaskAnalysis(report());
    expect(text).toContain('--- Distance craft ');
    expect(text).not.toContain('--- Race craft ');
    expect(text).toContain('The score taken apart — distance is speed made good × time on task');
    expect(text).not.toContain('Outcome checks');
    expect(text).toContain('Ring race — minutes behind the fastest pilot at each distance');
    expect(text).toContain('Band waterfall — band time vs the task winner');
  });
});

describe('comp aggregate of open-distance tasks', () => {
  const od = () =>
    evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(12, 3_000)) },
        { name: 'b', fixes: along(outEast(10, 2_400)) },
      ]),
    );
  const race = () =>
    evaluateField(
      makeTestField([
        { name: 'a', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
        { name: 'b', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
      ]),
    );
  const task = (label: string, report: TaskAnalysisReport): CompTaskResult => ({
    label,
    report,
    pilotKeyByTrackFile: Object.fromEntries(report.pilots.map((p) => [p.trackFile, p.pilotName])),
    totals: report.pilots.map((p, i) => ({
      trackFile: p.trackFile,
      pilotName: p.pilotName,
      totalScore: 1000 - i,
    })),
  });

  it('says so when every task was open distance', () => {
    const agg = aggregateComp([task('T1', od()), task('T2', od())]);
    expect(agg.format).toBe('open-distance');
    expect(agg.metrics.map((m) => m.id)).toContain('dist.launch_time');
    expect(agg.metrics.map((m) => m.id)).not.toContain('race.time_behind');
  });

  it('carries no format for a race comp, or a mixed one', () => {
    expect('format' in aggregateComp([task('T1', race()), task('T2', race())])).toBe(false);
    expect('format' in aggregateComp([task('T1', od()), task('T2', race())])).toBe(false);
    expect('format' in aggregateComp([])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The wording of an open-distance report (v36)
// ---------------------------------------------------------------------------

/**
 * The metric explanations were written for a race. An open-distance report
 * prints its own wording, resolved into the report, so no page or table has
 * to know the format. The race wording must not move: a race report is byte
 * for byte what it was.
 */
describe('open-distance wording', () => {
  /** Words that name a thing an open-distance task does not have. */
  const RACE_WORDS = /after the start|down the course|speed-section|race time|GAP rank|\blegs?\b/;

  const odReport = () =>
    evaluateField(
      openDistanceField([
        { name: 'a', fixes: along(outEast(12, 3_000)) },
        { name: 'b', fixes: along(outEast(10, 2_400, 300)) },
        { name: 'c', fixes: along(outEast(9, 1_800, 600)) },
      ]),
    );
  const raceReport = () =>
    evaluateField(
      makeTestField([
        { name: 'p1', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
        { name: 'p2', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
      ]),
    );

  it('names nothing an open-distance task does not have, in any label or explanation', () => {
    for (const m of odReport().metrics) {
      expect(m.label, m.id).not.toMatch(RACE_WORDS);
      expect(m.explanation, m.id).not.toMatch(RACE_WORDS);
      for (const text of Object.values(m.winning ?? {})) {
        expect(text, m.id).not.toMatch(/\brace\b/);
      }
      for (const line of m.fieldSummary ?? []) expect(line, m.id).not.toMatch(RACE_WORDS);
      for (const p of m.perPilot) {
        if (p.note) expect(p.note, m.id).not.toMatch(RACE_WORDS);
      }
    }
  });

  it('carries the approved label, badge, explanation and summary of the search share', () => {
    const m = metric(odReport(), 'decision.search_fraction');
    expect(m.label).toBe('Share of flying time spent hunting for the next climb');
    expect(m.winning).toEqual({
      more: 'Spending the flight hunting for climbs',
      less: 'Finding the next climb without hunting',
    });
    expect(m.explanation).toBe(
      'Time that goes into neither a climb nor progress away from take-off. This is the time ' +
        'spent to find lift, to stay up, and to decide what to do next. The value is the share of ' +
        'the measured flight, from the last departure from the take-off cylinder to the furthest ' +
        'point, in which the pilot neither climbed in a thermal nor glided with real net speed. A ' +
        'lower value means less time lost between climbs.',
    );
    expect(m.fieldSummary?.[0]).toMatch(
      /^Phase shares of the measured flight across the field, median \(middle half\): climb \d+% \(\d+–\d+%\) · glide \d+% \(\d+–\d+%\) · search \d+% \(\d+–\d+%\)$/,
    );
  });

  it('names the wind table an open-distance report has, and not the one by leg', () => {
    const m = metric(odReport(), 'day.wind');
    expect(m.label).toBe('The day’s wind, hour by hour');
    expect(m.explanation).toContain('We then combine the estimates by hour of day.');
  });

  it('compares the glide L/D of the whole measured flight, with no note about legs', () => {
    const m = metric(odReport(), 'glide.ld_vs_field');
    expect(m.explanation).toContain("pilot's glide-phase L/D over the measured flight");
    expect(m.explanation).toContain('we skip a pilot who loses less than 100 m');
    expect(m.perPilot.every((p) => p.note === undefined)).toBe(true);
  });

  it('says "on task" where the race explanation says "after the start"', () => {
    const od = odReport();
    for (const id of [
      'climb.selectivity',
      'climb.departure_band',
      'glide.dolphin_fraction',
      'glide.speed',
      'gaggle.marker_usage',
      'gaggle.affinity',
      'decision.altitude_floor',
      'decision.low_save_rate',
    ]) {
      expect(metric(od, id).explanation, id).toContain('on task');
    }
    expect(metric(od, 'decision.altitude_floor').explanation).toContain(
      'A high value is a flight with height in reserve',
    );
    expect(metric(od, 'decision.altitude_floor').explanation).toContain(
      'We do not count a sled run or the last glide',
    );
    expect(metric(od, 'gaggle.affinity').explanation).toMatch(
      /^Whether the pilot flew with other pilots or alone\./,
    );
  });

  it('leaves every word of a race report as it was', () => {
    const byId = new Map(ALL_METRICS.map((m) => [m.id, m]));
    for (const m of raceReport().metrics) {
      const own = byId.get(m.id)!;
      expect(m.label, m.id).toBe(own.label);
      expect(m.explanation, m.id).toBe(own.explanation);
      expect(m.winning, m.id).toEqual(own.winning);
    }
    expect(metric(raceReport(), 'decision.search_fraction').label).toBe(
      'Share of race time spent hunting for the next climb',
    );
  });

  it('resolves through metricCopy, the one place the override is applied', () => {
    const search = ALL_METRICS.find((m) => m.id === 'decision.search_fraction')!;
    expect(metricCopy(search, false).label).toBe(search.label);
    expect(metricCopy(search, true).label).toBe(search.openDistanceCopy!.label!);
    // A metric with no override reads the same on both.
    const core = ALL_METRICS.find((m) => m.id === 'climb.time_to_core')!;
    expect(metricCopy(core, true)).toEqual(metricCopy(core, false));
  });

  it('heads the command-line ranking with the rank it is measured against', () => {
    expect(renderTaskAnalysis(odReport())).toContain(
      'Metric separation ranking (Spearman ρ vs rank by distance)',
    );
    expect(renderTaskAnalysis(raceReport())).toContain(
      'Metric separation ranking (Spearman ρ vs GAP rank)',
    );
  });
});
