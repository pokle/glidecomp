/**
 * The drawer's backdrop controls: abstract or terrain (terrain needs a
 * Mapbox token), and for terrain the map style, desaturation and fade.
 */
import { html, renderInto } from '../render-html';
import { MAP_STYLES, DEFAULT_MAP_STYLE } from './map-styles';
import type { ReplayViewer } from './replay-viewer';
import { $ } from './dom';

/** Show which button of a choice (backdrop, theme) is the one in use. */
export function paintChoice(btn: HTMLButtonElement, on: boolean): void {
  btn.classList.toggle('bg-lime-500', on);
  btn.classList.toggle('text-slate-900', on);
  btn.classList.toggle('bg-slate-800', !on);
  btn.classList.toggle('text-slate-300', !on);
  btn.classList.toggle('hover:bg-slate-700', !on);
}

/** Wire the controls. */
export function setupBackdropControls(viewer: ReplayViewer): void {
  const bdAbstract = $<HTMLButtonElement>('bdAbstract');
  const bdTerrain = $<HTMLButtonElement>('bdTerrain');
  function paintBackdrop(active: 'abstract' | 'terrain'): void {
    paintChoice(bdAbstract, active === 'abstract');
    paintChoice(bdTerrain, active === 'terrain');
  }
  if (!import.meta.env.VITE_MAPBOX_TOKEN) {
    bdTerrain.disabled = true;
    bdTerrain.classList.add('opacity-40', 'cursor-not-allowed');
    bdTerrain.title = 'Set VITE_MAPBOX_TOKEN to enable the map backdrop';
  }
  // map style picker (terrain only)
  const mapStyleRow = $('mapStyleRow');
  const mapStyleSel = $<HTMLSelectElement>('mapStyle');
  renderInto(
    mapStyleSel,
    MAP_STYLES.map((s) => html`<option value=${s.url}>${s.name}</option>`),
  );
  mapStyleSel.value = DEFAULT_MAP_STYLE.url;
  mapStyleSel.addEventListener('change', () => viewer.setMapStyle(mapStyleSel.value));

  const mapDesaturate = $<HTMLInputElement>('mapDesaturate');
  mapDesaturate.addEventListener('input', () => {
    const v = Number(mapDesaturate.value);
    viewer.setMapDesaturate(v);
    $('mapDesaturateVal').textContent = `${Math.round(v * 100)}%`;
  });

  const mapFadeWhite = $<HTMLInputElement>('mapFadeWhite');
  mapFadeWhite.addEventListener('input', () => {
    const v = Number(mapFadeWhite.value);
    viewer.setMapFadeWhite(v);
    $('mapFadeWhiteVal').textContent = `${Math.round(v * 100)}%`;
  });

  async function switchBackdrop(mode: 'abstract' | 'terrain'): Promise<void> {
    if (mode === viewer.currentBackdrop) return;
    bdAbstract.disabled = bdTerrain.disabled = true;
    try {
      await viewer.setBackdrop(mode);
      paintBackdrop(mode);
      mapStyleRow.classList.toggle('hidden', mode !== 'terrain');
    } catch (err) {
      console.error(err);
      paintBackdrop(viewer.currentBackdrop);
    } finally {
      bdAbstract.disabled = false;
      bdTerrain.disabled = !import.meta.env.VITE_MAPBOX_TOKEN;
    }
  }
  bdAbstract.addEventListener('click', () => switchBackdrop('abstract'));
  bdTerrain.addEventListener('click', () => switchBackdrop('terrain'));
}
