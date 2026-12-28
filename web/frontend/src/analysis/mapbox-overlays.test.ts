import { describe, expect, it } from 'vitest';
import type { FlightEvent, GlideMarker, IGCFix } from '@glidecomp/engine';
import type { TrackStanding } from './field-scores';
import type { LoadedTrack } from './map-provider';
import {
  buildBestProgressRouteFeatures,
  buildClimbTrackFeatures,
  buildMultiTrackFeatures,
  buildOpenDistanceLineFeatures,
  buildWaypointFeatures,
  computeOpenDistanceBounds,
  extractFastestGlideSegment,
} from './mapbox-overlays';

function makeFix(sec: number, lat: number, lon: number, alt = 1000): IGCFix {
  return {
    time: new Date(Date.UTC(2026, 0, 1, 12, 0, sec)),
    latitude: lat,
    longitude: lon,
    gnssAltitude: alt,
    pressureAltitude: alt,
    valid: true,
  } as unknown as IGCFix;
}

describe('buildClimbTrackFeatures', () => {
  const fixes = Array.from({ length: 10 }, (_, i) => makeFix(i, i, 0));
  const climbs = [{ startIndex: 2, endIndex: 4 }, { startIndex: 7, endIndex: 9 }];
  const drawn = (upTo: number) =>
    buildClimbTrackFeatures(fixes.slice(0, upTo), climbs).map((f) => {
      const lats = (f.geometry as GeoJSON.LineString).coordinates.map((c) => c[1]);
      return [f.properties!.climb, lats[0], lats[lats.length - 1]];
    });

  it('is the whole flight, with the climbs over it', () => {
    expect(drawn(10)).toEqual([[false, 0, 9], [true, 2, 4], [true, 7, 9]]);
  });

  it('stops at the moment the flight is cut at', () => {
    expect(drawn(9)).toEqual([[false, 0, 8], [true, 2, 4], [true, 7, 8]]);
    expect(drawn(4)).toEqual([[false, 0, 3], [true, 2, 3]]);
    // One fix of a climb is not a line.
    expect(drawn(3)).toEqual([[false, 0, 2]]);
  });
});

describe('buildMultiTrackFeatures', () => {
  it('builds line features, landing name points, and combined bounds', () => {
    const tracks: LoadedTrack[] = [
      {
        filename: 'a.igc',
        pilotName: 'Alice',
        date: null,
        fixes: [makeFix(0, -36.0, 147.0), makeFix(10, -36.1, 147.2), makeFix(20, -36.2, 147.1)],
        events: [{ type: 'landing', details: { fixIndex: 1 } } as unknown as FlightEvent],
        segments: { glides: [], climbs: [] } as unknown as LoadedTrack['segments'],
      },
      {
        filename: 'b.igc',
        pilotName: 'Bob',
        date: null,
        fixes: [makeFix(0, -35.9, 146.9), makeFix(10, -36.3, 147.3)],
        events: [],
        segments: { glides: [], climbs: [] } as unknown as LoadedTrack['segments'],
      },
    ];
    const standings = [
      { trackKey: 'a.igc', rank: 1 },
      { trackKey: 'b.igc', rank: null },
    ] as unknown as TrackStanding[];

    const result = buildMultiTrackFeatures(tracks, standings);
    expect(result.features).toHaveLength(2);
    expect(result.features[0].properties?.pilotName).toBe('Alice');
    expect(result.features[0].properties?.rank).toBe(1);
    expect(result.features[0].properties?.trackIndex).toBe(0);
    expect(result.features[1].properties?.rank).toBeNull();
    expect(result.features[1].properties?.trackIndex).toBe(1);

    // Alice uses detected landing fixIndex=1; Bob falls back to final fix.
    expect(result.nameFeatures[0].geometry).toEqual({
      type: 'Point',
      coordinates: [147.2, -36.1],
    });
    expect(result.nameFeatures[1].geometry).toEqual({
      type: 'Point',
      coordinates: [147.3, -36.3],
    });
    expect(result.bounds).toEqual([[146.9, -36.3], [147.3, -35.9]]);
  });

  it('returns null bounds when no track has enough fixes', () => {
    const result = buildMultiTrackFeatures(
      [{ filename: 'short.igc', pilotName: 'Short', date: null, fixes: [makeFix(0, -36, 147)], events: [], segments: { glides: [], climbs: [] } as unknown as LoadedTrack['segments'] }],
      [],
    );
    expect(result.features).toEqual([]);
    expect(result.nameFeatures).toEqual([]);
    expect(result.bounds).toBeNull();
  });
});

describe('open-distance and route feature builders', () => {
  it('builds open-distance line features and expands bounds to include take-off cylinder', () => {
    const lines = [
      { pilotName: 'Alice', origin: { lat: -36.0, lon: 147.0 }, end: { lat: -36.1, lon: 147.1 }, distance: 12340 },
    ];
    const features = buildOpenDistanceLineFeatures(lines);
    expect(features).toHaveLength(1);
    expect(features[0].geometry).toEqual({
      type: 'LineString',
      coordinates: [[147.0, -36.0], [147.1, -36.1]],
    });
    expect(features[0].properties?.pilotName).toBe('Alice');

    const lineOnlyBounds = computeOpenDistanceBounds(lines)!;
    const withTakeoff = computeOpenDistanceBounds(lines, {
      waypoint: { lat: -36.0, lon: 147.0 },
      radius: 1000,
    })!;
    expect(withTakeoff[0][0]).toBeLessThan(lineOnlyBounds[0][0]);
    expect(withTakeoff[1][1]).toBeGreaterThan(lineOnlyBounds[1][1]);
    expect(computeOpenDistanceBounds([])).toBeNull();
  });

  it('skips best-progress route with fewer than two coordinates', () => {
    expect(buildBestProgressRouteFeatures({ coords: [{ lat: -36, lon: 147 }], distanceToGoal: 5000 })).toEqual([]);
    const built = buildBestProgressRouteFeatures({
      coords: [{ lat: -36, lon: 147 }, { lat: -36.1, lon: 147.1 }],
      distanceToGoal: 5000,
    });
    expect(built).toHaveLength(1);
    expect(built[0].properties?.label).toContain('short of goal');
  });

  it('builds waypoint point features', () => {
    const features = buildWaypointFeatures([{ id: 'w1', code: 'TP1', name: 'Ridge', lat: -36, lon: 147 }]);
    expect(features).toEqual([
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [147, -36] },
        properties: { id: 'w1', code: 'TP1', name: 'Ridge' },
      },
    ]);
  });
});

describe('extractFastestGlideSegment', () => {
  it('returns the fastest speed-label index and its spanning fix slice', () => {
    const fixes = [makeFix(0, -36, 147), makeFix(10, -36, 147.01), makeFix(20, -36, 147.02), makeFix(30, -36, 147.03)];
    const positions = fixes.map(f => ({ time: f.time }));
    const markers = [
      { type: 'speed-label', speedMps: 8 },
      { type: 'speed-label', speedMps: 14 },
      { type: 'speed-label', speedMps: 10 },
    ] as unknown as GlideMarker[];

    const result = extractFastestGlideSegment(markers, positions, fixes);
    expect(result.fastestIdx).toBe(1);
    expect(result.segmentFixes).toEqual(fixes.slice(0, 3));
  });

  it('returns empty slice when there are no speed-label markers', () => {
    const fixes = [makeFix(0, -36, 147), makeFix(10, -36, 147.01)];
    const result = extractFastestGlideSegment([], [], fixes);
    expect(result).toEqual({ fastestIdx: -1, segmentFixes: [] });
  });
});
