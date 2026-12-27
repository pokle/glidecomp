/**
 * Where a competition's map picture sits on the earth, and how a place is
 * put on it (docs/comp-map.md).
 *
 * competition-api paints the picture for a frame; the pages draw routes,
 * tracks and pins over it. Both go through this one file, so a pin and the
 * hill under it cannot disagree. It is small and free of React and the DOM,
 * so the static pages can use it too.
 *
 * A frame is a local east/north plane: a column has one longitude and a row
 * one latitude, so projecting is one multiplication each way.
 */
import { metresPerDegree } from "@glidecomp/engine";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** The plane a map is drawn on. Its unit is one pixel of the large picture. */
export interface GroundFrame {
  /** The middle of the picture. */
  lat0: number;
  lon0: number;
  /** Metres of ground to one unit. */
  metresPerUnit: number;
  width: number;
  height: number;
}

/** A rectangle on a frame, y down. */
export interface View {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The shapes of box a picture must fill without running out of ground, width
 * over height: a tall column beside a list, and a wide card.
 */
const NARROWEST_BOX = 0.8;
const WIDEST_BOX = 2;
/** Ground round what is drawn, as a share of its size, on each side. */
const MARGIN = 0.12;
/** The least ground a map shows across, in metres: a picture of one paddock
 * is not a map of where a task is. */
const MIN_SPAN_M = 9000;
/** The large picture's longest side and its area, in pixels. */
const MAX_SIDE = 1600;
const MAX_AREA = 1_600_000;

/** The least box round these places, or null when there is none. */
export function boundsOf(places: Iterable<LatLon>): Bounds | null {
  let out: Bounds | null = null;
  for (const { lat, lon } of places) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!out) out = { south: lat, north: lat, west: lon, east: lon };
    else {
      if (lat < out.south) out.south = lat;
      if (lat > out.north) out.north = lat;
      if (lon < out.west) out.west = lon;
      if (lon > out.east) out.east = lon;
    }
  }
  return out;
}

export function unionBounds(...all: Array<Bounds | null | undefined>): Bounds | null {
  return boundsOf(
    all.flatMap((b) =>
      b
        ? [
            { lat: b.south, lon: b.west },
            { lat: b.north, lon: b.east },
          ]
        : []
    )
  );
}

/** The box round a cylinder. */
export function cylinderBounds(centre: LatLon, radiusMetres: number): Bounds {
  const { mPerDegLat, mPerDegLon } = metresPerDegree(centre.lat);
  const dLat = radiusMetres / mPerDegLat;
  const dLon = radiusMetres / mPerDegLon;
  return {
    south: centre.lat - dLat,
    north: centre.lat + dLat,
    west: centre.lon - dLon,
    east: centre.lon + dLon,
  };
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** The frame for a map of what lies in `bounds`: that, a margin, and enough
 * more ground to fill any box from NARROWEST_BOX to WIDEST_BOX. */
export function frameFor(bounds: Bounds): GroundFrame {
  const lat0 = round((bounds.south + bounds.north) / 2, 5);
  const lon0 = round((bounds.west + bounds.east) / 2, 5);
  const { mPerDegLat, mPerDegLon } = metresPerDegree(lat0);
  const grow = 1 + 2 * MARGIN;
  const w = Math.max(MIN_SPAN_M, (bounds.east - bounds.west) * mPerDegLon * grow);
  const h = Math.max(MIN_SPAN_M, (bounds.north - bounds.south) * mPerDegLat * grow);
  const width = Math.max(w, h * WIDEST_BOX);
  const height = Math.max(h, w / NARROWEST_BOX);
  const metresPerUnit = round(
    Math.max(width / MAX_SIDE, height / MAX_SIDE, Math.sqrt((width * height) / MAX_AREA)),
    3
  );
  // Even, so the small picture is exactly half of the large one.
  const even = (n: number) => 2 * Math.round(n / metresPerUnit / 2);
  return { lat0, lon0, metresPerUnit, width: even(width), height: even(height) };
}

/** A place's position on the frame, y down. */
export function project(frame: GroundFrame, lat: number, lon: number): { x: number; y: number } {
  const { mPerDegLat, mPerDegLon } = metresPerDegree(frame.lat0);
  return {
    x: frame.width / 2 + ((lon - frame.lon0) * mPerDegLon) / frame.metresPerUnit,
    y: frame.height / 2 - ((lat - frame.lat0) * mPerDegLat) / frame.metresPerUnit,
  };
}

/** `bounds` on the frame, never smaller than MIN_SPAN_M across. */
export function viewOf(frame: GroundFrame, bounds: Bounds): View {
  const a = project(frame, bounds.north, bounds.west);
  const b = project(frame, bounds.south, bounds.east);
  const least = MIN_SPAN_M / frame.metresPerUnit;
  const width = Math.max(b.x - a.x, least);
  const height = Math.max(b.y - a.y, least);
  return {
    x: (a.x + b.x) / 2 - width / 2,
    y: (a.y + b.y) / 2 - height / 2,
    width,
    height,
  };
}

/** Whether all of `view` is on the frame. */
export function frameHolds(frame: GroundFrame, view: View): boolean {
  return (
    view.x >= 0 && view.y >= 0 && view.x + view.width <= frame.width && view.y + view.height <= frame.height
  );
}

/**
 * Whether a picture already painted for `frame` still serves `bounds`: they
 * lie on it with some ground to spare, and it is not so much larger that a
 * new one would show the place in more detail. A turnpoint moved a little
 * then costs nothing.
 */
export function frameServes(frame: GroundFrame, bounds: Bounds): boolean {
  const want = frameFor(bounds);
  if (frame.metresPerUnit > want.metresPerUnit * 1.35) return false;
  const v = viewOf(frame, bounds);
  // Half the margin a new picture would have, all round.
  const spare = (MARGIN / 2) * Math.max(v.width, v.height);
  return frameHolds(frame, {
    x: v.x - spare,
    y: v.y - spare,
    width: v.width + 2 * spare,
    height: v.height + 2 * spare,
  });
}
