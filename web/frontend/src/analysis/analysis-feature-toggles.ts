// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Data-driven feature toggles and the annotation toggle in the analysis
 * page's command menu.
 */

import type { MapProvider } from './map-provider';
import { byId, setPressed } from './page-bar';
import { updateUrlParam } from './analysis-dialogs';

/** Configuration for a single feature toggle in the command menu. */
export interface FeatureToggleConfig {
  menuId: string;
  urlParam: string;
  /** Whether the feature is on by default (affects URL param parsing). */
  defaultOn: boolean;
  /** Optional capability check; the menu item is hidden when it returns false. */
  isSupported?: (map: MapProvider) => boolean;
  /** Push the new state to the map. */
  apply: (map: MapProvider, enabled: boolean) => void;
  /** Called after each toggle with the new state. */
  onToggle?: (enabled: boolean) => void;
}

/**
 * Resolve a toggle's initial state from its URL parameter value:
 * - on-by-default: only '0' disables;
 * - off-by-default: only '1' enables.
 */
export function resolveToggleInitialState(paramValue: string | null, defaultOn: boolean): boolean {
  return defaultOn ? paramValue !== '0' : paramValue === '1';
}

/**
 * Compute the URL parameter value to persist for a toggle state:
 * - on-by-default: remove param when on (default), set '0' when off;
 * - off-by-default: set '1' when on, remove param when off (default).
 */
export function toggleUrlParamValue(enabled: boolean, defaultOn: boolean): string | null {
  return defaultOn ? (enabled ? null : '0') : (enabled ? '1' : null);
}

/**
 * Build the analysis page's feature toggle definitions.
 */
export function createFeatureToggleConfigs(deps: {
  clearSelection: () => void;
}): FeatureToggleConfig[] {
  return [
    {
      menuId: 'menu-3d-track',
      urlParam: '3d',
      defaultOn: false,
      isSupported: (map) => map.supports3D,
      apply: (map, enabled) => map.set3DMode(enabled),
      onToggle: () => deps.clearSelection(),
    },
    {
      menuId: 'menu-toggle-task',
      urlParam: 'task-visible',
      defaultOn: true,
      apply: (map, enabled) => map.setTaskVisibility(enabled),
    },
    {
      menuId: 'menu-toggle-track',
      urlParam: 'track-visible',
      defaultOn: true,
      apply: (map, enabled) => map.setTrackVisibility(enabled),
      onToggle: (enabled) => { if (!enabled) deps.clearSelection(); },
    },
    {
      menuId: 'menu-show-speed',
      urlParam: 'speed',
      defaultOn: false,
      apply: (map, enabled) => map.setSpeedOverlay(enabled),
      onToggle: (enabled) => {
        // Clear glide segment selection when enabling speed overlay
        if (enabled) {
          deps.clearSelection();
        }
      },
    },
  ];
}

export interface FeatureTogglesController {
  /** Current state keyed by URL parameter name. */
  state: Record<string, boolean>;
  /** Reset the speed overlay flag, map layer, menu state and URL parameter. */
  resetSpeedOverlay: () => void;
}

/**
 * Initialise command-menu feature toggles from URL params and wire their
 * click handlers.
 */
export function setupFeatureToggles(
  mapRenderer: MapProvider,
  params: URLSearchParams,
  deps: { clearSelection: () => void },
): FeatureTogglesController {
  const featureState: Record<string, boolean> = {};
  const featureToggles = createFeatureToggleConfigs(deps);

  for (const toggle of featureToggles) {
    const menuEl = byId(toggle.menuId);

    // If the feature requires provider support and it's missing, hide the menu item
    if (toggle.isSupported && !toggle.isSupported(mapRenderer)) {
      if (menuEl) (menuEl.closest('li') ?? menuEl).classList.add('hidden');
      continue;
    }

    if (!menuEl) continue;

    // Read initial state from URL params
    const enabled = resolveToggleInitialState(params.get(toggle.urlParam), toggle.defaultOn);
    featureState[toggle.urlParam] = enabled;
    setPressed(menuEl, enabled);

    // Apply initial state to provider
    toggle.apply(mapRenderer, enabled);

    // Apply initial side-effects (e.g. speed label text)
    if (enabled) {
      toggle.onToggle?.(enabled);
    }

    // Set up click handler
    menuEl.addEventListener('click', () => {
      const newState = !featureState[toggle.urlParam];
      featureState[toggle.urlParam] = newState;
      setPressed(menuEl, newState);

      toggle.apply(mapRenderer, newState);

      // The URL is updated whatever the map did with the state. It used to sit
      // inside a `typeof providerFn === 'function'` guard, so a toggle whose
      // provider method was missing reported itself on, recorded itself on, and
      // left the URL saying otherwise. With the method required there is no such
      // case left, and no reason to make the address bar wait on the map.
      updateUrlParam(toggle.urlParam, toggleUrlParamValue(newState, toggle.defaultOn));

      toggle.onToggle?.(newState);
    });
  }

  return {
    state: featureState,
    resetSpeedOverlay: () => {
      featureState['speed'] = false;
      mapRenderer.setSpeedOverlay(false);
      setPressed(byId('menu-show-speed'), false);
      updateUrlParam('speed', null);
    },
  };
}

/**
 * Wire the command menu's annotation mode toggle row and keep it in sync
 * with the map's own annotation button.
 */
export function setupAnnotationToggle(mapRenderer: MapProvider): {
  toggle: () => void;
  setInactive: () => void;
} {
  const annotateRow = byId('menu-annotate');

  const toggle = (): void => {
    const layer = mapRenderer.getAnnotationLayer();
    if (!layer) return;
    const newState = !layer.isEnabled();
    layer.setEnabled(newState);
    setPressed(annotateRow, newState);
  };

  // Sync menu status when annotation is toggled via the map button
  mapRenderer.getAnnotationLayer()?.onToggle((on) => {
    setPressed(annotateRow, on);
  });

  annotateRow?.addEventListener('click', () => {
    toggle();
  });

  return {
    toggle,
    setInactive: () => setPressed(annotateRow, false),
  };
}
