// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * IGC Analysis Tool - Main Entry Point
 *
 * Wires together all components:
 * - File upload handling
 * - Task code fetching
 * - Map rendering
 * - Event detection and display
 */

import { parseIGC, parseXCTask, detectFlight, calculateOptimizedTaskDistance, calculateTrackDistance, igcTaskToXCTask, resolveTurnpointSequence, scoreTask, scoreOpenDistance, openDistanceGeometryForFlight, isOpenDistanceTask, maxBy, parseThresholdInput, formatThresholdForDisplay, DEFAULT_THRESHOLDS, type IGCFile, type IGCFix, type XCTask, type FlightEvent, type FlightSegments, type WaypointRecord, type DetectionThresholds, type PartialThresholds, type ThresholdDimension, type PilotFlight, type TaskScoreResult, type GAPParameters, DEFAULT_GAP_PARAMETERS } from '@glidecomp/engine';
import { SAMPLE_COMPS } from '@glidecomp/samples';
import { getCurrentUserOnce, needsOnboarding } from '../auth/client';
import { fetchTaskByCodeWithRaw } from './xctsk-fetch';
import { isPublicCompLink } from './public-deep-link';
import { settleLimited } from './settle-limited';
import { createMapProvider, type MapProvider, type LoadedTrack, type OpenDistanceLine } from './map-provider';
import { createAnalysisPanel, AnalysisPanel, FlightInfo, type FieldScoreView, type OpenDistancePilotStats } from './analysis-panel';
import { bestPublishedDistance, fieldScoreMode, localStandings, pairPublishedField, publishedEntryFor, publishedStandings, tracksInStandingOrder, unrankedStandings, type FieldScoreMode, type FieldTrack, type PublishedField, type TrackStanding } from './field-scores';
import { fetchScoreBody, type ScoreFetch } from '../published-scores';
import { pilotPath } from '../react/lib/slug';
import { loadCorryongWaypoints } from './waypoint-loader';
import { config, type UnitPreferences } from './config';
import { formatAltitude, formatDistance, onUnitsChanged } from './units-browser';
import { storage, AuthRequiredError, QuotaExceededError, gunzipResponse } from './storage';
import { fetchAirScoreTask, fetchAirScoreTrack } from './airscore-client';
import { downloadTask } from './task-editor';

// Import styles
import '../analysis.css';

// Command palette behavior (vanilla, local)
import { compTrail, followPanel, MY_FLIGHTS, pulse, setPageMode, setPressed, setTrail, setupBarMenus } from './page-bar';
import { installStaleDeployReload } from '../react/lib/stale-deploy';
import { html, renderInto } from '../render-html';
import { installDefaultTrustedTypesPolicy } from '../trusted-types';
import { clearSharedFiles, readSharedFiles } from '../share-target';
import { registerServiceWorker } from '../register-sw';
import { formatClock, setClockZone } from './clock';

// Before anything can create a map: Mapbox GL's and threebox's own HTML, and
// Mapbox's worker URL, go through the default Trusted Types policy
// (src/trusted-types.ts).
installDefaultTrustedTypesPolicy();

// A tab that outlived a deploy asks for chunks that no longer exist (the map
// and terrain code load on demand): reload it onto the new deploy, once.
installStaleDeployReload();

interface AppState {
  igcFile: IGCFile | null;
  task: XCTask | null;
  fixes: IGCFix[];
  events: FlightEvent[];
  /** Typed glide/climb data built by detectFlight alongside the events */
  segments: FlightSegments;
  /** All loaded tracks (for multi-track mode) */
  tracks: LoadedTrack[];
  /** Currently selected track index, or 'all' for multi-track view */
  selectedTrack: number | 'all';
  /** A score computed in THIS browser for the whole field: a sample, or the
   *  reader's own files. Null on a competition task, which shows its
   *  published scores. */
  compScore: TaskScoreResult | null;
  /** The loaded competition's declared scoring format (null = not a comp view) */
  compScoringFormat: 'gap' | 'open_distance' | null;
  /** The competition task whose whole field is on the page, with what its
   *  score endpoint answered. Null for a sample or the reader's own files:
   *  those have no published scores, and are scored here. */
  compTask: CompTaskView | null;
  /** The tracks the reader ticked in the score table (null = all), by
   *  `LoadedTrack.filename`. */
  fieldSelection: Set<string> | null;
}

interface CompTaskView {
  compId: string;
  compName: string | null;
  taskId: string;
  taskName: string | null;
  scores: ScoreFetch;
}

const state: AppState = {
  igcFile: null,
  task: null,
  fixes: [],
  events: [],
  segments: { glides: [], climbs: [] },
  tracks: [],
  selectedTrack: 0,
  compScore: null,
  compScoringFormat: null,
  compTask: null,
  fieldSelection: null,
};

/**
 * Whether the page should present open-distance scoring: the loaded comp
 * declares it, or (outside a comp) the task itself is an open-distance task
 * (a single TAKEOFF turnpoint). A comp that declares GAP always gets GAP.
 */
function isOpenDistanceMode(): boolean {
  if (state.compScoringFormat) return state.compScoringFormat === 'open_distance';
  return state.task !== null && isOpenDistanceTask(state.task);
}

let mapRenderer: MapProvider | null = null;
let analysisPanel: AnalysisPanel | null = null;

/** What the whole-field view is showing: which figures, and each track's
 *  place in them. Worked out by resolveField(). */
let field: { mode: FieldScoreMode; published: PublishedField | null; standings: TrackStanding[] } = {
  mode: 'local',
  published: null,
  standings: [],
};

/** True while loadCompTask() runs, so the task it applies is known to be the
 *  competition's own and not one the reader loaded over it. */
let loadingCompTask = false;

/** A bundled sample competition's GAP parameters, for scoring it here. Null
 *  for the reader's own files, which are scored with the stock parameters. */
let sampleScoring: { gapParameters: Partial<GAPParameters>; nominalDistancePct: number } | null = null;
let waypointDatabase: WaypointRecord[] = [];

/** How many of a whole field's tracklogs download at once (settle-limited.ts). */
const TRACK_DOWNLOADS_AT_ONCE = 6;

/**
 * The competition deep link's requests, sent as this module loads.
 *
 * Everything the report card's link needs — the comp, the task, its track
 * list and, with a pilotId, that pilot's tracklog — is named by the URL
 * alone, and every one of those routes is public. Waiting for `/me` and the
 * map first put five steps in series in front of the first byte. They now
 * download while the page signs in and draws the map, and loadCompTask()
 * takes them up. Null for any other URL.
 */
interface CompLinkPrefetch {
  compId: string;
  taskId: string;
  pilotId: string | null;
  comp: Promise<Response>;
  task: Promise<Response>;
  list: Promise<Response>;
  /** The pilot's own track, by the id in the URL. */
  own: Promise<Response> | null;
}

let compLinkPrefetch: CompLinkPrefetch | null = (() => {
  if (!isPublicCompLink(window.location.search)) return null;
  const params = new URLSearchParams(window.location.search);
  const compId = params.get('compId')!;
  const taskId = params.get('taskId')!;
  const pilotId = params.get('pilotId');
  const taskBase = `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}`;
  // A request nobody reads (the page redirects, or the pilot has no track)
  // must not surface as an unhandled rejection; the reader gets the original
  // promise and its error.
  const quiet = (p: Promise<Response>): Promise<Response> => {
    p.catch(() => {});
    return p;
  };
  return {
    compId,
    taskId,
    pilotId,
    comp: quiet(fetch(`/api/comp/${encodeURIComponent(compId)}`)),
    task: quiet(fetch(taskBase)),
    list: quiet(fetch(`${taskBase}/igc`)),
    own: pilotId
      ? quiet(fetch(`${taskBase}/igc/${encodeURIComponent(pilotId)}/download`))
      : null,
  };
})();

/** The deep link's requests, if they were for this task. Taken once: a
 *  later load of the same task asks again. */
function takeCompLinkPrefetch(compId: string, taskId: string): CompLinkPrefetch | null {
  const pre = compLinkPrefetch;
  compLinkPrefetch = null;
  return pre && pre.compId === compId && pre.taskId === taskId ? pre : null;
}

// Feature toggle state, keyed by URL parameter name
const featureState: Record<string, boolean> = {};

/** Configuration for a single feature toggle in the command menu */
interface FeatureToggleConfig {
  menuId: string;
  urlParam: string;
  /** Whether the feature is on by default (affects URL param parsing) */
  defaultOn: boolean;
  /** Optional capability check; the menu item is hidden when it returns false */
  isSupported?: (map: MapProvider) => boolean;
  /** Push the new state to the map */
  apply: (map: MapProvider, enabled: boolean) => void;
  /** Called after each toggle with the new state */
  onToggle?: (enabled: boolean) => void;
}

/**
 * Initialize the application
 */
async function init(): Promise<void> {
  // Who is reading this page?
  //
  // The report card is public and server-rendered, and it links one pilot's
  // track in here as `?compId=…&taskId=…&pilotId=…` (issue #666). That deep
  // link reads nothing the report card had not already fetched anonymously to
  // draw its own map, so it opens with no session — read-only, on published
  // competition data. Every other way into this page is the personal library
  // and the file tooling, and still asks for an account.
  //
  // A failure to ask is not an answer (issue #481): `getCurrentUserOnce()`
  // retries a dropped request or a 5xx before it answers, which is what stops
  // a blip from reading as "anonymous" and quietly handing a signed-in
  // visitor the reduced page.
  const user = await getCurrentUserOnce();
  const anonymous = user === null;
  if (anonymous && !isPublicCompLink(window.location.search)) {
    window.location.href = "/u/me/";
    return;
  }
  // "No session" and "a session that has not been onboarded" are different
  // answers and stay so — an anonymous reader has no account to finish.
  if (user && needsOnboarding(user)) {
    window.location.href = "/onboarding";
    return;
  }

  const mapContainer = document.getElementById('map');
  const eventPanelContainer = document.getElementById('event-panel-container');
  const igcFileInput = document.getElementById('igc-file') as HTMLInputElement;
  const dropZone = document.getElementById('drop-zone');
  const importTaskDialog = document.getElementById('import-task-dialog') as HTMLDialogElement | null;
  const importTaskInput = document.getElementById('import-task-input') as HTMLInputElement | null;
  const importAirscoreDialog = document.getElementById('import-airscore-dialog') as HTMLDialogElement | null;
  const importAirscoreInput = document.getElementById('import-airscore-input') as HTMLInputElement | null;

  // Menu items
  const menuFeedback = document.getElementById('menu-feedback');
  const menuOpenIgc = document.getElementById('menu-open-igc');
  const menuImportTask = document.getElementById('menu-import-task');
  const menuImportAirscore = document.getElementById('menu-import-airscore');
  const menuDownloadTask = document.getElementById('menu-download-task');

  // Settings dialog
  const menuConfigureSettings = document.getElementById('menu-configure-settings');
  const menuClearSession = document.getElementById('menu-clear-session');
  const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement | null;
  const settingsForm = document.getElementById('settings-form') as HTMLFormElement | null;
  const unitSpeedSelect = document.getElementById('unit-speed-select') as HTMLSelectElement | null;
  const unitAltitudeSelect = document.getElementById('unit-altitude-select') as HTMLSelectElement | null;
  const unitDistanceSelect = document.getElementById('unit-distance-select') as HTMLSelectElement | null;
  const unitClimbRateSelect = document.getElementById('unit-climbrate-select') as HTMLSelectElement | null;

  // Sidebar elements
  const sidebar = document.getElementById('waypoint-sidebar');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');

  if (!mapContainer || !eventPanelContainer) {
    console.error('Required containers not found');
    return;
  }

  // The page bar: its two menus (page-bar.ts). The trail is My Flights until
  // a competition task says otherwise (loadCompTask).
  const barMenus = setupBarMenus();
  setTrail([MY_FLIGHTS]);
  // A debug tool for the map's label style, for development only.
  if (import.meta.env.DEV) {
    for (const el of document.querySelectorAll('[data-dev-only]')) el.classList.remove('hidden');
  }
  wireCloseControls();

  /**
   * Hide the controls that would bounce an anonymous reader straight back out.
   *
   * Not a permission boundary — the account library is gated where it matters,
   * in `storage` (client) and behind `requireAuth` (server), and an anonymous
   * visitor is welcome to drop in a file of their own. This is only about the
   * sample loaders, which reload the page with `?track=` / `?sampleComp=`:
   * neither param is the public competition deep link, so the gate above would
   * meet the reload and send the visitor to sign in. Offering a button that
   * throws the reader off the page is worse than not offering it.
   *
   * Marked in the markup (`data-requires-account`) rather than listed by id
   * here, so a new sample loader is covered by the attribute it is written
   * with rather than by remembering this function exists.
   */
  const hideAccountOnlyControls = (root: Document | HTMLElement): void => {
    if (!anonymous) return;
    for (const el of root.querySelectorAll('[data-requires-account]')) {
      el.classList.add('hidden');
    }
  };
  hideAccountOnlyControls(document);

  // Initialize map
  try {
    mapRenderer = await createMapProvider(mapContainer, {
      // A competition task's track belongs to that comp; anything else (a
      // personal track, a sample) belongs to none, and the popup offers the
      // comps the reader manages. Read when the popup opens: the URL changes
      // as tracks are opened.
      addWaypoint: () => ({ compId: new URLSearchParams(location.search).get('compId') }),
    });
  } catch (err) {
    console.error('Failed to initialize map:', err);
    showStatus('Failed to initialize map', 'error');
    return;
  }

  // ── iOS Safari map-size resync ──
  // On iOS the map can initialize while the layout is still in flux (URL bar
  // collapsing right after navigation, return from the OAuth redirect, bfcache
  // restore, software keyboard dismissal). The map then renders mis-sized or
  // offset until something forces it to re-measure — users see the map pinned
  // to the bottom of the page until they manually refresh. Resync the map
  // whenever the page or the visual viewport (re)appears or changes.
  const resyncMapSize = () => {
    // Undo any leftover document scroll from the software keyboard
    window.scrollTo(0, 0);
    mapRenderer?.invalidateSize();
  };
  window.addEventListener('pageshow', (e: PageTransitionEvent) => {
    // Restored from back/forward cache — layout state may be stale
    if (e.persisted) resyncMapSize();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resyncMapSize();
  });
  if (window.visualViewport) {
    // The iOS URL-bar collapse is multi-step; debounce to resync once settled
    let vvResizeTimer: ReturnType<typeof setTimeout> | undefined;
    window.visualViewport.addEventListener('resize', () => {
      clearTimeout(vvResizeTimer);
      vvResizeTimer = setTimeout(resyncMapSize, 150);
    });
  }
  window.addEventListener('orientationchange', () => setTimeout(resyncMapSize, 300));

  // Load waypoint database for enriching IGC tasks and task editor search.
  // Not for the competition deep link: its task comes with its own
  // coordinates, and this bundled Corryong file sat in series in front of it.
  if (!isPublicCompLink(window.location.search)) {
    try {
      waypointDatabase = await loadCorryongWaypoints();
      console.log(`Loaded ${waypointDatabase.length} waypoints`);
    } catch (err) {
      console.warn('Failed to load waypoint database:', err);
    }
  }

  // Initialize storage and menu
  try {
    await storage.init();
  } catch (err) {
    console.warn('Failed to initialize storage:', err);
  }

  // Set up feature toggles from config (data-driven approach)
  const params = new URLSearchParams(window.location.search);

  const featureToggles: FeatureToggleConfig[] = [
    {
      menuId: 'menu-3d-track',
      urlParam: '3d',
      defaultOn: false,
      isSupported: (map) => map.supports3D,
      apply: (map, enabled) => map.set3DMode(enabled),
      onToggle: () => analysisPanel?.clearSelection(),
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
      onToggle: (enabled) => { if (!enabled) analysisPanel?.clearSelection(); },
    },
    {
      menuId: 'menu-show-speed',
      urlParam: 'speed',
      defaultOn: false,
      apply: (map, enabled) => map.setSpeedOverlay(enabled),
      onToggle: (enabled) => {
        // Clear glide segment selection when enabling speed overlay
        if (enabled) {
          analysisPanel?.clearSelection();
        }
      },
    },
  ];

  for (const toggle of featureToggles) {
    const menuEl = document.getElementById(toggle.menuId);

    // If the feature requires provider support and it's missing, hide the menu item
    if (toggle.isSupported && !toggle.isSupported(mapRenderer)) {
      if (menuEl) (menuEl.closest('li') ?? menuEl).classList.add('hidden');
      continue;
    }

    if (!menuEl) continue;

    // Read initial state from URL params
    const paramValue = params.get(toggle.urlParam);
    const enabled = toggle.defaultOn
      ? paramValue !== '0'   // on-by-default: only '0' disables
      : paramValue === '1';  // off-by-default: only '1' enables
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

      if (mapRenderer) toggle.apply(mapRenderer, newState);

      // The URL is updated whatever the map did with the state. It used to sit
      // inside a `typeof providerFn === 'function'` guard, so a toggle whose
      // provider method was missing reported itself on, recorded itself on, and
      // left the URL saying otherwise. With the method required there is no such
      // case left, and no reason to make the address bar wait on the map.
      //
      // For on-by-default features, remove param when on (default); set '0' when off
      // For off-by-default features, set '1' when on; remove param when off (default)
      const urlValue = toggle.defaultOn
        ? (newState ? null : '0')
        : (newState ? '1' : null);
      updateUrlParam(toggle.urlParam, urlValue);

      toggle.onToggle?.(newState);
    });
  }

  // Annotation mode toggle
  const annotateRow = document.getElementById('menu-annotate');

  function toggleAnnotation() {
    const layer = mapRenderer?.getAnnotationLayer();
    if (!layer) return;
    const newState = !layer.isEnabled();
    layer.setEnabled(newState);
    setPressed(annotateRow, newState);
  }

  // Sync menu status when annotation is toggled via the map button
  mapRenderer?.getAnnotationLayer()?.onToggle((on) => {
    setPressed(annotateRow, on);
  });

  annotateRow?.addEventListener('click', () => {
    toggleAnnotation();
  });

  // Text Shadow Tuner (debug tool for label styling)
  document.getElementById('menu-text-shadow-tuner')?.addEventListener('click', () => {
    // Remove existing tuner if re-opened
    document.getElementById('ts-tuner-panel')?.remove();

    const panel = document.createElement('div');
    panel.id = 'ts-tuner-panel';
    renderInto(panel, html`
      <div style="position:fixed;top:10px;right:10px;z-index:99999;background:#1e1e1e;color:#eee;padding:12px;border-radius:8px;font-family:monospace;font-size:13px;min-width:260px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-weight:bold;">text-shadow tuner</span>
          <button id="ts-close" style="background:none;border:none;color:#eee;cursor:pointer;font-size:16px;" title="Close">\u00d7</button>
        </div>
        <label>blur <input id="ts-blur" type="range" min="0" max="10" step="0.5" value="0" style="width:120px;vertical-align:middle;"></label> <span id="ts-blur-v">0</span>px<br>
        <label>spread <input id="ts-spread" type="range" min="0" max="4" step="0.5" value="1" style="width:120px;vertical-align:middle;"></label> <span id="ts-spread-v">1</span>px<br>
        <label>color <input id="ts-color" type="color" value="#ffffff" style="vertical-align:middle;"></label><br>
        <label>opacity <input id="ts-opacity" type="range" min="0" max="1" step="0.05" value="1" style="width:120px;vertical-align:middle;"></label> <span id="ts-opacity-v">1</span><br>
        <div style="margin-top:8px;display:flex;gap:4px;">
          <button id="ts-preset-outline" style="padding:2px 6px;cursor:pointer;">outline</button>
          <button id="ts-preset-glow" style="padding:2px 6px;cursor:pointer;">glow</button>
          <button id="ts-preset-heavy" style="padding:2px 6px;cursor:pointer;">heavy</button>
          <button id="ts-preset-none" style="padding:2px 6px;cursor:pointer;">none</button>
        </div>
        <textarea id="ts-output" readonly style="margin-top:8px;padding:4px;background:#333;color:#eee;border:none;border-radius:4px;font-size:11px;font-family:monospace;width:240px;height:48px;resize:none;overflow:auto;word-wrap:break-word;"></textarea>
      </div>`);
    document.body.appendChild(panel);

    const inputs = {
      blur: panel.querySelector('#ts-blur') as HTMLInputElement,
      spread: panel.querySelector('#ts-spread') as HTMLInputElement,
      color: panel.querySelector('#ts-color') as HTMLInputElement,
      opacity: panel.querySelector('#ts-opacity') as HTMLInputElement,
    };
    const displays = {
      blur: panel.querySelector('#ts-blur-v') as HTMLElement,
      spread: panel.querySelector('#ts-spread-v') as HTMLElement,
      opacity: panel.querySelector('#ts-opacity-v') as HTMLElement,
      output: panel.querySelector('#ts-output') as HTMLTextAreaElement,
    };

    function applyShadow(shadow: string): void {
      document.querySelectorAll<HTMLElement>('[data-glide-label]').forEach(el => el.style.textShadow = shadow);
      document.querySelectorAll<HTMLElement>('[data-glide-chevron] span').forEach(el => el.style.textShadow = shadow);
      displays.output.value = `text-shadow: ${shadow}`;
    }

    function apply(): void {
      const { blur, spread, color, opacity } = inputs;
      displays.blur.textContent = blur.value;
      displays.spread.textContent = spread.value;
      displays.opacity.textContent = opacity.value;
      const r = parseInt(color.value.slice(1, 3), 16);
      const g = parseInt(color.value.slice(3, 5), 16);
      const b = parseInt(color.value.slice(5, 7), 16);
      const c = `rgba(${r},${g},${b},${opacity.value})`;
      const s = parseFloat(spread.value);
      const bl = parseFloat(blur.value);
      const shadow = [
        `${-s}px ${-s}px ${bl}px ${c}`, `${s}px ${-s}px ${bl}px ${c}`,
        `${-s}px ${s}px ${bl}px ${c}`, `${s}px ${s}px ${bl}px ${c}`,
        `0 0 ${bl + 2}px ${c}`,
      ].join(', ');
      applyShadow(shadow);
    }

    function setPreset(blur: string, spread: string, opacity: string, color = '#ffffff'): void {
      inputs.blur.value = blur;
      inputs.spread.value = spread;
      inputs.opacity.value = opacity;
      inputs.color.value = color;
      apply();
    }

    for (const input of Object.values(inputs)) {
      input.addEventListener('input', apply);
    }

    panel.querySelector('#ts-close')!.addEventListener('click', () => panel.remove());
    panel.querySelector('#ts-preset-outline')!.addEventListener('click', () => setPreset('0', '1', '1'));
    panel.querySelector('#ts-preset-glow')!.addEventListener('click', () => setPreset('4', '0', '0.9'));
    panel.querySelector('#ts-preset-heavy')!.addEventListener('click', () => setPreset('2', '2', '1'));
    panel.querySelector('#ts-preset-none')!.addEventListener('click', () => applyShadow('none'));

    apply();
  });

  // Settings dialog handlers
  const populateSettingsDialog = () => {
    // Populate unit selects
    const units = config.getUnits();
    if (unitSpeedSelect) unitSpeedSelect.value = units.speed;
    if (unitAltitudeSelect) unitAltitudeSelect.value = units.altitude;
    if (unitDistanceSelect) unitDistanceSelect.value = units.distance;
    if (unitClimbRateSelect) unitClimbRateSelect.value = units.climbRate;

    // Populate threshold inputs
    const thresholds = config.getThresholds();
    const inputs = settingsForm?.querySelectorAll<HTMLInputElement>('.threshold-input');
    inputs?.forEach(input => {
      const group = input.dataset.group as keyof DetectionThresholds;
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      if (group && key && dimension) {
        const valueSI = (thresholds[group] as unknown as Record<string, number>)[key];
        input.value = formatThresholdForDisplay(valueSI, dimension, units);
        // Clear any previous error state
        input.classList.remove('border-destructive');
        const errorEl = input.parentElement?.querySelector('.threshold-error');
        if (errorEl) errorEl.remove();
      }
    });
  };

  // Open settings dialog
  menuConfigureSettings?.addEventListener('click', () => {
    populateSettingsDialog();
    settingsDialog?.showModal();
  });

  // Clear current task and track (reset to initial state)
  menuClearSession?.addEventListener('click', () => {

    // Clear state
    state.igcFile = null;
    state.task = null;
    state.fixes = [];
    state.events = [];
    state.segments = { glides: [], climbs: [] };
    state.tracks = [];
    state.selectedTrack = 0;
    state.compScore = null;
    state.compScoringFormat = null;
    state.compTask = null;
    state.fieldSelection = null;
    sampleScoring = null;
    updateDownloadTaskVisibility();

    // Clear map
    if (mapRenderer) {
      mapRenderer.clearTrack();
      mapRenderer.clearTask();
      mapRenderer.clearEvents();
      mapRenderer.clearMultiTrack();
      mapRenderer.clearOpenDistanceLines();
    }

    // Reset speed overlay state (must call setSpeedOverlay to clear provider flag)
    featureState['speed'] = false;
    mapRenderer?.setSpeedOverlay(false);
    setPressed(document.getElementById('menu-show-speed'), false);
    updateUrlParam('speed', null);

    // Clear analysis panel
    analysisPanel?.setMultiTrackMode(false);
    setPageMode('one');
    analysisPanel?.setEvents([], { glides: [], climbs: [] });
    analysisPanel?.setAltitudes([]);
    analysisPanel?.setFlightInfo({});
    analysisPanel?.setTask(null);
    analysisPanel?.setScore(null);
    analysisPanel?.setFieldScore(null);
  });

  // Handle threshold reset buttons
  settingsForm?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const resetBtn = target.closest('.threshold-reset-btn') as HTMLButtonElement | null;
    if (!resetBtn) return;
    e.preventDefault();
    e.stopPropagation();

    const group = resetBtn.dataset.group as keyof DetectionThresholds;
    if (!group) return;

    // Reset inputs in this group to defaults
    const units = config.getUnits();
    const defaults = DEFAULT_THRESHOLDS[group] as unknown as Record<string, number>;
    const inputs = settingsForm.querySelectorAll<HTMLInputElement>(`.threshold-input[data-group="${group}"]`);
    inputs.forEach(input => {
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      if (key && dimension && defaults[key] !== undefined) {
        input.value = formatThresholdForDisplay((defaults as Record<string, number>)[key], dimension, units);
        input.classList.remove('border-destructive');
        const errorEl = input.parentElement?.querySelector('.threshold-error');
        if (errorEl) errorEl.remove();
      }
    });
  });

  // Handle units reset button
  document.getElementById('units-reset-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (unitSpeedSelect) unitSpeedSelect.value = 'km/h';
    if (unitAltitudeSelect) unitAltitudeSelect.value = 'm';
    if (unitDistanceSelect) unitDistanceSelect.value = 'km';
    if (unitClimbRateSelect) unitClimbRateSelect.value = 'm/s';
  });

  // Select all on focus for threshold inputs
  settingsForm?.addEventListener('focus', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.classList?.contains('threshold-input')) {
      input.select();
    }
  }, true);

  // Handle settings form submission
  settingsForm?.addEventListener('submit', (e) => {
    e.preventDefault();

    // Parse and validate all threshold inputs
    const inputs = settingsForm?.querySelectorAll<HTMLInputElement>('.threshold-input');
    let hasError = false;
    const errorState = { firstError: null as HTMLElement | null };

    const thresholdUpdates: PartialThresholds = {};

    inputs?.forEach(input => {
      const group = input.dataset.group as keyof DetectionThresholds;
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      const min = parseFloat(input.dataset.min || '-Infinity');
      const max = parseFloat(input.dataset.max || 'Infinity');

      // Clear previous error
      input.classList.remove('border-destructive');
      const prevError = input.parentElement?.querySelector('.threshold-error');
      if (prevError) prevError.remove();

      if (!group || !key || !dimension) return;

      const parsed = parseThresholdInput(input.value, dimension);
      if (!parsed) {
        input.classList.add('border-destructive');
        const errorEl = document.createElement('p');
        errorEl.className = 'threshold-error text-xs text-danger mt-0.5';
        errorEl.textContent = 'Invalid value';
        input.parentElement?.appendChild(errorEl);
        hasError = true;
        if (!errorState.firstError) errorState.firstError = input;
        return;
      }

      if (parsed.valueSI < min || parsed.valueSI > max) {
        input.classList.add('border-destructive');
        const errorEl = document.createElement('p');
        errorEl.className = 'threshold-error text-xs text-danger mt-0.5';
        errorEl.textContent = `Must be between ${min} and ${max} (SI units)`;
        input.parentElement?.appendChild(errorEl);
        hasError = true;
        if (!errorState.firstError) errorState.firstError = input;
        return;
      }

      // Accumulate the update
      if (!thresholdUpdates[group]) {
        thresholdUpdates[group] = {};
      }
      (thresholdUpdates[group] as Record<string, number>)[key] = parsed.valueSI;
    });

    if (hasError) {
      errorState.firstError?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Save units
    const newUnits: Partial<UnitPreferences> = {};
    if (unitSpeedSelect) newUnits.speed = unitSpeedSelect.value as UnitPreferences['speed'];
    if (unitAltitudeSelect) newUnits.altitude = unitAltitudeSelect.value as UnitPreferences['altitude'];
    if (unitDistanceSelect) newUnits.distance = unitDistanceSelect.value as UnitPreferences['distance'];
    if (unitClimbRateSelect) newUnits.climbRate = unitClimbRateSelect.value as UnitPreferences['climbRate'];

    // Check if thresholds differ from defaults — only store overrides
    const hasThresholdOverrides = Object.keys(thresholdUpdates).length > 0;

    config.setPreferences({
      units: newUnits as UnitPreferences,
      thresholds: hasThresholdOverrides ? thresholdUpdates : undefined,
    });
    settingsDialog?.close();
  });

  // Subscribe to unit changes for reactive updates
  onUnitsChanged(() => {
    redetectEvents();

    // Re-render map task labels with new units
    if (state.task) {
      mapRenderer?.setTask(state.task);
      analysisPanel?.setTask(state.task);
    }
  });

  // ── Sidebar width management ──
  // Width presets as fractions: 3/4, 1/2, 1/3, collapsed (0)
  const SIDEBAR_STORAGE_KEY = 'glidecomp-sidebar-width';
  const WIDTH_PRESETS = [1/2, 1/3, 0];
  const DEFAULT_SIDEBAR_WIDTH = 320; // px, default open width

  /** Open the sidebar to a given pixel width (0 = collapsed) */
  function openSidebar(width?: number): void {
    if (!sidebar) return;
    const w = width ?? (parseInt(localStorage.getItem(SIDEBAR_STORAGE_KEY) || '', 10) || DEFAULT_SIDEBAR_WIDTH);
    sidebar.style.width = w + 'px';
    sidebar.setAttribute('aria-hidden', 'false');
    if (window.innerWidth < 768) sidebarBackdrop?.classList.remove('hidden');
    syncHandlePosition();
    mapRenderer?.invalidateSize();
  }

  /** Collapse the sidebar to 0 width */
  function closeSidebar(): void {
    if (!sidebar) return;
    sidebar.style.width = '0px';
    sidebar.setAttribute('aria-hidden', 'true');
    sidebarBackdrop?.classList.add('hidden');
    syncHandlePosition();
    mapRenderer?.invalidateSize();
  }

  const resizeHandle = document.getElementById('sidebar-resize-handle');

  /** Keep the drag handle pinned to the sidebar's left edge */
  function syncHandlePosition(): void {
    if (!sidebar) return;
    // The bar keeps clear of the panel, and its Analysis button says whether it is open.
    followPanel(sidebar.style.width, sidebar.getAttribute('aria-hidden') === 'false');
    if (resizeHandle) resizeHandle.style.right = sidebar.style.width;
  }

  // The bar follows the panel only on a wide screen: re-check when the width changes.
  window.addEventListener('resize', syncHandlePosition);

  // Set up sidebar toggle for mobile
  if (sidebar && sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', () => closeSidebar());
    document.addEventListener('glidecomp:sidebar', ((e: CustomEvent) => {
      const detail = e.detail || {};
      if (detail.id && detail.id !== 'waypoint-sidebar') return;
      const isOpen = sidebar.getAttribute('aria-hidden') === 'false';
      if (detail.action === 'close' || (detail.action === undefined && isOpen)) {
        closeSidebar();
      } else {
        openSidebar();
      }
    }) as EventListener);
  }

  // Sidebar resize handle (drag + click-to-cycle)
  if (sidebar && resizeHandle) {
    let isDragging = false;
    let dragStartX = 0;
    let dragStartWidth = 0;
    let wasClick = true;

    // Restore saved width on load (sidebar starts collapsed until opened)
    syncHandlePosition();

    resizeHandle.addEventListener('pointerdown', (e: PointerEvent) => {
      isDragging = true;
      wasClick = true;
      dragStartX = e.clientX;
      dragStartWidth = sidebar.offsetWidth;
      resizeHandle.setPointerCapture(e.pointerId);
      sidebar.style.transition = 'none';
      resizeHandle.style.transition = 'none';
      e.preventDefault();
    });

    resizeHandle.addEventListener('pointermove', (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = dragStartX - e.clientX;
      if (Math.abs(dx) > 3) wasClick = false;
      const newWidth = Math.max(0, Math.min(window.innerWidth * 0.9, dragStartWidth + dx));
      sidebar.style.width = newWidth + 'px';
      syncHandlePosition();
      mapRenderer?.invalidateSize();
    });

    resizeHandle.addEventListener('pointerup', () => {
      if (!isDragging) return;
      isDragging = false;
      sidebar.style.transition = '';
      resizeHandle.style.transition = '';

      if (wasClick) {
        // Cycle to the next smaller preset, wrapping back to largest
        const currentFraction = sidebar.offsetWidth / window.innerWidth;
        let nextPreset = WIDTH_PRESETS[0]; // default: wrap to largest
        for (let i = 0; i < WIDTH_PRESETS.length; i++) {
          if (currentFraction > WIDTH_PRESETS[i] + 0.03) {
            nextPreset = WIDTH_PRESETS[i];
            break;
          }
        }

        if (nextPreset === 0) {
          closeSidebar();
        } else {
          const newWidth = Math.round(window.innerWidth * nextPreset);
          sidebar.setAttribute('aria-hidden', 'false');
          sidebar.style.width = newWidth + 'px';
          localStorage.setItem(SIDEBAR_STORAGE_KEY, String(newWidth));
          syncHandlePosition();
        }
      } else {
        // Save dragged width
        const w = sidebar.offsetWidth;
        if (w < 50) {
          closeSidebar();
        } else {
          sidebar.setAttribute('aria-hidden', w > 0 ? 'false' : 'true');
          localStorage.setItem(SIDEBAR_STORAGE_KEY, String(w));
        }
        syncHandlePosition();
      }
      mapRenderer?.invalidateSize();
    });
  }

  // Handle event click
  const handleEventClick = (event: FlightEvent, options?: { skipPan?: boolean }) => {
    if (mapRenderer) {
      mapRenderer.panToEvent(event, options);
    }

    // Close sidebar on mobile after selecting an event
    if (window.innerWidth < 768 && sidebar) {
      document.dispatchEvent(new CustomEvent('glidecomp:sidebar', { detail: { action: 'close', id: 'waypoint-sidebar' } }));
    }
  };

  // Handle panel toggle
  const handlePanelToggle = () => {
    if (mapRenderer) {
      mapRenderer.invalidateSize();
    }
  };

  // Handle turnpoint click from panel - pan map to turnpoint center
  const handleTurnpointClick = (turnpointIndex: number) => {
    if (mapRenderer?.panToTurnpoint) {
      mapRenderer.panToTurnpoint(turnpointIndex);
    }

    // Close sidebar on mobile after selecting a turnpoint
    if (window.innerWidth < 768 && sidebar) {
      document.dispatchEvent(new CustomEvent('glidecomp:sidebar', { detail: { action: 'close', id: 'waypoint-sidebar' } }));
    }
  };

  // Handle task edits from the task editor
  const handleTaskEdited = (task: XCTask) => {
    // Apply without re-setting on the panel (it already has the task)
    state.task = task;
    updateDownloadTaskVisibility();
    mapRenderer?.setTask(task);
    redetectEvents();
  };

  // Handle map click mode request from the task editor
  const handleMapClickModeRequest = (enabled: boolean) => {
    mapRenderer?.setInteractionMode(enabled ? 'add-waypoint' : 'view');
  };

  // Initialize analysis panel with hide/show callbacks for sidebar visibility
  analysisPanel = createAnalysisPanel({
    container: eventPanelContainer,
    onEventClick: handleEventClick,
    onTurnpointClick: handleTurnpointClick,
    onTaskEdited: handleTaskEdited,
    onMapClickModeRequest: handleMapClickModeRequest,
    onToggle: handlePanelToggle,
    onHide: () => closeSidebar(),
    onShow: () => openSidebar(),
    onLoadSampleFlight: () => {
      // Click the first sample flight button in the command menu
      const firstSampleBtn = document.getElementById('sample-tushar');
      if (firstSampleBtn) {
        firstSampleBtn.click();
      }
    },
    onPilotSelectionChanged: (selected: Set<string> | null) => {
      if (state.selectedTrack !== 'all' || state.tracks.length <= 1) return;
      state.fieldSelection = selected;
      showFieldOnMap();
    },
    onRetryPublishedScores: () => void retryPublishedScores(),
  });

  // The panel builds its own markup, including the empty state's "Try a sample
  // flight" — which is a sample loader like any other.
  hideAccountOnlyControls(eventPanelContainer);

  // Pass waypoint database to the analysis panel for task editor search
  if (waypointDatabase.length > 0) {
    analysisPanel.setWaypointDatabase(waypointDatabase);
  }

  // Wire multi-track click handler
  mapRenderer.onMultiTrackClick((trackIndex: number, fixIndex: number) => {
    const track = state.tracks[trackIndex];
    if (!track) return;
    // Show HUD with pilot name for the clicked track
    mapRenderer?.showTrackPointHUDWithName(fixIndex, track.pilotName);
  });

  // Wire map click handler for task editor "click on map" mode
  mapRenderer.onMapClick((lat: number, lon: number) => {
    analysisPanel?.addTurnpoint(lat, lon);
  });

  // The bar's Analysis button opens and closes the side panel
  document.getElementById('analysis-toggle')?.addEventListener('click', () => {
    if (analysisPanel?.isHidden()) analysisPanel.show();
    else analysisPanel?.hide();
  });

  // Close button inside the sidebar panel
  document.getElementById('sidebar-close')?.addEventListener('click', () => {
    analysisPanel?.hide();
  });

  // First-visit tooltip on Analysis button
  if (!localStorage.getItem('glidecomp-seen-analysis-hint')) {
    // Under the bar's Analysis button
    const panelToggleContainer = document.getElementById('analysis-toggle');
    if (panelToggleContainer) {
      (panelToggleContainer as HTMLElement).style.position = 'relative';
      const tooltip = document.createElement('div');
      tooltip.className = 'analysis-tooltip';
      // A hint for the eye, not part of the button's name.
      tooltip.setAttribute('aria-hidden', 'true');
      tooltip.textContent = 'View flight analysis here';
      panelToggleContainer.appendChild(tooltip);

      const dismissTooltip = () => {
        tooltip.remove();
        localStorage.setItem('glidecomp-seen-analysis-hint', '1');
        document.removeEventListener('click', dismissTooltip);
      };

      // Auto-dismiss after 4s or on any click
      setTimeout(dismissTooltip, 4000);
      document.addEventListener('click', dismissTooltip);
    }
  }

  // Register track click handler to select events when clicking on the track
  mapRenderer.onTrackClick((fixIndex: number) => {
    // Don't allow glide segment selection when speed overlay is active,
    // but still allow HUD stats
    if (!featureState['speed']) {
      // Debug: show clicked fix details before any segment lookup
      if (state.fixes.length > 0 && fixIndex >= 0 && fixIndex < state.fixes.length) {
        const fix = state.fixes[fixIndex];
        const time = formatClock(fix.time);
        const alt = formatAltitude(fix.gnssAltitude).withUnit;
        const inThermal = state.events.some(e => e.type === 'thermal_entry' && e.segment && fixIndex >= e.segment.startIndex && fixIndex <= e.segment.endIndex);
        const inGlide = state.events.some(e => e.type === 'glide_start' && e.segment && fixIndex >= e.segment.startIndex && fixIndex <= e.segment.endIndex);
        const segType = inThermal ? 'THERMAL' : inGlide ? 'GLIDE' : 'gap (no segment)';
        console.log(`[track-click] fix #${fixIndex}  ${time}  ${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)}  alt ${alt}  → ${segType}`);
      }

      analysisPanel?.selectByFixIndex(fixIndex, { skipPan: true });
    }

    // Show HUD on every track click (even with speed overlay active)
    if (mapRenderer?.showTrackPointHUD) {
      mapRenderer.showTrackPointHUD(fixIndex);
    }
  });

  // Register turnpoint click handler to open Task tab when clicking on a turnpoint on the map
  mapRenderer.onTurnpointClick((turnpointIndex: number) => {
    if (analysisPanel?.isHidden()) {
      analysisPanel.show();
    }
    analysisPanel?.selectTurnpoint(turnpointIndex);
  });

  // Feedback menu item opens mailto link
  menuFeedback?.addEventListener('click', () => {
    window.location.href = 'mailto:tushar.pokle@gmail.com?subject=GlideComp%20Feedback%20for%20you';
  });

  // Download task menu item
  menuDownloadTask?.addEventListener('click', () => {
    if (state.task) downloadTask(state.task);
  });

  function updateDownloadTaskVisibility(): void {
    menuDownloadTask?.closest('li')?.classList.toggle('hidden', !state.task);
  }

  // Open IGC menu item triggers hidden file input
  menuOpenIgc?.addEventListener('click', () => {
    igcFileInput?.click();
  });

  // File input handler (supports multiple file selection)
  igcFileInput?.addEventListener('change', async (e) => {
    const files = (e.target as HTMLInputElement).files;
    if (!files || files.length === 0) return;

    const igcFiles: File[] = [];
    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.xctsk')) {
        await loadXCTaskFile(file);
      } else if (name.endsWith('.igc')) {
        igcFiles.push(file);
      }
    }

    if (igcFiles.length > 0) {
      await loadMultipleIGCFiles(igcFiles);
    }
  });

  // Drag and drop handlers - listen on document to work regardless of map library
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone?.classList.add('drag-over');
  });

  document.addEventListener('dragleave', (e) => {
    // Only hide if leaving the document entirely (relatedTarget is null)
    if (e.relatedTarget === null) {
      dropZone?.classList.remove('drag-over');
    }
  });

  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropZone?.classList.remove('drag-over');

    const files = e.dataTransfer?.files;
    if (!files?.length) return;

    let recognized = false;
    const igcFiles: File[] = [];

    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.igc')) {
        recognized = true;
        igcFiles.push(file);
      } else if (name.endsWith('.xctsk')) {
        recognized = true;
        await loadXCTaskFile(file);
      }
    }

    if (igcFiles.length > 0) {
      await loadMultipleIGCFiles(igcFiles);
    }

    if (!recognized) {
      showStatus('Please drop IGC or XCTask files', 'warning');
    }
  });

  // Import task menu item -> opens import dialog
  menuImportTask?.addEventListener('click', () => {
    if (importTaskInput) {
      importTaskInput.value = '';
    }
    importTaskDialog?.showModal();
    importTaskInput?.focus();
  });

  // Import task dialog input handler
  importTaskInput?.addEventListener('keydown', async (e: Event) => {
    const keyEvent = e as KeyboardEvent;
    if (keyEvent.key === 'Enter') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const code = importTaskInput.value.trim();
      if (code) {
        importTaskDialog?.close();
        await loadTask(code);
      }
    } else if (keyEvent.key === 'Escape') {
      importTaskDialog?.close();
    }
  });

  // Import AirScore menu item -> opens AirScore dialog
  menuImportAirscore?.addEventListener('click', () => {
    if (importAirscoreInput) {
      importAirscoreInput.value = '';
    }
    importAirscoreDialog?.showModal();
    importAirscoreInput?.focus();
  });

  // Import AirScore dialog input handler
  importAirscoreInput?.addEventListener('keydown', async (e: Event) => {
    const keyEvent = e as KeyboardEvent;
    if (keyEvent.key === 'Enter') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const url = importAirscoreInput.value.trim();
      if (url) {
        importAirscoreDialog?.close();
        await loadAirScoreFromUrl(url);
      }
    } else if (keyEvent.key === 'Escape') {
      importAirscoreDialog?.close();
    }
  });

  // Keyboard shortcut for command menu (Cmd/Ctrl + K)
  document.addEventListener('keydown', (e) => {
    // Skip shortcuts when typing in inputs, textareas, or contenteditable
    const tag = (e.target as HTMLElement).tagName;
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable;

    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      barMenus.toggleMore();
      return;
    }
    // Cmd+, (or Ctrl+,) opens settings
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      populateSettingsDialog();
      settingsDialog?.showModal();
      return;
    }

    // --- Annotation keyboard shortcuts ---
    const layer = mapRenderer?.getAnnotationLayer();

    // Undo/redo only when annotation mode is active (avoid hijacking browser undo)
    if (layer?.isEnabled()) {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'z') {
        e.preventDefault();
        layer.redo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        layer.redo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault();
        layer.undo();
        return;
      }
      // Ctrl+Shift+Delete = clear all annotations
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'Delete') {
        e.preventDefault();
        layer.clearAll();
        return;
      }
    }

    // Don't fire single-key shortcuts when typing in inputs
    if (isInput) return;

    // 'D' toggles annotation mode (draw shortcut)
    if (e.key === 'd' || e.key === 'D') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleAnnotation();
        return;
      }
    }

    if (layer?.isEnabled()) {
      // 'E' switches to eraser
      if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        layer.setMode('erase');
        return;
      }
      // Escape or 'V' exits annotation mode
      if (e.key === 'Escape' || e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        layer.setEnabled(false);
        setPressed(annotateRow, false);
        return;
      }
    }
  });

  // --- State sync helpers ---

  function redetectEvents(): void {
    if (state.fixes.length > 0) {
      const flight = detectFlight(state.fixes, state.task || undefined, config.getPartialThresholds());
      state.events = flight.events;
      state.segments = flight.segments;
      analysisPanel?.setEvents(state.events, state.segments);
      mapRenderer?.setEvents(state.events);
    }
    updateFlightInfo();
    updateScore();
  }

  function applyTask(task: XCTask): void {
    // A task the reader loaded over a competition's is no longer the task
    // its published scores are for.
    if (!loadingCompTask) state.compTask = null;
    state.task = task;
    updateDownloadTaskVisibility();
    mapRenderer?.setTask(task);
    analysisPanel?.setTask(task);
    redetectEvents();

    // Re-compute competition score if in all-tracks mode
    if (state.selectedTrack === 'all' && state.tracks.length > 1) {
      // Re-detect events for all tracks with the new task
      for (const track of state.tracks) {
        const flight = detectFlight(track.fixes, task, config.getPartialThresholds());
        track.events = flight.events;
        track.segments = flight.segments;
      }
      showField();
    }
  }

  /**
   * Persistence helpers — swallow AuthRequiredError (anonymous users keep using
   * the page in-memory) and surface QuotaExceededError as a status toast so
   * the user knows why their upload didn't persist.
   */
  function handlePersistError(err: unknown, kind: 'track' | 'task'): void {
    if (err instanceof AuthRequiredError) return; // anonymous — no toast
    if (err instanceof QuotaExceededError) {
      showStatus(err.message, 'error');
      return;
    }
    console.warn(`Failed to store ${kind}:`, err);
  }

  /** Wire the annotation layer to a (possibly null) track. */
  function setAnnotationTrack(
    trackId: string | null,
    options?: { readonly?: boolean }
  ): void {
    const layer = mapRenderer?.getAnnotationLayer();
    void layer?.setTrack(trackId, options);
  }

  function applyTrack(igcFile: IGCFile): void {
    state.igcFile = igcFile;
    state.fixes = igcFile.fixes;

    // Also update multi-track state for single-track legacy flow
    const flight = detectFlight(igcFile.fixes, state.task || undefined, config.getPartialThresholds());
    state.tracks = [{
      pilotName: igcFile.header.pilot || 'Unknown',
      date: igcFile.header.date || null,
      filename: '',
      fixes: igcFile.fixes,
      events: flight.events,
      segments: flight.segments,
    }];
    state.selectedTrack = 0;
    state.compScore = null;
    state.compTask = null;

    // Clear any multi-track rendering
    mapRenderer?.clearMultiTrack();
    analysisPanel?.setMultiTrackMode(false);
    setPageMode('one');

    mapRenderer?.setTrack(igcFile.fixes);
    updateOpenDistanceMapLines(state.tracks);
    redetectEvents();
    analysisPanel?.setAltitudes(igcFile.fixes.map(f => f.gnssAltitude), igcFile.fixes.map(f => f.time));

    // Pulse the Analysis button to draw attention to the newly available data
    pulse(document.getElementById('analysis-toggle'));
  }

  /**
   * Load and parse an XCTask file
   */
  async function loadXCTaskFile(file: File): Promise<void> {

    try {
      const rawJson = await file.text();
      const task = parseXCTask(rawJson);
      applyTask(task);
    } catch (err) {
      console.error('Failed to parse task file:', err);
      showStatus(`Failed to parse task file: ${err}`, 'error');
    }
  }

  /**
   * Let the browser paint a pending status message before a long synchronous
   * parse/analysis blocks the main thread.
   */
  function nextPaint(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }

  /**
   * Load and parse an IGC file
   */
  async function loadIGCFile(file: File): Promise<void> {
    try {
      showStatus(`Analyzing ${file.name}...`, 'info');
      await nextPaint();
      const content = await file.text();
      await loadIGCContent(content, file.name, true);
      showStatus(`Loaded ${file.name}`, 'success');
    } catch (err) {
      console.error('Failed to parse IGC file:', err);
      showStatus(`Failed to parse IGC file: ${err}`, 'error');
    }
  }

  /**
   * Load IGC content (from file or storage)
   * @param shouldStore - whether to store in browser storage (true for new files, false for loading from storage)
   */
  async function loadIGCContent(content: string, filename: string, shouldStore: boolean): Promise<void> {
    const igcFile = parseIGC(content);

    // If IGC file has a declared task and no external task is loaded, use it
    if (igcFile.task && igcFile.task.start && !state.task) {
      const xcTask = igcTaskToXCTask(igcFile.task, { waypoints: waypointDatabase });
      applyTask(xcTask);
    }

    applyTrack(igcFile);

    // Store for future use. Anonymous users skip this (AuthRequiredError is
    // swallowed). Quota errors surface as a status toast.
    if (shouldStore && storage.isAvailable()) {
      try {
        const id = await storage.storeTrack(filename, content, igcFile);
        updateUrlParam('storedTrack', id);
        updateUrlParam('track', null);
        setAnnotationTrack(id);
      } catch (err) {
        handlePersistError(err, 'track');
      }
    } else {
      // No persistence — clear any prior annotation track and run in-memory.
      setAnnotationTrack(null);
    }

  }

  /**
   * Load multiple IGC files at once (replaces the full track set)
   * @param pilotNames - optional display names keyed by filename; overrides
   *   the IGC header pilot name (used for competition rosters)
   */
  async function loadMultipleIGCFiles(
    files: File[],
    skipStorage = false,
    roster?: Map<string, { pilotName: string; compPilotId: string }>,
  ): Promise<void> {
    const tracks: LoadedTrack[] = [];
    // Files with no roster are the reader's own, or a sample: whatever
    // competition task was on the page, its published scores are not theirs.
    if (!roster) state.compTask = null;

    for (const [index, file] of files.entries()) {
      try {
        showStatus(
          files.length > 1
            ? `Analyzing ${file.name} (${index + 1}/${files.length})...`
            : `Analyzing ${file.name}...`,
          'info'
        );
        await nextPaint();
        const content = await file.text();
        const igcFile = parseIGC(content);

        // Auto-detect task from first file that has one
        if (igcFile.task && igcFile.task.start && !state.task) {
          const xcTask = igcTaskToXCTask(igcFile.task, { waypoints: waypointDatabase });
          applyTask(xcTask);
        }

        const flight = detectFlight(igcFile.fixes, state.task || undefined, config.getPartialThresholds());

        const registered = roster?.get(file.name);
        tracks.push({
          pilotName: registered?.pilotName || igcFile.header.pilot || file.name.replace(/\.igc$/i, ''),
          date: igcFile.header.date || null,
          filename: file.name,
          fixes: igcFile.fixes,
          events: flight.events,
          segments: flight.segments,
          ...(registered ? { compPilotId: registered.compPilotId } : {}),
        });

        // Store in browser storage (skip for sample data or anonymous users)
        if (!skipStorage && storage.isAvailable()) {
          try {
            await storage.storeTrack(file.name, content, igcFile);
          } catch (err) {
            handlePersistError(err, 'track');
          }
        }
      } catch (err) {
        console.error(`Failed to parse ${file.name}:`, err);
        showStatus(`Failed to parse ${file.name}: ${err}`, 'error');
      }
    }

    if (tracks.length === 0) return;

    // Replace the full track set
    state.tracks = tracks;

    if (tracks.length === 1) {
      // Single track: use existing single-track flow
      state.selectedTrack = 0;
      selectSingleTrack(0);
    } else {
      // Multiple tracks: default to 'all' view
      state.selectedTrack = 'all';
      selectAllTracks();
    }
    showStatus(`Loaded ${tracks.length} track${tracks.length !== 1 ? 's' : ''}`, 'success');
  }

  /**
   * Select a single track for detailed analysis
   */
  function selectSingleTrack(index: number): void {
    const track = state.tracks[index];
    if (!track) return;

    state.selectedTrack = index;

    // Set up single-track state
    state.fixes = track.fixes;
    state.events = track.events;
    state.segments = track.segments;

    // Clear multi-track rendering
    mapRenderer?.clearMultiTrack();

    // Render single track
    mapRenderer?.setTrack(track.fixes);
    mapRenderer?.setEvents(track.events);
    updateOpenDistanceMapLines([track]);

    // Update analysis panel for single-track mode
    analysisPanel?.setMultiTrackMode(false);
    setPageMode('one');
    analysisPanel?.setEvents(track.events, track.segments);
    analysisPanel?.setAltitudes(track.fixes.map(f => f.gnssAltitude), track.fixes.map(f => f.time));

    // Update flight info
    const info: FlightInfo = {};
    info.pilot = track.pilotName;
    if (track.date) info.date = track.date.toLocaleDateString();
    if (track.fixes.length > 0) {
      const duration = track.fixes[track.fixes.length - 1].time.getTime() - track.fixes[0].time.getTime();
      const hours = Math.floor(duration / 3600000);
      const mins = Math.floor((duration % 3600000) / 60000);
      info.duration = `${hours}h ${mins}m`;
      info.maxAlt = formatAltitude(maxBy(track.fixes, f => f.gnssAltitude)).withUnit;
    }
    if (state.task) {
      info.task = isOpenDistanceMode()
        ? 'Open distance'
        : formatDistance(calculateOptimizedTaskDistance(state.task)).withUnit;
    }
    analysisPanel?.setFlightInfo(info);

    // Update single-track score
    if (state.task && track.fixes.length > 0) {
      analysisPanel?.setScore(resolveTurnpointSequence(state.task, track.fixes));
    } else {
      analysisPanel?.setScore(null);
    }
  }

  /**
   * Select all tracks for competition view
   */
  function selectAllTracks(): void {
    state.selectedTrack = 'all';
    // Entering the view ticks every pilot again (the panel does the same).
    state.fieldSelection = null;

    // Work out the field's scores, then draw the tracks in their order.
    resolveField();
    showFieldOnMap();

    // Push score + format before entering multi-track mode, which switches to
    // the comp-score tab and renders it.
    pushFieldScoresToPanel();
    analysisPanel?.setMultiTrackMode(true);
    setPageMode('field');
    updateFieldFlightInfo();
  }

  /** The flight info line for the whole field. */
  function updateFieldFlightInfo(): void {
    const info: FlightInfo = {};
    info.pilot = `${state.tracks.length} tracks`;
    if (state.task) {
      // An open-distance task has no route to measure — label the format
      // (with the field's best distance, when its scores are to hand)
      // instead of a 0.00 km task distance.
      if (isOpenDistanceMode()) {
        const best = field.published
          ? bestPublishedDistance(field.published)
          : state.compScore?.stats.bestDistance ?? null;
        info.task = best === null
          ? 'Open distance'
          : `Open distance · best ${formatDistance(best).withUnit}`;
      } else {
        info.task = formatDistance(calculateOptimizedTaskDistance(state.task)).withUnit;
      }
    }
    analysisPanel?.setFlightInfo(info);
  }

  /** The loaded tracks, as far as scores are concerned. */
  function fieldTracks(): FieldTrack[] {
    return state.tracks.map(t => ({
      key: t.filename,
      compPilotId: t.compPilotId ?? null,
      pilotName: t.pilotName,
    }));
  }

  /**
   * Work out what the whole-field view shows (field-scores.ts has the rules).
   * A competition task shows its published scores, or says it has none to
   * show; only a sample or the reader's own files are scored here.
   */
  function resolveField(): void {
    const comp = state.compTask;
    const tracks = fieldTracks();
    const published = comp?.scores.status === 'ok'
      ? pairPublishedField(comp.scores.body, tracks)
      : null;
    const mode = fieldScoreMode({
      compTask: comp !== null,
      fetched: comp?.scores.status ?? 'none',
      readable: published !== null,
    });

    if (mode === 'local') {
      computeLocalScore();
    } else {
      state.compScore = null;
    }

    let standings: TrackStanding[];
    if (mode === 'published' && published) {
      standings = publishedStandings(published);
    } else if (state.compScore) {
      standings = localStandings(state.compScore);
    } else {
      standings = unrankedStandings(tracks);
    }
    field = { mode, published: mode === 'published' ? published : null, standings };
  }

  /**
   * Draw the field on the map: the tracks the reader ticked, in standing
   * order (a track's colour is its place in that order). One ticked pilot
   * also gets their event markers; several pilots' markers would be noise.
   */
  function showFieldOnMap(): void {
    const shown = tracksInStandingOrder(state.tracks, field.standings, state.fieldSelection);
    const shownKeys = new Set(shown.map(t => t.filename));
    if (state.fieldSelection !== null && shown.length === 1) {
      mapRenderer?.setEvents(shown[0].events);
    } else {
      mapRenderer?.clearEvents();
    }
    mapRenderer?.setMultiTrack(shown, field.standings.filter(s => shownKeys.has(s.trackKey)));
    updateOpenDistanceMapLines(shown);
  }

  /** Work the field out again and show it everywhere it is shown. */
  function showField(): void {
    resolveField();
    pushFieldScoresToPanel();
    showFieldOnMap();
    updateFieldFlightInfo();
  }

  /**
   * Ask for the published scores again, after a fetch that failed. The
   * panel's own message says what happened if this one fails too.
   */
  async function retryPublishedScores(): Promise<void> {
    const comp = state.compTask;
    if (!comp) return;
    showStatus('Loading published scores...', 'info');
    const scores = await fetchScoreBody(comp.compId, comp.taskId);
    hideStatus();
    // The reader may have loaded something else while this was in flight.
    if (state.compTask !== comp) return;
    comp.scores = scores;
    if (state.selectedTrack === 'all' && state.tracks.length > 1) showField();
  }

  /**
   * Score a sample or the reader's own files in the browser: they have no
   * published scores. Never called for a competition task (resolveField).
   */
  function computeLocalScore(): void {
    if (!state.task || state.tracks.length === 0) {
      state.compScore = null;
      return;
    }

    const pilots: PilotFlight[] = state.tracks.map(track => ({
      pilotName: track.pilotName,
      trackFile: track.filename,
      fixes: track.fixes,
    }));

    // Open distance has no GAP parameters — the score IS the distance.
    if (isOpenDistanceMode()) {
      state.compScore = scoreOpenDistance(state.task, pilots);
      return;
    }

    // A bundled sample carries its competition's parameters; the reader's
    // own files are scored with the stock ones.
    const gapParams: GAPParameters = { ...DEFAULT_GAP_PARAMETERS, ...sampleScoring?.gapParameters };
    const nominalPct = sampleScoring?.nominalDistancePct ?? 70;
    gapParams.nominalDistance = calculateOptimizedTaskDistance(state.task) * (nominalPct / 100);

    state.compScore = scoreTask(state.task, pilots, gapParams);
  }

  /** Fix index carried by an event's details, when present. */
  function eventFixIndex(event: FlightEvent | undefined): number | null {
    const details = event?.details as { fixIndex?: number } | undefined;
    return typeof details?.fixIndex === 'number' ? details.fixIndex : null;
  }

  /**
   * Per-pilot open-distance display stats: what each pilot actually flew
   * (track distance and airtime, takeoff → landing) alongside the scored
   * straight line. Keyed by the track's filename for the analysis panel's
   * table. These are facts of the track, not scores: the scored distance is
   * the score's own.
   */
  function computeOpenDistanceStats(): Map<string, OpenDistancePilotStats> | null {
    if (!state.task) return null;

    const stats = new Map<string, OpenDistancePilotStats>();
    for (const track of state.tracks) {
      if (track.fixes.length === 0) continue;
      const geometry = openDistanceGeometryForFlight(state.task, {
        pilotName: track.pilotName,
        trackFile: track.filename,
        fixes: track.fixes,
      });

      // Flown distance and airtime span takeoff → landing when detected,
      // falling back to the whole track (e.g. a logger started mid-flight).
      const takeoff = track.events.find(e => e.type === 'takeoff');
      const landing = track.events.find(e => e.type === 'landing');
      const startIndex = eventFixIndex(takeoff) ?? 0;
      const endIndex = eventFixIndex(landing) ?? track.fixes.length - 1;
      const startTime = (takeoff?.time ?? track.fixes[0].time).getTime();
      const endTime = (landing?.time ?? track.fixes[track.fixes.length - 1].time).getTime();

      stats.set(track.filename, {
        flownTrackDistance: calculateTrackDistance(track.fixes, startIndex, endIndex),
        airtimeSeconds: endTime > startTime ? (endTime - startTime) / 1000 : null,
        leftTakeoff: geometry !== null,
      });
    }
    return stats;
  }

  /**
   * Push the field's scores to the analysis panel, telling it which scoring
   * format to present (and, for open distance, the per-pilot flown/airtime
   * stats a score alone doesn't carry).
   */
  function pushFieldScoresToPanel(): void {
    const comp = state.compTask;
    const openDistance = field.published
      ? field.published.format === 'open_distance'
      : isOpenDistanceMode();
    analysisPanel?.setCompetitionScoringFormat(openDistance ? 'open_distance' : 'gap');
    analysisPanel?.setOpenDistanceStats(openDistance ? computeOpenDistanceStats() : null);

    let view: FieldScoreView | null;
    if (field.published && comp) {
      view = {
        mode: 'published',
        field: field.published,
        // A pilot's name opens their report card, which explains the score.
        pilotHref: (pilotId, pilotName) =>
          pilotPath(comp.compId, comp.compName, comp.taskId, comp.taskName, pilotId, pilotName),
      };
    } else if (field.mode === 'unavailable' || field.mode === 'none') {
      view = { mode: field.mode, tracks: fieldTracks() };
    } else {
      view = state.compScore ? { mode: 'local', result: state.compScore } : null;
    }
    analysisPanel?.setFieldScore(view);
  }

  /**
   * Draw each visible pilot's scored open-distance line on the map (take-off
   * cylinder edge → furthest fix, annotated with the distance), or clear the
   * lines when not in open-distance mode. Pilots who never left the take-off
   * cylinder have nothing to draw.
   */
  function updateOpenDistanceMapLines(visibleTracks: LoadedTrack[]): void {
    if (!state.task || !isOpenDistanceMode()) {
      mapRenderer?.clearOpenDistanceLines();
      return;
    }

    const lines: OpenDistanceLine[] = [];
    for (const track of visibleTracks) {
      const geometry = openDistanceGeometryForFlight(state.task, {
        pilotName: track.pilotName,
        trackFile: track.filename,
        fixes: track.fixes,
      });
      if (!geometry || geometry.distance <= 0) continue;
      // The line is the track's own geometry; the distance printed on it is
      // the published one where there is one, so the map and the table agree.
      const published = field.published ? publishedEntryFor(field.published, track.filename) : null;
      lines.push({
        pilotName: track.pilotName,
        origin: { lat: geometry.origin.latitude, lon: geometry.origin.longitude },
        end: { lat: geometry.furthest.latitude, lon: geometry.furthest.longitude },
        distance: published ? published.total_score : geometry.distance,
      });
    }
    mapRenderer?.setOpenDistanceLines(lines);
  }

  /**
   * Update the track selector dropdown on the map
   */
  /**
   * Load a stored track by ID
   */
  async function loadStoredTrack(id: string): Promise<void> {
    try {
      showStatus('Loading track...', 'info');
      const stored = await storage.getTrack(id);
      if (!stored) {
        showStatus('Track not found in storage', 'error');
        return;
      }

      showStatus(`Analyzing ${stored.filename}...`, 'info');
      await nextPaint();
      await storage.touchTrack(id);
      await loadIGCContent(stored.content, stored.filename, false);
      showStatus(`Loaded ${stored.filename}`, 'success');
      updateUrlParam('storedTrack', id);
      updateUrlParam('track', null);
      // Wire annotation layer to the loaded track. Public-link mode is set
      // by loadFromQueryParams before this runs (or by an explicit caller).
      setAnnotationTrack(id, { readonly: storage.isPublicMode() });
    } catch (err) {
      console.error('Failed to load stored track:', err);
      showStatus(`Failed to load stored track: ${err}`, 'error');
    }
  }

  /**
   * Load a competition task straight from the competition API: the task
   * definition (xctsk), every uploaded track, and the task's published
   * scores. The whole-field view shows those scores and never scores the
   * field itself (field-scores.ts says why). Used by the "View" links on the
   * task and scores pages. Tracks are not stored in browser storage (they
   * aren't the viewer's own uploads); everything runs in-memory like a
   * public-link view.
   *
   * When pilotId is given, only that pilot's track is loaded: the report
   * card they came from already shows their score.
   */
  async function loadCompTask(
    compId: string,
    taskId: string,
    pilotId: string | null
  ): Promise<void> {
    loadingCompTask = true;
    try {
      await loadCompTaskInner(compId, taskId, pilotId);
    } finally {
      loadingCompTask = false;
    }
  }

  async function loadCompTaskInner(
    compId: string,
    taskId: string,
    pilotId: string | null
  ): Promise<void> {
    // The bar's links work at once, under generic names that name nothing:
    // a hidden comp's task says not-found below without naming the comp.
    const pilot = pilotId ? { id: pilotId, name: null } : undefined;
    // Named for what the link asks for before any track arrives: one pilot's,
    // or the whole field's.
    setPageMode(pilot ? 'one' : 'field');
    setTrail(compTrail(compId, null, taskId, null, pilot));
    setClockZone(null);
    try {
      showStatus('Loading competition task...', 'info');
      const taskBase = `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}`;
      const pre = takeCompLinkPrefetch(compId, taskId);
      const [compRes, taskRes, listRes] = await Promise.all([
        pre?.comp ?? fetch(`/api/comp/${encodeURIComponent(compId)}`),
        pre?.task ?? fetch(taskBase),
        pre?.list ?? fetch(`${taskBase}/igc`),
      ]);
      // A 404 is the whole answer for a hidden `test` comp: all four routes
      // give a non-admin the same "Not found" they give for an id that never
      // existed, and nothing has been read that could name the competition —
      // the breadcrumbs below are only built once the task really resolved.
      // Say not-found and stop; anything else is a genuine failure.
      if (taskRes.status === 404 || listRes.status === 404) {
        showStatus('Competition task not found', 'error');
        return;
      }
      if (!taskRes.ok || !listRes.ok) {
        showStatus('Failed to load competition task', 'error');
        return;
      }
      const taskDetail = (await taskRes.json()) as { name?: string; xctsk: unknown | null };
      const { tracks: trackList } = (await listRes.json()) as {
        tracks: Array<{ comp_pilot_id: string; pilot_name: string }>;
      };

      // Task definition (a task may not have an xctsk set yet)
      if (taskDetail.xctsk) {
        try {
          applyTask(parseXCTask(JSON.stringify(taskDetail.xctsk)));
        } catch (err) {
          console.error('Failed to parse competition task definition:', err);
          showStatus(`Failed to parse task definition: ${err}`, 'error');
        }
      }

      // The comp record gives the trail its name and says which format the
      // task is scored in. Its GAP parameters are not read: the page shows
      // the published scores, which were computed with the right ones.
      let compName: string | null = null;
      if (compRes.ok) {
        const comp = (await compRes.json()) as {
          name?: string;
          scoring_format?: string | null;
          timezone?: string | null;
        };
        compName = comp.name ?? null;
        // Every time of day on the page reads in the competition's zone, as
        // the replay and the comp pages do (clock.ts).
        setClockZone(comp.timezone);
        state.compScoringFormat = comp.scoring_format === 'open_distance' ? 'open_distance' : 'gap';
      }
      // The task resolved: name the trail. With a pilot, Back is their report card.
      const pilotName = pilotId
        ? trackList.find((t) => t.comp_pilot_id === pilotId)?.pilot_name ?? null
        : null;
      setTrail(
        compTrail(compId, compName, taskId, taskDetail.name ?? null, pilot && { id: pilot.id, name: pilotName }),
      );
      if (trackList.length === 0) {
        showStatus('No tracks uploaded for this task yet', 'warning');
        return;
      }

      // A pilotId means the visitor came from that pilot's report card to study
      // THAT flight, so load only their track. One track keeps the panel in
      // single-track mode, which is where Events, Glides, Climbs and Sinks
      // live; the whole field swaps those for the competition score table the
      // report card already shows.
      let wantedTracks = trackList;
      if (pilotId) {
        const own = trackList.filter((t) => t.comp_pilot_id === pilotId);
        if (own.length > 0) {
          wantedTracks = own;
        } else {
          showStatus('That pilot has no track on this task — showing the whole field', 'warning');
        }
      }

      // The whole field shows the task's published scores, so ask for them
      // while the tracks download. One pilot's track shows no score table.
      const scoresPromise: Promise<ScoreFetch> | null =
        wantedTracks.length > 1 ? fetchScoreBody(compId, taskId) : null;

      let loaded = 0;
      const fetchResults = await settleLimited(
        wantedTracks,
        TRACK_DOWNLOADS_AT_ONCE,
        async (t) => {
          const res =
            pre?.own && t.comp_pilot_id === pre.pilotId
              ? await pre.own
              : await fetch(`${taskBase}/igc/${encodeURIComponent(t.comp_pilot_id)}/download`);
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${t.pilot_name}`);
          // gunzipResponse reads the bytes, not the header: it takes off any
          // gzip layer fetch() left in place (see gunzip.ts).
          const content = await gunzipResponse(res);
          loaded++;
          showStatus(`Loading tracks: ${loaded}/${wantedTracks.length}`, 'info');
          return new File([content], `${t.comp_pilot_id}.igc`, { type: 'text/plain' });
        }
      );

      const files: File[] = [];
      for (const result of fetchResults) {
        if (result.status === 'fulfilled') {
          files.push(result.value);
        } else {
          console.warn('Failed to load track:', result.reason);
        }
      }
      if (files.length === 0) {
        showStatus('No tracks loaded', 'error');
        return;
      }

      state.compTask = scoresPromise
        ? {
            compId,
            compName,
            taskId,
            taskName: taskDetail.name ?? null,
            scores: await scoresPromise,
          }
        : null;

      // Registered pilot names (keyed by download filename) beat IGC header
      // names so tracks match the official roster, and the pilot's public id
      // is what a published result is paired to its track by.
      const roster = new Map(
        wantedTracks.map((t) => [
          `${t.comp_pilot_id}.igc`,
          { pilotName: t.pilot_name, compPilotId: t.comp_pilot_id },
        ]),
      );
      await loadMultipleIGCFiles(files, true, roster);

      // Some tracks are missing from the map. The scores are still whole:
      // they are the published ones, not a score of what loaded.
      if (files.length < wantedTracks.length) {
        showStatus(`Loaded ${files.length} of ${wantedTracks.length} tracks — some downloads failed`, 'warning');
      }
    } catch (err) {
      console.error('Failed to load competition task:', err);
      showStatus(`Failed to load competition task: ${err}`, 'error');
    }
  }

  /**
   * Load task by code
   */
  async function loadTask(code: string): Promise<void> {


    try {
      // Check storage first (signed in only — anonymous users always fetch fresh)
      const stored = storage.isAvailable() ? await storage.getTask(code) : null;
      let task: XCTask;

      if (stored) {
        task = stored.task;
        await storage.touchTask(code);
      } else {
        // Fetch from XContest
        const result = await fetchTaskByCodeWithRaw(code);
        task = result.task;

        // Store for future use (signed-in users only)
        if (storage.isAvailable()) {
          try {
            await storage.storeTask(code, task, result.rawJson);
          } catch (err) {
            handlePersistError(err, 'task');
          }
        }
      }

      applyTask(task);
      updateUrlParam('task', code);
      updateUrlParam('storedTask', null);
    } catch (err) {
      console.error('Failed to load task:', err);
      showStatus(`Failed to load task: ${err}`, 'error');
    }
  }

  /**
   * Load a stored task by ID (code)
   */
  async function loadStoredTask(code: string): Promise<void> {


    try {
      const stored = await storage.getTask(code);
      if (!stored) {
        showStatus('Task not found in storage', 'error');
        return;
      }

      await storage.touchTask(code);
      applyTask(stored.task);
      updateUrlParam('storedTask', code);
      updateUrlParam('task', null);
    } catch (err) {
      console.error('Failed to load stored task:', err);
      showStatus(`Failed to load stored task: ${err}`, 'error');
    }
  }

  /**
   * Parse AirScore URL and extract parameters
   * Supports URLs like: https://xc.highcloud.net/tracklog_map.html?trackid=43826&comPk=466&tasPk=2030
   */
  function parseAirScoreUrl(url: string): { trackId: string; comPk: number; tasPk: number } | null {
    try {
      const parsed = new URL(url);
      const params = parsed.searchParams;

      const trackId = params.get('trackid') || params.get('trackId');
      const comPk = params.get('comPk') || params.get('compk');
      const tasPk = params.get('tasPk') || params.get('taspk');

      if (!trackId || !comPk || !tasPk) {
        return null;
      }

      return {
        trackId,
        comPk: parseInt(comPk, 10),
        tasPk: parseInt(tasPk, 10),
      };
    } catch {
      return null;
    }
  }

  /**
   * Load task and track from AirScore URL
   */
  async function loadAirScoreFromUrl(url: string): Promise<void> {
    const params = parseAirScoreUrl(url);

    if (!params) {
      showStatus('Invalid AirScore URL. Expected format: https://xc.highcloud.net/tracklog_map.html?trackid=...&comPk=...&tasPk=...', 'error');
      return;
    }



    try {
      // Fetch task data first
      const taskData = await fetchAirScoreTask(params.comPk, params.tasPk);

      applyTask(taskData.task);

      // Now fetch the track
      const igcContent = await fetchAirScoreTrack(params.trackId, params.comPk, params.tasPk);
      const igcFile = parseIGC(igcContent);
      applyTrack(igcFile);

      // Build a descriptive filename
      const pilotName = taskData.pilots.find(p => p.trackId === params.trackId)?.name || 'Unknown';
      const taskName = taskData.competition.taskName || `Task ${params.tasPk}`;

    } catch (err) {
      console.error('Failed to load from AirScore:', err);
      showStatus(`Failed to load from AirScore: ${err}`, 'error');
    }
  }

  /**
   * Update flight info display
   */
  function updateFlightInfo(): void {
    const info: FlightInfo = {};

    if (state.igcFile) {
      const h = state.igcFile.header;

      if (h.date) {
        info.date = h.date.toLocaleDateString();
      }

      if (h.pilot) {
        info.pilot = h.pilot;
      }

      if (h.gliderType) {
        info.glider = h.gliderType;
      }

      if (state.fixes.length > 0) {
        const duration = state.fixes[state.fixes.length - 1].time.getTime() -
          state.fixes[0].time.getTime();
        const hours = Math.floor(duration / 3600000);
        const mins = Math.floor((duration % 3600000) / 60000);
        info.duration = `${hours}h ${mins}m`;

        const maxAlt = maxBy(state.fixes, f => f.gnssAltitude);
        info.maxAlt = formatAltitude(maxAlt).withUnit;
      }
    }

    if (state.task) {
      const optimizedDistance = calculateOptimizedTaskDistance(state.task);
      info.task = formatDistance(optimizedDistance).withUnit;
    }

    analysisPanel?.setFlightInfo(info);
  }

  /**
   * Update score when task and track are both available
   */
  function updateScore(): void {
    if (state.task && state.fixes.length > 0) {
      analysisPanel?.setScore(resolveTurnpointSequence(state.task, state.fixes));
    } else {
      analysisPanel?.setScore(null);
    }
  }

  /**
   * Show status message
   */
  function showStatus(message: string, variant: 'info' | 'success' | 'warning' | 'error'): void {
    const statusEl = document.getElementById('status');
    const statusMessageEl = document.getElementById('status-message');

    if (!statusEl || !statusMessageEl) return;

    statusMessageEl.textContent = message;

    // Update alert styling based on variant
    statusEl.classList.remove('hidden', 'alert-info', 'alert-success', 'alert-warning', 'alert-destructive');

    const variantClasses: Record<string, string> = {
      info: '',
      success: 'alert-success',
      warning: 'alert-warning',
      error: 'alert-destructive',
    };

    if (variantClasses[variant]) {
      statusEl.classList.add(variantClasses[variant]);
    }

    // Auto-hide for success messages
    if (variant === 'success') {
      setTimeout(() => {
        statusEl.classList.add('hidden');
      }, 3000);
    }
  }

  /** Take the status message down. */
  function hideStatus(): void {
    document.getElementById('status')?.classList.add('hidden');
  }

  /**
   * Update URL parameter without reloading
   */
  function updateUrlParam(key: string, value: string | null): void {
    const params = new URLSearchParams(window.location.search);
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    const newUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, '', newUrl);
  }


  // Sample flights
  const sampleFiles: Record<string, string> = {
    'sample-tushar': '2025-01-05-Tushar-Corryong.igc',
    'sample-bells-apollo': '2026-03-08-Tushar-bells-to-apollo.IGC'
  };

  // Map sample track filenames to local task files (by competition date)
  const sampleTaskMap: Record<string, string> = {
  };

  async function loadLocalTask(taskFile: string): Promise<void> {
    try {
      const response = await fetch(`/data/tasks/${taskFile}.xctsk`);
      if (!response.ok) {
        throw new Error(`Failed to fetch task: ${response.status}`);
      }
      const rawJson = await response.text();
      const task = parseXCTask(rawJson);
      applyTask(task);
      updateUrlParam('task', taskFile);
      updateUrlParam('storedTask', null);
    } catch (err) {
      console.warn('Failed to load local task:', err);
      throw err;
    }
  }

  const loadSampleFile = (filename: string) => {
    const params = new URLSearchParams(window.location.search);
    const taskFile = sampleTaskMap[filename];
    if (taskFile) {
      params.set('task', taskFile);
      params.delete('storedTask');
    } else {
      params.delete('task');
      params.delete('storedTask');
    }
    params.set('track', filename);
    params.delete('storedTrack');
    window.location.search = params.toString();
  };

  Object.entries(sampleFiles).forEach(([id, filename]) => {
    document.getElementById(id)?.addEventListener('click', () => loadSampleFile(filename));
  });

  // Sample competition buttons
  document.getElementById('sample-comp-corryong')?.addEventListener('click', () => {
    const params = new URLSearchParams(window.location.search);
    params.set('sampleComp', 'corryong-cup-2026-open-t1');
    params.delete('task');
    params.delete('track');
    params.delete('storedTask');
    params.delete('storedTrack');
    window.location.search = params.toString();
  });

  // Load sample competition if specified (exclusive — skips individual track/task params)
  const sampleCompId = params.get('sampleComp');
  // Competition task view (exclusive) — ?compId=X&taskId=Y loads the task
  // definition plus every uploaded track straight from the competition API;
  // adding &pilotId=Z narrows it to that one pilot's track, which is how the
  // report card links here.
  const compTrackCompId = params.get('compId');
  const compTrackTaskId = params.get('taskId');
  const compTrackPilotId = params.get('pilotId');
  if (sampleCompId) {
    await loadSampleComp(sampleCompId);
  } else if (compTrackCompId && compTrackTaskId) {
    await loadCompTask(compTrackCompId, compTrackTaskId, compTrackPilotId);
  } else {
    // Load from query params if present (e.g., ?task=buje&track=sample.igc)
    await loadFromQueryParams(loadTask, loadLocalTask, loadIGCFile, loadStoredTrack, loadStoredTask);
  }

  // Handle files received via Web Share Target (mobile share button)
  if (params.get('shared') === '1') {
    await loadSharedFiles();
    // Clean the URL so a refresh doesn't re-trigger
    params.delete('shared');
    const cleanUrl = params.toString()
      ? `${window.location.pathname}?${params.toString()}`
      : window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);
  }

  // If no task or track was loaded, open the command menu to guide users
  if (!params.get('task') && !params.get('track') && !params.get('storedTrack') && !params.get('storedTask') && !params.get('sampleComp') && !params.get('compId') && params.get('shared') !== '1' && !state.igcFile && !state.task) {
    barMenus.openMore();
  }

  /**
   * Load a complete sample competition: task + all IGC tracks.
   */
  async function loadSampleComp(compId: string): Promise<void> {
    const comp = SAMPLE_COMPS[compId];
    if (!comp) {
      showStatus(`Unknown sample competition: ${compId}`, 'error');
      return;
    }

    const baseUrl = `/data/comps/${compId}`;
    showStatus(`Loading ${comp.name}...`, 'info');

    // 1. Load the task
    try {
      const taskResponse = await fetch(`${baseUrl}/${comp.taskFile}`);
      if (!taskResponse.ok) throw new Error(`HTTP ${taskResponse.status}`);
      const rawJson = await taskResponse.text();
      const task = parseXCTask(rawJson);
      applyTask(task);
    } catch (err) {
      showStatus(`Failed to load task for ${comp.name}: ${err}`, 'error');
      return;
    }

    // 2. Score the sample with its competition's GAP parameters, from the
    // manifest (nominal distance converted from metres to % of task distance).
    const taskDist = calculateOptimizedTaskDistance(state.task!);
    sampleScoring = {
      gapParameters: {
        scoring: comp.gapParams.scoring,
        nominalTime: comp.gapParams.nominalTime,
        minimumDistance: comp.gapParams.minimumDistance,
        useLeading: comp.gapParams.useLeading,
        useArrival: comp.gapParams.useArrival,
      },
      nominalDistancePct: taskDist > 0
        ? Math.round((comp.gapParams.nominalDistance / taskDist) * 100)
        : 70,
    };

    // 3. Fetch all IGC files concurrently with progress
    let loaded = 0;
    const fetchResults = await Promise.allSettled(
      comp.igcFiles.map(async (filename) => {
        const response = await fetch(`${baseUrl}/${filename}`);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${filename}`);
        const content = await response.text();
        loaded++;
        showStatus(`Loading ${comp.name}: ${loaded}/${comp.igcFiles.length} tracks`, 'info');
        return new File([content], filename, { type: 'text/plain' });
      })
    );

    const files: File[] = [];
    for (const result of fetchResults) {
      if (result.status === 'fulfilled') {
        files.push(result.value);
      } else {
        console.warn('Failed to load track:', result.reason);
      }
    }

    if (files.length === 0) {
      showStatus('No tracks loaded', 'error');
      return;
    }

    // 4. Load all tracks (skip IndexedDB storage for sample data)
    await loadMultipleIGCFiles(files, true);
    showStatus(`Loaded ${comp.name}: ${files.length} tracks`, 'success');
  }

  /**
   * Load files that were shared via the Web Share Target API: a task, or
   * several files. One track alone goes to /submit instead (public/sw.js).
   * The service worker stores them in a dedicated cache bucket
   * (src/share-target.ts).
   */
  async function loadSharedFiles(): Promise<void> {
    try {
      for (const file of await readSharedFiles()) {
        const name = file.name.toLowerCase();
        if (name.endsWith('.xctsk')) {
          await loadXCTaskFile(file);
        } else if (name.endsWith('.igc')) {
          await loadIGCFile(file);
        } else {
          showStatus(`Unsupported file type: ${file.name}`, 'warning');
        }
      }

      // Clean up the cache
      await clearSharedFiles();
    } catch (err) {
      console.error('Failed to load shared files:', err);
      showStatus(`Failed to load shared files: ${err}`, 'error');
    }
  }
}

/**
 * Parse URL query parameters and load task/track if specified
 */
async function loadFromQueryParams(
  loadTask: (code: string) => Promise<void>,
  loadLocalTask: (taskFile: string) => Promise<void>,
  loadIGCFile: (file: File) => Promise<void>,
  loadStoredTrack: (id: string) => Promise<void>,
  loadStoredTask: (code: string) => Promise<void>
): Promise<void> {
  const params = new URLSearchParams(window.location.search);

  const taskCode = params.get('task');
  const trackFile = params.get('track');
  const storedTrackId = params.get('storedTrack');
  const storedTaskCode = params.get('storedTask');
  const publicUser = params.get('u');

  // Public-by-link: ?u={username}&track={track_id} (sha256 hex) or
  // ?u={username}&task={task_code}. We re-interpret the existing `track` /
  // `task` params under that namespace. If the value doesn't match the
  // public-id shape, fall through to the legacy meaning (sample filename /
  // XContest code).
  const PUBLIC_USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,18}[a-zA-Z0-9]$/;
  const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
  const TASK_CODE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
  const publicTrackId = trackFile && SHA256_HEX_RE.test(trackFile) ? trackFile : null;
  const publicTaskCode = taskCode && TASK_CODE_RE.test(taskCode.toLowerCase())
    ? taskCode.toLowerCase()
    : null;

  if (publicUser && PUBLIC_USERNAME_RE.test(publicUser) && (publicTrackId || publicTaskCode)) {
    storage.setPublicNamespace(publicUser);
    if (publicTaskCode) await loadStoredTask(publicTaskCode);
    if (publicTrackId) await loadStoredTrack(publicTrackId);
    return;
  }

  // Load stored task from IndexedDB (e.g. from dashboard link)
  if (storedTaskCode) {
    await loadStoredTask(storedTaskCode);
  }
  // Load task by code - try local file first, then remote
  else if (taskCode) {
    try {
      await loadLocalTask(taskCode);
    } catch {
      await loadTask(taskCode);
    }
  }

  // Load stored track from IndexedDB (e.g. from dashboard link)
  if (storedTrackId) {
    await loadStoredTrack(storedTrackId);
  }
  // Load track from samples folder if specified
  else if (trackFile) {
    // Security: validate filename to prevent directory traversal
    const safeFilenamePattern = /^[a-zA-Z0-9_\-\.]+\.igc$/i;

    if (!safeFilenamePattern.test(trackFile) || trackFile.includes('..')) {
      console.error('Invalid track filename:', trackFile);
      return;
    }

    try {
      const response = await fetch(`/data/tracks/${trackFile}`);
      if (!response.ok) {
        console.error(`Failed to fetch track: ${response.status}`);
        return;
      }

      const content = await response.text();
      const file = new File([content], trackFile, { type: 'text/plain' });
      await loadIGCFile(file);
    } catch (err) {
      console.error('Failed to load track from URL:', err);
    }
  }
}

// Register service worker (enables PWA install + Web Share Target)
registerServiceWorker();

/**
 * The markup's close controls, declared with data attributes rather than
 * inline `onclick=` handlers, which the CSP's `script-src 'self'`
 * (public/_headers) refuses:
 * - `data-dismiss-alert` hides its enclosing `.alert`;
 * - `data-close-dialog` closes its enclosing `<dialog>`;
 * - `data-backdrop-close` on a `<dialog>` closes it on a click on the
 *   backdrop (the dialog element itself, not its content).
 */
function wireCloseControls(): void {
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target instanceof HTMLDialogElement && target.hasAttribute('data-backdrop-close')) {
      target.close();
      return;
    }
    const alertButton = target.closest('[data-dismiss-alert]');
    if (alertButton) {
      alertButton.closest('.alert')?.classList.add('hidden');
      return;
    }
    if (target.closest('[data-close-dialog]')) {
      target.closest('dialog')?.close();
    }
  });
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
