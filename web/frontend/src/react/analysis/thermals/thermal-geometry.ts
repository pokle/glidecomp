/**
 * A thermal's numbers for the thermals section (ThermalsPanel.tsx): its mean
 * climb, its sectors, the model's wind at its bands, and the rose's scale and
 * place on the ground. Pure, so the section's figures and the map backdrop
 * can never disagree.
 */
import {
  circularMeanWind,
  type TaskWeather,
  type ThermalShapeSummary,
  type WeatherHour,
  windAtHeight,
} from "@glidecomp/engine";

/** One band's model wind, interpolated from the task's weather column. */
interface BandModelWind {
  altMid: number;
  directionDeg: number;
  speedMs: number;
}

export interface ModelWindProfile {
  hourIso: string;
  bands: BandModelWind[];
  /** Vector mean over the bands — the single arrow / readout figure. */
  mean: { directionDeg: number; speedMs: number };
}

/** Smallest angular difference |a−b| in degrees (0–180). */
export function angDiff(a: number, b: number): number {
  const d = Math.abs((a - b) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * The model's wind at each band altitude, read from the weather hour nearest
 * the thermal's mid-time. Null when the column carries no level winds (ERA5
 * days) or no weather has arrived.
 */
export function modelWindFor(
  shape: ThermalShapeSummary,
  weather: TaskWeather | null
): ModelWindProfile | null {
  if (!weather || weather.hours.length === 0) return null;
  const midMs = (shape.startMs + shape.endMs) / 2;
  let hour: WeatherHour | null = null;
  let bestGap = Infinity;
  for (const h of weather.hours) {
    const gap = Math.abs(Date.parse(h.t) + 1_800_000 - midMs);
    if (gap < bestGap) {
      hour = h;
      bestGap = gap;
    }
  }
  if (!hour) return null;
  const bands: BandModelWind[] = [];
  for (const b of shape.bands) {
    const w = windAtHeight(hour.levels, b.altMid);
    if (w) bands.push({ altMid: b.altMid, directionDeg: w.directionDeg, speedMs: w.speedKmh / 3.6 });
  }
  if (bands.length === 0) return null;
  // The engine's vector mean: the same u/v sum the section once wrote out.
  const mean = circularMeanWind(
    bands.map((b) => ({ speed: b.speedMs, direction: b.directionDeg }))
  )!;
  return {
    hourIso: hour.t,
    bands,
    mean: { directionDeg: mean.direction, speedMs: mean.speed },
  };
}

/** Sample-weighted mean climb over a shape's bands (m/s). */
export function meanClimb(shape: ThermalShapeSummary): number {
  let v = 0;
  let n = 0;
  for (const b of shape.bands) {
    v += b.meanVario * b.sampleCount;
    n += b.sampleCount;
  }
  return n > 0 ? v / n : 0;
}

/** Sector means aggregated over every band, sample-weighted. */
export function aggregateSectors(shape: ThermalShapeSummary): { bearing: number; mean: number | null }[] {
  const count = shape.bands[0]?.sectors.length ?? 0;
  const sum = new Array<number>(count).fill(0);
  const n = new Array<number>(count).fill(0);
  for (const b of shape.bands) {
    b.sectors.forEach((s, i) => {
      if (s.meanVario === null) return;
      sum[i] += s.meanVario * s.samples;
      n[i] += s.samples;
    });
  }
  return sum.map((s, i) => ({
    bearing: (i * 360) / count,
    mean: n[i] > 0 ? s / n[i] : null,
  }));
}

// --- Top-down rose ---

export const ROSE_SIZE = 320;

export const ROSE_R = 132;

/**
 * The rose's ground geometry: the sample-weighted working radius, the widest
 * flown extent, and the metres one SVG viewBox unit represents. One function
 * shared by the rose and the map backdrop, so the overlay can never disagree
 * with the chart about scale.
 */
export function roseGeometry(shape: ThermalShapeSummary): {
  coreRadius: number;
  extent: number;
  metresPerPx: number;
} {
  let radiusW = 0;
  let radiusN = 0;
  let extent = 0;
  for (const b of shape.bands) {
    radiusW += b.coreRadius * b.sampleCount;
    radiusN += b.sampleCount;
    extent = Math.max(extent, b.extentRadius);
  }
  const coreRadius = radiusN > 0 ? radiusW / radiusN : 0;
  return {
    coreRadius,
    extent,
    metresPerPx: Math.max(extent, coreRadius * 1.4, 100) / ROSE_R,
  };
}

/** Sample-weighted mean of the band cores — where the column stood on the
 * ground, for the map backdrop. */
export function shapeLocation(shape: ThermalShapeSummary): { lat: number; lon: number } {
  let lat = 0;
  let lon = 0;
  let n = 0;
  for (const b of shape.bands) {
    lat += b.core.lat * b.sampleCount;
    lon += b.core.lon * b.sampleCount;
    n += b.sampleCount;
  }
  return n > 0 ? { lat: lat / n, lon: lon / n } : shape.origin;
}
