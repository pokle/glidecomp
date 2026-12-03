// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appleMapsUrl,
  createCoordinateCopyRow,
  googleMapsUrl,
  formatCoordinates,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  LongPressTracker,
} from './coordinate-copy';
import { parseCoords } from '../react/comp/route-editor';

describe('formatCoordinates', () => {
  it('writes latitude first, to six places', () => {
    expect(formatCoordinates(-36.1234567, 147.9)).toBe('-36.123457, 147.900000');
  });

  it("reads back through the route editor's Coordinates field", () => {
    const parsed = parseCoords(formatCoordinates(46.3001, 13.1234));
    expect(parsed).toEqual({ lat: 46.3001, lon: 13.1234 });
  });
});

describe('maps links', () => {
  it('drops a pin at the point in Google Maps', () => {
    expect(googleMapsUrl(-36.5, 147.25)).toBe(
      'https://www.google.com/maps/search/?api=1&query=-36.500000,147.250000',
    );
  });

  it('centres on and labels the point in Apple Maps', () => {
    expect(appleMapsUrl(-36.5, 147.25)).toBe(
      'https://maps.apple.com/?ll=-36.500000,147.250000&q=-36.500000,147.250000',
    );
  });
});

describe('createCoordinateCopyRow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the coordinates and a Copy button that names them', () => {
    const row = createCoordinateCopyRow(-36.5, 147.25);
    expect(row.querySelector('.coord-copy-text')?.textContent).toBe('-36.500000, 147.250000');
    const button = row.querySelector('button')!;
    expect(button.textContent).toBe('Copy');
    expect(button.getAttribute('aria-label')).toBe('Copy coordinates -36.500000, 147.250000');
  });

  it('links to the point in Google Maps and Apple Maps, in a new tab', () => {
    const row = createCoordinateCopyRow(-36.5, 147.25);
    const google = row.querySelector('a[aria-label="Open in Google Maps (new tab)"]')!;
    const apple = row.querySelector('a[aria-label="Open in Apple Maps (new tab)"]')!;
    expect(google.getAttribute('href')).toBe(googleMapsUrl(-36.5, 147.25));
    expect(apple.getAttribute('href')).toBe(appleMapsUrl(-36.5, 147.25));
    for (const a of [google, apple]) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(google.textContent).toBe('Google Maps');
    expect(apple.textContent).toBe('Apple Maps');
  });

  it('copies them, says so, and goes back to Copy', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const row = createCoordinateCopyRow(-36.5, 147.25);
    const button = row.querySelector('button')!;
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledWith('-36.500000, 147.250000');
    expect(row.querySelector('[aria-live="polite"]')?.textContent).toBe(
      'Coordinates copied: -36.500000, 147.250000',
    );
    vi.advanceTimersByTime(2000);
    expect(button.textContent).toBe('Copy');
  });

  it('does not let the tap reach the map underneath', () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const host = document.createElement('div');
    const onHostClick = vi.fn();
    host.addEventListener('click', onHostClick);
    const row = createCoordinateCopyRow(0, 0);
    host.appendChild(row);
    row.querySelector('button')!.click();
    expect(onHostClick).not.toHaveBeenCalled();
  });
});

describe('LongPressTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires once a single finger has held still long enough', () => {
    const onLongPress = vi.fn();
    const t = new LongPressTracker(onLongPress);
    t.start(100, 200, 1);
    t.move(103, 202, 1);
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onLongPress).not.toHaveBeenCalled();
    expect(t.pending()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledWith(100, 200);
    expect(t.pending()).toBe(false);
  });

  it('is a pan, not a press, once the finger moves past the slop', () => {
    const onLongPress = vi.fn();
    const t = new LongPressTracker(onLongPress);
    t.start(100, 200, 1);
    t.move(100 + LONG_PRESS_SLOP_PX + 1, 200, 1);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('ignores two fingers and an early lift', () => {
    const onLongPress = vi.fn();
    const t = new LongPressTracker(onLongPress);
    t.start(100, 200, 2);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    t.start(100, 200, 1);
    t.move(100, 200, 2);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    t.start(100, 200, 1);
    vi.advanceTimersByTime(LONG_PRESS_MS / 2);
    t.cancel();
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });
});
