/**
 * Takeoff / landing detection.
 *
 * Detects the takeoff and landing fixes from an IGC track using XCSoar-style
 * multi-criteria checks (ground speed, altitude gain, sustained climb). The
 * takeoff fix bounds every other flight-event detector — nothing is detected
 * before the pilot leaves the ground — so this runs first.
 */

import { IGCFix, fixAltitude } from './igc-parser';
import { ellipsoidDistance } from './geo';
import type { DetectionThresholds } from './thresholds';
import type { FlightEvent } from './event-types';

interface TakeoffLandingConfig {
  minGroundSpeed: number;  // m/s
  minAltitudeGain: number; // meters above start altitude
  minClimbRate: number;    // m/s sustained climb
  takeoffTimeWindow: number; // seconds
  landingTimeWindow: number; // seconds
  landingSpeedFactor: number; // ratio
  landingDescentThreshold: number; // m/s
}

/**
 * Calculate ground speed between two fixes (m/s)
 */
function calculateGroundSpeed(fix1: IGCFix, fix2: IGCFix): number {
  const timeDiff = (fix2.time - fix1.time) / 1000;
  if (timeDiff <= 0) return 0;

  const distance = ellipsoidDistance(
    fix1.latitude,
    fix1.longitude,
    fix2.latitude,
    fix2.longitude
  );

  return distance / timeDiff;
}

/**
 * Find the index of the fix closest to `fixes[refIndex].timestamp + deltaSeconds`:
 * the first fix after refIndex at or past that time (positive delta), or the
 * last one before refIndex at or ahead of it (negative delta).
 * Returns refIndex if no fix is found at the target time offset.
 *
 * A binary search: fixes are in time order.
 */
function findFixIndexAtTime(fixes: IGCFix[], refIndex: number, deltaSeconds: number): number {
  const targetTime = fixes[refIndex].time + deltaSeconds * 1000;

  if (deltaSeconds >= 0) {
    let lo = refIndex + 1;
    let hi = fixes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (fixes[mid].time >= targetTime) hi = mid;
      else lo = mid + 1;
    }
    return lo < fixes.length ? lo : refIndex;
  }

  let lo = 0;
  let hi = refIndex;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (fixes[mid].time <= targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? lo - 1 : refIndex;
}

/**
 * Evaluate whether a takeoff has occurred at a given fix index by checking
 * multiple criteria: instant ground speed, altitude gain above start, and
 * recent climb rate. Returns the number of criteria met (0-3).
 */
function evaluateTakeoffCriteria(
  fixes: IGCFix[],
  index: number,
  startAltitude: number,
  config: TakeoffLandingConfig
): number {
  let criteriaMetCount = 0;

  // Criteria 1: Instant ground speed check (needs a previous fix to compare to)
  if (index >= 1) {
    const speed = calculateGroundSpeed(fixes[index - 1], fixes[index]);
    if (speed > config.minGroundSpeed) criteriaMetCount++;
  }

  // Criteria 2: Current altitude gain above start
  if (fixAltitude(fixes[index]) - startAltitude > config.minAltitudeGain) {
    criteriaMetCount++;
  }

  // Criteria 3: Recent climb rate (over last few fixes)
  const climbWindowSize = Math.min(5, index);
  if (climbWindowSize > 0) {
    const climbStartIdx = index - climbWindowSize;
    const climbDuration = (fixes[index].time - fixes[climbStartIdx].time) / 1000;
    const altitudeChange = fixAltitude(fixes[index]) - fixAltitude(fixes[climbStartIdx]);
    if (climbDuration > 0 && altitudeChange / climbDuration > config.minClimbRate) {
      criteriaMetCount++;
    }
  }

  return criteriaMetCount;
}

/**
 * Verify that flight is sustained between startIdx and endIdx after a
 * potential takeoff point. Checks altitude gain, climb rate, and ground
 * speed within the verification window.
 *
 * @param speedCursor - Where the ground-speed check has got to: no fix in the
 *   windows asked about so far and before it starts two fast intervals. The
 *   windows only ever move forward, so no fix is measured twice for this check.
 */
function verifyFlightSustained(
  fixes: IGCFix[],
  startIdx: number,
  endIdx: number,
  startAltitude: number,
  config: TakeoffLandingConfig,
  speedCursor: { index: number }
): boolean {
  if (fixAltitude(fixes[endIdx]) - startAltitude > config.minAltitudeGain) {
    return true;
  }

  const windowDuration = (fixes[endIdx].time - fixes[startIdx].time) / 1000;
  const windowAltChange = fixAltitude(fixes[endIdx]) - fixAltitude(fixes[startIdx]);
  if (windowDuration > 0 && windowAltChange / windowDuration > config.minClimbRate) {
    return true;
  }

  // Sustained ground speed: require two consecutive fast intervals whose
  // combined displacement is also fast. A single-fix GPS spike while grounded
  // produces two fast intervals (out and back) but near-zero net displacement,
  // so it cannot pass; real flight moves through both intervals.
  for (let j = Math.max(startIdx, speedCursor.index); j + 2 <= endIdx; j++) {
    if (
      calculateGroundSpeed(fixes[j], fixes[j + 1]) > config.minGroundSpeed &&
      calculateGroundSpeed(fixes[j + 1], fixes[j + 2]) > config.minGroundSpeed &&
      calculateGroundSpeed(fixes[j], fixes[j + 2]) > config.minGroundSpeed
    ) {
      return true;
    }
    speedCursor.index = j + 1;
  }

  return false;
}

/**
 * Detect takeoff index by scanning forward for sustained flight criteria.
 * Returns the fix index of takeoff, or -1 if not found.
 */
function detectTakeoff(fixes: IGCFix[], config: TakeoffLandingConfig): { index: number; startAltitude: number } | null {
  // Find starting altitude (average of first few fixes to reduce noise)
  let startAltitude = 0;
  const startSampleSize = Math.min(10, fixes.length);
  for (let i = 0; i < startSampleSize; i++) {
    startAltitude += fixAltitude(fixes[i]);
  }
  startAltitude /= startSampleSize;

  const speedCursor = { index: 0 };
  for (let i = 1; i < fixes.length; i++) {
    const criteriaMetCount = evaluateTakeoffCriteria(fixes, i, startAltitude, config);
    if (criteriaMetCount < 1) continue;

    // Verify sustained flight for takeoffTimeWindow
    const verifyEndIndex = findFixIndexAtTime(fixes, i, config.takeoffTimeWindow);
    if (verifyEndIndex <= i) continue;

    if (verifyFlightSustained(fixes, i, verifyEndIndex, startAltitude, config, speedCursor)) {
      return { index: i, startAltitude };
    }
  }

  return null;
}

/**
 * Detect landing index by scanning backward for the last sustained flight indication.
 * Returns the fix index of landing, or -1 if not found.
 */
function detectLanding(fixes: IGCFix[], config: TakeoffLandingConfig): { index: number } | null {
  // Loop to index 1, not landingTimeWindow: that threshold is in seconds, not
  // fixes, so using it as an index bound assumes 1 Hz logging and can miss a
  // landing early in a low-rate track. The windowStartIndex === i guard below
  // already skips candidates without a full lookback window.
  //
  // The windows only ever move back, so each interval's speed is measured once:
  // none that starts at or after slowFrom, in the windows so far, is fast.
  let slowFrom = fixes.length;
  for (let i = fixes.length - 2; i >= 1; i--) {
    const windowStartIndex = findFixIndexAtTime(fixes, i, -config.landingTimeWindow);
    if (windowStartIndex === i) continue;

    let stillFlying = false;

    // Check 1: Any significant ground speed?
    for (let j = Math.min(i, slowFrom) - 1; j >= windowStartIndex; j--) {
      const speed = calculateGroundSpeed(fixes[j], fixes[j + 1]);
      if (speed > config.minGroundSpeed * config.landingSpeedFactor) {
        stillFlying = true;
        break;
      }
      slowFrom = j;
    }

    // Check 2: Still descending? (indicates approach, not landed)
    if (!stillFlying) {
      const altChange = fixAltitude(fixes[i]) - fixAltitude(fixes[windowStartIndex]);
      const timeDiff = (fixes[i].time - fixes[windowStartIndex].time) / 1000;
      if (timeDiff > 0 && altChange / timeDiff < config.landingDescentThreshold) {
        stillFlying = true;
      }
    }

    if (stillFlying) return { index: i };
  }

  return null;
}

/**
 * The detector's typed verdict: the takeoff and landing fix indices, or null
 * where the criteria never fired. The two scans are independent (takeoff
 * scans forward, landing scans backward), so the detector does NOT guarantee
 * `landing.fixIndex > takeoff.fixIndex` — a consumer that needs a coherent
 * airborne window must check the ordering itself (see flight-summary.ts).
 */
export interface TakeoffLandingDetection {
  takeoff: { fixIndex: number; startAltitude: number } | null;
  landing: { fixIndex: number } | null;
}

/**
 * Detect takeoff and landing using multiple criteria, returning the typed
 * fix-index result. Based on XCSoar's approach — uses ground speed, altitude
 * gain, and climb rate.
 */
export function detectTakeoffLandingIndices(
  fixes: IGCFix[],
  thresholds: DetectionThresholds
): TakeoffLandingDetection {
  if (fixes.length < 10) return { takeoff: null, landing: null };

  const config: TakeoffLandingConfig = {
    ...thresholds.takeoffLanding,
    landingDescentThreshold: thresholds.vario.landingDescentThreshold,
  };

  const takeoff = detectTakeoff(fixes, config);
  const landing = detectLanding(fixes, config);
  return {
    takeoff: takeoff ? { fixIndex: takeoff.index, startAltitude: takeoff.startAltitude } : null,
    landing: landing ? { fixIndex: landing.index } : null,
  };
}

/**
 * The landing half of {@link detectTakeoffLandingIndices} alone: the fix
 * index of the last sustained flight indication, or null where the criteria
 * never fired (or the track is too short to judge). Scans backward from the
 * end, so on a track that ends airborne it is one of the last two fixes.
 */
export function detectLandingIndex(
  fixes: IGCFix[],
  thresholds: DetectionThresholds
): number | null {
  if (fixes.length < 10) return null;
  const landing = detectLanding(fixes, {
    ...thresholds.takeoffLanding,
    landingDescentThreshold: thresholds.vario.landingDescentThreshold,
  });
  return landing ? landing.index : null;
}

/**
 * Flatten a {@link TakeoffLandingDetection} into the FlightEvent objects the
 * event stream carries (takeoff first, then landing, when detected).
 */
export function takeoffLandingToEvents(
  fixes: IGCFix[],
  detection: TakeoffLandingDetection
): FlightEvent[] {
  const events: FlightEvent[] = [];

  if (detection.takeoff) {
    const { fixIndex, startAltitude } = detection.takeoff;
    const fix = fixes[fixIndex];
    events.push({
      id: 'takeoff',
      type: 'takeoff',
      time: new Date(fix.time),
      latitude: fix.latitude,
      longitude: fix.longitude,
      altitude: fixAltitude(fix),
      description: 'Takeoff',
      details: {
        fixIndex,
        startAltitude,
        altitudeGain: fixAltitude(fix) - startAltitude,
      },
    });
  }

  if (detection.landing) {
    const { fixIndex } = detection.landing;
    const fix = fixes[fixIndex];
    events.push({
      id: 'landing',
      type: 'landing',
      time: new Date(fix.time),
      latitude: fix.latitude,
      longitude: fix.longitude,
      altitude: fixAltitude(fix),
      description: 'Landing',
      details: { fixIndex },
    });
  }

  return events;
}

/**
 * {@link detectTakeoffLandingIndices} flattened through
 * {@link takeoffLandingToEvents} — kept for the consumers that want the
 * event stream directly (the analysis CLI, task analysis). Consumers that
 * only need the fix indices should take the typed result instead of
 * un-parsing these events.
 */
export function detectTakeoffLanding(fixes: IGCFix[], thresholds: DetectionThresholds): FlightEvent[] {
  return takeoffLandingToEvents(fixes, detectTakeoffLandingIndices(fixes, thresholds));
}
