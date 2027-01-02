// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * How a direction is written for a person: a compass point, never degrees.
 *
 * A pilot wants the rough direction and does nothing with "319°". Where the
 * exact angle matters it is drawn, as an arrow at that angle.
 */

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
];

/** 16-point compass name for a bearing in degrees, e.g. 312 → "NW". */
export function compassPoint(bearingDeg: number): string {
  const normalized = ((bearingDeg % 360) + 360) % 360;
  return COMPASS_16[Math.round(normalized / 22.5) % 16];
}
