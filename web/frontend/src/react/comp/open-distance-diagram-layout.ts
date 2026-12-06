/**
 * Geometry for the open-distance diagram (see OpenDistanceDiagram.tsx).
 *
 * An open-distance task is one take-off cylinder and nothing else, so the
 * route diagram (task-diagram-layout.ts) has only a ring and a name to draw.
 * What a pilot wants to see is the country round the launch: how far the
 * landmarks are, which way the day is going, and afterwards where everyone
 * went. This lays that out, in three states:
 *
 * - No wind, no flights: the view is fitted to the launch and to every one of
 *   the comp's waypoints, the full circle.
 * - Wind: it is fitted to the waypoints in a SECTOR 45° either side of
 *   downwind, so the launch sits on the upwind side and the picture opens the
 *   way the day will go.
 * - Flights: it is fitted to the flights and not to the landmarks. It runs out
 *   to the first ring past the furthest flight, so the furthest anyone flew
 *   is about the furthest thing in sight.
 *
 * Every waypoint that falls inside the frame is drawn. Without flights the
 * rings run out to the furthest waypoint the view was fitted to.
 *
 * Rings are measured from the cylinder's EDGE, which is where the scored
 * distance starts (open-distance-scoring.ts), so each ring is a line of equal
 * score. Their distances are lettered along one bearing before there are
 * flights, and beside the field once there are (open-distance-ring-labels.ts),
 * so a reader can follow a ring from a flight's end to its distance.
 *
 * Pure math, no DOM, and deterministic: the page that draws this is
 * server-rendered, so the same input must give the same numbers twice. Every
 * coordinate is rounded for the same reason.
 */
import {
  bearingFromComponents,
  localEastNorth,
  simplifyLine,
  type WaypointFileRecord,
  type XCTask,
} from "@glidecomp/engine";
import { placeRingLabels } from "./open-distance-ring-labels";
import type { DiagramPoint } from "./task-diagram-layout";
import type { TaskScoreData } from "./types";

/**
 * The drawing's size and marks, in diagram units. The task page
 * (OpenDistanceDiagram.tsx) and the results record
 * (results-record/open-distance-diagram-pdf.ts) both draw at these, so the
 * record shows the drawing an organiser already knows from the page.
 */
export const OPEN_DISTANCE_DIAGRAM = {
  /** Wider than the route diagram's pane: this one has names to find room for. */
  width: 540,
  height: 380,
  padding: 34,
  dotRadius: 3.4,
  /** The furthest flight's line; every other flight is a hairline. */
  lineWidth: 1.8,
  labelMaxChars: 18,
} as const;

/**
 * The comp's waypoint set as the diagram's landmarks. A landmark is known by
 * its name; the code is for an instrument, so it is only the fallback.
 */
export function openDistanceWaypoints(records: readonly WaypointFileRecord[]): OpenDistanceWaypoint[] {
  return records.map((w) => ({ name: w.name || w.code, lat: w.latitude, lon: w.longitude }));
}

/**
 * Every scored flight of a task, all classes together, as the diagram draws
 * them. A score stored before `furthest_point` existed has none, and the
 * diagram then draws no flights.
 */
export function openDistanceFlights(score: Pick<TaskScoreData, "class_scores"> | null): OpenDistanceFlight[] {
  return (score?.class_scores ?? []).flatMap((c) =>
    c.pilots.flatMap((p) =>
      p.furthest_point && p.flown_distance > 0
        ? [
            {
              id: p.comp_pilot_id,
              name: p.pilot_name,
              distanceM: p.flown_distance,
              lat: p.furthest_point.latitude,
              lon: p.furthest_point.longitude,
            },
          ]
        : []
    )
  );
}

/** A landmark from the comp's waypoint set. */
export interface OpenDistanceWaypoint {
  name: string;
  lat: number;
  lon: number;
}

/** One scored flight: where its scored line ends, and how long the line is. */
export interface OpenDistanceFlight {
  id: string;
  name: string;
  /** Scored open distance in metres (cylinder edge to furthest point). */
  distanceM: number;
  lat: number;
  lon: number;
}

/** One pilot's tracklog: metres east and north of the take-off, alternating. */
export interface OpenDistanceTrack {
  id: string;
  metres: readonly number[];
}

export interface OpenDistanceDiagramInput {
  /** The task. Its first turnpoint is the take-off. */
  task: XCTask;
  waypoints: OpenDistanceWaypoint[];
  /** Degrees the wind blows FROM, or null when there is no weather yet. */
  windFromDeg: number | null;
  flights: OpenDistanceFlight[];
  /**
   * Each pilot's tracklog, by the pilot's public id, as metres east and
   * north of the take-off centre, alternating (engine `diagramTrackMetres`).
   * Optional: without them each flight is its straight scored line. The view
   * is fitted to the flights' furthest points either way, so a drawing with
   * tracks has the same frame, rings and landmarks as one without.
   */
  tracks?: readonly OpenDistanceTrack[];
}

export interface OpenDistanceDiagramOptions {
  width: number;
  height: number;
  /** Inset kept clear on every side, diagram units. */
  padding: number;
  /** Size every name is painted at, diagram units. */
  labelFontSize: number;
  /** Radius of the launch dot, diagram units. */
  dotRadius: number;
  /** Metres in one unit of the reader's distance preference (1000 for km). */
  ringUnitMetres: number;
  /** A ring's value in that unit, as the reader sees it ("50 km"). */
  ringLabel: (value: number) => string;
  /** The words beside the furthest flight ("Zeller · 89.2 km"). */
  flightLabel: (flight: OpenDistanceFlight) => string;
  /** Top-left box the wind rose occupies; nothing is lettered inside it. */
  reserved?: { width: number; height: number } | null;
  /** Names longer than this are cut short with an ellipsis. */
  labelMaxChars?: number;
  /** At most this many labelled rings (default 12): past it, a coarser step. */
  maxRings?: number;
  /**
   * With flights, who letters the rings' distances: this layout, beside the
   * flights' lines (the default), or the caller, round a drawing of its own.
   * The results record draws every tracklog and names every pilot first, so
   * it places them itself. With no flights they are lettered here either way,
   * along one bearing.
   */
  ringFiguresWithFlights?: "here" | "caller";
  /**
   * How finely `traces` are kept, diagram units: a point nearer the line than
   * this is dropped (simplifyLine). Default half a unit, below what a screen
   * shows at the diagram's width.
   */
  traceTolerance?: number;
}

export interface OpenDistanceLabel {
  text: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
}

export interface OpenDistanceRing {
  /** Distance from the cylinder edge, in the reader's unit. */
  value: number;
  /** Radius from the launch centre, diagram units. */
  radius: number;
  /** A minor ring is a faint half-step between two labelled ones. */
  major: boolean;
  label: OpenDistanceLabel | null;
}

export interface OpenDistanceDiagramLayout {
  width: number;
  height: number;
  /** Which sector the view was fitted to. */
  view: "full" | "downwind" | "field";
  launch: {
    name: string;
    center: DiagramPoint;
    /** Cylinder radius, diagram units. */
    radius: number;
    /** False when the cylinder is too small to see at this scale. */
    showCylinder: boolean;
    label: OpenDistanceLabel | null;
  };
  rings: OpenDistanceRing[];
  /** Every waypoint inside the frame. `label` is null where a name had no room. */
  waypoints: Array<{ name: string; x: number; y: number; label: OpenDistanceLabel | null }>;
  /** Each scored line, cylinder edge to furthest point. The furthest is first. */
  flights: Array<{ id: string; name: string; from: DiagramPoint; to: DiagramPoint; best: boolean }>;
  bestLabel: OpenDistanceLabel | null;
  /**
   * Each tracklog in `tracks`, placed and thinned, the furthest flight's
   * last so it is drawn on top. Empty without traces. A pilot with a track
   * may have no flight (they never left the cylinder), and a flight with no
   * track (a manual flight) keeps its straight line in `flights`.
   */
  tracks: Array<{ id: string; points: DiagramPoint[]; best: boolean }>;
  /** The value of the outermost ring, in the reader's unit; 0 with no rings. */
  reach: number;
  metresPerUnit: number;
}

/** Half the width of the sector a wind or a field of flights selects. */
export const SECTOR_HALF_ANGLE_DEG = 45;

/** Rough mean glyph advance as a fraction of font size, for label boxes. */
const GLYPH_ADVANCE = 0.58;
/** A cylinder smaller than this is invisible noise, so it isn't drawn. */
const MIN_CYLINDER_UNITS = 3.5;
/** With nothing to fit but the launch: metres of view to show. */
const DEGENERATE_SPAN_M = 2000;
/** A waypoint this close to the take-off centre IS the take-off. */
const LAUNCH_WAYPOINT_M = 100;
/** Labelled rings are at least this many font sizes apart. */
const RING_SPACING_EM = 3.2;
/** A minor ring is drawn only when it has this many font sizes of room. */
const MINOR_SPACING_EM = 1.3;
/** Ring steps, in the reader's unit, and the half-step drawn between them. */
const RING_STEPS: Array<{ step: number; minor: number | null }> = [
  { step: 0.5, minor: null },
  { step: 1, minor: 0.5 },
  { step: 2, minor: 1 },
  { step: 5, minor: null },
  { step: 10, minor: 5 },
  { step: 25, minor: null },
  { step: 50, minor: 25 },
  { step: 100, minor: 50 },
  { step: 250, minor: null },
  { step: 500, minor: 250 },
  { step: 1000, minor: 500 },
];
/** More rings than this is a target, not a scale (unless asked for more). */
const MAX_MAJOR_RINGS = 12;

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** A drawn line thinned again, for geometry that needs less than the eye. */
function coarser(points: DiagramPoint[], tolerance: number): DiagramPoint[] {
  const thin = simplifyLine(points.flatMap((p) => [p.x, p.y]), tolerance);
  const out: DiagramPoint[] = [];
  for (let i = 0; i < thin.length; i += 2) out.push({ x: thin[i], y: thin[i + 1] });
  return out;
}

/** Smallest angle between two bearings, degrees. */
export function bearingDifference(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

function truncate(text: string, maxChars: number | undefined): string {
  if (!maxChars || text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

/** The box a label covers. `y` is the text baseline. */
function labelBox(x: number, y: number, text: string, size: number, anchor: OpenDistanceLabel["anchor"]): Box {
  const width = text.length * GLYPH_ADVANCE * size;
  const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  return { x0, x1: x0 + width, y0: y - size * 0.82, y1: y + size * 0.26 };
}

function overlaps(a: Box, b: Box, margin: number): boolean {
  return a.x0 < b.x1 + margin && a.x1 > b.x0 - margin && a.y0 < b.y1 + margin && a.y1 > b.y0 - margin;
}

function covers(box: Box, point: DiagramPoint, margin: number): boolean {
  return (
    point.x > box.x0 - margin &&
    point.x < box.x1 + margin &&
    point.y > box.y0 - margin &&
    point.y < box.y1 + margin
  );
}

/**
 * Lay out an open-distance task. Returns null for a task with no take-off, or
 * one whose coordinates are unusable: the caller draws nothing.
 */
export function buildOpenDistanceDiagram(
  input: OpenDistanceDiagramInput,
  options: OpenDistanceDiagramOptions
): OpenDistanceDiagramLayout | null {
  const takeoff = input.task.turnpoints?.[0];
  if (!takeoff) return null;
  const lat0 = takeoff.waypoint?.lat;
  const lon0 = takeoff.waypoint?.lon;
  if (!Number.isFinite(lat0) || !Number.isFinite(lon0)) return null;

  const { width, height, padding, dotRadius, ringUnitMetres, labelMaxChars } = options;
  const maxRings = options.maxRings ?? MAX_MAJOR_RINGS;
  const fontSize = options.labelFontSize;
  const radiusM = Math.max(0, takeoff.radius || 0);

  /** Metres east and north of the take-off centre, with the bearing there. */
  const locate = (lat: number, lon: number) => {
    const { east, north } = localEastNorth(lat0, lon0, lat, lon);
    return { east, north, distance: Math.hypot(east, north), bearing: bearingFromComponents(east, north) };
  };

  const waypoints = input.waypoints
    .filter((w) => Number.isFinite(w.lat) && Number.isFinite(w.lon))
    .map((w) => ({ name: w.name, ...locate(w.lat, w.lon) }))
    .filter((w) => w.distance > LAUNCH_WAYPOINT_M);

  const flights = input.flights
    .filter((f) => f.distanceM > 0 && Number.isFinite(f.lat) && Number.isFinite(f.lon))
    .map((f) => ({ flight: f, ...locate(f.lat, f.lon) }))
    .filter((f) => f.distance > radiusM)
    // Furthest first, and by id among equals so the order never depends on
    // the order the scores happened to arrive in.
    .sort((a, b) => b.flight.distanceM - a.flight.distanceM || (a.flight.id < b.flight.id ? -1 : 1));

  // ---- which way the view opens --------------------------------------------
  let centreBearing: number | null = null;
  let view: OpenDistanceDiagramLayout["view"] = "full";
  if (input.windFromDeg != null && Number.isFinite(input.windFromDeg)) {
    centreBearing = (input.windFromDeg + 180) % 360;
    view = "downwind";
  } else if (flights.length > 0) {
    // Where the field went: the bearing of the flights' end points, summed.
    const east = flights.reduce((sum, f) => sum + f.east, 0);
    const north = flights.reduce((sum, f) => sum + f.north, 0);
    if (Math.hypot(east, north) > 1) {
      centreBearing = bearingFromComponents(east, north);
      view = "field";
    }
  }
  let sector = waypoints;
  if (centreBearing != null) {
    const bearing = centreBearing;
    sector = waypoints.filter((w) => bearingDifference(w.bearing, bearing) <= SECTOR_HALF_ANGLE_DEG);
    // A sector with no landmark and no flight in it shows nothing a full
    // circle would not show better.
    if (sector.length === 0 && flights.length === 0) {
      sector = waypoints;
      centreBearing = null;
      view = "full";
    }
  }

  // ---- fit ------------------------------------------------------------------
  /** The scale and the middle of a view that holds the launch and `points`. */
  const fit = (points: Array<{ east: number; north: number }>) => {
    let minE = -radiusM;
    let maxE = radiusM;
    let minN = -radiusM;
    let maxN = radiusM;
    for (const p of points) {
      minE = Math.min(minE, p.east);
      maxE = Math.max(maxE, p.east);
      minN = Math.min(minN, p.north);
      maxN = Math.max(maxN, p.north);
    }
    if (points.length === 0) {
      const half = Math.max(radiusM * 1.2, DEGENERATE_SPAN_M / 2);
      minE = minN = -half;
      maxE = maxN = half;
    }
    return {
      scale: Math.min(
        Math.max(1, width - 2 * padding) / Math.max(maxE - minE, 1e-6),
        Math.max(1, height - 2 * padding) / Math.max(maxN - minN, 1e-6)
      ),
      midE: (minE + maxE) / 2,
      midN: (minN + maxN) / 2,
    };
  };
  /**
   * The finest step whose rings are far enough apart to letter, and few
   * enough to read as a scale. `count` is how many rings a step needs: a step
   * too fine for the reach goes up to the next, so the rings always run as far
   * as they have to, rather than stopping short of the furthest flight.
   */
  const ringStep = (scale: number, count: (step: number) => number) =>
    RING_STEPS.find(
      (s) => s.step * ringUnitMetres * scale >= fontSize * RING_SPACING_EM && count(s.step) <= maxRings
    ) ?? RING_STEPS[RING_STEPS.length - 1];
  /** Rings to the first one past `reachM` (the flights' margin ring). */
  const ringsPast = (reachM: number) => (step: number) => Math.floor(reachM / ringUnitMetres / step + 1e-9) + 1;
  /** Rings to the first one at or past `reachM`. */
  const ringsTo = (reachM: number) => (step: number) => Math.max(1, Math.ceil(reachM / ringUnitMetres / step - 1e-9));

  // Before there are flights, the view holds the sector's landmarks. Once
  // there are, the flights are the day and the view closes in on them: it
  // runs out to the first ring past the furthest flight, so that ring is the
  // margin and the furthest anyone flew is about the furthest thing in sight.
  const must = flights.length > 0 ? flights : sector;
  let frame = fit(must);
  /** With flights: the ring the view runs out to, in the reader's unit. */
  let flightReach: number | null = null;
  if (flights.length > 0 && fontSize > 0) {
    const furthestM = Math.max(...flights.map((f) => f.distance));
    // The ring step depends on the scale, and the scale on the ring. A wider
    // view only ever asks for a coarser step, so this settles in a few turns.
    for (let turn = 0; turn < 5; turn++) {
      const step = ringStep(frame.scale, ringsPast(furthestM - radiusM)).step;
      const value = ringsPast(furthestM - radiusM)(step) * step;
      if (value === flightReach) break;
      flightReach = value;
      // Every flight's end pushed out by the same factor, so the ring shows
      // past the furthest one and a flight that went another way keeps a
      // margin too.
      const k = (radiusM + value * ringUnitMetres) / furthestM;
      frame = fit(flights.map((f) => ({ east: f.east * k, north: f.north * k })));
    }
  }
  const { scale, midE, midN } = frame;
  /** Diagram units; north is up. */
  const toUnits = (east: number, north: number): DiagramPoint => ({
    x: round(width / 2 + (east - midE) * scale),
    y: round(height / 2 - (north - midN) * scale),
  });
  const centre = toUnits(0, 0);
  const cylinder = radiusM * scale;

  // ---- what is in the frame -------------------------------------------------
  const inFrame = (p: DiagramPoint) => p.x >= 5 && p.x <= width - 5 && p.y >= 5 && p.y <= height - 5;
  const visible = waypoints.map((w) => ({ name: w.name, point: toUnits(w.east, w.north) })).filter((w) => inFrame(w.point));
  const marks = visible.map((w) => w.point);
  const ends = flights.map((f) => toUnits(f.east, f.north));
  /** Where a scored line starts: on the cylinder's edge, towards its far end. */
  const edgePoint = (f: { east: number; north: number; distance: number }) => {
    const k = f.distance > 0 ? radiusM / f.distance : 0;
    return toUnits(f.east * k, f.north * k);
  };

  // ---- tracklogs ------------------------------------------------------------
  // Placed on the frame the flights' ends chose, then thinned at the
  // drawing's own scale, which drops whatever the server's thinning left
  // that this size cannot show.
  const bestId = flights[0]?.flight.id ?? null;
  const tolerance = options.traceTolerance ?? 0.5;
  const tracks = (input.tracks ?? [])
    .map((trace) => {
      const xy: number[] = [];
      for (let i = 0; i + 1 < trace.metres.length; i += 2) {
        xy.push(width / 2 + (trace.metres[i] - midE) * scale, height / 2 - (trace.metres[i + 1] - midN) * scale);
      }
      const thin = simplifyLine(xy, tolerance);
      const points: DiagramPoint[] = [];
      for (let i = 0; i < thin.length; i += 2) points.push({ x: round(thin[i]), y: round(thin[i + 1]) });
      return { id: trace.id, points, best: trace.id === bestId };
    })
    .filter((t) => t.points.length >= 2)
    // The furthest last, so it is drawn over the field; the rest by id, so
    // the order never depends on the order the bundle listed them in.
    .sort((a, b) => Number(a.best) - Number(b.best) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const traced = new Set(tracks.map((t) => t.id));

  // ---- lettering ------------------------------------------------------------
  const taken: Box[] = [];
  if (options.reserved) {
    taken.push({ x0: 0, y0: 0, x1: options.reserved.width, y1: options.reserved.height });
  }
  {
    const keep = Math.max(cylinder, dotRadius) + 2;
    taken.push({ x0: centre.x - keep, x1: centre.x + keep, y0: centre.y - keep, y1: centre.y + keep });
  }

  /**
   * Find room for a label beside a point: eight positions, the one nearest
   * `prefer` (a screen direction, y down) first. Null when none is clear.
   */
  const place = (
    point: DiagramPoint,
    text: string,
    gap: number,
    prefer: [number, number] | null,
    obstacles: DiagramPoint[],
    margin: number
  ): OpenDistanceLabel | null => {
    const d = gap * 0.72;
    const candidates: Array<[number, number, number, number, OpenDistanceLabel["anchor"]]> = [
      [1, 0, point.x + gap, point.y + fontSize * 0.34, "start"],
      [-1, 0, point.x - gap, point.y + fontSize * 0.34, "end"],
      [0, -1, point.x, point.y - gap - fontSize * 0.1, "middle"],
      [0, 1, point.x, point.y + gap + fontSize * 0.78, "middle"],
      [0.7, -0.7, point.x + d, point.y - d, "start"],
      [-0.7, -0.7, point.x - d, point.y - d, "end"],
      [0.7, 0.7, point.x + d, point.y + d + fontSize * 0.6, "start"],
      [-0.7, 0.7, point.x - d, point.y + d + fontSize * 0.6, "end"],
    ];
    if (prefer) {
      // Stable, so two equally good positions keep the order above.
      const towards = (c: (typeof candidates)[number]) => c[0] * prefer[0] + c[1] * prefer[1];
      candidates.sort((a, b) => towards(b) - towards(a));
    }
    for (const [, , x, y, anchor] of candidates) {
      const box = labelBox(x, y, text, fontSize, anchor);
      if (box.x0 < 2 || box.x1 > width - 2 || box.y0 < 2 || box.y1 > height - 2) continue;
      if (taken.some((other) => overlaps(box, other, margin))) continue;
      if (obstacles.some((p) => covers(box, p, 2.5))) continue;
      taken.push(box);
      return { text, x: round(x), y: round(y), anchor };
    }
    return null;
  };

  // The launch name: upwind of the launch, out of the way of the flights.
  const launchName = truncate(takeoff.waypoint.name ?? "", labelMaxChars);
  const upwind: [number, number] =
    centreBearing == null
      ? [0, 1]
      : [-Math.sin((centreBearing * Math.PI) / 180), Math.cos((centreBearing * Math.PI) / 180)];
  const launchGap = Math.max(cylinder, dotRadius) + fontSize * 0.5;
  const launchLabel =
    fontSize > 0 && launchName
      ? (place(centre, launchName, launchGap, upwind, marks, 1) ?? place(centre, launchName, launchGap, upwind, [], 1))
      : null;

  // The furthest flight, named on the far side of its end point.
  let bestLabel: OpenDistanceLabel | null = null;
  if (fontSize > 0 && flights.length > 0) {
    const end = ends[0];
    const dx = end.x - centre.x;
    const dy = end.y - centre.y;
    const length = Math.hypot(dx, dy) || 1;
    const text = options.flightLabel(flights[0].flight);
    const gap = dotRadius + fontSize * 0.45;
    const outward: [number, number] = [dx / length, dy / length];
    // Clear of the other flights' end points if it can be. The furthest
    // flight is the one thing the drawing names, so with no such place it is
    // lettered over them (the halo keeps it readable) and not left out.
    bestLabel =
      place(end, text, gap, outward, ends.slice(1), 3) ?? place(end, text, gap, outward, [], 1);
  }

  // ---- rings ----------------------------------------------------------------
  const reachM =
    flightReach != null
      ? flightReach * ringUnitMetres
      : Math.max(0, ...must.map((p) => p.distance)) - radiusM;
  const rings: OpenDistanceRing[] = [];
  let reach = 0;
  if (reachM > 0 && fontSize > 0) {
    const unitsPerValue = ringUnitMetres * scale;
    const chosen = ringStep(scale, ringsTo(reachM));
    const count = Math.min(maxRings, ringsTo(reachM)(chosen.step));
    reach = count * chosen.step;
    const ringRadius = (value: number) => (radiusM + value * ringUnitMetres) * scale;
    const majors = Array.from({ length: count }, (_, i) => (i + 1) * chosen.step);

    // With flights, each figure sits beside the field, where its ring leaves
    // the flights, so a reader can follow the ring from a flight's end to it
    // (open-distance-ring-labels.ts).
    const besideField =
      flights.length > 0
        ? options.ringFiguresWithFlights === "caller"
          ? majors.map(() => null)
          : placeRingLabels(
              majors.map((value) => {
                const text = options.ringLabel(value);
                return { value, radius: ringRadius(value), text, width: text.length * GLYPH_ADVANCE * fontSize };
              }),
              {
                width,
                height,
                fontSize,
                centre,
                // The field as drawn: each tracklog, and the straight line of
                // a flight that has none.
                // Coarser than drawn: a figure only has to miss the tracks.
                field: [
                  ...tracks.map((t) => coarser(t.points, 1.5)),
                  ...flights.flatMap((f, i) => (traced.has(f.flight.id) ? [] : [[edgePoint(f), ends[i]]])),
                ],
                ends,
                marks: [...marks, centre],
                avoid: taken,
              }
            )
        : null;

    // Before there are flights, the labels ride one bearing, like the figures
    // on a ruler: the bearing that shows the most of them, level if it can be.
    const labelAt = (value: number, bearing: number) => {
      const rad = (bearing * Math.PI) / 180;
      const r = ringRadius(value);
      const text = options.ringLabel(value);
      const x = centre.x + Math.sin(rad) * r;
      const y = centre.y - Math.cos(rad) * r + fontSize * 0.34;
      return { text, x, y, box: labelBox(x, y, text, fontSize, "middle") };
    };
    const clear = (box: Box) =>
      box.x0 >= 3 &&
      box.x1 <= width - 3 &&
      box.y0 >= 3 &&
      box.y1 <= height - 3 &&
      !taken.some((other) => overlaps(box, other, 1.5)) &&
      ![...marks, ...ends].some((p) => covers(box, p, 2));
    let bestBearing = 90;
    let bestScore = -Infinity;
    for (let bearing = 0; besideField == null && bearing < 360; bearing += 5) {
      const shown = majors.filter((value) => clear(labelAt(value, bearing).box)).length;
      const offLevel = Math.min(bearingDifference(bearing, 90), bearingDifference(bearing, 270));
      const score = shown * 1000 - offLevel;
      if (score > bestScore) {
        bestScore = score;
        bestBearing = bearing;
      }
    }

    const minorOk = chosen.minor != null && chosen.minor * unitsPerValue >= fontSize * MINOR_SPACING_EM;
    for (const value of majors) {
      if (minorOk) {
        rings.push({ value: value - chosen.minor!, radius: round(ringRadius(value - chosen.minor!)), major: false, label: null });
      }
      let label: OpenDistanceLabel | null = null;
      if (besideField) {
        const placed = besideField[majors.indexOf(value)];
        if (placed) {
          taken.push(placed.box);
          label = { text: placed.text, x: round(placed.x), y: round(placed.y), anchor: "middle" };
        }
      } else {
        const at = labelAt(value, bestBearing);
        if (clear(at.box)) {
          taken.push(at.box);
          label = { text: at.text, x: round(at.x), y: round(at.y), anchor: "middle" };
        }
      }
      rings.push({ value, radius: round(ringRadius(value)), major: true, label });
    }
  }

  // ---- waypoints: a mark for each, a name where there is room ---------------
  // Named in an order that spreads the names over the view: each next one is
  // the waypoint furthest from every point already named (the launch first).
  const nearest = visible.map((w) => Math.hypot(w.point.x - centre.x, w.point.y - centre.y));
  const pending = visible.map((_, i) => i);
  const labels = new Map<number, OpenDistanceLabel | null>();
  while (pending.length > 0) {
    let pick = 0;
    for (let i = 1; i < pending.length; i++) {
      if (nearest[pending[i]] > nearest[pending[pick]]) pick = i;
    }
    const index = pending.splice(pick, 1)[0];
    const w = visible[index];
    labels.set(
      index,
      fontSize > 0
        ? place(
            w.point,
            truncate(w.name, labelMaxChars),
            3.2 + fontSize * 0.34,
            null,
            [...marks.filter((_, i) => i !== index), ...ends],
            3
          )
        : null
    );
    for (const other of pending) {
      const d = Math.hypot(visible[other].point.x - w.point.x, visible[other].point.y - w.point.y);
      if (d < nearest[other]) nearest[other] = d;
    }
  }

  return {
    width,
    height,
    view,
    launch: {
      name: takeoff.waypoint.name ?? "",
      center: centre,
      radius: round(cylinder),
      showCylinder: cylinder >= MIN_CYLINDER_UNITS,
      label: launchLabel,
    },
    rings,
    waypoints: visible.map((w, i) => ({ name: w.name, x: w.point.x, y: w.point.y, label: labels.get(i) ?? null })),
    flights: flights.map((f, i) => ({
      id: f.flight.id,
      name: f.flight.name,
      from: edgePoint(f),
      to: ends[i],
      best: i === 0,
    })),
    bestLabel,
    tracks,
    reach,
    metresPerUnit: 1 / scale,
  };
}
