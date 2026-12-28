/**
 * Mapbox DOM popups and marker elements for `mapbox-provider.ts`.
 * All markup goes through lit-html (`html` + `renderInto` from `../render-html`)
 * so no untrusted string ever reaches an HTML sink.
 */
import type { MapColours } from '../comp-map/colours';
import * as mapboxgl from 'mapbox-gl';
import type { FlightEvent, GlideMarker } from '@glidecomp/engine';
import { html, renderInto, type TemplateResult } from '../render-html';
import {
  MAP_FONT_FAMILY,
  GLIDE_LABEL_TEXT_SHADOW,
  CROSSHAIR_MAP_SVG,
  formatGlideLabel,
  setGlideLabelContent,
} from './map-provider-shared';
import { createCoordinateCopyRow } from './coordinate-copy';
import { formatClock } from './clock';

/** A popup's content as DOM — `Popup.setHTML` would be a string sink. */
export function popupContent(content: TemplateResult): DocumentFragment {
  const frag = document.createDocumentFragment();
  renderInto(frag, content);
  return frag;
}

/** Text-only popup body for a hazard or area of interest. */
export function buildAreaFeaturePopupContent(props: {
  name?: string;
  layer?: string;
  description?: string;
}): DocumentFragment {
  const { name, layer, description } = props;
  return popupContent(html`<div style="font:13px/1.35 ${MAP_FONT_FAMILY};color:#0f172a;">
    <strong style="display:block;">${name || 'Unnamed'}</strong>
    ${layer && layer !== name ? html`<span style="display:block;color:#475569;">${layer}</span>` : ''}
    ${description ? html`<span style="display:block;margin-top:4px;white-space:pre-line;">${description}</span>` : ''}
  </div>`);
}

/** Popup body for a key flight event marker, including the copyable coordinates row. */
export function buildEventPopupContent(event: FlightEvent): DocumentFragment {
  const popupBody = popupContent(html`
    <strong>${event.description}</strong><br>
    ${formatClock(event.time)}
  `);
  popupBody.appendChild(createCoordinateCopyRow(event.latitude, event.longitude));
  return popupBody;
}

/**
 * A key flight event as the pre-rendered map marks a place: a small dot. The
 * element round it is 24 px, so the dot is as easy to press as it was.
 */
export function createEventDotElement({ ink, halo }: MapColours): HTMLElement {
  const el = document.createElement('div');
  el.className = 'event-marker';
  el.style.cssText = 'width:24px;height:24px;display:flex;align-items:center;justify-content:center;cursor:pointer;';
  const dot = document.createElement('div');
  dot.style.cssText = `width:9px;height:9px;border-radius:50%;background:${ink};box-shadow:0 0 0 2px ${halo};`;
  el.appendChild(dot);
  return el;
}

/** Circular marker element for a key flight event. */
export function createEventMarkerElement(color: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'event-marker';
  el.style.width = '20px';
  el.style.height = '20px';
  el.style.borderRadius = '50%';
  el.style.backgroundColor = color;
  el.style.border = '2px solid white';
  el.style.boxShadow = '0 2px 4px rgba(0,0,0,0.3)';
  el.style.cursor = 'pointer';
  return el;
}

/** GPS-style position dot shown when scrubbing a track in 2D. */
export function createTrackScrubDotElement(color = '#3b82f6'): HTMLElement {
  const el = document.createElement('div');
  el.style.cssText =
    `width:14px;height:14px;border-radius:50%;background:${color};` +
    'border:2.5px solid #fff;box-shadow:0 0 4px rgba(0,0,0,0.5);';
  return el;
}

/** Non-interactive crosshair marker placed at a hovered/selected track point. */
export function createHudCrosshairMarker(
  map: mapboxgl.Map,
  lon: number,
  lat: number,
): mapboxgl.Marker {
  const crosshairEl = document.createElement('div');
  renderInto(crosshairEl, CROSSHAIR_MAP_SVG);
  crosshairEl.style.pointerEvents = 'none';
  return new mapboxgl.Marker({ element: crosshairEl })
    .setLngLat([lon, lat])
    .addTo(map);
}

/** Inject the throbbing marker keyframes once per document. */
export function ensureThrobAnimationStyle(): void {
  if (document.getElementById('throb-animation-style')) return;
  const styleSheet = document.createElement('style');
  styleSheet.id = 'throb-animation-style';
  styleSheet.textContent = `
    @keyframes throb {
      0%, 100% { box-shadow: 0 0 0 0 currentColor; }
      50% { box-shadow: 0 0 0 20px transparent; }
    }
    .throb-marker {
      animation: throb 0.5s ease-in-out 4;
    }
  `;
  document.head.appendChild(styleSheet);
}

/** Endpoint or point marker element used when panning to a flight event. */
export function createEventEndpointMarkerElement(
  color: string,
  variant: 'ring' | 'filled' | 'point',
  throb: boolean,
): HTMLElement {
  const el = document.createElement('div');
  const size = variant === 'point' ? '16px' : '14px';
  el.style.width = size;
  el.style.height = size;
  el.style.borderRadius = '50%';
  el.style.backgroundColor = variant === 'ring' ? 'transparent' : color;
  el.style.border = variant === 'ring' ? `3px solid ${color}` : '3px solid white';
  el.style.boxShadow = '0 2px 6px rgba(0,0,0,0.4)';
  if (throb) {
    el.classList.add('throb-marker');
  }
  return el;
}

export interface GlideMarkerPairOptions {
  chevronColor: string;
  labelColor?: string;
  labelIndex: number;
  fastest?: boolean;
  showAltitude?: boolean;
  elevate?: boolean;
}

/**
 * Add a glide direction chevron and its speed label below it to the map.
 * Returns `[chevronMarker, labelMarker]` so callers keep the chevron-before-label
 * ordering expected by occlusion toggling in the speed overlay.
 */
export function addGlideMarkerPair(
  map: mapboxgl.Map,
  gm: GlideMarker,
  options: GlideMarkerPairOptions,
): [mapboxgl.Marker, mapboxgl.Marker] {
  const chevronEl = document.createElement('div');
  chevronEl.style.cssText = 'display:flex;align-items:center;justify-content:center;';
  renderInto(chevronEl, html`<svg width="28" height="16" viewBox="0 0 20 12" style="transform:rotate(${gm.bearing}deg);">
    <path d="M2 10 L10 2 L18 10" fill="none" stroke=${options.chevronColor} stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`);
  const chevronMarker = new mapboxgl.Marker({
    element: chevronEl,
    rotationAlignment: 'map',
    pitchAlignment: 'map',
  })
    .setLngLat([gm.lon, gm.lat])
    .addTo(map);

  const labelEl = document.createElement('div');
  labelEl.style.cssText = `
    font-family: ${MAP_FONT_FAMILY};
    font-size: 20px;
    font-weight: 600;
    color: ${options.labelColor ?? '#333'};
    white-space: nowrap;
    text-shadow: ${GLIDE_LABEL_TEXT_SHADOW};
    text-align: center;
    line-height: 1.3;
  `;
  const content = options.fastest === undefined && options.showAltitude === undefined
    ? { label: formatGlideLabel(gm) }
    : {
        label: formatGlideLabel(gm),
        fastest: options.fastest,
        showAltitude: options.showAltitude,
      };
  setGlideLabelContent(labelEl, content);
  labelEl.dataset.labelIndex = String(options.labelIndex);

  const labelMarker = new mapboxgl.Marker({ element: labelEl, anchor: 'top', offset: [0, 12] })
    .setLngLat([gm.lon, gm.lat])
    .addTo(map);
  if (options.elevate) labelMarker.getElement().style.zIndex = '1';

  return [chevronMarker, labelMarker];
}
