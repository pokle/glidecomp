/**
 * A competition's hazards and areas of interest on the printed waypoints map
 * (waypoints-map.ts, docs/area-features.md): where each one falls on the
 * page, and the drawing of it.
 *
 * Every vertex goes through the projection the waypoints and the base map
 * use (`localEastNorth` into the page's `MapFrame`), so a powerline sits on
 * the hill it crosses.
 *
 * These are the one thing on the page drawn in COLOUR. Everything else is a
 * flat grey so the page survives a greyscale printer, and it still does: an
 * area is an outline with a light wash, a line is a line on a white casing,
 * a point is a ringed dot, and each is named. But the colour is the
 * organiser's own — red for what to stay away from, on the map they drew —
 * and on a screen or a colour printer it says so at a glance.
 */
import { rgb, type Color, type PDFPage } from "pdf-lib";
import {
  areaFeatureAnchor,
  areaFeatureShape,
  localEastNorth,
  type AreaFeature,
  type AreaFeatureCollection,
  type LonLat,
} from "@glidecomp/engine";
import type { DiagramPoint } from "../react/comp/task-diagram-layout";
import type { MapFrame } from "./base-map";

/** The colour of a feature whose author gave it none (the map's amber). */
export const AREA_FEATURE_DEFAULT_COLOUR = "#b45309";

/** A dot's radius, in points. */
export const AREA_DOT = 2.4;

export interface PlacedAreaFeature {
  feature: AreaFeature;
  shape: "point" | "line" | "area";
  /**
   * Its outline on the page, y down from the top: one path for a point (a
   * single place) or a line; the outer ring then any holes for an area.
   */
  paths: DiagramPoint[][];
  /** Where its name goes from. */
  anchor: DiagramPoint;
  colour: Color;
}

/** `#rrggbb` as a PDF colour; anything else is the default. */
export function areaFeatureColour(colour: string | undefined): Color {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour ?? "")?.[1] ?? AREA_FEATURE_DEFAULT_COLOUR.slice(1);
  const n = parseInt(hex, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Each feature's place on the page. One that falls wholly off the page is
 * left out: the map is fitted to the waypoints, and a council boundary 80 km
 * away has no part of it to be drawn on.
 */
export function placeAreaFeatures(
  collection: AreaFeatureCollection,
  frame: MapFrame
): PlacedAreaFeature[] {
  const project = ([lon, lat]: LonLat): DiagramPoint => {
    const p = localEastNorth(frame.lat0, frame.lon0, lat, lon);
    return {
      x: frame.centre.x + p.east / frame.metresPerUnit,
      y: frame.centre.y - p.north / frame.metresPerUnit,
    };
  };
  const placed: PlacedAreaFeature[] = [];
  for (const feature of collection.features) {
    const g = feature.geometry;
    const rings: LonLat[][] =
      g.type === "Point" ? [[g.coordinates]] : g.type === "LineString" ? [g.coordinates] : g.coordinates;
    const paths = rings.map((ring) => ring.map(project));
    const all = paths.flat();
    if (all.length === 0) continue;
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const off =
      Math.max(...xs) < 0 ||
      Math.min(...xs) > frame.width ||
      Math.max(...ys) < 0 ||
      Math.min(...ys) > frame.height;
    if (off) continue;
    placed.push({
      feature,
      shape: areaFeatureShape(g),
      paths,
      anchor: nameAnchor(project(areaFeatureAnchor(g)), paths, frame),
      colour: areaFeatureColour(feature.properties.colour),
    });
  }
  return placed;
}

/**
 * Where a feature's name goes from: its own anchor when that is on the page,
 * or else the vertex of it nearest the page's middle, so a long line that
 * leaves the page is still named where a reader can see it.
 */
function nameAnchor(anchor: DiagramPoint, paths: DiagramPoint[][], frame: MapFrame): DiagramPoint {
  const on = (p: DiagramPoint) => p.x >= 0 && p.x <= frame.width && p.y >= 0 && p.y <= frame.height;
  if (on(anchor)) return anchor;
  const mid = { x: frame.width / 2, y: frame.height / 2 };
  let best = anchor;
  let bestD = Infinity;
  for (const p of paths.flat()) {
    if (!on(p)) continue;
    const d = Math.hypot(p.x - mid.x, p.y - mid.y);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** An SVG path of one outline, in page points with y down. */
function svgPath(path: DiagramPoint[], close: boolean): string {
  return path.map((p, i) => `${i === 0 ? "M" : "L"}${r2(p.x)} ${r2(p.y)}`).join(" ") + (close ? " Z" : "");
}

/**
 * Draw them: areas first, then lines over them, then points over both, so a
 * pub inside a no-landing paddock is not hidden by it. `height` is the
 * page's, since the layout counts y down from its top.
 */
export function drawAreaFeatures(page: PDFPage, placed: PlacedAreaFeature[], height: number): void {
  const paper = rgb(1, 1, 1);
  // SVG space on the page: the origin at the top left, y down.
  const origin = { x: 0, y: height };
  for (const f of placed.filter((p) => p.shape === "area")) {
    // The wash is the outer ring's. A hole is outlined, not cut out: what
    // matters on paper is where the edge is.
    if (f.paths[0].length >= 3) {
      page.drawSvgPath(svgPath(f.paths[0], true), { ...origin, color: f.colour, opacity: 0.16, borderWidth: 0 });
    }
    for (const ring of f.paths) {
      if (ring.length < 2) continue;
      page.drawSvgPath(svgPath(ring, true), { ...origin, borderColor: f.colour, borderWidth: 1 });
    }
  }
  for (const f of placed.filter((p) => p.shape === "line")) {
    if (f.paths[0].length < 2) continue;
    const d = svgPath(f.paths[0], false);
    page.drawSvgPath(d, { ...origin, borderColor: paper, borderWidth: 2.8 });
    page.drawSvgPath(d, { ...origin, borderColor: f.colour, borderWidth: 1.4 });
  }
  for (const f of placed.filter((p) => p.shape === "point")) {
    const p = f.paths[0][0];
    page.drawCircle({
      x: p.x,
      y: height - p.y,
      size: AREA_DOT,
      color: f.colour,
      borderColor: paper,
      borderWidth: 0.8,
    });
  }
}
