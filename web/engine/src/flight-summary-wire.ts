/**
 * A flight summary as it crosses the wire: what the upload routes answer with,
 * and what the submit form works out for itself BEFORE anything is sent, so a
 * pilot can see they chose yesterday's file while changing it is still free.
 *
 * One conversion for both, here, so the receipt after an upload and the
 * preview before it can never show the same flight two ways. Instants are
 * ISO-8601 strings to match `uploaded_at`; the engine works in epoch
 * milliseconds.
 *
 * Deliberately outside the scoring closure (web/scripts/scoring-fingerprint.ts):
 * it formats what `summariseFlight()` found and nothing here can move a score.
 * Import only its TYPES from a scoring root.
 */
import type { FlightSummary } from './flight-summary';

export interface FlightSummaryWire {
  flight_date: string | null;
  takeoff_at: string | null;
  landing_at: string | null;
  duration_seconds: number | null;
  first_fix_at: string | null;
  last_fix_at: string | null;
  track_length_m: number | null;
  track_length_airborne_only: boolean;
  max_altitude_m: number | null;
  max_altitude_above_takeoff_m: number | null;
  fix_count: number;
  median_fix_interval_seconds: number | null;
  header_pilot_name: string | null;
  header_glider_type: string | null;
  header_glider_id: string | null;
  header_competition_id: string | null;
}

const toIso = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

export function toFlightSummaryWire(summary: FlightSummary): FlightSummaryWire {
  return {
    flight_date: summary.flightDate,
    takeoff_at: toIso(summary.takeoffMs),
    landing_at: toIso(summary.landingMs),
    duration_seconds: summary.durationSeconds,
    first_fix_at: toIso(summary.firstFixMs),
    last_fix_at: toIso(summary.lastFixMs),
    track_length_m:
      summary.trackLengthMeters === null ? null : Math.round(summary.trackLengthMeters),
    track_length_airborne_only: summary.trackLengthIsAirborneOnly,
    max_altitude_m:
      summary.maxAltitudeMeters === null ? null : Math.round(summary.maxAltitudeMeters),
    max_altitude_above_takeoff_m:
      summary.maxAltitudeAboveTakeoffMeters === null
        ? null
        : Math.round(summary.maxAltitudeAboveTakeoffMeters),
    fix_count: summary.fixCount,
    median_fix_interval_seconds: summary.medianFixIntervalSeconds,
    header_pilot_name: summary.headerPilotName,
    header_glider_type: summary.headerGliderType,
    header_glider_id: summary.headerGliderId,
    header_competition_id: summary.headerCompetitionId,
  };
}
