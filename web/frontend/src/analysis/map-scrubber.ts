/**
 * The map's scrubbers (mapbox-provider.ts): the 3D view's altitude strip,
 * and the multi-track view's strip of every track against time from its start.
 */
import type { IGCFix } from '@glidecomp/engine';
import { calculateAltitudeRange, getAltitudeColorNormalized } from './map-provider-shared';
import { formatAltitude } from './units-browser';
import { formatClock } from './clock';
import { altitudeTicks, timeTicks } from './chart-axis';
import { makeMapSlider } from './map-slider';
import { html, renderInto } from '../render-html';
import { formatDuration } from '../react/lib/format';
import type { LoadedTrack } from './map-provider';
import type { TrackStanding } from './field-scores';

/**
 * The 3D view's altitude scrubber: the flight's altitude profile across
 * the foot of the map, with time and altitude axes. A drag or the
 * keyboard (it is a slider, WCAG 2.1.1) picks a fix, which `onScrub`
 * is told. Returns the strip, already in `container`.
 */
export function createAltitudeScrubber(
  container: HTMLElement,
  fixes: IGCFix[],
  onScrub: (fixIndex: number) => void,
): HTMLElement {
  // Layout constants for axis padding
  const Y_AXIS_WIDTH = 40; // px, left padding for altitude labels
  const X_AXIS_HEIGHT = 16; // px, bottom padding for time labels

  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:absolute;bottom:0;left:0;right:0;height:15%;z-index:10;background:rgba(0,0,0,0.65);cursor:crosshair;touch-action:none;';

  const { minAlt, altRange } = calculateAltitudeRange(fixes);
  const maxAlt = minAlt + altRange;

  // Chart area (inset from axes)
  const chartArea = document.createElement('div');
  chartArea.style.cssText = `position:absolute;top:0;left:${Y_AXIS_WIDTH}px;right:0;bottom:${X_AXIS_HEIGHT}px;`;

  // Create SVG altitude profile
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('viewBox', `0 0 ${fixes.length} 100`);
  svg.style.cssText = 'display:block;width:100%;height:100%;';

  // Build filled area polygon
  let pathD = `M 0 100 `;
  for (let i = 0; i < fixes.length; i++) {
    const y = altRange > 0 ? 100 - ((fixes[i].gnssAltitude - minAlt) / altRange) * 95 : 50;
    pathD += `L ${i} ${y} `;
  }
  pathD += `L ${fixes.length - 1} 100 Z`;

  // Create gradient definition
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
  gradient.setAttribute('id', 'scrubber-grad');
  gradient.setAttribute('x1', '0');
  gradient.setAttribute('y1', '0');
  gradient.setAttribute('x2', '1');
  gradient.setAttribute('y2', '0');

  const numStops = Math.min(50, fixes.length);
  for (let i = 0; i < numStops; i++) {
    const idx = Math.round((i / (numStops - 1)) * (fixes.length - 1));
    const normalizedAlt = altRange > 0 ? (fixes[idx].gnssAltitude - minAlt) / altRange : 0.5;
    const stop = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop.setAttribute('offset', `${(i / (numStops - 1)) * 100}%`);
    stop.setAttribute('stop-color', getAltitudeColorNormalized(normalizedAlt));
    gradient.appendChild(stop);
  }
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', pathD);
  path.setAttribute('fill', 'url(#scrubber-grad)');
  path.setAttribute('opacity', '0.8');
  svg.appendChild(path);

  // Altitude profile outline
  let outlineD = '';
  for (let i = 0; i < fixes.length; i++) {
    const y = altRange > 0 ? 100 - ((fixes[i].gnssAltitude - minAlt) / altRange) * 95 : 50;
    outlineD += (i === 0 ? 'M ' : 'L ') + `${i} ${y} `;
  }
  const outline = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  outline.setAttribute('d', outlineD);
  outline.setAttribute('fill', 'none');
  outline.setAttribute('stroke', 'rgba(255,255,255,0.5)');
  outline.setAttribute('stroke-width', '0.5');
  outline.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.appendChild(outline);

  chartArea.appendChild(svg);

  // Position indicator line (within chart area)
  const indicator = document.createElement('div');
  indicator.style.cssText = 'position:absolute;top:0;bottom:0;width:2px;background:#ff8c00;pointer-events:none;left:0;';
  chartArea.appendChild(indicator);

  wrapper.appendChild(chartArea);

  // ── Y-axis (altitude) labels ──
  const yAxis = document.createElement('div');
  yAxis.style.cssText = `position:absolute;top:0;left:0;width:${Y_AXIS_WIDTH}px;bottom:${X_AXIS_HEIGHT}px;pointer-events:none;`;

  if (altRange > 0) {
    for (const val of altitudeTicks(minAlt, maxAlt, 3)) {
      const pct = ((val - minAlt) / altRange) * 100;
      const label = document.createElement('div');
      label.style.cssText = `position:absolute;right:2px;bottom:${pct}%;transform:translateY(50%);font-size:11px;line-height:1;color:rgba(255,255,255,0.7);display:flex;align-items:center;gap:1px;white-space:nowrap;`;
      const fv = formatAltitude(val);
      renderInto(label, html`<span>${fv.formatted}</span><span style="width:4px;height:1px;background:rgba(255,255,255,0.4);display:inline-block;flex-shrink:0;"></span>`);
      yAxis.appendChild(label);
    }
  }
  wrapper.appendChild(yAxis);

  // ── X-axis (time) labels ──
  const xAxis = document.createElement('div');
  xAxis.style.cssText = `position:absolute;left:${Y_AXIS_WIDTH}px;right:0;bottom:0;height:${X_AXIS_HEIGHT}px;pointer-events:none;`;

  if (fixes.length >= 2) {
    const startMs = fixes[0].time.getTime();
    const endMs = fixes[fixes.length - 1].time.getTime();
    const durationMs = endMs - startMs;
    if (durationMs > 0) {
      for (const tickMs of timeTicks(fixes[0].time, endMs, 5)) {
        const pct = ((tickMs - startMs) / durationMs) * 100;
        const label = document.createElement('div');
        label.style.cssText = `position:absolute;left:${pct}%;top:0;transform:translateX(-50%);font-size:11px;line-height:1;color:rgba(255,255,255,0.7);display:flex;flex-direction:column;align-items:center;`;
        const hhmm = formatClock(new Date(tickMs), { seconds: false });
        renderInto(label, html`<span style="width:1px;height:4px;background:rgba(255,255,255,0.4);display:block;"></span><span>${hhmm}</span>`);
        xAxis.appendChild(label);
      }
    }
  }
  wrapper.appendChild(xAxis);

  // Scrub interaction — uses chartArea for position calculations. A drag
  // and the keyboard both land in scrubTo.
  const lastFix = Math.max(0, fixes.length - 1);
  function scrubTo(fixIndex: number, fraction = lastFix > 0 ? fixIndex / lastFix : 0): void {
    // Update indicator position
    indicator.style.left = `${fraction * 100}%`;
    onScrub(fixIndex);
    slider.update(fixIndex);
  }

  function scrubToX(clientX: number): void {
    const rect = chartArea.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    scrubTo(Math.round(fraction * lastFix), fraction);
  }

  // WCAG 2.1.1: the strip is a slider from the keyboard too.
  const slider = makeMapSlider(wrapper, {
    label: 'Flight time',
    range: {
      min: 0,
      max: lastFix,
      step: Math.max(1, Math.round(lastFix / 100)),
      page: Math.max(1, Math.round(lastFix / 10)),
    },
    value: 0,
    onChange: (fixIndex) => scrubTo(fixIndex),
    valueText: (fixIndex) => {
      const fix = fixes[fixIndex];
      return fix ? `${formatClock(fix.time)}, ${formatAltitude(fix.gnssAltitude).withUnit}` : '';
    },
  });

  wrapper.addEventListener('pointerdown', (e: PointerEvent) => {
    wrapper.setPointerCapture(e.pointerId);
    scrubToX(e.clientX);
  });
  wrapper.addEventListener('pointermove', (e: PointerEvent) => {
    if (wrapper.hasPointerCapture(e.pointerId)) {
      scrubToX(e.clientX);
    }
  });

  container.appendChild(wrapper);
  return wrapper;
}

/** A ranked pilot's colour: bright orange for #1, fading to grey for last. */
export function getRankColor(rank: number, totalPilots: number): string {
  if (totalPilots <= 1) return '#ff8c00';
  const t = (rank - 1) / (totalPilots - 1); // 0 = leader, 1 = last
  // Interpolate from orange (#ff8c00) to grey (#888888)
  const r = Math.round(255 * (1 - t) + 136 * t);
  const g = Math.round(140 * (1 - t) + 136 * t);
  const b = Math.round(0 * (1 - t) + 136 * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/** A track placed on the multi-track scrubber's time axis. */
export interface TrackAlignment {
  track: LoadedTrack;
  /** When its flight starts (ms): its start crossing, else its first fix. */
  startTime: number;
  endTime: number;
  duration: number;
  trackIndex: number;
}

/**
 * Line the tracks up by their start: the scorer's start time when the
 * standings carry one (a score computed in the browser), else the track's
 * own start event, else its first fix.
 */
export function alignTracks(tracks: LoadedTrack[], standings: TrackStanding[]): TrackAlignment[] {
  return tracks.map((track, ti) => {
    const standing = standings.find(s => s.trackKey === track.filename);
    const sssTime: number | null = standing?.sssTime
      ?? track.events.find(e => e.type === 'start_reaching')?.time.getTime()
      ?? null;
    const startTime = sssTime ?? track.fixes[0]?.time.getTime() ?? 0;
    const endTime = track.fixes[track.fixes.length - 1]?.time.getTime() ?? 0;
    return { track, startTime, endTime, duration: endTime - startTime, trackIndex: ti };
  });
}

/** The fix closest in time to `time` (ms); the first of a tie; 0 for no fixes. */
export function nearestFixIndexAt(fixes: readonly IGCFix[], time: number): number {
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < fixes.length; i++) {
    const diff = Math.abs(fixes[i].time.getTime() - time);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * The multi-track scrubber: every track's altitude against time from its
 * start, the longest flight across the strip. A drag or the keyboard
 * picks a time, which `onScrub` is told as a fraction of the longest
 * flight, with the alignments and a box above the strip for labels.
 * Returns the strip, already in `container`.
 */
export function createMultiTrackScrubberStrip(
  container: HTMLElement,
  tracks: LoadedTrack[],
  standings: TrackStanding[],
  onScrub: (fraction: number, alignments: TrackAlignment[], labels: HTMLElement) => void,
): HTMLElement {

  const Y_AXIS_WIDTH = 40;
  const X_AXIS_HEIGHT = 16;

  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:absolute;bottom:0;left:0;right:0;height:15%;z-index:10;background:rgba(0,0,0,0.65);cursor:crosshair;touch-action:none;';

  const chartArea = document.createElement('div');
  chartArea.style.cssText = `position:absolute;top:0;left:${Y_AXIS_WIDTH}px;right:0;bottom:${X_AXIS_HEIGHT}px;`;

  const trackAlignments = alignTracks(tracks, standings);

  // Max duration for x-axis
  const maxDuration = Math.max(...trackAlignments.map(a => a.duration), 1);

  // Create SVG with all track profiles
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('viewBox', `0 0 1000 100`);
  svg.style.cssText = 'display:block;width:100%;height:100%;';

  // Find global alt range
  let globalMinAlt = Infinity, globalMaxAlt = -Infinity;
  for (const track of tracks) {
    for (const fix of track.fixes) {
      if (fix.gnssAltitude < globalMinAlt) globalMinAlt = fix.gnssAltitude;
      if (fix.gnssAltitude > globalMaxAlt) globalMaxAlt = fix.gnssAltitude;
    }
  }
  const altRange = globalMaxAlt - globalMinAlt || 1;

  // Draw each track as a squiggly line
  for (let ti = 0; ti < trackAlignments.length; ti++) {
    const alignment = trackAlignments[ti];
    const { track } = alignment;
    // Color by position in the visible set, not original rank
    const color = getRankColor(ti + 1, tracks.length);

    let pathD = '';
    for (let i = 0; i < track.fixes.length; i++) {
      const fix = track.fixes[i];
      const elapsed = fix.time.getTime() - alignment.startTime;
      const x = (elapsed / maxDuration) * 1000;
      const y = 100 - ((fix.gnssAltitude - globalMinAlt) / altRange) * 90;
      pathD += (i === 0 ? 'M ' : 'L ') + `${x.toFixed(1)} ${y.toFixed(1)} `;
    }

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    path.setAttribute('opacity', '0.85');
    svg.appendChild(path);
  }

  chartArea.appendChild(svg);

  // Position indicator
  const indicator = document.createElement('div');
  indicator.style.cssText = 'position:absolute;top:0;bottom:0;width:2px;background:#ff8c00;pointer-events:none;left:0;';
  chartArea.appendChild(indicator);

  wrapper.appendChild(chartArea);

  // Top-3 pilot labels container (positioned above scrubber)
  const labelsContainer = document.createElement('div');
  labelsContainer.id = 'multi-scrubber-labels';
  labelsContainer.style.cssText = 'position:absolute;top:-80px;left:0;right:0;height:80px;pointer-events:none;z-index:11;';
  wrapper.appendChild(labelsContainer);

  // Scrub interaction. A drag and the keyboard both land in scrubTo.
  let scrubbing = false;

  function scrubTo(fraction: number): void {
    indicator.style.left = `${fraction * 100}%`;

    // Update top-3 markers on the map
    onScrub(fraction, trackAlignments, labelsContainer);
    slider.update(Math.round(fraction * 1000));
  }

  function scrubToX(clientX: number): void {
    const rect = chartArea.getBoundingClientRect();
    scrubTo(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)));
  }

  // WCAG 2.1.1: a slider from the keyboard too, in thousandths of the
  // longest flight from its start.
  const slider = makeMapSlider(chartArea, {
    label: 'Time from start',
    range: { min: 0, max: 1000, step: 10, page: 100 },
    value: 0,
    onChange: (perMille) => scrubTo(perMille / 1000),
    valueText: (perMille) => formatDuration(Math.round(((perMille / 1000) * maxDuration) / 1000)),
  });

  chartArea.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    chartArea.setPointerCapture(e.pointerId);
    scrubToX(e.clientX);
  });
  chartArea.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubToX(e.clientX);
  });
  chartArea.addEventListener('pointerup', () => { scrubbing = false; });

  container.appendChild(wrapper);
  return wrapper;
}
