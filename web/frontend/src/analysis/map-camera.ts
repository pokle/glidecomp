/**
 * The 3D view's camera: how steeply it looks, how close it follows, how fast
 * a preset turns it, and which way the flight is heading under it. Pure, so
 * the numbers have names and the heading has a test.
 */
import { calculateBearing, type IGCFix } from '@glidecomp/engine';

/** Degrees from straight down: the follow camera and the side, behind and front presets. */
export const CAMERA_PITCH = 75;
/** The zoom the follow camera starts at. */
export const FOLLOW_ZOOM = 14.5;
/** How long a camera preset takes to turn the view (ms). */
export const PRESET_EASE_MS = 800;
/** How far ahead the heading is read: smooths a circle's wobble without lagging a turn. */
export const BEARING_LOOK_AHEAD_S = 20;

/**
 * The flight's heading at a fix (degrees clockwise from north): towards the
 * fix `lookAheadS` seconds on, or the last fix if the track ends sooner. At
 * the very end, the heading of the last step.
 */
export function trackBearingAt(
  fixes: readonly IGCFix[],
  fixIndex: number,
  lookAheadS = BEARING_LOOK_AHEAD_S,
): number {
  const fix = fixes[fixIndex];
  const until = fix.time.getTime() + lookAheadS * 1000;
  let ahead = fixIndex;
  while (ahead < fixes.length - 1 && fixes[ahead].time.getTime() < until) ahead++;
  if (ahead > fixIndex) {
    return calculateBearing(fix.latitude, fix.longitude, fixes[ahead].latitude, fixes[ahead].longitude);
  }
  if (fixIndex > 0) {
    const prev = fixes[fixIndex - 1];
    return calculateBearing(prev.latitude, prev.longitude, fix.latitude, fix.longitude);
  }
  return 0;
}
