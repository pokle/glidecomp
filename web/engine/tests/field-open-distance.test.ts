// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Task analysis of an open-distance task (TASK_ANALYSIS_VERSION 33).
 *
 * An open-distance task is one take-off cylinder: no start to cross and no
 * goal. Until v33 every "after the start" metric read `sssMs`, which such a
 * task never has, so the analysis was refused. The task window
 * (src/analysis/task-window.ts) is the same idea under a name that does not
 * care which format scored the task.
 *
 * What this file pins:
 *  - a race pilot's window is exactly the old test (start reaching → landing),
 *    and a race report carries no trace of the new fields;
 *  - an open-distance pilot's window runs from their LAST exit from the
 *    take-off cylinder to their furthest fix, and a pilot who never leaves
 *    has none;
 *  - gaggle detection leaves out the take-off cylinder, as it leaves out the
 *    start cylinder of a race;
 *  - the report says it is open distance, states how far the field went
 *    where a race states its goal share, and leaves out the metrics that
 *    need a course.
 *
 * The open-distance fields here are scored by the real scorer, so the window
 * is tested against the furthest fix the published distance is measured to.
 */
import { describe, it, expect } from 'bun:test';
import type { IGCFix } from '../src/igc-parser';
import type { XCTask } from '../src/xctsk-parser';
import type { PilotFlight } from '../src/gap-scoring';
import type { TurnpointReaching } from '../src/turnpoint-sequence';
import { scoreOpenDistance } from '../src/open-distance-scoring';
import {
  ALL_METRICS,
  buildFieldContext,
  evaluateField,
  renderTaskAnalysis,
  spearmanNoiseFloor,
  type FieldContext,
  type TaskAnalysisReport,
} from '../src/analysis';
import { openDistanceDeparture, openDistanceTaskWindow } from '../src/analysis/task-window';
import {
  makeTestField,
  straightFixes,
  circlingFixes,
  createFix,
  BASE_TIME,
  TEST_ORIGIN,
  DEG_LON_PER_M,
} from './field-test-helpers';

// Off the round kilometre on purpose: no fix of a 10 m/s track sits on the edge.
const CYLINDER_RADIUS = 1_050;

/** One take-off cylinder at TEST_ORIGIN — the whole of an open-distance task. */
function openDistanceTask(radius = CYLINDER_RADIUS): XCTask {
  return {
    taskType: 'OPEN-DISTANCE',
    version: 1,
    turnpoints: [
      {
        type: 'TAKEOFF',
        radius,
        waypoint: { name: 'LAUNCH', lat: TEST_ORIGIN.lat, lon: TEST_ORIGIN.lon, altSmoothed: 300 },
      },
    ],
  } as XCTask;
}

/**
 * A track through a list of [seconds, metres east of the take-off] points,
 * one fix every 10 s, moving in a straight line between them.
 */
function along(points: Array<[number, number]>, altitude = 1500): IGCFix[] {
  const fixes: IGCFix[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [t0, e0] = points[i];
    const [t1, e1] = points[i + 1];
    const last = i === points.length - 2;
    for (let t = t0; last ? t <= t1 : t < t1; t += 10) {
      const east = e0 + ((e1 - e0) * (t - t0)) / (t1 - t0);
      fixes.push(createFix(t, TEST_ORIGIN.lat, TEST_ORIGIN.lon + east * DEG_LON_PER_M, altitude));
    }
  }
  return fixes;
}

/** Seconds from BASE_TIME of a window bound. */
const seconds = (ms: number) => (ms - BASE_TIME.getTime()) / 1000;

/** The whole track is airborne: take-off at the first fix, landing at the last. */
function departure(fixes: IGCFix[], task = openDistanceTask()) {
  return openDistanceDeparture(task, fixes, 0, fixes.length - 1);
}

function reachingAt(taskIndex: number, atSeconds: number): TurnpointReaching {
  return {
    taskIndex,
    fixIndex: 0,
    time: new Date(BASE_TIME.getTime() + atSeconds * 1000),
    latitude: TEST_ORIGIN.lat,
    longitude: TEST_ORIGIN.lon,
    altitude: 1500,
    selectionReason: 'first_after_previous',
    candidateCount: 1,
  };
}

/** An open-distance field, scored by the real scorer. */
function openDistanceField(
  pilots: Array<{ name: string; fixes: IGCFix[] }>,
  task = openDistanceTask(),
): FieldContext {
  const flights: PilotFlight[] = pilots.map((p) => ({
    pilotName: p.name,
    trackFile: `${p.name}.igc`,
    fixes: p.fixes,
  }));
  return buildFieldContext(task, flights, scoreOpenDistance(task, flights), 'hg');
}

function pilot(field: FieldContext, name: string) {
  const p = field.pilots.find((x) => x.trackFile === `${name}.igc`);
  expect(p).toBeDefined();
  return p!;
}

function valueFor(report: TaskAnalysisReport, metricId: string, name: string) {
  const metric = report.metrics.find((m) => m.id === metricId)!;
  expect(metric).toBeDefined();
  const idx = report.pilots.findIndex((p) => p.trackFile === `${name}.igc`);
  expect(idx).toBeGreaterThanOrEqual(0);
  return metric.perPilot[idx].value;
}

// ---------------------------------------------------------------------------
// The open-distance window: last exit from the take-off cylinder → furthest
// fix, or take-off → furthest fix for a pilot who took off outside it
// ---------------------------------------------------------------------------

describe('open-distance window', () => {
  it('opens at the first fix outside the cylinder and closes at the furthest fix', () => {
    // 10 m/s east from the centre: inside at 100 s (1,000 m), outside at
    // 110 s (1,100 m).
    const fixes = along([
      [0, 0],
      [600, 6_000],
    ]);
    const d = departure(fixes)!;
    expect(d).not.toBeNull();
    expect(d.takeoffInside).toBe(true);
    expect(d.exitCount).toBe(1);
    expect(seconds(fixes[d.startIndex].time.getTime())).toBe(110);
    expect(d.endIndex).toBe(fixes.length - 1);

    const w = openDistanceTaskWindow(openDistanceTask(), fixes, 0, fixes.length - 1)!;
    expect(seconds(w.startMs)).toBe(110);
    expect(seconds(w.endMs)).toBe(600);
  });

  /**
   * The owner's rule: the LAST exit. A pilot who drifts out, comes back to
   * top up over launch and leaves again is measured from the second
   * departure — the one that led to the scored flight.
   */
  it('opens at the LAST exit when the pilot comes back into the cylinder', () => {
    const fixes = along([
      [0, 0],
      [200, 2_000], // out at 110 s
      [400, 400], // back inside from 320 s
      [600, 400], // tops up over launch
      [1_600, 10_400], // leaves for good: the edge is passed after 660 s
    ]);
    const d = departure(fixes)!;
    expect(d.takeoffInside).toBe(true);
    expect(d.exitCount).toBe(2);
    const startS = seconds(fixes[d.startIndex].time.getTime());
    expect(startS).toBe(670);
    // Not the first exit, which is ten minutes of flying earlier.
    expect(startS).toBeGreaterThan(110 + 500);
    expect(seconds(fixes[d.endIndex].time.getTime())).toBe(1_600);
  });

  it('gives no window to a pilot who never leaves the cylinder', () => {
    const fixes = along([
      [0, 0],
      [300, 600],
      [600, 0],
    ]);
    expect(departure(fixes)).toBeNull();
    expect(openDistanceTaskWindow(openDistanceTask(), fixes, 0, fixes.length - 1)).toBeNull();
  });

  /**
   * Flying after the furthest fix adds no score. A pilot who turns back
   * toward a road is not still racing, so the window stops where the scored
   * distance was measured to.
   */
  it('closes at the furthest fix when the pilot flies back before landing', () => {
    const fixes = along([
      [0, 0],
      [1_000, 10_000], // furthest
      [1_400, 6_000], // glides back 4 km and lands
    ]);
    const d = departure(fixes)!;
    expect(seconds(fixes[d.endIndex].time.getTime())).toBe(1_000);
    expect(d.endIndex).toBeLessThan(fixes.length - 1);
  });

  /**
   * A logger left running in the retrieve car can put the scorer's furthest
   * fix after the landing. Driving is not flying: the window is held inside
   * take-off..landing.
   */
  it('never runs past the landing, whatever the logger recorded afterwards', () => {
    const fixes = along([
      [0, 0],
      [1_000, 10_000], // lands here
      [1_600, 25_000], // the drive home, still logging
    ]);
    const landingIndex = fixes.findIndex((f) => seconds(f.time.getTime()) === 1_000);
    const d = openDistanceDeparture(openDistanceTask(), fixes, 0, landingIndex)!;
    expect(d.endIndex).toBe(landingIndex);
  });

  /**
   * Take-off detection can open after the pilot has already left a small
   * cylinder, and a pilot can launch outside the task's cylinder altogether.
   * There is no exit to find, so the window opens at take-off.
   */
  it('opens at take-off when the airborne track is never inside the cylinder', () => {
    const fixes = along([
      [0, 3_000],
      [600, 9_000],
    ]);
    const d = departure(fixes)!;
    expect(d.takeoffInside).toBe(false);
    expect(d.exitCount).toBe(0);
    expect(d.startIndex).toBe(0);
    expect(d.endIndex).toBe(fixes.length - 1);
  });

  /**
   * The owner's second rule (2026-12): the cylinder is not a turnpoint and
   * nobody has to tag it. On Big K 2026, days 5 and 6, the launch was 7.8 km
   * from the centre of a 5 km cylinder; pilots took off outside it, drifted
   * through it and out again, and the last-exit rule opened their windows 20
   * to 29 minutes into the flight, at an exit that was an accident of the
   * route. A take-off outside the cylinder opens the window, whatever the
   * track does afterwards.
   */
  it('opens at take-off, not at the exit, when a pilot who took off outside passes through the cylinder', () => {
    // Takes off 3 km west, flies east through the cylinder (inside from
    // 200 s to 400 s) and on to 9 km east.
    const fixes = along([
      [0, -3_000],
      [1_200, 9_000],
    ]);
    const d = departure(fixes)!;
    expect(d.takeoffInside).toBe(false);
    // The pass through is counted, and does not move the start.
    expect(d.exitCount).toBe(1);
    expect(d.startIndex).toBe(0);
    expect(d.endIndex).toBe(fixes.length - 1);

    const w = openDistanceTaskWindow(openDistanceTask(), fixes, 0, fixes.length - 1)!;
    expect(seconds(w.startMs)).toBe(0);
    // The exit the old rule would have opened at: 1,100 m east, at 410 s.
    expect(seconds(w.startMs)).toBeLessThan(410);
    expect(seconds(w.endMs)).toBe(1_200);
  });

  it('opens at take-off however many times a pilot who took off outside comes back through', () => {
    const fixes = along([
      [0, -3_000],
      [300, 0], // inside from 200 s
      [600, 3_000], // out at 410 s
      [900, 0], // back inside from 800 s
      [1_200, 0], // circles over the centre
      [2_400, 12_000], // out for good after 1,300 s
    ]);
    const d = departure(fixes)!;
    expect(d.takeoffInside).toBe(false);
    expect(d.exitCount).toBe(2);
    expect(d.startIndex).toBe(0);
    expect(seconds(fixes[d.endIndex].time.getTime())).toBe(2_400);
  });

  it('decides the rule on the take-off fix alone: ground fixes outside do not count', () => {
    // The logger is switched on 3 km away (in the car), and the pilot takes
    // off at the centre. Take-off is inside, so the last-exit rule holds.
    const fixes = along([
      [0, -3_000],
      [300, 0],
      [900, 6_000],
    ]);
    const takeoffIndex = 30; // the fix at 300 s, at the centre
    const d = openDistanceDeparture(openDistanceTask(), fixes, takeoffIndex, fixes.length - 1)!;
    expect(d.takeoffInside).toBe(true);
    expect(d.exitCount).toBe(1);
    expect(seconds(fixes[d.startIndex].time.getTime())).toBe(410);
  });

  it('counts only the airborne fixes: the cylinder test starts at take-off', () => {
    // On the ground at launch for 200 s, then away. Take-off given as the
    // first moving fix; the fixes before it are not an "exit".
    const fixes = along([
      [0, 0],
      [200, 0],
      [800, 6_000],
    ]);
    const d = openDistanceDeparture(openDistanceTask(), fixes, 20, fixes.length - 1)!;
    expect(d.takeoffInside).toBe(true);
    expect(d.exitCount).toBe(1);
    expect(seconds(fixes[d.startIndex].time.getTime())).toBe(310);
  });
});

// ---------------------------------------------------------------------------
// The window on the context
// ---------------------------------------------------------------------------

describe('task window on the analysis context', () => {
  /**
   * The GAP half of the contract: a race pilot's window is the start
   * reaching to the landing fix, so "inside the window" is the `t >= sssMs`
   * test every metric used before v33, and no race report moves.
   */
  it('is start → landing for a race pilot, and absent for one who never started', () => {
    const field = makeTestField([
      {
        name: 'started',
        fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3),
        turnpointResult: { sssReaching: reachingAt(1, 120) },
      },
      { name: 'never', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
    ]);
    const started = pilot(field, 'started');
    expect(started.sssMs).toBe(BASE_TIME.getTime() + 120_000);
    expect(started.taskWindow).toEqual({
      startMs: started.sssMs!,
      endMs: started.fixes[started.landingIndex].time.getTime(),
    });
    const never = pilot(field, 'never');
    expect(never.sssMs).toBeNull();
    expect(never.taskWindow).toBeNull();
  });

  it('is last exit → furthest fix for an open-distance pilot, who has no start', () => {
    const field = openDistanceField([
      {
        name: 'far',
        fixes: along([
          [0, 0],
          [2_000, 20_000],
          [2_400, 17_000],
        ]),
      },
      {
        name: 'stayed',
        fixes: along([
          [0, 0],
          [300, 600],
          [600, 0],
        ]),
      },
    ]);
    const far = pilot(field, 'far');
    expect(far.sssMs).toBeNull();
    expect(far.essMs).toBeNull();
    expect(far.taskWindow).not.toBeNull();
    // Opens just past the cylinder's edge, closes at the 20 km fix — 400 s
    // before the track ends.
    expect(seconds(far.taskWindow!.startMs)).toBe(110);
    expect(seconds(far.taskWindow!.endMs)).toBe(2_000);

    expect(pilot(field, 'stayed').taskWindow).toBeNull();
  });

  it('is take-off → furthest fix for a pilot who took off outside the cylinder', () => {
    const field = openDistanceField([
      {
        name: 'through',
        // Takes off 3 km west and flies east through the cylinder, leaving
        // it at 410 s. Turns back at 17 km, so the furthest fix is not the
        // last one.
        fixes: along([
          [0, -3_000],
          [2_000, 17_000],
          [2_400, 14_000],
        ]),
      },
      {
        name: 'inside',
        fixes: along([
          [0, 0],
          [2_000, 20_000],
        ]),
      },
    ]);
    const through = pilot(field, 'through');
    expect(through.taskWindow).not.toBeNull();
    expect(through.taskWindow!.startMs).toBe(through.fixes[through.takeoffIndex].time.getTime());
    expect(seconds(through.taskWindow!.startMs)).toBeLessThan(410);
    expect(seconds(through.taskWindow!.endMs)).toBe(2_000);
    // The pilot beside them, who took off inside, keeps the last-exit rule.
    expect(seconds(pilot(field, 'inside').taskWindow!.startMs)).toBe(110);
  });
});

// ---------------------------------------------------------------------------
// Gaggles: the take-off cylinder is left out, like a race's start cylinder
// ---------------------------------------------------------------------------

describe('open-distance gaggles', () => {
  // Two pilots 50 m apart, flying east together for ten minutes: 6 km.
  const pair = () => [
    { name: 'lead', fixes: straightFixes(0, 600, 0, 1500, 10, -0.3) },
    { name: 'wing', fixes: straightFixes(0, 600, 50, 1520, 10, -0.3) },
  ];

  it('finds the pair once they are out of a small take-off cylinder', () => {
    const field = openDistanceField(pair(), openDistanceTask(400));
    expect(field.gaggles.episodes.length).toBeGreaterThan(0);
    // Nothing is counted while they are still over launch.
    for (const ep of field.gaggles.episodes) {
      expect(ep.tStart).toBeGreaterThanOrEqual(30);
    }
  });

  /**
   * The same two tracks, with a cylinder they never get out of. Everyone is
   * bunched over launch before they leave; counting that as flying together
   * would give every pilot the same gaggle.
   */
  it('finds nothing while they are inside the take-off cylinder', () => {
    const field = openDistanceField(pair(), openDistanceTask(10_000));
    expect(field.gaggles.episodes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

describe('open-distance report', () => {
  /**
   * A climb over launch, a glide east at 12 m/s for `glideSeconds`, a second
   * climb out on course, and a second glide as long as the first.
   */
  const flight = (glideSeconds: number, east = 0) => [
    ...circlingFixes(0, 300, east, 800, 2),
    ...straightFixes(305, glideSeconds, east + 60, 1400, 12, -0.8, 5),
    ...circlingFixes(310 + glideSeconds, 300, east + 60 + 12 * glideSeconds, 1400 - 0.8 * glideSeconds, 2),
    ...straightFixes(615 + glideSeconds, glideSeconds, east + 120 + 12 * glideSeconds, 2000 - 0.8 * glideSeconds, 12, -0.8, 5),
  ];
  const field = () =>
    openDistanceField([
      { name: 'a', fixes: flight(1_500) }, // 36 km
      { name: 'b', fixes: flight(1_000, 20) }, // 24 km
      { name: 'c', fixes: flight(500, 40) }, // 12 km
      {
        name: 'stayed',
        fixes: along([
          [0, 0],
          [300, 600],
          [600, 0],
        ]),
      },
    ]);

  it('says it is open distance', () => {
    expect(evaluateField(field()).format).toBe('open-distance');
  });

  it('states how far the field went, and no goal share', () => {
    const f = field();
    const basis = evaluateField(f).basis;
    expect(basis.pilotCount).toBe(4);
    expect(basis.goalCount).toBeUndefined();
    expect(basis.airtimeSplitByGoal).toBeUndefined();

    const distances = f.pilots.map((p) => p.score.flownDistance).sort((x, y) => x - y);
    expect(basis.distance).toEqual({
      furthestMeters: distances[3],
      medianMeters: (distances[1] + distances[2]) / 2,
    });
    // ~36 km less the cylinder's radius; the pilot who stayed scored nothing.
    expect(basis.distance!.furthestMeters).toBeGreaterThan(34_000);
    expect(distances[0]).toBe(0);
  });

  it('quotes the noise floors for 5, 10 and 30 pilots under the ranking', () => {
    // The CLI footnote and the legend on the page say the same sentence, and
    // its three figures are the function's own.
    const text = renderTaskAnalysis(evaluateField(field())).replace(/\s+/g, ' ');
    expect(spearmanNoiseFloor(5)).toBe(1);
    expect(text).toContain('with 5 pilots only a perfect order clears it');
    expect(text).toContain(`with 10 a ρ of ${spearmanNoiseFloor(10).toFixed(2)}`);
    expect(text).toContain(`with 30 a ρ of ${spearmanNoiseFloor(30).toFixed(2)}`);
  });

  it('prints the distances where a race prints its goal share', () => {
    const text = renderTaskAnalysis(evaluateField(field()));
    expect(text).toMatch(/furthest \d+\.\d km · median \d+\.\d km/);
    expect(text).not.toContain('made goal (');
    expect(text).toContain('Open distance: each pilot is measured from the last time they left the take-off');
    expect(text).toContain('A pilot who took off outside the cylinder is');
  });

  /**
   * A metric that needs a course is LEFT OUT, not carried as a row of
   * nothing: no start gate to time, no course line to stray from, no goal
   * to glide to.
   */
  it('leaves out every metric that needs a course', () => {
    const report = evaluateField(field());
    const ids = report.metrics.map((m) => m.id);
    const courseOnly = ALL_METRICS.filter((m) => m.needsCourse).map((m) => m.id);
    expect(courseOnly).toEqual(
      expect.arrayContaining([
        'glide.extra_distance',
        'gaggle.departure_winrate',
        ...ALL_METRICS.filter((m) => m.family === 'racecraft').map((m) => m.id),
      ]),
    );
    expect(courseOnly).toHaveLength(7);
    for (const id of courseOnly) expect(ids).not.toContain(id);
    expect(ids).toHaveLength(ALL_METRICS.length - courseOnly.length);
    expect(report.metrics.some((m) => m.family === 'racecraft')).toBe(false);
    expect(report.metrics.every((m) => m.error === undefined)).toBe(true);
  });

  it('measures the pilots who left, and has no reading for the one who stayed', () => {
    const report = evaluateField(field());
    // Each of these is window-scoped: null before v33 for every
    // open-distance pilot, because none of them has a start.
    for (const id of ['glide.speed', 'climb.departure_band', 'decision.search_fraction']) {
      for (const name of ['a', 'b', 'c']) {
        expect(valueFor(report, id, name), `${id} ${name}`).not.toBeNull();
      }
      expect(valueFor(report, id, 'stayed'), id).toBeNull();
    }
  });

  it('has no wind-by-leg table or series: there are no legs', () => {
    const wind = evaluateField(field()).metrics.find((m) => m.id === 'day.wind')!;
    expect(wind).toBeDefined();
    expect((wind.extraSeries ?? []).some((s) => s.kind === 'wind-legs')).toBe(false);
  });
});

describe('race report (unchanged by v33)', () => {
  it('carries no format, no distance basis, and every metric', () => {
    const report = evaluateField(
      makeTestField([
        {
          name: 'p1',
          fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3),
          turnpointResult: { sssReaching: reachingAt(1, 0) },
        },
        { name: 'p2', fixes: straightFixes(0, 600, 8_000, 1500, 10, -0.3) },
      ]),
    );
    expect('format' in report).toBe(false);
    expect('distance' in report.basis).toBe(false);
    expect(report.basis.goalCount).toBe(0);
    expect(report.metrics.map((m) => m.id)).toEqual(ALL_METRICS.map((m) => m.id));
  });
});
