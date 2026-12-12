/**
 * Where the analysis page's small charts put their ticks: the altitude
 * sparkline under the panel and the 3D view's altitude scrubber. Round values
 * in the reader's altitude unit, and clock times on round minutes.
 */
import { formatAltitude } from './units-browser';
import { clockMinutesOfDay } from './clock';

/**
 * A round step (in metres) for about `targetTicks` ticks across `range`
 * metres: 1, 2 or 5 times a power of ten in the unit shown.
 */
export function niceAltitudeStep(
  range: number,
  targetTicks: number,
  toShown: (metres: number) => number = (m) => formatAltitude(m).value,
): number {
  const rough = range / targetTicks;
  const unitValue = toShown(rough);
  const magnitude = Math.pow(10, Math.floor(Math.log10(unitValue)));
  const residual = unitValue / magnitude;
  let nice: number;
  if (residual <= 1.5) nice = 1;
  else if (residual <= 3.5) nice = 2;
  else if (residual <= 7.5) nice = 5;
  else nice = 10;
  return ((nice * magnitude) / unitValue) * rough;
}

/** A round step in minutes for about `targetTicks` ticks across a duration. */
export function niceTimeStep(durationMinutes: number, targetTicks: number): number {
  const rough = durationMinutes / targetTicks;
  const steps = [5, 10, 15, 20, 30, 60, 120, 180, 240];
  for (const s of steps) {
    if (s >= rough) return s;
  }
  return 240;
}

/** The altitudes (metres) to label between `minAlt` and `maxAlt`. */
export function altitudeTicks(
  minAlt: number,
  maxAlt: number,
  targetTicks: number,
  toShown?: (metres: number) => number,
): number[] {
  const range = maxAlt - minAlt;
  if (range <= 0) return [];
  const step = niceAltitudeStep(range, targetTicks, toShown);
  const ticks: number[] = [];
  for (let val = Math.ceil(minAlt / step) * step; val <= maxAlt; val += step) ticks.push(val);
  return ticks;
}

/**
 * The instants (ms) to label between `start` and `endMs`: round minutes of
 * the clock the page shows, on a step from {@link niceTimeStep}.
 */
export function timeTicks(
  start: Date,
  endMs: number,
  targetTicks: number,
  minutesOfDay: (date: Date) => number = clockMinutesOfDay,
): number[] {
  const startMs = start.getTime();
  const durationMs = endMs - startMs;
  if (durationMs <= 0) return [];
  const stepMin = niceTimeStep(durationMs / 60000, targetTicks);
  const stepMs = stepMin * 60000;
  // Snap the first tick to the next multiple of the step, in the clock's zone.
  const startMinOfDay = minutesOfDay(start);
  const firstTickMin = Math.ceil(startMinOfDay / stepMin) * stepMin;
  const firstTickMs = startMs - startMinOfDay * 60000 + firstTickMin * 60000;
  const ticks: number[] = [];
  for (let tickMs = firstTickMs; tickMs <= endMs; tickMs += stepMs) {
    if (tickMs >= startMs) ticks.push(tickMs);
  }
  return ticks;
}
