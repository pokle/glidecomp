import { describe, it, expect } from 'bun:test';
import type { Turnpoint, XCTask, TurnpointType } from '../src/xctsk-parser';
import { destinationPoint, projectOntoSegment } from '../src/geo';
import {
  describeOpenDistanceThermalPlace,
  describeThermalPlace,
  formatThermalPlace,
  landmarksFromWaypoints,
  type PlaceLandmark,
  type ThermalPlace,
} from '../src/analysis/thermal-place';
import { buildFieldContext, evaluateField } from '../src/analysis';
import { scoreOpenDistance } from '../src/open-distance-scoring';
import type { PilotFlight, TaskScoreResult } from '../src/gap-scoring';
import type { IGCFix } from '../src/igc-parser';
import {
  createFix,
  makeTestField,
  makeTestTask,
  TEST_ORIGIN,
  DEG_LAT_PER_M,
  DEG_LON_PER_M,
} from './field-test-helpers';
import { openDistanceTask } from './open-distance-test-helpers';

function tp(name: string, lat: number, lon: number, radius: number, type?: TurnpointType): Turnpoint {
  return { type, radius, waypoint: { name, lat, lon } };
}

function task(turnpoints: Turnpoint[]): XCTask {
  return { taskType: 'CLASSIC', version: 1, turnpoints };
}

const deg = (d: number) => (d * Math.PI) / 180;

/** A point `m` metres from a turnpoint on bearing `b` degrees. */
function from(t: Turnpoint, m: number, b: number) {
  return destinationPoint(t.waypoint.lat, t.waypoint.lon, m, deg(b));
}

// A west-to-east course: launch, an exit start round it, two turnpoints ~30 km
// apart, goal.
const LAUNCH = tp('LAUNCH', -36.5, 147.0, 400, 'TAKEOFF');
const START = tp('LAUNCH', -36.5, 147.0, 5000, 'SSS');
const B03 = tp('B03', -36.5, 147.3, 400);
const B04 = tp('B04', -36.5, 147.65, 1000, 'ESS');
const GOAL = tp('GOAL', -36.5, 147.66, 400);
const COURSE = task([LAUNCH, START, B03, B04, GOAL]);

function place(lat: number, lon: number): ThermalPlace | null {
  return describeThermalPlace(COURSE, lat, lon);
}

describe('describeThermalPlace', () => {
  it('names the turnpoint whose cylinder holds it', () => {
    const p = from(B03, 300, 45);
    expect(place(p.lat, p.lon)).toEqual({ kind: 'at', turnpoint: 'B03' });
  });

  it('names the smallest cylinder when several hold it', () => {
    // GOAL (400 m) sits inside the ESS cylinder (1 km) — the goal is the more specific place.
    expect(place(GOAL.waypoint.lat, GOAL.waypoint.lon)).toEqual({ kind: 'at', turnpoint: 'GOAL' });
    // Inside the 5 km start but outside the 400 m launch: the start, by its name.
    const p = from(START, 3000, 90);
    expect(place(p.lat, p.lon)).toEqual({ kind: 'at', turnpoint: 'LAUNCH' });
  });

  it('is near a turnpoint within 1 km of its edge', () => {
    const p = from(B03, 400 + 900, 0);
    expect(place(p.lat, p.lon)).toEqual({ kind: 'near', turnpoint: 'B03' });
  });

  it('is not near a turnpoint past 1 km of its edge', () => {
    const p = from(B03, 400 + 1200, 0);
    expect(place(p.lat, p.lon)?.kind).not.toBe('near');
  });

  it('measures "near" from the edge, so a big cylinder does not steal a small one', () => {
    // 1.2 km north of B03's centre (800 m outside its edge). Every other
    // cylinder's edge is further, even the 5 km start's.
    const p = from(B03, 1200, 0);
    expect(place(p.lat, p.lon)).toEqual({ kind: 'near', turnpoint: 'B03' });
  });

  it('is between the ends of the leg it sits beside', () => {
    // Halfway along B03 → B04, 3 km north of the line.
    const mid = destinationPoint(-36.5, 147.475, 3000, 0);
    expect(place(mid.lat, mid.lon)).toEqual({ kind: 'between', from: 'B03', to: 'B04' });
  });

  it('never says between a turnpoint and itself', () => {
    // Launch → start share a waypoint; a point beside "that leg" is off-course instead.
    for (const r of describeAround(LAUNCH, 8000)) {
      if (r?.kind === 'between') expect(r.from).not.toBe(r.to);
    }
  });

  it('falls back to a distance and bearing past the leg limit', () => {
    // Halfway along B03 → B04, 8 km south: beyond the 5 km limit.
    const p = destinationPoint(-36.5, 147.475, 8000, deg(180));
    const r = place(p.lat, p.lon);
    expect(r?.kind).toBe('off');
    if (r?.kind !== 'off') return;
    expect(['B03', 'B04']).toContain(r.turnpoint);
    expect(r.bearing).toBeGreaterThan(90);
    expect(r.bearing).toBeLessThan(270);
  });

  it('falls back to a distance and bearing behind launch', () => {
    const p = from(LAUNCH, 12000, 270);
    const r = place(p.lat, p.lon);
    expect(r).toMatchObject({ kind: 'off', turnpoint: 'LAUNCH' });
    if (r?.kind !== 'off') return;
    expect(r.distanceMeters).toBeCloseTo(12000, -1);
    expect(r.bearing).toBeCloseTo(270, 0);
  });

  it('caps "between" at half a short leg', () => {
    const A = tp('A', -36.5, 147.0, 100);
    const B = tp('B', -36.5, 147.03, 100); // ~2.7 km leg
    const short = task([A, B]);
    const mid = destinationPoint(-36.5, 147.015, 2000, 0); // 2 km off a 2.7 km leg
    expect(describeThermalPlace(short, mid.lat, mid.lon)?.kind).toBe('off');
  });

  it('returns null for a task with no turnpoints', () => {
    expect(describeThermalPlace(task([]), 0, 0)).toBeNull();
  });
});

function describeAround(t: Turnpoint, m: number) {
  return [0, 90, 180, 270].map((b) => {
    const p = from(t, m, b);
    return describeThermalPlace(COURSE, p.lat, p.lon);
  });
}

describe('formatThermalPlace', () => {
  it('reads as the course is read', () => {
    expect(formatThermalPlace({ kind: 'at', turnpoint: 'B12' })).toBe('B12');
    expect(formatThermalPlace({ kind: 'near', turnpoint: 'B12' })).toBe('Near B12');
    expect(formatThermalPlace({ kind: 'between', from: 'B03', to: 'B04' })).toBe('Between B03 and B04');
    expect(
      formatThermalPlace({ kind: 'off', turnpoint: 'B12', distanceMeters: 4200, bearing: 50 }),
    ).toBe('4.2 km NE of B12');
  });

  it("honours the reader's distance unit", () => {
    const s = formatThermalPlace(
      { kind: 'off', turnpoint: 'B12', distanceMeters: 1609.344, bearing: 0 },
      { prefs: { speed: 'km/h', altitude: 'm', distance: 'mi', climbRate: 'm/s' } },
    );
    expect(s).toBe('1.0 mi N of B12');
  });
});

describe('projectOntoSegment', () => {
  it('finds the foot and the offset', () => {
    const r = projectOntoSegment(-36.48, 147.5, -36.5, 147.0, -36.5, 148.0);
    expect(r.fraction).toBeCloseTo(0.5, 2);
    expect(r.offsetMeters).toBeCloseTo(2220, -1);
  });

  it('says when the foot is beyond an end', () => {
    expect(projectOntoSegment(-36.5, 146.9, -36.5, 147.0, -36.5, 148.0).fraction).toBeLessThan(0);
    expect(projectOntoSegment(-36.5, 148.1, -36.5, 147.0, -36.5, 148.0).fraction).toBeGreaterThan(1);
  });

  it('copes with a zero-length segment', () => {
    const r = projectOntoSegment(-36.5, 147.01, -36.5, 147.0, -36.5, 147.0);
    expect(r.lengthMeters).toBe(0);
    expect(r.fraction).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Open distance: against the competition's waypoints
// ---------------------------------------------------------------------------

// One take-off cylinder, and three towns round it. The comp's set holds the
// launch too, as a seeded comp's does.
const TAKEOFF = tp('JILJIL', -35.86, 142.89, 5000, 'TAKEOFF');
const OPEN = task([TAKEOFF]);
const BIRCHIP: PlaceLandmark = { name: 'Birchip', lat: -35.98, lon: 142.92 };
const SEA_LAKE: PlaceLandmark = { name: 'Sea Lake', lat: -35.5, lon: 142.85 };
const WYCHEPROOF: PlaceLandmark = { name: 'Wycheproof', lat: -36.08, lon: 143.23 };
const JILJIL: PlaceLandmark = { name: 'Jil Jil Farm', lat: -35.86, lon: 142.89 };
const TOWNS = [JILJIL, BIRCHIP, SEA_LAKE, WYCHEPROOF];

/** A point `m` metres from a landmark on bearing `b` degrees. */
function fromLandmark(l: PlaceLandmark, m: number, b: number) {
  return destinationPoint(l.lat, l.lon, m, deg(b));
}

function openPlace(p: { lat: number; lon: number }, landmarks: PlaceLandmark[] = TOWNS) {
  return describeOpenDistanceThermalPlace(OPEN, p.lat, p.lon, landmarks);
}

describe('describeOpenDistanceThermalPlace', () => {
  it('still names the take-off for a thermal inside its cylinder', () => {
    expect(openPlace(from(TAKEOFF, 3000, 120))).toEqual({ kind: 'at', turnpoint: 'JILJIL' });
  });

  it('names the take-off inside its cylinder even with a waypoint closer', () => {
    const close: PlaceLandmark = { name: 'Dam', ...from(TAKEOFF, 2000, 90) };
    expect(openPlace(from(TAKEOFF, 2100, 90), [...TOWNS, close])).toEqual({ kind: 'at', turnpoint: 'JILJIL' });
  });

  it('is near a waypoint within 1 km of the point', () => {
    expect(openPlace(fromLandmark(WYCHEPROOF, 900, 200))).toEqual({ kind: 'near', turnpoint: 'Wycheproof' });
  });

  it('is a distance and bearing from the nearest waypoint past 1 km', () => {
    const r = openPlace(fromLandmark(WYCHEPROOF, 4200, 45));
    expect(r).toMatchObject({ kind: 'off', turnpoint: 'Wycheproof' });
    if (r?.kind !== 'off') return;
    expect(r.distanceMeters).toBeCloseTo(4200, -1);
    expect(r.bearing).toBeCloseTo(45, 0);
    expect(formatThermalPlace(r)).toMatch(/^4\.2\skm NE of Wycheproof$/);
  });

  it('measures from the nearest waypoint, not from the take-off', () => {
    // 3 km south of Sea Lake is some 37 km from the launch.
    expect(openPlace(fromLandmark(SEA_LAKE, 3000, 180))).toMatchObject({ kind: 'off', turnpoint: 'Sea Lake' });
  });

  it('never says between, on a task of several turnpoints either', () => {
    // A course-shaped task scored as open distance. Beside its one leg, where
    // a race would say "Between A and B".
    const A = tp('A', -36.5, 147.0, 400, 'TAKEOFF');
    const B = tp('B', -36.5, 147.3, 400);
    const two = task([A, B]);
    const mid = destinationPoint(-36.5, 147.15, 3000, 0);
    expect(describeThermalPlace(two, mid.lat, mid.lon)?.kind).toBe('between');
    expect(describeOpenDistanceThermalPlace(two, mid.lat, mid.lon, [])?.kind).toBe('off');
    expect(describeOpenDistanceThermalPlace(two, mid.lat, mid.lon, TOWNS)?.kind).toBe('off');
  });

  it('keeps the turnpoint wording for a comp with no waypoints', () => {
    // Just outside the cylinder: near it, by its edge.
    expect(openPlace(from(TAKEOFF, 5600, 0), [])).toEqual({ kind: 'near', turnpoint: 'JILJIL' });
    // Further out: the distance and bearing from the take-off, as before.
    const p = from(TAKEOFF, 12000, 270);
    expect(openPlace(p, [])).toEqual(describeThermalPlace(OPEN, p.lat, p.lon));
    expect(openPlace(p, [])).toMatchObject({ kind: 'off', turnpoint: 'JILJIL' });
  });

  it('keeps the turnpoint wording where the take-off is nearer than every waypoint', () => {
    // 12 km west of the launch; the only waypoint is Sea Lake, 40 km away.
    const p = from(TAKEOFF, 12000, 270);
    expect(openPlace(p, [SEA_LAKE])).toEqual(describeThermalPlace(OPEN, p.lat, p.lon));
  });

  it('gives a tie between the launch waypoint and the take-off to the waypoint', () => {
    const r = openPlace(from(TAKEOFF, 12000, 270));
    expect(r).toMatchObject({ kind: 'off', turnpoint: 'Jil Jil Farm' });
  });

  it('returns null for a task with no turnpoints', () => {
    expect(describeOpenDistanceThermalPlace(task([]), 0, 0, TOWNS)).toBeNull();
  });
});

describe('landmarksFromWaypoints', () => {
  it('shows a waypoint by its name, and by its code where it has none', () => {
    expect(
      landmarksFromWaypoints([
        { code: 'BIRCHI', name: 'Birchip', latitude: -35.98, longitude: 142.92 },
        { code: 'SEALAK', name: '  ', latitude: -35.5, longitude: 142.85 },
      ]),
    ).toEqual([
      { name: 'Birchip', lat: -35.98, lon: 142.92 },
      { name: 'SEALAK', lat: -35.5, lon: 142.85 },
    ]);
  });

  it('reads no altitude: a waypoint at 0 m, or with none, is a place like any other', () => {
    const records = [
      { code: 'BEACH', name: 'Beach', latitude: -38.4, longitude: 144.2, altitude: 0 },
      { code: 'HILL', name: 'Hill', latitude: -38.5, longitude: 144.3 },
    ];
    expect(landmarksFromWaypoints(records).map((l) => l.name)).toEqual(['Beach', 'Hill']);
  });

  it('leaves out a record that names nothing or is nowhere', () => {
    expect(
      landmarksFromWaypoints([
        { code: '', name: '', latitude: -35, longitude: 142 },
        { code: 'X', name: 'X', latitude: Number.NaN, longitude: 142 },
      ]),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The report: only an open-distance one reads the waypoints
// ---------------------------------------------------------------------------

/**
 * A pilot spiralling up one column centred `eastOffset` metres east of
 * TEST_ORIGIN, one fix a second (the shape of thermal-shape.test.ts's).
 */
function spiral(startSeconds: number, eastOffset: number): IGCFix[] {
  const fixes: IGCFix[] = [];
  let altitude = 1000;
  for (let t = 0; t < 500; t++) {
    const phase = ((t * 18) % 360) * (Math.PI / 180);
    const coreEast = eastOffset + (altitude - 1000) * 0.3;
    const east = coreEast + 80 * Math.sin(phase);
    const north = 80 * Math.cos(phase);
    altitude += 2 + 1.5 * Math.cos(phase - Math.PI / 2);
    fixes.push(createFix(startSeconds + t, TEST_ORIGIN.lat + north * DEG_LAT_PER_M, TEST_ORIGIN.lon + east * DEG_LON_PER_M, altitude));
  }
  return fixes;
}

/** Waypoints round the test launch: one beside the thermal, one far off. */
const landmarksAt = (eastMeters: number): PlaceLandmark[] => [
  { name: 'Silo', lat: TEST_ORIGIN.lat, lon: TEST_ORIGIN.lon + (eastMeters + 3000) * DEG_LON_PER_M },
  { name: 'Far Town', lat: TEST_ORIGIN.lat + 0.5, lon: TEST_ORIGIN.lon },
];

describe('thermal places on the report', () => {
  // Two pilots up the same column, 9 km east of launch.
  const EAST = 9_000;
  const flights = (): PilotFlight[] => [
    { pilotName: 'a', trackFile: 'a.igc', fixes: spiral(0, EAST) },
    { pilotName: 'b', trackFile: 'b.igc', fixes: spiral(200, EAST) },
  ];

  it('names an open-distance thermal against the comp\'s waypoints', () => {
    const openTask = openDistanceTask();
    const f = flights();
    const field = buildFieldContext(openTask, f, scoreOpenDistance(openTask, f), 'hg', {
      landmarks: landmarksAt(EAST),
    });
    const shapes = evaluateField(field).thermals!.shapes;
    expect(shapes.length).toBeGreaterThanOrEqual(1);
    for (const s of shapes) {
      expect(s.place).toMatchObject({ kind: 'off', turnpoint: 'Silo' });
      expect(formatThermalPlace(s.place!)).toMatch(/^\d\.\d\skm W of Silo$/);
    }
  });

  it('names it against the take-off when the comp has no waypoints', () => {
    const openTask = openDistanceTask();
    const f = flights();
    const field = buildFieldContext(openTask, f, scoreOpenDistance(openTask, f), 'hg');
    expect(field.landmarks).toBeUndefined();
    for (const s of evaluateField(field).thermals!.shapes) {
      expect(s.place).toMatchObject({ kind: 'off', turnpoint: 'LAUNCH' });
    }
  });

  it('leaves a race report byte for byte what it was, whatever waypoints are passed', () => {
    const specs = flights().map((f) => ({ name: f.pilotName, fixes: f.fixes }));
    const plain = makeTestField(specs);
    const raceTask = makeTestTask();
    const withWaypoints = buildFieldContext(
      raceTask,
      flights(),
      plain.scoreResult as TaskScoreResult,
      'pg',
      { landmarks: landmarksAt(EAST) },
    );
    // A race field never carries them.
    expect(withWaypoints.landmarks).toBeUndefined();

    const before = evaluateField(plain);
    const after = evaluateField(withWaypoints);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));

    // And each place is what describeThermalPlace says of the course: here,
    // beside the leg from the start to the end of the speed section.
    expect(before.thermals!.shapes.length).toBeGreaterThanOrEqual(1);
    for (const s of before.thermals!.shapes) {
      expect(s.place).toEqual({ kind: 'between', from: 'START', to: 'END' });
    }
  });
});
