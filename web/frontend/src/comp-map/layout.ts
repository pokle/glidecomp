/**
 * Putting things on the pre-rendered map (docs/comp-map.md).
 *
 * Plain functions with no React and no DOM: the React component
 * (react/components/TerrainMap.tsx) renders what they return, and a static
 * Astro page can too. Deterministic, so the server and the browser draw the
 * same thing: nothing here is measured, and letters are placed for a phone,
 * where they have the least room.
 */
import {
  frameFor,
  frameHolds,
  project,
  viewOf,
  type Bounds,
  type GroundFrame,
  type LatLon,
  type View,
} from "@glidecomp/base-map/frame";
import { labelBox, overlaps, type Box } from "../react/comp/label-geometry";

/** `map` in GET /api/comp/:id: the picture, and where it is on the earth. */
export interface MapPictureInfo {
  picture: string;
  frame: GroundFrame;
  /** Biggest first, in frame units. */
  towns: Array<{ name: string; x: number; y: number }>;
}

/** A map ready to draw on. */
export interface MapFit {
  frame: GroundFrame;
  /** What the box shows, in frame units. */
  view: View;
  /** Null: no picture yet, or none that reaches this far. Plain ground. */
  picture: MapPictureInfo | null;
}

/** The map showing `bounds`, on the competition's picture where it reaches. */
export function fitMap(map: MapPictureInfo | null | undefined, bounds: Bounds): MapFit {
  if (map) {
    const view = viewOf(map.frame, bounds);
    if (frameHolds(map.frame, view)) return { frame: map.frame, view, picture: map };
  }
  const frame = frameFor(bounds);
  return { frame, view: viewOf(frame, bounds), picture: null };
}

/** The numbers comp-map.css places the ground by. */
export function mapStyle({ frame, view }: MapFit, pad: number): Record<string, string> {
  const n = (v: number) => String(Math.round(v * 10) / 10);
  return {
    "--m-x": n(view.x),
    "--m-y": n(view.y),
    "--m-w": n(view.width),
    "--m-h": n(view.height),
    "--m-fw": n(frame.width),
    "--m-fh": n(frame.height),
    "--m-pad": `${pad}px`,
  };
}

/** Both sizes of the picture, for `<picture>`. `compUrlId` carries a hidden
 * competition's share key, as in every other URL (compUrlId in slug.ts). */
export function pictureUrls(compUrlId: string, picture: string): { small: string; large: string } {
  const base = `/api/comp/${encodeURIComponent(compUrlId)}/map/${encodeURIComponent(picture)}`;
  return { small: `${base}-small.webp`, large: `${base}-large.webp` };
}

/** Closer than this (a share of the frame's width) the small picture is
 * stretched too far to be looked at, on a phone as well. */
export const CLOSE_VIEW = 0.4;
export const isCloseView = ({ frame, view }: MapFit) => view.width < frame.width * CLOSE_VIEW && view.height < frame.height * CLOSE_VIEW;

/** An SVG path through these places, in frame units. */
export function linePath(frame: GroundFrame, places: Iterable<readonly [lat: number, lon: number]>): string {
  let d = "";
  let last = "";
  for (const [lat, lon] of places) {
    const p = project(frame, lat, lon);
    const at = `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`;
    if (at === last) continue;
    d += d === "" ? `M${at}` : `L${at}`;
    last = at;
  }
  // One point is no line, but a round cap makes a dot of it.
  return d !== "" && !d.includes("L") ? `${d}h0` : d;
}

/** `left` and `top` of a place, as a share of the ground. */
export function placeStyle(frame: GroundFrame, at: { x: number; y: number }): { left: string; top: string } {
  const pc = (v: number, of: number) => `${Math.round((v / of) * 100000) / 1000}%`;
  return { left: pc(at.x, frame.width), top: pc(at.y, frame.height) };
}

// ── Names ───────────────────────────────────────────────────────────────────

/** The box names are placed for: a phone's. A larger one only spreads them. */
const PHONE = { width: 300, height: 240 };
const FONT_PX = 12;
/** Letter widths, in font sizes. A little wide, so a guess errs apart: the
 * capitals are for a waypoint's code in bold. */
const CAPITAL = 0.74;
const LETTER = 0.56;
const widthOf = (text: string) =>
  [...text].reduce((w, c) => w + (c === c.toUpperCase() && c !== " " ? CAPITAL : LETTER), 0) * FONT_PX;
/** From the place to the nearest edge of its name, in pixels. */
const GAP = 8;

export interface MapName {
  text: string;
  /** Frame units. */
  x: number;
  y: number;
  /** How the name is drawn from its place, as a CSS transform. */
  transform: string;
}

const SIDES = {
  right: { transform: `translate(${GAP}px, -50%)`, x: GAP, y: FONT_PX * 0.35, anchor: "start" },
  left: { transform: `translate(calc(-100% - ${GAP}px), -50%)`, x: -GAP, y: FONT_PX * 0.35, anchor: "end" },
  above: { transform: `translate(-50%, calc(-100% - ${GAP - 3}px))`, x: 0, y: -GAP, anchor: "middle" },
  below: { transform: `translate(-50%, ${GAP - 3}px)`, x: 0, y: GAP + FONT_PX * 0.8, anchor: "middle" },
} as const;

/**
 * Names for the places given, in their order: each at the first side with
 * room, and left out when there is none. Never made smaller (interaction
 * guide 3.13). `avoid` holds places no name may cover, `clear` pixels round
 * each (`clearX` to its sides); `taken` the boxes of names already placed, which this adds to.
 */
export function placeNames(
  { view }: MapFit,
  places: ReadonlyArray<{ name: string; x: number; y: number }>,
  {
    avoid = [],
    taken = [],
    max = Infinity,
  }: { avoid?: ReadonlyArray<{ x: number; y: number; clear?: number; clearX?: number }>; taken?: Box[]; max?: number } = {}
): MapName[] {
  const scale = Math.min(PHONE.width / view.width, PHONE.height / view.height);
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  const px = (p: { x: number; y: number }) => ({
    x: PHONE.width / 2 + (p.x - cx) * scale,
    y: PHONE.height / 2 + (p.y - cy) * scale,
  });
  const spots = avoid.map((p) => {
    const at = px(p);
    const clear = p.clear ?? 4;
    const clearX = p.clearX ?? clear;
    return { x0: at.x - clearX, x1: at.x + clearX, y0: at.y - clear, y1: at.y + clear };
  });
  const out: MapName[] = [];
  for (const place of places) {
    if (out.length >= max) break;
    const at = px(place);
    if (at.x < 0 || at.y < 0 || at.x > PHONE.width || at.y > PHONE.height) continue;
    for (const side of Object.values(SIDES)) {
      const box = labelBox(at.x + side.x, at.y + side.y, widthOf(place.name), FONT_PX, side.anchor);
      if (box.x0 < 2 || box.y0 < 2 || box.x1 > PHONE.width - 2 || box.y1 > PHONE.height - 2) continue;
      if (taken.some((t) => overlaps(box, t, 3)) || spots.some((s) => overlaps(box, s))) continue;
      taken.push(box);
      out.push({ text: place.name, x: place.x, y: place.y, transform: side.transform });
      break;
    }
  }
  return out;
}

export { frameFor, project, type Bounds, type GroundFrame, type LatLon, type View };
