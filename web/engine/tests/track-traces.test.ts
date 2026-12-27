import { describe, expect, test } from 'bun:test';
import {
  diagramTrackLatLon,
  diagramTrackMetres,
  diagramTrackResolution,
  diagramTracks,
  flightSpan,
  overviewTracks,
  tracesReach,
  localEastNorth,
  packTracks,
  readTraces,
  simplifyLine,
  traceToleranceMetres,
  type TrackFix,
} from '../src';

/** A 3D replay bundle, as competition-api builds it (visualization.ts). */
async function bundleOf(pilots: Array<{ id: string; name: string; fixes: TrackFix[] }>): Promise<ArrayBuffer> {
  const { manifest, data } = packTracks({ pilots });
  const zipped = new Uint8Array(
    await new Response(
      new Response(data.buffer as ArrayBuffer).body!.pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer()
  );
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const out = new Uint8Array(4 + json.length + zipped.length);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  out.set(zipped, 4 + json.length);
  return out.buffer;
}

/** A climb in circles over the launch, then a straight glide north-east. */
function flight(lat0: number, lon0: number): TrackFix[] {
  const fixes: TrackFix[] = [];
  let t = 1_700_000_000;
  for (let i = 0; i < 360; i++) {
    const a = (i / 30) * 2 * Math.PI;
    fixes.push({ lat: lat0 + 0.001 * Math.sin(a), lon: lon0 + 0.001 * Math.cos(a), alt: 500 + i, t: t++ });
  }
  for (let i = 0; i < 1800; i++) {
    fixes.push({ lat: lat0 + i * 0.0002, lon: lon0 + i * 0.0002, alt: 860, t: t++ });
  }
  return fixes;
}

describe('readTraces', () => {
  test("gives each pilot's track back in degrees, under their public id", async () => {
    const a = flight(-35.86, 142.89);
    const b = flight(-35.9, 142.8);
    const traces = await readTraces(
      await bundleOf([
        { id: 'p1', name: 'Ada Farflight', fixes: a },
        { id: 'p2', name: 'Ben Nearby', fixes: b },
      ]),
      5
    );
    expect(traces.map((t) => [t.id, t.name])).toEqual([
      ['p1', 'Ada Farflight'],
      ['p2', 'Ben Nearby'],
    ]);
    const [p1] = traces;
    // The ends survive exactly (to float32 on a plane a few km across).
    expect(p1.points[0]).toBeCloseTo(a[0].lat, 6);
    expect(p1.points[1]).toBeCloseTo(a[0].lon, 6);
    expect(p1.points.at(-2)!).toBeCloseTo(a.at(-1)!.lat, 6);
    expect(p1.points.at(-1)!).toBeCloseTo(a.at(-1)!.lon, 6);
    // The straight glide is one segment; the circles keep their shape.
    expect(p1.points.length / 2).toBeLessThan(a.length / 10);
    expect(p1.points.length / 2).toBeGreaterThan(20);
  });
});

describe('diagramTracks', () => {
  const takeoff = { lat: -35.86, lon: 142.89 };

  test('thins each track to the tolerance, in grid steps from the take-off', async () => {
    const fixes = flight(takeoff.lat, takeoff.lon);
    const traces = await readTraces(await bundleOf([{ id: 'p1', name: 'Ada', fixes }]), 5);
    const out = diagramTracks(traces, takeoff, { gridMetres: 50, toleranceMetres: 250 });
    expect(out.gridMetres).toBe(50);
    expect(out.toleranceMetres).toBe(250);
    const [track] = out.tracks;
    expect(track.id).toBe('p1');
    // Every number is a small integer.
    expect(track.steps.every((n) => Number.isInteger(n))).toBe(true);
    // The 110 m circles are under the tolerance, so they go; the glide is
    // one line. A handful of points is left of 2160 fixes.
    const metres = diagramTrackMetres(track.steps, out.gridMetres);
    expect(metres.length / 2).toBeLessThanOrEqual(4);
    // It still starts at the launch and ends where the flight did, to within
    // half a grid step.
    const last = fixes.at(-1)!;
    const end = localEastNorth(takeoff.lat, takeoff.lon, last.lat, last.lon);
    expect(Math.abs(metres.at(-2)! - end.east)).toBeLessThanOrEqual(25.01);
    expect(Math.abs(metres.at(-1)! - end.north)).toBeLessThanOrEqual(25.01);
    expect(Math.hypot(metres[0], metres[1])).toBeLessThan(150);
  });

  test('no point lies further from the original track than the tolerance and half a step', async () => {
    // A zig-zag glide: 2 km legs, each turn a point the drawing must keep.
    const fixes: TrackFix[] = [];
    for (let i = 0; i < 3000; i++) {
      const leg = Math.floor(i / 200);
      const along = (i % 200) / 200;
      const east = i * 20;
      const north = (leg % 2 === 0 ? along : 1 - along) * 2000;
      fixes.push({ lat: takeoff.lat + north / 111_000, lon: takeoff.lon + east / 90_300, alt: 1000, t: 1_700_000_000 + i });
    }
    const traces = await readTraces(await bundleOf([{ id: 'z', name: 'Zig', fixes }]), 5);
    const out = diagramTracks(traces, takeoff, { gridMetres: 50, toleranceMetres: 250 });
    const metres = diagramTrackMetres(out.tracks[0].steps, 50);
    // Every turn survives: 15 legs, 16 ends.
    expect(metres.length / 2).toBeGreaterThanOrEqual(16);
    // And every fix is near the line drawn.
    const segs: Array<[number, number, number, number]> = [];
    for (let i = 2; i < metres.length; i += 2) segs.push([metres[i - 2], metres[i - 1], metres[i], metres[i + 1]]);
    let worst = 0;
    for (const f of fixes) {
      const p = localEastNorth(takeoff.lat, takeoff.lon, f.lat, f.lon);
      let best = Infinity;
      for (const [ax, ay, bx, by] of segs) {
        const dx = bx - ax;
        const dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.east - ax) * dx + (p.north - ay) * dy) / l2));
        best = Math.min(best, Math.hypot(p.east - ax - t * dx, p.north - ay - t * dy));
      }
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThanOrEqual(250 + 36);
  });

  test('leaves out a track that collapses to one grid step', () => {
    const out = diagramTracks([{ id: 'still', name: 'Still', points: [takeoff.lat, takeoff.lon, takeoff.lat + 1e-5, takeoff.lon] }], takeoff, {
      gridMetres: 50,
      toleranceMetres: 250,
    });
    expect(out.tracks).toEqual([]);
  });
});

describe('diagramTrackResolution', () => {
  test('a thousandth of the reach, never coarser than 250 m nor finer than 5 m', () => {
    expect(diagramTrackResolution(150_000)).toEqual({ toleranceMetres: 150, gridMetres: 30 });
    expect(diagramTrackResolution(400_000)).toEqual({ toleranceMetres: 250, gridMetres: 50 });
    expect(diagramTrackResolution(8_000)).toEqual({ toleranceMetres: 8, gridMetres: 1.6 });
    expect(diagramTrackResolution(0)).toEqual({ toleranceMetres: 5, gridMetres: 1 });
  });
});

describe('tracesReach', () => {
  test("the furthest any track went from the take-off", () => {
    const takeoff = { lat: -35.86, lon: 142.89 };
    const far = { lat: takeoff.lat + 0.5, lon: takeoff.lon };
    const reach = tracesReach(
      [
        { id: 'a', name: 'A', points: [takeoff.lat, takeoff.lon, far.lat, far.lon, takeoff.lat + 0.1, takeoff.lon] },
        { id: 'b', name: 'B', points: [takeoff.lat, takeoff.lon, takeoff.lat - 0.2, takeoff.lon] },
      ],
      takeoff
    );
    expect(reach).toBeCloseTo(localEastNorth(takeoff.lat, takeoff.lon, far.lat, far.lon).north, 0);
  });
});

describe('diagramTrackLatLon', () => {
  test('gives the kept points back as places, to within the grid', async () => {
    const takeoff = { lat: -35.86, lon: 142.89 };
    const fixes = flight(takeoff.lat, takeoff.lon);
    const traces = await readTraces(await bundleOf([{ id: 'p1', name: 'Ada', fixes }]), 5);
    const out = diagramTracks(traces, takeoff, { gridMetres: 50, toleranceMetres: 250 });
    expect(out.tracks[0].name).toBe('Ada');
    const places = diagramTrackLatLon(out.tracks[0].steps, 50, takeoff);
    const last = fixes.at(-1)!;
    const [lat, lon] = places.at(-1)!;
    const miss = localEastNorth(last.lat, last.lon, lat, lon);
    expect(Math.hypot(miss.east, miss.north)).toBeLessThan(40);
  });
});

describe('simplifyLine', () => {
  test('keeps the ends, drops what lies on a straight line, keeps a turn back', () => {
    expect(simplifyLine([0, 0, 1, 0, 2, 0, 3, 0, 10, 0], 0.5)).toEqual([0, 0, 10, 0]);
    // Out and back: the far end is the point a reader must see.
    expect(simplifyLine([0, 0, 5, 0, 10, 0, 5, 0, 0, 0], 0.5)).toEqual([0, 0, 10, 0, 0, 0]);
    expect(simplifyLine([0, 0], 1)).toEqual([0, 0]);
  });

  test('a tolerance never below what a GPS fix means', () => {
    expect(traceToleranceMetres(0)).toBe(5);
    expect(traceToleranceMetres(100_000)).toBe(50);
  });
});

/** A day with the logger on throughout: a drive up at 50 km/h, an hour on
 * launch, a flight, ten minutes packing up, and a drive home. */
function wholeDay(lat0: number, lon0: number): { fixes: TrackFix[]; launch: number; landing: number } {
  const fixes: TrackFix[] = [];
  let t = 1_700_000_000;
  let [north, east, alt] = [0, 0, 300];
  const add = (n: number, dNorth: number, dEast: number, dAlt: number) => {
    for (let i = 0; i < n; i++) {
      north += dNorth;
      east += dEast;
      alt += dAlt;
      fixes.push({ lat: lat0 + north / 111_000, lon: lon0 + east / 90_000, alt, t });
      t += 5;
    }
  };
  add(240, 70, 0, 2);
  add(720, 0, 0, 0);
  const launch = fixes.length - 1;
  add(300, 20, 30, 4);
  add(600, 10, 55, -3.4);
  const landing = fixes.length - 1;
  add(120, 0, 0, 0);
  add(400, -30, -70, 0.2);
  return { fixes, launch, landing };
}

const packed = (fixes: TrackFix[]) => {
  const { manifest, data } = packTracks({ pilots: [{ id: 'p', name: 'P', fixes }] });
  return { data, count: manifest.pilots[0].vertexCount, stride: manifest.floatsPerVertex };
};

describe('flightSpan', () => {
  test('leaves out the drive to launch and the drive home', () => {
    const day = wholeDay(-36, 148);
    const { data, count, stride } = packed(day.fixes);
    const [first, last] = flightSpan(data, 0, count, stride);
    // Within what counts as standing still: 60 metres, a few fixes.
    expect(Math.abs(first - day.launch)).toBeLessThanOrEqual(3);
    expect(Math.abs(last - day.landing)).toBeLessThanOrEqual(3);
  });

  test('is the whole recording when the logger was only on in the air', () => {
    const { data, count, stride } = packed(flight(-36, 148));
    expect(flightSpan(data, 0, count, stride)).toEqual([0, count - 1]);
  });

  test('a glider parked into the wind is still flying', () => {
    // Five minutes over one spot, climbing: then on.
    const fixes: TrackFix[] = [];
    for (let i = 0; i < 100; i++) fixes.push({ lat: -36 + i * 0.0005, lon: 148, alt: 1000 + i, t: i * 5 });
    for (let i = 0; i < 60; i++) fixes.push({ lat: -35.95, lon: 148, alt: 1100 - i * 3, t: 500 + i * 5 });
    for (let i = 0; i < 100; i++) fixes.push({ lat: -35.95 + i * 0.0005, lon: 148, alt: 920 - i * 5, t: 800 + i * 5 });
    const { data, count, stride } = packed(fixes);
    expect(flightSpan(data, 0, count, stride)).toEqual([0, count - 1]);
  });

  test('a logger left on a table is drawn whole', () => {
    const fixes = Array.from({ length: 200 }, (_, i) => ({ lat: -36, lon: 148, alt: 300, t: i * 5 }));
    const { data, count, stride } = packed(fixes);
    expect(flightSpan(data, 0, count, stride)).toEqual([0, 199]);
  });
});

describe('a flight between two drives', () => {
  const takeoff = { lat: -36, lon: 148 };

  test('is marked in the thinned track, and alone in the overview', async () => {
    const day = wholeDay(takeoff.lat, takeoff.lon);
    const landed = day.fixes[day.landing];
    const at = localEastNorth(takeoff.lat, takeoff.lon, landed.lat, landed.lon);
    const traces = await readTraces(await bundleOf([{ id: 'p', name: 'P', fixes: day.fixes }]), 5, { flights: true });
    const full = diagramTracks(traces, takeoff, diagramTrackResolution(tracesReach(traces, takeoff)));
    const [track] = full.tracks;
    const metres = diagramTrackMetres(track.steps, full.gridMetres);
    const [, last] = track.flight!;
    expect(Math.hypot(metres[last * 2] - at.east, metres[last * 2 + 1] - at.north)).toBeLessThan(100);

    const small = overviewTracks(full);
    const flown = diagramTrackMetres(small.tracks[0].steps, small.gridMetres);
    expect(Math.hypot(flown.at(-2)! - at.east, flown.at(-1)! - at.north)).toBeLessThan(100 + small.gridMetres);
    expect(small.tracks[0]).not.toHaveProperty('name');
  });

  test('a track that is all flight says nothing', async () => {
    const traces = await readTraces(await bundleOf([{ id: 'p', name: 'P', fixes: flight(-36, 148) }]), 5, { flights: true });
    const full = diagramTracks(traces, takeoff, { gridMetres: 5, toleranceMetres: 25 });
    expect(full.tracks[0]).not.toHaveProperty('flight');
  });
});
