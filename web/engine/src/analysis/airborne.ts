// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Where one flight took off and landed, and the climbs between.
 *
 * One function, because three readers must agree on what a climb is: the task
 * analysis (context.ts), the climbs it stores for the report card
 * (pilot-climbs.ts), and the report card's own drawing of the flight, which
 * runs this in the browser on the tracklog it has downloaded.
 */

import type { FixIndexDetails, ThermalSegment } from '../event-types';
import type { IGCFix } from '../igc-parser';
import { detectThermals } from '../flight-phase-detectors';
import { medianInterval } from '../flight-summary';
import { detectTakeoffLanding } from '../takeoff-landing-detector';
import { DEFAULT_THRESHOLDS } from '../thresholds';

export interface AirborneFlight {
  /** Fix index of the take-off; 0 when none was detected. */
  takeoffIndex: number;
  /** Fix index of the landing; the last fix when none was detected. */
  landingIndex: number;
  /** Climbs between the two, in time order. Fix indices are into `fixes`. */
  thermals: ThermalSegment[];
  /** Median seconds between fixes from take-off to landing; null when the
   * track is too short to tell. */
  fixIntervalSeconds: number | null;
}

/**
 * Take-off, landing and climbs of one flight. Climbs are looked for in the
 * airborne part only, as `detectFlightEvents` does.
 */
export function analyseAirborne(fixes: IGCFix[]): AirborneFlight {
  let takeoffIndex = 0;
  let landingIndex = fixes.length - 1;
  for (const ev of detectTakeoffLanding(fixes, DEFAULT_THRESHOLDS)) {
    const fixIndex = (ev.details as FixIndexDetails | undefined)?.fixIndex;
    if (fixIndex === undefined) continue;
    if (ev.type === 'takeoff') takeoffIndex = fixIndex;
    if (ev.type === 'landing') landingIndex = fixIndex;
  }
  if (landingIndex <= takeoffIndex) {
    takeoffIndex = 0;
    landingIndex = fixes.length - 1;
  }

  const thermals = detectThermals(
    fixes.slice(takeoffIndex, landingIndex + 1),
    DEFAULT_THRESHOLDS,
  ).map((t) => ({
    ...t,
    startIndex: t.startIndex + takeoffIndex,
    endIndex: t.endIndex + takeoffIndex,
  }));

  return {
    takeoffIndex,
    landingIndex,
    thermals,
    fixIntervalSeconds: medianInterval(fixes, takeoffIndex, landingIndex),
  };
}
