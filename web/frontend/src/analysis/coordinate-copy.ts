// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Coordinates a reader can copy off a map, or open in a maps app.
 *
 * Three places show a point's coordinates with a Copy button and links to
 * Google Maps and Apple Maps: the analysis page's track-point HUD, its event
 * markers' popups, and the popup a long press (or a right-click) opens on any
 * of the app's maps (`point-coordinates.ts`). All three use the one row built
 * here, so the format and the behaviour cannot drift apart.
 *
 * The format is the route editor's own (`formatCoords` in
 * `react/comp/route-editor.ts`, reused rather than copied): decimal degrees,
 * latitude first, six places (about 0.1 m). That pastes straight into a
 * waypoint's Coordinates field, Google Maps, Apple Maps and most GPS tools.
 */

import { html, renderElement } from '../render-html';
import { formatCoords } from '../react/comp/route-editor';

/** "-36.123456, 147.123456" — latitude first, six decimal places. */
export const formatCoordinates = formatCoords;

/**
 * The point in Google Maps: the documented Maps URLs search, which drops a
 * pin on a coordinate pair. On a phone it opens the Google Maps app if it is
 * installed.
 */
export function googleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/**
 * The point in Apple Maps: `ll` centres on it and `q` labels the pin. On an
 * Apple device it opens the Maps app; elsewhere, Apple Maps on the web.
 */
export function appleMapsUrl(lat: number, lon: number): string {
  const ll = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `https://maps.apple.com/?ll=${ll}&q=${ll}`;
}

/** How long "Copied" stays on the button before it says "Copy" again. */
const COPIED_FOR_MS = 1500;

/**
 * Put `text` on the clipboard. The async Clipboard API first; where that is
 * missing or refused (an insecure context, an old WebView) the selected text
 * and `execCommand('copy')`. Resolves true only if one of them worked.
 */
async function writeClipboard(text: string, fallbackTarget: HTMLElement): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection fallback.
  }
  selectContents(fallbackTarget);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

function selectContents(el: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * The coordinates as selectable text with a Copy button, and under them links
 * that open the point in Google Maps and Apple Maps (in a new tab, so the map
 * here keeps its place). The Copy result is announced through a polite live
 * region (interaction guide 3.12); if the copy fails the text is left
 * selected so the reader can copy it by hand.
 */
export function createCoordinateCopyRow(lat: number, lon: number): HTMLElement {
  const text = formatCoordinates(lat, lon);
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  const row = renderElement(html`
    <div class="coord-copy">
      <div class="coord-copy-line">
        <span class="coord-copy-text">${text}</span>
        <button type="button" class="coord-copy-btn" aria-label=${`Copy coordinates ${text}`}>Copy</button>
        <span class="coord-copy-status sr-only" aria-live="polite"></span>
      </div>
      <div class="coord-copy-open">
        <a href=${googleMapsUrl(lat, lon)} target="_blank" rel="noopener noreferrer"
          aria-label="Open in Google Maps (new tab)">Google Maps</a>
        <a href=${appleMapsUrl(lat, lon)} target="_blank" rel="noopener noreferrer"
          aria-label="Open in Apple Maps (new tab)">Apple Maps</a>
      </div>
    </div>
  `);
  const textEl = row.querySelector('.coord-copy-text') as HTMLElement;
  const button = row.querySelector('.coord-copy-btn') as HTMLButtonElement;
  const status = row.querySelector('.coord-copy-status') as HTMLElement;
  // The HUD and the popups sit over the map: a tap here is not a map tap.
  for (const a of row.querySelectorAll('a')) a.addEventListener('click', (e) => e.stopPropagation());
  button.addEventListener('click', async (e) => {
    e.stopPropagation();
    const ok = await writeClipboard(text, textEl);
    if (resetTimer) clearTimeout(resetTimer);
    if (ok) {
      button.textContent = 'Copied';
      status.textContent = `Coordinates copied: ${text}`;
    } else {
      selectContents(textEl);
      status.textContent = 'Could not copy. The coordinates are selected: copy them yourself.';
    }
    resetTimer = setTimeout(() => {
      button.textContent = 'Copy';
      status.textContent = '';
    }, COPIED_FOR_MS);
  });
  return row;
}

// ── Long press ──────────────────────────────────────────────────────────────

/** Hold this long without moving to count as a long press. */
export const LONG_PRESS_MS = 500;
/** A finger that drifts further than this is panning, not pressing. */
export const LONG_PRESS_SLOP_PX = 10;

/**
 * The timing half of a long press, kept apart from the map so it can be
 * tested. Feed it the touch's start, moves and end; it calls `onLongPress`
 * once the finger has held still for {@link LONG_PRESS_MS}. A second finger,
 * a move past {@link LONG_PRESS_SLOP_PX}, or lifting early cancels it.
 */
export class LongPressTracker {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private startX = 0;
  private startY = 0;

  constructor(private readonly onLongPress: (x: number, y: number) => void) {}

  start(x: number, y: number, touches: number): void {
    this.cancel();
    if (touches !== 1) return;
    this.startX = x;
    this.startY = y;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onLongPress(this.startX, this.startY);
    }, LONG_PRESS_MS);
  }

  move(x: number, y: number, touches: number): void {
    if (!this.timer) return;
    if (touches !== 1 || Math.hypot(x - this.startX, y - this.startY) > LONG_PRESS_SLOP_PX) {
      this.cancel();
    }
  }

  /** True while a finger is down and the press has not yet fired. */
  pending(): boolean {
    return this.timer != null;
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
