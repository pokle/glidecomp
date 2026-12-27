// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * What the map itself says about a point: the nearest named label and the
 * nearest peak label rendered around it, read from the tiles already loaded
 * (no network request).
 *
 * Two places ask. Add from map, on the waypoints and route editors
 * (`mapbox-provider.ts`), and the point popup's Add waypoint links
 * (`point-coordinates.ts`), which pre-fill the same fields the same way.
 */

import type * as mapboxgl from 'mapbox-gl';
import { ellipsoidDistance } from '@glidecomp/engine';
import type { PickedPeak } from './map-provider';

// How far (screen px) from an add-waypoint tap to look for a named label —
// slightly wider than the 44px waypoint-pick tolerance since labels render
// offset from the feature they name.
const PLACE_NAME_SEARCH_RADIUS_PX = 56;

// A peak label this tight (screen px) to the tap is close enough to auto-snap
// to — the same finger-width constant as waypoint picking. This is the
// screen-space half of the auto-snap rule; the metre cap (route-editor's
// AUTO_SNAP_MAX_DISTANCE_M) is the other half, and both must pass. Peaks that
// fall in the wider label-search box but fail this become opt-in offers.
const PEAK_AUTO_SNAP_RADIUS_PX = 44;

// Mapbox Streets v8 source layers that carry useful point names, for the
// classic styles (satellite/streets/light/dark). Filtering by source layer
// instead of style layer id keeps this working across styles, whose layer
// ids differ.
const PLACE_NAME_SOURCE_LAYERS = new Set([
  'natural_label', // peaks, ridges, water bodies
  'poi_label', // parks, landmarks
  'place_label', // settlements, localities
  'airport_label',
]);

/**
 * Whether a rendered label feature is a peak (the only feature we snap to).
 * A label comes in one of two shapes depending on the style's engine: classic
 * styles carry a `natural_label` source layer whose `class` distinguishes peaks
 * (`landform`) from water/wetland/glacier; Mapbox-Standard-based styles (the
 * default Outdoors style) return featuresets with no source layer but a
 * `group` of `natural-point` for summit nodes.
 */
function isPeakLabel(f: mapboxgl.GeoJSONFeature): boolean {
  const props = f.properties ?? {};
  if (props.group === 'natural-point') return true; // Standard featureset
  if (f.sourceLayer === 'natural_label') return props.class === 'landform';
  return false;
}

export interface NearbyLabels {
  /** Nearest named point label (peak, locality, POI) — the name suggestion. */
  placeName?: string;
  /** Nearest peak label — the snap-to-peak candidate. */
  peak?: PickedPeak;
}

/**
 * The nearest named point label and the nearest peak label rendered around a
 * screen point, from the already-loaded map data (no network request).
 * Best-effort by design: only finds labels the current style renders at the
 * current zoom.
 *
 * A label feature comes in one of two shapes depending on the style's engine:
 * classic styles return vector-tile features whose `sourceLayer` names a
 * streets-v8 label layer; Mapbox-Standard-based styles (the default Outdoors
 * style) return featureset results with NO source/sourceLayer at all, e.g.
 * `{ name, class: 'landform', group: 'natural-point' }` for a peak. Features
 * from our own GeoJSON layers (waypoint markers, tracks) always carry their
 * source id, so requiring "no source" excludes them on the Standard path.
 */
export function findNearbyLabels(
  map: mapboxgl.Map,
  point: { x: number; y: number },
  tap: { lat: number; lng: number },
): NearbyLabels {
  const r = PLACE_NAME_SEARCH_RADIUS_PX;
  let features: mapboxgl.GeoJSONFeature[];
  try {
    features = map.queryRenderedFeatures([
      [point.x - r, point.y - r],
      [point.x + r, point.y + r],
    ]);
  } catch {
    return {};
  }
  let bestName: string | undefined;
  let bestNameDist = Infinity;
  let peak: PickedPeak | undefined;
  let bestPeakDist = Infinity;
  for (const f of features) {
    // Line/area labels (rivers, ridgelines) have no single "here" — skip them.
    if (f.geometry.type !== 'Point') continue;
    const name = f.properties?.name;
    if (typeof name !== 'string' || name.length === 0) continue;
    const isStyleLabel = f.sourceLayer
      ? PLACE_NAME_SOURCE_LAYERS.has(f.sourceLayer)
      : !f.source;
    if (!isStyleLabel) continue;
    const [lon, lat] = f.geometry.coordinates as [number, number];
    const p = map.project([lon, lat]);
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d < bestNameDist) {
      bestNameDist = d;
      bestName = name;
    }
    if (isPeakLabel(f) && d < bestPeakDist) {
      bestPeakDist = d;
      // Prefer the style's surveyed summit elevation (classic peak labels carry
      // it); the Standard style doesn't, so fall back to the terrain DEM read
      // AT the summit rather than at the tap.
      const surveyed = Number(f.properties?.elevation_m);
      const elevation = Number.isFinite(surveyed)
        ? surveyed
        : map.queryTerrainElevation([lon, lat], { exaggerated: false }) ?? undefined;
      peak = {
        name,
        lat,
        lon,
        distanceM: ellipsoidDistance(tap.lat, tap.lng, lat, lon),
        elevation: elevation ?? undefined,
        withinTapPx: d <= PEAK_AUTO_SNAP_RADIUS_PX,
      };
    }
  }
  return { placeName: bestName, peak };
}
