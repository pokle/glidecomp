/**
 * Centralized Geographic Math Module
 *
 * All distance and destination calculations use the WGS84 ellipsoid:
 * Vincenty inverse for distance (S7F 2026 §7.1.4/§7.1.5 — Vincenty 1975 is
 * one of the spec's three sanctioned InverseGeodesic algorithms, and §7.1.5
 * requires scoring software to measure distances with InverseGeodesic) and
 * Vincenty direct for forward. Bearing and bounding box still use Turf.js
 * (spherical, sufficient accuracy for display).
 *
 * Note: Turf.js uses [longitude, latitude] (GeoJSON standard) while this codebase
 * uses (latitude, longitude). These wrapper functions handle the coordinate swap.
 */

import { bbox } from '@turf/bbox';
import { point, lineString } from '@turf/helpers';

// WGS84 ellipsoid constants
const WGS84_A = 6378137.0; // semi-major axis (meters)
const WGS84_B = 6356752.314245; // semi-minor axis (meters)
const WGS84_F = 1 / 298.257223563; // flattening

// Define minimal interface to avoid circular dependency with igc-parser
interface LatLonPoint {
  latitude: number;
  longitude: number;
}

/**
 * Andoyer-Lambert inverse distance — the pre-2026 engine formula, kept ONLY
 * as the fallback for the vanishingly rare Vincenty non-convergence case
 * (near-antipodal points, impossible at competition-task scale). Matches
 * Vincenty to within ~2 ppm.
 */
function andoyerFallback(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad, phi2 = lat2 * toRad;
  const dLambda = (lon2 - lon1) * toRad;
  const F = (phi1 + phi2) / 2, G = (phi1 - phi2) / 2;
  const sinG = Math.sin(G), cosG = Math.cos(G);
  const sinF = Math.sin(F), cosF = Math.cos(F);
  const sinHL = Math.sin(dLambda / 2), cosHL = Math.cos(dLambda / 2);
  const S = sinG * sinG * cosHL * cosHL + cosF * cosF * sinHL * sinHL;
  const C = cosG * cosG * cosHL * cosHL + sinF * sinF * sinHL * sinHL;
  if (S === 0 || C === 0) return 0;
  const omega = Math.atan(Math.sqrt(S / C));
  const R = Math.sqrt(S * C) / omega;
  const D = 2 * omega * WGS84_A;
  const H1 = (3 * R - 1) / (2 * C);
  const H2 = (3 * R + 1) / (2 * S);
  return D * (1 + WGS84_F * (H1 * sinF * sinF * cosG * cosG - H2 * cosF * cosF * sinG * sinG));
}

/**
 * Distance between two coordinates on the WGS84 ellipsoid — the S7F 2026
 * §7.1.5 EllipsoidDistance, implemented with the Vincenty (1975) inverse
 * solution (§7.1.4 sanctions Karney, Thomas and Vincenty; all agree to
 * ±1 mm). This is the engine's ONE inverse-distance function: §7.1.5
 * requires scoring software to measure every distance with InverseGeodesic,
 * so there is deliberately no cheaper alternative to reach for.
 *
 * Vincenty's inverse iteration can fail to converge for near-antipodal
 * points; at task scale that cannot occur, but the guard falls back to
 * Andoyer-Lambert (~2 ppm of Vincenty) rather than return garbage.
 *
 * KEEP IN SYNC: the iteration below is duplicated in {@link inverseGeodesic}
 * (which additionally returns the azimuth); a change here must be mirrored
 * there. The parity test in tests/geo-math.test.ts pins the two functions to
 * exactly equal distances.
 *
 * @param lat1 - Latitude of first point (degrees)
 * @param lon1 - Longitude of first point (degrees)
 * @param lat2 - Latitude of second point (degrees)
 * @param lon2 - Longitude of second point (degrees)
 * @returns Distance in meters
 */
export function ellipsoidDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const toRad = Math.PI / 180;
  const L = (lon2 - lon1) * toRad;
  const tanU1 = (1 - WGS84_F) * Math.tan(lat1 * toRad);
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;
  const tanU2 = (1 - WGS84_F) * Math.tan(lat2 * toRad);
  const cosU2 = 1 / Math.sqrt(1 + tanU2 * tanU2);
  const sinU2 = tanU2 * cosU2;

  let lambda = L;
  let sinLambda: number, cosLambda: number;
  let sinSigma = 0, cosSigma = 0, sigma = 0;
  let cosSqAlpha = 0, cos2SigmaM = 0;
  let lambdaP: number;
  let iterLimit = 100;

  do {
    sinLambda = Math.sin(lambda);
    cosLambda = Math.cos(lambda);
    const a = cosU2 * sinLambda;
    const b = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda;
    sinSigma = Math.sqrt(a * a + b * b);
    if (sinSigma === 0) return 0; // coincident points
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    // Equatorial line: cosSqAlpha = 0 makes cos2SigmaM indeterminate; the
    // standard treatment sets it to 0 (σm at the equator).
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    lambdaP = lambda;
    lambda =
      L +
      (1 - C) * WGS84_F * sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  } while (Math.abs(lambda - lambdaP) > 1e-12 && --iterLimit > 0);

  if (iterLimit === 0) return andoyerFallback(lat1, lon1, lat2, lon2);

  const uSq = (cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    B * sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  return WGS84_B * A * (sigma - deltaSigma);
}

/**
 * A point on the surface of the WGS84 ellipsoid, as Earth-centred,
 * Earth-fixed Cartesian coordinates (metres). Only {@link chordLowerBound}
 * reads these.
 */
export interface EcefPoint {
  x: number;
  y: number;
  z: number;
}

/** The ECEF position of a point on the WGS84 ellipsoid (height 0). */
export function ecefOnEllipsoid(lat: number, lon: number): EcefPoint {
  const toRad = Math.PI / 180;
  const e2 = WGS84_F * (2 - WGS84_F);
  const sinPhi = Math.sin(lat * toRad);
  const cosPhi = Math.cos(lat * toRad);
  const n = WGS84_A / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  return {
    x: n * cosPhi * Math.cos(lon * toRad),
    y: n * cosPhi * Math.sin(lon * toRad),
    z: n * (1 - e2) * sinPhi,
  };
}

/**
 * The straight-line chord between two surface points: a cheap LOWER BOUND
 * on {@link ellipsoidDistance}, never a measurement. No path along the
 * surface, the geodesic included, is shorter than the straight line through
 * the ellipsoid, so a chord longer than some distance proves the geodesic
 * is too.
 *
 * It exists so a hot loop can skip a Vincenty call it can prove would not
 * change a decision (the best-progress search's Lipschitz prune). It must
 * not stand in for a distance: §7.1.5 requires every scored distance to be
 * an InverseGeodesic.
 */
export function chordLowerBound(a: EcefPoint, b: EcefPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * The S7F 2026 §7.1.4 InverseGeodesic: distance AND initial azimuth between
 * two points on the WGS84 ellipsoid, by the Vincenty (1975) inverse solution.
 *
 * This is {@link ellipsoidDistance}'s sibling for the callers that need the
 * direction as well — §7.1.7 ProjectionCorrection places a corrected point by
 * walking a control zone's radius along this azimuth, so the azimuth must be
 * the geodesic one (a spherical bearing is off by the meridian convergence,
 * metres of lateral drift at cylinder scale). The two functions deliberately
 * share nothing at runtime: ellipsoidDistance is the engine's hottest loop
 * and stays allocation-free, while this one returns a small object.
 *
 * Falls back to Andoyer-Lambert distance and the spherical bearing on the
 * (near-antipodal, impossible at task scale) non-convergence case.
 *
 * KEEP IN SYNC: the iteration below duplicates {@link ellipsoidDistance}'s;
 * a change here must be mirrored there. The parity test in
 * tests/geo-math.test.ts pins the two functions to exactly equal distances.
 *
 * @returns `distance` in metres and `azimuth` in radians clockwise from
 *   north, at the first point.
 */
export function inverseGeodesic(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): { distance: number; azimuth: number } {
  if (lat1 === lat2 && lon1 === lon2) return { distance: 0, azimuth: 0 };
  const toRad = Math.PI / 180;
  const L = (lon2 - lon1) * toRad;
  const tanU1 = (1 - WGS84_F) * Math.tan(lat1 * toRad);
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;
  const tanU2 = (1 - WGS84_F) * Math.tan(lat2 * toRad);
  const cosU2 = 1 / Math.sqrt(1 + tanU2 * tanU2);
  const sinU2 = tanU2 * cosU2;

  let lambda = L;
  let sinLambda = 0, cosLambda = 0;
  let sinSigma = 0, cosSigma = 0, sigma = 0;
  let cosSqAlpha = 0, cos2SigmaM = 0;
  let lambdaP: number;
  let iterLimit = 100;

  do {
    sinLambda = Math.sin(lambda);
    cosLambda = Math.cos(lambda);
    const a = cosU2 * sinLambda;
    const b = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda;
    sinSigma = Math.sqrt(a * a + b * b);
    if (sinSigma === 0) return { distance: 0, azimuth: 0 }; // coincident
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    lambdaP = lambda;
    lambda =
      L +
      (1 - C) * WGS84_F * sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  } while (Math.abs(lambda - lambdaP) > 1e-12 && --iterLimit > 0);

  if (iterLimit === 0) {
    return {
      distance: andoyerFallback(lat1, lon1, lat2, lon2),
      azimuth: calculateBearingRadians(lat1, lon1, lat2, lon2),
    };
  }

  const uSq = (cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    B * sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  const azimuth = Math.atan2(
    cosU2 * sinLambda,
    cosU1 * sinU2 - sinU1 * cosU2 * cosLambda
  );
  return { distance: WGS84_B * A * (sigma - deltaSigma), azimuth };
}

/**
 * Calculate bearing from point 1 to point 2 in degrees.
 *
 * Direct spherical formula (allocation-free), no longer via Turf.js:
 * φ1, φ2 = lat1, lat2 in radians; Δλ = (lon2 - lon1) in radians;
 * y = sin(Δλ) * cos(φ2); x = cos(φ1) * sin(φ2) - sin(φ1) * cos(φ2) * cos(Δλ);
 * bearing = atan2(y, x) in degrees, in [-180, 180] (due south is 180).
 *
 * The same formula as Turf's `bearing()`, without its two `point()`
 * allocations per call. Results agree with Turf to within about 1e-7°; they
 * differ only in rounding, because Δλ is taken in degrees before conversion.
 *
 * @param lat1 - Latitude of start point (degrees)
 * @param lon1 - Longitude of start point (degrees)
 * @param lat2 - Latitude of end point (degrees)
 * @param lon2 - Longitude of end point (degrees)
 * @returns Bearing in degrees, between -180 and 180 (positive clockwise from north)
 */
export function calculateBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const deltaLambda = (lon2 - lon1) * toRad;
  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/**
 * Compass bearing of a vector already expressed in local east/north metres.
 *
 * The sibling of {@link calculateBearing} for the components case: a drift, a
 * slope or a wind vector projected into a tangent frame (see
 * {@link localEastNorth}) rather than a pair of coordinates.
 *
 * @param east - East component (+E)
 * @param north - North component (+N)
 * @returns Bearing in degrees, in [0, 360) clockwise from north
 */
export function bearingFromComponents(east: number, north: number): number {
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}

/**
 * Calculate bearing from point 1 to point 2 in radians.
 * Used by goal-line.ts (line orientation) and by inverseGeodesic's
 * non-convergence fallback.
 *
 * @param lat1 - Latitude of start point (degrees)
 * @param lon1 - Longitude of start point (degrees)
 * @param lat2 - Latitude of end point (degrees)
 * @param lon2 - Longitude of end point (degrees)
 * @returns Bearing in radians
 */
export function calculateBearingRadians(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const bearingDegrees = calculateBearing(lat1, lon1, lat2, lon2);
  return bearingDegrees * Math.PI / 180;
}

/**
 * Calculate a destination point given distance and bearing from start point.
 *
 * Uses the Vincenty direct formula on the WGS84 ellipsoid.
 *
 * @param lat - Starting latitude in degrees
 * @param lon - Starting longitude in degrees
 * @param distanceMeters - Distance in meters
 * @param bearingRadians - Bearing in radians (clockwise from north)
 * @returns Destination point {lat, lon} in degrees
 */
export function destinationPoint(
  lat: number,
  lon: number,
  distanceMeters: number,
  bearingRadians: number
): { lat: number; lon: number } {
  if (distanceMeters === 0) return { lat, lon };

  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const phi1 = lat * toRad;
  const alpha1 = bearingRadians;
  const s = distanceMeters;

  const sinAlpha1 = Math.sin(alpha1);
  const cosAlpha1 = Math.cos(alpha1);

  const tanU1 = (1 - WGS84_F) * Math.tan(phi1);
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;

  const sigma1 = Math.atan2(tanU1, cosAlpha1);
  const sinAlpha = cosU1 * sinAlpha1;
  const cosSqAlpha = 1 - sinAlpha * sinAlpha;
  const uSq = cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B) / (WGS84_B * WGS84_B);
  const A = 1 + uSq / 16384 * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = uSq / 1024 * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));

  let sigma = s / (WGS84_B * A);
  let sigmaP: number;
  let sinSigma: number, cosSigma: number, cos2SigmaM: number;
  let iterLimit = 100;

  do {
    cos2SigmaM = Math.cos(2 * sigma1 + sigma);
    sinSigma = Math.sin(sigma);
    cosSigma = Math.cos(sigma);
    const deltaSigma = B * sinSigma * (cos2SigmaM + B / 4 * (
      cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
      B / 6 * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)
    ));
    sigmaP = sigma;
    sigma = s / (WGS84_B * A) + deltaSigma;
  } while (Math.abs(sigma - sigmaP) > 1e-12 && --iterLimit > 0);

  sinSigma = Math.sin(sigma);
  cosSigma = Math.cos(sigma);
  cos2SigmaM = Math.cos(2 * sigma1 + sigma);

  const tmp = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
  const phi2 = Math.atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1,
    (1 - WGS84_F) * Math.sqrt(sinAlpha * sinAlpha + tmp * tmp)
  );
  const lambda = Math.atan2(
    sinSigma * sinAlpha1,
    cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1
  );
  const C = WGS84_F / 16 * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
  const L = lambda - (1 - C) * WGS84_F * sinAlpha * (
    sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM))
  );

  return {
    lat: phi2 * toDeg,
    lon: lon + L * toDeg,
  };
}

/**
 * Get bounding box for a set of points with latitude/longitude.
 *
 * @param fixes - Array of points with latitude and longitude properties
 * @returns Bounding box {minLat, maxLat, minLon, maxLon}
 */
export function getBoundingBox(fixes: LatLonPoint[]): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
} {
  if (fixes.length === 0) {
    return { minLat: 0, maxLat: 0, minLon: 0, maxLon: 0 };
  }

  // Create a lineString from the fixes (Turf uses [lon, lat])
  const coordinates = fixes.map(fix => [fix.longitude, fix.latitude]);

  // For a single point, we can't create a lineString
  if (coordinates.length === 1) {
    return {
      minLat: fixes[0].latitude,
      maxLat: fixes[0].latitude,
      minLon: fixes[0].longitude,
      maxLon: fixes[0].longitude,
    };
  }

  const line = lineString(coordinates);
  const [minLon, minLat, maxLon, maxLat] = bbox(line);

  return { minLat, maxLat, minLon, maxLon };
}

/**
 * Sum distances over consecutive fixes in a slice.
 *
 * @param fixes - Array of IGC fixes (must have latitude/longitude)
 * @param startIndex - First index in the range (inclusive, default 0)
 * @param endIndex - Last index in the range (inclusive, default fixes.length - 1)
 * @returns Total track distance in meters
 */
export function calculateTrackDistance(
  fixes: LatLonPoint[],
  startIndex = 0,
  endIndex = fixes.length - 1
): number {
  let total = 0;
  for (let i = startIndex; i < endIndex; i++) {
    total += ellipsoidDistance(
      fixes[i].latitude, fixes[i].longitude,
      fixes[i + 1].latitude, fixes[i + 1].longitude
    );
  }
  return total;
}

/**
 * Metres per degree of latitude and of longitude at a given latitude, from the
 * WGS84 series expansion. Good to sub-metre over a competition-task area.
 *
 * This is the ONE spelling of the formula in the engine: {@link localEastNorth},
 * the track packer's ENU projection and the thermal-shape inverse all read it
 * from here.
 *
 * @param lat - Latitude in degrees
 * @returns `mPerDegLat` and `mPerDegLon` at that latitude
 */
export function metresPerDegree(lat: number): { mPerDegLat: number; mPerDegLon: number } {
  const latRad = (lat * Math.PI) / 180;
  const mPerDegLat =
    111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  const mPerDegLon =
    111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad) +
    0.118 * Math.cos(5 * latRad);
  return { mPerDegLat, mPerDegLon };
}

/**
 * Project a point into a local east/north tangent frame around a reference
 * point, in metres. Uses an equirectangular approximation with
 * {@link metresPerDegree} at the reference latitude — sub-metre accurate
 * within a few kilometres of the reference. Intended for local intersection
 * tests (e.g. a track segment against a goal line), NOT for long-range
 * distances — use {@link ellipsoidDistance} for those.
 *
 * @param refLat - Reference (origin) latitude in degrees
 * @param refLon - Reference (origin) longitude in degrees
 * @param lat - Latitude of the point to project (degrees)
 * @param lon - Longitude of the point to project (degrees)
 * @returns Offsets from the reference in metres: `east` (+E) and `north` (+N)
 */
export function localEastNorth(
  refLat: number,
  refLon: number,
  lat: number,
  lon: number
): { east: number; north: number } {
  const { mPerDegLat, mPerDegLon } = metresPerDegree(refLat);
  return {
    east: (lon - refLon) * mPerDegLon,
    north: (lat - refLat) * mPerDegLat,
  };
}

/**
 * Where a point falls against the segment a→b: how far along it the
 * perpendicular foot lands, and how far off the line the point is.
 *
 * Planar, in a {@link localEastNorth} frame centred on the point itself, so
 * the offset — the number a caller compares against a limit — is measured
 * where the frame is most accurate. Over a long leg (tens of km) the frame's
 * distortion grows towards the far end; that is fine for describing where
 * something is, NOT for scoring — use {@link ellipsoidDistance} there.
 *
 * @returns `fraction` 0 at a, 1 at b (outside [0, 1] when the foot lies
 *   beyond an end; 0 for a zero-length segment); `offsetMeters` from the
 *   point to its foot on the infinite line; `lengthMeters` of the segment.
 */
export function projectOntoSegment(
  lat: number,
  lon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number
): { fraction: number; offsetMeters: number; lengthMeters: number } {
  const a = localEastNorth(lat, lon, aLat, aLon);
  const b = localEastNorth(lat, lon, bLat, bLon);
  const dx = b.east - a.east;
  const dy = b.north - a.north;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) {
    return { fraction: 0, offsetMeters: Math.hypot(a.east, a.north), lengthMeters: 0 };
  }
  // The point is the frame's origin, so p − a = −a.
  const fraction = -(a.east * dx + a.north * dy) / len2;
  const footE = a.east + fraction * dx;
  const footN = a.north + fraction * dy;
  return { fraction, offsetMeters: Math.hypot(footE, footN), lengthMeters: Math.sqrt(len2) };
}

/**
 * Check if a point is inside a cylinder.
 *
 * @param lat - Latitude of point to check
 * @param lon - Longitude of point to check
 * @param centerLat - Latitude of cylinder center
 * @param centerLon - Longitude of cylinder center
 * @param radius - Cylinder radius in meters
 * @returns true if point is inside or on the cylinder boundary
 */
export function isInsideCylinder(
  lat: number,
  lon: number,
  centerLat: number,
  centerLon: number,
  radius: number
): boolean {
  const dist = ellipsoidDistance(lat, lon, centerLat, centerLon);
  return dist <= radius;
}

/**
 * Generate points forming a circle around a center point.
 * Useful for rendering cylinders/circles on maps.
 *
 * @param centerLat - Latitude of circle center (degrees)
 * @param centerLon - Longitude of circle center (degrees)
 * @param radiusMeters - Circle radius in meters
 * @param numPoints - Number of points to generate (default 64)
 * @returns Array of {lat, lon} points forming the circle, closed (first point repeated at end)
 */
export function getCirclePoints(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  numPoints = 64
): Array<{ lat: number; lon: number }> {
  const points: Array<{ lat: number; lon: number }> = [];

  for (let i = 0; i <= numPoints; i++) {
    const angle = (i / numPoints) * 2 * Math.PI;
    const dest = destinationPoint(centerLat, centerLon, radiusMeters, angle);
    points.push(dest);
  }

  return points;
}
