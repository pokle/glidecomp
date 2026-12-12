/**
 * The 3D view's altitude scrubber (mapbox-provider.ts).
 */
import type { IGCFix } from '@glidecomp/engine';
import { calculateAltitudeRange, getAltitudeColorNormalized } from './map-provider-shared';
import { formatAltitude } from './units-browser';
import { formatClock } from './clock';
import { altitudeTicks, timeTicks } from './chart-axis';
import { makeMapSlider } from './map-slider';
import { html, renderInto } from '../render-html';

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
