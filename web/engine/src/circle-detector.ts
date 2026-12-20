/**
 * Circle Detector
 *
 * Detects circular flight (thermalling) using bearing rate analysis and
 * cumulative heading change. Generates per-circle metrics including fitted
 * center/radius, climb rate, quality, strongest lift direction, and wind
 * estimates.
 *
 * Algorithm pipeline:
 * 1. Compute bearing rates using lookback window
 * 2. Detect circling segments via XCSoar-style 4-state machine
 * 3. Extract individual 360-degree circles within each segment
 * 4. Compute per-circle metrics (circle fit, wind, quality, etc.)
 *
 * Based on research in docs/event-detection/circling-flight-and-thermal-analysis-research.md
 */

import { IGCFix, fixAltitude } from './igc-parser';
import { calculateBearing, ellipsoidDistance } from './geo';
import { TrackSegment } from './event-types';
import { DEFAULT_THRESHOLDS, type CircleThresholds } from './thresholds';

// --- Constants ---

/**
 * The one place circle-detection defaults are spelled: the shared threshold
 * model. Every default in this module resolves through this object, so a
 * caller passing no overrides behaves identically to the event-detector path
 * (which resolves the same fields via resolveThresholds).
 */
const CIRCLE_DEFAULTS: CircleThresholds = DEFAULT_THRESHOLDS.circle;

/**
 * Approximate meters per degree of latitude at the Earth's surface.
 *
 * Deliberately flat, NOT `metresPerDegree()` from geo.ts: both users below —
 * the Kasa circle fit and the centre-drift wind estimate — work over a circle
 * a hundred metres wide, where the 0.2% the WGS84 series would correct is far
 * below the metre-scale GPS noise they are fitting through. Switching the
 * constant would move every fitted radius and drift speed in the engine's
 * stored analyses for no gain in truth.
 */
const METERS_PER_DEGREE_LAT = 111320;

// --- Types ---

export type TurnDirection = 'left' | 'right';

export type CirclingState = 'CRUISE' | 'POSSIBLE_CLIMB' | 'CLIMB' | 'POSSIBLE_CRUISE';

export interface CirclingSegment extends TrackSegment {
  avgTurnRate: number;
  duration: number;
}

export interface FittedCircle {
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  fitErrorRMS: number;
}

export interface WindEstimate {
  speed: number;       // m/s
  direction: number;   // degrees, direction wind is FROM
  method: string;
}

export interface CircleSegment extends TrackSegment {
  turnDirection: TurnDirection;
  duration: number;
  climbRate: number;
  fittedCircle: FittedCircle;
  quality: number;                    // 0-1, fraction of fix intervals with positive vario
  strongestLiftBearing: number;       // degrees from fitted center to max-climb fix
  strongestLiftFixIndex: number;
  windFromGroundSpeed?: WindEstimate;
  windFromCenterDrift?: WindEstimate;
  circleNumber: number;               // 1-based within parent circling segment
  circlingSegmentIndex: number;        // index of parent circling segment
}

export interface CircleDetectionResult {
  circlingSegments: CirclingSegment[];
  circles: CircleSegment[];
  bearingRates: number[];
}

/**
 * Timing constants for the {@link detectCirclingSegments} 4-state machine.
 * Grouped so callers name each field rather than passing bare numbers
 * positionally (a swapped delay silently mis-detects thermals). Defaults
 * come from {@link CIRCLE_DEFAULTS}.
 */
export interface CirclingSegmentParams {
  minTurnRate?: number;  // deg/s
  t1Seconds?: number;    // CRUISE -> CLIMB transition delay
  t2Seconds?: number;    // CLIMB -> CRUISE transition delay
}

/**
 * Tuning bounds shared by the two per-circle wind estimators. Threaded as one
 * value so the estimators don't each repeat the same trailing scalars.
 */
export interface WindTuning {
  /** Reject wind estimates above this speed (m/s). */
  maxWindSpeed: number;
  /** Minimum ground-speed spread (m/s) for a usable ground-speed estimate. */
  minGroundSpeedVariation: number;
}

const DEFAULT_WIND_TUNING: WindTuning = {
  maxWindSpeed: CIRCLE_DEFAULTS.maxReasonableWindSpeed,
  minGroundSpeedVariation: CIRCLE_DEFAULTS.minGroundSpeedVariation,
};

// --- Exported helpers ---

/**
 * Normalize a bearing delta to the range [-180, 180].
 */
export function normalizeBearingDelta(delta: number): number {
  let d = delta % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/**
 * The track bearing arriving at each fix: `bearings[i]` is the bearing from
 * fix i−1 to fix i, in degrees (−180 to 180). `bearings[0]` has no incoming
 * segment and is 0; nothing reads it.
 *
 * {@link detectCircles} computes this once per track and shares it between
 * {@link computeBearingRates} and the circle extraction, which between them
 * used to recompute every bearing up to four times.
 */
export function computeSegmentBearings(fixes: IGCFix[]): Float64Array {
  const bearings = new Float64Array(fixes.length);
  for (let i = 1; i < fixes.length; i++) {
    bearings[i] = calculateBearing(
      fixes[i - 1].latitude, fixes[i - 1].longitude,
      fixes[i].latitude, fixes[i].longitude
    );
  }
  return bearings;
}

/**
 * Compute bearing rates for each fix using a lookback window.
 *
 * For each fix i, find the fix at least `lookbackSeconds` earlier.
 * Compute bearing at both points using calculateBearing from geo.ts.
 * Rate = normalizeBearingDelta(bearing_current - bearing_lookback) / dt.
 * Clamp to ±maxBearingRateLimit deg/s to reject GPS spikes.
 *
 * Pass `bearings` from {@link computeSegmentBearings} to reuse them;
 * otherwise they are computed here.
 */
export function computeBearingRates(
  fixes: IGCFix[],
  lookbackSeconds: number = CIRCLE_DEFAULTS.lookbackSeconds,
  maxBearingRateLimit: number = CIRCLE_DEFAULTS.maxBearingRate,
  bearings?: Float64Array
): number[] {
  const rates: number[] = new Array(fixes.length).fill(0);

  if (fixes.length < 3) return rates;

  const lookbackMs = lookbackSeconds * 1000;
  const times = fixes.map((f) => f.time.getTime());
  const segmentBearings = bearings ?? computeSegmentBearings(fixes);

  // The lookback fix is max { j ∈ [1, i-1] : times[j] ≤ times[i] − lookback }.
  // On non-decreasing timestamps that boundary only ever moves forward, so a
  // persistent pointer finds it in O(N) total. The old per-fix walk-back from
  // i−1 restarted from scratch every iteration — O(N²) when a run of
  // duplicate timestamps made every walk retrace the whole run (SEC-46, the
  // same shape as the fixed SEC-32/33 scans).
  //
  // Backwards-jumping timestamps (corrupt ordering — the parser's midnight
  // heuristic only catches the 18:00→06:00 shape) move the target *back* past
  // the pointer; those fall back to the old exact walk, and the pointer
  // resyncs to its result so one glitch costs one walk, not one per later
  // fix. All corrupt-ordering work — fallback walks and re-advancing over
  // ground a resync gave back — draws on one shared budget, so garbage input
  // degrades to skipped rates, never a quadratic scan. Within the budget the
  // result matches the old loop exactly, except where a re-run clock repeats
  // timestamps the track already carried: the old walk favoured the later
  // duplicate, the pointer keeps the earlier — either is a defensible
  // lookback on corrupt ordering (see circle-detector-adversarial.test.ts).
  let p = 0;
  let pHighWater = 0;
  let fallbackBudget = 4 * fixes.length;

  for (let i = 2; i < fixes.length; i++) {
    const targetTime = times[i] - lookbackMs;
    while (p + 1 < i && times[p + 1] <= targetTime) {
      p++;
      if (p > pHighWater) pHighWater = p;
      else if (--fallbackBudget <= 0) break;
    }
    let j = p;
    if (times[j] > targetTime) {
      j = i - 1;
      while (j > 0 && times[j] > targetTime && fallbackBudget > 0) {
        j--;
        fallbackBudget--;
      }
      if (times[j] > targetTime) continue; // unsatisfiable, or budget spent
      if (j >= 1) p = j;
    }

    // We need at least one fix before j and one before i for bearings
    if (j < 1) continue;

    const dt = (times[i] - times[j]) / 1000;
    if (dt < 1) continue;

    // Bearings at fix j (j-1 -> j) and at fix i (i-1 -> i)
    const delta = normalizeBearingDelta(segmentBearings[i] - segmentBearings[j]);
    let rate = delta / dt;

    // Clamp to reject GPS spikes
    if (rate > maxBearingRateLimit) rate = maxBearingRateLimit;
    if (rate < -maxBearingRateLimit) rate = -maxBearingRateLimit;

    rates[i] = rate;
  }

  return rates;
}

/**
 * Detect circling segments using XCSoar-style 4-state machine.
 *
 * States: CRUISE -> POSSIBLE_CLIMB -> CLIMB -> POSSIBLE_CRUISE -> CRUISE
 */
export function detectCirclingSegments(
  fixes: IGCFix[],
  bearingRates: number[],
  params: CirclingSegmentParams = {}
): CirclingSegment[] {
  const minTurnRate = params.minTurnRate ?? CIRCLE_DEFAULTS.minTurnRate;
  const t1Seconds = params.t1Seconds ?? CIRCLE_DEFAULTS.t1Seconds;
  const t2Seconds = params.t2Seconds ?? CIRCLE_DEFAULTS.t2Seconds;
  const segments: CirclingSegment[] = [];

  if (fixes.length < 3) return segments;

  let state: CirclingState = 'CRUISE';
  let possibleStartIndex = 0;
  let possibleStartTime = 0;
  let climbStartIndex = 0;
  let possibleCruiseStartTime = 0;
  let sumTurnRate = 0;
  let turnRateCount = 0;

  for (let i = 0; i < fixes.length; i++) {
    const turning = Math.abs(bearingRates[i]) >= minTurnRate;
    const timeMs = fixes[i].time.getTime();

    switch (state) {
      case 'CRUISE':
        if (turning) {
          state = 'POSSIBLE_CLIMB';
          possibleStartIndex = i;
          possibleStartTime = timeMs;
          sumTurnRate = bearingRates[i];
          turnRateCount = 1;
        }
        break;

      case 'POSSIBLE_CLIMB':
        if (turning) {
          sumTurnRate += bearingRates[i];
          turnRateCount++;
          if ((timeMs - possibleStartTime) / 1000 >= t1Seconds) {
            state = 'CLIMB';
            climbStartIndex = possibleStartIndex;
          }
        } else {
          state = 'CRUISE';
        }
        break;

      case 'CLIMB':
        if (turning) {
          sumTurnRate += bearingRates[i];
          turnRateCount++;
        } else {
          state = 'POSSIBLE_CRUISE';
          possibleCruiseStartTime = timeMs;
        }
        break;

      case 'POSSIBLE_CRUISE':
        if (turning) {
          state = 'CLIMB';
          sumTurnRate += bearingRates[i];
          turnRateCount++;
        } else if ((timeMs - possibleCruiseStartTime) / 1000 >= t2Seconds) {
          // Emit circling segment
          const endIndex = i;
          const duration = (fixes[endIndex].time.getTime() - fixes[climbStartIndex].time.getTime()) / 1000;
          if (duration > 0 && turnRateCount > 0) {
            segments.push({
              startIndex: climbStartIndex,
              endIndex,
              avgTurnRate: sumTurnRate / turnRateCount,
              duration,
            });
          }
          state = 'CRUISE';
          sumTurnRate = 0;
          turnRateCount = 0;
        }
        break;
    }
  }

  // Handle circling that's still active at end of track
  if (state === 'CLIMB' || state === 'POSSIBLE_CRUISE') {
    const endIndex = fixes.length - 1;
    const duration = (fixes[endIndex].time.getTime() - fixes[climbStartIndex].time.getTime()) / 1000;
    if (duration > 0 && turnRateCount > 0) {
      segments.push({
        startIndex: climbStartIndex,
        endIndex,
        avgTurnRate: sumTurnRate / turnRateCount,
        duration,
      });
    }
  }

  return segments;
}

/**
 * Least-squares circle fit using the Kasa algebraic method.
 *
 * Converts lat/lon to local meters using flat-earth approximation,
 * then solves 2x2 moment matrix for center + radius.
 */
export function fitCircleLeastSquares(
  fixes: IGCFix[],
  startIndex: number,
  endIndex: number
): FittedCircle | null {
  const n = endIndex - startIndex + 1;
  if (n < 3) return null;

  // Convert to local meters relative to centroid
  let meanLat = 0, meanLon = 0;
  for (let i = startIndex; i <= endIndex; i++) {
    meanLat += fixes[i].latitude;
    meanLon += fixes[i].longitude;
  }
  meanLat /= n;
  meanLon /= n;

  // Flat-earth conversion factors
  const latToMeters = METERS_PER_DEGREE_LAT;
  const lonToMeters = METERS_PER_DEGREE_LAT * Math.cos(meanLat * Math.PI / 180);

  const xs: number[] = [];
  const ys: number[] = [];

  for (let i = startIndex; i <= endIndex; i++) {
    xs.push((fixes[i].latitude - meanLat) * latToMeters);
    ys.push((fixes[i].longitude - meanLon) * lonToMeters);
  }

  // Build moment matrices
  let Suu = 0, Svv = 0, Suv = 0;
  let Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;

  for (let i = 0; i < n; i++) {
    const u = xs[i];
    const v = ys[i];
    Suu += u * u;
    Svv += v * v;
    Suv += u * v;
    Suuu += u * u * u;
    Svvv += v * v * v;
    Suvv += u * v * v;
    Svuu += v * u * u;
  }

  // Solve 2x2 linear system
  const denom = Suu * Svv - Suv * Suv;
  if (Math.abs(denom) < 1e-10) return null; // Degenerate case

  const uc = (Svv * (Suuu + Suvv) - Suv * (Svvv + Svuu)) / (2 * denom);
  const vc = (Suu * (Svvv + Svuu) - Suv * (Suuu + Suvv)) / (2 * denom);

  const radiusMeters = Math.sqrt(uc * uc + vc * vc + (Suu + Svv) / n);

  // Convert center back to lat/lon
  const centerLat = meanLat + uc / latToMeters;
  const centerLon = meanLon + vc / lonToMeters;

  // Compute RMS fit error
  let sumSqErr = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - uc;
    const dy = ys[i] - vc;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const err = dist - radiusMeters;
    sumSqErr += err * err;
  }
  const fitErrorRMS = Math.sqrt(sumSqErr / n);

  return { centerLat, centerLon, radiusMeters, fitErrorRMS };
}

// --- Internal helpers ---

/**
 * Extract individual 360-degree circles within circling segments.
 * Accumulates bearing changes between consecutive fixes.
 * Each time |cumulative| >= 360, emits a circle.
 */
function extractCircles(
  fixes: IGCFix[],
  bearings: Float64Array,
  circlingSegments: CirclingSegment[],
  minFixesPerCircle: number,
  tuning: WindTuning
): CircleSegment[] {
  const circles: CircleSegment[] = [];

  for (let segIdx = 0; segIdx < circlingSegments.length; segIdx++) {
    const segment = circlingSegments[segIdx];
    let cumulative = 0;
    let circleStartIndex = segment.startIndex;
    let fixCount = 0;
    let circleNumber = 0;

    for (let i = segment.startIndex + 1; i <= segment.endIndex; i++) {
      if (i < 1) continue;

      // We need the previous bearing too
      if (i < 2) {
        fixCount++;
        continue;
      }
      // Bearings between consecutive fixes: (i-1 -> i) and (i-2 -> i-1)
      const delta = normalizeBearingDelta(bearings[i] - bearings[i - 1]);
      cumulative += delta;
      fixCount++;

      if (Math.abs(cumulative) >= 360) {
        if (fixCount >= minFixesPerCircle) {
          circleNumber++;
          const circleEndIndex = i;
          const circle = buildCircle({
            fixes,
            startIndex: circleStartIndex,
            endIndex: circleEndIndex,
            cumulativeBearing: cumulative,
            circleNumber,
            circlingSegmentIndex: segIdx,
            previousCircles: circles,
            tuning,
          });
          if (circle) {
            circles.push(circle);
          }
        }
        // Subtract 360, preserving remainder and sign
        cumulative -= Math.sign(cumulative) * 360;
        circleStartIndex = i;
        fixCount = 0;
      }
    }
  }

  return circles;
}

/** Inputs for {@link buildCircle} — one object so the seven values are named. */
interface BuildCircleParams {
  fixes: IGCFix[];
  startIndex: number;
  endIndex: number;
  cumulativeBearing: number;
  circleNumber: number;         // 1-based within parent circling segment
  circlingSegmentIndex: number; // index of parent circling segment
  previousCircles: CircleSegment[];
  tuning: WindTuning;
}

/**
 * Build a CircleSegment with all per-circle metrics.
 */
function buildCircle(params: BuildCircleParams): CircleSegment | null {
  const {
    fixes, startIndex, endIndex, cumulativeBearing,
    circleNumber, circlingSegmentIndex, previousCircles, tuning,
  } = params;
  const duration = (fixes[endIndex].time.getTime() - fixes[startIndex].time.getTime()) / 1000;
  if (duration <= 0) return null;

  const turnDirection: TurnDirection = cumulativeBearing > 0 ? 'right' : 'left';

  // Climb rate
  const climbRate = (fixAltitude(fixes[endIndex]) - fixAltitude(fixes[startIndex])) / duration;

  // Circle fit
  const fittedCircle = fitCircleLeastSquares(fixes, startIndex, endIndex);
  if (!fittedCircle) return null;

  // Quality: fraction of fix intervals with positive instantaneous vario
  let liftingCount = 0;
  let totalIntervals = 0;
  let maxClimb = -Infinity;
  let maxClimbFixIndex = startIndex;

  for (let i = startIndex; i < endIndex; i++) {
    const dt = (fixes[i + 1].time.getTime() - fixes[i].time.getTime()) / 1000;
    if (dt <= 0) continue;
    const vario = (fixAltitude(fixes[i + 1]) - fixAltitude(fixes[i])) / dt;
    totalIntervals++;
    if (vario > 0) liftingCount++;
    if (vario > maxClimb) {
      maxClimb = vario;
      maxClimbFixIndex = i;
    }
  }
  const quality = totalIntervals > 0 ? liftingCount / totalIntervals : 0;

  // Strongest lift bearing: from fitted center to max-climb fix
  const strongestLiftBearing = calculateBearing(
    fittedCircle.centerLat, fittedCircle.centerLon,
    fixes[maxClimbFixIndex].latitude, fixes[maxClimbFixIndex].longitude
  );

  // Wind from ground speed (per-circle)
  const windFromGroundSpeed = estimateWindFromGroundSpeed(
    fixes, startIndex, endIndex, tuning
  );

  // Wind from center drift (between consecutive circles in same segment)
  let windFromCenterDrift: WindEstimate | undefined;
  const prevCircle = findPreviousCircleInSegment(previousCircles, circlingSegmentIndex);
  if (prevCircle) {
    windFromCenterDrift = estimateWindFromCenterDrift({
      fixes,
      prevCircle,
      currentFit: fittedCircle,
      prevStartIndex: prevCircle.startIndex,
      prevEndIndex: prevCircle.endIndex,
      curStartIndex: startIndex,
      curEndIndex: endIndex,
      maxWindSpeed: tuning.maxWindSpeed,
    });
  }

  return {
    startIndex,
    endIndex,
    turnDirection,
    duration,
    climbRate,
    fittedCircle,
    quality,
    strongestLiftBearing,
    strongestLiftFixIndex: maxClimbFixIndex,
    windFromGroundSpeed,
    windFromCenterDrift,
    circleNumber,
    circlingSegmentIndex,
  };
}

/**
 * Find the previous circle in the same circling segment.
 */
function findPreviousCircleInSegment(
  circles: CircleSegment[],
  segmentIndex: number
): CircleSegment | undefined {
  for (let i = circles.length - 1; i >= 0; i--) {
    if (circles[i].circlingSegmentIndex === segmentIndex) {
      return circles[i];
    }
  }
  return undefined;
}

/**
 * Estimate wind from ground speed variation within a circle.
 * wind_speed = (GS_max - GS_min) / 2
 * wind_direction = track_at_GS_max + 180 (wind blows FROM the direction you were heading when fastest)
 */
function estimateWindFromGroundSpeed(
  fixes: IGCFix[],
  startIndex: number,
  endIndex: number,
  tuning: WindTuning = DEFAULT_WIND_TUNING
): WindEstimate | undefined {
  const { maxWindSpeed, minGroundSpeedVariation: minGSVariation } = tuning;
  let maxGS = -Infinity;
  let minGS = Infinity;
  let maxGSIndex = startIndex;

  for (let i = startIndex; i < endIndex; i++) {
    const dt = (fixes[i + 1].time.getTime() - fixes[i].time.getTime()) / 1000;
    if (dt <= 0) continue;
    const dist = ellipsoidDistance(
      fixes[i].latitude, fixes[i].longitude,
      fixes[i + 1].latitude, fixes[i + 1].longitude
    );
    const gs = dist / dt;
    if (gs > maxGS) {
      maxGS = gs;
      maxGSIndex = i;
    }
    if (gs < minGS) {
      minGS = gs;
    }
  }

  if (maxGS === -Infinity || minGS === Infinity) return undefined;

  const variation = maxGS - minGS;
  if (variation < minGSVariation) return undefined; // Too little variation to be meaningful

  const speed = variation / 2;
  if (speed > maxWindSpeed) return undefined; // Reject unreasonable wind speeds

  // Track bearing at max ground speed point
  const trackBearing = calculateBearing(
    fixes[maxGSIndex].latitude, fixes[maxGSIndex].longitude,
    fixes[maxGSIndex + 1].latitude, fixes[maxGSIndex + 1].longitude
  );

  // Wind direction is FROM: track_at_max_GS + 180
  let direction = normalizeBearingDelta(trackBearing + 180);
  // Convert to 0-360 range
  if (direction < 0) direction += 360;

  return { speed, direction, method: 'ground_speed' };
}

/**
 * Estimate wind from drift between consecutive circle centers.
 */
/** Inputs for {@link estimateWindFromCenterDrift}. */
interface CenterDriftParams {
  fixes: IGCFix[];
  prevCircle: CircleSegment;
  currentFit: FittedCircle;
  prevStartIndex: number;
  prevEndIndex: number;
  curStartIndex: number;
  curEndIndex: number;
  maxWindSpeed: number;
}

function estimateWindFromCenterDrift(params: CenterDriftParams): WindEstimate | undefined {
  const {
    fixes, prevCircle, currentFit,
    prevStartIndex, prevEndIndex, curStartIndex, curEndIndex, maxWindSpeed,
  } = params;
  const prevFit = prevCircle.fittedCircle;

  // Time between circle midpoints
  const prevMidTime = (fixes[prevStartIndex].time.getTime() + fixes[prevEndIndex].time.getTime()) / 2;
  const curMidTime = (fixes[curStartIndex].time.getTime() + fixes[curEndIndex].time.getTime()) / 2;
  const dt = (curMidTime - prevMidTime) / 1000;
  if (dt <= 0) return undefined;

  // Drift in meters
  const dLat = (currentFit.centerLat - prevFit.centerLat) * METERS_PER_DEGREE_LAT;
  const dLon = (currentFit.centerLon - prevFit.centerLon) *
    METERS_PER_DEGREE_LAT * Math.cos(((currentFit.centerLat + prevFit.centerLat) / 2) * Math.PI / 180);

  const driftDist = Math.sqrt(dLat * dLat + dLon * dLon);
  const speed = driftDist / dt;

  if (speed > maxWindSpeed) return undefined; // Reject unreasonable

  // Direction wind is blowing TO (atan2 gives angle from north).
  // Left as-is rather than folded into geo.ts's bearingFromComponents(): that
  // helper's `+ 360) % 360` rounds differently, so the swap would shift stored
  // wind directions by ~1e-13° for no reader's benefit.
  const dirTo = Math.atan2(dLon, dLat) * 180 / Math.PI;
  // Convert to FROM direction
  let direction = normalizeBearingDelta(dirTo + 180);
  if (direction < 0) direction += 360;

  return { speed, direction, method: 'center_drift' };
}

// --- Main export ---

/**
 * Detect circles in a flight track.
 *
 * @param fixes - Array of IGC fixes
 * @param options - Detection parameters; unset fields fall back to CIRCLE_DEFAULTS
 * @returns Detection result with circling segments, individual circles, and bearing rates
 */
export function detectCircles(
  fixes: IGCFix[],
  options?: Partial<CircleThresholds>
): CircleDetectionResult {
  const lookbackSeconds = options?.lookbackSeconds ?? CIRCLE_DEFAULTS.lookbackSeconds;
  const minTurnRate = options?.minTurnRate ?? CIRCLE_DEFAULTS.minTurnRate;
  const t1Seconds = options?.t1Seconds ?? CIRCLE_DEFAULTS.t1Seconds;
  const t2Seconds = options?.t2Seconds ?? CIRCLE_DEFAULTS.t2Seconds;
  const minFixesPerCircle = options?.minFixesPerCircle ?? CIRCLE_DEFAULTS.minFixesPerCircle;
  const maxBearingRateOpt = options?.maxBearingRate ?? CIRCLE_DEFAULTS.maxBearingRate;
  const tuning: WindTuning = {
    maxWindSpeed: options?.maxReasonableWindSpeed ?? CIRCLE_DEFAULTS.maxReasonableWindSpeed,
    minGroundSpeedVariation: options?.minGroundSpeedVariation ?? CIRCLE_DEFAULTS.minGroundSpeedVariation,
  };

  // Step 1: Compute bearing rates, from bearings computed once per track
  const bearings = computeSegmentBearings(fixes);
  const bearingRates = computeBearingRates(fixes, lookbackSeconds, maxBearingRateOpt, bearings);

  // Step 2: Detect circling segments
  const circlingSegments = detectCirclingSegments(
    fixes, bearingRates, { minTurnRate, t1Seconds, t2Seconds }
  );

  // Step 3 & 4: Extract circles with per-circle metrics
  const circles = extractCircles(fixes, bearings, circlingSegments, minFixesPerCircle, tuning);

  return { circlingSegments, circles, bearingRates };
}
