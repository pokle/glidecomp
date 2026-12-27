// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * The replay's point popup: a long press (touch) or a right-click (mouse) on
 * the ground opens a small panel with that point's coordinates, a Copy
 * button, links to Google Maps and Apple Maps, the ground elevation where the
 * backdrop knows it and, for an organiser, Add waypoint links
 * (`analysis/map-add-waypoint.ts`).
 *
 * The same popup as every 2D map's (`analysis/point-coordinates.ts`), built
 * here rather than reused because the replay is not one Mapbox map: the
 * abstract backdrop is a three.js scene with no map at all, and the terrain
 * backdrop's map is the replay's to drive. Each backend answers where the
 * ground is under a screen point (`Backend.groundAt`), so the popup works the
 * same on both. The abstract backdrop has no ground data, so its popup has
 * coordinates and no elevation.
 *
 * The gesture rules are the 2D map's (docs/mapbox-interactions-spec.md,
 * "Point popup"): a finger held 500 ms within 10 px, or a right-click that
 * moved 4 px or less (a right-drag pans or orbits). The point is the ground
 * the finger first landed on. The lift after a long press is not a tap: the
 * viewer asks {@link ReplayPointPopup.swallowsLift} before it picks a pilot.
 *
 * The panel does not follow the camera. It closes when the reader presses the
 * scene again, presses Escape, or uses its ✕.
 */

import { html, renderElement } from '../render-html';
import { createCoordinateCopyRow, LongPressTracker } from '../analysis/coordinate-copy';
import { createAddWaypointLinks, type AddWaypointContext } from '../analysis/map-add-waypoint';
import type { MapPickDetails } from '../analysis/map-provider';
import { formatAltitude } from '../analysis/units-browser';

/** A right-drag pans or orbits; more than this and it was not a click. */
const RIGHT_CLICK_SLOP_PX = 4;

/** After a long press lifts, a pick within this long is the lift, not a tap. */
const SWALLOW_LIFT_MS = 600;

export interface ReplayPointPopupOptions {
  /** The ground under a point of the container, in WGS84, or null (sky). */
  groundAt: (px: number, py: number) => { lat: number; lon: number } | null;
  /** Metres AMSL, un-exaggerated, or null where the backdrop has no ground data. */
  groundElevation: (lat: number, lon: number) => number | null;
  /** Where the replay is, for the Add waypoint links. */
  addWaypoint: () => AddWaypointContext;
}

export class ReplayPointPopup {
  private panel: HTMLElement | null = null;
  private pressAt: { x: number; y: number } | null = null;
  private pressedLong = false;
  private swallowUntil = 0;
  private rightDownAt: { x: number; y: number } | null = null;
  private longPress: LongPressTracker;

  constructor(
    private container: HTMLElement,
    private opts: ReplayPointPopupOptions,
  ) {
    this.longPress = new LongPressTracker(() => {
      if (!this.pressAt) return;
      this.pressedLong = true;
      this.open(this.pressAt.x, this.pressAt.y);
    });
  }

  attach(): void {
    const c = this.container;
    c.addEventListener('touchstart', this.onTouchStart, { passive: true });
    c.addEventListener('touchmove', this.onTouchMove, { passive: true });
    c.addEventListener('touchend', this.lift, { passive: true });
    c.addEventListener('touchcancel', this.lift, { passive: true });
    // Capture: the backends' own listeners sit on their canvases, below this.
    c.addEventListener('pointerdown', this.onPointerDown, true);
    c.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('keydown', this.onKeyDown);
  }

  detach(): void {
    const c = this.container;
    this.longPress.cancel();
    this.close();
    c.removeEventListener('touchstart', this.onTouchStart);
    c.removeEventListener('touchmove', this.onTouchMove);
    c.removeEventListener('touchend', this.lift);
    c.removeEventListener('touchcancel', this.lift);
    c.removeEventListener('pointerdown', this.onPointerDown, true);
    c.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('keydown', this.onKeyDown);
  }

  /**
   * Whether a release now is the lift of a long press, which must not pick a
   * pilot or clear the one being followed. Asking clears it: only one
   * release is the lift.
   */
  swallowsLift(): boolean {
    if (Date.now() >= this.swallowUntil) return false;
    this.swallowUntil = 0;
    return true;
  }

  /** Whether the popup is open (tests and the viewer). */
  get isOpen(): boolean {
    return this.panel !== null;
  }

  close(): void {
    this.panel?.remove();
    this.panel = null;
  }

  private local(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.container.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  private onTouchStart = (e: TouchEvent): void => {
    this.pressedLong = false;
    this.pressAt = null;
    if (e.touches.length !== 1 || this.inPanel(e.target)) {
      this.longPress.cancel();
      return;
    }
    const p = this.local(e.touches[0].clientX, e.touches[0].clientY);
    this.pressAt = p;
    this.longPress.start(p.x, p.y, 1);
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (e.touches.length === 0) return;
    const p = this.local(e.touches[0].clientX, e.touches[0].clientY);
    this.longPress.move(p.x, p.y, e.touches.length);
  };

  private lift = (): void => {
    this.longPress.cancel();
    if (this.pressedLong) this.swallowUntil = Date.now() + SWALLOW_LIFT_MS;
    this.pressedLong = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.inPanel(e.target)) return;
    // Pressing the scene again puts the popup away.
    this.close();
    this.rightDownAt = e.button === 2 ? this.local(e.clientX, e.clientY) : null;
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    if (this.inPanel(e.target) || this.pressedLong) return;
    const p = this.local(e.clientX, e.clientY);
    if (this.rightDownAt && Math.hypot(p.x - this.rightDownAt.x, p.y - this.rightDownAt.y) > RIGHT_CLICK_SLOP_PX) {
      return;
    }
    // Android's own long press can beat the tracker to it.
    if (this.longPress.pending()) {
      this.longPress.cancel();
      this.pressedLong = true;
    }
    this.open(p.x, p.y);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.panel) this.close();
  };

  private inPanel(target: EventTarget | null): boolean {
    return !!this.panel && target instanceof Node && this.panel.contains(target);
  }

  private open(x: number, y: number): void {
    this.close();
    const ground = this.opts.groundAt(x, y);
    if (!ground) return; // the sky: no ground under the point
    let elevation: number | null = null;
    try {
      elevation = this.opts.groundElevation(ground.lat, ground.lon);
    } catch {
      elevation = null;
    }

    const panel = renderElement(html`
      <div class="replay-point-popup panel" role="group" aria-label="Point on the map">
        <div class="replay-point-popup-head">
          ${elevation != null
            ? html`<strong>Ground ${formatAltitude(elevation).withUnit}</strong>`
            : html`<strong>This point</strong>`}
          <button type="button" class="replay-point-popup-close touch-target" aria-label="Close">✕</button>
        </div>
      </div>
    `);
    panel.appendChild(createCoordinateCopyRow(ground.lat, ground.lon));
    const details: MapPickDetails = elevation != null ? { elevation } : {};
    panel.appendChild(
      createAddWaypointLinks(ground.lat, ground.lon, details, this.opts.addWaypoint(), undefined, () =>
        this.place(panel, x, y),
      ),
    );
    // Not the scene's: a press here must not pan, orbit or pick a pilot.
    for (const type of ['pointerdown', 'pointerup', 'click', 'wheel'] as const) {
      panel.addEventListener(type, (e) => e.stopPropagation());
    }
    panel.querySelector('.replay-point-popup-close')!.addEventListener('click', () => this.close());
    this.container.appendChild(panel);
    this.panel = panel;
    this.place(panel, x, y);
  }

  /** Just above the point, kept inside the container. */
  private place(panel: HTMLElement, x: number, y: number): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const r = panel.getBoundingClientRect();
    let left = x - r.width / 2;
    let top = y - r.height - 10;
    if (top < 4) top = y + 10; // no room above: below
    left = Math.max(4, Math.min(w - r.width - 4, left));
    top = Math.max(4, Math.min(h - r.height - 4, top));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }
}
