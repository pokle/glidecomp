/**
 * The task page's open-distance diagram, drawn into the results record.
 *
 * An open-distance task has one turnpoint, the take-off, so the route
 * diagram (task-diagram-pdf.ts) draws a ring and a name, and the route's QR
 * loads one cylinder into a flight app. Neither says anything about the
 * task. The task page draws the country round the launch instead
 * (OpenDistanceDiagram.tsx, docs/open-distance-diagram.md), and so does the
 * record: the same layout (`buildOpenDistanceDiagram`), at the same size and
 * proportions (OPEN_DISTANCE_DIAGRAM), from the same inputs. This file only
 * translates the page's marks into pdf-lib calls:
 *
 *   rings      dashed circles at round distances from the cylinder's edge
 *   waypoints  a cross each, fainter where its name had no room
 *   flights    a hairline from the cylinder's edge to each pilot's furthest
 *              point, the furthest flight heavier and named
 *   launch     the cylinder where it is big enough to see, and a dot
 *   labels     names on a frame-coloured box, so one crossing a ring or a
 *              flight stays legible
 *
 * Two things differ from the page, both on purpose:
 *
 * - **No wind.** The page draws the day's modelled wind, which can arrive
 *   late or not at all, and asking for it can start a fetch from an outside
 *   provider. The record prints no modelled weather anywhere, so it draws
 *   none here. With flights, the view is fitted to the flights either way.
 * - **Print-sized lettering.** The page paints names at 13 px on screen. On
 *   paper they print at the size of the record's tables, so more of the
 *   landmarks get their names.
 *
 * Distances are in kilometres, as everywhere else in the record. Diagram
 * units are y-down; PDF space is y-up, so every point goes through `at()`.
 */
import {
  clip,
  endPath,
  LineCapStyle,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  type Color,
} from "pdf-lib";
import type { XCTask } from "@glidecomp/engine";
import {
  buildOpenDistanceDiagram,
  OPEN_DISTANCE_DIAGRAM,
  type OpenDistanceFlight,
  type OpenDistanceLabel,
  type OpenDistanceWaypoint,
} from "../react/comp/open-distance-diagram-layout";
import type { PdfWriter } from "./pdf-writer";
import { FRAME, ink, PAPER } from "./task-diagram-pdf";

const D = OPEN_DISTANCE_DIAGRAM;
/** Points the names print at: the size of the record's table text. */
const LABEL_PT = 8.5;

export interface OpenDistanceDiagramPdfInput {
  task: XCTask;
  /** The comp's waypoint set. Empty when it has none. */
  waypoints: OpenDistanceWaypoint[];
  /** Every scored flight of the task, all classes together. */
  flights: OpenDistanceFlight[];
}

/** The diagram's size in points at `scale`. */
export function openDistanceDiagramSize(scale: number): { width: number; height: number } {
  return { width: D.width * scale, height: D.height * scale };
}

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;

/**
 * Draw the diagram with its top-left corner at (left, top), `scale` points
 * per diagram unit. Returns false (drawing nothing) when the task has no
 * take-off to draw round.
 */
export function drawOpenDistanceDiagram(
  w: PdfWriter,
  input: OpenDistanceDiagramPdfInput,
  left: number,
  top: number,
  scale: number
): boolean {
  const layout = buildOpenDistanceDiagram(
    { task: input.task, waypoints: input.waypoints, windFromDeg: null, flights: input.flights },
    {
      width: D.width,
      height: D.height,
      padding: D.padding,
      labelFontSize: LABEL_PT / scale,
      dotRadius: D.dotRadius,
      ringUnitMetres: 1000,
      ringLabel: (value) => `${value} km`,
      flightLabel: (flight) => `${flight.name} · ${km(flight.distanceM)}`,
      labelMaxChars: D.labelMaxChars,
      reserved: null,
    }
  );
  if (!layout) return false;

  const page = w.page;
  const s = scale;
  const at = (p: { x: number; y: number }) => ({ x: left + p.x * s, y: top - p.y * s });
  const width = layout.width * s;
  const height = layout.height * s;

  // The frame, then clip to it: rings run past the frame, as they do on the
  // page, where the SVG viewport clips them.
  page.drawRectangle({ x: left, y: top - height, width, height, color: FRAME });
  page.pushOperators(pushGraphicsState(), rectangle(left, top - height, width, height), clip(), endPath());

  const line = (a: { x: number; y: number }, b: { x: number; y: number }, thickness: number, color: Color) =>
    page.drawLine({ start: at(a), end: at(b), thickness: thickness * s, color, lineCap: LineCapStyle.Round });

  const centre = at(layout.launch.center);
  for (const ring of layout.rings) {
    page.drawCircle({
      x: centre.x,
      y: centre.y,
      size: ring.radius * s,
      borderColor: ink(ring.major ? 0.4 : 0.2),
      borderWidth: 0.75 * s,
      borderDashArray: (ring.major ? [2, 3] : [1, 4]).map((d) => d * s),
    });
  }

  for (const wp of layout.waypoints) {
    const color = ink(wp.label ? 0.8 : 0.55);
    line({ x: wp.x - 2.6, y: wp.y }, { x: wp.x + 2.6, y: wp.y }, 1, color);
    line({ x: wp.x, y: wp.y - 2.6 }, { x: wp.x, y: wp.y + 2.6 }, 1, color);
  }

  // Furthest last, so it lies on top.
  for (const f of [...layout.flights].reverse()) {
    line(f.from, f.to, f.best ? D.lineWidth : 0.75, ink(f.best ? 0.9 : 0.45));
    const end = at(f.to);
    page.drawCircle({ x: end.x, y: end.y, size: (f.best ? D.dotRadius : 1.5) * s, color: ink(f.best ? 1 : 0.6) });
  }

  if (layout.launch.showCylinder) {
    page.drawCircle({
      x: centre.x,
      y: centre.y,
      size: layout.launch.radius * s,
      color: PAPER,
      borderColor: ink(0.55),
      borderWidth: 0.75 * s,
    });
  }
  page.drawCircle({ x: centre.x, y: centre.y, size: D.dotRadius * s, color: ink(1) });

  // Names last, over the geometry, in the page's order: the ring distances,
  // the landmarks, then the launch and the furthest flight. The page paints
  // a background-coloured halo under each; here it is a small frame-coloured
  // box, because a halo faked by drawing the name several times would put
  // each name in the PDF's extracted text several times over.
  const letter = (label: OpenDistanceLabel, opacity: number, bold: boolean) => {
    const text = w.clean(label.text);
    const textWidth = w.width(text, LABEL_PT, bold);
    const p = at(label);
    const x = label.anchor === "middle" ? p.x - textWidth / 2 : label.anchor === "end" ? p.x - textWidth : p.x;
    const pad = LABEL_PT * 0.15;
    page.drawRectangle({
      x: x - pad,
      y: p.y - LABEL_PT * 0.25,
      width: textWidth + 2 * pad,
      height: LABEL_PT * 1.1,
      color: FRAME,
      opacity: 0.85,
    });
    page.drawText(text, { x, y: p.y, size: LABEL_PT, font: w.font(bold), color: ink(opacity) });
  };
  for (const ring of layout.rings) if (ring.label) letter(ring.label, 0.7, false);
  for (const wp of layout.waypoints) if (wp.label) letter(wp.label, 0.85, false);
  if (layout.launch.label) letter(layout.launch.label, 1, true);
  if (layout.bestLabel) letter(layout.bestLabel, 1, true);

  page.pushOperators(popGraphicsState());
  return true;
}
