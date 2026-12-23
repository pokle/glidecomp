/**
 * Analysis Panel Component
 *
 * The right-hand tabbed panel. Single-track mode shows Task, Score, Events,
 * Glides, Climbs and Sinks; multi-track mode swaps in Competition Score and
 * Task. Which tab is open persists across loads — see `panel-tab.ts` for the
 * restore rule.
 */

import {
  getOptimizedSegmentDistances,
  sinksFromGlides,
  type FixIndexDetails,
  type FlightEvent,
  type FlightSegments,
  type GlideEventDetails,
  type TurnpointSequenceResult,
  type WaypointRecord,
  type XCTask,
} from '@glidecomp/engine';
import { html, renderInto, type TemplateResult } from '../render-html';
import { altitudeTicks, timeTicks } from './chart-axis';
import { config } from './config';
import {
  renderCompetitionScoreView,
  type CompScoringFormat,
  type FieldScoreView,
  type OpenDistancePilotStats,
} from './panel-comp-score-views';
import { formatTimeShort, generateAltitudeSparkline } from './panel-formatters';
import {
  HIDDEN_EVENT_TYPES,
  renderClimbsView,
  renderEventsView,
  renderGlidesView,
  renderSinksView,
  type SegmentSelection,
} from './panel-segment-views';
import { renderSingleScoreView } from './panel-single-score-view';
import { restorePanelTab, type PanelTabType } from './panel-tab';
import { findNearestSegmentEvent } from './segment-pick';
import { revealTab, watchTabOverflow } from './tab-overflow';
import { createTaskEditor } from './task-editor';
import { formatAltitude, formatDistance } from './units-browser';

export type { CompScoringFormat, FieldScoreView, OpenDistancePilotStats, PanelTabType };

export interface AnalysisPanelOptions {
  container: HTMLElement;
  onEventClick: (event: FlightEvent, options?: { skipPan?: boolean }) => void;
  onTurnpointClick?: (turnpointIndex: number) => void;
  onTaskEdited?: (task: XCTask) => void;
  onMapClickModeRequest?: (enabled: boolean) => void;
  onToggle?: () => void;
  onHide?: () => void;
  onShow?: () => void;
  onLoadSampleFlight?: () => void;
  /** Called when pilot selection changes in the competition score tab.
   *  Receives the selected tracks' keys (`LoadedTrack.filename`), or null
   *  when every pilot is selected. */
  onPilotSelectionChanged?: (selectedPilots: Set<string> | null) => void;
  /** Called when the reader asks for the published scores again, after a
   *  fetch that failed. */
  onRetryPublishedScores?: () => void;
}

export interface FlightInfo {
  date?: string;
  pilot?: string;
  glider?: string;
  duration?: string;
  maxAlt?: string;
  task?: string;
}

export interface AnalysisPanel {
  setEvents(events: FlightEvent[], segments: FlightSegments): void;
  setFlightInfo(info: FlightInfo): void;
  setTask(task: XCTask | null): void;
  setScore(result: TurnpointSequenceResult | null): void;
  setAltitudes(altitudes: number[], timestamps?: number[]): void;
  setWaypointDatabase(waypoints: WaypointRecord[]): void;
  addTurnpoint(lat: number, lon: number): void;
  clearSelection(): void;
  toggle(): void;
  open(): void;
  hide(): void;
  show(): void;
  isHidden(): boolean;
  switchTab(tab: PanelTabType): void;
  getCurrentTab(): PanelTabType;
  selectByFixIndex(fixIndex: number, options?: { skipPan?: boolean }): void;
  selectTurnpoint(turnpointIndex: number): void;
  destroy(): void;
  /** Set multi-track mode: shows only comp-score tab when 'all' selected */
  setMultiTrackMode(enabled: boolean): void;
  /** Set what the whole-field score tab shows (null = nothing to score). */
  setFieldScore(view: FieldScoreView | null): void;
  /** Select which scoring format the multi-track score tab presents (GAP
   *  breakdown vs open-distance table). Does not re-render on its own — call
   *  before setFieldScore. */
  setCompetitionScoringFormat(format: CompScoringFormat): void;
  /** Per-pilot flown-distance/airtime stats for the open-distance table,
   *  keyed by the track's filename. Does not re-render on its own — call
   *  before setFieldScore. */
  setOpenDistanceStats(stats: Map<string, OpenDistancePilotStats> | null): void;
  /** Pre-select which pilots' tracks show on the map, by track filename
   *  (null = all); fires onPilotSelectionChanged */
  setPilotSelection(pilots: Set<string> | null): void;
}

/**
 * Create the analysis panel.
 */
export function createAnalysisPanel(options: AnalysisPanelOptions): AnalysisPanel {
  const { container, onEventClick } = options;

  // Create panel structure with unified tab row
  const panel = document.createElement('div');
  panel.className = 'flex h-full flex-col overflow-hidden';
  renderInto(panel, html`
    <!-- Flight info banner -->
    <div class="flex items-start gap-2 border-b border-border bg-muted/50 pl-4 pr-[10px] py-[10px] text-sm">
      <div class="flight-info-content text-muted-foreground flex-1 min-w-0 pt-1">Load an IGC file to see flight info</div>
      <button type="button" id="sidebar-close" class="shrink-0 touch-target" style="display:flex;align-items:center;justify-content:center;width:29px;height:29px;border:none;border-radius:4px;background:#fff;cursor:pointer;box-shadow:0 0 0 2px rgba(0,0,0,.1);" title="Close panel" aria-label="Close panel">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/></svg>
      </button>
    </div>

    <!-- Unified tab row -->
    <div class="tabs w-full border-b border-border" id="tab-rows">
      <nav role="tablist" class="w-full" id="tab-row-single">
        <button type="button" role="tab" id="tab-task" aria-selected="false">Task</button>
        <button type="button" role="tab" id="tab-score" aria-selected="false">Score</button>
        <button type="button" role="tab" id="tab-events" aria-selected="true">Events</button>
        <button type="button" role="tab" id="tab-glides" aria-selected="false">Glides</button>
        <button type="button" role="tab" id="tab-climbs" aria-selected="false">Climbs</button>
        <button type="button" role="tab" id="tab-sinks" aria-selected="false">Sinks</button>
      </nav>
      <nav role="tablist" class="w-full hidden" id="tab-row-multi">
        <button type="button" role="tab" id="tab-comp-score" aria-selected="true">Competition Score</button>
        <button type="button" role="tab" id="tab-task-multi" aria-selected="false">Task</button>
      </nav>
    </div>

    <!-- Count bar -->
    <div class="border-b border-border px-4 py-1.5 text-sm text-muted-foreground">
      <span class="event-count">0 events</span>
    </div>

    <!-- Altitude sparkline (fixed above scrollable list) -->
    <div id="sparkline-container" class="hidden border-b border-border" style="height: 88px; min-height: 88px;">
      <div style="position: relative; width: 100%; height: 100%; padding-left: 32px; padding-bottom: 16px; box-sizing: border-box;">
        <div id="sparkline-inner" style="width: 100%; height: 100%; position: relative;"></div>
        <div id="sparkline-y-axis" style="position: absolute; left: 0; top: 0; bottom: 16px; width: 32px; pointer-events: none; overflow: hidden;"></div>
        <div id="sparkline-x-axis" style="position: absolute; left: 32px; right: 0; bottom: 0; height: 16px; pointer-events: none; overflow: hidden;"></div>
      </div>
    </div>

    <!-- Track content (Events, Glides, Climbs, Sinks) -->
    <div id="track-panel-content" class="track-list flex-1 overflow-y-auto p-2 scrollbar">
      <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground">
        <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="opacity-40"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>
        <p>Drop an IGC file on the map, or use <strong>Menu</strong> to load one</p>
        <!-- A sample loader: it reloads with ?track=, which is not the public
             competition deep link, so main.ts hides it from an anonymous
             reader rather than bounce them to sign-in (issue #666). -->
        <button type="button" id="try-sample-flight" data-requires-account class="text-sm text-link hover:underline cursor-pointer bg-transparent border-0">Try a sample flight</button>
      </div>
    </div>

    <!-- Task content (turnpoints list) -->
    <div id="task-panel-content" class="hidden task-list flex-1 overflow-y-auto p-2 scrollbar">
      <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
        No task loaded
      </div>
    </div>

    <!-- Score content -->
    <div id="score-panel-content" class="hidden score-list flex-1 overflow-y-auto p-2 scrollbar">
      <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
        Load a task and track to see scoring
      </div>
    </div>

    <!-- Competition Score content (multi-track) -->
    <div id="comp-score-panel-content" class="hidden flex-1 overflow-y-auto p-2 scrollbar">
      <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
        Load multiple tracks and a task to see competition scores
      </div>
    </div>

  `);

  container.appendChild(panel);

  // Wire "Try a sample flight" button
  panel.querySelector('#try-sample-flight')?.addEventListener('click', () => {
    options.onLoadSampleFlight?.();
  });

  // Get references
  const trackPanelContent = panel.querySelector('#track-panel-content') as HTMLElement;
  const taskPanelContent = panel.querySelector('#task-panel-content') as HTMLElement;
  const scorePanelContent = panel.querySelector('#score-panel-content') as HTMLElement;
  const sparklineContainer = panel.querySelector('#sparkline-container') as HTMLElement;
  const sparklineInner = panel.querySelector('#sparkline-inner') as HTMLElement;
  const sparklineYAxis = panel.querySelector('#sparkline-y-axis') as HTMLElement;
  const sparklineXAxis = panel.querySelector('#sparkline-x-axis') as HTMLElement;

  const listContainer = trackPanelContent;
  const eventCountEl = panel.querySelector('.event-count') as HTMLElement;
  const taskListContainer = panel.querySelector('#task-panel-content') as HTMLElement;
  const compScorePanelContent = panel.querySelector('#comp-score-panel-content') as HTMLElement;
  const tabRowSingle = panel.querySelector('#tab-row-single') as HTMLElement;
  const tabRowMulti = panel.querySelector('#tab-row-multi') as HTMLElement;
  // Narrower than its tabs, a row scrolls, with a fade at the end that hides some.
  watchTabOverflow(panel.querySelector('#tab-rows') as HTMLElement, [tabRowSingle, tabRowMulti]);

  const tabTask = panel.querySelector('#tab-task') as HTMLButtonElement;
  const tabScore = panel.querySelector('#tab-score') as HTMLButtonElement;
  const tabEvents = panel.querySelector('#tab-events') as HTMLButtonElement;
  const tabGlides = panel.querySelector('#tab-glides') as HTMLButtonElement;
  const tabClimbs = panel.querySelector('#tab-climbs') as HTMLButtonElement;
  const tabSinks = panel.querySelector('#tab-sinks') as HTMLButtonElement;
  const tabCompScore = panel.querySelector('#tab-comp-score') as HTMLButtonElement;
  const tabTaskMulti = panel.querySelector('#tab-task-multi') as HTMLButtonElement;
  const allTabs = [tabTask, tabScore, tabEvents, tabGlides, tabClimbs, tabSinks, tabCompScore, tabTaskMulti];

  const flightInfoEl = panel.querySelector('.flight-info-content') as HTMLElement;

  // State
  let allEvents: FlightEvent[] = [];
  let segments: FlightSegments = { glides: [], climbs: [] };
  let filteredEvents: FlightEvent[] = [];
  let currentTask: XCTask | null = null;
  let isPanelHidden = true;
  let isMultiTrackMode = false;
  let currentFieldScore: FieldScoreView | null = null;
  /** Per-pilot flown/airtime stats for the open-distance table (by pilot name) */
  let openDistanceStats: Map<string, OpenDistancePilotStats> | null = null;
  /** Selected pilot names in competition score tab (null = all selected) */
  let selectedPilots: Set<string> | null = null;
  const TAB_STORAGE_KEY = 'glidecomp-active-tab';
  // A stored tab is only as good as the tab still existing — see panel-tab.ts.
  let currentTab: PanelTabType = restorePanelTab(localStorage.getItem(TAB_STORAGE_KEY));
  let selectedSegment: SegmentSelection | null = null;
  let currentScore: TurnpointSequenceResult | null = null;
  let sparklineDataUri = '';
  let fixCount = 0;

  // Task editor instance
  const taskEditor = createTaskEditor({
    container: taskListContainer,
    onTaskChanged: (task) => {
      currentTask = task;
      options.onTaskEdited?.(task);
    },
    onTurnpointClick: (index) => {
      options.onTurnpointClick?.(index);
    },
    onMapClickModeRequest: (enabled) => {
      options.onMapClickModeRequest?.(enabled);
    },
  });

  /**
   * Render Y-axis (altitude) labels with tick marks.
   */
  function renderYAxisLabels(minAlt: number, maxAlt: number): void {
    sparklineYAxis.replaceChildren();
    const range = maxAlt - minAlt;
    if (range <= 0) return;

    // Pick 2-3 nice round values between min and max
    for (const val of altitudeTicks(minAlt, maxAlt, 3)) {
      const pct = ((val - minAlt) / range) * 100;
      // pct=0 is bottom, pct=100 is top; CSS bottom percentage
      const label = document.createElement('div');
      label.style.cssText = `position: absolute; right: 2px; bottom: ${pct}%; transform: translateY(50%); font-size: 11px; line-height: 1; color: var(--color-muted-foreground); display: flex; align-items: center; gap: 1px;`;
      const fv = formatAltitude(val);
      renderInto(label, html`<span>${fv.formatted}</span><span style="width: 4px; height: 1px; background: var(--color-muted-foreground); display: inline-block; flex-shrink: 0;"></span>`);
      sparklineYAxis.appendChild(label);
    }
  }

  /**
   * Render X-axis (time) labels with tick marks.
   */
  function renderXAxisLabels(timestamps: number[]): void {
    sparklineXAxis.replaceChildren();
    if (timestamps.length < 2) return;

    const startMs = timestamps[0];
    const endMs = timestamps[timestamps.length - 1];
    const durationMs = endMs - startMs;
    if (durationMs <= 0) return;

    // Pick ~3-5 evenly-spaced time ticks at nice intervals
    for (const tickMs of timeTicks(startMs, endMs, 4)) {
      const pct = ((tickMs - startMs) / durationMs) * 100;
      const label = document.createElement('div');
      label.style.cssText = `position: absolute; left: ${pct}%; top: 0; transform: translateX(-50%); font-size: 11px; line-height: 1; color: var(--color-muted-foreground); display: flex; flex-direction: column; align-items: center;`;
      const tickDate = new Date(tickMs);
      renderInto(label, html`<span style="width: 1px; height: 4px; background: var(--color-muted-foreground); display: block;"></span><span>${formatTimeShort(tickDate)}</span>`);
      sparklineXAxis.appendChild(label);
    }
  }

  /**
   * Apply altitude sparkline into the dedicated sparkline container.
   */
  function applySparklineBackground(altitudes: number[], timestamps?: number[]): void {
    fixCount = altitudes.length;
    const svg = generateAltitudeSparkline(altitudes);
    if (svg) {
      sparklineDataUri = `url('data:image/svg+xml,${encodeURIComponent(svg)}')`;
      sparklineInner.style.backgroundImage = sparklineDataUri;
      sparklineInner.style.backgroundSize = '100% 100%';
      sparklineInner.style.backgroundRepeat = 'no-repeat';
      // Only show sparkline on track tabs (events/glides/climbs/sinks)
      if (currentTab !== 'task' && currentTab !== 'score') {
        sparklineContainer.classList.remove('hidden');
      }

      // Compute min/max for Y labels
      let minAlt = Infinity;
      let maxAlt = -Infinity;
      for (const a of altitudes) {
        if (a < minAlt) minAlt = a;
        if (a > maxAlt) maxAlt = a;
      }
      renderYAxisLabels(minAlt, maxAlt);

      if (timestamps && timestamps.length >= 2) {
        renderXAxisLabels(timestamps);
      }
    } else {
      sparklineDataUri = '';
      sparklineInner.style.backgroundImage = '';
      sparklineYAxis.replaceChildren();
      sparklineXAxis.replaceChildren();
      sparklineContainer.classList.add('hidden');
    }
  }

  /**
   * Update the sparkline with a vertical marker line at the given fix index.
   */
  function updateSparklineMarker(fixIndex: number | null): void {
    if (!sparklineDataUri) return;

    if (fixIndex === null || fixCount < 2) {
      sparklineInner.style.backgroundImage = sparklineDataUri;
      sparklineInner.style.backgroundSize = '100% 100%';
      sparklineInner.style.backgroundRepeat = 'no-repeat';
      return;
    }

    const p = (fixIndex / (fixCount - 1)) * 100;
    const glow = `linear-gradient(to right, transparent calc(${p.toFixed(2)}% - 12px), rgba(249,115,22,0.15) calc(${p.toFixed(2)}% - 4px), rgba(249,115,22,0.9) calc(${p.toFixed(2)}% - 1px), rgb(249,115,22) calc(${p.toFixed(2)}%), rgba(249,115,22,0.9) calc(${p.toFixed(2)}% + 1px), rgba(249,115,22,0.15) calc(${p.toFixed(2)}% + 4px), transparent calc(${p.toFixed(2)}% + 12px))`;
    sparklineInner.style.backgroundImage = `${glow}, ${sparklineDataUri}`;
    sparklineInner.style.backgroundSize = '100% 100%, 100% 100%';
    sparklineInner.style.backgroundRepeat = 'no-repeat, no-repeat';
  }

  /**
   * Switch to a tab (unified tab system).
   */
  function switchTabInternal(tab: PanelTabType): void {
    currentTab = tab;
    localStorage.setItem(TAB_STORAGE_KEY, tab);

    // Update tab visual states
    for (const t of allTabs) {
      if (t) t.setAttribute('aria-selected', 'false');
    }
    const tabMap: Record<PanelTabType, HTMLButtonElement | null> = {
      task: isMultiTrackMode ? tabTaskMulti : tabTask,
      score: tabScore,
      events: tabEvents,
      glides: tabGlides,
      climbs: tabClimbs,
      sinks: tabSinks,
      'comp-score': tabCompScore,
    };
    tabMap[tab]?.setAttribute('aria-selected', 'true');
    const selectedTab = tabMap[tab];
    if (selectedTab) revealTab(selectedTab);

    // Hide all content panels first
    trackPanelContent.classList.add('hidden');
    taskPanelContent.classList.add('hidden');
    scorePanelContent.classList.add('hidden');
    compScorePanelContent.classList.add('hidden');
    sparklineContainer.classList.add('hidden');

    // Show appropriate content panel
    if (tab === 'task') {
      taskPanelContent.classList.remove('hidden');
      renderTask();
    } else if (tab === 'score') {
      scorePanelContent.classList.remove('hidden');
      renderScore();
    } else if (tab === 'comp-score') {
      compScorePanelContent.classList.remove('hidden');
      renderCompetitionScore();
    } else {
      trackPanelContent.classList.remove('hidden');
      // Show sparkline if we have data
      if (sparklineDataUri) {
        sparklineContainer.classList.remove('hidden');
      }
      renderTrack();
      if (!selectedSegment) {
        listContainer.scrollTop = 0;
      }
    }
  }

  // Tab click handlers
  tabTask?.addEventListener('click', () => switchTabInternal('task'));
  tabScore?.addEventListener('click', () => switchTabInternal('score'));
  tabEvents?.addEventListener('click', () => switchTabInternal('events'));
  tabGlides?.addEventListener('click', () => switchTabInternal('glides'));
  tabClimbs?.addEventListener('click', () => switchTabInternal('climbs'));
  tabSinks?.addEventListener('click', () => switchTabInternal('sinks'));
  tabCompScore?.addEventListener('click', () => switchTabInternal('comp-score'));
  tabTaskMulti?.addEventListener('click', () => switchTabInternal('task'));

  // Restore saved tab
  if (currentTab !== 'events') {
    switchTabInternal(currentTab);
  }

  // Sparkline click handler - select nearest event for the current tab
  sparklineInner.addEventListener('click', (e: MouseEvent) => {
    if (fixCount < 2 || allEvents.length === 0) return;
    const rect = sparklineInner.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const fixIndex = Math.round((x / rect.width) * (fixCount - 1));
    selectNearestForCurrentTab(fixIndex);
  });
  sparklineInner.style.cursor = 'crosshair';

  /**
   * Hide the panel.
   */
  function hidePanel(): void {
    isPanelHidden = true;
    options.onHide?.();
  }

  /**
   * Show the panel.
   */
  function showPanel(): void {
    isPanelHidden = false;
    options.onShow?.();
  }

  /**
   * Update filtered events.
   */
  function updateFilteredEvents(): void {
    filteredEvents = allEvents.filter(e => !HIDDEN_EVENT_TYPES.has(e.type));
  }

  /**
   * Main render function for track panel.
   */
  function renderTrack(): void {
    const ctx = {
      listContainer,
      eventCountEl,
      allEvents,
      filteredEvents,
      segments,
      selectedSegment,
      onSelect: (event: FlightEvent, segment: SegmentSelection | null, fixIndex: number | null) => {
        onEventClick(event);
        selectedSegment = segment;
        updateSparklineMarker(fixIndex);
      },
    };

    if (currentTab === 'glides') {
      renderGlidesView(ctx);
    } else if (currentTab === 'climbs') {
      renderClimbsView(ctx);
    } else if (currentTab === 'sinks') {
      renderSinksView(ctx);
    } else {
      renderEventsView(ctx);
    }
  }

  function renderScore(): void {
    renderSingleScoreView({
      container: scorePanelContent,
      eventCountEl,
      score: currentScore,
      task: currentTask,
      onEventClick,
    });
  }

  function renderCompetitionScore(): void {
    renderCompetitionScoreView({
      container: compScorePanelContent,
      eventCountEl,
      view: currentFieldScore,
      task: currentTask,
      selectedPilots,
      openDistanceStats,
      onPilotSelectionChange: (next) => {
        selectedPilots = next;
        renderCompetitionScore();
        options.onPilotSelectionChanged?.(selectedPilots);
      },
      onRetryPublishedScores: options.onRetryPublishedScores,
    });
  }

  /**
   * Render task turnpoints list (delegates to task editor).
   */
  function renderTask(): void {
    // Update the count bar
    if (!currentTask || currentTask.turnpoints.length === 0) {
      eventCountEl.textContent = 'No task';
    } else {
      const segmentDistances = getOptimizedSegmentDistances(currentTask);
      const totalDistance = segmentDistances.reduce((sum, d) => sum + d, 0);
      eventCountEl.textContent = `${currentTask.turnpoints.length} turnpoints \u00b7 ${formatDistance(totalDistance).withUnit}`;
    }

    // The task editor handles its own rendering
    taskEditor.setTask(currentTask);
  }

  /**
   * Select the nearest event for the current tab at the given fix index.
   * Stays on the current tab rather than switching.
   */
  function selectNearestForCurrentTab(fixIndex: number): void {
    let matchingEvent: FlightEvent | null = null;

    if (currentTab === 'glides') {
      matchingEvent = findNearestSegmentEvent(fixIndex, segments.glides);
    } else if (currentTab === 'climbs') {
      matchingEvent = findNearestSegmentEvent(fixIndex, segments.climbs);
    } else if (currentTab === 'sinks') {
      const sinks = sinksFromGlides(segments.glides, config.getThresholds().glide.maxGlideRatioForSink);
      matchingEvent = findNearestSegmentEvent(fixIndex, sinks);
    } else if (currentTab === 'events') {
      // For the events tab, find the nearest event by fixIndex or segment
      let bestDist = Infinity;
      for (const event of filteredEvents) {
        if (event.segment) {
          if (fixIndex >= event.segment.startIndex && fixIndex <= event.segment.endIndex) {
            matchingEvent = event;
            break;
          }
          const dist = Math.min(
            Math.abs(fixIndex - event.segment.startIndex),
            Math.abs(fixIndex - event.segment.endIndex)
          );
          if (dist < bestDist) {
            bestDist = dist;
            matchingEvent = event;
          }
        } else {
          const details = event.details as FixIndexDetails | undefined;
          if (details?.fixIndex !== undefined) {
            const dist = Math.abs(details.fixIndex - fixIndex);
            if (dist < bestDist) {
              bestDist = dist;
              matchingEvent = event;
            }
          }
        }
      }
    }

    if (matchingEvent) {
      selectedSegment = matchingEvent.segment || null;
      updateSparklineMarker(fixIndex);
      renderTrack(); // re-render to update selection highlight
      onEventClick(matchingEvent);
    }
  }

  /**
   * Internal implementation of selectByFixIndex, used by the public method.
   */
  function selectByFixIndexInternal(fixIndex: number, selectOptions?: { skipPan?: boolean }): void {
    if (allEvents.length === 0) return;

    let matchingEvent: FlightEvent | null = null;
    let eventType: 'glide' | 'climb' | 'sink' | 'event' = 'event';

    // Check thermals first — they are shorter, more specific segments and
    // more likely what the user intended to click on.
    for (const event of allEvents) {
      if (event.type === 'thermal_entry' && event.segment) {
        if (fixIndex >= event.segment.startIndex && fixIndex <= event.segment.endIndex) {
          matchingEvent = event;
          eventType = 'climb';
          break;
        }
      }
    }

    // Check glides
    if (!matchingEvent) {
      for (const event of allEvents) {
        if (event.type === 'glide_start' && event.segment) {
          if (fixIndex >= event.segment.startIndex && fixIndex <= event.segment.endIndex) {
            matchingEvent = event;
            const details = event.details as GlideEventDetails | undefined;
            if (details?.glideRatio !== undefined && details.glideRatio <= 5) {
              eventType = 'sink';
            } else {
              eventType = 'glide';
            }
            break;
          }
        }
      }
    }

    // Find closest point event
    if (!matchingEvent) {
      let minDistance = Infinity;
      for (const event of allEvents) {
        if (event.segment) continue;
        const eventDetails = event.details as FixIndexDetails | undefined;
        if (eventDetails?.fixIndex !== undefined) {
          const distance = Math.abs(eventDetails.fixIndex - fixIndex);
          if (distance < minDistance) {
            minDistance = distance;
            matchingEvent = event;
            eventType = 'event';
          }
        }
      }
    }

    if (!matchingEvent && allEvents.length > 0) {
      matchingEvent = allEvents[0];
      eventType = 'event';
    }

    if (matchingEvent) {
      selectedSegment = matchingEvent.segment || null;
      updateSparklineMarker(fixIndex);

      if (eventType === 'glide') {
        switchTabInternal('glides');
      } else if (eventType === 'climb') {
        switchTabInternal('climbs');
      } else if (eventType === 'sink') {
        switchTabInternal('sinks');
      } else {
        switchTabInternal('events');
      }

      options.onEventClick(matchingEvent, selectOptions?.skipPan ? { skipPan: true } : undefined);
    }
  }

  return {
    setEvents(events: FlightEvent[], flightSegments: FlightSegments) {
      allEvents = events;
      segments = flightSegments;
      updateFilteredEvents();
      if (currentTab !== 'task') {
        renderTrack();
      }
    },

    setFlightInfo(info: FlightInfo) {
      const parts: Array<TemplateResult | string> = [];

      if (info.pilot) {
        // The pilot name comes from the comp roster or the IGC header —
        // untrusted either way (SEC-47). A template binding renders it as text.
        parts.push(html`<strong class="text-foreground">${info.pilot}</strong>`);
      }
      if (info.date) {
        parts.push(info.date);
      }
      if (info.duration) {
        parts.push(info.duration);
      }
      if (info.task) {
        parts.push(info.task);
      }

      const separator = html` <span class="mx-1 text-border">|</span> `;
      renderInto(flightInfoEl, parts.length > 0
        ? parts.map((part, i) => (i === 0 ? part : html`${separator}${part}`))
        : 'Load an IGC file to see flight info');
    },

    setTask(task: XCTask | null) {
      currentTask = task;
      if (currentTab === 'task') {
        renderTask();
      }
      if (currentTab === 'score') {
        renderScore();
      }
    },

    setScore(result: TurnpointSequenceResult | null) {
      currentScore = result;
      if (currentTab === 'score') {
        renderScore();
      }
    },

    setAltitudes(altitudes: number[], timestamps?: number[]) {
      applySparklineBackground(altitudes, timestamps);
    },

    setWaypointDatabase(waypoints: WaypointRecord[]) {
      taskEditor.setWaypointDatabase(waypoints);
    },

    addTurnpoint(lat: number, lon: number) {
      taskEditor.addTurnpointFromMap(lat, lon);
      // Switch to task tab to show the new waypoint
      if (currentTab !== 'task') {
        switchTabInternal('task');
      }
    },

    clearSelection() {
      selectedSegment = null;
      updateSparklineMarker(null);
      listContainer.querySelectorAll('.event-item.selected, .glide-item.selected, .climb-item.selected, .sink-item.selected').forEach(el => {
        el.classList.remove('selected');
      });
    },

    toggle() {
      if (isPanelHidden) {
        showPanel();
      } else {
        hidePanel();
      }
    },

    open() {
      if (isPanelHidden) {
        showPanel();
      }
    },

    hide() {
      hidePanel();
    },

    show() {
      showPanel();
    },

    isHidden() {
      return isPanelHidden;
    },

    switchTab(tab: PanelTabType) {
      switchTabInternal(tab);
    },

    getCurrentTab(): PanelTabType {
      return currentTab;
    },

    selectByFixIndex(fixIndex: number, selectOptions?: { skipPan?: boolean }) {
      selectByFixIndexInternal(fixIndex, selectOptions);
    },

    selectTurnpoint(turnpointIndex: number) {
      if (!currentTask || turnpointIndex < 0 || turnpointIndex >= currentTask.turnpoints.length) {
        return;
      }

      // Switch to task tab if not already there
      if (currentTab !== 'task') {
        switchTabInternal('task');
      } else {
        // Re-render to show selection
        renderTask();
      }

      // Scroll the selected item into view (task editor uses data-index)
      const selectedItem = taskListContainer.querySelector(`[data-index="${turnpointIndex}"]`);
      if (selectedItem) {
        selectedItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    },

    destroy() {
      panel.remove();
    },

    setMultiTrackMode(enabled: boolean) {
      isMultiTrackMode = enabled;
      selectedPilots = null;
      if (enabled) {
        tabRowSingle.classList.add('hidden');
        tabRowMulti.classList.remove('hidden');
        // Switch to comp-score tab
        switchTabInternal('comp-score');
      } else {
        tabRowMulti.classList.add('hidden');
        tabRowSingle.classList.remove('hidden');
        // Switch back to events tab
        if (currentTab === 'comp-score') {
          switchTabInternal('events');
        }
      }
    },

    setFieldScore(view: FieldScoreView | null) {
      currentFieldScore = view;
      if (currentTab === 'comp-score') {
        renderCompetitionScore();
      }
    },

    // Names the comp-score tab; which table renders is decided by the
    // score's own format, not this.
    setCompetitionScoringFormat(format: CompScoringFormat) {
      tabCompScore.textContent = format === 'open_distance' ? 'Open Distance' : 'Competition Score';
    },

    setOpenDistanceStats(stats: Map<string, OpenDistancePilotStats> | null) {
      openDistanceStats = stats;
    },

    setPilotSelection(pilots: Set<string> | null) {
      selectedPilots = pilots;
      if (currentTab === 'comp-score') {
        renderCompetitionScore();
      }
      options.onPilotSelectionChanged?.(selectedPilots);
    },
  };
}
