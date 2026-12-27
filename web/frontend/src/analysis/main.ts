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

import { parseIGC, trackToKML, trackKmlFilename, KML_MIME_TYPE, detectFlight, calculateOptimizedTaskDistance, calculateTrackDistance, igcTaskToXCTask, resolveTurnpointSequence, scoreTask, scoreOpenDistance, openDistanceGeometryForFlight, isOpenDistanceTask, maxBy, type IGCFile, type IGCFix, type XCTask, type FlightEvent, type FlightSegments, type AreaFeatureCollection, type TrackKmlOptions, type WaypointFileRecord, type WaypointRecord, type PilotFlight, type TaskScoreResult, type GAPParameters, DEFAULT_GAP_PARAMETERS } from '@glidecomp/engine';
import { getCurrentUserOnce, needsOnboarding } from '../auth/client';
import { isPublicCompLink } from './public-deep-link';
import { createMapProvider, type MapProvider, type LoadedTrack, type OpenDistanceLine } from './map-provider';
import { createAnalysisPanel, AnalysisPanel, FlightInfo, type FieldScoreView, type OpenDistancePilotStats } from './analysis-panel';
import { bestPublishedDistance, fieldScoreMode, localStandings, pairPublishedField, publishedEntryFor, publishedStandings, tracksInStandingOrder, unrankedStandings, type FieldScoreMode, type FieldTrack, type PublishedField, type TrackStanding } from './field-scores';
import { fetchScoreBody } from '../published-scores';
import { pilotPath } from '../react/lib/slug';
import { downloadFile } from '../react/lib/format';
import { fetchWithRetry } from '../react/lib/retry';
import { loadCorryongWaypoints } from './waypoint-loader';
import { config } from './config';
import { formatAltitude, formatDistance, onUnitsChanged } from './units-browser';
import { storage, AuthRequiredError, QuotaExceededError } from './storage';
import { downloadTask } from './task-editor';

// Import styles
import '../analysis.css';

// Command palette behavior (vanilla, local)
import { setupSettingsDialog } from './settings-dialog';
import { setupSidebar } from './sidebar';
import { byId, compTrail, MY_FLIGHTS, pulse, setPageMode, setTrail, setupBarMenus } from './page-bar';
import {
  hideStatus,
  setupFileDropAndInput,
  setupImportDialogs,
  setupKeyboardShortcuts,
  showFirstVisitAnalysisHint,
  showStatus,
  wireCloseControls,
} from './analysis-dialogs';
import { setupAnnotationToggle, setupFeatureToggles } from './analysis-feature-toggles';
import {
  createAnalysisLoaders,
  hasNoLoadParams,
  loadFromQueryParams,
  nextPaint,
  wireSampleButtons,
  type CompLinkPrefetch,
  type CompTaskView,
  type SampleScoring,
} from './analysis-loaders';
import { installStaleDeployReload } from '../react/lib/stale-deploy';
import { installBrowserErrorReporting } from '../browser-errors';
import { installDefaultTrustedTypesPolicy } from '../trusted-types';
import { registerServiceWorker } from '../register-sw';
import { clockZone, formatClock } from './clock';

declare const __GIT_SHA__: string;

// Every error in this page from here on goes to our logs (src/browser-errors.ts).
installBrowserErrorReporting({ entry: 'analysis', build: __GIT_SHA__.slice(0, 7) });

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
let sampleScoring: SampleScoring | null = null;
let waypointDatabase: WaypointRecord[] = [];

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

  const mapContainer = byId('map');
  const eventPanelContainer = byId('event-panel-container');

  // Menu items
  const menuFeedback = byId('menu-feedback');
  const menuDownloadTask = byId('menu-download-task');
  const menuDownloadKml = byId('menu-download-kml');

  // Settings dialog
  const menuConfigureSettings = byId('menu-configure-settings');
  const menuClearSession = byId('menu-clear-session');

  // Sidebar elements
  const sidebar = byId('waypoint-sidebar');

  if (!mapContainer || !eventPanelContainer) {
    console.error('Required containers not found');
    return;
  }

  // The page bar: its two menus (page-bar.ts). The trail is My Flights until
  // a competition task says otherwise (loadCompTask).
  const barMenus = setupBarMenus();
  setTrail([MY_FLIGHTS]);
  // A debug tool for the map's label style, for development only: a
  // production build has neither the menu row nor the tuner's chunk.
  if (import.meta.env.DEV) {
    for (const el of document.querySelectorAll('[data-dev-only]')) el.classList.remove('hidden');
    byId('menu-text-shadow-tuner')?.addEventListener('click', () => {
      void import('./text-shadow-tuner').then((m) => m.openTextShadowTuner());
    });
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
  const featureToggles = setupFeatureToggles(mapRenderer, params, {
    clearSelection: () => analysisPanel?.clearSelection(),
  });
  const annotationToggle = setupAnnotationToggle(mapRenderer);

  // The settings dialog: units and detection thresholds (settings-dialog.ts).
  const settings = setupSettingsDialog();

  // Open settings dialog
  menuConfigureSettings?.addEventListener('click', () => settings.open());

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
    updateDownloadRows();

    // Clear map
    if (mapRenderer) {
      mapRenderer.clearTrack();
      mapRenderer.clearTask();
      mapRenderer.clearEvents();
      mapRenderer.clearMultiTrack();
      mapRenderer.clearOpenDistanceLines();
    }

    // Reset speed overlay state (must call setSpeedOverlay to clear provider flag)
    featureToggles.resetSpeedOverlay();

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

  // Subscribe to unit changes for reactive updates
  onUnitsChanged(() => {
    redetectEvents();

    // Re-render map task labels with new units
    if (state.task) {
      mapRenderer?.setTask(state.task);
      analysisPanel?.setTask(state.task);
    }
  });

  // The analysis panel's sidebar: open, close, drag and click-to-cycle (sidebar.ts).
  const sidebarPanel = setupSidebar(() => mapRenderer?.invalidateSize());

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
    updateDownloadRows();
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
    onHide: () => sidebarPanel.close(),
    onShow: () => sidebarPanel.open(),
    onLoadSampleFlight: () => {
      // Click the first sample flight button in the command menu
      const firstSampleBtn = byId('sample-tushar');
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
  byId('analysis-toggle')?.addEventListener('click', () => {
    if (analysisPanel?.isHidden()) analysisPanel.show();
    else analysisPanel?.hide();
  });

  // Close button inside the sidebar panel
  byId('sidebar-close')?.addEventListener('click', () => {
    analysisPanel?.hide();
  });

  // First-visit tooltip on Analysis button
  showFirstVisitAnalysisHint();

  // Register track click handler to select events when clicking on the track
  mapRenderer.onTrackClick((fixIndex: number) => {
    // Don't allow glide segment selection when speed overlay is active,
    // but still allow HUD stats
    if (!featureToggles.state['speed']) {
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

  // The track as a file for Google Earth: Google documents no link to open one.
  // Made here rather than fetched: a track the reader opened from their own
  // files is not on the server.
  menuDownloadKml?.addEventListener('click', async () => {
    const track = shownTrack();
    if (!track) return;
    const about = [track.pilotName, track.date?.toISOString().slice(0, 10)];
    const options: TrackKmlOptions = {
      timeZone: clockZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      units: config.getUnits(),
      thresholds: config.getPartialThresholds(),
      task: state.task,
    };
    const [waypoints, hazards] = await Promise.all([
      fromCompOf<{ waypoints: WaypointFileRecord[] }>(track, 'waypoints'),
      fromCompOf<{ features: AreaFeatureCollection }>(track, 'area-features'),
    ]);
    const missing = [...(waypoints === null ? ['waypoints'] : []), ...(hazards === null ? ['hazards'] : [])];
    if (missing.length > 0) {
      showStatus(
        `The competition's ${missing.join(' and ')} did not load. The file was saved without them.`,
        'warning',
      );
    }
    downloadFile(
      trackKmlFilename(...about),
      trackToKML(track.fixes, about.filter(Boolean).join(', '), {
        ...options,
        waypoints: waypoints?.waypoints,
        areaFeatures: hazards?.features,
      }),
      KML_MIME_TYPE,
    );
  });

  /**
   * A public part of the competition a track was loaded from: undefined for a
   * track from anywhere else, and null when the server did not say, which is
   * not the same as the competition having none.
   */
  async function fromCompOf<T>(track: LoadedTrack, part: string): Promise<T | null | undefined> {
    const compId = track.compPilotId && new URLSearchParams(location.search).get('compId');
    if (!compId) return undefined;
    try {
      const res = await fetchWithRetry(() => fetch(`/api/comp/${encodeURIComponent(compId)}/${part}`));
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  }

  /** The one track on the page, or null for none or a whole field. */
  function shownTrack(): LoadedTrack | null {
    if (state.selectedTrack === 'all') return null;
    const track = state.tracks[state.selectedTrack];
    return track && track.fixes.length > 0 ? track : null;
  }

  /** The files on offer in ⋯: the task's and the track's, while each is loaded. */
  function updateDownloadRows(): void {
    menuDownloadTask?.closest('li')?.classList.toggle('hidden', !state.task);
    menuDownloadKml?.closest('li')?.classList.toggle('hidden', !shownTrack());
  }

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
    updateDownloadRows();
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
    updateDownloadRows();

    // Clear any multi-track rendering
    mapRenderer?.clearMultiTrack();
    analysisPanel?.setMultiTrackMode(false);
    setPageMode('one');

    mapRenderer?.setTrack(igcFile.fixes);
    updateOpenDistanceMapLines(state.tracks);
    redetectEvents();
    analysisPanel?.setAltitudes(igcFile.fixes.map(f => f.gnssAltitude), igcFile.fixes.map(f => f.time));

    // Pulse the Analysis button to draw attention to the newly available data
    pulse(byId('analysis-toggle'));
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
    updateDownloadRows();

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
      const duration = track.fixes[track.fixes.length - 1].time - track.fixes[0].time;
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
    updateDownloadRows();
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
      const startTime = takeoff?.time.getTime() ?? track.fixes[0].time;
      const endTime = landing?.time.getTime() ?? track.fixes[track.fixes.length - 1].time;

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
        const duration = state.fixes[state.fixes.length - 1].time -
          state.fixes[0].time;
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

  // Bind async task/track loaders to page state
  const loaders = createAnalysisLoaders({
    getTask: () => state.task,
    getWaypointDatabase: () => waypointDatabase,
    applyTask,
    applyTrack,
    loadMultipleIGCFiles,
    handlePersistError,
    setAnnotationTrack,
    setCompTask: (compTask) => { state.compTask = compTask; },
    setCompScoringFormat: (format) => { state.compScoringFormat = format; },
    setSampleScoring: (scoring) => { sampleScoring = scoring; },
    setLoadingCompTask: (loading) => { loadingCompTask = loading; },
    takeCompLinkPrefetch,
  });

  // Wire file input, drag-and-drop, import dialogs, shortcuts and sample buttons
  setupFileDropAndInput({
    onLoadTaskFile: loaders.loadXCTaskFile,
    onLoadIGCFiles: loadMultipleIGCFiles,
  });
  setupImportDialogs({
    onLoadTask: loaders.loadTask,
    onLoadAirScore: loaders.loadAirScoreFromUrl,
  });
  setupKeyboardShortcuts({
    toggleMore: () => barMenus.toggleMore(),
    openSettings: () => settings.open(),
    getAnnotationLayer: () => mapRenderer?.getAnnotationLayer(),
    toggleAnnotation: annotationToggle.toggle,
    onAnnotationExit: annotationToggle.setInactive,
  });
  wireSampleButtons();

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
    await loaders.loadSampleComp(sampleCompId);
  } else if (compTrackCompId && compTrackTaskId) {
    await loaders.loadCompTask(compTrackCompId, compTrackTaskId, compTrackPilotId);
  } else {
    // Load from query params if present (e.g., ?task=buje&track=sample.igc)
    await loadFromQueryParams(
      loaders.loadTask,
      loaders.loadLocalTask,
      loaders.loadIGCFile,
      loaders.loadStoredTrack,
      loaders.loadStoredTask,
    );
  }

  // Handle files received via Web Share Target (mobile share button)
  if (params.get('shared') === '1') {
    await loaders.loadSharedFiles();
    // Clean the URL so a refresh doesn't re-trigger
    params.delete('shared');
    const cleanUrl = params.toString()
      ? `${window.location.pathname}?${params.toString()}`
      : window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);
  }

  // If no task or track was loaded, open the command menu to guide users
  if (hasNoLoadParams(params) && !state.igcFile && !state.task) {
    barMenus.openMore();
  }
}

// Register service worker (enables PWA install + Web Share Target)
registerServiceWorker();

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
