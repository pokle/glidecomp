/**
 * Style catalogue, terrain/sky setup, custom Mapbox controls, and 3D camera
 * presets used by `mapbox-provider.ts`.
 */
import type * as mapboxgl from 'mapbox-gl';
import type { IGCFix } from '@glidecomp/engine';
import { html, renderInto, type TemplateResult } from '../render-html';
import { CAMERA_PITCH, FOLLOW_ZOOM } from './map-camera';

// Terrain exaggeration factor — applied to both the Mapbox terrain and
// Threebox 3D track altitudes so the track stays above the terrain surface.
export const TERRAIN_EXAGGERATION = 1.5;

// MapBox style options. `flat` is the style a map without 3D terrain uses
// instead (`terrain: false`). Ours draws its hillshade from the terrain's
// elevation tiles, about 1.8 MB for one flight's view; Mapbox's own Outdoors
// shades relief from vector tiles and settles in a quarter of the time.
// `dark`: its ground is dark, so what is drawn on it has to be light.
export type MapboxStyle = { id: string; name: string; style: string; flat?: string; dark?: true };

export const MAPBOX_STYLES: MapboxStyle[] = [
  {
    id: 'outdoors',
    name: 'Outdoors',
    style: 'mapbox://styles/poklet/cmkceyuoc00ha01svg6lb767k',
    flat: 'mapbox://styles/mapbox/outdoors-v12',
  },
  { id: 'satellite', name: 'Satellite', style: 'mapbox://styles/mapbox/satellite-streets-v12', dark: true },
  { id: 'streets', name: 'Streets', style: 'mapbox://styles/mapbox/streets-v12' },
  { id: 'light', name: 'Light', style: 'mapbox://styles/mapbox/light-v11' },
  { id: 'dark', name: 'Dark', style: 'mapbox://styles/mapbox/dark-v11', dark: true },
];

/** Pick a saved style by id, falling back to the default (Outdoors). */
export function resolveInitialMapboxStyle(styleId: string | undefined): MapboxStyle {
  const savedStyle = styleId ? MAPBOX_STYLES.find(s => s.id === styleId) : null;
  return savedStyle ?? MAPBOX_STYLES[0];
}

/** The style URL to draw: a flat map takes the style's flat version, if it has one. */
export function resolveMapboxStyleUrl(style: MapboxStyle, terrain: boolean): string {
  return (terrain ? undefined : style.flat) ?? style.style;
}

/** The DEM-backed 3D ground, exaggerated, and an atmosphere above it. */
export function addTerrainAndSky(map: mapboxgl.Map): void {
  if (!map.getSource('mapbox-dem')) {
    map.addSource('mapbox-dem', {
      type: 'raster-dem',
      url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
      tileSize: 512,
      maxzoom: 14,
    });
  }
  map.setTerrain({ source: 'mapbox-dem', exaggeration: TERRAIN_EXAGGERATION });
  if (!map.getLayer('sky')) {
    map.addLayer({
      id: 'sky',
      type: 'sky',
      paint: {
        'sky-type': 'atmosphere',
        'sky-atmosphere-sun': [0.0, 90.0],
        'sky-atmosphere-sun-intensity': 15,
      },
    });
  }
}

/** Style selector control (top-left, below menu button). */
export class MapBoxStyleControl implements mapboxgl.IControl {
  private container: HTMLElement | null = null;
  private readonly initialStyleId: string;
  private readonly onSelect: (style: MapboxStyle) => void;

  constructor(initialStyleId: string, onSelect: (style: MapboxStyle) => void) {
    this.initialStyleId = initialStyleId;
    this.onSelect = onSelect;
  }

  onAdd(): HTMLElement {
    this.container = document.createElement('div');
    this.container.className = 'mapboxgl-ctrl mapboxgl-ctrl-group';

    const select = document.createElement('select');
    select.style.cssText = 'padding: 6px 8px; border: none; background: white; color: #1e293b; cursor: pointer; font-size: 12px;';

    for (const style of MAPBOX_STYLES) {
      const option = document.createElement('option');
      option.value = style.id;
      option.textContent = style.name;
      select.appendChild(option);
    }

    select.value = this.initialStyleId;

    select.addEventListener('change', () => {
      const selectedStyle = MAPBOX_STYLES.find(s => s.id === select.value);
      if (selectedStyle) {
        this.onSelect(selectedStyle);
      }
    });

    this.container.appendChild(select);
    return this.container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = null;
  }
}

// ── 3D camera presets ───────────────────────────────────────────────────

export type CameraPreset = 'side' | 'top' | 'behind' | 'front';

const CAMERA_PRESETS: { id: CameraPreset; label: string; icon: TemplateResult }[] = [
  { id: 'side', label: 'Side', icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>` },
  { id: 'top', label: 'Top', icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="10"/></svg>` },
  { id: 'behind', label: 'Behind', icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>` },
  { id: 'front', label: 'Front', icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>` },
];

/**
 * Compute drone camera parameters for a fix.
 * Keeps the glider centred without rotating the map.
 */
export function computeDroneCamera(
  fix: Pick<IGCFix, 'longitude' | 'latitude'>,
  includeZoom = false,
): { center: [number, number]; pitch: number; zoom?: number } {
  const cam: { center: [number, number]; pitch: number; zoom?: number } = {
    center: [fix.longitude, fix.latitude],
    pitch: CAMERA_PITCH,
  };
  if (includeZoom) cam.zoom = FOLLOW_ZOOM;
  return cam;
}

/** Bearing and pitch target for a 3D camera preset. */
export function computeCameraPresetPose(
  preset: CameraPreset,
  trackBearing: number,
  currentBearing: number,
): { bearing: number; pitch: number } {
  switch (preset) {
    case 'side':
      return { bearing: trackBearing - 90, pitch: CAMERA_PITCH };
    case 'top':
      return { bearing: currentBearing, pitch: 0 };
    case 'behind':
      return { bearing: trackBearing, pitch: CAMERA_PITCH };
    case 'front':
      return { bearing: trackBearing + 180, pitch: CAMERA_PITCH };
  }
}

/**
 * Bearing update for presets that follow the flight direction during scrubbing.
 * Returns null for presets that keep the current bearing (`side`, `top`).
 */
export function computePresetFollowBearing(
  preset: CameraPreset,
  trackBearing: number,
): number | null {
  if (preset === 'side' || preset === 'top') return null;
  return preset === 'behind' ? trackBearing : trackBearing + 180;
}

/** Camera preset segmented control (shown only in 3D mode). */
export class CameraPresetControl {
  private el: HTMLElement | null = null;
  private buttons: Map<CameraPreset, HTMLButtonElement> = new Map();
  private readonly map: mapboxgl.Map;
  private readonly getInitialPreset: () => CameraPreset;
  private readonly onSelect: (preset: CameraPreset) => void;

  constructor(
    map: mapboxgl.Map,
    getInitialPreset: () => CameraPreset,
    onSelect: (preset: CameraPreset) => void,
  ) {
    this.map = map;
    this.getInitialPreset = getInitialPreset;
    this.onSelect = onSelect;
  }

  create(): void {
    if (this.el) return;
    this.el = document.createElement('div');
    // Under the page bar (analysis.html #page-bar), not behind its title.
    this.el.style.cssText = 'position:absolute;top:calc(4rem + env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:10;display:flex;gap:0;border-radius:6px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.3);';

    const initialPreset = this.getInitialPreset();
    for (const preset of CAMERA_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = preset.label;
      btn.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:3px;padding:6px 10px;border:none;cursor:pointer;font-size:11px;font-family:inherit;color:#1e293b;background:white;border-right:1px solid #e2e8f0;';
      renderInto(btn, html`${preset.icon}<span>${preset.label}</span>`);
      if (preset.id === initialPreset) {
        btn.style.background = '#e2e8f0';
        btn.style.fontWeight = 'bold';
      }
      btn.addEventListener('click', () => {
        this.onSelect(preset.id);
        this.updateActive(preset.id);
      });
      this.buttons.set(preset.id, btn);
      this.el.appendChild(btn);
    }
    // Remove border-right from last button
    const lastBtn = this.el.lastElementChild as HTMLElement;
    if (lastBtn) lastBtn.style.borderRight = 'none';
    this.map.getContainer().appendChild(this.el);
  }

  updateActive(id: CameraPreset): void {
    for (const [presetId, btn] of this.buttons) {
      if (presetId === id) {
        btn.style.background = '#e2e8f0';
        btn.style.fontWeight = 'bold';
      } else {
        btn.style.background = 'white';
        btn.style.fontWeight = '';
      }
    }
  }

  remove(): void {
    this.el?.remove();
    this.el = null;
    this.buttons.clear();
  }
}
