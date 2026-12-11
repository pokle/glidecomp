// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * A render backend hosts a FlightScene and owns the camera + ground.
 * Two implementations: the standalone abstract view (its own WebGL canvas +
 * OrbitControls) and the Mapbox terrain view (a custom 3D layer).
 *
 * The orchestrator (ReplayViewer) drives time/markers and asks the active
 * backend to draw, project markers for picking, follow a pilot, and report the
 * scale-bar / compass values.
 */

import type { MarkerSample } from './flight-scene';

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * Backend-agnostic camera pose, used to hand the view over when the backdrop
 * (or theme) switches so the user keeps visual continuity. Both camera models
 * reduce to the same five numbers:
 *  - the look-at point in local ENU metres (`x`, `y`, `z`; the map backend has
 *    no elevated look-at, so it reports/uses y = 0),
 *  - `bearingDeg` (compass heading, same convention as getBearingDeg),
 *  - `pitchDeg` (0 = straight down, Mapbox-style),
 *  - `mpp` — metres per pixel at the view centre, which carries the zoom
 *    without either side needing the other's projection model.
 */
export interface ViewState {
  x: number;
  y: number;
  z: number;
  bearingDeg: number;
  pitchDeg: number;
  mpp: number;
}

export interface Backend {
  /** Async because the terrain backend must wait for the map style to load. */
  mount(): Promise<void>;
  /** Draw the current scene state. */
  render(): void;
  /** Frame the whole task. */
  resetCamera(): void;
  /** Current camera pose for handover to another backend. */
  getViewState(): ViewState;
  /**
   * Seed the camera pose to adopt on mount (instead of the default whole-task
   * framing). Must be called before mount().
   */
  setInitialView(view: ViewState): void;
  /** Jump the mounted camera to a pose (the thermal deep link / drawer). */
  flyTo(view: ViewState): void;
  /** Spin the view so north is up, keeping zoom/pitch and any active follow. */
  faceNorth(): void;
  /** Orient straight down (north up), keeping any active follow. */
  topView(): void;
  /** Orient to a horizontal side/profile view, keeping any active follow. */
  sideView(): void;
  /**
   * Track a followed pilot. Passing the same pilot keeps it pinned at whatever
   * screen position it had when the follow began (or wherever the user has since
   * panned/orbited it). null stops following.
   */
  followTo(sample: MarkerSample | null): void;
  /** Project a local ENU point (y already exaggerated) to container px. */
  projectToScreen(x: number, y: number, z: number): ScreenPoint;
  /** Metres per pixel at the view centre (for the scale bar). */
  getMetresPerPixel(): number;
  /** Map/camera bearing in degrees, for the compass. */
  getBearingDeg(): number;
  /** Keep vertical exaggeration in sync (terrain also drives map terrain). */
  setVScale(v: number): void;
  /**
   * Ground elevation (metres MSL, un-exaggerated) at a WGS84 position, or
   * null when unknown — terrain backend only (reads the Mapbox DEM; returns
   * null for tiles not yet loaded). The abstract backdrop has no ground data.
   */
  groundElevation?(lat: number, lon: number): number | null;
  /**
   * The ground under a point of the container (px), in WGS84, or null where
   * there is none (the sky). The point popup asks it (`point-popup.ts`). The
   * terrain backdrop answers on the terrain; the abstract one on its grid,
   * the plane y = 0, through the bundle's own east-north projection.
   */
  groundAt(px: number, py: number): { lat: number; lon: number } | null;
  /** Change the basemap style (terrain only; no-op elsewhere). */
  setMapStyle?(url: string): void;
  /** Mute the basemap imagery's colour, 0 (full colour) – 1 (greyscale) (terrain only; no-op elsewhere). */
  setMapDesaturate?(v: number): void;
  /** Fade the basemap imagery toward white, 0 (full colour) – 1 (solid white) (terrain only; no-op elsewhere). */
  setMapFadeWhite?(v: number): void;
  resize(): void;
  dispose(): void;
}
