/**
 * A tracklog as a KML file, for Google Earth.
 *
 * Google documents no link that opens a track held on another site in Google
 * Earth: a person opens a KML file, on a computer or a phone. So a track
 * leaves as a file, as the waypoints (./waypoint-export) and the hazards
 * (./area-features) do.
 *
 * The file holds the track twice:
 *
 * - **At the altitude flown**, cut into its climbs and glides
 *   (./flight-pieces), in folders that Google Earth lists and can turn off.
 *   The first numbers of each are in its name, and the rest in the box that a
 *   click on it opens. A track with no flight in it is one line, "Flight".
 * - **Ground track**: the same track laid on the ground, with the flight's own
 *   numbers in its box. A line in the air has nothing to say what it is above.
 *   It is also the line still to be seen where the flight is drawn under the
 *   terrain, as it can be near takeoff and landing: KML measures an altitude
 *   from sea level, the IGC format asks for GPS altitude above the WGS84
 *   ellipsoid, and the two differ by tens of metres in places. The altitudes
 *   are not corrected for that, because not every logger follows the format,
 *   and the file does not say which do.
 *
 * With a task, each turnpoint's cylinder is a line on the ground too, where the
 * ground track can be seen to cross it. With a competition's waypoints, each is
 * a point, and with its hazards and areas of interest, each is as its author
 * drew it (docs/area-features.md). Each of the three has a folder of its own.
 *
 * Every line is a plain `LineString`, and a box is a `description`. `gx:Track`, which
 * could carry the times and a speed for every point, is an extension that
 * Google does not say Google Earth on the web and on phones reads.
 *
 * Outside the scoring import closure (web/scripts/scoring-fingerprint.ts), as
 * the other exporters are: a file format never changes a score.
 */
import { timeWithZone } from './analysis/format-time';
import { areaFeatureFolders, escapeXml, toKmlColour, type AreaFeatureCollection } from './area-features';
import { cutFlight, type FlightPiece } from './flight-pieces';
import { summariseFlight } from './flight-summary';
import { getCirclePoints } from './geo';
import { computeGoalLine, goalSemicirclePoints } from './goal-line';
import { fixAltitude, type IGCFix } from './igc-parser';
import { turnpointLabel } from './sections/shared';
import { resolveThresholds, type PartialThresholds } from './thresholds';
import {
  formatAltitude,
  formatAltitudeChange,
  formatClimbRate,
  formatCylinderRadius,
  formatDistance,
  formatSpeed,
  type UnitPreferences,
} from './units';
import type { WaypointFileRecord } from './waypoint-files';
import type { XCTask } from './xctsk-parser';

/** The type a phone or a computer knows Google Earth's files by. */
export const KML_MIME_TYPE = 'application/vnd.google-earth.kml+xml';

/** Colours that stand out on the greens and browns of satellite imagery. */
const STYLES = {
  climb: { colour: '#ff5533', alpha: 'ff', width: 4 },
  glide: { colour: '#ffcc00', alpha: 'ff', width: 3 },
  circling: { colour: '#3399ff', alpha: 'ff', width: 3 },
  ground: { colour: '#000000', alpha: '99', width: 2 },
  cylinder: { colour: '#ffffff', alpha: 'ff', width: 2 },
} as const;
type StyleId = keyof typeof STYLES;

/** A small ring for a waypoint: a comp can have hundreds, and a pin hides the ground. */
const WAYPOINT_STYLE =
  '<Style id="waypoint"><IconStyle><scale>0.6</scale><Icon><href>' +
  'http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>' +
  '<LabelStyle><scale>0.8</scale></LabelStyle></Style>';

/** Enough that a 10 km cylinder is drawn to within half a metre of its edge. */
const CIRCLE_POINTS = 360;

/** Decimal degrees to about 0.1 m, finer than an IGC file records. */
const degrees = (value: number) => value.toFixed(6);

/** XML 1.0 has no way to write a control character, escaped or not. */
const withoutControlCharacters = (text: string) => text.replace(/\p{Cc}/gu, ' ');

/** Any text, as XML. */
const xml = (text: string) => escapeXml(withoutControlCharacters(text));

export interface TrackKmlOptions {
  /** The IANA zone to write the times in: the competition's. UTC without one. */
  timeZone?: string;
  /** The reader's units. Metric without them. */
  units?: UnitPreferences;
  /** The reader's own detection settings, so the file's climbs and glides are the page's. */
  thresholds?: PartialThresholds;
  /** The task flown, to draw its turnpoints. */
  task?: XCTask | null;
  /** The competition's waypoints. */
  waypoints?: readonly WaypointFileRecord[];
  /** The competition's hazards and areas of interest. */
  areaFeatures?: AreaFeatureCollection;
}

/** What a box says: a label and its value, a line each. */
type Rows = [label: string, value: string][];

/** "41 s", "4 min 57 s", "2 h 41 min". */
function lasted(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/**
 * The track as a KML document called `name`. Every altitude is
 * `fixAltitude()`, so a GPS dropout is not drawn as a spike down to sea level.
 */
export function trackToKML(fixes: IGCFix[], name: string, options: TrackKmlOptions = {}): string {
  const { timeZone, units: prefs, thresholds, task, waypoints = [], areaFeatures } = options;
  const clock = (ms: number) => timeWithZone(ms, timeZone);
  const altitude = (m: number) => formatAltitude(m, { prefs }).withUnit;
  const change = (m: number) => formatAltitudeChange(m, { prefs }).withUnit;
  const vario = (mps: number) => formatClimbRate(mps, { prefs }).withUnit;
  const distance = (m: number) => formatDistance(m, { prefs, decimals: 1 }).withUnit;
  const speed = (mps: number) => formatSpeed(mps, { prefs }).withUnit;

  const placemark = (title: string, style: StyleId | 'waypoint', rows: Rows, geometry: string) => {
    // A box is HTML, so what it says is escaped for that, and the box for XML.
    const box = rows.map(([label, value]) => `<b>${label}:</b> ${escapeXml(value)}`).join('<br>');
    return (
      `<Placemark><name>${xml(title)}</name>` +
      (box && `<description>${xml(box)}</description>`) +
      `<styleUrl>#${style}</styleUrl>${geometry}</Placemark>`
    );
  };
  const onGround = (points: readonly { lat: number; lon: number }[]) =>
    '<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>' +
    points.map((p) => `${degrees(p.lon)},${degrees(p.lat)}`).join(' ') +
    '</coordinates></LineString>';
  const flown = ({ from, to }: { from: number; to: number }) =>
    '<LineString><altitudeMode>absolute</altitudeMode><coordinates>' +
    fixes
      .slice(from, to + 1)
      .map((f) => `${degrees(f.longitude)},${degrees(f.latitude)},${Math.round(fixAltitude(f))}`)
      .join(' ') +
    '</coordinates></LineString>';

  /** A folder of placemarks, or nothing at all for none. */
  const folder = (title: string, placemarks: string[]) =>
    placemarks.length > 0 ? [`<Folder><name>${title}</name>`, ...placemarks, '</Folder>'] : [];

  const { pieces, circlesShown } = cutFlight(fixes, thresholds);
  const started = (piece: FlightPiece): Rows => [['Started', clock(fixes[piece.from]!.time)]];
  /** The climbs, or the glides, of one kind, numbered in the order flown. */
  const climbs = (kind: FlightPiece['kind'], each: string) =>
    pieces.flatMap((piece) => (piece.kind === kind && 'climb' in piece ? [piece] : [])).map((piece, i) => {
      const { altitudeGain, avgClimbRate, startAltitude, endAltitude, duration } = piece.climb;
      return placemark(
        `${each} ${i + 1}: ${change(altitudeGain)}, ${vario(avgClimbRate)}`,
        'climb',
        [
          ['Average climb', vario(avgClimbRate)],
          ['Height gained', altitude(altitudeGain)],
          ['From', altitude(startAltitude)],
          ['To', altitude(endAltitude)],
          ['Time taken', lasted(duration)],
          ...started(piece),
        ],
        flown(piece)
      );
    });
  const lost = (metres: number): Rows =>
    metres >= 0 ? [['Height lost', altitude(metres)]] : [['Height gained', altitude(-metres)]];
  const glides = pieces.flatMap((p) => (p.kind === 'glide' ? [p] : [])).map((piece, i) => {
    const { distance: length, glideRatio, averageSpeed, altitudeLost, duration } = piece.glide;
    const ratio = glideRatio?.toFixed(1);
    return placemark(
      `Glide ${i + 1}: ${distance(length)}, ${ratio ? `L/D ${ratio}` : 'no height lost'}, ${speed(averageSpeed)}`,
      'glide',
      [
        ['L/D over the ground', ratio ?? 'No height lost'],
        ['Average ground speed', speed(averageSpeed)],
        ['Distance flown', distance(length)],
        ...lost(altitudeLost),
        ['Time taken', lasted(duration)],
        ...started(piece),
      ],
      flown(piece)
    );
  });
  const circling = pieces.flatMap((p) => (p.kind === 'circling' ? [p] : [])).map((piece, i) => {
    const { altitudeLost, startAltitude, endAltitude, duration } = piece.glide;
    return placemark(
      `Circling ${i + 1}: ${change(-altitudeLost)} in ${lasted(duration)}`,
      'circling',
      [
        ['Average climb', vario(duration > 0 ? -altitudeLost / duration : 0)],
        ...lost(altitudeLost),
        ['From', altitude(startAltitude)],
        ['To', altitude(endAltitude)],
        ['Time taken', lasted(duration)],
        ...started(piece),
      ],
      flown(piece)
    );
  });
  const rest = pieces.filter((piece) => piece.kind === 'rest').map(flown);

  const flight = summariseFlight({ header: {}, fixes }, resolveThresholds(thresholds));
  const summary: Rows = [];
  if (flight.takeoffMs !== null && flight.landingMs !== null && flight.durationSeconds !== null) {
    summary.push(['Took off', clock(flight.takeoffMs)], ['Landed', clock(flight.landingMs)]);
    summary.push(['Time in the air', lasted(flight.durationSeconds)]);
    if (flight.trackLengthMeters !== null) summary.push(['Track length', distance(flight.trackLengthMeters)]);
  }
  if (flight.maxAltitudeMeters !== null) summary.push(['Highest', altitude(flight.maxAltitudeMeters)]);
  if (flight.takeoffMs !== null && flight.maxAltitudeAboveTakeoffMeters !== null) {
    summary.push(['Highest above takeoff', altitude(flight.maxAltitudeAboveTakeoffMeters)]);
  }

  const goalLine = task ? computeGoalLine(task) : null;
  const cylinders = (task?.turnpoints ?? []).map(({ waypoint, radius }, i, all) => {
    // A goal line is crossed or not: its control zone is the half circle behind it.
    const line = i === all.length - 1 ? goalLine : null;
    const size = line
      ? `${formatCylinderRadius(line.halfWidth * 2).withUnit} line`
      : `${formatCylinderRadius(radius).withUnit} radius`;
    const { description } = waypoint;
    return placemark(
      `${turnpointLabel(task!, i)}: ${waypoint.name}, ${size}`,
      'cylinder',
      description && description !== waypoint.name ? [['Name', description]] : [],
      onGround(
        line ? goalSemicirclePoints(line) : getCirclePoints(waypoint.lat, waypoint.lon, radius, CIRCLE_POINTS)
      )
    );
  });

  const points = waypoints.map((w) => {
    const rows: Rows = [];
    if (w.name && w.name !== w.code) rows.push(['Name', w.name]);
    // Absent is unknown. 0 is a waypoint at sea level, and is shown.
    if (w.altitude !== undefined) rows.push(['Altitude', altitude(w.altitude)]);
    return placemark(
      w.code,
      'waypoint',
      rows,
      `<Point><coordinates>${degrees(w.longitude)},${degrees(w.latitude)}</coordinates></Point>`
    );
  });

  const styles = Object.entries(STYLES).map(
    ([id, { colour, alpha, width }]) =>
      `<Style id="${id}"><LineStyle><color>${toKmlColour(colour, alpha)}</color>` +
      `<width>${width}</width></LineStyle></Style>`
  );
  return (
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<kml xmlns="http://www.opengis.net/kml/2.2">',
      `<Document><name>${xml(name)}</name>`,
      ...styles,
      ...(points.length > 0 ? [WAYPOINT_STYLE] : []),
      placemark(
        'Ground track',
        'ground',
        summary,
        onGround(fixes.map((f) => ({ lat: f.latitude, lon: f.longitude })))
      ),
      ...folder('Turnpoints', cylinders),
      ...folder(circlesShown ? 'Climbs, circling' : 'Climbs', climbs('climb', 'Climb')),
      ...folder('Climbs, flying straight', climbs('straight-climb', 'Straight climb')),
      ...folder('Glides', glides),
      ...folder('Circling without climbing', circling),
      ...folder('Short climbs (under a minute)', climbs('short-climb', 'Short climb')),
      ...(rest.length > 0
        ? [
            placemark(
              rest.length === pieces.length ? 'Flight' : 'Rest of the track',
              'glide',
              [],
              rest.length === 1 ? rest[0]! : `<MultiGeometry>${rest.join('')}</MultiGeometry>`
            ),
          ]
        : []),
      ...folder('Waypoints', points),
      // Not "Hazards": nobody has said which of them is one.
      ...(areaFeatures?.features.length
        ? folder('Hazards and areas of interest', [areaFeatureFolders(areaFeatures)])
        : []),
      '</Document>',
      '</kml>',
    ].join('\n') + '\n'
  );
}

/**
 * A file name from whatever is known of the flight (the pilot, the task, the
 * date), in plain ASCII so that it needs no encoding in a download header:
 * "José Ñ", "Task 1", "2026-01-05" → `jose-n-task-1-2026-01-05.kml`.
 */
export function trackKmlFilename(...parts: (string | null | undefined)[]): string {
  const slug = parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 100)
    .replace(/^-+|-+$/g, '');
  return `${slug || 'track'}.kml`;
}
