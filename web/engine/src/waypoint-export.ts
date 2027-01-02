/**
 * Multi-format waypoint file serialization + XCTrack QR encoding (issue #312,
 * stage 2).
 *
 * The mirror image of ./waypoint-files: those parsers read whatever organisers
 * hand out, these writers hand the competition's shared waypoint set back to
 * pilots in the format their device wants — SeeYou .cup, GPX, KML, CompeGPS/
 * Garmin and OziExplorer .wpt, FS $FormatGEO/$FormatUTM and plain CSV — plus a
 * scannable XCTrack `XCTSK:` QR that most flight apps (Flyskyhy, XCTrack, …)
 * import directly.
 *
 * Like ./waypoint-files this module is deliberately OUTSIDE the scoring import
 * closure (see web/scripts/scoring-fingerprint.ts): it's pure number→string
 * formatting, so adding export formats never rolls the scoring-engine
 * generation. The only
 * geo maths it needs (lat/lon → UTM) lives in ./utm; never hand-roll it here.
 */
import type { WaypointFileRecord } from './waypoint-files';
import { latLonToUtm } from './utm';
import { DEFAULT_WAYPOINT_RADIUS_M } from './waypoints';

/** A downloadable waypoint file format. */
export interface WaypointExportFormat {
  /** Stable id used by the UI. */
  id: string;
  /** Human label, e.g. "SeeYou (.cup)". */
  label: string;
  /** File extension without the dot. */
  extension: string;
  /** MIME type for the download blob. */
  mimeType: string;
  /** Serialize a waypoint set to this format's text. */
  serialize: (waypoints: WaypointFileRecord[]) => string;
}

// ---------------------------------------------------------------------------
// Coordinate formatting helpers (all inverses of waypoint-files.ts parsers).
// ---------------------------------------------------------------------------

/** Signed decimal degrees, fixed to 6 dp (~0.1 m). */
function dec(value: number): string {
  return value.toFixed(6);
}

/** Absolute value + hemisphere letter, e.g. `latHemi(-36.18) === "S"`. */
function latHemi(lat: number): string {
  return lat < 0 ? 'S' : 'N';
}
function lonHemi(lon: number): string {
  return lon < 0 ? 'W' : 'E';
}

/**
 * Pack a coordinate as SeeYou/CUP `DDMM.mmm` (+ hemisphere): whole degrees
 * then decimal minutes, latitude padded to 2 degree digits and longitude to 3.
 */
function packDDM(value: number, degDigits: number, hemi: string): string {
  const abs = Math.abs(value);
  let deg = Math.floor(abs);
  let min = (abs - deg) * 60;
  // Guard against minutes rounding up to 60.000 (e.g. 36.9999999°).
  if (Number(min.toFixed(3)) >= 60) {
    min = 0;
    deg += 1;
  }
  const degStr = String(deg).padStart(degDigits, '0');
  const minStr = min.toFixed(3).padStart(6, '0'); // MM.mmm
  return `${degStr}${minStr}${hemi}`;
}

/** Degrees-minutes-seconds pieces for the FS $FormatGEO writer. */
function toDMS(value: number, degDigits: number): { d: string; m: string; s: string } {
  const abs = Math.abs(value);
  let deg = Math.floor(abs);
  let min = Math.floor((abs - deg) * 60);
  let sec = (abs - deg - min / 60) * 3600;
  // Guard against 60.00 rounding to the next unit.
  if (Number(sec.toFixed(2)) >= 60) {
    sec = 0;
    min += 1;
  }
  if (min >= 60) {
    min = 0;
    deg += 1;
  }
  return {
    d: String(deg).padStart(degDigits, '0'),
    m: String(min).padStart(2, '0'),
    s: sec.toFixed(2).padStart(5, '0'),
  };
}

/** Escape the five XML entities for GPX/KML text nodes. */
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Feet → metres, and OziExplorer's "no altitude recorded" sentinel. */
const FEET_TO_METRES = 0.3048;
const OZI_NO_ALTITUDE = -777;

/** Quote a CSV field if it contains a comma, quote or newline. */
function csvField(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * As {@link csvField}, but also guards against CSV/DDE formula injection: a
 * leading `=`/`+`/`-`/`@`/tab/CR is a formula trigger in Excel/Sheets, so it
 * is prefixed with `'` first — same rule as `csvEscape()` in
 * src/react/comp/csv.ts (SEC-28/SEC-43). Used only for the plain `.csv`
 * export below: that is the one format served as `text/csv`, so it is the
 * one a browser or OS actually hands to a spreadsheet app. The device
 * formats (SeeYou .cup, CompeGPS, OziExplorer, FS) are read literally by
 * flight-instrument software, where the same prefix would corrupt a
 * legitimate dash-leading waypoint code instead of protecting anyone.
 */
function csvFieldGuarded(s: string): string {
  return csvField(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
}

/**
 * Altitude as whole metres, with 0 standing in for an unknown one.
 *
 * For the formats whose elevation field is POSITIONAL — FS $FormatGEO and
 * $FormatUTM (the long name follows the number) and KML (the third value of
 * a coordinate triple) — there is no way to say "unknown", so 0 is the only
 * available answer. Every other writer here uses {@link altMetersOrBlank},
 * {@link altFeetOrSentinel} or omits the element, so the absence survives a
 * round-trip rather than becoming a waypoint at sea level.
 */
function altMeters(w: WaypointFileRecord): number {
  return Math.round(Number.isFinite(w.altitude) ? (w.altitude as number) : 0);
}

/** Known altitude in whole metres, or undefined when the record has none. */
function knownAltMeters(w: WaypointFileRecord): number | undefined {
  return Number.isFinite(w.altitude) ? Math.round(w.altitude as number) : undefined;
}

/**
 * Whole metres, or an EMPTY field when the altitude is unknown — for the
 * delimited formats whose elevation column may legitimately be blank (SeeYou
 * .cup, our own CSV). Both read back as undefined, so nothing is invented.
 */
function altMetersOrBlank(w: WaypointFileRecord): string {
  const m = knownAltMeters(w);
  return m === undefined ? '' : String(m);
}

/**
 * OziExplorer field 14 in FEET — the unit the format defines — or its -777
 * "no altitude recorded" sentinel when we have none. Writing metres here is
 * the bug that made every re-imported altitude 3.28x too high; see
 * parseWaypointsWPT in ./waypoint-files.
 */
function altFeetOrSentinel(w: WaypointFileRecord): string {
  const m = knownAltMeters(w);
  return m === undefined ? String(OZI_NO_ALTITUDE) : String(Math.round(m / FEET_TO_METRES));
}

/** Radius in metres, defaulting to 400 only when absent/non-finite (0 is kept). */
function radiusMeters(w: WaypointFileRecord): number {
  return Number.isFinite(w.radius) ? w.radius : DEFAULT_WAYPOINT_RADIUS_M;
}

/**
 * Collapse internal whitespace to `-` so an identifier survives as a single
 * token in the whitespace-delimited formats (CompeGPS/PCX5, FS GEO/UTM), where
 * a multi-word code — e.g. a swapped long name like "CORRY Airport" — would
 * otherwise be silently truncated to its first word by those readers.
 */
function singleToken(s: string): string {
  return s.trim().replace(/\s+/g, '-');
}

/** Replace commas with spaces for OziExplorer's unquoted comma-delimited fields. */
function noComma(s: string): string {
  return s.replace(/,/g, ' ');
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------

/** SeeYou `.cup` (the de-facto standard for XCSoar/LK8000/Flymaster/XCTrack). */
export function toSeeYouCup(waypoints: WaypointFileRecord[]): string {
  const lines = ['name,code,country,lat,lon,elev,style,rwdir,rwlen,freq,desc'];
  for (const w of waypoints) {
    const lat = packDDM(w.latitude, 2, latHemi(w.latitude));
    const lon = packDDM(w.longitude, 3, lonHemi(w.longitude));
    lines.push(
      [
        `"${(w.name || w.code).replace(/"/g, '""')}"`,
        csvField(w.code),
        '',
        lat,
        lon,
        // A blank elev column is legal and reads back as "unknown"; 0.0m
        // would read back as a waypoint at sea level.
        altMetersOrBlank(w) === '' ? '' : `${altMetersOrBlank(w)}.0m`,
        '1',
        '',
        '',
        '',
        '',
      ].join(',')
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** GPX 1.1 waypoint file (universal; phones, GpsDump, most desktop tools). */
export function toGPX(waypoints: WaypointFileRecord[]): string {
  const pts = waypoints
    .map((w) => {
      const ele = altMetersOrBlank(w);
      const parts = [
        `  <wpt lat="${dec(w.latitude)}" lon="${dec(w.longitude)}">`,
        // <ele> is optional in GPX 1.1 — leave it out rather than claim 0.
        ...(ele === '' ? [] : [`    <ele>${ele}</ele>`]),
        `    <name>${xmlEscape(w.code)}</name>`,
        `    <cmt>${xmlEscape(w.name || w.code)}</cmt>`,
        `    <desc>${xmlEscape(w.name || w.code)}</desc>`,
        `    <sym>Waypoint</sym>`,
        `  </wpt>`,
      ];
      return parts.join('\n');
    })
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx xmlns="http://www.topografix.com/GPX/1/1" creator="GlideComp" version="1.1" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n' +
    pts +
    '\n</gpx>\n'
  );
}

/** Google Earth KML (each waypoint a Point placemark, `lon,lat,alt`). */
export function toKML(waypoints: WaypointFileRecord[]): string {
  const marks = waypoints
    .map((w) =>
      [
        '      <Placemark>',
        `        <name>${xmlEscape(w.code)}</name>`,
        `        <description>${xmlEscape(w.name || w.code)}</description>`,
        '        <Point>',
        `          <coordinates>${dec(w.longitude)},${dec(w.latitude)},${altMeters(w)}</coordinates>`,
        '        </Point>',
        '      </Placemark>',
      ].join('\n')
    )
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<kml xmlns="http://www.opengis.net/kml/2.2">\n' +
    '  <Document>\n' +
    marks +
    '\n  </Document>\n</kml>\n'
  );
}

/** CompeGPS / Garmin PCX5 `.wpt` (whitespace `W` records under a `G`/`U` header). */
export function toCompeGPS(waypoints: WaypointFileRecord[]): string {
  const lines = ['G  WGS 84', 'U  1'];
  for (const w of waypoints) {
    const lat = `${Math.abs(w.latitude).toFixed(7)}${latHemi(w.latitude)}`;
    const lon = `${Math.abs(w.longitude).toFixed(7)}${lonHemi(w.longitude)}`;
    const alt = altMeters(w).toFixed(6);
    // W  <code> A <lat> <lon> <date> <time> <alt> <long name>. The code is a
    // single whitespace-delimited token, so collapse any spaces in it.
    lines.push(`W  ${singleToken(w.code)} A ${lat} ${lon} 01-JAN-00 00:00:00 ${alt} ${w.name || w.code}`);
  }
  return lines.join('\r\n') + '\r\n';
}

/** OziExplorer `.wpt` (four header lines then a CSV record per waypoint). */
export function toOziExplorer(waypoints: WaypointFileRecord[]): string {
  const lines = ['OziExplorer Waypoint File Version 1.1', 'WGS 84', 'Reserved 2', 'Reserved 3'];
  waypoints.forEach((w, i) => {
    // field: num,code,lat,lon,date,sym,...,longName(10),...,radius(13),
    // elev(14) — and elev is in FEET, per the format.
    lines.push(
      [
        i + 1,
        // Ozi records are unquoted comma-delimited, so a comma in the code or
        // name would shift every later column — substitute spaces for commas.
        noComma(w.code),
        w.latitude.toFixed(6),
        w.longitude.toFixed(6),
        '',
        '0',
        '1',
        '3',
        '0',
        '65535',
        noComma(w.name || w.code),
        '0',
        '0',
        String(radiusMeters(w)),
        altFeetOrSentinel(w),
        '6',
        '0',
        '17',
      ].join(',')
    );
  });
  return lines.join('\r\n') + '\r\n';
}

/** FS `$FormatGEO` (`NAME  N dd mm ss.ss  E ddd mm ss.ss  alt  long name`). */
export function toFsGeo(waypoints: WaypointFileRecord[]): string {
  const lines = ['$FormatGEO'];
  for (const w of waypoints) {
    const la = toDMS(w.latitude, 2);
    const lo = toDMS(w.longitude, 3);
    const code = singleToken(w.code).padEnd(9);
    lines.push(
      `${code} ${latHemi(w.latitude)} ${la.d} ${la.m} ${la.s}    ` +
        `${lonHemi(w.longitude)} ${lo.d} ${lo.m} ${lo.s}   ` +
        `${String(altMeters(w)).padStart(4)}  ${w.name || w.code}`
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** FS `$FormatUTM` (`NAME  <zone><band>  easting  northing  alt  long name`). */
export function toFsUtm(waypoints: WaypointFileRecord[]): string {
  const lines = ['$FormatUTM'];
  for (const w of waypoints) {
    const utm = latLonToUtm(w.latitude, w.longitude);
    const code = singleToken(w.code).padEnd(9);
    const east = String(Math.round(utm.easting)).padStart(7, '0');
    const north = String(Math.round(utm.northing)).padStart(7, '0');
    lines.push(
      `${code} ${utm.zone}${utm.band}   ${east}   ${north}   ` +
        `${String(altMeters(w)).padStart(3)}  ${w.name || w.code}`
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** Plain CSV with an explicit `code` and long `name` column. */
export function toCSV(waypoints: WaypointFileRecord[]): string {
  const lines = ['code,name,latitude,longitude,altitude,radius'];
  for (const w of waypoints) {
    lines.push(
      [
        csvFieldGuarded(w.code),
        csvFieldGuarded(w.name || w.code),
        w.latitude.toFixed(6),
        w.longitude.toFixed(6),
        // Header-driven, so an empty altitude reads back as unknown.
        altMetersOrBlank(w),
        String(radiusMeters(w)),
      ].join(',')
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * Swap each record's short `code` and long `name`. Devices disagree on which
 * identifier they show as the waypoint's label — some key off the short code,
 * others the descriptive name — so the UI offers this as a toggle that applies
 * uniformly to every download format and the QR (it flips the CUP/CSV code/name
 * columns and the XCTSK `n`/`d` fields alike).
 */
export function swapCodeName(waypoints: WaypointFileRecord[]): WaypointFileRecord[] {
  return waypoints.map((w) => ({ ...w, code: w.name || w.code, name: w.code }));
}

/**
 * All downloadable file formats, in the order the UI offers them. The MIME
 * types double as the `Content-Type` when the file is served for "open in your
 * flight app": the app-registered document types (GPX/KML) route straight to
 * the app, while the extension-only formats (.cup/.wpt) use
 * `application/octet-stream` so the OS keys off the filename extension rather
 * than mislabelling them as plain text (which only offers generic text apps).
 */
export const WAYPOINT_EXPORT_FORMATS: WaypointExportFormat[] = [
  { id: 'seeyou-cup', label: 'SeeYou (.cup)', extension: 'cup', mimeType: 'application/octet-stream', serialize: toSeeYouCup },
  { id: 'gpx', label: 'GPX (.gpx)', extension: 'gpx', mimeType: 'application/gpx+xml', serialize: toGPX },
  { id: 'compegps', label: 'CompeGPS / Garmin (.wpt)', extension: 'wpt', mimeType: 'application/octet-stream', serialize: toCompeGPS },
  { id: 'ozi', label: 'OziExplorer (.wpt)', extension: 'wpt', mimeType: 'application/octet-stream', serialize: toOziExplorer },
  { id: 'fs-geo', label: 'FS GEO (.wpt)', extension: 'wpt', mimeType: 'application/octet-stream', serialize: toFsGeo },
  { id: 'fs-utm', label: 'FS UTM (.wpt)', extension: 'wpt', mimeType: 'application/octet-stream', serialize: toFsUtm },
  { id: 'kml', label: 'Google Earth (.kml)', extension: 'kml', mimeType: 'application/vnd.google-earth.kml+xml', serialize: toKML },
  { id: 'csv', label: 'CSV (.csv)', extension: 'csv', mimeType: 'text/csv;charset=utf-8', serialize: toCSV },
];

/** Look up an export format by its id. */
export function getWaypointExportFormat(id: string): WaypointExportFormat | undefined {
  return WAYPOINT_EXPORT_FORMATS.find((f) => f.id === id);
}

/**
 * Map an xctsk task's turnpoints to exportable waypoint records — the short
 * code from the waypoint name, the long name from its description, plus the
 * cylinder radius. Shared by the task page and the server's file route so both
 * produce identical output. Structurally typed to avoid dragging the xctsk
 * parser into this module's (deliberately scoring-free) import graph.
 */
export function xctaskTurnpointsToRecords(
  turnpoints:
    | {
        radius: number;
        waypoint: { name: string; description?: string; lat: number; lon: number; altSmoothed?: number };
      }[]
    | null
    | undefined
): WaypointFileRecord[] {
  if (!turnpoints) return [];
  return turnpoints.map((tp) => ({
    code: tp.waypoint.name,
    name: tp.waypoint.description || tp.waypoint.name,
    latitude: tp.waypoint.lat,
    longitude: tp.waypoint.lon,
    altitude: tp.waypoint.altSmoothed ?? 0,
    radius: tp.radius,
  }));
}

// ---------------------------------------------------------------------------
// XCTrack QR encoding
// ---------------------------------------------------------------------------

/**
 * Encode one signed integer with the Google polyline algorithm (no delta —
 * each value stands alone). This is the per-value encoding XCTrack's compact
 * `z` field uses.
 */
function encodePolylineValue(num: number): string {
  let sgn = num << 1;
  if (num < 0) sgn = ~sgn;
  let out = '';
  while (sgn >= 0x20) {
    out += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>= 5;
  }
  out += String.fromCharCode(sgn + 63);
  return out;
}

/**
 * Encode a turnpoint's compact `z` string: longitude, latitude (each ×1e5),
 * altitude (m) and radius (m), in that order. Matches the real XCTrack /
 * Flyskyhy QR byte-for-byte (verified against sampled competition QRs).
 */
export function encodeTurnpointZ(w: WaypointFileRecord): string {
  // Preserve an explicit radius of 0 (real waypoint QRs use it for points with
  // no cylinder); only fall back to 400 when the value is missing/non-finite.
  const radius = Number.isFinite(w.radius) ? w.radius : DEFAULT_WAYPOINT_RADIUS_M;
  // The packed z string has a fixed shape, so an unknown altitude can only
  // be encoded as 0 — there is no absent value in the format.
  const altitude = knownAltMeters(w) ?? 0;
  return (
    encodePolylineValue(Math.round(w.longitude * 1e5)) +
    encodePolylineValue(Math.round(w.latitude * 1e5)) +
    encodePolylineValue(Math.round(altitude)) +
    encodePolylineValue(Math.round(radius))
  );
}

/**
 * Build the XCTrack `XCTSK:` string for a waypoint set — the payload encoded
 * into the QR that pilots scan to load the competition's waypoints into their
 * flight app. Uses the v2 compact schema: `n` is the short code (the device's
 * waypoint id), `d` the long name, `z` the packed position/altitude/radius.
 * Field roles match a real Flyskyhy waypoint QR (`{"n":"BRADGP","d":"Bradneys"}`).
 * For a task, use `encodeTaskQR()` (xctsk-qr.ts): this has no start or goal.
 */
export function encodeXctskQR(waypoints: WaypointFileRecord[]): string {
  const task = {
    version: 2,
    t: waypoints.map((w) => ({
      n: w.code,
      d: w.name || w.code,
      z: encodeTurnpointZ(w),
    })),
    taskType: 'CLASSIC',
  };
  return `XCTSK:${JSON.stringify(task)}`;
}

/**
 * Practical byte ceiling for a single scannable QR (version 40, byte mode, EC
 * level L holds 2953 bytes; leave headroom). Beyond this the UI should offer a
 * file download instead of a QR.
 */
export const XCTSK_QR_MAX_BYTES = 2900;
