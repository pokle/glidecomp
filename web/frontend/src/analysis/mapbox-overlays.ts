/**
 * GeoJSON feature builders, source/layer helpers, and glide-label occlusion
 * logic shared by `mapbox-provider.ts`.
 */
import type * as mapboxgl from 'mapbox-gl';
import {
  areaFeatureAnchor,
  metresPerDegree,
  type AreaFeatureCollection,
  type GlideMarker,
  type IGCFix,
} from '@glidecomp/engine';
import type { TrackStanding } from './field-scores';
import { trackLineFeatures } from './map-geometry';
import type {
  BestProgressRoute,
  FixRange,
  LoadedTrack,
  MapWaypoint,
  OpenDistanceLine,
} from './map-provider';
import {
  computeOccludedLabels,
  updateGlideLabelElement,
  type LabelScreenPos,
} from './map-provider-shared';
import { getRankColor } from './map-scrubber';
import { formatDistance } from './units-browser';

export const TASK_LAYER_IDS = [
  'task-line',
  'task-line-arrows',
  'task-cylinders-fill',
  'task-cylinders-stroke',
  'task-exit-arrows',
  'task-goal-line',
  'task-points',
  'task-labels',
  'task-segment-labels',
] as const;

export const TASK_SOURCE_IDS = [
  'task-line',
  'task-points',
  'task-cylinders',
  'task-exit-arrows',
  'task-goal-line',
  'task-segment-labels',
] as const;

export const TRACK_LAYER_IDS = ['track-line', 'track-line-outline'] as const;

export const TRACK_HIDE_LAYER_IDS = [
  'track-line',
  'track-line-outline',
  'highlight-segment',
] as const;

export const MULTI_TRACK_LAYER_IDS = ['multi-track-line', 'multi-track-outline'] as const;

/** Set GeoJSON data on a named source, guarding against missing sources. */
export function updateGeoJSONSource(
  map: mapboxgl.Map,
  sourceId: string,
  features: GeoJSON.Feature[],
): void {
  (map.getSource(sourceId) as mapboxgl.GeoJSONSource)?.setData({
    type: 'FeatureCollection',
    features,
  });
}

/** Clear each named GeoJSON source to an empty FeatureCollection. */
export function clearGeoJSONSources(map: mapboxgl.Map, sourceIds: readonly string[]): void {
  for (const sourceId of sourceIds) {
    updateGeoJSONSource(map, sourceId, []);
  }
}

/** Toggle Mapbox layout visibility for a list of layers, skipping missing ones. */
export function setLayersVisibility(
  map: mapboxgl.Map,
  layerIds: readonly string[],
  visibility: 'visible' | 'none',
): void {
  for (const layerId of layerIds) {
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, 'visibility', visibility);
    }
  }
}

/**
 * Build the altitude-coloured LineString features for a track. Consecutive
 * fixes are batched into multi-point segments for reliable rendering:
 * individual 2-point segments get dropped at Mapbox vector tile boundaries,
 * causing visible breaks on long flights. ~500 segments balances visual
 * fidelity of altitude-based styling with rendering robustness.
 *
 * `altRange`/`minAlt` are passed in (rather than derived from `fixes`) so a
 * clipped track can keep the full flight's colour normalisation.
 */
export function buildTrackFeatures(
  fixes: IGCFix[],
  altRange: number,
  minAlt: number,
): GeoJSON.Feature[] {
  return trackLineFeatures(fixes, { minAlt, maxAlt: minAlt + altRange, altRange });
}

/**
 * The track in one colour, and over it each climb, marked `climb`: the
 * pre-rendered map's track, for a map in its colours. `fixes` may be the
 * flight cut at a moment.
 */
export function buildClimbTrackFeatures(fixes: IGCFix[], climbs: readonly FixRange[]): GeoJSON.Feature[] {
  const last = fixes.length - 1;
  const line = (from: number, to: number, climb: boolean): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { climb },
    geometry: {
      type: 'LineString',
      coordinates: fixes.slice(from, to + 1).map((f) => [f.longitude, f.latitude]),
    },
  });
  return [
    line(0, last, false),
    ...climbs.filter((c) => c.startIndex < last).map((c) => line(c.startIndex, Math.min(c.endIndex, last), true)),
  ];
}

export interface MultiTrackFeatureSet {
  features: GeoJSON.Feature[];
  nameFeatures: GeoJSON.Feature[];
  bounds: [[number, number], [number, number]] | null;
}

/** Build GeoJSON lines, landing-point name labels, and combined bounds for multi-track view. */
export function buildMultiTrackFeatures(
  tracks: LoadedTrack[],
  standings: TrackStanding[],
): MultiTrackFeatureSet {
  const features: GeoJSON.Feature[] = [];
  const nameFeatures: GeoJSON.Feature[] = [];
  const allBounds = { minLat: 90, maxLat: -90, minLon: 180, maxLon: -180 };

  for (let ti = 0; ti < tracks.length; ti++) {
    const track = tracks[ti];
    const rank = standings.find(s => s.trackKey === track.filename)?.rank ?? null;
    // Colour by position in the visible set, not original rank
    const color = getRankColor(ti + 1, tracks.length);

    // Build one LineString per track
    const coordinates: [number, number][] = [];
    for (const fix of track.fixes) {
      coordinates.push([fix.longitude, fix.latitude]);
      if (fix.latitude < allBounds.minLat) allBounds.minLat = fix.latitude;
      if (fix.latitude > allBounds.maxLat) allBounds.maxLat = fix.latitude;
      if (fix.longitude < allBounds.minLon) allBounds.minLon = fix.longitude;
      if (fix.longitude > allBounds.maxLon) allBounds.maxLon = fix.longitude;
    }

    if (coordinates.length > 1) {
      features.push({
        type: 'Feature',
        properties: { color, trackIndex: ti, pilotName: track.pilotName, rank },
        geometry: { type: 'LineString', coordinates },
      });

      // Name the track at its landing point (detected landing event,
      // else the final fix) so tracks are attributable at a glance
      const landing = track.events.find(e => e.type === 'landing');
      const landingDetails = landing?.details as { fixIndex?: number } | undefined;
      const landingFix = track.fixes[landingDetails?.fixIndex ?? track.fixes.length - 1]
        ?? track.fixes[track.fixes.length - 1];
      nameFeatures.push({
        type: 'Feature',
        properties: { name: track.pilotName, color },
        geometry: { type: 'Point', coordinates: [landingFix.longitude, landingFix.latitude] },
      });
    }
  }

  return {
    features,
    nameFeatures,
    bounds: features.length > 0
      ? [[allBounds.minLon, allBounds.minLat], [allBounds.maxLon, allBounds.maxLat]]
      : null,
  };
}

/** Build GeoJSON LineString features for open-distance scored lines. */
export function buildOpenDistanceLineFeatures(lines: OpenDistanceLine[]): GeoJSON.Feature[] {
  return lines.map((line) => ({
    type: 'Feature' as const,
    properties: {
      pilotName: line.pilotName,
      label: formatDistance(line.distance, { decimals: 1 }).withUnit,
    },
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [line.origin.lon, line.origin.lat],
        [line.end.lon, line.end.lat],
      ],
    },
  }));
}

/**
 * Bounding box covering open-distance lines and (when present) the take-off
 * cylinder so its extent is not cut off when no track is loaded.
 */
export function computeOpenDistanceBounds(
  lines: OpenDistanceLine[],
  takeoff?: { waypoint: { lat: number; lon: number }; radius: number },
): [[number, number], [number, number]] | null {
  if (lines.length === 0) return null;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  const extend = (lon: number, lat: number) => {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  };
  for (const line of lines) {
    extend(line.origin.lon, line.origin.lat);
    extend(line.end.lon, line.end.lat);
  }
  if (takeoff) {
    const { mPerDegLat, mPerDegLon } = metresPerDegree(takeoff.waypoint.lat);
    const latD = takeoff.radius / mPerDegLat;
    const lonD = takeoff.radius / mPerDegLon;
    extend(takeoff.waypoint.lon - lonD, takeoff.waypoint.lat - latD);
    extend(takeoff.waypoint.lon + lonD, takeoff.waypoint.lat + latD);
  }
  return [[minLon, minLat], [maxLon, maxLat]];
}

/** Build the GeoJSON feature list for a landed-out routed distance-to-goal line. */
export function buildBestProgressRouteFeatures(route: BestProgressRoute): GeoJSON.Feature[] {
  if (route.coords.length < 2) return [];
  const label = `${formatDistance(route.distanceToGoal, { decimals: 1 }).withUnit} short of goal`;
  return [
    {
      type: 'Feature' as const,
      properties: { label },
      geometry: {
        type: 'LineString' as const,
        coordinates: route.coords.map((c) => [c.lon, c.lat]),
      },
    },
  ];
}

/** Build geometry and anchor-label features for hazards and areas of interest. */
export function buildAreaFeatureCollections(collection: AreaFeatureCollection): {
  features: GeoJSON.Feature[];
  labelFeatures: GeoJSON.Feature[];
} {
  return {
    features: collection.features.map((f) => ({
      type: 'Feature' as const,
      geometry: f.geometry,
      properties: { id: f.id, ...f.properties },
    })),
    labelFeatures: collection.features
      .filter((f) => f.properties.name)
      .map((f) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: areaFeatureAnchor(f.geometry) },
        properties: { name: f.properties.name },
      })),
  };
}

/** Build GeoJSON point features for pickable waypoints. */
export function buildWaypointFeatures(waypoints: MapWaypoint[]): GeoJSON.Feature[] {
  return waypoints.map((w) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [w.lon, w.lat] },
    properties: { id: w.id, code: w.code, name: w.name },
  }));
}

/**
 * Find the fastest speed-label marker and the slice of fixes spanning it.
 */
export function extractFastestGlideSegment(
  markers: GlideMarker[],
  positions: { time: number }[],
  fixes: IGCFix[],
): { fastestIdx: number; segmentFixes: IGCFix[] } {
  let fastestIdx = -1;
  let maxSpeed = -1;
  for (let i = 0; i < markers.length; i++) {
    if (markers[i].type === 'speed-label' && (markers[i].speedMps ?? 0) > maxSpeed) {
      maxSpeed = markers[i].speedMps ?? 0;
      fastestIdx = i;
    }
  }

  if (fastestIdx < 0 || positions.length === 0 || fixes.length === 0) {
    return { fastestIdx, segmentFixes: [] };
  }

  const startTime = fastestIdx > 0 ? positions[fastestIdx - 1].time : fixes[0].time;
  const endTime = fastestIdx + 1 < positions.length ? positions[fastestIdx + 1].time : fixes[fixes.length - 1].time;

  let startFixIdx = 0;
  for (let i = 0; i < fixes.length; i++) {
    if (fixes[i].time >= startTime) { startFixIdx = i; break; }
  }
  let endFixIdx = fixes.length - 1;
  for (let i = 0; i < fixes.length; i++) {
    if (fixes[i].time >= endTime) { endFixIdx = i; break; }
  }

  return { fastestIdx, segmentFixes: fixes.slice(startFixIdx, endFixIdx + 1) };
}

/** Hide glide speed labels when zoomed out and resolve screen-space collisions. */
export function updateGlideLabelVisibility(
  map: mapboxgl.Map,
  activeMarkers: mapboxgl.Marker[],
  speedOverlayMarkers: mapboxgl.Marker[],
): void {
  const zoom = map.getZoom();

  // Collect all label markers that would pass zoom/sparse checks, with screen positions
  interface LabelInfo { el: HTMLElement; labelIndex: number; markerIdx: number; source: 'active' | 'overlay'; }
  const visibleLabels: LabelInfo[] = [];

  for (let i = 0; i < activeMarkers.length; i++) {
    const el = activeMarkers[i].getElement();
    if (el.dataset.glideLabel === 'true') {
      const labelIndex = parseInt(el.dataset.labelIndex || '0', 10);
      visibleLabels.push({ el, labelIndex, markerIdx: i, source: 'active' });
    }
  }

  // speedOverlayMarkers: alternating chevron (2*i) and label (2*i+1)
  for (let i = 0; i < speedOverlayMarkers.length; i++) {
    const el = speedOverlayMarkers[i].getElement();
    if (el.dataset.glideLabel === 'true') {
      const labelIndex = parseInt(el.dataset.labelIndex || '0', 10);
      visibleLabels.push({ el, labelIndex, markerIdx: i, source: 'overlay' });
    }
  }

  // Build screen positions for labels that pass zoom/sparse filters
  const screenPositions: LabelScreenPos[] = [];
  const labelInfoByIndex = new Map<number, LabelInfo>();

  for (const info of visibleLabels) {
    const { el, labelIndex } = info;
    // Set format (compact vs detail) — skip zoom-based hiding since collision detection handles it
    updateGlideLabelElement(el, zoom, labelIndex, false, true);

    // Project to screen
    const marker = info.source === 'active' ? activeMarkers[info.markerIdx] : speedOverlayMarkers[info.markerIdx];
    const lngLat = marker.getLngLat();
    const point = map.project(lngLat);

    screenPositions.push({
      index: labelIndex,
      x: point.x,
      y: point.y,
      isFastest: el.dataset.fastest === 'true',
    });
    labelInfoByIndex.set(labelIndex, info);
  }

  // Compute which labels to hide due to overlap
  const occluded = computeOccludedLabels(screenPositions, zoom);

  // Apply occlusion: hide occluded labels and their paired chevrons
  for (const labelIndex of occluded) {
    const info = labelInfoByIndex.get(labelIndex);
    if (!info) continue;
    info.el.style.display = 'none';

    // Hide paired chevron (chevron is at markerIdx - 1 in speedOverlayMarkers)
    if (info.source === 'overlay' && info.markerIdx > 0) {
      const chevronEl = speedOverlayMarkers[info.markerIdx - 1].getElement();
      if (!chevronEl.dataset.glideLabel) {
        chevronEl.style.display = 'none';
      }
    }
  }

  // Show chevrons for non-occluded labels
  for (const [labelIndex, info] of labelInfoByIndex) {
    if (occluded.has(labelIndex)) continue;
    if (info.source === 'overlay' && info.markerIdx > 0) {
      const chevronEl = speedOverlayMarkers[info.markerIdx - 1].getElement();
      if (!chevronEl.dataset.glideLabel) {
        chevronEl.style.display = '';
      }
    }
  }
}
