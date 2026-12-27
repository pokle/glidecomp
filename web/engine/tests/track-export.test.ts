import { describe, it, expect } from 'bun:test';
import {
  areaFeaturesToKML,
  EMPTY_AREA_FEATURES,
  type AreaFeature,
  type AreaFeatureCollection,
  type AreaFeatureGeometry,
  type LonLat,
} from '../src/area-features';
import { ellipsoidDistance } from '../src/geo';
import { computeGoalLine, goalSemicirclePoints } from '../src/goal-line';
import { parseIGC, type IGCFix } from '../src/igc-parser';
import { trackKmlFilename, trackToKML } from '../src/track-export';
import { parseXCTask } from '../src/xctsk-parser';

const fix = (n: number, over: Partial<IGCFix> = {}): IGCFix => ({
  time: Date.UTC(2026, 0, 5, 1, 0, n),
  latitude: -36.185933 + n / 1000,
  longitude: 147.891 + n / 1000,
  pressureAltitude: 900 + n,
  gnssAltitude: 950 + n,
  valid: true,
  ...over,
});

const COMP = `${import.meta.dir}/../../samples/comps/corryong-cup-2026-open-t1`;
const { fixes } = parseIGC(await Bun.file(`${COMP}/durand_45515_050126.igc`).text());
const task = parseXCTask(await Bun.file(`${COMP}/task.xctsk`).text());

const unescape = (text: string) =>
  text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

/** Every placemark of a file, with the folder it is in, its box and its lines. */
function placemarks(kml: string) {
  let folder: string | null = null;
  const found = [];
  for (const [, opens, closes, body] of kml.matchAll(
    /<Folder><name>(.*?)<\/name>|(<\/Folder>)|<Placemark>(.*?)<\/Placemark>/gs
  )) {
    if (opens !== undefined) folder = unescape(opens);
    else if (closes) folder = null;
    else
      found.push({
        folder,
        name: unescape(/<name>(.*?)<\/name>/.exec(body!)![1]!).replaceAll('\u00a0', ' '),
        box: unescape(/<description>(.*?)<\/description>/.exec(body!)?.[1] ?? '').replaceAll('\u00a0', ' '),
        mode: /<altitudeMode>(.*?)<\/altitudeMode>/.exec(body!)?.[1],
        lines: [...body!.matchAll(/<coordinates>(.*?)<\/coordinates>/g)].map((m) => m[1]!.split(' ')),
      });
  }
  return found;
}

const named = (kml: string, name: string) => placemarks(kml).find((p) => p.name.startsWith(name))!;

describe('trackToKML', () => {
  it('draws a track with no flight in it as one line, and again on the ground', () => {
    // KML writes a position as longitude, latitude, altitude.
    expect(placemarks(trackToKML([fix(0), fix(1)], 'Track'))).toMatchObject([
      {
        folder: null,
        name: 'Ground track',
        mode: 'clampToGround',
        lines: [['147.891000,-36.185933', '147.892000,-36.184933']],
      },
      {
        folder: null,
        name: 'Flight',
        mode: 'absolute',
        lines: [['147.891000,-36.185933,950', '147.892000,-36.184933,951']],
      },
    ]);
  });

  it('reads the altitude the analysis reads: the repaired one, else GPS, else the barometer', () => {
    const kml = trackToKML([fix(0, { cleanedAltitude: 940 }), fix(1), fix(2, { gnssAltitude: 0 })], 'Track');
    expect(named(kml, 'Flight').lines[0]!.map((p) => p.split(',')[2])).toEqual(['940', '951', '902']);
  });

  it('puts the climbs and glides in folders, their first numbers in their names', () => {
    const all = placemarks(trackToKML(fixes, 'Track'));
    expect([...new Set(all.map((p) => p.folder))]).toEqual([
      null,
      'Climbs, circling',
      'Climbs, flying straight',
      'Glides',
      'Circling without climbing',
      'Short climbs (under a minute)',
    ]);
    const nameOf = (folder: string, n: number) => all.filter((p) => p.folder === folder)[n - 1]!.name;
    expect(nameOf('Climbs, circling', 12)).toBe('Climb 12: +1181 m, +3.2 m/s');
    expect(nameOf('Climbs, flying straight', 3)).toBe('Straight climb 3: +942 m, +2.1 m/s');
    expect(nameOf('Glides', 10)).toBe('Glide 10: 8.8 km, L/D 7.9, 76 km/h');
    // No L/D for a glide that lost no height, and none for one that circled.
    expect(nameOf('Glides', 4)).toBe('Glide 4: 0.5 km, no height lost, 39 km/h');
    expect(nameOf('Circling without climbing', 3)).toBe('Circling 3: -960 m in 6 min 22 s');
  });

  it("says each line's numbers in its box, and the flight's in the ground track's", () => {
    const kml = trackToKML(fixes, 'Track', { timeZone: 'Australia/Melbourne' });
    expect(named(kml, 'Glide 10').box).toBe(
      '<b>L/D over the ground:</b> 7.9<br><b>Average ground speed:</b> 76 km/h<br>' +
        '<b>Distance flown:</b> 8.8 km<br><b>Height lost:</b> 1117 m<br>' +
        '<b>Time taken:</b> 6 min 57 s<br><b>Started:</b> 15:57 AEDT'
    );
    expect(named(kml, 'Ground track').box).toBe(
      '<b>Took off:</b> 14:29 AEDT<br><b>Landed:</b> 17:11 AEDT<br><b>Time in the air:</b> 2 h 41 min<br>' +
        '<b>Track length:</b> 170.4 km<br><b>Highest:</b> 2589 m<br><b>Highest above takeoff:</b> 1654 m'
    );
  });

  it("writes the reader's units, and UTC where no zone is known", () => {
    const units = { speed: 'mph', altitude: 'ft', distance: 'mi', climbRate: 'ft/min' } as const;
    const kml = trackToKML(fixes, 'Track', { units });
    expect(named(kml, 'Glide 10').name).toBe('Glide 10: 5.5 mi, L/D 7.9, 47 mph');
    expect(named(kml, 'Climb 12').box).toContain('<b>To:</b> 8481 ft<br>');
    expect(named(kml, 'Climb 12').box).toContain('<b>Started:</b> 05:04 UTC');
  });

  it("draws the task's cylinders on the ground, to their edge", () => {
    const cylinders = placemarks(trackToKML(fixes, 'Track', { task })).filter((p) => p.folder === 'Turnpoints');
    expect(cylinders.map((p) => p.name)).toEqual([
      'Takeoff: ELLIOT, 3km radius',
      'Start: ELLIOT, 5km radius',
      'TP3: HALFWY, 1km radius',
      'TP4: CUDGWE, 3km radius',
      'TP5: TINTAL, 4km radius',
      'TP6: KANGCK, 3km radius',
      'TP7: CUDG, 5km radius',
      'ESS: NCORGL, 400m radius',
    ]);
    cylinders.forEach(({ mode, lines: [ring] }, i) => {
      const { radius, waypoint } = task.turnpoints[i]!;
      expect(mode).toBe('clampToGround');
      expect(ring!.at(0)).toBe(ring!.at(-1)!);
      // The middle of each side is where a drawn circle is furthest inside the real one.
      for (let n = 1; n < ring!.length; n++) {
        const [a, b] = [ring![n - 1]!, ring![n]!].map((p) => p.split(',').map(Number));
        const middle = ellipsoidDistance(waypoint.lat, waypoint.lon, (a![1]! + b![1]!) / 2, (a![0]! + b![0]!) / 2);
        expect(Math.abs(middle - radius)).toBeLessThan(0.5);
      }
    });
  });

  it('draws a goal line as its control zone, the line and the half circle behind it', () => {
    const goal = trackToKML(fixes, 'Track', { task: { ...task, goal: { type: 'LINE' } } });
    const line = computeGoalLine({ ...task, goal: { type: 'LINE' } })!;
    const zone = named(goal, 'ESS: NCORGL');
    expect(zone.name).toBe('ESS: NCORGL, 800m line');
    expect(zone.lines[0]).toHaveLength(goalSemicirclePoints(line).length);
  });

  it("puts the comp's waypoints in as points, and tells sea level from unknown", () => {
    const at = { latitude: -36.1, longitude: 147.9, radius: 400 };
    const kml = trackToKML(fixes, 'Track', {
      waypoints: [
        { ...at, code: 'ELLIOT', name: 'Mt <Elliot> & "Co"', altitude: 935 },
        { ...at, code: 'BEACH', name: 'BEACH', altitude: 0 },
        { ...at, code: 'TOWN', name: 'Corryong' },
      ],
    });
    expect(placemarks(kml).filter((p) => p.folder === 'Waypoints')).toMatchObject([
      // The box is HTML inside XML: once unescaped it must still not be markup.
      {
        name: 'ELLIOT',
        box: '<b>Name:</b> Mt &lt;Elliot&gt; &amp; &quot;Co&quot;<br><b>Altitude:</b> 935 m',
        lines: [['147.900000,-36.100000']],
      },
      { name: 'BEACH', box: '<b>Altitude:</b> 0 m' },
      { name: 'TOWN', box: '<b>Name:</b> Corryong' },
    ]);
  });

  it("puts the comp's hazards in one folder, in their own layers and colours", () => {
    const feature = (n: number, name: string, layer: string | undefined, geometry: AreaFeatureGeometry): AreaFeature => ({
      type: 'Feature',
      id: `f${n}`,
      geometry,
      properties: { name, layer, colour: '#ff5252' },
    });
    const corners: LonLat[] = [[147.9, -36.1], [147.91, -36.1], [147.91, -36.11], [147.9, -36.1]];
    const areaFeatures: AreaFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        feature(1, 'Line down the hill', 'Power & phone', { type: 'LineString', coordinates: corners.slice(0, 2) }),
        feature(2, 'DO NOT LAND HERE', 'Paddocks', { type: 'Polygon', coordinates: [corners] }),
        feature(3, 'Pub', undefined, { type: 'Point', coordinates: corners[0]! }),
      ],
    };
    const kml = trackToKML(fixes, 'Track', { areaFeatures });
    // The folder is the last thing in the file, and holds the set's own export whole.
    const [, set] = /<Folder><name>Hazards and areas of interest<\/name>\n(.*)\n<\/Folder>\n<\/Document>/s.exec(kml)!;
    expect(areaFeaturesToKML(areaFeatures, 'Set')).toContain(set!);
    expect([...set!.matchAll(/<name>(.*?)<\/name>/g)].map((m) => m[1])).toEqual([
      'Power &amp; phone',
      'Line down the hill',
      'Paddocks',
      'DO NOT LAND HERE',
      'Pub',
    ]);
    // Nothing for a comp that has none.
    expect(trackToKML(fixes, 'Track', { areaFeatures: EMPTY_AREA_FEATURES })).not.toContain('Hazards');
  });

  it('writes any name as valid XML', () => {
    const name = 'A <b> & "Co"\u0000\u001a, Task 1';
    expect(trackToKML([fix(0)], name)).toContain(
      '<Document><name>A &lt;b&gt; &amp; &quot;Co&quot;  , Task 1</name>'
    );
  });
});

describe('trackKmlFilename', () => {
  it('is plain ASCII, from the parts that are known', () => {
    expect(trackKmlFilename('José Ñ', 'Task 1', '2026-01-05')).toBe('jose-n-task-1-2026-01-05.kml');
    expect(trackKmlFilename('Dana "D"/..\r\nX-Header: 1', undefined, null)).toBe('dana-d-x-header-1.kml');
  });

  it('still has a name when nothing in it can be written in ASCII', () => {
    expect(trackKmlFilename('山田')).toBe('track.kml');
    expect(trackKmlFilename()).toBe('track.kml');
  });
});
