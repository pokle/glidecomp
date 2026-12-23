/**
 * 3D track, glider marker, and multi-track scene rendering for
 * `mapbox-provider.ts`. Only type-imports `three` — `threebox-plugin` remains
 * strictly lazy-loaded through `mapbox-3d.ts` (`threebox-lazy.test.ts`).
 */
import type * as mapboxgl from 'mapbox-gl';
import type { Object3D } from 'three';
import { localEastNorth, type IGCFix } from '@glidecomp/engine';
import type { TrackStanding } from './field-scores';
import type { LoadedTrack } from './map-provider';
import {
  calculateAltitudeRange,
  getAltitudeColorNormalized,
} from './map-provider-shared';
import { getRankColor, nearestFixIndexAt, type TrackAlignment } from './map-scrubber';
import { addOverlayLine, type ThreeboxHost } from './mapbox-3d';
import { TERRAIN_EXAGGERATION } from './mapbox-controls';

const SHOW_DROP_LINES = true; // Toggle vertical drop lines from track to ground
const DROP_LINE_INTERVAL_M = 1000;

export interface Track3DRenderer {
  /** Clear single-track 3D line segments and drop lines. */
  clear3DTrack(): void;
  /** Render the track as 3D altitude-coloured segments (lazy-loads Threebox). */
  render3DTrack(fixes: IGCFix[], isActive: () => boolean): void;
  /** Update the glider marker spike at `fixIndex` (lazy-loads Threebox). */
  updateGliderMarker(
    getState: () => { active: boolean; fixes: IGCFix[]; fixIndex: number },
  ): void;
  /** Remove the glider marker from the scene. */
  clearGliderMarker(): void;
  /** Remove the multi-track scrubber's 3D position markers. */
  clearMultiTrackMarkers(): void;
  /** Clear all multi-track 3D polylines and their scrubber markers. */
  clearMulti3DTracks(): void;
  /** Render each track in multi-track mode as a single Threebox polyline. */
  renderMulti3DTracks(tracks: LoadedTrack[], isActive: () => boolean): void;
  /** Update the top-3 ranked pilot labels and (in 3D) markers at the scrub position. */
  updateMultiTrackMarkers(
    fraction: number,
    trackAlignments: TrackAlignment[],
    standings: TrackStanding[],
    labelsContainer: HTMLElement,
  ): void;
  /** Forget stale Threebox object references after `three.recreate()`. */
  resetAfterStyleReload(): void;
}

export function createTrack3DRenderer(
  map: mapboxgl.Map,
  three: ThreeboxHost,
): Track3DRenderer {
  let threeDObjects: Object3D[] = [];
  let gliderMarker: Object3D | null = null;
  let multiTrack3DObjects: Object3D[] = [];
  let multiTrackMarkerObjects: Object3D[] = [];

  function clear3DTrack(): void {
    if (!three.tb) return;
    for (const obj of threeDObjects) {
      three.tb.remove(obj);
    }
    threeDObjects = [];
  }

  function render3DTrack(fixes: IGCFix[], isActive: () => boolean): void {
    if (fixes.length < 2) return;
    if (!three.tb) {
      three.whenReady(() => {
        if (isActive()) render3DTrack(fixes, isActive);
      });
      return;
    }

    clear3DTrack();

    // Calculate min and max altitude for colour scaling
    const { minAlt, altRange } = calculateAltitudeRange(fixes);

    // Create line segments for the track.
    // Scale altitude by terrain exaggeration so the track stays above the
    // visually exaggerated terrain surface (otherwise it clips into terrain
    // when viewed from directly above).
    for (let i = 1; i < fixes.length; i++) {
      const prev = fixes[i - 1];
      const curr = fixes[i];

      const normalizedAlt = altRange > 0 ? (prev.gnssAltitude - minAlt) / altRange : 0;

      // Threebox uses [longitude, latitude, altitude] format
      const lineSegment = addOverlayLine(three.tb, {
        geometry: [
          [prev.longitude, prev.latitude, prev.gnssAltitude * TERRAIN_EXAGGERATION],
          [curr.longitude, curr.latitude, curr.gnssAltitude * TERRAIN_EXAGGERATION],
        ],
        color: getAltitudeColorNormalized(normalizedAlt),
        width: 3,
        opacity: 0.9,
      });
      threeDObjects.push(lineSegment);
    }

    // Add vertical "drop lines" once per km for depth perception
    if (SHOW_DROP_LINES) {
      let distAccum = 0;
      for (let i = 0; i < fixes.length; i++) {
        if (i > 0) {
          // A local flat frame: plenty for a step between two fixes, and
          // cheaper than the ellipsoid for every fix of the track.
          const { east, north } = localEastNorth(
            fixes[i - 1].latitude, fixes[i - 1].longitude,
            fixes[i].latitude, fixes[i].longitude,
          );
          distAccum += Math.hypot(east, north);
        }
        if (i === 0 || distAccum >= DROP_LINE_INTERVAL_M) {
          distAccum = 0;
          const fix = fixes[i];
          const dropLine = three.tb.line({
            geometry: [
              [fix.longitude, fix.latitude, fix.gnssAltitude * TERRAIN_EXAGGERATION],
              [fix.longitude, fix.latitude, 0],
            ],
            color: '#888888',
            width: 1,
            opacity: 0.3,
          });
          // Keep depthTest enabled — vertical lines don't z-fight with terrain,
          // and disabling it makes far-side lines bleed through on rotation
          three.tb.add(dropLine);
          threeDObjects.push(dropLine);
        }
      }
    }

    // Trigger a repaint so the threebox-layer render callback fires
    map.triggerRepaint();
  }

  function updateGliderMarker(
    getState: () => { active: boolean; fixes: IGCFix[]; fixIndex: number },
  ): void {
    const { fixes, fixIndex } = getState();
    if (fixes.length === 0) return;
    if (!three.tb) {
      three.whenReady(() => {
        const next = getState();
        if (next.active && next.fixes.length > 0) updateGliderMarker(getState);
      });
      return;
    }

    if (gliderMarker) {
      three.tb.remove(gliderMarker);
      gliderMarker = null;
    }

    const fix = fixes[fixIndex];
    const alt = fix.gnssAltitude * TERRAIN_EXAGGERATION;

    // Create a short vertical spike as the glider marker
    gliderMarker = addOverlayLine(three.tb, {
      geometry: [
        [fix.longitude, fix.latitude, alt],
        [fix.longitude, fix.latitude, alt + 30],
      ],
      color: '#ff3333',
      width: 8,
      opacity: 1.0,
    });
    map.triggerRepaint();
  }

  function clearGliderMarker(): void {
    if (!three.tb || !gliderMarker) return;
    three.tb.remove(gliderMarker);
    gliderMarker = null;
  }

  function clearMultiTrackMarkers(): void {
    if (three.tb) {
      for (const obj of multiTrackMarkerObjects) {
        three.tb.remove(obj);
      }
    }
    multiTrackMarkerObjects = [];
  }

  function clearMulti3DTracks(): void {
    if (three.tb) {
      for (const obj of multiTrack3DObjects) {
        three.tb.remove(obj);
      }
    }
    multiTrack3DObjects = [];
    // The markers are the scrubber's, and the scrubber belongs to the view
    // being torn down — so they go too. Without this they would outlive
    // every track they were pointing at.
    clearMultiTrackMarkers();
  }

  function renderMulti3DTracks(tracks: LoadedTrack[], isActive: () => boolean): void {
    if (!three.tb) {
      three.whenReady(() => {
        if (isActive()) renderMulti3DTracks(tracks, isActive);
      });
      return;
    }
    clearMulti3DTracks();

    // Render each track as a SINGLE polyline. Threebox's line() builds one
    // THREE.Line2 (with its own instanced geometry + shader material) per
    // call regardless of point count, so creating one line PER SEGMENT
    // explodes into hundreds of thousands of objects for a full competition
    // (33 tracks × ~10k fixes ≈ 287k objects) — that exhausts memory and
    // freezes the browser. The rank colour is constant across each track, so
    // a single multi-point line is visually identical and ~4 orders of
    // magnitude cheaper (one object per track instead of one per fix).
    for (let ti = 0; ti < tracks.length; ti++) {
      const track = tracks[ti];
      if (track.fixes.length < 2) continue;
      // Colour by position in the visible set, not original rank
      const color = getRankColor(ti + 1, tracks.length);

      const geometry: [number, number, number][] = track.fixes.map(
        (fix) => [fix.longitude, fix.latitude, fix.gnssAltitude * TERRAIN_EXAGGERATION],
      );

      multiTrack3DObjects.push(addOverlayLine(three.tb, { geometry, color, width: 3, opacity: 0.85 }));
    }
    map.triggerRepaint();
  }

  function updateMultiTrackMarkers(
    fraction: number,
    trackAlignments: TrackAlignment[],
    standings: TrackStanding[],
    labelsContainer: HTMLElement,
  ): void {
    // Clear what the last scrub position drew — the screen-space labels and,
    // in 3D, the position markers. Both are rebuilt below for the new
    // position; neither may be left behind, or a drag leaves a trail.
    labelsContainer.replaceChildren();
    clearMultiTrackMarkers();

    // The top 3 ranked pilots. A track with no rank is never one of them.
    const top3 = standings.filter(s => s.rank !== null).slice(0, 3);
    const maxDuration = Math.max(...trackAlignments.map(a => a.duration), 1);
    const currentElapsed = fraction * maxDuration;

    for (let mi = 0; mi < top3.length; mi++) {
      const ps = top3[mi];
      const alignment = trackAlignments.find(a => a.track.filename === ps.trackKey);
      if (!alignment) continue;

      const fix = alignment.track.fixes[nearestFixIndexAt(alignment.track.fixes, alignment.startTime + currentElapsed)];
      if (!fix) continue;

      // Project to screen coordinates and show label
      const point = map.project([fix.longitude, fix.latitude]);
      const label = document.createElement('div');
      label.style.cssText = `position:absolute;left:${point.x}px;top:0;transform:translateX(-50%);text-align:center;font-size:11px;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,0.8);white-space:nowrap;`;
      label.textContent = `${ps.rank}. ${ps.pilotName}`;
      labelsContainer.appendChild(label);

      // If in 3D mode, also add a marker
      if (three.tb) {
        const color = getRankColor(mi + 1, top3.length);
        const marker = three.tb.line({
          geometry: [
            [fix.longitude, fix.latitude, fix.gnssAltitude * TERRAIN_EXAGGERATION],
            [fix.longitude, fix.latitude, fix.gnssAltitude * TERRAIN_EXAGGERATION + 50],
          ],
          color,
          width: 8,
          opacity: 1,
        });
        three.tb.add(marker);
        multiTrackMarkerObjects.push(marker);
      }
    }
  }

  function resetAfterStyleReload(): void {
    threeDObjects = [];
    gliderMarker = null;
  }

  return {
    clear3DTrack,
    render3DTrack,
    updateGliderMarker,
    clearGliderMarker,
    clearMultiTrackMarkers,
    clearMulti3DTracks,
    renderMulti3DTracks,
    updateMultiTrackMarkers,
    resetAfterStyleReload,
  };
}
