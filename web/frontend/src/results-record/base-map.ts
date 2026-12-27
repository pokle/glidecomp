/**
 * The base map in the results record: drawing on paper the ground that
 * `@glidecomp/base-map/tiles` reads (relief, water, roads, towns), so a
 * reader of the printed record can find their way round it. What it is made
 * of, and why it is open data and never Mapbox, is in that file.
 */
import {
  closePath,
  concatTransformationMatrix,
  drawObject,
  fill,
  lineTo,
  LineCapStyle,
  LineJoinStyle,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
  type PDFOperator,
} from "pdf-lib";
import { BASE_MAP_ATTRIBUTION, type BaseMap, type Town } from "@glidecomp/base-map/tiles";
import type { DiagramPoint } from "../react/comp/task-diagram-layout";
import { covers, crosses, labelBox, overlaps, type Box, type LabelAnchor } from "../react/comp/label-geometry";
import type { PdfWriter } from "./pdf-writer";

export * from "@glidecomp/base-map/tiles";

// ── Drawing ──────────────────────────────────────────────────────────────────

/** Water's colour: a pale blue that prints as a light, flat grey on a
 * greyscale printer (luminance ≈ 0.88), lighter than any track. */
export const WATER = rgb(0.8, 0.88, 0.95);
const RIVER = rgb(0.62, 0.76, 0.88);

/** Draw the base map into the frame whose top-left is (left, top). The
 * caller has already clipped to the frame. */
export function drawBaseMap(w: PdfWriter, map: BaseMap, left: number, top: number, width: number, height: number): void {
  const page = w.page;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (map.shade) {
    const { width: iw, height: ih, pixels } = map.shade;
    const ctx = w.doc.context;
    const image = ctx.flateStream(pixels, {
      Type: "XObject",
      Subtype: "Image",
      Width: iw,
      Height: ih,
      BitsPerComponent: 8,
      ColorSpace: "DeviceGray",
      Interpolate: true,
    });
    const name = page.node.newXObject("BaseMap", ctx.register(image));
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(width, 0, 0, height, left, top - height),
      drawObject(name),
      popGraphicsState()
    );
  }
  if (map.water.length > 0) {
    const ops: PDFOperator[] = [pushGraphicsState(), setFillingColor(WATER)];
    for (const rings of map.water) {
      for (const ring of rings) {
        if (ring.length < 3) continue;
        ring.forEach((p, i) => {
          const x = r2(left + p.x);
          const y = r2(top - p.y);
          ops.push(i === 0 ? moveTo(x, y) : lineTo(x, y));
        });
        ops.push(closePath());
      }
      // One fill per feature, so its holes stay holes (MVT winding, nonzero).
      ops.push(fill());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
  if (map.rivers.length > 0) {
    const ops: PDFOperator[] = [
      pushGraphicsState(),
      setStrokingColor(RIVER),
      setLineWidth(0.5),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(LineCapStyle.Round),
    ];
    for (const line of map.rivers) {
      line.forEach((p, i) => ops.push(i === 0 ? moveTo(r2(left + p.x), r2(top - p.y)) : lineTo(r2(left + p.x), r2(top - p.y))));
      ops.push(stroke());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
  // Roads over the water (bridges), secondary first so a highway is on top.
  for (const rank of [1, 0] as const) {
    const style = ROAD_STYLE[rank];
    const lines = map.roads.filter((r) => r.rank === rank);
    if (lines.length === 0) continue;
    const ops: PDFOperator[] = [
      pushGraphicsState(),
      setStrokingColor(style.color),
      setLineWidth(style.width),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(LineCapStyle.Round),
    ];
    for (const { line } of lines) {
      line.forEach((p, i) => ops.push(i === 0 ? moveTo(r2(left + p.x), r2(top - p.y)) : lineTo(r2(left + p.x), r2(top - p.y))));
      ops.push(stroke());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
}

/** Roads are wider and paler than any track, and warm, so neither colour nor
 * a greyscale printer confuses the two: a track is 0.4 pt at grey 0.71. */
const ROAD_STYLE = {
  0: { color: rgb(0.96, 0.78, 0.56), width: 1.1 },
  1: { color: rgb(0.97, 0.86, 0.72), width: 0.7 },
} as const;

// ── Towns ────────────────────────────────────────────────────────────────────

/** Points a town is named at, and its dot's radius. */
export const TOWN_PT = 6.5;
const TOWN_DOT = 1.3;

export interface PlacedTown extends Town {
  label: { text: string; x: number; y: number; anchor: LabelAnchor };
  box: Box;
}

/**
 * Name the towns that fit, biggest first: beside the dot, else left of it,
 * above or below. A name never sits on what comes before it (`avoid`), across
 * a line that must stay visible (`lines`), on a mark, or on another town. A
 * town with no room is left out, dot and all: an unnamed dot tells a reader
 * nothing. What comes AFTER the towns (a waypoint's name) gives way to them.
 */
export function placeTownLabels(
  towns: Town[],
  opts: {
    width: number;
    height: number;
    measure: (text: string) => number;
    avoid: Box[];
    lines: Array<[DiagramPoint, DiagramPoint]>;
    marks: DiagramPoint[];
  }
): PlacedTown[] {
  const placed: PlacedTown[] = [];
  const fs = TOWN_PT;
  const gap = TOWN_DOT + 1.5;
  for (const town of towns) {
    const { x, y } = town.at;
    const width = opts.measure(town.name);
    const candidates: Array<PlacedTown["label"]> = [
      { text: town.name, x: x + gap, y: y + fs * 0.3, anchor: "start" },
      { text: town.name, x: x - gap, y: y + fs * 0.3, anchor: "end" },
      { text: town.name, x, y: y - gap - fs * 0.3, anchor: "middle" },
      { text: town.name, x, y: y + gap + fs * 0.8, anchor: "middle" },
    ];
    const dotBox: Box = { x0: x - TOWN_DOT, y0: y - TOWN_DOT, x1: x + TOWN_DOT, y1: y + TOWN_DOT };
    for (const label of candidates) {
      const box = labelBox(label.x, label.y, width, fs, label.anchor);
      const fits =
        box.x0 >= 1 &&
        box.y0 >= 1 &&
        box.x1 <= opts.width - 1 &&
        box.y1 <= opts.height - 1 &&
        ![...opts.avoid, ...placed.flatMap((p) => [p.box, dotOf(p)])].some((b) => overlaps(box, b, 1) || overlaps(dotBox, b, 0.5)) &&
        !opts.lines.some(([a, b]) => crosses(box, a, b)) &&
        !opts.marks.some((m) => covers(box, m, 1.5));
      if (fits) {
        placed.push({ ...town, label, box });
        break;
      }
    }
  }
  return placed;
}

const dotOf = (t: Town): Box => ({ x0: t.at.x - TOWN_DOT, y0: t.at.y - TOWN_DOT, x1: t.at.x + TOWN_DOT, y1: t.at.y + TOWN_DOT });

/** A town is a small open ring, so it is never taken for a pilot's dot or a
 * waypoint's cross; its name is lighter and smaller than a waypoint's. */
export function drawTowns(w: PdfWriter, towns: PlacedTown[], left: number, top: number): void {
  const page = w.page;
  for (const t of towns) {
    page.drawCircle({ x: left + t.at.x, y: top - t.at.y, size: TOWN_DOT, color: rgb(1, 1, 1), borderColor: TOWN_INK, borderWidth: 0.6 });
    const { box, label } = t;
    page.drawRectangle({ x: left + box.x0, y: top - box.y1, width: box.x1 - box.x0, height: box.y1 - box.y0, color: rgb(1, 1, 1), opacity: 0.85 });
    page.drawText(w.clean(label.text), { x: left + box.x0 + TOWN_PT * 0.15, y: top - label.y, size: TOWN_PT, font: w.font(false), color: TOWN_INK });
  }
}
const TOWN_INK = rgb(0.38, 0.36, 0.34);

// ── Attribution ──────────────────────────────────────────────────────────────

export const ATTRIBUTION_PT = 5.5;
const ATTRIBUTION_LEADING = ATTRIBUTION_PT + 1.5;

/** The credit's lines at `width`: one under a page-wide map, two under a
 * route diagram. */
export function attributionLines(w: PdfWriter, width: number): string[] {
  return w.wrap(w.clean(BASE_MAP_ATTRIBUTION), ATTRIBUTION_PT, width);
}

/** Points a credit `width` wide takes under its map. */
export function attributionHeight(w: PdfWriter, width: number): number {
  return attributionLines(w, width).length * ATTRIBUTION_LEADING + 2.5;
}

/** The credit, right-aligned under the map whose bottom-right is (right, bottom). */
export function drawAttribution(w: PdfWriter, right: number, bottom: number, width: number): void {
  attributionLines(w, width).forEach((line, i) => {
    const lineWidth = w.width(line, ATTRIBUTION_PT);
    w.page.drawText(line, {
      x: right - lineWidth,
      y: bottom - 1.5 - ATTRIBUTION_PT - i * ATTRIBUTION_LEADING,
      size: ATTRIBUTION_PT,
      font: w.font(false),
      color: TOWN_INK,
    });
  });
}
