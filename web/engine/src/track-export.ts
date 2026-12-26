/**
 * A tracklog as a KML file, for Google Earth.
 *
 * Google documents no link that opens a track held on another site in Google
 * Earth: a person opens a KML file, on a computer or a phone. So a track
 * leaves as a file, as the waypoints (./waypoint-export) and the hazards
 * (./area-features) do.
 *
 * The file holds two lines, which Google Earth lists by name so that either
 * can be turned off:
 *
 * - **Flight**: the track at the altitude flown.
 * - **Ground track**: the same track laid on the ground. A line in the air
 *   has nothing to say what it is above. It is also the line still to be seen
 *   where the flight is drawn under the terrain, as it can be near takeoff
 *   and landing: KML measures an altitude from sea level, the IGC format asks
 *   for GPS altitude above the WGS84 ellipsoid, and the two differ by tens of
 *   metres in places. The altitudes are not corrected for that, because not
 *   every logger follows the format, and the file does not say which do.
 *
 * Both are plain `LineString`s. `gx:Track`, which also carries the times, is
 * an extension that Google does not say Google Earth on the web and on phones
 * reads.
 *
 * Outside the scoring import closure (web/scripts/scoring-fingerprint.ts), as
 * the other exporters are: a file format never changes a score.
 */
import { escapeXml, toKmlColour } from './area-features';
import { fixAltitude, type IGCFix } from './igc-parser';

/** The type a phone or a computer knows Google Earth's files by. */
export const KML_MIME_TYPE = 'application/vnd.google-earth.kml+xml';

/** Stands out on the greens and browns of satellite imagery. */
const FLIGHT_COLOUR = '#ffcc00';
const GROUND_COLOUR = '#000000';

/** Decimal degrees to about 0.1 m, finer than an IGC file records. */
const degrees = (value: number) => value.toFixed(6);

/** XML 1.0 has no way to write a control character, escaped or not. */
const withoutControlCharacters = (text: string) => text.replace(/\p{Cc}/gu, ' ');

/**
 * The track as a KML document called `name`. The altitude is `fixAltitude()`,
 * so a GPS dropout is not drawn as a spike down to sea level.
 */
export function trackToKML(fixes: readonly IGCFix[], name: string): string {
  const line = (placemark: string, colour: string, width: number, geometry: string) =>
    `<Placemark><name>${placemark}</name>` +
    `<Style><LineStyle><color>${colour}</color><width>${width}</width></LineStyle></Style>` +
    `<LineString>${geometry}</LineString></Placemark>`;
  const flown = fixes
    .map((f) => `${degrees(f.longitude)},${degrees(f.latitude)},${Math.round(fixAltitude(f))}`)
    .join(' ');
  const ground = fixes.map((f) => `${degrees(f.longitude)},${degrees(f.latitude)}`).join(' ');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>` +
    `<name>${escapeXml(withoutControlCharacters(name))}</name>\n` +
    line(
      'Flight',
      toKmlColour(FLIGHT_COLOUR, 'ff'),
      3,
      `<altitudeMode>absolute</altitudeMode><coordinates>${flown}</coordinates>`
    ) +
    '\n' +
    line(
      'Ground track',
      toKmlColour(GROUND_COLOUR, '99'),
      2,
      `<tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${ground}</coordinates>`
    ) +
    `\n</Document>\n</kml>\n`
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
