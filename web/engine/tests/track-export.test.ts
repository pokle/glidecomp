import { describe, it, expect } from 'bun:test';
import { parseIGC, type IGCFix } from '../src/igc-parser';
import { trackKmlFilename, trackToKML } from '../src/track-export';

const fix = (n: number, over: Partial<IGCFix> = {}): IGCFix => ({
  time: Date.UTC(2026, 0, 5, 1, 0, n),
  latitude: -36.185933 + n / 1000,
  longitude: 147.891 + n / 1000,
  pressureAltitude: 900 + n,
  gnssAltitude: 950 + n,
  valid: true,
  ...over,
});

/** Each placemark's name, altitude mode and positions. */
function lines(kml: string) {
  return [...kml.matchAll(/<Placemark>(.*?)<\/Placemark>/gs)].map(([, body]) => ({
    name: /<name>(.*?)<\/name>/.exec(body!)![1],
    mode: /<altitudeMode>(.*?)<\/altitudeMode>/.exec(body!)![1],
    points: /<coordinates>(.*?)<\/coordinates>/.exec(body!)![1]!.split(' '),
  }));
}

describe('trackToKML', () => {
  it('draws the flight at its altitude, and the same track on the ground', () => {
    // KML writes a position as longitude, latitude, altitude.
    expect(lines(trackToKML([fix(0), fix(1)], 'Flight'))).toEqual([
      {
        name: 'Flight',
        mode: 'absolute',
        points: ['147.891000,-36.185933,950', '147.892000,-36.184933,951'],
      },
      {
        name: 'Ground track',
        mode: 'clampToGround',
        points: ['147.891000,-36.185933', '147.892000,-36.184933'],
      },
    ]);
  });

  it('reads the altitude the analysis reads: the repaired one, else GPS, else the barometer', () => {
    const [flight] = lines(
      trackToKML([fix(0, { cleanedAltitude: 940 }), fix(1), fix(2, { gnssAltitude: 0 })], 'Flight')
    );
    expect(flight!.points.map((p) => p.split(',')[2])).toEqual(['940', '951', '902']);
  });

  it('keeps every fix of a real track', async () => {
    const igc = parseIGC(
      await Bun.file(
        `${import.meta.dir}/../../samples/comps/corryong-cup-2026-open-t1/bissett-amess_206778_050126.igc`
      ).text()
    );
    expect(igc.fixes.length).toBeGreaterThan(1000);
    for (const { points } of lines(trackToKML(igc.fixes, 'Flight'))) {
      expect(points).toHaveLength(igc.fixes.length);
    }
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
