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

/**
 * Read a 3D replay bundle into one trace per pilot, each thinned to
 * `toleranceMetres` (see traceToleranceMetres).
 */
export async function readTraces(bundle: ArrayBuffer, toleranceMetres: number): Promise<PilotTrace[]> {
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
    const kept = simplifyLine(xz, toleranceMetres);
    const points: number[] = [];
    for (let i = 0; i < kept.length; i += 2) {
      // The packer's projection, inverted: x = (lon − lon0)·m/°lon,
      // z = (lat0 − lat)·m/°lat.
      points.push(lat0 - kept[i + 1] / mPerDegLat, lon0 + kept[i] / mPerDegLon);
    }
    return { id: pilot.id, name: pilot.name, points };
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
    const thin = simplifyLine(en, toleranceMetres);
    const steps: number[] = [];
    let lastE = 0;
    let lastN = 0;
    for (let i = 0; i < thin.length; i += 2) {
      const e = Math.round(thin[i] / gridMetres);
      const n = Math.round(thin[i + 1] / gridMetres);
      // Two points on one grid step draw nothing between them.
      if (i > 0 && e === lastE && n === lastN) continue;
      steps.push(e - lastE, n - lastN);
      lastE = e;
      lastN = n;
    }
    return steps.length >= 4 ? [{ id: trace.id, name: trace.name, steps }] : [];
  });
  return { gridMetres, toleranceMetres, tracks };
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
