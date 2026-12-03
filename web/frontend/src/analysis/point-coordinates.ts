// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * A long press (touch) or a right-click (mouse) on a map opens a popup with
 * that point's coordinates, a Copy button, links to Google Maps and Apple
 * Maps and, when the terrain tile is loaded, the ground elevation.
 *
 * On every map in the app: the analysis page and the maps the shared provider
 * draws (`mapbox-provider.ts`: route, waypoints, report card) attach it, and
 * so does the thermal rose's backdrop (`ThermalRoseMap.tsx`), which is raw
 * mapbox-gl. See docs/mapbox-interactions-spec.md, "Copying a point's
 * coordinates".
 */

import * as mapboxgl from 'mapbox-gl';
import { html, nothing, renderInto } from '../render-html';
import { createCoordinateCopyRow, LongPressTracker } from './coordinate-copy';
import { formatAltitude } from './units-browser';

/**
 * After a long press lifts, a click on the map surface within this long is
 * the lift, not a tap (see below).
 */
const SWALLOW_CLICK_MS = 600;

/** A right-drag rotates the map; more than this and it was not a click. */
const RIGHT_CLICK_SLOP_PX = 4;

export interface PointCoordinatesOptions {
  /**
   * Whether a press may open the popup now. The provider says no outside
   * `view` mode and while annotation drawing is on, so it never competes with
   * placing a waypoint or drawing a stroke.
   */
  canPick?: () => boolean;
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
    // Metres AMSL from the DEM, un-exaggerated; null when the map has no
    // terrain or the tile isn't loaded — then say nothing rather than 0.
    let elevation: number | null = null;
    try {
      elevation = map.queryTerrainElevation(lngLat, { exaggerated: false }) ?? null;
    } catch {
      elevation = null;
    }
    const body = document.createDocumentFragment();
    renderInto(body, html`${elevation != null
      ? html`<strong>Ground ${formatAltitude(elevation).withUnit}</strong>`
      : nothing}`);
    body.appendChild(createCoordinateCopyRow(lngLat.lat, lngLat.lng));
    pointPopup = new mapboxgl.Popup({ offset: 6, maxWidth: 'none', className: 'point-popup' })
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

  const longPress = new LongPressTracker((x, y) => {
    if (!canPick()) return;
    pressedLong = true;
    open(map.unproject([x, y]));
  });
  const onTouchStart = (e: mapboxgl.MapTouchEvent) => {
    pressedLong = false;
    longPress.start(e.point.x, e.point.y, e.originalEvent.touches.length);
  };
  const onTouchMove = (e: mapboxgl.MapTouchEvent) =>
    longPress.move(e.point.x, e.point.y, e.originalEvent.touches.length);
  const lift = () => {
    longPress.cancel();
    if (pressedLong) swallowClickUntil = Date.now() + SWALLOW_CLICK_MS;
    pressedLong = false;
  };
  const onMoveStart = () => longPress.cancel();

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

  map.on('touchstart', onTouchStart);
  map.on('touchmove', onTouchMove);
  map.on('touchend', lift);
  map.on('touchcancel', lift);
  map.on('movestart', onMoveStart);
  map.on('mousedown', onMouseDown);
  map.on('contextmenu', onContextMenu);
  container.addEventListener('click', onClickCapture, true);

  return () => {
    longPress.cancel();
    pointPopup?.remove();
    map.off('touchstart', onTouchStart);
    map.off('touchmove', onTouchMove);
    map.off('touchend', lift);
    map.off('touchcancel', lift);
    map.off('movestart', onMoveStart);
    map.off('mousedown', onMouseDown);
    map.off('contextmenu', onContextMenu);
    container.removeEventListener('click', onClickCapture, true);
  };
}
