/**
 * One flight as a line on the pre-rendered map, ready to be cut: the whole of
 * it, the part up to a moment, or one leg. No React and no DOM.
 *
 * The line is written out once. A part of it is a piece of that text between
 * two exact ends, so following a finger along a chart costs almost nothing.
 *
 * Everything is by fix number in the tracklog, the number the sliders and the
 * charts use for a moment.
 */
import { flightSpan, fixAltitude, localEastNorth, type IGCFix } from "@glidecomp/engine";
import { project, type GroundFrame } from "./layout";

/** Which fixes are the flight (inclusive), and not the drives either side of
 * it (`flightSpan()` in the engine). */
export type FlightEnds = readonly [first: number, last: number];

export function flightEnds(fixes: readonly IGCFix[]): FlightEnds {
  if (fixes.length < 2) return [0, 0];
  const [{ latitude: lat0, longitude: lon0 }] = fixes;
  const at = new Float64Array(fixes.length * 4);
  fixes.forEach((fix, i) => {
    const { east, north } = localEastNorth(lat0, lon0, fix.latitude, fix.longitude);
    at[i * 4] = east;
    at[i * 4 + 1] = fixAltitude(fix);
    at[i * 4 + 2] = north;
    at[i * 4 + 3] = fix.time / 1000;
  });
  return flightSpan(at, 0, fixes.length, 4);
}

export interface FlightLine {
  first: number;
  last: number;
  /** An SVG path from one fix to another, in frame units. "" when none of it
   * is in the flight. */
  path: (from: number, to: number) => string;
  /** Where a fix is, in frame units. One before or after the flight is at the
   * flight's nearer end. */
  at: (fix: number) => { x: number; y: number };
  /** The fix nearest a place, and how far off it is, in frame units. */
  nearest: (p: { x: number; y: number }, from?: number, to?: number) => { index: number; distance: number };
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * Null for a tracklog too short to draw. `detail` is the least step worth
 * drawing, in frame units.
 */
export function flightLine(
  frame: GroundFrame,
  fixes: readonly IGCFix[],
  [first, last]: FlightEnds,
  detail: number
): FlightLine | null {
  const n = fixes.length;
  if (n < 2) return null;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  fixes.forEach((fix, i) => {
    const p = project(frame, fix.latitude, fix.longitude);
    x[i] = p.x;
    y[i] = p.y;
  });

  // The corners kept, and where each one's text ends in `body`.
  const kept: number[] = [];
  const ends: number[] = [];
  let body = "";
  for (let i = first; i <= last; i++) {
    const k = kept[kept.length - 1];
    if (k !== undefined && Math.hypot(x[i] - x[k], y[i] - y[k]) < detail) continue;
    body += `L${round(x[i])} ${round(y[i])}`;
    kept.push(i);
    ends.push(body.length);
  }
  const clamp = (i: number) => Math.max(first, Math.min(last, i));
  /** How many kept corners come before fix `i`. */
  const before = (i: number) => {
    let lo = 0;
    let hi = kept.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (kept[mid] < i) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  return {
    first,
    last,
    path: (from, to) => {
      if (to < first || from > last || to < from) return "";
      const a = clamp(from);
      const b = clamp(to);
      const i = before(a + 1);
      const j = Math.max(i, before(b));
      const middle = body.slice(i === 0 ? 0 : ends[i - 1], j === 0 ? 0 : ends[j - 1]);
      // A round cap makes a dot of a line with no length.
      return `M${round(x[a])} ${round(y[a])}${middle}L${round(x[b])} ${round(y[b])}`;
    },
    at: (fix) => ({ x: x[clamp(fix)], y: y[clamp(fix)] }),
    nearest: (p, from = first, to = last) => {
      let index = clamp(from);
      let best = Infinity;
      for (let i = clamp(from); i <= clamp(to); i++) {
        const d = (x[i] - p.x) ** 2 + (y[i] - p.y) ** 2;
        if (d < best) {
          best = d;
          index = i;
        }
      }
      return { index, distance: Math.sqrt(best) };
    },
  };
}
