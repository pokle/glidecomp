/**
 * An open-distance task's map, drawn into the results record: every pilot's
 * tracklog, and every pilot named with how far they got.
 *
 * An open-distance task has one turnpoint, the take-off, so the route
 * diagram (task-diagram-pdf.ts) would draw a ring and a name, and the route's
 * QR would load one cylinder into a flight app. Neither says anything about
 * the task. The task page draws the country round the launch instead
 * (OpenDistanceDiagram.tsx, docs/open-distance-diagram.md), and the record
 * starts from the same drawing: the same layout (`buildOpenDistanceDiagram`)
 * gives the frame, the rings of equal score, the landmarks and the launch.
 *
 * Paper is the record of where each pilot went, so it carries more than the
 * page does:
 *
 * - **Each pilot's tracklog**, as the scorer read it (traces.ts), not the
 *   straight scored line the page draws. A pilot with no tracklog — a manual
 *   flight, scored from the landing point the pilot reported — keeps the
 *   straight line from the cylinder's edge, because that is all there is.
 * - **A name and a distance for every flight** ("Ada Farflight · 84.3 km"),
 *   beside its dot where there is room and otherwise in a column at the edge
 *   with a leader (flight-labels.ts). A landmark or ring name that would sit
 *   under one is left out: the pilots come first.
 * - **No wind.** The page draws the day's modelled wind, which can arrive
 *   late or not at all, and asking for it can start a fetch from an outside
 *   provider. The record prints no modelled weather anywhere.
 *
 * The map takes the page's full width; names print at a size close to the
 * record's tables. Distances are in kilometres, as everywhere else in the
 * record. Diagram units are points with y down; PDF space is y up, so every
 * point goes through `at()`.
 */
import {
  clip,
  endPath,
  LineCapStyle,
  lineTo,
  LineJoinStyle,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
  type Color,
  type PDFOperator,
} from "pdf-lib";
import { localEastNorth, type XCTask } from "@glidecomp/engine";
import {
  buildOpenDistanceDiagram,
  OPEN_DISTANCE_DIAGRAM,
  type OpenDistanceFlight,
  type OpenDistanceLabel,
  type OpenDistanceWaypoint,
} from "../react/comp/open-distance-diagram-layout";
import type { DiagramPoint } from "../react/comp/task-diagram-layout";
import { crosses, labelBox, overlaps, type Box } from "../react/comp/label-geometry";
import { placeRingLabels } from "../react/comp/open-distance-ring-labels";
import { placeFlightLabels, type PlacedFlightLabel } from "./flight-labels";
import type { PdfWriter } from "./pdf-writer";
import { ink, PAPER } from "./task-diagram-pdf";
import { simplifyLine, type PilotTrace } from "./traces";
import {
  drawAttribution,
  drawBaseMap,
  drawTowns,
  placeTownLabels,
  TOWN_PT,
  type BaseMap,
  type MapFrame,
} from "./base-map";

/** Points the landmarks, rings and launch are named at. */
const MAP_PT = 7.5;
/** Points the pilots are named at. */
const PILOT_PT = 7;
const PADDING = 18;
const DOT = 2.4;
/** A waypoint this close to a named town is taken to be that town. */
const SAME_PLACE_M = 1500;
/** A track is drawn to this many points of the true line, which no eye sees. */
const TRACE_TOLERANCE = 0.25;

export interface OpenDistanceDiagramPdfInput {
  task: XCTask;
  /** The comp's waypoint set. Empty when it has none. */
  waypoints: OpenDistanceWaypoint[];
  /** Every scored flight of the task, all classes together. */
  flights: OpenDistanceFlight[];
  /** Every pilot's tracklog. Absent or empty: each flight's scored line. */
  traces?: PilotTrace[];
}

/** What was drawn, for the tests. */
export interface OpenDistanceDrawing {
  /** Pilots drawn from their tracklog. */
  traced: string[];
  /** Pilots drawn as a straight scored line, having no tracklog. */
  straight: string[];
  /** Every flight's name and distance, where it went. */
  labels: PlacedFlightLabel[];
  /** The rings' distances that were lettered, nearest first. */
  rings: string[];
}

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
const ringText = (value: number) => `${value} km`;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Draw the map with its top-left corner at (left, top), `width` × `height`
 * points. Returns null (drawing nothing) when the task has no take-off to
 * draw round.
 */
export function drawOpenDistanceDiagram(
  w: PdfWriter,
  input: OpenDistanceDiagramPdfInput,
  left: number,
  top: number,
  width: number,
  height: number,
  baseMap: BaseMap | null = null
): OpenDistanceDrawing | null {
  const layout = layoutFor(input, width, height);
  if (!layout) return null;
  return drawLayout(w, input, layout, left, top, width, height, baseMap);
}

/**
 * Where the map will sit on the earth, before it is drawn: what a base map
 * is fetched for. The same layout `drawOpenDistanceDiagram` draws, so the
 * two cannot disagree. Null where it would draw nothing.
 */
export function openDistanceMapFrame(
  input: OpenDistanceDiagramPdfInput,
  width: number,
  height: number
): MapFrame | null {
  const layout = layoutFor(input, width, height);
  if (!layout) return null;
  const takeoff = input.task.turnpoints[0].waypoint;
  return {
    lat0: takeoff.lat,
    lon0: takeoff.lon,
    centre: layout.launch.center,
    metresPerUnit: layout.metresPerUnit,
    width,
    height,
  };
}

function layoutFor(input: OpenDistanceDiagramPdfInput, width: number, height: number) {
  return buildOpenDistanceDiagram(
    { task: input.task, waypoints: input.waypoints, windFromDeg: null, flights: input.flights },
    {
      width,
      height,
      padding: PADDING,
      labelFontSize: MAP_PT,
      dotRadius: DOT,
      ringUnitMetres: 1000,
      ringLabel: ringText,
      flightLabel: (flight) => `${flight.name} · ${km(flight.distanceM)}`,
      labelMaxChars: OPEN_DISTANCE_DIAGRAM.labelMaxChars,
      // A page-wide map has room for more rings than a screen, and each one
      // is a distance a reader can read a pilot's dot against.
      maxRings: 18,
      // Placed here, round the tracklogs and after the pilots' names.
      ringFiguresWithFlights: "caller",
      reserved: null,
    }
  );
}

function drawLayout(
  w: PdfWriter,
  input: OpenDistanceDiagramPdfInput,
  layout: NonNullable<ReturnType<typeof layoutFor>>,
  left: number,
  top: number,
  width: number,
  height: number,
  baseMap: BaseMap | null
): OpenDistanceDrawing {
  const page = w.page;
  const at = (p: DiagramPoint) => ({ x: left + p.x, y: top - p.y });
  const takeoff = input.task.turnpoints[0].waypoint;
  const centre = layout.launch.center;
  const project = (lat: number, lon: number): DiagramPoint => {
    const { east, north } = localEastNorth(takeoff.lat, takeoff.lon, lat, lon);
    return { x: centre.x + east / layout.metresPerUnit, y: centre.y - north / layout.metresPerUnit };
  };

  // ---- who is drawn how -----------------------------------------------------
  const flightsById = new Map(input.flights.map((f) => [f.id, f]));
  const best = layout.flights[0]?.id ?? null;
  const traces = input.traces ?? [];
  const traced = new Set(traces.map((t) => t.id));
  const straight = layout.flights.filter((f) => !traced.has(f.id));

  // ---- each flight's line, in diagram units ----------------------------------
  const traceLine = (trace: PilotTrace, tolerance: number): DiagramPoint[] => {
    const xy: number[] = [];
    for (let i = 0; i < trace.points.length; i += 2) {
      const p = project(trace.points[i], trace.points[i + 1]);
      xy.push(p.x, p.y);
    }
    const thin = simplifyLine(xy, tolerance);
    const out: DiagramPoint[] = [];
    for (let i = 0; i < thin.length; i += 2) out.push({ x: thin[i], y: thin[i + 1] });
    return out;
  };
  const lines = new Map(traces.map((t) => [t.id, traceLine(t, TRACE_TOLERANCE)] as const));

  // ---- every flight named ---------------------------------------------------
  const ends = layout.flights.map((f) => f.to);
  const launchBox = (label: OpenDistanceLabel) =>
    labelBox(label.x, label.y, w.width(w.clean(label.text), MAP_PT, true), MAP_PT, label.anchor);
  const launchBoxes = layout.launch.label ? [launchBox(layout.launch.label)] : [];
  const landmarks = layout.waypoints.map((p) => ({ x: p.x, y: p.y }));
  const pilotText = (id: string) => {
    const f = flightsById.get(id)!;
    return `${w.clean(f.name)} · ${km(f.distanceM)}`;
  };
  const labels = placeFlightLabels(
    layout.flights.map((f) => {
      const text = pilotText(f.id);
      return { id: f.id, text, width: w.width(text, PILOT_PT, f.id === best), point: f.to };
    }),
    {
      width,
      height,
      fontSize: PILOT_PT,
      origin: centre,
      avoid: launchBoxes,
      marks: [...ends, ...landmarks, centre],
      gap: DOT + 2,
    }
  );
  const pilotBoxes = labels.map((l) => l.box);
  const leaders = labels.flatMap((l) => (l.leader ? [l.leader] : []));

  // ---- each ring's distance, beside the field ----------------------------------
  // After the pilots, who come first: a figure moves round its ring, past
  // their names, to the nearest clear place.
  const majors = layout.rings.filter((r) => r.major);
  const besideField = placeRingLabels(
    majors.map((r) => ({ value: r.value, radius: r.radius, text: ringText(r.value), width: w.width(ringText(r.value), MAP_PT) })),
    {
      width,
      height,
      fontSize: MAP_PT,
      centre,
      // Coarser than drawn: a figure only has to miss the tracks.
      field: [...traces.map((t) => traceLine(t, 1)), ...straight.map((f) => [f.from, f.to])],
      lines: leaders.map((l) => [l.from, l.to]),
      ends,
      marks: [...landmarks, centre],
      avoid: [...launchBoxes, ...pilotBoxes],
    }
  );
  // With no flights there is no field to be beside, and the page's ruler stays.
  const ringLabels: OpenDistanceLabel[] =
    ends.length > 0
      ? besideField.flatMap((l) => (l ? [{ text: l.text, x: l.x, y: l.y, anchor: "middle" as const }] : []))
      : majors.flatMap((r) => (r.label ? [r.label] : []));
  const ringBoxes = ringLabels.map((l) => labelBox(l.x, l.y, w.width(l.text, MAP_PT), MAP_PT, l.anchor));

  // ---- the base map's towns, after the pilots and the rings ------------------
  // A town's name goes round what comes first and never hides a track; a
  // waypoint's name that would clash with it gives way (owner decision,
  // 2026-12-06: many waypoints ARE the towns, and the town's name is the one
  // a reader knows).
  const towns = baseMap
    ? placeTownLabels(baseMap.towns, {
        width,
        height,
        measure: (text) => w.width(w.clean(text), TOWN_PT),
        avoid: [...launchBoxes, ...pilotBoxes, ...ringBoxes],
        lines: [
          ...leaders.map((l) => [l.from, l.to] as [DiagramPoint, DiagramPoint]),
          ...[...traces.map((t) => traceLine(t, 1)), ...straight.map((f) => [f.from, f.to])].flatMap((pts) =>
            pts.slice(1).map((p, i) => [pts[i], p] as [DiagramPoint, DiagramPoint])
          ),
        ],
        marks: [...ends, ...landmarks, centre],
      })
    : [];
  const townBoxes = towns.map((t) => t.box);

  // A landmark's name under a pilot's, a ring's or a town's, or across a
  // leader, is left out: the map is the record of where the pilots went.
  const free = (label: OpenDistanceLabel, bold = false) => {
    const box: Box = labelBox(label.x, label.y, w.width(w.clean(label.text), MAP_PT, bold), MAP_PT, label.anchor);
    return (
      ![...pilotBoxes, ...ringBoxes, ...townBoxes].some((b) => overlaps(box, b, 0.5)) &&
      !leaders.some((l) => crosses(box, l.from, l.to))
    );
  };
  // A waypoint that IS a town (its cross within SAME_PLACE_M of a named
  // town) is the same clash in another form: the town's name stands for both.
  const sameAsTown = (p: DiagramPoint) =>
    towns.some((t) => Math.hypot(t.at.x - p.x, t.at.y - p.y) * layout.metresPerUnit <= SAME_PLACE_M);
  const waypointLabels = new Map(
    layout.waypoints.map((p, i) => [i, p.label && free(p.label) && !sameAsTown(p) ? p.label : null] as const)
  );

  // ---- the frame, clipped as the page's SVG viewport clips -----------------
  // White, not the page's tinted panel: it is printed, and a tint costs ink
  // and greys every track under it. A hairline outline (drawn last) marks
  // where the map stops.
  page.drawRectangle({ x: left, y: top - height, width, height, color: PAPER });
  page.pushOperators(pushGraphicsState(), rectangle(left, top - height, width, height), clip(), endPath());
  if (baseMap) drawBaseMap(w, baseMap, left, top, width, height);

  const line = (a: DiagramPoint, b: DiagramPoint, thickness: number, color: Color) =>
    page.drawLine({ start: at(a), end: at(b), thickness, color, lineCap: LineCapStyle.Round });

  const c = at(centre);
  for (const ring of layout.rings) {
    page.drawCircle({
      x: c.x,
      y: c.y,
      size: ring.radius,
      borderColor: ink(ring.major ? 0.4 : 0.2),
      borderWidth: 0.6,
      borderDashArray: ring.major ? [2, 3] : [1, 4],
    });
  }

  layout.waypoints.forEach((p, i) => {
    const color = ink(waypointLabels.get(i) ? 0.75 : 0.5);
    line({ x: p.x - 2.4, y: p.y }, { x: p.x + 2.4, y: p.y }, 0.8, color);
    line({ x: p.x, y: p.y - 2.4 }, { x: p.x, y: p.y + 2.4 }, 0.8, color);
  });

  // ---- the tracks: everyone's, then the furthest on top ----------------------
  const polyline = (points: DiagramPoint[], thickness: number, color: Color) => {
    if (points.length < 2) return;
    const ops: PDFOperator[] = [
      pushGraphicsState(),
      setStrokingColor(color),
      setLineWidth(thickness),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(LineCapStyle.Round),
    ];
    points.forEach((p, i) => {
      const q = at(p);
      ops.push(i === 0 ? moveTo(r2(q.x), r2(q.y)) : lineTo(r2(q.x), r2(q.y)));
    });
    ops.push(stroke(), popGraphicsState());
    page.pushOperators(...ops);
  };
  const OTHERS = { thickness: 0.4, color: ink(0.32) };
  const BEST = { thickness: 1.2, color: ink(0.92) };
  for (const trace of traces) if (trace.id !== best) polyline(lines.get(trace.id)!, OTHERS.thickness, OTHERS.color);
  for (const f of straight) if (f.id !== best) line(f.from, f.to, OTHERS.thickness, OTHERS.color);
  const bestTrace = traces.find((t) => t.id === best);
  if (bestTrace) polyline(lines.get(bestTrace.id)!, BEST.thickness, BEST.color);
  else {
    const f = straight.find((s) => s.id === best);
    if (f) line(f.from, f.to, BEST.thickness, BEST.color);
  }

  // The launch: its cylinder as a ring (the tracks start inside it, so it is
  // not filled as on the page), and the dot a turnpoint has.
  if (layout.launch.showCylinder) {
    page.drawCircle({ x: c.x, y: c.y, size: layout.launch.radius, borderColor: ink(0.6), borderWidth: 0.75 });
  }
  page.drawCircle({ x: c.x, y: c.y, size: DOT, color: ink(1), borderColor: PAPER, borderWidth: 0.6 });

  // ---- leaders, dots, then every name over the geometry ----------------------
  // Darker and finer than a track, so a leader can be told from one.
  for (const l of leaders) line(l.from, l.to, 0.3, ink(0.9));
  for (const f of [...layout.flights].reverse()) {
    const p = at(f.to);
    page.drawCircle({
      x: p.x,
      y: p.y,
      size: f.best ? DOT : 1.6,
      color: ink(1),
      borderColor: PAPER,
      borderWidth: 0.4,
    });
  }

  // The page paints a background-coloured halo under each name; here it is a
  // white box, because a halo faked by drawing the name several times would
  // put each name in the PDF's extracted text several times over.
  const letter = (text: string, x: number, y: number, anchor: OpenDistanceLabel["anchor"], size: number, opacity: number, bold: boolean) => {
    const clean = w.clean(text);
    const box = labelBox(x, y, w.width(clean, size, bold), size, anchor);
    page.drawRectangle({
      x: left + box.x0,
      y: top - box.y1,
      width: box.x1 - box.x0,
      height: box.y1 - box.y0,
      color: PAPER,
      opacity: 0.85,
    });
    const p = at({ x: box.x0 + size * 0.15, y });
    page.drawText(clean, { x: p.x, y: p.y, size, font: w.font(bold), color: ink(opacity) });
  };
  drawTowns(w, towns, left, top);
  for (const l of ringLabels) letter(l.text, l.x, l.y, l.anchor, MAP_PT, 0.8, false);
  for (const l of waypointLabels.values()) if (l) letter(l.text, l.x, l.y, l.anchor, MAP_PT, 0.85, false);
  if (layout.launch.label) {
    const l = layout.launch.label;
    letter(l.text, l.x, l.y, l.anchor, MAP_PT, 1, true);
  }
  for (const l of labels) letter(l.text, l.x, l.y, l.anchor, PILOT_PT, 1, l.id === best);

  page.pushOperators(popGraphicsState());
  page.drawRectangle({ x: left, y: top - height, width, height, borderColor: ink(0.3), borderWidth: 0.5 });
  if (baseMap) drawAttribution(w, left + width, top - height, width);
  return {
    traced: traces.map((t) => t.id),
    straight: straight.map((f) => f.id),
    labels,
    rings: ringLabels.map((l) => l.text),
  };
}
