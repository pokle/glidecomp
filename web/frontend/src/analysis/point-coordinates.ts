// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * A long press (touch) or a right-click (mouse) on a map opens a popup with
 * that point's coordinates, a Copy button, links to Google Maps and Apple
 * Maps and the ground elevation, when it can be found.
 *
 * On every map in the app: the analysis page and the maps the shared provider
 * draws (`mapbox-provider.ts`: route, waypoints, report card) attach it, and
 * so does the thermal rose's backdrop (`ThermalRoseMap.tsx`), which is raw
 * mapbox-gl. See docs/mapbox-interactions-spec.md, "Copying a point's
 * coordinates".
 *
 * For an organiser it also offers to add the point to a competition's
 * waypoints (`map-add-waypoint.ts`), pre-filled with what the map knows about
 * it: the ground elevation, the nearest place name and a peak close by — the
 * same as Add from map on the waypoints editor.
 */

import * as mapboxgl from 'mapbox-gl';
import { html, nothing, renderInto } from '../render-html';
import { createCoordinateCopyRow, LongPressTracker } from './coordinate-copy';
import { formatAltitude } from './units-browser';
import { createAddWaypointLinks, managedComps, type AddWaypointContext } from './map-add-waypoint';
import { findNearbyLabels } from './map-labels';
import type { MapPickDetails } from './map-provider';

/**
 * After a long press lifts, a click on the map surface within this long is
 * the lift, not a tap (see below).
 */
const SWALLOW_CLICK_MS = 600;

/** A right-drag rotates the map; more than this and it was not a click. */
const RIGHT_CLICK_SLOP_PX = 4;

/**
 * The ground's height at a point, in metres AMSL, un-exaggerated; null when
 * it cannot be found, so the popup says nothing rather than 0. A map with 3D
 * terrain answers from the elevation tile it has loaded. One without (the
 * report card's) fetches that point's zoom-13 tile (`elevation.ts`).
 */
async function groundElevation(map: mapboxgl.Map, at: mapboxgl.LngLat): Promise<number | null> {
  try {
    if (map.getTerrain()) return map.queryTerrainElevation(at, { exaggerated: false }) ?? null;
    const { fetchElevations } = await import('./elevation');
    const [metres] = await fetchElevations([{ lat: at.lat, lon: at.lng }]);
    return metres;
  } catch {
    return null;
  }
}

export interface PointCoordinatesOptions {
  /**
   * Whether a press may open the popup now. The provider says no outside
   * `view` mode and while annotation drawing is on, so it never competes with
   * placing a waypoint or drawing a stroke.
   */
  canPick?: () => boolean;
  /**
   * Where this map is, asked each time the popup opens, for its Add waypoint
   * links. Left out, the popup offers no Add waypoint at all.
   */
  addWaypoint?: () => AddWaypointContext;
}

/**
 * Attach the long-press / right-click popup to `map`. Returns a function that
 * detaches it again (Mapbox drops its own listeners in `map.remove()`; the one
 * on the container is ours to remove).
 */
export function attachPointCoordinates(
  map: mapboxgl.Map,
  options: PointCoordinatesOptions = {},
): () => void {
  const canPick = options.canPick ?? (() => true);
  let pointPopup: mapboxgl.Popup | null = null;

  const open = (lngLat: mapboxgl.LngLat) => {
    pointPopup?.remove();
    // This popup, for what arrives after it opened (never a later one). The
    // elevation and the links can: place the popup again when they do, so
    // the taller popup is not cut off by the map's edge.
    let thisPopup: mapboxgl.Popup | null = null;
    const placeAgain = () => {
      if (thisPopup?.isOpen()) thisPopup.setLngLat(lngLat);
    };
    const elevation = groundElevation(map, lngLat);
    const body = document.createDocumentFragment();
    const ground = document.createElement('strong');
    body.appendChild(ground);
    void elevation.then((metres) => {
      renderInto(ground, html`${metres != null ? html`Ground ${formatAltitude(metres).withUnit}` : nothing}`);
      if (metres != null) placeAgain();
    });
    body.appendChild(createCoordinateCopyRow(lngLat.lat, lngLat.lng));
    if (options.addWaypoint) {
      const { placeName, peak } = findNearbyLabels(map, map.project(lngLat), lngLat);
      const details: MapPickDetails = {
        ...(placeName ? { placeName } : {}),
        ...(peak ? { peak } : {}),
      };
      // The elevation goes into the links' address, so they wait for it.
      const comps = Promise.all([
        managedComps(),
        elevation.then((metres) => {
          if (metres != null) details.elevation = metres;
        }),
      ]).then(([list]) => list);
      const ctx = options.addWaypoint();
      body.appendChild(createAddWaypointLinks(lngLat.lat, lngLat.lng, details, ctx, comps, placeAgain));
    }
    pointPopup = thisPopup = new mapboxgl.Popup({ offset: 6, maxWidth: 'none', className: 'point-popup' })
      .setLngLat(lngLat)
      .setDOMContent(body)
      .addTo(map);
  };

  // When the finger that long-pressed lifts, the browser may send a click
  // (which Mapbox reads as a tap: it would close the popup just opened, or
  // pick a track fix or a waypoint) and Android sends a contextmenu of its own
  // during the hold. Both belong to the long press, not to the map. The finger
  // can stay down for as long as it likes, so the window to swallow the click
  // opens when it lifts, not when the press fired.
  let pressedLong = false;
  let swallowClickUntil = 0;

  // The finger is followed through the DOM's own touch events on the map
  // surface, not Mapbox's: once Mapbox starts a pan it stops passing
  // `touchmove` on. And a real finger is never still. It wobbles a few
  // pixels, Mapbox pans after 3, and so a press must survive a pan: only the
  // finger's own travel past LONG_PRESS_SLOP_PX (or a second finger) ends
  // it. An earlier version cancelled on `movestart`, which failed for an
  // unsteady finger. The point is the ground the finger first landed on,
  // which a small pan carries along under it.
  const surface = map.getCanvasContainer();
  let pressAt: mapboxgl.LngLat | null = null;
  const pointOf = (t: Touch): mapboxgl.Point => {
    const r = surface.getBoundingClientRect();
    return new mapboxgl.Point(t.clientX - r.left, t.clientY - r.top);
  };

  const longPress = new LongPressTracker(() => {
    if (!canPick() || !pressAt) return;
    pressedLong = true;
    open(pressAt);
  });
  const onTouchStart = (e: TouchEvent) => {
    pressedLong = false;
    pressAt = null;
    if (e.touches.length !== 1) {
      longPress.cancel();
      return;
    }
    const p = pointOf(e.touches[0]);
    pressAt = map.unproject(p);
    longPress.start(p.x, p.y, 1);
  };
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 0) return;
    const p = pointOf(e.touches[0]);
    longPress.move(p.x, p.y, e.touches.length);
  };
  const lift = () => {
    longPress.cancel();
    if (pressedLong) swallowClickUntil = Date.now() + SWALLOW_CLICK_MS;
    pressedLong = false;
  };

  // Right-click. A right-DRAG rotates the map and ends in a contextmenu too,
  // so only a press that stayed put opens the popup.
  let rightDownAt: mapboxgl.Point | null = null;
  const onMouseDown = (e: mapboxgl.MapMouseEvent) => {
    rightDownAt = e.originalEvent.button === 2 ? e.point : null;
  };
  const onContextMenu = (e: mapboxgl.MapMouseEvent) => {
    e.originalEvent.preventDefault();
    if (!canPick() || pressedLong) return;
    if (rightDownAt && rightDownAt.dist(e.point) > RIGHT_CLICK_SLOP_PX) return;
    // Android's own long press can beat the tracker to it.
    if (longPress.pending()) {
      longPress.cancel();
      pressedLong = true;
    }
    open(e.lngLat);
  };

  // Capture phase on the map's container runs before Mapbox's listener on
  // the canvas container. Only a click on the map surface is swallowed (the
  // canvas, or Threebox's label layer over it); the popup and its buttons
  // live outside the canvas container and pass.
  const container = map.getContainer();
  const onClickCapture = (ev: MouseEvent) => {
    if (Date.now() >= swallowClickUntil) return;
    if (!map.getCanvasContainer().contains(ev.target as Node)) return;
    swallowClickUntil = 0;
    ev.stopPropagation();
    ev.preventDefault();
  };

  surface.addEventListener('touchstart', onTouchStart, { passive: true });
  surface.addEventListener('touchmove', onTouchMove, { passive: true });
  surface.addEventListener('touchend', lift, { passive: true });
  surface.addEventListener('touchcancel', lift, { passive: true });
  map.on('mousedown', onMouseDown);
  map.on('contextmenu', onContextMenu);
  container.addEventListener('click', onClickCapture, true);

  return () => {
    longPress.cancel();
    pointPopup?.remove();
    surface.removeEventListener('touchstart', onTouchStart);
    surface.removeEventListener('touchmove', onTouchMove);
    surface.removeEventListener('touchend', lift);
    surface.removeEventListener('touchcancel', lift);
    map.off('mousedown', onMouseDown);
    map.off('contextmenu', onContextMenu);
    container.removeEventListener('click', onClickCapture, true);
  };
}
