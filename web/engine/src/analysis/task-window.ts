// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * When a pilot was ON TASK — the part of the flight the window-scoped
 * metrics measure, in a form that does not care which format scored it.
 *
 * A race pilot is on task from the start: every "after the start" metric
 * read `sssMs` directly until TASK_ANALYSIS_VERSION 33, which is why an
 * open-distance task (no start to cross) gave eleven of them no value at
 * all. The window is the same idea under a format-neutral name:
 *
 *   race            start-of-speed-section reaching  →  landing
 *   open distance   the pilot's FINAL departure from the take-off cylinder
 *                   →  their furthest fix
 *
 * The race end is the landing, not ESS, because that is what the metrics
 * have always measured (a climb between ESS and goal still counts); the one
 * metric that stops at ESS reads `essMs` for it. Under GAP a window is
 * therefore exactly the old `sssMs` test, and no race report moves.
 *
 * The open-distance window is the owner's rule (2026-12). Scored distance is
 * measured from the cylinder's edge to the furthest fix, so:
 *
 *  - It ENDS at the furthest fix: flying after it adds no score, and a glide
 *    back toward a road would otherwise be read as part of the race.
 *  - It STARTS at the LAST exit from the take-off cylinder before that fix —
 *    the departure that led to the scored flight. A pilot who drifts out,
 *    comes back to top up and leaves again is measured from the second
 *    departure, as a race pilot who restarts is measured from the last start.
 *  - A pilot who never leaves the cylinder has no window, and is not
 *    applicable on every window-scoped metric, exactly like a race pilot who
 *    never starts.
 */

import type { IGCFix } from '../igc-parser';
import type { XCTask } from '../xctsk-parser';
import { ellipsoidDistance } from '../geo';
import { openDistanceGeometryForFlight } from '../open-distance-scoring';

/** The flying the window-scoped metrics measure, as epoch ms (inclusive). */
export interface TaskWindow {
  startMs: number;
  endMs: number;
}

/** An open-distance pilot's scored flying, as fix indices. */
export interface OpenDistanceDeparture {
  /**
   * The first fix of the window: the first fix outside the take-off cylinder
   * after the last one inside it, or the take-off fix for a pilot whose
   * airborne track never shows them inside (they left before take-off was
   * detected, or launched outside the cylinder).
   */
  startIndex: number;
  /** The furthest fix — the one the scored distance is measured to. */
  endIndex: number;
  /**
   * How many times the airborne track went from inside the cylinder to
   * outside it, up to the furthest fix. More than one means the pilot came
   * back; the window starts at the last of them. Zero means the airborne
   * track was never inside.
   */
  exitCount: number;
}

/**
 * Resolve an open-distance pilot's scored flying: last exit from the
 * take-off cylinder → furthest fix. Null when there is none — the pilot
 * never left the cylinder (the scorer's own test), or was no longer airborne
 * outside it by the fix that scored.
 *
 * The furthest fix is the scorer's ({@link openDistanceGeometryForFlight}),
 * so the window can never end somewhere the published distance was not
 * measured to — except that it is held inside take-off..landing: a logger
 * left running in the retrieve car can put the scored fix after the landing,
 * and driving is not flying.
 *
 * "Inside" is the scorer's test too: distance from the cylinder's centre on
 * the WGS84 ellipsoid, at or under the radius.
 */
export function openDistanceDeparture(
  task: XCTask,
  fixes: IGCFix[],
  takeoffIndex: number,
  landingIndex: number,
): OpenDistanceDeparture | null {
  const takeoff = task.turnpoints[0];
  if (!takeoff || fixes.length === 0) return null;
  const geometry = openDistanceGeometryForFlight(task, { pilotName: '', trackFile: '', fixes });
  if (!geometry) return null; // never left the take-off cylinder

  const endIndex = Math.min(geometry.furthest.fixIndex, landingIndex);
  if (endIndex <= takeoffIndex) return null;

  const { lat, lon } = takeoff.waypoint;
  let lastInside = -1;
  let exitCount = 0;
  let wasInside = false;
  for (let i = takeoffIndex; i <= endIndex; i++) {
    const f = fixes[i];
    const inside = ellipsoidDistance(lat, lon, f.latitude, f.longitude) <= takeoff.radius;
    if (inside) lastInside = i;
    else if (wasInside) exitCount++;
    wasInside = inside;
  }

  const startIndex = lastInside < 0 ? takeoffIndex : lastInside + 1;
  // The last fix inside is the end itself only when the end was held back to
  // a landing inside the cylinder; then nothing outside it was flown.
  if (startIndex >= endIndex) return null;
  return { startIndex, endIndex, exitCount };
}

/**
 * {@link openDistanceDeparture} as the window the metrics read. Null also
 * when the two fixes share a timestamp — a window of no duration measures
 * nothing.
 */
export function openDistanceTaskWindow(
  task: XCTask,
  fixes: IGCFix[],
  takeoffIndex: number,
  landingIndex: number,
): TaskWindow | null {
  const departure = openDistanceDeparture(task, fixes, takeoffIndex, landingIndex);
  if (!departure) return null;
  const startMs = fixes[departure.startIndex].time.getTime();
  const endMs = fixes[departure.endIndex].time.getTime();
  return endMs > startMs ? { startMs, endMs } : null;
}
