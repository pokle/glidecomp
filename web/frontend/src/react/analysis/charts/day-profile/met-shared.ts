/**
 * Pure helpers behind the weather charts.
 *
 * Extracted from the components so the judgement calls — what counts as the
 * usable ceiling, how much cover reads as "some cloud" — are unit-testable
 * without rendering SVG, and so the two components that need the same rule
 * cannot drift apart.
 */

import { compassPoint, ellipsoidDistance } from "@glidecomp/engine";
import type { TaskWeather, WeatherHour } from "../../../weather/types";
import { HOUR_MS } from "./time-axis";

/**
 * How far the provider's grid point sits from the point we asked about, in
 * km, and how far its terrain is from the task's own.
 *
 * Both numbers are provenance a reader needs and neither is guessable from
 * the charts. A model cell kilometres wide averages a ridge and its valley
 * into one elevation: Corryong's Task 1 spans a 932 m launch to a 276 m
 * goal (mean 543 m) while the grid point reports 298 m. Every AGL height on
 * the thermal chart is measured from THAT datum, so a reader comparing them
 * against a pilot's altitude deserves to know the gap.
 *
 * Returns nulls rather than zeros where the inputs are missing, so the UI
 * can omit a clause instead of asserting "0 m away".
 */
export function sampleOffset(weather: TaskWeather): {
  distanceKm: number | null;
  elevationDeltaM: number | null;
} {
  const { source, resolved } = weather;
  // Project rule: never hand-roll geo maths — geo.ts owns the WGS84 formulas.
  const distanceKm =
    Number.isFinite(source.pointLat) && Number.isFinite(resolved.lat)
      ? ellipsoidDistance(resolved.lat, resolved.lon, source.pointLat, source.pointLon) / 1000
      : null;
  const elevationDeltaM =
    source.pointElevationM !== null && resolved.elevationM !== null
      ? source.pointElevationM - resolved.elevationM
      : null;
  return { distanceKm, elevationDeltaM };
}

/**
 * Cloud cover percentage → fill opacity for a lane cell.
 *
 * The floor at the first non-zero percent is the point: 5 % cover and clear
 * sky are different days for a free-flying pilot (one has markers), and a
 * linear ramp from zero would render both as blank.
 */
export function coverOpacity(pct: number): number {
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  return 0.12 + 0.78 * Math.min(1, pct / 100);
}

/**
 * The height a pilot could actually use in an hour: the LOWER of the mixed
 * layer top and the condensation level, since whichever comes first is the
 * ceiling. Falls back to whichever single one the dataset supplied, and null
 * when it supplied neither.
 */
export function usableCeilingM(
  boundaryLayerDepthM: number | null,
  cloudBaseAglM: number | null
): number | null {
  if (boundaryLayerDepthM !== null && cloudBaseAglM !== null) {
    return Math.min(boundaryLayerDepthM, cloudBaseAglM);
  }
  return boundaryLayerDepthM ?? cloudBaseAglM;
}

/**
 * Was this a blue day at this hour — thermals topping out below any cloud?
 * Null when the two heights aren't both known, because "blue" is a
 * comparison and one number cannot make it.
 */
export function isBlueHour(hour: WeatherHour): boolean | null {
  const { boundaryLayerDepthM, cloudBaseAglM } = hour;
  if (boundaryLayerDepthM === null || cloudBaseAglM === null) return null;
  return cloudBaseAglM > boundaryLayerDepthM;
}

// Moved to charts/text-width.ts when the task-analysis charts needed the same
// estimate; re-exported so this module's callers and tests are unchanged.
export { approxTextWidth } from "@/react/charts/text-width";

/**
 * Every instant a weather series occupies — each hour's start AND end, so
 * the shared time axis spans the full width of the last hour's column rather
 * than stopping at the point where it begins.
 */
export function weatherInstants(hours: readonly { t: string }[]): number[] {
  const out: number[] = [];
  for (const h of hours) {
    const t = new Date(h.t).getTime();
    if (!Number.isFinite(t)) continue;
    out.push(t, t + HOUR_MS);
  }
  return out;
}

/**
 * SVG path through the points that have a value. A gap in the data LIFTS the
 * pen (the next segment starts with M, not L) rather than bridging it: an
 * interpolated straight line across a missing hour would be a claim the
 * provider never made.
 */
export function seriesPath<P extends { cx: number }>(
  points: readonly P[],
  pick: (p: P) => number | null,
  y: (v: number) => number
): string {
  let d = "";
  let penDown = false;
  for (const p of points) {
    const v = pick(p);
    if (v === null) {
      penDown = false;
      continue;
    }
    d += `${penDown ? "L" : "M"}${p.cx.toFixed(1)},${y(v).toFixed(1)}`;
    penDown = true;
  }
  return d;
}

/**
 * The provenance clause after the grid coordinates: cell size, how far the
 * sample sits from the task, and how far its terrain is from the real
 * terrain.
 *
 * Assembled here rather than inline because each part is independently
 * omittable — a provider that cannot honestly state its resolution (see
 * `WeatherSource.resolutionKm`) simply doesn't get that clause, rather than
 * printing a guess.
 */
export function sampleProvenance(weather: TaskWeather): string {
  const { distanceKm, elevationDeltaM } = sampleOffset(weather);
  const parts: string[] = [];

  if (weather.source.resolutionKm !== null) {
    parts.push(`~${weather.source.resolutionKm} km grid`);
  } else {
    // Honest about the gap: best-match picks a model per location and the
    // API does not say which, so the cell size genuinely isn't knowable here.
    parts.push("grid size varies by location");
  }
  if (distanceKm !== null && distanceKm >= 0.1) {
    parts.push(`${distanceKm.toFixed(1)} km from the task centre`);
  }
  if (weather.source.pointElevationM !== null) {
    const grid = Math.round(weather.source.pointElevationM);
    if (elevationDeltaM !== null && Math.abs(elevationDeltaM) >= 50) {
      // The caveat worth spelling out: heights on the thermal chart are AGL
      // from THIS datum, which a smoothed grid can put hundreds of metres
      // below the ground the pilots actually flew over.
      const delta = Math.round(elevationDeltaM);
      parts.push(
        `grid elevation ${grid} m, ${Math.abs(delta)} m ${delta < 0 ? "below" : "above"} the task's terrain`
      );
    } else {
      parts.push(`grid elevation ${grid} m`);
    }
  }

  return parts.length > 0 ? ` (${parts.join("; ")}).` : ".";
}

// ── Wind glyphs ─────────────────────────────────────────────────────────

/**
 * An arrow of length `len` pointing UP (screen north), centred on the
 * origin: a shaft plus an open head. Rotate it by `directionDeg + 180` to
 * make it fly WITH the wind (the engine's directions are degrees FROM, and
 * an up-pointing arrow rotated by a compass bearing points along that
 * bearing on screen).
 */
export function windArrowPath(len: number): string {
  const half = len / 2;
  const head = Math.max(3, len * 0.32);
  const hw = head * 0.55;
  return (
    `M0 ${half.toFixed(1)} L0 ${(-half).toFixed(1)} ` +
    `M${(-hw).toFixed(1)} ${(-half + head).toFixed(1)} L0 ${(-half).toFixed(1)} ` +
    `L${hw.toFixed(1)} ${(-half + head).toFixed(1)}`
  );
}

/** The SVG transform placing a wind arrow at (x, y) flying with the wind. */
export function windArrowTransform(x: number, y: number, directionFromDeg: number): string {
  return `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((directionFromDeg + 180) % 360).toFixed(0)})`;
}

/** "15 km/h NW" — the compact wind reading used on bars and in readouts.
 * Speed arrives already converted to the display unit; the token is the
 * metric-unit vocabulary ('km/h', 'mph', 'kts'). */
export function windLabel(speed: number, unit: string, directionFromDeg: number): string {
  return `${speed.toFixed(0)} ${unit} ${compassPoint(directionFromDeg)}`;
}
