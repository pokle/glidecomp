/**
 * The analysis map's own sources and layers (mapbox-provider.ts): tracks,
 * the task, waypoints, hazards and the multi-track view, in drawing order.
 */
import type * as mapboxgl from 'mapbox-gl';
import type { MapColours } from '../comp-map/colours';

/** A hazard or area of interest drawn with no colour of its own: amber. */
const AREA_FEATURE_COLOUR = '#b45309';
/** Its layers, top first (the order `addCustomLayers` removes them in). */
const AREA_FEATURE_LAYERS = ['area-labels', 'area-points', 'area-line', 'area-line-casing', 'area-outline', 'area-fill'];
/** The ones a tap can land on. */
export const AREA_FEATURE_HIT_LAYERS = ['area-points', 'area-line', 'area-fill'];

/**
 * Add the sources and layers the map draws its tracks, task, waypoints and
 * hazards in. Run on every style load: a new style drops them all.
 * `colours`: draw the task and the flight as the pre-rendered map does.
 */
export function addCustomLayers(map: mapboxgl.Map, colours?: MapColours): void {
  // Remove existing custom layers to ensure correct ordering
  const customLayers = [
    'waypoint-labels',
    'waypoints',
    ...AREA_FEATURE_LAYERS,
    'multi-track-name-labels',
    'open-distance-labels',
    'open-distance-line',
    'task-segment-labels',
    'task-labels',
    'task-points',
    'highlight-segment',
    'speed-fastest-segment',
    'track-line',
    'track-line-outline',
    'task-goal-line',
    'task-exit-arrows',
    'task-cylinders-stroke',
    'task-cylinders-fill',
    'task-line-arrows',
    'task-line',
  ];
  for (const layerId of customLayers) {
    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }
  }

  // Add sources (only if they don't exist)
  // Track source with minimal simplification for visibility at all zoom levels
  if (!map.getSource('track')) {
    map.addSource('track', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      tolerance: 0.1, // Minimal simplification
    });
  }

  // Multi-track source (used when multiple tracks are loaded in 'all' view)
  if (!map.getSource('multi-track')) {
    map.addSource('multi-track', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      tolerance: 0.1,
    });
  }

  // Other sources with default simplification
  const sourcesToAdd = ['task-line', 'task-points', 'task-cylinders', 'task-exit-arrows', 'task-goal-line', 'task-segment-labels', 'highlight-segment', 'speed-fastest-segment', 'open-distance-lines', 'best-progress-route', 'multi-track-names', 'waypoints', 'area-features', 'area-feature-labels'];
  for (const sourceId of sourcesToAdd) {
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
  }

  // Its paint is given as the layer is added, never changed after: Mapbox
  // fails in the middle of a change from a colour by height to one colour.
  const paint = colours ? preRenderedPaint(colours) : {};
  const addLayer = (layer: mapboxgl.LayerSpecification) =>
    map.addLayer({ ...layer, paint: { ...layer.paint, ...paint[layer.id] } } as mapboxgl.LayerSpecification);

  // Add layers in order from bottom to top
  const width_mul = 0.7;

  // 1. Task line (dashed route with directional arrows)
  addLayer({
    id: 'task-line',
    type: 'line',
    source: 'task-line',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#f97316',
      'line-width': 2,
      'line-dasharray': [4, 4],
      'line-opacity': 0.8,
    },
  });

  // 1b. Arrow icons along task line to show direction
  if (!map.hasImage('task-arrow')) {
    const size = 20;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    // The optimized route line's colour
    ctx.beginPath();
    ctx.moveTo(size, size / 2);     // right tip
    ctx.lineTo(1, 1);               // top-left
    ctx.lineTo(1, size - 1);        // bottom-left
    ctx.closePath();
    ctx.fillStyle = colours?.ink ?? '#f97316';
    ctx.globalAlpha = 0.8;
    ctx.fill();
    const imageData = ctx.getImageData(0, 0, size, size);
    map.addImage('task-arrow', { width: size, height: size, data: new Uint8Array(imageData.data.buffer) });
  }

  addLayer({
    id: 'task-line-arrows',
    type: 'symbol',
    source: 'task-line',
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 40,
      'icon-image': 'task-arrow',
      'icon-size': 0.55,
      'icon-allow-overlap': true,
      'icon-rotation-alignment': 'map',
    },
  });

  // 2. Task cylinders fill
  addLayer({
    id: 'task-cylinders-fill',
    type: 'fill',
    source: 'task-cylinders',
    paint: {
      'fill-color': [
        'case',
        ['==', ['get', 'type'], 'SSS'], '#22c55e',
        ['==', ['get', 'type'], 'ESS'], '#eab308',
        ['==', ['get', 'type'], 'TAKEOFF'], '#3b82f6',
        '#a855f7',
      ],
      'fill-opacity': 0.15,
    },
  });

  // 3. Task cylinders stroke
  addLayer({
    id: 'task-cylinders-stroke',
    type: 'line',
    source: 'task-cylinders',
    paint: {
      'line-color': [
        'case',
        ['==', ['get', 'type'], 'SSS'], '#22c55e',
        ['==', ['get', 'type'], 'ESS'], '#eab308',
        ['==', ['get', 'type'], 'TAKEOFF'], '#3b82f6',
        '#a855f7',
      ],
      'line-width': 2,
      'line-opacity': 0.8,
    },
  });

  // 3a-bis. Exit-turnpoint arrowheads: solid outward-pointing
  // triangles on the rings of inferred exit cylinders (see
  // exitTurnpointArrowFeatures / mapbox-interactions-spec.md).
  addLayer({
    id: 'task-exit-arrows',
    type: 'fill',
    source: 'task-exit-arrows',
    paint: {
      'fill-color': '#a855f7',
      'fill-opacity': 0.9,
    },
  });

  // 3b. Goal line (LINE goals only): the line the pilot must cross,
  // drawn heavier than a cylinder stroke; its control semicircle is a
  // regular task-cylinders feature behind it.
  addLayer({
    id: 'task-goal-line',
    type: 'line',
    source: 'task-goal-line',
    layout: {
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#a855f7',
      'line-width': 4,
      'line-opacity': 0.9,
    },
  });

  // 4. Track outline (shadow for visibility)
  addLayer({
    id: 'track-line-outline',
    type: 'line',
    source: 'track',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#000000',
      // Altitude-adaptive width: wider at high altitude for depth effect
      'line-width': [
        'interpolate', ['linear'], ['zoom'],
        3, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 4 * width_mul, 1, 12 * width_mul],
        8, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 6 * width_mul, 1, 18 * width_mul],
        12, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 5 * width_mul, 1, 16 * width_mul],
      ],
      'line-opacity': 0.6,
    },
  });

  // 5. Track line with altitude-based colors and width
  addLayer({
    id: 'track-line',
    type: 'line',
    source: 'track',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      // Altitude-based coloring: brown (low) → green → cyan → sky blue (high)
      'line-color': [
        'interpolate', ['linear'], ['get', 'normalizedAlt'],
        0, '#8B5A2B',
        0.25, '#43A047',
        0.5, '#039BE5',
        0.75, '#29B6F6',
        1, '#4FC3F7',
      ],
      'line-width': [
        'interpolate', ['linear'], ['zoom'],
        3, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 2 * width_mul, 1, 6 * width_mul],
        8, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 3 * width_mul, 1, 9 * width_mul],
        12, ['interpolate', ['linear'], ['get', 'normalizedAlt'], 0, 3 * width_mul, 1, 9 * width_mul],
      ],
      'line-opacity': 0.95,
    },
  });

  // 5a-multi. Multi-track outline layer
  addLayer({
    id: 'multi-track-outline',
    type: 'line',
    source: 'multi-track',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      'visibility': 'none',
    },
    paint: {
      'line-color': '#000000',
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 4, 8, 6, 12, 5],
      'line-opacity': 0.4,
    },
  });

  // 5a-multi. Multi-track colored line layer
  addLayer({
    id: 'multi-track-line',
    type: 'line',
    source: 'multi-track',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      'visibility': 'none',
    },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 2, 8, 4, 12, 4],
      'line-opacity': 0.9,
    },
  });

  // 5b. Highlight segment (for selected events)
  addLayer({
    id: 'highlight-segment',
    type: 'line',
    source: 'highlight-segment',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#00ffff',
      'line-width': 6,
      'line-opacity': 0.9,
    },
  });

  // 5c. Speed fastest segment (red overlay for fastest speed segment)
  addLayer({
    id: 'speed-fastest-segment',
    type: 'line',
    source: 'speed-fastest-segment',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#ef4444',
      'line-width': 6,
      'line-opacity': 0.9,
    },
  });

  // 6. Task points (turnpoint circles)
  addLayer({
    id: 'task-points',
    type: 'circle',
    source: 'task-points',
    paint: {
      'circle-radius': 6,
      'circle-color': [
        'case',
        ['==', ['get', 'type'], 'SSS'], '#22c55e',
        ['==', ['get', 'type'], 'ESS'], '#eab308',
        ['==', ['get', 'type'], 'TAKEOFF'], '#3b82f6',
        '#a855f7',
      ],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });

  // 7. Task point labels
  addLayer({
    id: 'task-labels',
    type: 'symbol',
    source: 'task-points',
    layout: {
      'text-field': ['get', 'name'],
      'text-size': 20,
      'text-offset': [0, 1.5],
      'text-anchor': 'top',
    },
    paint: {
      'text-color': '#1e293b',
      'text-halo-color': '#ffffff',
      'text-halo-width': 2,
    },
  });

  // 7a. A competition's hazards and areas of interest, in the colours
  // their author drew them in: filled areas, lines on a white casing so
  // they hold on any imagery, and points. Draped on the terrain like
  // every layer here, so a line down a hill is drawn down the hill.
  // Under the waypoints: a waypoint inside a paddock stays visible.
  const areaColour: mapboxgl.ExpressionSpecification = ['coalesce', ['get', 'colour'], AREA_FEATURE_COLOUR];
  addLayer({
    id: 'area-fill',
    type: 'fill',
    source: 'area-features',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': areaColour, 'fill-opacity': 0.22 },
  });
  addLayer({
    id: 'area-outline',
    type: 'line',
    source: 'area-features',
    filter: ['==', ['geometry-type'], 'Polygon'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': areaColour, 'line-width': 2 },
  });
  addLayer({
    id: 'area-line-casing',
    type: 'line',
    source: 'area-features',
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.9 },
  });
  addLayer({
    id: 'area-line',
    type: 'line',
    source: 'area-features',
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': areaColour, 'line-width': 3.5 },
  });
  addLayer({
    id: 'area-points',
    type: 'circle',
    source: 'area-features',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 6,
      'circle-color': areaColour,
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });
  // Names, once there is room for them. One label a feature, at its
  // anchor (a source of points: a symbol on a line would repeat).
  addLayer({
    id: 'area-labels',
    type: 'symbol',
    source: 'area-feature-labels',
    minzoom: 11,
    layout: {
      'text-field': ['get', 'name'],
      'text-size': 12,
      'text-max-width': 9,
      'text-offset': [0, 0.9],
      'text-anchor': 'top',
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': '#1e293b',
      'text-halo-color': '#ffffff',
      'text-halo-width': 1.8,
    },
  });

  // 7b. Pickable waypoint markers (task route editor) — loaded from a
  // waypoint file, drawn as secondary slate dots the user can click to
  // add as turnpoints. Labels appear only when zoomed in, to avoid
  // clutter when a whole regional database is on screen.
  addLayer({
    id: 'waypoints',
    type: 'circle',
    source: 'waypoints',
    paint: {
      'circle-radius': 5,
      'circle-color': '#64748b',
      'circle-stroke-width': 1.5,
      'circle-stroke-color': '#ffffff',
      'circle-opacity': 0.9,
    },
  });
  addLayer({
    id: 'waypoint-labels',
    type: 'symbol',
    source: 'waypoints',
    minzoom: 10,
    layout: {
      'text-field': ['get', 'code'],
      'text-size': 11,
      'text-offset': [0, 1.1],
      'text-anchor': 'top',
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': '#475569',
      'text-halo-color': '#ffffff',
      'text-halo-width': 1.5,
    },
  });

  // 8. Task segment distance labels
  addLayer({
    id: 'task-segment-labels',
    type: 'symbol',
    source: 'task-segment-labels',
    layout: {
      'text-field': ['get', 'distance'],
      'text-size': 16,
      'text-rotate': ['get', 'bearing'],
      'text-rotation-alignment': 'map',
      'text-offset': [0, 0],
      'text-anchor': 'center',
    },
    paint: {
      'text-color': '#f97316',
      'text-halo-color': '#eeeeee',
      'text-halo-width': 2,
    },
  });

  // 9. Open-distance scored lines (take-off exit → furthest fix, per pilot)
  addLayer({
    id: 'open-distance-line',
    type: 'line',
    source: 'open-distance-lines',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#f97316',
      'line-width': 2,
      'line-dasharray': [4, 4],
      'line-opacity': 0.8,
    },
  });

  // 9b. Distance label riding along each open-distance line
  addLayer({
    id: 'open-distance-labels',
    type: 'symbol',
    source: 'open-distance-lines',
    layout: {
      'symbol-placement': 'line-center',
      'text-field': ['get', 'label'],
      'text-size': 16,
      'text-offset': [0, -0.8],
    },
    paint: {
      'text-color': '#f97316',
      'text-halo-color': '#eeeeee',
      'text-halo-width': 2,
    },
  });

  // 9c. Landed-out routed distance-to-goal line (best-progress point →
  // un-reached turnpoints → goal). Solid amber so it reads as distinct
  // from the dashed orange task line it runs alongside.
  addLayer({
    id: 'best-progress-route-line',
    type: 'line',
    source: 'best-progress-route',
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': '#f59e0b',
      'line-width': 2.5,
      'line-opacity': 0.9,
    },
  });

  // 9d. Remaining-distance label riding along the best-progress route
  addLayer({
    id: 'best-progress-route-label',
    type: 'symbol',
    source: 'best-progress-route',
    layout: {
      'symbol-placement': 'line-center',
      'text-field': ['get', 'label'],
      'text-size': 15,
      'text-offset': [0, -0.8],
    },
    paint: {
      'text-color': '#b45309',
      'text-halo-color': '#ffffff',
      'text-halo-width': 2,
    },
  });

  // 10. Pilot name at each track's landing point (multi-track mode) so
  // tracks are attributable when the whole field is on screen
  addLayer({
    id: 'multi-track-name-labels',
    type: 'symbol',
    source: 'multi-track-names',
    layout: {
      'text-field': ['get', 'name'],
      'text-size': 13,
      'text-anchor': 'left',
      'text-offset': [0.6, 0],
    },
    paint: {
      'text-color': ['get', 'color'],
      'text-halo-color': '#ffffff',
      'text-halo-width': 2,
    },
  });

  if (colours) {
    for (const [line, source] of MEASURED) {
      map.addLayer(
        {
          id: `${line}-halo`,
          type: 'line',
          source,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': colours.halo, 'line-width': 5 },
        },
        line,
      );
    }
  }
}

/** An SVG dash, in pixels, as Mapbox counts one: in widths of the line. */
const dash = (width: number, ...px: number[]) => px.map((v) => v / width);

/** Their lines are of a distance nobody flew. */
const MEASURED = [
  ['open-distance-line', 'open-distance-lines'],
  ['best-progress-route-line', 'best-progress-route'],
] as const;

/**
 * What the task and the flight are painted with, by layer, on the map a
 * reader opens from a pre-rendered one: that map's colours and weights
 * (comp/RouteLines.tsx and score-detail/FlightMap.tsx), so that little
 * changes under them. The cylinders are one colour, whatever their type.
 */
function preRenderedPaint({ ink, halo, track, measured }: MapColours): Record<string, object> {
  const text = { 'text-color': ink, 'text-halo-color': halo };
  const measuredLine = { 'line-color': measured, 'line-width': 2.25, 'line-opacity': 1, 'line-dasharray': dash(2.25, 1, 5) };
  return {
    'task-cylinders-fill': { 'fill-color': ink, 'fill-opacity': 0.05 },
    'task-cylinders-stroke': { 'line-color': ink, 'line-width': 1.25, 'line-opacity': 0.7 },
    'task-line': { 'line-color': ink, 'line-width': 1.25, 'line-opacity': 0.7, 'line-dasharray': dash(1.25, 5, 4) },
    'task-exit-arrows': { 'fill-color': ink },
    'task-goal-line': { 'line-color': ink },
    'task-points': { 'circle-color': ink, 'circle-radius': 2.5, 'circle-stroke-width': 0 },
    'task-labels': text,
    'task-segment-labels': text,
    'track-line-outline': { 'line-color': halo, 'line-width': 5, 'line-opacity': 1 },
    // The climbs heavier (buildClimbTrackFeatures).
    'track-line': { 'line-color': track, 'line-width': ['case', ['get', 'climb'], 4.5, 2.25], 'line-opacity': 1 },
    'open-distance-line': measuredLine,
    'open-distance-labels': text,
    'best-progress-route-line': measuredLine,
    'best-progress-route-label': text,
  };
}
