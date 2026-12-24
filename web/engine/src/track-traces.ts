/**
 * Every pilot's tracklog for one task, thinned for drawing.
 *
 * Two drawings of an open-distance task show each pilot's real track, and
 * both read them from here:
 *
 * - the results record's map (frontend results-record/open-distance-diagram-pdf.ts),
 *   which reads the 3D replay bundle itself and thins it to print size;
 * - the task page's diagram (frontend comp/OpenDistanceDiagram.tsx), which
 *   asks competition-api for the tracks already thinned (`diagramTracks()`
 *   below, served by `GET /api/comp/:id/task/:id/diagram-tracks`), so a phone
 *   downloads tens of kilobytes rather than the bundle.
 *
 * The tracks come from the task's 3D
 * replay bundle (`GET /api/comp/:id/task/:id/3dvis`), not from one IGC
 * download per pilot: it is ONE request per task, already cached by the API,
 * it holds every track the scorer reads (a track withheld by a HARD
 * data-quality check is left out of both), and it carries each pilot's public
 * comp_pilot id, so a track pairs with its published score by id, never by
 * name.
 *
 * The bundle is `[uint32 LE manifest length][manifest JSON][gzipped Float32
 * [x, y, z, tRel] per fix]`, with x east and z south in metres on the
 * packer's equirectangular plane (engine track-packer.ts). This reads it,
 * undoes that projection exactly, and keeps only the fixes a drawing needs
 * (`simplifyLine`). A 1 Hz track has thousands of fixes; at the size the
 * record prints, most of them land on the same spot.
 *
 * Pure apart from the native `DecompressionStream`, which the browser, Node
 * and workerd all have, so it runs in the Pages Function and in the tests.
 */
import { localEastNorth, metresPerDegree } from "./geo";
import type { TrackManifest } from "./track-packer";

/** One pilot's track, as both drawings take it. */
export interface PilotTrace {
  /** The pilot's public comp_pilot id, as the score API spells it. */
  id: string;
  name: string;
  /** Latitude and longitude in degrees, alternating: [lat, lon, lat, lon, …]. */
  points: number[];
  /**
   * Which of `points` are the flight, as the numbers of its first and last
   * point (inclusive): the rest is the logger in a car. Present only when
   * asked for (`readTraces(…, { flights: true })`).
   */
  flight?: [first: number, last: number];
}

/** A logger that stays within this many metres… */
const STOP_RADIUS_M = 60;
/** …for this many seconds is standing still. A glider parked into the wind
 * drifts further than that, or climbs and sinks through STOP_HEIGHT_M. */
const STOP_SECONDS = 180;
const STOP_HEIGHT_M = 25;

/**
 * Where the flight begins and ends in a recording, as fix numbers
 * (inclusive). Loggers are switched on in the car park and left on for the
 * drive home, so the first and last fix are often on a road, and a pin at
 * the last one would say the pilot landed at the pub.
 *
 * The recording is cut wherever the logger stood still, and the flight is the
 * piece that holds the highest fix: a hill launch is the highest place a
 * pilot stands, so a flight that never climbed begins at it, and one that
 * climbed is above every road. Speed cannot tell the two apart (a car and a
 * glider both do 60 km/h), and the takeoff detector is for scoring a flight,
 * not for finding one between two drives.
 *
 * For drawing only. Nothing here is scored.
 *
 * `fixes` is [x, height, z, seconds] per fix, metres, as the replay bundle
 * holds them, `stride` numbers apart, starting at `from`.
 */
export function flightSpan(
  fixes: ArrayLike<number>,
  from: number,
  count: number,
  stride: number
): [first: number, last: number] {
  const x = (i: number) => fixes[from + i * stride];
  const y = (i: number) => fixes[from + i * stride + 1];
  const z = (i: number) => fixes[from + i * stride + 2];
  const t = (i: number) => fixes[from + i * stride + 3];

  // The last fix at the greatest height, so the wait on a hill launch lies
  // before it and the flight off it after.
  let top = 0;
  for (let i = 1; i < count; i++) if (y(i) >= y(top)) top = i;

  let first = 0;
  let last = count - 1;
  let i = 0;
  while (i < count) {
    // How long the logger stays put from fix i on.
    let j = i;
    let low = y(i);
    let high = y(i);
    while (j + 1 < count) {
      const dx = x(j + 1) - x(i);
      const dz = z(j + 1) - z(i);
      if (dx * dx + dz * dz > STOP_RADIUS_M * STOP_RADIUS_M) break;
      const h = y(j + 1);
      if (Math.max(high, h) - Math.min(low, h) > STOP_HEIGHT_M) break;
      low = Math.min(low, h);
      high = Math.max(high, h);
      j++;
    }
    if (t(j) - t(i) >= STOP_SECONDS) {
      if (i > top) {
        last = i;
        break;
      }
      // A stop before the top, or the wait on launch that holds it.
      first = j;
      i = j + 1;
    } else i++;
  }
  // Nothing after the last stop: a recording with no flight in it, drawn whole.
  return first < last ? [first, last] : [0, count - 1];
}

/**
 * The thinning a task's tracks get before they are kept, in metres: a fifth
 * of a point or less on a map whose furthest flight is `reachMetres` from the
 * launch. The drawing thins them again at its own scale; this only has to be
 * fine enough not to show. Never under 5 m, below what a GPS fix means.
 */
export function traceToleranceMetres(reachMetres: number): number {
  return Math.max(5, reachMetres / 2000);
}

/** Thin a line in pieces cut at `cuts` (point numbers), so that each cut
 * survives. Returns the points kept and where each cut now is. */
function simplifyInPieces(
  xy: ArrayLike<number>,
  cuts: readonly number[],
  tolerance: number
): { points: number[]; cuts: number[] } {
  const flat = Array.from(xy);
  const points: number[] = [];
  const at: number[] = [];
  let start = 0;
  for (const end of [...cuts, flat.length / 2 - 1]) {
    const piece = simplifyLine(flat.slice(start * 2, (end + 1) * 2), tolerance);
    // The piece begins where the one before it ended.
    points.push(...(points.length > 0 ? piece.slice(2) : piece));
    at.push(points.length / 2 - 1);
    start = end;
  }
  return { points, cuts: at.slice(0, cuts.length) };
}

/**
 * Read a 3D replay bundle into one trace per pilot, each thinned to
 * `toleranceMetres` (see traceToleranceMetres). With `flights`, each also
 * says which part of it is the flight (flightSpan).
 */
export async function readTraces(
  bundle: ArrayBuffer,
  toleranceMetres: number,
  { flights = false }: { flights?: boolean } = {}
): Promise<PilotTrace[]> {
  if (bundle.byteLength < 4) throw new Error("3dvis bundle truncated");
  // The engine is built without the DOM's types; the browser, Node, Bun and
  // workerd all have these globals.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const manifestLength = new DataView(bundle).getUint32(0, true);
  const manifest = JSON.parse(
    new g.TextDecoder().decode(new Uint8Array(bundle, 4, manifestLength))
  ) as TrackManifest;
  const zipped = new g.Response(bundle.slice(4 + manifestLength)).body.pipeThrough(
    new g.DecompressionStream("gzip")
  );
  const data = new Float32Array(await new g.Response(zipped).arrayBuffer());

  const { lat0, lon0 } = manifest.origin;
  const { mPerDegLat, mPerDegLon, floatsPerVertex: fpv } = manifest;
  return manifest.pilots.map((pilot) => {
    const xz = new Float64Array(pilot.vertexCount * 2);
    for (let i = 0; i < pilot.vertexCount; i++) {
      const o = (pilot.vertexOffset + i) * fpv;
      xz[i * 2] = data[o];
      xz[i * 2 + 1] = data[o + 2];
    }
    let kept: number[];
    let flight: [number, number] | undefined;
    if (flights) {
      const cut = simplifyInPieces(xz, flightSpan(data, pilot.vertexOffset * fpv, pilot.vertexCount, fpv), toleranceMetres);
      kept = cut.points;
      flight = [cut.cuts[0], cut.cuts[1]];
    } else kept = simplifyLine(xz, toleranceMetres);
    const points: number[] = [];
    for (let i = 0; i < kept.length; i += 2) {
      // The packer's projection, inverted: x = (lon − lon0)·m/°lon,
      // z = (lat0 − lat)·m/°lat.
      points.push(lat0 - kept[i + 1] / mPerDegLat, lon0 + kept[i] / mPerDegLon);
    }
    return { id: pilot.id, name: pilot.name, points, ...(flight ? { flight } : {}) };
  });
}

/**
 * Thin a polyline (`[x, y, x, y, …]`) to the points that matter at
 * `tolerance`: first drop every point within `tolerance` of the last one
 * kept, then Ramer–Douglas–Peucker at the same tolerance. The first and the
 * last point are always kept. Iterative, so a long track cannot overflow the
 * stack.
 */
export function simplifyLine(xy: ArrayLike<number>, tolerance: number): number[] {
  const n = Math.floor(xy.length / 2);
  if (n <= 2) return Array.from(xy).slice(0, n * 2);

  // Radial pass: cheap, and it removes most of a slow or circling track.
  const radial: number[] = [xy[0], xy[1]];
  let lastX = xy[0];
  let lastY = xy[1];
  const t2 = tolerance * tolerance;
  for (let i = 1; i < n - 1; i++) {
    const x = xy[i * 2];
    const y = xy[i * 2 + 1];
    if ((x - lastX) ** 2 + (y - lastY) ** 2 >= t2) {
      radial.push(x, y);
      lastX = x;
      lastY = y;
    }
  }
  radial.push(xy[(n - 1) * 2], xy[(n - 1) * 2 + 1]);

  const m = radial.length / 2;
  if (m <= 2) return radial;
  const keep = new Uint8Array(m);
  keep[0] = 1;
  keep[m - 1] = 1;
  const stack: number[] = [0, m - 1];
  while (stack.length > 0) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    let worst = 0;
    let index = -1;
    const ax = radial[first * 2];
    const ay = radial[first * 2 + 1];
    const dx = radial[last * 2] - ax;
    const dy = radial[last * 2 + 1] - ay;
    const length2 = dx * dx + dy * dy;
    for (let i = first + 1; i < last; i++) {
      const px = radial[i * 2] - ax;
      const py = radial[i * 2 + 1] - ay;
      // Distance to the segment, squared: to an end where the foot falls
      // outside it, so a track that doubles back is kept.
      let d2: number;
      if (length2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        d2 = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      }
      if (d2 > worst) {
        worst = d2;
        index = i;
      }
    }
    if (index !== -1 && worst > t2) {
      keep[index] = 1;
      stack.push(first, index, index, last);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < m; i++) if (keep[i]) out.push(radial[i * 2], radial[i * 2 + 1]);
  return out;
}

/** The coarsest the task page's tracks are thinned, metres. */
export const DIAGRAM_TRACK_MAX_TOLERANCE_M = 250;
/** The grid is this many times finer than the thinning. */
const GRID_PER_TOLERANCE = 5;

/**
 * How finely the task page's tracks are kept, for a field whose furthest
 * point is `reachMetres` from the take-off: a thousandth of the reach, and
 * never coarser than 250 m. A screen draws the diagram a few hundred points
 * across, so a thousandth of the reach is under half a point at any width.
 * On a 100 km field that is the 250 m cap, which keeps every turn a reader
 * can see; on a 5 km field it is 5 m, where 250 m would draw a track as a
 * handful of straight strokes. Never under 5 m, below what a GPS fix means.
 * The grid is a fifth of it, so it adds no visible error of its own.
 */
export function diagramTrackResolution(reachMetres: number): { toleranceMetres: number; gridMetres: number } {
  const toleranceMetres = Math.min(DIAGRAM_TRACK_MAX_TOLERANCE_M, Math.max(5, Math.round(reachMetres / 1000)));
  return { toleranceMetres, gridMetres: toleranceMetres / GRID_PER_TOLERANCE };
}

/** How far the furthest point of any trace lies from the take-off, metres. */
export function tracesReach(traces: readonly PilotTrace[], takeoff: { lat: number; lon: number }): number {
  let reach = 0;
  for (const trace of traces) {
    for (let i = 0; i + 1 < trace.points.length; i += 2) {
      const { east, north } = localEastNorth(takeoff.lat, takeoff.lon, trace.points[i], trace.points[i + 1]);
      reach = Math.max(reach, Math.hypot(east, north));
    }
  }
  return reach;
}

/**
 * The task page's tracks, as competition-api serves them: each pilot's track
 * thinned to `toleranceMetres`, in metres east and north of the take-off,
 * snapped to a `gridMetres` grid and written as whole grid steps, the first
 * point from the take-off and each next one from the point before.
 *
 * A screen draws the diagram a few hundred points across, so a field of
 * flights 100 km long is about 200 m to a point: thinning at that size drops
 * nothing a reader can see, and leaves a few dozen points a track. The grid
 * is finer than the thinning so that it adds no visible error of its own;
 * it only makes every number a small integer.
 */
export interface DiagramTracks {
  /** Size of one grid step, metres. */
  gridMetres: number;
  /** How far a dropped fix may lie from the line kept, metres. */
  toleranceMetres: number;
  /** One per pilot with a track, by public comp_pilot id. */
  tracks: Array<{
    id: string;
    /** The pilot's name, as the bundle carries it. */
    name: string;
    /** [east, north, dEast, dNorth, dEast, dNorth, …] in grid steps. */
    steps: number[];
    /**
     * Which points of `steps` are the flight, its first and last by number
     * (a point is a pair). The last is where the pilot landed. Absent when
     * the whole of it is, or when the traces did not say.
     */
    flight?: [first: number, last: number];
  }>;
}

export function diagramTracks(
  traces: readonly PilotTrace[],
  takeoff: { lat: number; lon: number },
  options: { gridMetres: number; toleranceMetres: number }
): DiagramTracks {
  const { gridMetres, toleranceMetres } = options;
  const tracks = traces.flatMap((trace) => {
    const en: number[] = [];
    for (let i = 0; i + 1 < trace.points.length; i += 2) {
      const { east, north } = localEastNorth(takeoff.lat, takeoff.lon, trace.points[i], trace.points[i + 1]);
      en.push(east, north);
    }
    // Thinned again on the take-off's own plane, so the tolerance holds in
    // the drawing's frame and not only the bundle's.
    const cut = simplifyInPieces(en, trace.flight ?? [], toleranceMetres);
    const thin = cut.points;
    const steps: number[] = [];
    // Where each kept point went, since two on one grid step become one.
    const placed: number[] = [];
    let lastE = 0;
    let lastN = 0;
    for (let i = 0; i < thin.length; i += 2) {
      const e = Math.round(thin[i] / gridMetres);
      const n = Math.round(thin[i + 1] / gridMetres);
      // Two points on one grid step draw nothing between them.
      if (i === 0 || e !== lastE || n !== lastN) {
        steps.push(e - lastE, n - lastN);
        lastE = e;
        lastN = n;
      }
      placed.push(steps.length / 2 - 1);
    }
    if (steps.length < 4) return [];
    const flight = cut.cuts.map((c) => placed[c]) as [number, number] | [];
    const whole = flight.length === 0 || (flight[0] === 0 && flight[1] === steps.length / 2 - 1);
    return [{ id: trace.id, name: trace.name, steps, ...(whole ? {} : { flight: flight as [number, number] }) }];
  });
  return { gridMetres, toleranceMetres, tracks };
}

/** An overview is thinned to this share of how far the field went. */
const OVERVIEW_SHARE = 300;

/**
 * The same tracks for a map of a whole competition, where every task is drawn
 * at once a few hundred points across: only the flights, thinned to a three
 * hundredth of the field's reach, and no names. About a tenth of the size.
 */
export function overviewTracks(full: DiagramTracks): {
  gridMetres: number;
  toleranceMetres: number;
  tracks: Array<{ id: string; steps: number[] }>;
} {
  const flown = full.tracks.map((t) => {
    const metres = diagramTrackMetres(t.steps, full.gridMetres);
    return { id: t.id, metres: t.flight ? metres.slice(t.flight[0] * 2, t.flight[1] * 2 + 2) : metres };
  });
  let reach = 0;
  for (const { metres } of flown) {
    for (let i = 0; i < metres.length; i += 2) reach = Math.max(reach, Math.hypot(metres[i], metres[i + 1]));
  }
  const toleranceMetres = Math.max(full.toleranceMetres, Math.round(reach / OVERVIEW_SHARE));
  const gridMetres = toleranceMetres / GRID_PER_TOLERANCE;
  return {
    gridMetres,
    toleranceMetres,
    tracks: flown.map(({ id, metres }) => {
      const thin = simplifyLine(metres, toleranceMetres);
      const steps: number[] = [];
      let e = 0;
      let n = 0;
      for (let i = 0; i < thin.length; i += 2) {
        const nextE = Math.round(thin[i] / gridMetres);
        const nextN = Math.round(thin[i + 1] / gridMetres);
        steps.push(nextE - e, nextN - n);
        e = nextE;
        n = nextN;
      }
      return { id, steps };
    }),
  };
}

/** Undo diagramTracks' encoding: metres east and north, [e, n, e, n, …]. */
export function diagramTrackMetres(steps: readonly number[], gridMetres: number): number[] {
  const out: number[] = [];
  let e = 0;
  let n = 0;
  for (let i = 0; i + 1 < steps.length; i += 2) {
    e += steps[i];
    n += steps[i + 1];
    out.push(e * gridMetres, n * gridMetres);
  }
  return out;
}

/**
 * Undo diagramTracks' encoding into latitude and longitude, [[lat, lon], …],
 * for a reader that wants places, not a drawing (mcp-api's get_task_tracks).
 * Five decimals: about a metre, far finer than the thinning.
 */
export function diagramTrackLatLon(
  steps: readonly number[],
  gridMetres: number,
  takeoff: { lat: number; lon: number }
): Array<[number, number]> {
  // localEastNorth's own plane, inverted exactly: the points were put on it
  // by that projection, so this is the one that gives them back.
  const { mPerDegLat, mPerDegLon } = metresPerDegree(takeoff.lat);
  const metres = diagramTrackMetres(steps, gridMetres);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < metres.length; i += 2) {
    const lat = takeoff.lat + metres[i + 1] / mPerDegLat;
    const lon = takeoff.lon + metres[i] / mPerDegLon;
    out.push([Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5]);
  }
  return out;
}
