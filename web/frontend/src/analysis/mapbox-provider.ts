/**
 * MapBox Provider
 *
 * MapBox GL JS implementation of the MapProvider interface.
 * Handles rendering of flight tracks, task turnpoints, and events.
 * Supports 3D track rendering via Threebox, which is loaded on demand: it is
 * about 730 KB (its own copy of three.js), and only the analysis page's 3D
 * views draw with it, so a map that never draws in 3D never downloads it.
 */

import * as mapboxgl from 'mapbox-gl';
import { createThreeboxHost } from './mapbox-3d';
import { createCompassControl } from './map-compass';
import { installFraming } from './map-framing';
import { addCustomLayers, AREA_FEATURE_HIT_LAYERS } from './mapbox-layers';
import { taskMapFeatures } from './map-geometry';
import { MAP_COLOURS } from '../comp-map/colours';
import { PRESET_EASE_MS, trackBearingAt } from './map-camera';
import {
  getBoundingBox, getEventStyle, calculateGlideMarkers, calculateGlidePositions, getSegmentLengthMeters,
  type IGCFix, type XCTask, type FlightEvent, type GlideContext, type TurnpointSequenceResult, type AreaFeatureCollection,
} from '@glidecomp/engine';
import type { TrackStanding } from './field-scores';
import type { MapProvider, MapBounds, MapCamera, MapPickDetails, LoadedTrack, OpenDistanceLine, BestProgressRoute, FixRange } from './map-provider';
import { config } from './config';
import { createCameraSaver } from './camera-saver';
import {
  KEY_EVENT_TYPES,
  MAP_FONT_FAMILY,
  findNearestFixIndex as sharedFindNearestFixIndex,
  createGlideLegend, showGlideLegend as sharedShowGlideLegend,
  createTrackPointHUD, updateTrackPointHUD, hideTrackPointHUD as sharedHideTrackPointHUD,
  CROSSHAIR_MAP_SVG,
  buildTrackPointHUDData, buildNextTurnpointContext, ensureTurnpointCache,
  calculateAltitudeRange,
} from './map-provider-shared';
import { createMapAnnotationLayer, type MapAnnotationLayer } from './map-annotations';
import { html, renderInto } from '../render-html';
import { attachPointCoordinates } from './point-coordinates';
import { findNearbyLabels } from './map-labels';
import { createAltitudeScrubber, createMultiTrackScrubberStrip } from './map-scrubber';
import {
  TERRAIN_EXAGGERATION,
  addTerrainAndSky,
  resolveInitialMapboxStyle,
  resolveMapboxStyleUrl,
  MapBoxStyleControl,
  CameraPresetControl,
  computeDroneCamera,
  computeCameraPresetPose,
  computePresetFollowBearing,
  type CameraPreset,
} from './mapbox-controls';
import {
  buildAreaFeaturePopupContent,
  buildEventPopupContent,
  createEventDotElement,
  createEventMarkerElement,
  createTrackScrubDotElement,
  createHudCrosshairMarker,
  ensureThrobAnimationStyle,
  createEventEndpointMarkerElement,
  addGlideMarkerPair,
} from './mapbox-popups';
import {
  TASK_LAYER_IDS,
  TASK_SOURCE_IDS,
  TRACK_LAYER_IDS,
  TRACK_HIDE_LAYER_IDS,
  MULTI_TRACK_LAYER_IDS,
  updateGeoJSONSource,
  clearGeoJSONSources,
  setLayersVisibility,
  buildTrackFeatures,
  buildClimbTrackFeatures,
  buildMultiTrackFeatures,
  buildOpenDistanceLineFeatures,
  computeOpenDistanceBounds,
  buildBestProgressRouteFeatures,
  buildAreaFeatureCollections,
  buildWaypointFeatures,
  extractFastestGlideSegment,
  updateGlideLabelVisibility as sharedUpdateGlideLabelVisibility,
} from './mapbox-overlays';
import { createTrack3DRenderer } from './mapbox-track-3d';

const MAPBOX_ACCESS_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

/**
 * Create a MapBox map provider
 */
export function createMapBoxProvider(
  container: HTMLElement,
  options: import('./map-provider').MapProviderOptions = {},
): Promise<MapProvider> {
  const appControls = options.appControls ?? true;
  const pointCoordinates = options.pointCoordinates ?? true;
  const persistCamera = options.persistCamera ?? true;
  const terrain = options.terrain ?? true;
  return new Promise((resolve, reject) => {
    try {
      // Get saved or default style
      const initialStyle = resolveInitialMapboxStyle(config.getPreferences().mapStyle);
      let mapStyle = initialStyle;
      /** The pre-rendered map's colours for the ground on show; undefined:
       * this map's own. */
      const colours = () =>
        options.preRenderedColours ? MAP_COLOURS[mapStyle.dark ? 'dark' : 'light'] : undefined;

      // A camera handed over from another instance of this map (see
      // MapCamera) beats everything: the persisted location is debounced by
      // seconds and shared app-wide, so it cannot say "carry on from here".
      // Next, the `bounds` the caller knows: the map opens on the ground it
      // will show, so it never loads the tiles of a view it flies away from.
      const handover = options.camera;
      const savedLocation = options.bounds ? null : config.getMapLocation();
      const opening: Partial<mapboxgl.MapOptions> = handover
        ? {
            center: [handover.lon, handover.lat],
            zoom: handover.zoom,
            pitch: handover.pitch,
            bearing: handover.bearing,
          }
        : options.bounds
          ? // Flat and north up, as every fit (fitBounds) leaves the map.
            { bounds: options.bounds, fitBoundsOptions: { padding: 50 } }
          : {
              center: savedLocation?.center,
              zoom: savedLocation?.zoom ?? 2,
              pitch: savedLocation?.pitch ?? 45,
              bearing: savedLocation?.bearing ?? 0,
            };
      const map = new mapboxgl.Map({
        container,
        accessToken: MAPBOX_ACCESS_TOKEN,
        style: resolveMapboxStyleUrl(initialStyle, terrain),
        ...opening,
        maxPitch: 85,
        localFontFamily: MAP_FONT_FAMILY,
      });

      // Fits and flights remembered, so a resize can keep the view (map-framing.ts).
      const framing = installFraming(map);

      // The 3D view's compass: tilts and turns with the camera.
      const compass = createCompassControl(map);

      // State
      let boundsChangeCallback: (() => void) | null = null;
      let currentFixes: IGCFix[] = [];
      let currentClimbs: readonly FixRange[] = [];
      let currentTask: XCTask | null = null;
      let currentEvents: FlightEvent[] = [];
      const eventMarkers: mapboxgl.Marker[] = [];
      let activePopup: mapboxgl.Popup | null = null;
      let activeMarkers: mapboxgl.Marker[] = [];
      let glideLegendElement: HTMLElement | null = null;
      let hudElement: HTMLElement | null = null;

      // Track time-scrub state (the score-details scrubber): the 2D track is
      // clipped to fixes[0..N] with a position dot at N. Geometry rebuilds
      // are rAF-batched so slider drags cost at most one rebuild per frame.
      let trackScrubIndex: number | null = null;
      let trackScrubMarker: mapboxgl.Marker | null = null;
      let trackScrubRaf: number | null = null;

      // False until the map's first load; a style load after it is a change
      // of style, which has to put the data back.
      let isInitialLoad = true;
      // 3D rendering state. `three.tb` stays null until something is first
      // drawn in 3D (mapbox-3d.ts).
      const three = createThreeboxHost(map, () => !isInitialLoad);
      const track3D = createTrack3DRenderer(map, three);
      let is3DMode = false;

      // Drone follow camera state
      let currentFixIndex = 0;
      let scrubberElement: HTMLElement | null = null;

      // Camera follow state — tracks previous target to compute translation delta
      let cameraPrevLng = 0;
      let cameraPrevLat = 0;
      let cameraPrevAlt = 0;

      // Camera preset state
      let activeCameraPreset: CameraPreset = 'side';

      // Task visibility state
      let isTaskVisible = true;

      // Track visibility state
      let isTrackVisible = true;

      // Speed overlay state (separate from activeMarkers so it persists across event selections)
      let isSpeedOverlayActive = false;

      // Multi-track state
      let multiTrackData: LoadedTrack[] = [];
      // Open-distance scored lines (take-off exit → furthest fix, per pilot)
      let openDistanceLineData: OpenDistanceLine[] = [];
      // Landed-out routed distance-to-goal line (best-progress → TPs → goal)
      let bestProgressRouteData: BestProgressRoute | null = null;
      let multiTrackClickCallback: ((trackIndex: number, fixIndex: number) => void) | null = null;
      let isMultiTrackMode = false;
      let speedOverlayMarkers: mapboxgl.Marker[] = [];

      // HUD crosshair marker (separate from activeMarkers so segment markers aren't cleared)
      let hudCrosshairMarker: mapboxgl.Marker | null = null;

      function clearHudCrosshair(): void {
        if (hudCrosshairMarker) {
          hudCrosshairMarker.remove();
          hudCrosshairMarker = null;
        }
      }

      // Cached turnpoint sequence and optimized path (invalidated on track/task change)
      let cachedSequenceResult: TurnpointSequenceResult | null = null;
      let cachedOptimizedPath: { lat: number; lon: number }[] | null = null;

      // Pickable waypoint markers (task route editor); replayed on style reload
      type MapWaypoint = import('./map-provider').MapWaypoint;
      let waypointsData: MapWaypoint[] = [];
      // A tap this many screen px from a waypoint still picks it — sized for a
      // finger, so exact aim at the small marker is never required on touch.
      const WAYPOINT_TAP_TOLERANCE_PX = 44;

      // A competition's hazards and areas of interest; replayed on style reload
      let areaFeaturesData: AreaFeatureCollection | null = null;
      // A tap this many screen px from a line or a point still chooses it.
      const AREA_FEATURE_TAP_PX = 10;

      // Click callbacks (mutable refs — registered once, updated via setter)
      let trackClickCallback: ((fixIndex: number) => void) | null = null;
      let turnpointClickCallback: ((turnpointIndex: number) => void) | null = null;
      let mapClickCallback: ((lat: number, lon: number, details?: MapPickDetails) => void) | null = null;
      let waypointsClickCallback: ((waypoint: MapWaypoint) => void) | null = null;

      // Annotation layer (created after map loads)
      let annotationLayer: MapAnnotationLayer | null = null;

      // The 'load' latch. The provider object cannot be handed back until the
      // style is up AND the object itself exists, and those two happen at
      // opposite ends of this function. Recording that 'load' fired — rather
      // than reaching forward for a `const` that may not be initialised yet —
      // makes the order between them irrelevant.
      let mapLoaded = false;
      let onMapLoaded: (() => void) | null = null;

      /** Hide glide speed labels when zoomed out and resolve screen-space collisions. */
      function updateGlideLabelVisibility(): void {
        sharedUpdateGlideLabelVisibility(map, activeMarkers, speedOverlayMarkers);
      }

      /** Lazily create and show/hide the glide legend */
      function showGlideLegend(show: boolean): void {
        if (show && !glideLegendElement) {
          glideLegendElement = createGlideLegend(container);
          glideLegendElement.style.display = 'none';
        }
        sharedShowGlideLegend(glideLegendElement, show);
      }

      /**
       * Resolve target altitude at a point — try terrain first, fall back to turnpoint altSmoothed.
       */
      function getElevationAtPoint(lat: number, lon: number, turnpointAltSmoothed: number | undefined): number | null {
        const terrainElev = map.queryTerrainElevation([lon, lat], { exaggerated: false });
        if (terrainElev != null) return terrainElev;
        if (turnpointAltSmoothed != null) return turnpointAltSmoothed;
        return null;
      }

      /**
       * Get the GlideContext for a glide starting at glideStartTime.
       * Finds the next turnpoint after the last one reached before glideStartTime.
       */
      function getNextTurnpointContext(glideStartTime: number): GlideContext | undefined {
        if (!currentTask || currentFixes.length === 0) return undefined;

        const cache = ensureTurnpointCache(currentTask, currentFixes, {
          sequenceResult: cachedSequenceResult,
          optimizedPath: cachedOptimizedPath,
        });
        cachedSequenceResult = cache.sequenceResult;
        cachedOptimizedPath = cache.optimizedPath;

        return buildNextTurnpointContext(
          currentTask, currentFixes, cache.sequenceResult, cache.optimizedPath,
          glideStartTime, getElevationAtPoint,
        );
      }

      /** Remove all speed overlay markers from the map (does not change isSpeedOverlayActive) */
      function clearSpeedOverlay(): void {
        for (const marker of speedOverlayMarkers) {
          marker.remove();
        }
        speedOverlayMarkers = [];
        updateGeoJSONSource(map, 'speed-fastest-segment', []);
      }

      /** Render speed overlay for all glide segments */
      function renderSpeedOverlay(): void {
        clearSpeedOverlay();
        if (currentFixes.length < 2) return;
        const segLen = getSegmentLengthMeters(config.getUnits().distance);

        // Treat the entire track as one continuous segment
        const markers = calculateGlideMarkers(currentFixes, getNextTurnpointContext, segLen);
        const positions = calculateGlidePositions(currentFixes, segLen / 2);

        const { fastestIdx, segmentFixes } = extractFastestGlideSegment(markers, positions, currentFixes);

        // Draw red polyline for the fastest segment
        if (segmentFixes.length > 1) {
          const coordinates = segmentFixes.map(f => [f.longitude, f.latitude, f.gnssAltitude]);
          updateGeoJSONSource(map, 'speed-fastest-segment', [{
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates },
          }]);
        }

        const FASTEST_COLOR = '#ef4444';
        const NORMAL_COLOR = '#3b82f6';

        let labelIndex = 0;

        for (let i = 0; i < markers.length; i++) {
          const gm = markers[i];
          const isFastest = i === fastestIdx;
          const color = isFastest ? FASTEST_COLOR : NORMAL_COLOR;

          const [chevronMarker, labelMarker] = addGlideMarkerPair(map, gm, {
            chevronColor: color,
            labelColor: isFastest ? FASTEST_COLOR : '#333',
            labelIndex,
            fastest: isFastest,
            showAltitude: true,
            elevate: isFastest,
          });
          labelIndex++;
          speedOverlayMarkers.push(chevronMarker, labelMarker);
        }

        // Apply zoom-dependent label visibility
        updateGlideLabelVisibility();
      }

      /**
       * Clear all event-related highlights from the map
       * (segment highlight, markers, legend)
       */
      function clearEventHighlights(): void {
        if (activePopup) {
          activePopup.remove();
          activePopup = null;
        }

        for (const marker of activeMarkers) {
          marker.remove();
        }
        activeMarkers = [];

        clearHudCrosshair();
        updateGeoJSONSource(map, 'highlight-segment', []);
        showGlideLegend(false);
        sharedHideTrackPointHUD(hudElement);
      }

      /**
       * Say what the hazard or area of interest under a tap is: its name, the
       * layer it was drawn in and its description, in a popup. Returns
       * whether there was one. Text only — a description came from a file.
       */
      function openAreaFeaturePopup(e: mapboxgl.MapMouseEvent): boolean {
        const r = AREA_FEATURE_TAP_PX;
        const layers = AREA_FEATURE_HIT_LAYERS.filter((id) => map.getLayer(id));
        if (layers.length === 0) return false;
        const hits = map.queryRenderedFeatures(
          [
            [e.point.x - r, e.point.y - r],
            [e.point.x + r, e.point.y + r],
          ],
          { layers },
        );
        // The top-most hit: a point over a line over an area.
        const id = hits[0]?.properties?.id as string | undefined;
        const feature = areaFeaturesData?.features.find((f) => f.id === id);
        if (!feature) return false;
        if (activePopup) activePopup.remove();
        activePopup = new mapboxgl.Popup({ offset: 6, maxWidth: '280px', className: 'area-feature-popup' })
          .setLngLat(e.lngLat)
          .setDOMContent(buildAreaFeaturePopupContent(feature.properties))
          .addTo(map);
        return true;
      }

      /**
       * Restore data after style change
       */
      function restoreData(): void {
        if (currentFixes.length > 0) {
          // setTrack resets the scrub (it's a new track as far as the
          // provider knows) — re-apply it so a style change doesn't lose
          // the scrubbed view.
          const scrub = trackScrubIndex;
          renderer.setTrack(currentFixes, currentClimbs);
          if (scrub != null) renderer.setTrackScrub(scrub);
        }
        if (currentTask) {
          renderer.setTask(currentTask);
        }
        if (currentEvents.length > 0) {
          renderer.setEvents(currentEvents);
        }
        if (openDistanceLineData.length > 0) {
          renderer.setOpenDistanceLines(openDistanceLineData);
        }
        if (bestProgressRouteData) {
          renderer.setBestProgressRoute(bestProgressRouteData);
        }
        if (waypointsData.length > 0) {
          renderer.setWaypoints(waypointsData);
        }
        if (areaFeaturesData) {
          renderer.setAreaFeatures(areaFeaturesData);
        }
        updateTrackRendering();
      }

      // ── Track time-scrub (score-details scrubber) ──

      /**
       * Redraw the 'track' source clipped to fixes[0..index] (null = whole
       * flight). Altitude colours stay normalised against the FULL track so
       * they don't shift while scrubbing.
       */
      function renderTrackScrubClip(index: number | null): void {
        if (currentFixes.length < 2) return;
        const upTo = index == null ? currentFixes.length : Math.max(2, index + 1);
        const fixes = upTo >= currentFixes.length ? currentFixes : currentFixes.slice(0, upTo);
        drawTrack(fixes);
      }

      /** The current track, or the start of it, into the 'track' source. */
      function drawTrack(fixes: IGCFix[]): void {
        const { minAlt, altRange } = calculateAltitudeRange(currentFixes);
        updateGeoJSONSource(
          map,
          'track',
          colours() ? buildClimbTrackFeatures(fixes, currentClimbs) : buildTrackFeatures(fixes, altRange, minAlt),
        );
      }

      function updateTrackScrubMarker(index: number): void {
        const fix = currentFixes[index];
        if (!fix) return;
        if (!trackScrubMarker) {
          trackScrubMarker = new mapboxgl.Marker({ element: createTrackScrubDotElement(colours()?.track) })
            .setLngLat([fix.longitude, fix.latitude])
            .addTo(map);
        } else {
          trackScrubMarker.setLngLat([fix.longitude, fix.latitude]);
        }
        trackScrubMarker.getElement().style.display = isTrackVisible ? '' : 'none';
      }

      function clearTrackScrub(): void {
        if (trackScrubRaf != null) {
          cancelAnimationFrame(trackScrubRaf);
          trackScrubRaf = null;
        }
        trackScrubIndex = null;
        trackScrubMarker?.remove();
        trackScrubMarker = null;
      }

      // Navigation controls (top-right, below panel toggle)
      map.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }));

      // "Where am I" — the only landmark a first-time organiser has when the
      // competition has no waypoints yet and the map opens on the whole globe.
      // Not gated on appControls: the route and waypoint editors are exactly
      // who needs it. It costs nothing (browser geolocation, no Mapbox request)
      // and self-disables when the browser has no geolocation or the page isn't
      // a secure context. maxZoom caps the fit at region scale — the default
      // (15) lands on the user's street, which is no use for laying out a task.
      map.addControl(
        new mapboxgl.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          fitBoundsOptions: { maxZoom: 11 },
          trackUserLocation: false,
          showUserLocation: true,
        }),
      );
      if (appControls) map.addControl(new mapboxgl.FullscreenControl());
      map.addControl(new mapboxgl.ScaleControl({ maxWidth: 200 }));

      // The large compass overlay is analysis-page chrome — embedded maps
      // (score details) rely on NavigationControl's built-in compass, and the
      // embedding page provides its own expand/restore control (the native
      // FullscreenControl self-hides on iOS, where the Fullscreen API is
      // unavailable).
      if (appControls) compass.create();

      // Interaction mode — controls which click/hover handlers are active
      type MapInteractionMode = import('./map-provider').MapInteractionMode;
      let interactionMode: MapInteractionMode = 'view';
      let isHoveringInteractive = false;

      function syncCursor(): void {
        // A pickable waypoint under the pointer always wins — even in
        // add-waypoint mode, so it reads as "click this point, not the ground".
        if (isHoveringInteractive) {
          map.getCanvas().style.cursor = 'pointer';
          return;
        }
        if (interactionMode !== 'view') {
          map.getCanvas().style.cursor = 'crosshair';
          return;
        }
        map.getCanvas().style.cursor = '';
      }

      map.addControl(
        new MapBoxStyleControl(initialStyle.id, (selectedStyle) => {
          mapStyle = selectedStyle;
          map.setStyle(resolveMapboxStyleUrl(selectedStyle, terrain));
          config.setPreferences({ mapStyle: selectedStyle.id });
        }),
        'top-left',
      );

      const cameraPresetControl = new CameraPresetControl(
        map,
        () => activeCameraPreset,
        (preset) => applyCameraPreset(preset),
      );

      // Handle style changes
      map.on('style.load', () => {
        // 3D terrain and its sky; a map drawn flat has none, even from a
        // style that brings its own.
        if (terrain) addTerrainAndSky(map);
        else map.setTerrain(null);

        addCustomLayers(map, colours());

        // setStyle() removes every layer, Threebox's too: a fresh instance
        // (see recreate()), and the old one's objects are gone with it.
        if (three.recreate()) track3D.resetAfterStyleReload();

        if (!isInitialLoad) {
          restoreData();
          // Re-create glider marker after style change if in 3D drone follow mode
          if (is3DMode && currentFixes.length > 0) {
            updateGliderMarker();
          }
        }
      });

      // Keep glide labels hidden while zoomed out.
      map.on('zoom', updateGlideLabelVisibility);

      function findNearestFixIndex(clickLat: number, clickLon: number): number {
        return sharedFindNearestFixIndex(currentFixes, clickLat, clickLon);
      }

      map.on('load', () => {
        isInitialLoad = false;

        // Click handler for track
        for (const layerId of TRACK_LAYER_IDS) {
          map.on('click', layerId, (e) => {
            if (interactionMode !== 'view') return;
            if (!trackClickCallback || currentFixes.length === 0) return;
            if (!isTrackVisible) return;

            const { lng, lat } = e.lngLat;
            const fixIndex = findNearestFixIndex(lat, lng);
            if (fixIndex >= 0) {
              trackClickCallback(fixIndex);
            }
          });
        }

        // Hover effects - change cursor to pointer when hovering over track
        for (const layerId of TRACK_LAYER_IDS) {
          map.on('mouseenter', layerId, () => {
            if (interactionMode !== 'view') return;
            if (currentFixes.length === 0 || !isTrackVisible) return;
            isHoveringInteractive = true;
            syncCursor();
          });

          map.on('mouseleave', layerId, () => {
            isHoveringInteractive = false;
            syncCursor();
          });
        }

        // Turnpoint click handler
        map.on('click', 'task-points', (e) => {
          if (interactionMode !== 'view') return;
          if (!turnpointClickCallback || !currentTask || !isTaskVisible) return;
          if (!e.features || e.features.length === 0) return;

          // Find which turnpoint was clicked based on coordinates
          const clickedCoords = e.features[0].geometry;
          if (clickedCoords.type !== 'Point') return;

          const [clickLon, clickLat] = clickedCoords.coordinates;

          // Find the matching turnpoint index
          for (let i = 0; i < currentTask.turnpoints.length; i++) {
            const tp = currentTask.turnpoints[i];
            if (Math.abs(tp.waypoint.lon - clickLon) < 0.0001 &&
                Math.abs(tp.waypoint.lat - clickLat) < 0.0001) {
              turnpointClickCallback(i);
              break;
            }
          }
        });

        // Hover effects for turnpoints
        map.on('mouseenter', 'task-points', () => {
          if (interactionMode !== 'view') return;
          if (!currentTask || !isTaskVisible) return;
          isHoveringInteractive = true;
          syncCursor();
        });

        map.on('mouseleave', 'task-points', () => {
          isHoveringInteractive = false;
          syncCursor();
        });

        // Multi-track click handler
        map.on('click', 'multi-track-line', (e) => {
          if (interactionMode !== 'view') return;
          if (!multiTrackClickCallback || !isMultiTrackMode) return;
          if (!e.features || e.features.length === 0) return;

          const feature = e.features[0];
          const trackIndex = feature.properties?.trackIndex;
          if (trackIndex === undefined) return;

          const track = multiTrackData[trackIndex];
          if (!track) return;

          const { lng, lat } = e.lngLat;
          // Find nearest fix in this track
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < track.fixes.length; i++) {
            const dx = track.fixes[i].longitude - lng;
            const dy = track.fixes[i].latitude - lat;
            const d = dx * dx + dy * dy;
            if (d < bestDist) {
              bestDist = d;
              bestIdx = i;
            }
          }
          multiTrackClickCallback(trackIndex, bestIdx);
        });

        map.on('mouseenter', 'multi-track-line', () => {
          if (interactionMode !== 'view' || !isMultiTrackMode) return;
          isHoveringInteractive = true;
          syncCursor();
        });
        map.on('mouseleave', 'multi-track-line', () => {
          if (!isMultiTrackMode) return;
          isHoveringInteractive = false;
          syncCursor();
        });

        // Route editor picking. In select mode (view) a tap picks the NEAREST
        // loaded waypoint within a finger-friendly tolerance — aiming exactly at
        // the small marker isn't needed, which is what made picking impossible on
        // touch. In add-waypoint mode a tap instead reports the ground point so
        // the editor can place a brand-new waypoint there.
        map.on('click', (e: mapboxgl.MapMouseEvent) => {
          if (interactionMode === 'add-waypoint') {
            // Ground elevation from the terrain DEM (metres AMSL, un-exaggerated).
            // Null when the DEM tile isn't loaded — report undefined, never 0.
            const elevation = map.queryTerrainElevation(e.lngLat, { exaggerated: false });
            const { placeName, peak } = findNearbyLabels(map, e.point, e.lngLat);
            mapClickCallback?.(e.lngLat.lat, e.lngLat.lng, {
              elevation: elevation ?? undefined,
              placeName,
              peak,
            });
            return;
          }
          // A hazard or an area of interest under the tap says what it is.
          // Asked first, and exactly: a waypoint is chosen from 44 px away,
          // which would take every tap inside a paddock that has one.
          if (areaFeaturesData && openAreaFeaturePopup(e)) return;
          if (!waypointsClickCallback || waypointsData.length === 0) return;
          let best: MapWaypoint | null = null;
          let bestDist = WAYPOINT_TAP_TOLERANCE_PX;
          for (const w of waypointsData) {
            const p = map.project([w.lon, w.lat]);
            const d = Math.hypot(p.x - e.point.x, p.y - e.point.y);
            if (d <= bestDist) {
              bestDist = d;
              best = w;
            }
          }
          if (best) waypointsClickCallback(best);
        });

        // Create annotation overlay
        annotationLayer = createMapAnnotationLayer(map, container);

        // Long press / right-click → the point's coordinates. Not while
        // placing a waypoint or drawing a stroke.
        if (pointCoordinates) {
          attachPointCoordinates(map, {
            canPick: () => interactionMode === 'view' && !annotationLayer?.isEnabled(),
            addWaypoint: options.addWaypoint,
          });
        }

        // The provider object is declared below this handler. Do NOT resolve
        // with it here: a synchronous 'load' (cached style, test double, or
        // future Mapbox version) would throw a ReferenceError before the map
        // ever appeared. Handing the resolve to the bottom of the function
        // removes the ordering assumption entirely.
        mapLoaded = true;
        onMapLoaded?.();
      });

      map.on('error', (e) => {
        console.error('MapBox error:', e.error);
      });

      // Keep compass in sync with camera bearing/pitch
      map.on('move', compass.update);

      // Track bounds changes and persist map location
      // Debounced to avoid excessive localStorage writes during animations.
      const cameraSaver = createCameraSaver(() => {
        const center = map.getCenter();
        config.setMapLocation({
          center: [center.lng, center.lat],
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        });
      }, { enabled: persistCamera, delayMs: 5000 });
      map.on('moveend', () => {
        updateGlideLabelVisibility();
        if (boundsChangeCallback) {
          boundsChangeCallback();
        }
        cameraSaver.moved();
      });

      function render3DTrack(fixes: IGCFix[]): void {
        track3D.render3DTrack(fixes, () => is3DMode && isTrackVisible && fixes === currentFixes);
      }

      function updateGliderMarker(): void {
        track3D.updateGliderMarker(() => ({
          active: is3DMode,
          fixes: currentFixes,
          fixIndex: currentFixIndex,
        }));
      }

      /**
       * Apply a camera preset (bearing/pitch) with animation
       */
      function applyCameraPreset(preset: CameraPreset): void {
        activeCameraPreset = preset;
        const pose = computeCameraPresetPose(
          preset,
          trackBearingAt(currentFixes, currentFixIndex),
          map.getBearing(),
        );
        map.easeTo({ ...pose, duration: PRESET_EASE_MS });
      }

      /**
       * Update bearing for presets that track the flight direction.
       * Called during scrubbing so behind/front stay aligned with the track.
       */
      function updatePresetBearing(): void {
        const bearing = computePresetFollowBearing(
          activeCameraPreset,
          trackBearingAt(currentFixes, currentFixIndex),
        );
        if (bearing === null) return;
        map.easeTo({ bearing, duration: 200 });
      }

      /**
       * Translate the free camera by the delta between the previous and new
       * target positions in mercator space. This preserves user zoom/bearing/pitch
       * without needing a continuous rAF loop.
       */
      function setCameraTarget(fixIndex: number): void {
        if (!is3DMode) return;
        const fix = currentFixes[fixIndex];
        const newLng = fix.longitude;
        const newLat = fix.latitude;
        const newAlt = fix.gnssAltitude * TERRAIN_EXAGGERATION;

        const prevMerc = mapboxgl.MercatorCoordinate.fromLngLat(
          { lng: cameraPrevLng, lat: cameraPrevLat }, cameraPrevAlt
        );
        const newMerc = mapboxgl.MercatorCoordinate.fromLngLat(
          { lng: newLng, lat: newLat }, newAlt
        );

        const dx = newMerc.x - prevMerc.x;
        const dy = newMerc.y - prevMerc.y;
        const dz = newMerc.z - prevMerc.z;
        if (Math.abs(dx) > 1e-12 || Math.abs(dy) > 1e-12 || Math.abs(dz) > 1e-12) {
          const cam = map.getFreeCameraOptions();
          if (cam.position) {
            cam.position = new mapboxgl.MercatorCoordinate(
              cam.position.x + dx,
              cam.position.y + dy,
              cam.position.z + dz,
            );
            map.setFreeCameraOptions(cam);
          }
        }

        cameraPrevLng = newLng;
        cameraPrevLat = newLat;
        cameraPrevAlt = newAlt;
      }

      /**
       * Snapshot the current target so the first setCameraTarget() call
       * produces zero delta.
       */
      function initCameraFollow(): void {
        const fix = currentFixes[currentFixIndex];
        cameraPrevLng = fix.longitude;
        cameraPrevLat = fix.latitude;
        cameraPrevAlt = fix.gnssAltitude * TERRAIN_EXAGGERATION;
      }

      /** The altitude scrubber picked a fix: the glider, the camera and the HUD follow. */
      function scrubTo(fixIndex: number): void {
        currentFixIndex = fixIndex;
        // Move the glider marker, and move the camera by the same step
        updateGliderMarker();
        setCameraTarget(fixIndex);
        updatePresetBearing();
        updateScrubberHUD(fixIndex);
      }

      /**
       * Show/update the HUD for the current scrubber position
       */
      function updateScrubberHUD(fixIndex: number): void {
        const data = buildTrackPointHUDData(currentFixes, currentEvents, fixIndex, getNextTurnpointContext);
        if (!data) return;
        if (!hudElement) {
          hudElement = createTrackPointHUD(container);
        }
        hudElement.style.bottom = 'calc(15% + 8px)';
        updateTrackPointHUD(hudElement, data);
      }

      /**
       * Remove the altitude scrubber overlay
       */
      function removeAltitudeScrubber(): void {
        if (scrubberElement) {
          scrubberElement.remove();
          scrubberElement = null;
        }
        // Reset HUD position back to default
        if (hudElement) {
          hudElement.style.bottom = '32px';
        }
      }

      function renderMulti3DTracks(tracks: LoadedTrack[]): void {
        track3D.renderMulti3DTracks(tracks, () => is3DMode && isMultiTrackMode && tracks === multiTrackData);
      }

      /** Show the multi-track scrubber, in place of the altitude scrubber. */
      function createMultiTrackScrubber(tracks: LoadedTrack[], standings: TrackStanding[]): void {
        removeAltitudeScrubber();
        scrubberElement = createMultiTrackScrubberStrip(container, tracks, standings, (fraction, alignments, labels) =>
          track3D.updateMultiTrackMarkers(fraction, alignments, standings, labels),
        );

        // Shift HUD up to avoid overlap
        if (hudElement) {
          hudElement.style.bottom = 'calc(15% + 40px)';
        }
      }

      /**
       * Update track rendering based on current mode
       */
      function updateTrackRendering(): void {
        if (is3DMode) {
          setLayersVisibility(map, TRACK_LAYER_IDS, 'none');
          render3DTrack(currentFixes);
        } else {
          setLayersVisibility(map, TRACK_LAYER_IDS, 'visible');
          track3D.clear3DTrack();
        }
      }

      const renderer: MapProvider = {
        supports3D: true,
        supportsSpeedOverlay: true,

        setSpeedOverlay(enabled: boolean) {
          isSpeedOverlayActive = enabled;
          if (enabled) {
            clearEventHighlights();
            renderSpeedOverlay();
            showGlideLegend(true);
          } else {
            clearSpeedOverlay();
            showGlideLegend(false);
          }
        },

        set3DMode(enabled: boolean) {
          is3DMode = enabled;
          clearEventHighlights();
          updateTrackRendering();

          if (enabled && currentFixes.length > 0) {
            // Create scrubber and set up drone follow camera
            scrubberElement = createAltitudeScrubber(container, currentFixes, scrubTo);
            currentFixIndex = 0;
            activeCameraPreset = 'side';
            updateGliderMarker();
            updateScrubberHUD(0);

            // Show camera preset control and compass
            cameraPresetControl.create();
            cameraPresetControl.updateActive('side');
            compass.create();

            // Fly the camera to the drone position, then follow the glider from there
            const cam = computeDroneCamera(currentFixes[0], true);
            map.flyTo({ ...cam, duration: 2000 });
            map.once('moveend', () => {
              if (is3DMode) initCameraFollow();
            });
          } else {
            // Clean up drone follow state
            removeAltitudeScrubber();
            track3D.clearGliderMarker();
            cameraPresetControl.remove();
          }
        },

        setTaskVisibility(visible: boolean) {
          isTaskVisible = visible;
          setLayersVisibility(map, TASK_LAYER_IDS, visible ? 'visible' : 'none');
        },

        setTrackVisibility(visible: boolean) {
          isTrackVisible = visible;

          if (visible) {
            updateTrackRendering();
          } else {
            setLayersVisibility(map, TRACK_HIDE_LAYER_IDS, 'none');
            track3D.clear3DTrack();
          }

          // Toggle event markers visibility
          for (const marker of eventMarkers) {
            const el = marker.getElement();
            if (el) {
              el.style.display = visible ? '' : 'none';
            }
          }

          // The scrub position dot belongs to the track — hide it with it
          if (trackScrubMarker) {
            trackScrubMarker.getElement().style.display = visible ? '' : 'none';
          }

          // Clear any active highlights when hiding
          if (!visible) {
            clearEventHighlights();
          }
        },

        setTrack(fixes: IGCFix[], climbs: readonly FixRange[] = []) {
          clearEventHighlights();
          clearTrackScrub();
          currentFixes = fixes;
          currentClimbs = climbs;
          cachedSequenceResult = null;
          cachedOptimizedPath = null;

          if (fixes.length === 0) {
            updateGeoJSONSource(map, 'track', []);
            return;
          }

          drawTrack(fixes);

          // Fit map to track bounds. Re-measure first: if the map initialized
          // during iOS layout churn its cached size can be stale, which would
          // misplace the camera until a manual refresh.
          map.resize();
          const bounds = getBoundingBox(fixes);
          const padding = 50;

          map.fitBounds(
            [
              [bounds.minLon, bounds.minLat],
              [bounds.maxLon, bounds.maxLat],
            ],
            { padding, duration: 1000 }
          );

          // Update rendering based on current mode
          if (is3DMode) {
            render3DTrack(fixes);
            cameraPresetControl.create();
            cameraPresetControl.updateActive(activeCameraPreset);
            // Recreate drone follow scrubber/marker for the new track
            removeAltitudeScrubber();
            track3D.clearGliderMarker();
            scrubberElement = createAltitudeScrubber(container, fixes, scrubTo);
            currentFixIndex = 0;
            updateGliderMarker();
            const cam = computeDroneCamera(currentFixes[0], true);
            map.flyTo({ ...cam, duration: 2000 });
            map.once('moveend', () => {
              if (is3DMode) initCameraFollow();
            });
          }
        },

        clearTrack() {
          clearEventHighlights();
          clearSpeedOverlay();
          clearTrackScrub();
          currentFixes = [];
          cachedSequenceResult = null;
          cachedOptimizedPath = null;
          updateGeoJSONSource(map, 'track', []);
          // Clear 3D track and drone follow state if present
          track3D.clear3DTrack();
          cameraPresetControl.remove();
          removeAltitudeScrubber();
          compass.remove();
          track3D.clearGliderMarker();
        },

        setTrackScrub(index: number | null) {
          if (currentFixes.length < 2) return;
          if (index == null) {
            const wasScrubbed = trackScrubIndex != null;
            clearTrackScrub();
            if (wasScrubbed) renderTrackScrubClip(null);
            return;
          }
          trackScrubIndex = Math.max(0, Math.min(currentFixes.length - 1, Math.floor(index)));
          // The marker move is cheap — do it immediately for drag feedback;
          // the geometry rebuild is batched to one per animation frame.
          updateTrackScrubMarker(trackScrubIndex);
          if (trackScrubRaf == null) {
            trackScrubRaf = requestAnimationFrame(() => {
              trackScrubRaf = null;
              renderTrackScrubClip(trackScrubIndex);
            });
          }
        },

        async setTask(task: XCTask, options?: { fit?: boolean }) {
          currentTask = task;
          cachedSequenceResult = null;
          cachedOptimizedPath = null;

          if (!task || task.turnpoints.length === 0) {
            clearGeoJSONSources(map, TASK_SOURCE_IDS);
            return;
          }

          // The features come from map-geometry.ts.
          // A LINE goal replaces the last turnpoint's circle with its control
          // semicircle and draws the line itself on task-goal-line.
          const f = taskMapFeatures(task, config.getUnits());
          updateGeoJSONSource(map, 'task-line', f.line.features);
          updateGeoJSONSource(map, 'task-segment-labels', f.segmentLabels.features);
          updateGeoJSONSource(map, 'task-points', f.points.features);
          updateGeoJSONSource(map, 'task-cylinders', f.cylinders.features);
          updateGeoJSONSource(map, 'task-exit-arrows', f.exitArrows.features as GeoJSON.Feature<GeoJSON.Geometry>[]);
          updateGeoJSONSource(map, 'task-goal-line', f.goalLine.features);

          // If no track is loaded, fit to task bounds (re-measure first — see
          // setTrack). Callers editing the task live pass fit:false so picks
          // and coordinate edits don't re-zoom the map out from under them.
          if ((options?.fit ?? true) && currentFixes.length === 0) {
            map.resize();
            const bounds = new mapboxgl.LngLatBounds();
            for (const tp of task.turnpoints) {
              bounds.extend([tp.waypoint.lon, tp.waypoint.lat]);
            }
            map.fitBounds(bounds, { padding: 50, duration: 1000 });
          }
        },

        clearTask() {
          currentTask = null;
          cachedSequenceResult = null;
          cachedOptimizedPath = null;
          clearGeoJSONSources(map, TASK_SOURCE_IDS);
        },

        setEvents(events: FlightEvent[]) {
          currentEvents = events;

          for (const marker of eventMarkers) {
            marker.remove();
          }
          eventMarkers.length = 0;

          // Add new markers (only for key events to avoid clutter)
          for (const event of events) {
            if (!KEY_EVENT_TYPES.has(event.type)) continue;

            const preRendered = colours();
            const element = preRendered
              ? createEventDotElement(preRendered)
              : createEventMarkerElement(getEventStyle(event.type).color);
            const marker = new mapboxgl.Marker({ element })
              .setLngLat([event.longitude, event.latitude])
              .setPopup(new mapboxgl.Popup({ offset: 25 }).setDOMContent(buildEventPopupContent(event)))
              .addTo(map);

            eventMarkers.push(marker);
          }

          // Re-render speed overlay if it was active
          if (isSpeedOverlayActive) {
            renderSpeedOverlay();
          }
        },

        clearEvents() {
          currentEvents = [];
          for (const marker of eventMarkers) {
            marker.remove();
          }
          eventMarkers.length = 0;
          clearEventHighlights();
          clearSpeedOverlay();
        },

        panToEvent(event: FlightEvent, options?: { skipPan?: boolean }) {
          if (activePopup) {
            activePopup.remove();
            activePopup = null;
          }
          for (const marker of activeMarkers) {
            marker.remove();
          }
          activeMarkers = [];
          clearHudCrosshair();
          sharedHideTrackPointHUD(hudElement);

          // Show/hide glide legend based on event type (keep visible if speed overlay is active)
          const isGlideEvent = event.type === 'glide_start' || event.type === 'glide_end';
          showGlideLegend(isGlideEvent || isSpeedOverlayActive);

          // Highlight segment if event has one
          if (event.segment && currentFixes.length > 0) {
            const { startIndex, endIndex } = event.segment;
            const segmentFixes = currentFixes.slice(startIndex, endIndex + 1);

            if (segmentFixes.length > 1) {
              const coordinates = segmentFixes.map(fix => [fix.longitude, fix.latitude, fix.gnssAltitude]);

              updateGeoJSONSource(map, 'highlight-segment', [{
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates,
                },
              }]);

              // For glide events, add direction chevrons every ~1km with speed labels
              if (event.type === 'glide_start' || event.type === 'glide_end') {
                const glideMarkers = calculateGlideMarkers(segmentFixes, getNextTurnpointContext, getSegmentLengthMeters(config.getUnits().distance));

                let highlightLabelIndex = 0;
                for (const marker of glideMarkers) {
                  const [chevronMarker, labelMarker] = addGlideMarkerPair(map, marker, {
                    chevronColor: '#3b82f6',
                    labelIndex: highlightLabelIndex,
                  });
                  highlightLabelIndex++;
                  activeMarkers.push(chevronMarker, labelMarker);
                }

                updateGlideLabelVisibility();
              }
            }
          } else {
            updateGeoJSONSource(map, 'highlight-segment', []);
          }

          const color = colours()?.track ?? getEventStyle(event.type).color;
          ensureThrobAnimationStyle();

          // Determine which marker should throb based on event type
          const isStartEvent = event.type === 'thermal_entry' || event.type === 'glide_start';

          // Create markers at segment endpoints or event point
          if (event.segment && currentFixes.length > 0) {
            const startFix = currentFixes[event.segment.startIndex];
            const endFix = currentFixes[event.segment.endIndex];

            const startMarker = new mapboxgl.Marker({
              element: createEventEndpointMarkerElement(color, 'ring', isStartEvent),
            })
              .setLngLat([startFix.longitude, startFix.latitude])
              .addTo(map);
            activeMarkers.push(startMarker);

            const endMarker = new mapboxgl.Marker({
              element: createEventEndpointMarkerElement(color, 'filled', !isStartEvent),
            })
              .setLngLat([endFix.longitude, endFix.latitude])
              .addTo(map);
            activeMarkers.push(endMarker);
          } else {
            const marker = new mapboxgl.Marker({
              element: createEventEndpointMarkerElement(color, 'point', true),
            })
              .setLngLat([event.longitude, event.latitude])
              .addTo(map);
            activeMarkers.push(marker);
          }

          // Pan to the event location (preserve current zoom level) unless skipPan is true
          if (!options?.skipPan) {
            map.flyTo({
              center: [event.longitude, event.latitude],
              zoom: map.getZoom(),
              duration: 1000,
            });
          }
        },

        getBounds() {
          const bounds = map.getBounds();
          if (!bounds) {
            return { north: 90, south: -90, east: 180, west: -180 };
          }
          return {
            north: bounds.getNorth(),
            south: bounds.getSouth(),
            east: bounds.getEast(),
            west: bounds.getWest(),
          };
        },

        getCamera(): MapCamera {
          const center = map.getCenter();
          return {
            lat: center.lat,
            lon: center.lng,
            zoom: map.getZoom(),
            pitch: map.getPitch(),
            bearing: map.getBearing(),
          };
        },

        onBoundsChange(callback: () => void) {
          boundsChangeCallback = callback;
        },

        destroy() {
          three.destroy();
          // Neither may outlive the map. A pending camera save runs now, while
          // the map can still be read, so a pan just before leaving is kept.
          // (A map with persistCamera off never has one.)
          if (trackScrubRaf != null) cancelAnimationFrame(trackScrubRaf);
          trackScrubRaf = null;
          cameraSaver.flush();
          annotationLayer?.destroy();
          for (const marker of eventMarkers) {
            marker.remove();
          }
          map.remove();
        },

        refit() {
          framing.refit();
        },

        onFramingChange(callback: (framed: boolean) => void) {
          framing.onFramingChange(callback);
        },

        invalidateSize(options?: { keepView?: boolean }) {
          framing.invalidateSize(options);
        },

        onTrackClick(callback: (fixIndex: number) => void) {
          trackClickCallback = callback;
        },

        onTurnpointClick(callback: (turnpointIndex: number) => void) {
          turnpointClickCallback = callback;
        },

        panToTurnpoint(turnpointIndex: number) {
          if (!currentTask || turnpointIndex < 0 || turnpointIndex >= currentTask.turnpoints.length) {
            return;
          }

          const tp = currentTask.turnpoints[turnpointIndex];
          map.flyTo({
            center: [tp.waypoint.lon, tp.waypoint.lat],
            zoom: map.getZoom(), // Keep current zoom level
            duration: 1000,
          });
        },

        panTo(lat: number, lon: number, minZoom = 13) {
          map.flyTo({
            center: [lon, lat],
            zoom: Math.max(map.getZoom(), minZoom),
            duration: 1000,
          });
        },

        showTrackPointHUD(fixIndex: number) {
          const data = buildTrackPointHUDData(currentFixes, currentEvents, fixIndex, getNextTurnpointContext);
          if (!data) return;

          clearHudCrosshair();
          showGlideLegend(false);
          hudCrosshairMarker = createHudCrosshairMarker(map, data.fix.longitude, data.fix.latitude);

          if (!hudElement) {
            hudElement = createTrackPointHUD(container);
          }
          updateTrackPointHUD(hudElement, data);
        },

        hideTrackPointHUD() {
          sharedHideTrackPointHUD(hudElement);
        },

        onMapClick(callback: (lat: number, lon: number, details?: MapPickDetails) => void) {
          mapClickCallback = callback;
        },

        setInteractionMode(mode: MapInteractionMode) {
          interactionMode = mode;
          isHoveringInteractive = false;
          syncCursor();
        },

        setAreaFeatures(collection: AreaFeatureCollection) {
          areaFeaturesData = collection;
          const { features, labelFeatures } = buildAreaFeatureCollections(collection);
          updateGeoJSONSource(map, 'area-features', features);
          updateGeoJSONSource(map, 'area-feature-labels', labelFeatures);
        },

        clearAreaFeatures() {
          areaFeaturesData = null;
          clearGeoJSONSources(map, ['area-features', 'area-feature-labels']);
        },

        setWaypoints(waypoints: MapWaypoint[]) {
          waypointsData = waypoints;
          updateGeoJSONSource(map, 'waypoints', buildWaypointFeatures(waypoints));
        },

        clearWaypoints() {
          waypointsData = [];
          updateGeoJSONSource(map, 'waypoints', []);
        },

        fitToWaypoints() {
          if (waypointsData.length === 0) return;
          map.resize();
          const bounds = new mapboxgl.LngLatBounds();
          for (const w of waypointsData) bounds.extend([w.lon, w.lat]);
          map.fitBounds(bounds, { padding: 40, duration: 800, maxZoom: 12 });
        },

        fitToBounds(bounds: MapBounds, options: { maxZoom?: number } = {}) {
          map.fitBounds(
            [
              [bounds.west, bounds.south],
              [bounds.east, bounds.north],
            ],
            { padding: 40, duration: 1000, maxZoom: options.maxZoom ?? 12 },
          );
        },

        onWaypointClick(callback: (waypoint: MapWaypoint) => void) {
          waypointsClickCallback = callback;
        },

        getAnnotationLayer() {
          return annotationLayer;
        },

        // ── Multi-track methods ──

        setMultiTrack(tracks: LoadedTrack[], standings: TrackStanding[]) {
          multiTrackData = tracks;
          isMultiTrackMode = true;

          setLayersVisibility(map, TRACK_LAYER_IDS, 'none');

          const { features, nameFeatures, bounds } = buildMultiTrackFeatures(tracks, standings);
          updateGeoJSONSource(map, 'multi-track', features);
          updateGeoJSONSource(map, 'multi-track-names', nameFeatures);

          setLayersVisibility(map, MULTI_TRACK_LAYER_IDS, 'visible');

          // Fit bounds to all tracks (re-measure first — see setTrack)
          if (bounds) {
            map.resize();
            map.fitBounds(bounds, { padding: 50, duration: 1000 });
          }

          // In 3D mode, render all tracks
          if (is3DMode) {
            track3D.clearMulti3DTracks();
            renderMulti3DTracks(tracks);
            removeAltitudeScrubber();
            createMultiTrackScrubber(tracks, standings);
          }
        },

        clearMultiTrack() {
          isMultiTrackMode = false;
          multiTrackData = [];
          clearGeoJSONSources(map, ['multi-track', 'multi-track-names']);
          setLayersVisibility(map, MULTI_TRACK_LAYER_IDS, 'none');
          setLayersVisibility(map, TRACK_LAYER_IDS, 'visible');
          track3D.clearMulti3DTracks();
        },

        setOpenDistanceLines(lines: OpenDistanceLine[]) {
          openDistanceLineData = lines;
          updateGeoJSONSource(map, 'open-distance-lines', buildOpenDistanceLineFeatures(lines));

          // With no track loaded (a manual open-distance flight — an
          // open-distance task has a single take-off waypoint, so setTask's
          // task-bounds fit collapsed to that one point and zoomed all the way
          // in). Fit to the scored line so the whole flight is visible, and
          // include the take-off cylinder so its extent isn't cut off.
          if (currentFixes.length === 0) {
            const bounds = computeOpenDistanceBounds(lines, currentTask?.turnpoints[0]);
            if (bounds) {
              map.resize();
              map.fitBounds(bounds, { padding: 50, duration: 1000 });
            }
          }
        },

        clearOpenDistanceLines() {
          openDistanceLineData = [];
          updateGeoJSONSource(map, 'open-distance-lines', []);
        },

        setBestProgressRoute(route: BestProgressRoute) {
          bestProgressRouteData = route;
          updateGeoJSONSource(map, 'best-progress-route', buildBestProgressRouteFeatures(route));
        },

        clearBestProgressRoute() {
          bestProgressRouteData = null;
          updateGeoJSONSource(map, 'best-progress-route', []);
        },

        onMultiTrackClick(callback: (trackIndex: number, fixIndex: number) => void) {
          multiTrackClickCallback = callback;
        },

        showTrackPointHUDWithName(fixIndex: number, pilotName: string) {
          // For multi-track mode, use the track's fixes directly from multiTrackData
          const track = multiTrackData.find(t => t.pilotName === pilotName);
          const fixes = track?.fixes ?? currentFixes;
          const events = track?.events ?? currentEvents;

          const data = buildTrackPointHUDData(fixes, events, fixIndex, getNextTurnpointContext);
          if (!data) return;
          clearHudCrosshair();
          showGlideLegend(false);
          hudCrosshairMarker = createHudCrosshairMarker(map, data.fix.longitude, data.fix.latitude);
          if (!hudElement) {
            hudElement = createTrackPointHUD(container);
          }
          // Add pilot name to HUD
          const summaryEl = hudElement.querySelector('.hud-summary');
          if (summaryEl) {
            renderInto(summaryEl, html`${CROSSHAIR_MAP_SVG}<span style="font-weight:600;color:#ff8c00">${pilotName}</span>`);
          }
          updateTrackPointHUD(hudElement, data);
        },
      };

      // `renderer` exists now, so it is safe to hand back. If 'load' already
      // fired while this function was still building — which nothing here
      // guarantees it did not — resolve straight away rather than waiting for
      // an event that has been and gone.
      if (mapLoaded) resolve(renderer);
      else onMapLoaded = () => resolve(renderer);
    } catch (err) {
      reject(err);
    }
  });
}
