/**
 * Flight Event Detector
 *
 * Analyzes IGC track data to detect meaningful flight events such as:
 * - Thermal entry/exit
 * - Glide segments
 * - Turnpoint cylinder crossings
 * - Start/goal crossing
 * - Max altitude, max climb rate, etc.
 */

import { IGCFix, fixAltitude } from './igc-parser';
import { XCTask, getEffectiveSSSIndex, getEffectiveESSIndex, getGoalIndex } from './xctsk-parser';
import { resolveTurnpointSequence } from './turnpoint-sequence';
import { detectCircles, type CircleSegment } from './circle-detector';
import { resolveThresholds, type DetectionThresholds, type PartialThresholds } from './thresholds';
import { detectTakeoffLandingIndices, takeoffLandingToEvents } from './takeoff-landing-detector';
import { detectThermals, detectGlides, thermalToEvents, glideToEvents } from './flight-phase-detectors';
import {
  glideDataFromSegment,
  climbDataFromSegment,
  type ClimbData,
  type FlightSegments,
  type GlideData,
} from './segment-extractors';
import type { FlightEvent, FlightEventType } from './event-types';

// The flight-event type vocabulary lives in event-types.ts (dependency-free so
// circle-detector can share TrackSegment without an import cycle). Re-exported
// here so the public API and existing deep imports of ./event-detector are
// unchanged.
export type {
  FlightEventType,
  TrackSegment,
  ThermalEventDetails,
  GlideEventDetails,
  FixIndexDetails,
  TurnpointCrossingDetails,
  TurnpointReachingDetails,
  CircleEventDetails,
  EventDetails,
  FlightEvent,
  ThermalSegment,
  GlideSegment,
} from './event-types';

/**
 * Calculate vertical speed between two fixes (m/s)
 */
function calculateVario(fix1: IGCFix, fix2: IGCFix): number {
  const timeDiff = (fix2.time - fix1.time) / 1000;
  if (timeDiff <= 0) return 0;

  const altDiff = fixAltitude(fix2) - fixAltitude(fix1);
  return altDiff / timeDiff;
}

/**
 * Detect turnpoint cylinder crossings and scored reachings.
 *
 * Uses the turnpoint-sequence module for interpolated crossings and
 * CIVL GAP sequence resolution, then converts both into FlightEvents:
 * - Crossing events: every raw boundary transition (turnpoint_entry,
 *   turnpoint_exit, start_crossing, goal_crossing)
 * - Reaching events: the scored crossings selected by the algorithm
 *   (start_reaching, turnpoint_reaching, ess_reaching, goal_reaching)
 */
function detectTurnpointEvents(
  fixes: IGCFix[],
  task: XCTask,
  indexOffset: number
): FlightEvent[] {
  const events: FlightEvent[] = [];
  const result = resolveTurnpointSequence(task, fixes);

  // Effective indices so a task missing its SSS/ESS types (start/speed-
  // section fallbacks) still labels start and ESS events consistently.
  const sssIdx = getEffectiveSSSIndex(task);
  const essIdx = getEffectiveESSIndex(task);
  const goalIdx = getGoalIndex(task);

  // --- Raw crossings → crossing events ---
  for (const crossing of result.crossings) {
    const tp = task.turnpoints[crossing.taskIndex];

    let eventType: FlightEventType;
    if (crossing.direction === 'exit') {
      eventType = 'turnpoint_exit';
    } else if (crossing.taskIndex === sssIdx) {
      eventType = 'start_crossing';
    } else if (crossing.taskIndex === goalIdx) {
      eventType = 'goal_crossing';
    } else {
      eventType = 'turnpoint_entry';
    }

    events.push({
      // The id keeps the slice-relative index: existing ids are asserted in
      // tests and referenced by consumers, so only details.fixIndex carries
      // the offset back into the original fixes array.
      id: `tp-${crossing.direction}-${crossing.taskIndex}-${crossing.fixIndex}`,
      type: eventType,
      time: crossing.time,
      latitude: crossing.latitude,
      longitude: crossing.longitude,
      altitude: crossing.altitude,
      description: `${crossing.direction === 'enter' ? 'Entered' : 'Exited'} ${tp.waypoint.name} (${tp.type})`,
      details: {
        fixIndex: crossing.fixIndex + indexOffset,
        turnpointIndex: crossing.taskIndex,
        turnpointName: tp.waypoint.name,
        radius: tp.radius,
        direction: crossing.direction,
        distanceToCenter: crossing.distanceToCenter,
      },
    });
  }

  // --- Scored reachings → reaching events ---
  for (const reaching of result.sequence) {
    const tp = task.turnpoints[reaching.taskIndex];

    let eventType: FlightEventType;
    let description: string;

    if (reaching.taskIndex === sssIdx) {
      eventType = 'start_reaching';
      description = `Start: ${tp.waypoint.name}`;
      if (reaching.candidateCount > 1) {
        description += ` (selected from ${reaching.candidateCount} crossings — last before next TP)`;
      }
    } else if (reaching.taskIndex === goalIdx) {
      eventType = 'goal_reaching';
      description = `Goal: ${tp.waypoint.name}`;
    } else if (reaching.taskIndex === essIdx) {
      eventType = 'ess_reaching';
      description = `ESS: ${tp.waypoint.name}`;
      if (reaching.candidateCount > 1) {
        description += ` (selected from ${reaching.candidateCount} crossings — first crossing)`;
      }
    } else {
      eventType = 'turnpoint_reaching';
      description = `Reached ${tp.waypoint.name}`;
      if (reaching.candidateCount > 1) {
        description += ` (selected from ${reaching.candidateCount} crossings — first after previous TP)`;
      }
    }

    events.push({
      id: `tp-reaching-${reaching.taskIndex}`,
      type: eventType,
      time: reaching.time,
      latitude: reaching.latitude,
      longitude: reaching.longitude,
      altitude: reaching.altitude,
      description,
      details: {
        fixIndex: reaching.fixIndex + indexOffset,
        turnpointIndex: reaching.taskIndex,
        turnpointName: tp.waypoint.name,
        selectionReason: reaching.selectionReason,
        candidateCount: reaching.candidateCount,
        madeGoal: result.madeGoal,
        flownDistance: result.flownDistance,
        taskDistance: result.taskDistance,
        speedSectionTime: result.speedSectionTime,
      },
    });
  }

  return events;
}

/**
 * Detect altitude extremes. The detector runs on the takeoff slice, so
 * `indexOffset` shifts each fixIndex back into the original fixes array.
 */
function detectAltitudeExtremes(fixes: IGCFix[], indexOffset: number): FlightEvent[] {
  const events: FlightEvent[] = [];

  if (fixes.length === 0) return events;

  let maxAlt = fixAltitude(fixes[0]);
  let minAlt = fixAltitude(fixes[0]);
  let maxAltIdx = 0;
  let minAltIdx = 0;

  for (let i = 1; i < fixes.length; i++) {
    if (fixAltitude(fixes[i]) > maxAlt) {
      maxAlt = fixAltitude(fixes[i]);
      maxAltIdx = i;
    }
    if (fixAltitude(fixes[i]) < minAlt) {
      minAlt = fixAltitude(fixes[i]);
      minAltIdx = i;
    }
  }

  events.push({
    id: 'max-altitude',
    type: 'max_altitude',
    time: new Date(fixes[maxAltIdx].time),
    latitude: fixes[maxAltIdx].latitude,
    longitude: fixes[maxAltIdx].longitude,
    altitude: maxAlt,
    description: `Max altitude: ${maxAlt.toFixed(0)}m`,
    details: { fixIndex: maxAltIdx + indexOffset },
  });

  events.push({
    id: 'min-altitude',
    type: 'min_altitude',
    time: new Date(fixes[minAltIdx].time),
    latitude: fixes[minAltIdx].latitude,
    longitude: fixes[minAltIdx].longitude,
    altitude: minAlt,
    description: `Min altitude: ${minAlt.toFixed(0)}m`,
    details: { fixIndex: minAltIdx + indexOffset },
  });

  return events;
}

/**
 * Detect max climb and sink rates. As with detectAltitudeExtremes,
 * `indexOffset` shifts fixIndex back into the original fixes array.
 */
function detectVarioExtremes(
  fixes: IGCFix[],
  thresholds: DetectionThresholds,
  indexOffset: number
): FlightEvent[] {
  const events: FlightEvent[] = [];
  const windowSize = thresholds.vario.varioWindowSize;

  if (fixes.length < windowSize * 2) return events;

  let maxClimb = 0;
  let maxSink = 0;
  let maxClimbIdx = 0;
  let maxSinkIdx = 0;

  for (let i = windowSize; i < fixes.length; i++) {
    const vario = calculateVario(fixes[i - windowSize], fixes[i]);

    if (vario > maxClimb) {
      maxClimb = vario;
      maxClimbIdx = i;
    }
    if (vario < maxSink) {
      maxSink = vario;
      maxSinkIdx = i;
    }
  }

  if (maxClimb > thresholds.vario.minSignificantClimb) {
    events.push({
      id: 'max-climb',
      type: 'max_climb',
      time: new Date(fixes[maxClimbIdx].time),
      latitude: fixes[maxClimbIdx].latitude,
      longitude: fixes[maxClimbIdx].longitude,
      altitude: fixAltitude(fixes[maxClimbIdx]),
      description: `Max climb: +${maxClimb.toFixed(1)}m/s`,
      details: { fixIndex: maxClimbIdx + indexOffset, climbRate: maxClimb },
    });
  }

  if (maxSink < thresholds.vario.minSignificantSink) {
    events.push({
      id: 'max-sink',
      type: 'max_sink',
      time: new Date(fixes[maxSinkIdx].time),
      latitude: fixes[maxSinkIdx].latitude,
      longitude: fixes[maxSinkIdx].longitude,
      altitude: fixAltitude(fixes[maxSinkIdx]),
      description: `Max sink: ${maxSink.toFixed(1)}m/s`,
      details: { fixIndex: maxSinkIdx + indexOffset, sinkRate: maxSink },
    });
  }

  return events;
}

/** The `circle_complete` event for one detected 360° circle. */
function circleToEvent(
  circle: CircleSegment,
  indexOffset: number,
  fixes: IGCFix[],
): FlightEvent {
  const startIndex = circle.startIndex + indexOffset;
  const endIndex = circle.endIndex + indexOffset;
  const dir = circle.turnDirection === 'right' ? 'R' : 'L';
  const climbStr = circle.climbRate >= 0
    ? `+${circle.climbRate.toFixed(1)}`
    : circle.climbRate.toFixed(1);

  return {
    id: `circle-${startIndex}`,
    type: 'circle_complete',
    time: new Date(fixes[startIndex].time),
    latitude: circle.fittedCircle.centerLat,
    longitude: circle.fittedCircle.centerLon,
    altitude: fixAltitude(fixes[startIndex]),
    description: `Circle #${circle.circleNumber} (${dir}, ${climbStr}m/s, r=${Math.round(circle.fittedCircle.radiusMeters)}m)`,
    details: {
      turnDirection: circle.turnDirection,
      duration: circle.duration,
      climbRate: circle.climbRate,
      radius: circle.fittedCircle.radiusMeters,
      centerLat: circle.fittedCircle.centerLat,
      centerLon: circle.fittedCircle.centerLon,
      fitError: circle.fittedCircle.fitErrorRMS,
      quality: circle.quality,
      strongestLiftBearing: circle.strongestLiftBearing,
      circleNumber: circle.circleNumber,
      windSpeed: circle.windFromGroundSpeed?.speed,
      windDirection: circle.windFromGroundSpeed?.direction,
      driftWindSpeed: circle.windFromCenterDrift?.speed,
      driftWindDirection: circle.windFromCenterDrift?.direction,
    },
    segment: { startIndex, endIndex },
  };
}

/** Events plus the typed segment data they were built from. */
export interface FlightDetectionResult {
  events: FlightEvent[];
  segments: FlightSegments;
}

/**
 * Main function to detect all flight events.
 *
 * Returns the flattened, time-sorted event list alongside the typed
 * glide/climb segment data, built here while the detected segments still
 * exist — consumers must not re-pair start/end events to reconstruct them.
 */
export function detectFlight(
  fixes: IGCFix[],
  task?: XCTask,
  partialThresholds?: PartialThresholds
): FlightDetectionResult {
  const thresholds = resolveThresholds(partialThresholds);
  const allEvents: FlightEvent[] = [];
  const glideData: GlideData[] = [];
  const climbData: ClimbData[] = [];

  // IMPORTANT: Detect takeoff and landing FIRST
  // All other events should only be detected after takeoff
  const takeoffLanding = detectTakeoffLandingIndices(fixes, thresholds);
  allEvents.push(...takeoffLandingToEvents(fixes, takeoffLanding));

  // If no takeoff detected, we shouldn't detect flight events
  // (pilot might still be on the ground)
  if (!takeoffLanding.takeoff) {
    return { events: allEvents, segments: { glides: glideData, climbs: climbData } };
  }

  // The typed result carries the takeoff fix index directly. Looking it up
  // by timestamp would be unsafe — cheap GPS loggers stall and emit
  // consecutive fixes with identical timestamps, so findIndex can land on a
  // fix earlier than the real takeoff and leak pre-takeoff data downstream.
  const takeoffIndex = takeoffLanding.takeoff.fixIndex;

  // Analyse the airborne slice only: takeoff THROUGH landing, as
  // analysis/context.ts does. Running on to the end of the file analysed the
  // ground time and the retrieve drive — a 25-minute ground tail turned the
  // last glide into a 31-minute one at 12.9 km/h and added 68 phantom circles
  // on the ground (engine review 2026-10-20, 4.1). The landing is the last
  // sustained flight indication (it scans backward), so nothing airborne lies
  // past it. The detector does not promise landing > takeoff; when it is not,
  // the file runs to its end as before.
  const landingIndex = takeoffLanding.landing?.fixIndex;
  const endIndex =
    landingIndex !== undefined && landingIndex > takeoffIndex ? landingIndex + 1 : fixes.length;
  const flightFixes = fixes.slice(takeoffIndex, endIndex);
  const indexOffset = takeoffIndex; // To adjust indices back to original array

  // Detect thermals (only after takeoff)
  const thermals = detectThermals(flightFixes, thresholds);
  for (const thermal of thermals) {
    const [entryEvent, exitEvent] = thermalToEvents(thermal, indexOffset, fixes);
    allEvents.push(entryEvent, exitEvent);
    climbData.push(climbDataFromSegment(thermal, indexOffset, fixes, entryEvent));
  }

  // Detect glides (only after takeoff)
  const glides = detectGlides(flightFixes, thermals, thresholds);
  for (const glide of glides) {
    const [startEvent, endEvent] = glideToEvents(glide, indexOffset, fixes);
    allEvents.push(startEvent, endEvent);
    glideData.push(glideDataFromSegment(glide, indexOffset, fixes, startEvent));
  }

  // Detect altitude and vario extremes (only after takeoff). Each detector
  // takes indexOffset so fixIndex references the original fixes array.
  allEvents.push(...detectAltitudeExtremes(flightFixes, indexOffset));
  allEvents.push(...detectVarioExtremes(flightFixes, thresholds, indexOffset));

  // Detect turnpoint crossings and scored reachings if task is provided (only after takeoff)
  if (task) {
    allEvents.push(...detectTurnpointEvents(flightFixes, task, indexOffset));
  }

  // Detect circles (only after takeoff)
  const circleResult = detectCircles(flightFixes, thresholds.circle);
  for (const circle of circleResult.circles) {
    allEvents.push(circleToEvent(circle, indexOffset, fixes));
  }

  // Sort by time
  allEvents.sort((a, b) => a.time.getTime() - b.time.getTime());

  // Segment data keeps the sort orders the analysis lists present
  glideData.sort((a, b) => b.distance - a.distance);
  climbData.sort((a, b) => b.altitudeGain - a.altitudeGain);

  return { events: allEvents, segments: { glides: glideData, climbs: climbData } };
}

/** The flattened event list alone, for consumers with no use for segments. */
export function detectFlightEvents(
  fixes: IGCFix[],
  task?: XCTask,
  partialThresholds?: PartialThresholds
): FlightEvent[] {
  return detectFlight(fixes, task, partialThresholds).events;
}

/**
 * Filter events that are visible in a bounding box
 */
export function filterEventsByBounds(
  events: FlightEvent[],
  bounds: {
    north: number;
    south: number;
    east: number;
    west: number;
  }
): FlightEvent[] {
  return events.filter(event =>
    event.latitude >= bounds.south &&
    event.latitude <= bounds.north &&
    event.longitude >= bounds.west &&
    event.longitude <= bounds.east
  );
}

// getEventStyle has been moved to event-styles.ts
export { getEventStyle } from './event-styles';
