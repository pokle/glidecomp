/**
 * Which ground a competition's map shows. competition-api asks it to decide
 * what to paint, and the pages ask it to decide what to show, so a map opens
 * on the ground its picture was painted for.
 */
import { boundsOf, cylinderBounds, unionBounds, type Bounds, type LatLon } from "./frame";

/** A place further than this from the middle of the others is a slip of the
 * keyboard, not part of the competition, in degrees. */
const FAR_DEGREES = 6;
/** Past this a cylinder says nothing of where the task is (an exit start can
 * be drawn as a circle round a country), in metres. */
const WIDEST_CYLINDER_M = 60_000;

/** How far a task's flights went: [south, west, north, east] in degrees. */
export type Reach = readonly [south: number, west: number, north: number, east: number];

export interface TaskGround {
  turnpoints: Iterable<{ radius?: number; waypoint?: { lat?: number; lon?: number } }>;
  /** Null until its tracks have been read. */
  reach: Reach | null;
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/**
 * The routes, and wherever the flights went. `waypoints` join in only while
 * nothing better says where the tasks are, or when `withWaypoints` asks: a
 * set often covers a whole region, and a task a corner of it.
 */
export function groundOf(
  tasks: Iterable<TaskGround>,
  waypoints: readonly LatLon[] = [],
  withWaypoints = false
): Bounds | null {
  const boxes: Bounds[] = [];
  for (const { turnpoints, reach } of tasks) {
    for (const { waypoint, radius } of turnpoints) {
      if (typeof waypoint?.lat !== "number" || typeof waypoint.lon !== "number") continue;
      const metres = radius && radius > 0 && radius <= WIDEST_CYLINDER_M ? radius : 0;
      boxes.push(cylinderBounds({ lat: waypoint.lat, lon: waypoint.lon }, metres));
    }
    if (reach) boxes.push({ south: reach[0], west: reach[1], north: reach[2], east: reach[3] });
  }
  if (boxes.length === 0 || withWaypoints) {
    for (const p of waypoints) {
      const box = boundsOf([p]);
      if (box) boxes.push(box);
    }
  }
  if (boxes.length === 0) return null;
  const midLat = (b: Bounds) => (b.south + b.north) / 2;
  const midLon = (b: Bounds) => (b.west + b.east) / 2;
  const lat = middle(boxes.map(midLat));
  const lon = middle(boxes.map(midLon));
  return unionBounds(
    ...boxes.filter((b) => Math.abs(midLat(b) - lat) <= FAR_DEGREES && Math.abs(midLon(b) - lon) <= FAR_DEGREES)
  );
}
