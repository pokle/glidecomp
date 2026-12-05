// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Where a thermal was, in the task's own words.
 *
 * A reader of "The day's thermals" knows the course by its turnpoints, not by
 * coordinates, so each thermal is named against them, most specific first:
 *
 *   1. inside a turnpoint's cylinder        → "B12"
 *   2. within 1 km outside a cylinder       → "Near B12"
 *   3. beside a leg of the optimised route  → "Between B03 and B04"
 *   4. anywhere else                        → "4.2 km NE of B12"
 *
 * The last is the fallback that keeps every row answerable: a thermal off to
 * the side of the course, or behind launch, still says where it was.
 *
 * An OPEN-DISTANCE task has no course: usually one turnpoint, the take-off,
 * so every thermal would read as a distance from it. Its readers know the
 * country by the competition's waypoints, which on these comps are landmarks
 * (towns and the like), so describeOpenDistanceThermalPlace names a thermal
 * against the nearest of those. A race never goes through it.
 */

import type { XCTask } from '../xctsk-parser';
import { calculateBearing, ellipsoidDistance, projectOntoSegment } from '../geo';
import { calculateOptimizedTaskLine } from '../task-optimizer';
import { formatDistance, type UnitPreferences } from '../units';

/**
 * `turnpoint` is the name the place is read against. On a race it is a task
 * turnpoint. On an open-distance task it can be one of the competition's
 * waypoints (see describeOpenDistanceThermalPlace), and `between` never
 * appears there.
 */
export type ThermalPlace =
  /** Inside the turnpoint's cylinder. */
  | { kind: 'at'; turnpoint: string }
  /** Outside every cylinder, but within NEAR_MARGIN_METERS of this one's edge. */
  | { kind: 'near'; turnpoint: string }
  /** Beside the leg from → to of the optimised route. */
  | { kind: 'between'; from: string; to: string }
  /** None of the above: distance and bearing from the turnpoint (its centre)
   * whose cylinder edge is nearest. */
  | { kind: 'off'; turnpoint: string; distanceMeters: number; bearing: number };

/** How far outside a cylinder's edge still reads as "near" it. */
export const NEAR_MARGIN_METERS = 1000;

/**
 * The most a thermal may sit off a leg and still be "between" its ends. Also
 * capped at half the leg's length, so a short leg cannot claim a thermal that
 * is further off it than the leg is long.
 */
export const BETWEEN_MAX_OFFSET_METERS = 5000;

/** A turnpoint's name as a reader sees it. */
function turnpointName(task: XCTask, index: number): string {
  const wp = task.turnpoints[index].waypoint;
  return wp.name?.trim() || wp.description?.trim() || `TP${index + 1}`;
}

/**
 * Name where a thermal at (lat, lon) was against the task's turnpoints.
 * Null only for a task with no turnpoints.
 */
export function describeThermalPlace(task: XCTask, lat: number, lon: number): ThermalPlace | null {
  const tps = task.turnpoints;
  if (tps.length === 0) return null;

  // Distance from each cylinder's edge (negative inside).
  const centreDist = tps.map((tp) => ellipsoidDistance(lat, lon, tp.waypoint.lat, tp.waypoint.lon));
  const edgeDist = centreDist.map((d, i) => d - tps[i].radius);

  // 1. Inside a cylinder. Launch and SSS often share a waypoint, and a route
  //    may reuse one, so name the SMALLEST cylinder that holds it — the most
  //    specific place.
  let inside = -1;
  for (let i = 0; i < tps.length; i++) {
    if (edgeDist[i] <= 0 && (inside < 0 || tps[i].radius < tps[inside].radius)) inside = i;
  }
  if (inside >= 0) return { kind: 'at', turnpoint: turnpointName(task, inside) };

  // Nearest by EDGE, not centre: a 400 m cylinder close by must not lose to a
  // 10 km one whose centre happens to be nearer.
  let nearest = 0;
  for (let i = 1; i < tps.length; i++) {
    if (edgeDist[i] < edgeDist[nearest]) nearest = i;
  }

  // 2. Just outside one.
  if (edgeDist[nearest] <= NEAR_MARGIN_METERS) {
    return { kind: 'near', turnpoint: turnpointName(task, nearest) };
  }

  // 3. Beside a leg. The optimised route is the line the field actually
  //    raced; it has one point per turnpoint. Fall back to the centres if
  //    that ever stops being true.
  let line = calculateOptimizedTaskLine(task);
  if (line.length !== tps.length) line = tps.map((tp) => ({ lat: tp.waypoint.lat, lon: tp.waypoint.lon }));

  let best: { from: string; to: string; offset: number } | null = null;
  for (let i = 0; i + 1 < tps.length; i++) {
    const from = turnpointName(task, i);
    const to = turnpointName(task, i + 1);
    // Launch → an exit start around launch, or a waypoint repeated back to
    // back: "between B01 and B01" names nothing.
    if (from === to) continue;
    const a = line[i];
    const b = line[i + 1];
    const { fraction, offsetMeters, lengthMeters } = projectOntoSegment(lat, lon, a.lat, a.lon, b.lat, b.lon);
    if (lengthMeters === 0 || fraction < 0 || fraction > 1) continue;
    if (offsetMeters > Math.min(BETWEEN_MAX_OFFSET_METERS, lengthMeters / 2)) continue;
    if (!best || offsetMeters < best.offset) best = { from, to, offset: offsetMeters };
  }
  if (best) return { kind: 'between', from: best.from, to: best.to };

  // 4. Off the course: from the waypoint itself, which is what a reader with
  //    a map measures from.
  const wp = tps[nearest].waypoint;
  const bearing = (calculateBearing(wp.lat, wp.lon, lat, lon) + 360) % 360;
  return {
    kind: 'off',
    turnpoint: turnpointName(task, nearest),
    distanceMeters: centreDist[nearest],
    bearing,
  };
}

/**
 * A competition waypoint a thermal can be named against. It has a position
 * and a name and nothing else: no cylinder, and no altitude is read.
 */
export interface PlaceLandmark {
  name: string;
  lat: number;
  lon: number;
}

/**
 * A competition's waypoint records as landmarks. A waypoint is shown by its
 * name, as the open-distance task diagram shows it, and by its code where it
 * has no name. One with neither, or with no position, names nothing and is
 * left out.
 */
export function landmarksFromWaypoints(
  waypoints: ReadonlyArray<{ code?: string; name?: string; latitude: number; longitude: number }>,
): PlaceLandmark[] {
  const out: PlaceLandmark[] = [];
  for (const w of waypoints) {
    const name = w.name?.trim() || w.code?.trim();
    if (!name || !Number.isFinite(w.latitude) || !Number.isFinite(w.longitude)) continue;
    out.push({ name, lat: w.latitude, lon: w.longitude });
  }
  return out;
}

/**
 * Name where a thermal at (lat, lon) was on an OPEN-DISTANCE task, against
 * the competition's waypoints, most specific first:
 *
 *   1. inside a task cylinder (the take-off)  → "JILJIL"
 *   2. within 1 km of a waypoint              → "Near Birchip"
 *   3. anywhere else                          → "4.2 km NE of Birchip"
 *
 * The answer has the shapes a race's has, with the waypoint's name in the
 * `turnpoint` field, so every reader of a ThermalPlace prints it unchanged.
 *
 * - A waypoint has no cylinder: "near" is NEAR_MARGIN_METERS from the point
 *   itself, and the nearest waypoint is the nearest point.
 * - There is no "between": without a course no two waypoints make a leg.
 * - Where the comp has no waypoints, or the take-off is nearer than every
 *   one of them, the thermal is named against the task's turnpoints as it
 *   was before: near a cylinder's edge, else a distance and bearing from it.
 *
 * Null only for a task with no turnpoints.
 */
export function describeOpenDistanceThermalPlace(
  task: XCTask,
  lat: number,
  lon: number,
  landmarks: readonly PlaceLandmark[],
): ThermalPlace | null {
  const tps = task.turnpoints;
  if (tps.length === 0) return null;

  const centreDist = tps.map((tp) => ellipsoidDistance(lat, lon, tp.waypoint.lat, tp.waypoint.lon));
  const edgeDist = centreDist.map((d, i) => d - tps[i].radius);

  // 1. Inside a cylinder, the smallest that holds it: as on a race.
  let inside = -1;
  for (let i = 0; i < tps.length; i++) {
    if (edgeDist[i] <= 0 && (inside < 0 || tps[i].radius < tps[inside].radius)) inside = i;
  }
  if (inside >= 0) return { kind: 'at', turnpoint: turnpointName(task, inside) };

  let nearestTp = 0;
  for (let i = 1; i < tps.length; i++) {
    if (edgeDist[i] < edgeDist[nearestTp]) nearestTp = i;
  }

  let nearest: PlaceLandmark | null = null;
  let nearestMeters = Infinity;
  for (const landmark of landmarks) {
    const d = ellipsoidDistance(lat, lon, landmark.lat, landmark.lon);
    if (d < nearestMeters) {
      nearest = landmark;
      nearestMeters = d;
    }
  }

  // 2 and 3. Against the nearest waypoint, unless the take-off itself is
  //    nearer: a waypoint further off than the launch tells a reader less
  //    than the launch does. The comp's set usually holds the launch too,
  //    and a tie goes to the waypoint.
  if (nearest && nearestMeters <= centreDist[nearestTp]) {
    if (nearestMeters <= NEAR_MARGIN_METERS) return { kind: 'near', turnpoint: nearest.name };
    const bearing = (calculateBearing(nearest.lat, nearest.lon, lat, lon) + 360) % 360;
    return { kind: 'off', turnpoint: nearest.name, distanceMeters: nearestMeters, bearing };
  }

  // No waypoint to name it by: the task's turnpoints, without the legs.
  if (edgeDist[nearestTp] <= NEAR_MARGIN_METERS) {
    return { kind: 'near', turnpoint: turnpointName(task, nearestTp) };
  }
  const wp = tps[nearestTp].waypoint;
  const bearing = (calculateBearing(wp.lat, wp.lon, lat, lon) + 360) % 360;
  return {
    kind: 'off',
    turnpoint: turnpointName(task, nearestTp),
    distanceMeters: centreDist[nearestTp],
    bearing,
  };
}

const COMPASS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Eight-point compass name for a bearing in degrees. */
function compass8(deg: number): string {
  return COMPASS_8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** The place as a reader reads it, in their distance unit. */
export function formatThermalPlace(place: ThermalPlace, opts?: { prefs?: UnitPreferences }): string {
  switch (place.kind) {
    case 'at':
      return place.turnpoint;
    case 'near':
      return `Near ${place.turnpoint}`;
    case 'between':
      return `Between ${place.from} and ${place.to}`;
    case 'off': {
      const d = formatDistance(place.distanceMeters, { decimals: 1, prefs: opts?.prefs }).withUnit;
      return `${d} ${compass8(place.bearing)} of ${place.turnpoint}`;
    }
  }
}
