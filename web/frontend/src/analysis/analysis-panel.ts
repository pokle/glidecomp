/**
 * Analysis Panel Component
 *
 * The right-hand tabbed panel. Single-track mode shows Task, Score, Events,
 * Glides, Climbs and Sinks; multi-track mode swaps in Competition Score and
 * Task. Which tab is open persists across loads — see `panel-tab.ts` for the
 * restore rule.
 */

import { getEventStyle, getOptimizedSegmentDistances, resolveTurnpointSequence, sinksFromGlides, resolveLeadingTimeRatio, type FlightEvent, type FlightEventType, type FlightSegments, type XCTask, type TurnpointType, type Turnpoint, type TurnpointSequenceResult, type FixIndexDetails, type GlideEventDetails, type WaypointRecord, type TaskScoreResult, type GapTaskScoreResult, type OpenDistanceTaskScoreResult, type GAPParameters } from '@glidecomp/engine';
import { formatAltitude, formatSpeed, formatDistance, formatClimbRate } from './units-browser';
import { config } from './config';
import { createTaskEditor, type TaskEditor } from './task-editor';
import { html, nothing, renderInto, type TemplateResult } from '../render-html';
import { restorePanelTab, type PanelTabType } from './panel-tab';
import type { FieldTrack, PublishedClass, PublishedField, PublishedRow } from './field-scores';
import { formatRankedScore } from '../react/lib/format';
import { revealTab, watchTabOverflow } from './tab-overflow';
import { penaltyFigures } from '../react/comp/ruling-strings';

export type { PanelTabType };

/**
 * What the score tab says when a competition task has no published scores to
 * show. In one place because wording is the owner's call: change it here.
 */
const COPY = {
  /** The score fetch failed after its retries. */
  unavailable: 'The published scores could not be loaded.',
  retry: 'Try again',
  /** The server answered that the task has no scores. */
  none: 'This task has no published scores.',
  /** Heading over pilots with a track here and no published result. */
  unranked: 'No published result',
} as const;

/** Which scoring format the multi-track score tab should present */
export type CompScoringFormat = 'gap' | 'open_distance';

/**
 * What the whole-field score tab shows. field-scores.ts decides which.
 *
 * `published` is a competition task's published scores. `local` is a score
 * computed in this browser, for a sample or the reader's own files. The other
 * two are a competition task with no scores to show: the tab says so, lists
 * the pilots with no rank, and never fills the gap with a local score.
 */
export type FieldScoreView =
  | {
      mode: 'published';
      field: PublishedField;
      /** The page that explains a pilot's published score: their report card. */
      pilotHref: (compPilotId: string, pilotName: string) => string;
    }
  | { mode: 'local'; result: TaskScoreResult }
  | { mode: 'unavailable' | 'none'; tracks: FieldTrack[] };

/**
 * Per-pilot open-distance display stats that a score alone doesn't carry:
 * what the pilot actually flew (track length and airtime) alongside the
 * straight-line scored distance.
 */
export interface OpenDistancePilotStats {
  /** Distance flown along the track (takeoff → landing), metres */
  flownTrackDistance: number;
  /** Time in the air (takeoff → landing), seconds; null when unknown */
  airtimeSeconds: number | null;
  /** False when the pilot never left the take-off cylinder (scores 0) */
  leftTakeoff: boolean;
}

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
  setAltitudes(altitudes: number[], timestamps?: Date[]): void;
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
 * Format time as HH:MM:SS
 */
function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * Unified metadata for flight event types.
 * Each entry provides the display label and SVG icon for a given event type.
 */
const EVENT_METADATA: Record<FlightEventType, { label: string; icon: TemplateResult }> = {
  takeoff: {
    label: 'Takeoff',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 19h19v2h-19v-2zm19.57-9.36c-.21-.8-1.04-1.28-1.84-1.06L14.92 10l-6.9-6.43-1.93.51 4.14 7.17-4.97 1.33-1.97-1.54-1.45.39 1.82 3.16.77 1.33 1.6-.43 5.31-1.42 4.35-1.16L21 11.49c.81-.23 1.28-1.05 1.07-1.85z"/></svg>`,
  },
  landing: {
    label: 'Landing',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 19h19v2h-19v-2zm17.16-5.84l-7.29 1.95-6.41-6.14-1.93.52 4.14 7.17-4.97 1.33-1.97-1.54-1.45.39 1.82 3.16.77 1.33 1.6-.43L9.4 19.4l7.29-1.95 3.49-.93c.81-.22 1.28-1.04 1.07-1.84-.22-.81-1.04-1.28-1.84-1.06l-.75.2z"/></svg>`,
  },
  thermal_entry: {
    label: 'Thermal Entry',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"/></svg>`,
  },
  thermal_exit: {
    label: 'Thermal Exit',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"/></svg>`,
  },
  glide_start: {
    label: 'Glide Start',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z"/></svg>`,
  },
  glide_end: {
    label: 'Glide End',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 4l1.41 1.41L7.83 11H20v2H7.83l5.58 5.59L12 20l-8-8 8-8z"/></svg>`,
  },
  turnpoint_entry: {
    label: 'TP Entry',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>`,
  },
  turnpoint_exit: {
    label: 'TP Exit',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>`,
  },
  start_crossing: {
    label: 'Start',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z"/></svg>`,
  },
  goal_crossing: {
    label: 'Goal',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z"/></svg>`,
  },
  start_reaching: {
    label: 'Start (scored)',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  turnpoint_reaching: {
    label: 'TP Reached',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  ess_reaching: {
    label: 'ESS Reached',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  goal_reaching: {
    label: 'Goal Reached',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  max_altitude: {
    label: 'Max Alt',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 6l-3.75 5 2.85 3.8-1.6 1.2C9.81 13.75 7 10 7 10l-6 8h22L14 6z"/></svg>`,
  },
  min_altitude: {
    label: 'Min Alt',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 6l-3.75 5 2.85 3.8-1.6 1.2C9.81 13.75 7 10 7 10l-6 8h22L14 6z"/></svg>`,
  },
  max_climb: {
    label: 'Max Climb',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6z"/></svg>`,
  },
  max_sink: {
    label: 'Max Sink',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 18l2.29-2.29-4.88-4.88-4 4L2 7.41 3.41 6l6 6 4-4 6.3 6.29L22 12v6z"/></svg>`,
  },
  circle_complete: {
    label: 'Circle',
    icon: html`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>`,
  },
};

/** Default icon used when an event type has no specific icon */
const DEFAULT_EVENT_ICON = html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`;

function getEventTypeLabel(type: FlightEventType): string {
  return EVENT_METADATA[type]?.label || type;
}

function getEventIcon(type: FlightEventType): TemplateResult {
  return EVENT_METADATA[type]?.icon || DEFAULT_EVENT_ICON;
}

/**
 * Format duration in mm:ss
 */
function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Unified metadata for turnpoint types.
 * Each entry provides the display label and CSS class for a given turnpoint type.
 */
const TURNPOINT_METADATA: Record<string, { label: string; cssClass: string }> = {
  TAKEOFF: { label: 'Takeoff', cssClass: 'text-link' },
  SSS: { label: 'Start (SSS)', cssClass: 'text-positive' },
  ESS: { label: 'ESS', cssClass: 'text-caution' },
};

const DEFAULT_TURNPOINT_METADATA = { label: 'Turnpoint', cssClass: 'text-link' };

function getTurnpointTypeLabel(type: string): string {
  return TURNPOINT_METADATA[type]?.label || DEFAULT_TURNPOINT_METADATA.label;
}

function getTurnpointTypeClass(type: string): string {
  return TURNPOINT_METADATA[type]?.cssClass || DEFAULT_TURNPOINT_METADATA.cssClass;
}

/**
 * Generate an SVG altitude sparkline (area chart) from an array of altitude values.
 * Returns an SVG string with a vertical gradient fill matching the track altitude colors.
 */
function generateAltitudeSparkline(altitudes: number[]): string {
  if (altitudes.length < 2) return '';

  // Downsample to ~200 points for performance
  const maxPoints = 200;
  const step = Math.max(1, Math.floor(altitudes.length / maxPoints));
  const sampled: number[] = [];
  for (let i = 0; i < altitudes.length; i += step) {
    sampled.push(altitudes[i]);
  }
  if (sampled[sampled.length - 1] !== altitudes[altitudes.length - 1]) {
    sampled.push(altitudes[altitudes.length - 1]);
  }

  let minAlt = Infinity;
  let maxAlt = -Infinity;
  for (const a of sampled) {
    if (a < minAlt) minAlt = a;
    if (a > maxAlt) maxAlt = a;
  }
  const altRange = maxAlt - minAlt || 1;

  const w = sampled.length - 1;
  const h = 100;

  // Build area path: altitude line then close to bottom
  let path = `M0,${h}`;
  for (let i = 0; i < sampled.length; i++) {
    const x = (i / (sampled.length - 1)) * w;
    const y = h - ((sampled[i] - minAlt) / altRange) * h;
    path += ` L${x.toFixed(1)},${y.toFixed(1)}`;
  }
  path += ` L${w},${h} Z`;

  // Vertical gradient: same color stops as getAltitudeColorNormalized
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="ag" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="rgb(139,90,43)"/><stop offset="25%" stop-color="rgb(67,160,71)"/><stop offset="50%" stop-color="rgb(3,155,229)"/><stop offset="75%" stop-color="rgb(41,182,246)"/><stop offset="100%" stop-color="rgb(79,195,247)"/></linearGradient></defs><path d="${path}" fill="url(#ag)" opacity="0.4"/></svg>`;
}

/**
 * Create the analysis panel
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
  let selectedSegment: { startIndex: number; endIndex: number } | null = null;
  let selectedTurnpointIndex: number | null = null;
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
      selectedTurnpointIndex = index;
      options.onTurnpointClick?.(index);
    },
    onMapClickModeRequest: (enabled) => {
      options.onMapClickModeRequest?.(enabled);
    },
  });

  /**
   * Format a time as HH:MM (24h, local timezone to match event list)
   */
  function formatTimeShort(date: Date): string {
    const h = date.getHours().toString().padStart(2, '0');
    const m = date.getMinutes().toString().padStart(2, '0');
    return `${h}:${m}`;
  }

  /**
   * Render Y-axis (altitude) labels with tick marks
   */
  function renderYAxisLabels(minAlt: number, maxAlt: number): void {
    sparklineYAxis.replaceChildren();
    const range = maxAlt - minAlt;
    if (range <= 0) return;

    // Pick 2-3 nice round values between min and max
    const niceStep = niceAxisStep(range, 3);
    const firstTick = Math.ceil(minAlt / niceStep) * niceStep;

    for (let val = firstTick; val <= maxAlt; val += niceStep) {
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
   * Render X-axis (time) labels with tick marks
   */
  function renderXAxisLabels(timestamps: Date[]): void {
    sparklineXAxis.replaceChildren();
    if (timestamps.length < 2) return;

    const startMs = timestamps[0].getTime();
    const endMs = timestamps[timestamps.length - 1].getTime();
    const durationMs = endMs - startMs;
    if (durationMs <= 0) return;

    // Pick ~3-5 evenly-spaced time ticks at nice intervals
    const durationMin = durationMs / 60000;
    const stepMin = niceTimeStep(durationMin, 4);
    const stepMs = stepMin * 60000;

    // Snap first tick to next multiple of stepMin from start (local timezone)
    const startMinOfDay = timestamps[0].getHours() * 60 + timestamps[0].getMinutes();
    const firstTickMin = Math.ceil(startMinOfDay / stepMin) * stepMin;
    const firstTickMs = timestamps[0].getTime() - startMinOfDay * 60000 + firstTickMin * 60000;

    for (let tickMs = firstTickMs; tickMs <= endMs; tickMs += stepMs) {
      if (tickMs < startMs) continue;
      const pct = ((tickMs - startMs) / durationMs) * 100;
      const label = document.createElement('div');
      label.style.cssText = `position: absolute; left: ${pct}%; top: 0; transform: translateX(-50%); font-size: 11px; line-height: 1; color: var(--color-muted-foreground); display: flex; flex-direction: column; align-items: center;`;
      const tickDate = new Date(tickMs);
      renderInto(label, html`<span style="width: 1px; height: 4px; background: var(--color-muted-foreground); display: block;"></span><span>${formatTimeShort(tickDate)}</span>`);
      sparklineXAxis.appendChild(label);
    }
  }

  /**
   * Compute a nice round step for altitude axis given range and desired ~count ticks
   */
  function niceAxisStep(range: number, targetTicks: number): number {
    const rough = range / targetTicks;
    // Convert to current altitude unit for nice rounding, then back
    const fv = formatAltitude(rough);
    const unitValue = fv.value;
    const magnitude = Math.pow(10, Math.floor(Math.log10(unitValue)));
    const residual = unitValue / magnitude;
    let nice: number;
    if (residual <= 1.5) nice = 1;
    else if (residual <= 3.5) nice = 2;
    else if (residual <= 7.5) nice = 5;
    else nice = 10;
    const niceUnitValue = nice * magnitude;
    // Convert back to meters: niceUnitValue / fv.value * rough
    return (niceUnitValue / unitValue) * rough;
  }

  /**
   * Compute a nice time step in minutes for ~targetTicks ticks
   */
  function niceTimeStep(durationMinutes: number, targetTicks: number): number {
    const rough = durationMinutes / targetTicks;
    const steps = [5, 10, 15, 20, 30, 60, 120, 180, 240];
    for (const s of steps) {
      if (s >= rough) return s;
    }
    return 240;
  }

  /**
   * Apply altitude sparkline into the dedicated sparkline container
   */
  function applySparklineBackground(altitudes: number[], timestamps?: Date[]): void {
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
   * Get the fix index for an event (segment start or point fixIndex)
   */
  function getEventFixIndex(event: FlightEvent): number | null {
    if (event.segment) return event.segment.startIndex;
    const details = event.details as FixIndexDetails | undefined;
    return details?.fixIndex ?? null;
  }

  /**
   * Update the sparkline with a vertical marker line at the given fix index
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
   * Switch to a tab (unified tab system)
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
   * Hide the panel
   */
  function hidePanel(): void {
    isPanelHidden = true;
    options.onHide?.();
  }

  /**
   * Show the panel
   */
  function showPanel(): void {
    isPanelHidden = false;
    options.onShow?.();
  }

  /**
   * Event types to hide from the event list (raw crossings are
   * superseded by the scored reaching events).
   */
  const hiddenEventTypes: Set<FlightEventType> = new Set([
    'turnpoint_entry',
    'turnpoint_exit',
    'start_crossing',
    'goal_crossing',
    'circle_complete',
  ]);

  /**
   * Update filtered events
   */
  function updateFilteredEvents(): void {
    filteredEvents = allEvents.filter(e => !hiddenEventTypes.has(e.type));
  }

  /**
   * Main render function for track panel
   */
  function renderTrack(): void {
    if (currentTab === 'glides') {
      renderGlides();
    } else if (currentTab === 'climbs') {
      renderClimbs();
    } else if (currentTab === 'sinks') {
      renderSinks();
    } else {
      renderEvents();
    }
  }

  /**
   * Render the event list
   */
  function renderEvents(): void {
    if (filteredEvents.length === 0) {
      renderInto(listContainer, html`
        <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
          ${allEvents.length === 0 ? 'Load an IGC file to see events' : 'No events in current view'}
        </div>
      `);
      eventCountEl.textContent = `${allEvents.length} events`;
      return;
    }

    eventCountEl.textContent = `${filteredEvents.length} of ${allEvents.length} events`;

    const items = filteredEvents.map((event) => {
      const style = getEventStyle(event.type);
      return html`
        <button class="event-item" data-event-id=${event.id}>
          <span class="event-icon" style="color: ${style.color}">
            ${getEventIcon(event.type)}
          </span>
          <div class="event-content">
            <span class="event-type">${getEventTypeLabel(event.type)}</span>
            <span class="event-desc">${event.description}</span>
            <span class="event-meta">
              ${formatTime(event.time)} | ${formatAltitude(event.altitude).withUnit}
            </span>
          </div>
        </button>
      `;
    });
    renderInto(listContainer, html`<div class="space-y-1">${items}</div>`);

    // Add click handlers
    listContainer.querySelectorAll('.event-item').forEach(item => {
      item.addEventListener('click', () => {
        const eventId = item.getAttribute('data-event-id');
        const event = allEvents.find(e => e.id === eventId);
        if (event) {
          onEventClick(event);
          selectedSegment = event.segment || null;
          updateSparklineMarker(getEventFixIndex(event));
          listContainer.querySelectorAll('.event-item').forEach(el => el.classList.remove('selected'));
          item.classList.add('selected');
        }
      });
    });

    // Restore selection
    if (selectedSegment) {
      const matchingEvent = filteredEvents.find(e =>
        e.segment?.startIndex === selectedSegment!.startIndex &&
        e.segment?.endIndex === selectedSegment!.endIndex
      );
      if (matchingEvent) {
        const item = listContainer.querySelector(`[data-event-id="${matchingEvent.id}"]`);
        if (item) {
          item.classList.add('selected');
          item.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
      }
    }
  }

  /**
   * Generic renderer for segment lists (glides, climbs, sinks).
   * Handles empty state, click handlers, and selection restore.
   */
  function renderSegmentList<T extends { id: string; sourceEvent: FlightEvent; segment: { startIndex: number; endIndex: number } }>(opts: {
    items: T[];
    itemClass: string;
    dataAttr: string;
    emptyLabel: string;
    countLabel: string;
    sortDescription: string;
    renderItem: (item: T, index: number) => TemplateResult;
  }): void {
    if (opts.items.length === 0) {
      renderInto(listContainer, html`
        <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
          ${allEvents.length === 0 ? `Load an IGC file to see ${opts.countLabel}` : opts.emptyLabel}
        </div>
      `);
      eventCountEl.textContent = `0 ${opts.countLabel}`;
      return;
    }

    eventCountEl.textContent = `${opts.items.length} ${opts.countLabel}`;

    renderInto(listContainer, html`<div class="space-y-2">
      <div class="text-xs text-muted-foreground px-1 pb-2">${opts.sortDescription}</div>
      ${opts.items.map((item, i) => opts.renderItem(item, i))}
    </div>`);

    // Add click handlers
    listContainer.querySelectorAll(`.${opts.itemClass}`).forEach(el => {
      el.addEventListener('click', () => {
        const id = el.getAttribute(opts.dataAttr);
        const item = opts.items.find(it => it.id === id);
        if (item) {
          onEventClick(item.sourceEvent);
          selectedSegment = item.segment;
          updateSparklineMarker(item.segment.startIndex);
          listContainer.querySelectorAll(`.${opts.itemClass}`).forEach(e => e.classList.remove('selected'));
          el.classList.add('selected');
        }
      });
    });

    // Restore selection
    if (selectedSegment) {
      const match = opts.items.find(it =>
        it.segment.startIndex === selectedSegment!.startIndex &&
        it.segment.endIndex === selectedSegment!.endIndex
      );
      if (match) {
        const el = listContainer.querySelector(`[${opts.dataAttr}="${match.id}"]`);
        if (el) {
          el.classList.add('selected');
          el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
      }
    }
  }

  function renderGlides(): void {
    renderSegmentList({
      items: segments.glides,
      itemClass: 'glide-item',
      dataAttr: 'data-glide-id',
      emptyLabel: 'No glides detected',
      countLabel: 'glides',
      sortDescription: 'Sorted by distance (longest first)',
      renderItem: (glide, i) => {
        const distanceStr = formatDistance(glide.distance).withUnit;
        const speedStr = formatSpeed(glide.averageSpeed).withUnit;
        const glideRatioStr = glide.glideRatio !== undefined && glide.glideRatio > 0 ? glide.glideRatio.toFixed(1) : '∞';
        const altLostStr = formatAltitude(glide.altitudeLost).withUnit;
        const startAltStr = formatAltitude(glide.startAltitude).withUnit;
        const endAltStr = formatAltitude(glide.endAltitude).withUnit;
        return html`
          <button class="glide-item" data-glide-id=${glide.id}>
            <div class="glide-rank">#${i + 1}</div>
            <div class="glide-details">
              <div class="glide-primary">
                <span class="glide-distance">${distanceStr}</span>
                <span class="glide-time">${formatTime(glide.startTime)} → ${formatTime(glide.endTime)}</span>
              </div>
              <div class="glide-stats">
                <span class="glide-stat" title="Glide Ratio"><strong>L/D</strong> ${glideRatioStr}:1</span>
                <span class="glide-stat" title="Speed"><strong>Spd</strong> ${speedStr}</span>
                <span class="glide-stat" title="Altitude Lost"><strong>Alt</strong> -${altLostStr}</span>
                <span class="glide-stat" title="Duration"><strong>Dur</strong> ${formatDuration(glide.duration)}</span>
              </div>
              <div class="glide-altitudes">${startAltStr} → ${endAltStr}</div>
            </div>
          </button>
        `;
      },
    });
  }

  function renderClimbs(): void {
    renderSegmentList({
      items: segments.climbs,
      itemClass: 'climb-item',
      dataAttr: 'data-climb-id',
      emptyLabel: 'No thermals detected',
      countLabel: 'climbs',
      sortDescription: 'Sorted by altitude gain (highest first)',
      renderItem: (climb, i) => {
        const altGainStr = formatAltitude(climb.altitudeGain).withUnit;
        const climbRateStr = formatClimbRate(climb.avgClimbRate).withUnit;
        const startAltStr = formatAltitude(climb.startAltitude).withUnit;
        const endAltStr = formatAltitude(climb.endAltitude).withUnit;
        return html`
          <button class="climb-item" data-climb-id=${climb.id}>
            <div class="climb-rank">#${i + 1}</div>
            <div class="climb-details">
              <div class="climb-primary">
                <span class="climb-gain">+${altGainStr}</span>
                <span class="climb-time">${formatTime(climb.startTime)} → ${formatTime(climb.endTime)}</span>
              </div>
              <div class="climb-stats">
                <span class="climb-stat" title="Average Climb Rate"><strong>Avg</strong> ${climbRateStr}</span>
                <span class="climb-stat" title="Duration"><strong>Dur</strong> ${formatDuration(climb.duration)}</span>
              </div>
              <div class="climb-altitudes">${startAltStr} → ${endAltStr}</div>
            </div>
          </button>
        `;
      },
    });
  }

  function renderSinks(): void {
    renderSegmentList({
      items: sinksFromGlides(segments.glides, config.getThresholds().glide.maxGlideRatioForSink),
      itemClass: 'sink-item',
      dataAttr: 'data-sink-id',
      emptyLabel: 'No descents detected',
      countLabel: 'sinks',
      sortDescription: `Glides with L/D \u2264 ${config.getThresholds().glide.maxGlideRatioForSink}:1, sorted by altitude lost`,
      renderItem: (sink, i) => {
        const distanceStr = formatDistance(sink.distance).withUnit;
        const speedStr = formatSpeed(sink.averageSpeed).withUnit;
        const glideRatioStr = sink.glideRatio > 0 ? sink.glideRatio.toFixed(1) : '0';
        const altLostStr = formatAltitude(sink.altitudeLost).withUnit;
        const sinkRateStr = formatClimbRate(-sink.avgSinkRate).withUnit;
        const startAltStr = formatAltitude(sink.startAltitude).withUnit;
        const endAltStr = formatAltitude(sink.endAltitude).withUnit;
        return html`
          <button class="sink-item" data-sink-id=${sink.id}>
            <div class="sink-rank">#${i + 1}</div>
            <div class="sink-details">
              <div class="sink-primary">
                <span class="sink-drop">-${altLostStr}</span>
                <span class="sink-time">${formatTime(sink.startTime)} → ${formatTime(sink.endTime)}</span>
              </div>
              <div class="sink-stats">
                <span class="sink-stat" title="Glide Ratio"><strong>L/D</strong> ${glideRatioStr}:1</span>
                <span class="sink-stat" title="Average Sink Rate"><strong>Avg</strong> ${sinkRateStr}</span>
                <span class="sink-stat" title="Distance"><strong>Dist</strong> ${distanceStr}</span>
                <span class="sink-stat" title="Speed"><strong>Spd</strong> ${speedStr}</span>
                <span class="sink-stat" title="Duration"><strong>Dur</strong> ${formatDuration(sink.duration)}</span>
              </div>
              <div class="sink-altitudes">${startAltStr} → ${endAltStr}</div>
            </div>
          </button>
        `;
      },
    });
  }

  /**
   * Format seconds as HH:MM:SS
   */
  function formatHMS(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  /**
   * Get human-readable label for a turnpoint by task index
   */
  function getTurnpointLabel(taskIndex: number): string {
    if (!currentTask) return `TP${taskIndex + 1}`;
    const tp = currentTask.turnpoints[taskIndex];
    if (!tp) return `TP${taskIndex + 1}`;
    if (tp.type === 'SSS') return 'SSS';
    if (tp.type === 'ESS') return 'ESS';
    if (tp.type === 'TAKEOFF') return 'Takeoff';
    // Last turnpoint is implicitly the goal
    if (taskIndex === currentTask.turnpoints.length - 1) return 'Goal';
    return `TP${taskIndex + 1}`;
  }

  /**
   * Render the Score panel content
   */
  function renderScore(): void {
    if (!currentScore || !currentTask) {
      eventCountEl.textContent = 'No score';
      renderInto(scorePanelContent, html`
        <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
          Load a task and track to see scoring
        </div>
      `);
      return;
    }

    const result = currentScore;
    eventCountEl.textContent = result.madeGoal ? 'Goal' : result.sequence.length > 0 ? `${result.sequence.length} TPs reached` : 'Not started';

    const out: TemplateResult[] = [];

    // A. Status banner
    if (result.madeGoal) {
      out.push(html`<div class="rounded-lg bg-success/15 px-3 py-2 text-sm font-medium text-positive">Goal</div>`);
    } else if (result.sequence.length > 0) {
      const lastTP = result.sequence[result.sequence.length - 1];
      const tpName = currentTask.turnpoints[lastTP.taskIndex]?.waypoint.name || getTurnpointLabel(lastTP.taskIndex);
      out.push(html`<div class="rounded-lg bg-warning/15 px-3 py-2 text-sm font-medium text-caution">${getTurnpointLabel(lastTP.taskIndex)} reached &ndash; ${tpName}</div>`);
    } else {
      out.push(html`<div class="rounded-lg bg-muted px-3 py-2 text-sm font-medium text-muted-foreground">Not started</div>`);
    }

    // A2. Task-setup fallbacks — explain scoring decisions made because the
    // task is missing its SSS/ESS turnpoint types.
    const fallbackNotes: string[] = [];
    if (result.startFallback === 'track_start') {
      fallbackNotes.push('No Start (SSS) turnpoint in this task — the track began outside the first turnpoint, so scoring starts at the first fix.');
    } else if (result.startFallback === 'first_turnpoint') {
      fallbackNotes.push('No Start (SSS) turnpoint in this task — the first turnpoint is treated as the start.');
    }
    if (result.essFallback) {
      fallbackNotes.push('No ESS turnpoint in this task — the speed section ends at the last turnpoint (goal).');
    }
    if (fallbackNotes.length > 0) {
      out.push(html`<div class="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 space-y-0.5">${
        fallbackNotes.map(n => html`<div class="text-xs text-caution">&#9888; ${n}</div>`)
      }</div>`);
    }

    // B. Distance bar
    // For non-goal pilots, show completed leg distance (sum of completed legs)
    // rather than the CIVL GAP flownDistance which can be misleading
    const completedLegs = result.legs.filter(l => l.completed);
    const completedLegDistance = completedLegs.reduce((sum, l) => sum + l.distance, 0);
    const displayDistance = result.madeGoal ? result.taskDistance : completedLegDistance;
    const flownStr = formatDistance(displayDistance).withUnit;
    const taskStr = formatDistance(result.taskDistance).withUnit;
    const pct = result.taskDistance > 0 ? Math.min(100, (displayDistance / result.taskDistance) * 100) : 0;

    out.push(html`
      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="flex items-baseline justify-between text-sm">
          <span>${flownStr} / ${taskStr}</span>
          <span class="font-medium">${pct.toFixed(0)}%</span>
        </div>
        <div class="mt-1.5 h-2 rounded-full bg-muted overflow-hidden">
          <div class="h-full rounded-full bg-primary transition-all" style="width: ${pct.toFixed(1)}%"></div>
        </div>
        <div class="text-xs text-muted-foreground mt-1">${completedLegs.length} of ${result.legs.length} legs completed</div>
      </div>
    `);

    // C. Speed section
    if (result.speedSectionTime !== null) {
      out.push(html`
        <div class="rounded-lg border border-border bg-muted/30 p-3">
          <div class="text-xs text-muted-foreground mb-1">Speed section</div>
          <div class="text-sm font-medium">${formatHMS(result.speedSectionTime)}</div>
        </div>
      `);
    }

    // D. Legs
    const tpWithLabel = (name: string | undefined, label: string) =>
      name ? html`${name} <span class="text-xs text-muted-foreground">(${label})</span>` : label;
    const legRows = result.legs.map((leg) => {
      const fromName = tpWithLabel(currentTask!.turnpoints[leg.fromTaskIndex]?.waypoint.name, getTurnpointLabel(leg.fromTaskIndex));
      const toName = tpWithLabel(currentTask!.turnpoints[leg.toTaskIndex]?.waypoint.name, getTurnpointLabel(leg.toTaskIndex));
      const legDist = formatDistance(leg.distance).withUnit;
      const icon = leg.completed
        ? html`<span class="text-positive">&#10003;</span>`
        : html`<span class="text-muted-foreground">&#10007;</span>`;
      return html`
        <div class="flex items-center justify-between py-1 text-sm">
          <span>${fromName} &rarr; ${toName}</span>
          <span class="flex items-center gap-2"><span class="text-muted-foreground">${legDist}</span>${icon}</span>
        </div>
      `;
    });
    out.push(html`<div class="rounded-lg border border-border bg-muted/30 p-3">
      <div class="text-xs text-muted-foreground mb-2">Legs</div>
      ${legRows}
    </div>`);

    // E. Sequence (reachings)
    if (result.sequence.length > 0) {
      const reachingRows = result.sequence.map((reaching) => {
        const tp = currentTask!.turnpoints[reaching.taskIndex];
        const tpLabel = getTurnpointLabel(reaching.taskIndex);
        const tpName = tp?.waypoint.name || tpLabel;
        const timeStr = formatTime(reaching.time);
        const altStr = formatAltitude(reaching.altitude).withUnit;

        let reasonStr = '';
        if (reaching.selectionReason === 'last_before_next' && reaching.candidateCount > 1) {
          reasonStr = `Last of ${reaching.candidateCount} crossings`;
        } else if (reaching.selectionReason === 'last_before_next') {
          reasonStr = 'Start';
        } else if (reaching.selectionReason === 'first_after_gate' && reaching.candidateCount > 1) {
          reasonStr = `First crossing after the start gate, of ${reaching.candidateCount}`;
        } else if (reaching.selectionReason === 'first_after_gate') {
          reasonStr = 'Start';
        } else if (reaching.selectionReason === 'first_after_previous' && reaching.candidateCount > 1) {
          reasonStr = `First of ${reaching.candidateCount} crossings`;
        } else if (reaching.selectionReason === 'first_crossing' && reaching.candidateCount > 1) {
          reasonStr = `First of ${reaching.candidateCount} crossings`;
        } else if (reaching.selectionReason === 'already_inside') {
          reasonStr = 'Already inside when the previous turnpoint was reached';
        } else if (reaching.selectionReason === 'already_outside') {
          reasonStr = 'Already outside the exit cylinder when the previous turnpoint was reached';
        } else if (reaching.selectionReason === 'track_start') {
          reasonStr = 'Track began outside the start cylinder — measured from first fix';
        }

        return html`
          <button class="score-reaching-item w-full text-left py-1.5 cursor-pointer hover:bg-muted/50 rounded transition-colors" data-reaching-idx=${reaching.taskIndex} data-lat=${reaching.latitude} data-lon=${reaching.longitude} data-alt=${reaching.altitude} data-time=${reaching.time.getTime()}>
            <div class="flex items-baseline gap-2 text-sm">
              <span class="shrink-0 text-muted-foreground">${timeStr}</span>
              <span class="font-medium">${tpLabel}</span>
              <span class="truncate text-muted-foreground">${tpName}</span>
              <span class="ml-auto shrink-0 text-muted-foreground">${altStr}</span>
            </div>
            ${reasonStr ? html`<div class="text-xs text-muted-foreground mt-0.5 pl-[4.5rem]">${reasonStr}</div>` : nothing}
          </button>
        `;
      });
      out.push(html`<div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-2">Sequence</div>
        ${reachingRows}
      </div>`);
    }

    // F. Best progress (non-goal only)
    if (!result.madeGoal && result.bestProgress) {
      const distToGoalStr = formatDistance(result.bestProgress.distanceToGoal).withUnit;
      const creditStr = formatDistance(result.flownDistance).withUnit;
      const timeStr = formatTime(result.bestProgress.time);
      out.push(html`
        <button class="score-best-progress w-full rounded-lg border border-border bg-muted/30 p-3 text-left cursor-pointer hover:bg-muted/50 transition-colors" data-lat=${result.bestProgress.latitude} data-lon=${result.bestProgress.longitude} data-time=${result.bestProgress.time.getTime()}>
          <div class="text-xs text-muted-foreground mb-1">Best progress</div>
          <div class="text-sm">${distToGoalStr} from goal at ${timeStr}</div>
          <div class="text-xs text-muted-foreground mt-1">Distance credit: ${creditStr}</div>
        </button>
      `);
    }

    renderInto(scorePanelContent, html`<div class="space-y-3">${out}</div>`);

    // Click handlers for reachings
    scorePanelContent.querySelectorAll('.score-reaching-item').forEach(item => {
      item.addEventListener('click', () => {
        const lat = parseFloat(item.getAttribute('data-lat') || '0');
        const lon = parseFloat(item.getAttribute('data-lon') || '0');
        const alt = parseFloat(item.getAttribute('data-alt') || '0');
        const time = new Date(parseInt(item.getAttribute('data-time') || '0', 10));
        const idx = parseInt(item.getAttribute('data-reaching-idx') || '0', 10);
        const syntheticEvent: FlightEvent = {
          id: `score-reaching-${idx}`,
          type: 'turnpoint_reaching',
          time,
          latitude: lat,
          longitude: lon,
          altitude: alt,
          description: '',
        };
        onEventClick(syntheticEvent);
      });
    });

    // Click handler for best progress
    const bpEl = scorePanelContent.querySelector('.score-best-progress');
    if (bpEl && result.bestProgress) {
      bpEl.addEventListener('click', () => {
        const bp = result.bestProgress!;
        const syntheticEvent: FlightEvent = {
          id: 'score-best-progress',
          type: 'max_altitude',
          time: bp.time,
          latitude: bp.latitude,
          longitude: bp.longitude,
          altitude: 0,
          description: '',
        };
        onEventClick(syntheticEvent);
      });
    }
  }

  /**
   * Render task turnpoints list (delegates to task editor)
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
   * Find the nearest segment-based event to a fix index from a list of candidates.
   * Checks containment first, then finds the closest segment start/end.
   */
  function findNearestSegmentEvent(fixIndex: number, candidates: { segment: { startIndex: number; endIndex: number }; sourceEvent: FlightEvent }[]): FlightEvent | null {
    if (candidates.length === 0) return null;

    // First check if fixIndex falls inside any segment
    for (const c of candidates) {
      if (fixIndex >= c.segment.startIndex && fixIndex <= c.segment.endIndex) {
        return c.sourceEvent;
      }
    }

    // Otherwise find the segment whose start or end is closest
    let best: FlightEvent | null = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      const distToStart = Math.abs(fixIndex - c.segment.startIndex);
      const distToEnd = Math.abs(fixIndex - c.segment.endIndex);
      const dist = Math.min(distToStart, distToEnd);
      if (dist < bestDist) {
        bestDist = dist;
        best = c.sourceEvent;
      }
    }
    return best;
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
   * Internal implementation of selectByFixIndex, used by the public method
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

  /**
   * Render the competition score tab (multi-track mode): a competition
   * task's published scores, or the score of a sample or the reader's own
   * files, as a GAP breakdown or an open-distance table.
   */
  function renderCompetitionScore(): void {
    const view = currentFieldScore;
    if (!view) {
      eventCountEl.textContent = 'No competition score';
      renderInto(compScorePanelContent, html`
        <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
          Load multiple tracks and a task to see competition scores
        </div>
      `);
      return;
    }

    if (view.mode === 'published') {
      renderPublishedScore(view.field, view.pilotHref);
    } else if (view.mode === 'local') {
      // Branch on the result's own discriminant, not the comp record — a GAP
      // renderer pointed at an open-distance result would print validity and
      // parameters the result does not have.
      if (view.result.format === 'open-distance') {
        renderOpenDistanceScore(view.result);
      } else {
        renderGapCompetitionScore(view.result);
      }
    } else {
      renderNoPublishedScore(view.mode, view.tracks);
    }
  }

  /**
   * Wire the select-all + per-pilot checkboxes of a rendered score table.
   * Shared by every renderer; all emit the same `.comp-select-all` /
   * `.comp-pilot-cb` controls. `allKeys` is every track the table lists, by
   * `LoadedTrack.filename`: a pilot is selected by their track, never by
   * their name, which two pilots can share.
   */
  function wirePilotSelection(allKeys: string[]): void {
    compScorePanelContent.querySelectorAll<HTMLInputElement>('.comp-select-all').forEach(selectAllCb => {
      selectAllCb.addEventListener('change', () => {
        if (selectAllCb.checked) {
          selectedPilots = null; // all selected
        } else {
          selectedPilots = new Set(); // none selected
        }
        renderCompetitionScore();
        options.onPilotSelectionChanged?.(selectedPilots);
      });
    });

    compScorePanelContent.querySelectorAll('.comp-pilot-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const input = cb as HTMLInputElement;
        const pilot = input.dataset.pilot!;

        if (selectedPilots === null) {
          // Transitioning from "all selected" to individual selection:
          // populate the set with everyone, then toggle this one off
          selectedPilots = new Set(allKeys);
          selectedPilots.delete(pilot);
        } else if (input.checked) {
          selectedPilots.add(pilot);
          // If all are now checked, go back to null (= all selected)
          if (selectedPilots.size === allKeys.length) {
            selectedPilots = null;
          }
        } else {
          selectedPilots.delete(pilot);
        }

        renderCompetitionScore();
        options.onPilotSelectionChanged?.(selectedPilots);
      });
    });
  }

  // ── Whole-field score tables ──

  /** A link into the GAP scoring page, for a term a reader may not know. */
  const docLink = (anchor: string, text: string): TemplateResult =>
    html`<a href="/scoring-gap.html#${anchor}" target="_blank" rel="noopener noreferrer" class="touch-target underline decoration-dotted hover:text-foreground">${text}</a>`;
  const pct1 = (n: number): string => `${(n * 100).toFixed(1)}%`;
  const wPct = (n: number): string => `${Math.round(n * 100)}%`;
  /** A points figure, or a dash where a stored score does not carry one. */
  const pts = (n: unknown): string => (typeof n === 'number' && isFinite(n) ? n.toFixed(1) : '—');

  /** The way out of the table for a reader who does not know GAP. */
  const gapHelpRow = html`<div class="flex justify-end gap-3"><a href="/scoring-gap.html" target="_blank" rel="noopener noreferrer" class="touch-target flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>How GAP works</a></div>`;

  /**
   * The numbers above a GAP table: the parameters in effect, the validity
   * factors, the available points and the field's stats. One shape for a
   * score computed here and for a published class, so the two read alike.
   * A published score stored before a field existed does not carry it:
   * `params`, `weights` and `stats` are then null, and what needs them is
   * left out rather than guessed.
   */
  interface GapSummary {
    params: GAPParameters | null;
    validity: { launch: number; distance: number; time: number; task: number; stopped?: number };
    available: { distance: number; time: number; leading: number; arrival: number; total: number };
    weights: { distance: number; time: number; leading: number; arrival: number } | null;
    stats: {
      numPresent: number;
      numFlying: number;
      numInGoal: number;
      numReachedESS: number;
      goalRatio: number;
      taskDistance: number;
      bestDistance: number;
      bestTime: number | null;
    } | null;
    /** Scored here, from tracklogs only: "Pilots" then counts tracklogs. */
    fromTracklogs: boolean;
  }

  function gapSummaryBoxes(summary: GapSummary): TemplateResult {
    const { params, validity, available, weights, stats } = summary;
    const hg = params?.scoring === 'HG';

    // Scoring configuration in effect (so scores are reproducible). Scored
    // under FAI S7F 2026 — nominal launch/goal and the formula generations
    // are fixed by that edition, so only the real knobs are listed.
    const configBox = params ? html`
      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-1">${docLink('what-is-gap', 'Scoring configuration')} — FAI S7F 2026</div>
        <div class="flex gap-x-3 gap-y-1 text-sm flex-wrap">
          <span>Sport: ${params.scoring}</span>
          <span title="Nominal distance">Nom dist: ${formatDistance(params.nominalDistance).withUnit}</span>
          <span title="Nominal task time">Nom time: ${Math.round(params.nominalTime / 60)} min</span>
          <span>Min dist: ${formatDistance(params.minimumDistance).withUnit}</span>
          <span>${docLink('leading-points', 'Leading')}: ${params.useLeading ? `on (ratio ${Math.round(resolveLeadingTimeRatio(params) * 100)}%)` : 'off'}</span>
          ${hg ? html`<span>${docLink('arrival-points', 'Arrival')}: ${params.useArrival ? 'on' : 'off'}</span>` : nothing}
          <span title="Where scored distance begins (take-off vs start cylinder)">${docLink('distance-origin', 'Dist origin')}: ${params.distanceOrigin}</span>
          ${hg ? html`<span>${docLink('distance-difficulty', 'Difficulty')}: ${params.useDistanceDifficulty ? 'on' : 'off'}</span>` : nothing}
        </div>
      </div>
    ` : nothing;

    // Task validity (with the inputs that drive each component as tooltips)
    const launchTitle = stats ? `Pilots flying ${stats.numFlying} of ${stats.numPresent} present; nominal launch 96%` : nothing;
    const distTitle = stats && params ? `Best distance ${formatDistance(stats.bestDistance).withUnit} vs nominal ${formatDistance(params.nominalDistance).withUnit}` : nothing;
    const timeTitle = stats && params ? `Best time ${stats.bestTime ? formatHMS(stats.bestTime) : '—'} vs nominal ${Math.round(params.nominalTime / 60)} min` : nothing;
    const stopped = typeof validity.stopped === 'number';
    const validityBox = html`
      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-1">${docLink('task-validity', 'Task Validity')}</div>
        <div class="flex gap-3 text-sm flex-wrap">
          <span title=${launchTitle}>Launch: ${pct1(validity.launch)}</span>
          <span title=${distTitle}>Dist: ${pct1(validity.distance)}</span>
          <span title=${timeTitle}>Time: ${pct1(validity.time)}</span>
          ${stopped ? html`<span>Stopped: ${pct1(validity.stopped!)}</span>` : nothing}
          <span class="font-medium" title=${stopped ? 'Launch × Distance × Time × Stopped' : 'Launch × Distance × Time'}>Task: ${pct1(validity.task)}</span>
        </div>
      </div>
    `;

    // Available points + the weight fraction that produced each
    const offer = (label: string, points: number, weight: number | undefined): TemplateResult =>
      weight === undefined
        ? html`<span>${label}: ${points.toFixed(0)}</span>`
        : html`<span title="${label} weight ${wPct(weight)}">${label}: ${points.toFixed(0)} <span class="text-muted-foreground">(${wPct(weight)})</span></span>`;
    const pointsBox = html`
      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-1">${docLink('scoring-components', `Available Points (${available.total.toFixed(0)})`)}</div>
        <div class="flex gap-3 text-sm flex-wrap">
          ${offer('Distance', available.distance, weights?.distance)}
          ${offer('Time', available.time, weights?.time)}
          ${offer('Leading', available.leading, weights?.leading)}
          ${hg ? offer('Arrival', available.arrival, weights?.arrival) : nothing}
        </div>
        ${
          // FAI S7F §11 (HG): nobody reached ESS, so the time and arrival
          // offers are zero and nothing replaces them — say why, or the row
          // above visibly fails to add up to the total.
          hg && stats?.numReachedESS === 0 && available.total > 0
            ? html`<div class="text-xs text-muted-foreground mt-1">Nobody reached ESS, so no time or arrival points were available (FAI S7F §12) — only ${(available.distance + available.leading).toFixed(0)} points could be won.</div>`
            : nothing
        }
      </div>
    `;

    // Stats
    const absent = stats ? stats.numPresent !== stats.numFlying : false;
    const statsBox = stats ? html`
      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-1">Stats</div>
        <div class="flex gap-3 text-sm flex-wrap">
          <span title=${summary.fromTracklogs ? `Pilots with a tracklog${absent ? ` (of ${stats.numPresent} present)` : ''}` : nothing}>Pilots: ${stats.numFlying}${absent ? ` / ${stats.numPresent}` : ''}</span>
          <span>In goal: ${stats.numInGoal}</span>
          <span>ESS: ${stats.numReachedESS}</span>
          <span title="Pilots in goal ÷ pilots flying (drives the point weights)">Goal ratio: ${pct1(stats.goalRatio)}</span>
          <span title="Optimized task distance">Task dist: ${formatDistance(stats.taskDistance).withUnit}</span>
          <span>Best dist: ${formatDistance(stats.bestDistance).withUnit}</span>
          ${stats.bestTime ? html`<span>Best time: ${formatHMS(stats.bestTime)}</span>` : nothing}
        </div>
      </div>
    ` : nothing;

    return html`${configBox}${validityBox}${pointsBox}${statsBox}`;
  }

  // The three sticky cells every score table starts with: the tick that
  // shows a pilot's track on the map, their rank, and their name.
  const STICKY_TICK = 'px-2 py-1.5 sticky left-0 z-10';
  const STICKY_RANK = 'px-2 py-1.5 text-right font-medium sticky left-[28px] z-10';
  const STICKY_NAME = 'px-2 py-1.5 sticky left-[52px] z-10 after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border';

  /** The tick for a pilot's track. A pilot scored without a track here (a
   *  manual flight) has nothing to show on the map, so gets an empty cell. */
  const tickCell = (trackKey: string | null, pilotName: string): TemplateResult =>
    html`<td class="${STICKY_TICK} bg-background">${trackKey === null
      ? nothing
      : html`<label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-pilot-cb accent-primary" aria-label="Show ${pilotName}" data-pilot=${trackKey} ?checked=${isPilotShown(trackKey)}></label>`}</td>`;
  const tickHead = (): TemplateResult =>
    html`<th class="${STICKY_TICK} text-left font-medium bg-muted/50"><label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-select-all accent-primary" aria-label="Show all pilots" ?checked=${selectedPilots === null}></label></th>`;
  const isPilotShown = (trackKey: string | null): boolean =>
    trackKey === null || selectedPilots === null || selectedPilots.has(trackKey);
  const rowClass = (trackKey: string | null): string =>
    `border-t border-border hover:bg-muted/30${isPilotShown(trackKey) ? '' : ' opacity-40'}`;

  /**
   * Render a competition task's published scores: one table for each class,
   * as the scores page has them, then the pilots the scores do not name.
   * Nothing here is computed from a track except what is a fact of the track
   * (how far it flew along its path, and for how long).
   */
  function renderPublishedScore(
    field: PublishedField,
    pilotHref: (compPilotId: string, pilotName: string) => string,
  ): void {
    const openDistance = field.format === 'open_distance';
    const rows = field.classes.flatMap(cls => cls.rows);
    const showClassName = field.classes.length > 1;

    if (openDistance) {
      const best = rows.reduce((max, r) => Math.max(max, r.entry.total_score), 0);
      eventCountEl.textContent = `${rows.length} pilots · best ${formatDistance(best).withUnit}`;
    } else {
      eventCountEl.textContent = `${rows.length} pilots · ${rows.filter(r => r.entry.made_goal).length} in goal`;
    }

    /** A pilot's name: the way to their report card, which explains the score. */
    const nameCell = (row: PublishedRow, extra: TemplateResult | typeof nothing = nothing): TemplateResult => {
      const { entry } = row;
      const name = typeof entry.pilot_name === 'string' ? entry.pilot_name : '';
      const excluded = entry.track_excluded
        ? html` <span class="rounded bg-destructive/10 px-1 text-xs text-danger dark:bg-destructive/20" title=${entry.track_excluded.reasons.join('; ')}>Excluded</span>`
        : nothing;
      return html`<td class="${STICKY_NAME} truncate max-w-[160px] bg-background" title=${name}><a href=${pilotHref(entry.comp_pilot_id, name)} class="touch-target underline decoration-dotted hover:text-foreground">${name}</a>${extra}${excluded}</td>`;
    };
    const rankCell = (rank: number | null): TemplateResult =>
      html`<td class="${STICKY_RANK} tabular-nums bg-background">${rank ?? '—'}</td>`;
    const heading = (cls: PublishedClass): TemplateResult | typeof nothing =>
      showClassName ? html`<h3 class="px-1 text-sm font-semibold">${cls.score.pilot_class}</h3>` : nothing;

    const gapClass = (cls: PublishedClass): TemplateResult => {
      const { score } = cls;
      const params = score.gap_params ?? null;
      const inputs = score.validity_inputs;
      const entries = cls.rows.map(r => r.entry);
      const showLC = params ? params.useLeading : entries.some(e => typeof e.leading_coefficient === 'number');
      const showArrival = params ? params.scoring === 'HG' : entries.some(e => (e.arrival_points ?? 0) > 0);
      const showPenalty = entries.some(e => (e.penalty_points ?? 0) !== 0 || !!e.penalty_percent);

      const tableRows = cls.rows.map(row => {
        const e = row.entry;
        const goalIcon = e.made_goal ? html`<span class="text-positive ml-1" title="Goal">&#10003;</span>` : nothing;
        const distPtsCell = (e.distance_difficulty_points ?? 0) > 0
          ? html`<span class="cursor-help underline decoration-dotted" title="${pts(e.distance_linear_points)} linear + ${pts(e.distance_difficulty_points)} difficulty">${pts(e.distance_points)}</span>`
          : pts(e.distance_points);
        return html`<tr class=${rowClass(row.trackKey)} data-pilot-id=${e.comp_pilot_id}>
          ${tickCell(row.trackKey, e.pilot_name)}
          ${rankCell(e.rank)}
          ${nameCell(row, goalIcon)}
          <td class="px-2 py-1.5 text-right tabular-nums">${typeof e.flown_distance === 'number' ? formatDistance(e.flown_distance).withUnit : '—'}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${e.made_goal && typeof e.speed_section_time === 'number' ? formatHMS(e.speed_section_time) : e.reached_ess ? 'ESS' : 'LO'}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${distPtsCell}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${pts(e.time_points)}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${pts(e.leading_points)}</td>
          ${showLC ? html`<td class="px-2 py-1.5 text-right tabular-nums text-muted-foreground">${typeof e.leading_coefficient === 'number' && isFinite(e.leading_coefficient) ? e.leading_coefficient.toFixed(3) : '—'}</td>` : nothing}
          ${showArrival ? html`<td class="px-2 py-1.5 text-right tabular-nums">${pts(e.arrival_points)}</td>` : nothing}
          ${showPenalty ? html`<td class="px-2 py-1.5 text-right tabular-nums text-caution" title=${e.penalty_reason ?? nothing}>${penaltyFigures({ points: e.penalty_points ?? 0, percent: e.penalty_percent })}</td>` : nothing}
          <td class="px-2 py-1.5 text-right font-medium tabular-nums">${formatRankedScore(e.total_score, 'gap')}</td>
        </tr>`;
      });

      return html`
        ${heading(cls)}
        ${gapSummaryBoxes({
          params,
          validity: score.task_validity,
          available: score.available_points,
          weights: inputs?.weights ?? null,
          stats: inputs
            ? {
                numPresent: inputs.num_present,
                numFlying: inputs.num_flying,
                numInGoal: inputs.num_in_goal,
                numReachedESS: inputs.num_reached_ess,
                goalRatio: inputs.goal_ratio,
                taskDistance: inputs.task_distance,
                bestDistance: inputs.best_distance,
                bestTime: inputs.best_time,
              }
            : null,
          fromTracklogs: false,
        })}
        <div class="rounded-lg border border-border overflow-x-auto overflow-y-hidden">
          <table class="text-sm">
            <thead class="bg-muted/50"><tr>
              ${tickHead()}
              <th class="${STICKY_RANK} bg-muted/50">#</th>
              <th class="${STICKY_NAME} text-left font-medium bg-muted/50">Pilot</th>
              <th class="px-2 py-1.5 text-right font-medium">Dist</th>
              <th class="px-2 py-1.5 text-right font-medium" title="Speed Section Time">SS Time</th>
              <th class="px-2 py-1.5 text-right font-medium">${docLink('distance-points', 'Dist Pts')}</th>
              <th class="px-2 py-1.5 text-right font-medium">${docLink('time-points', 'Time Pts')}</th>
              <th class="px-2 py-1.5 text-right font-medium">${docLink('leading-points', 'Lead')}</th>
              ${showLC ? html`<th class="px-2 py-1.5 text-right font-medium" title="Leading coefficient — lower means more time spent out front">${docLink('leading-coefficient', 'LC')}</th>` : nothing}
              ${showArrival ? html`<th class="px-2 py-1.5 text-right font-medium">${docLink('arrival-points', 'Arr')}</th>` : nothing}
              ${showPenalty ? html`<th class="px-2 py-1.5 text-right font-medium">Penalty</th>` : nothing}
              <th class="px-2 py-1.5 text-right font-medium">${docLink('total-score', 'Total')}</th>
            </tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
    };

    const openDistanceClass = (cls: PublishedClass): TemplateResult => {
      const best = cls.rows.reduce((max, r) => Math.max(max, r.entry.total_score), 0);
      // The score says who never left: a null furthest point. A body stored
      // before that field existed says nothing, and nobody is marked.
      const neverLeft = cls.rows.filter(r => r.entry.furthest_point === null).length;
      const tableRows = cls.rows.map(row => {
        const e = row.entry;
        const od = row.trackKey === null ? undefined : openDistanceStats?.get(row.trackKey);
        const stayedMark = e.furthest_point === null
          ? html`<span class="text-caution" title="Never left the take-off cylinder — open distance is measured from the cylinder exit, so this flight scores 0">*</span>`
          : nothing;
        return html`<tr class=${rowClass(row.trackKey)} data-pilot-id=${e.comp_pilot_id}>
          ${tickCell(row.trackKey, e.pilot_name)}
          ${rankCell(e.rank)}
          ${nameCell(row)}
          <td class="px-2 py-1.5 text-right font-medium tabular-nums">${formatDistance(e.total_score).withUnit}${stayedMark}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${od ? formatDistance(od.flownTrackDistance).withUnit : '—'}</td>
          <td class="px-2 py-1.5 text-right tabular-nums">${od && od.airtimeSeconds !== null ? formatHMS(od.airtimeSeconds) : '—'}</td>
        </tr>`;
      });
      return html`
        ${heading(cls)}
        <div class="rounded-lg border border-border bg-muted/30 p-3">
          <div class="text-xs text-muted-foreground mb-1">Stats</div>
          <div class="flex gap-3 text-sm flex-wrap">
            <span>Pilots: ${cls.rows.length}</span>
            <span>Best dist: ${formatDistance(best).withUnit}</span>
            ${neverLeft > 0 ? html`<span title="Pilots who never left the take-off cylinder score 0">Never left launch: ${neverLeft}</span>` : nothing}
          </div>
        </div>
        <div class="rounded-lg border border-border overflow-x-auto overflow-y-hidden">
          <table class="text-sm">
            <thead class="bg-muted/50"><tr>
              ${tickHead()}
              <th class="${STICKY_RANK} bg-muted/50">#</th>
              <th class="${STICKY_NAME} text-left font-medium bg-muted/50">Pilot</th>
              <th class="px-2 py-1.5 text-right font-medium" title="Straight-line distance from the take-off cylinder exit to the furthest point reached — this is the score">Scored</th>
              <th class="px-2 py-1.5 text-right font-medium" title="Distance actually flown along the track">Flown</th>
              <th class="px-2 py-1.5 text-right font-medium" title="Time in the air (takeoff to landing)">Airtime</th>
            </tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
    };

    renderInto(compScorePanelContent, html`<div class="space-y-3">
      ${openDistance
        ? html`<div class="flex justify-end"><a href="/scoring-open-distance.html" target="_blank" rel="noopener noreferrer" class="touch-target flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>How Open Distance works</a></div>`
        : gapHelpRow}
      ${field.classes.map(openDistance ? openDistanceClass : gapClass)}
      ${unrankedTable(field.unranked)}
      ${openDistance
        ? html`<p class="text-xs text-muted-foreground px-1">Scored distance is the straight line from where the pilot exits the take-off cylinder to the furthest point they reached, drawn on the map as a dashed line. Pilots who never leave the take-off cylinder score 0.</p>`
        : nothing}
    </div>`);

    wirePilotSelection([
      ...rows.flatMap(r => (r.trackKey === null ? [] : [r.trackKey])),
      ...field.unranked.map(t => t.key),
    ]);
  }

  /**
   * The pilots who have a track on the map and no published result. They are
   * listed so their tracks can still be shown and hidden, and they are given
   * no rank: the page does not rank a pilot by a guess of its own.
   */
  function unrankedTable(tracks: FieldTrack[], headed = true): TemplateResult | typeof nothing {
    if (tracks.length === 0) return nothing;
    return html`
      ${headed ? html`<h3 class="px-1 text-sm font-semibold">${COPY.unranked}</h3>` : nothing}
      <div class="rounded-lg border border-border overflow-x-auto overflow-y-hidden">
        <table class="text-sm w-full">
          <thead class="bg-muted/50"><tr>
            ${tickHead()}
            <th class="${STICKY_RANK} bg-muted/50">#</th>
            <th class="${STICKY_NAME} text-left font-medium bg-muted/50 w-full">Pilot</th>
          </tr></thead>
          <tbody>${tracks.map(t => html`<tr class=${rowClass(t.key)}>
            ${tickCell(t.key, t.pilotName)}
            <td class="${STICKY_RANK} tabular-nums bg-background"><span aria-hidden="true">—</span><span class="sr-only">${COPY.unranked}</span></td>
            <td class="${STICKY_NAME} truncate max-w-[220px] bg-background" title=${t.pilotName}>${t.pilotName}</td>
          </tr>`)}</tbody>
        </table>
      </div>`;
  }

  /**
   * A competition task with no published scores to show: the fetch failed
   * after its retries (`unavailable`), or the server answered that there are
   * none (`none`). Say which, and list the pilots with no rank. A score
   * computed here is never shown in their place.
   */
  function renderNoPublishedScore(mode: 'unavailable' | 'none', tracks: FieldTrack[]): void {
    eventCountEl.textContent = `${tracks.length} pilots`;
    const message = mode === 'unavailable'
      ? html`<div role="alert" class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm flex flex-wrap items-center justify-between gap-2">
          <span>${COPY.unavailable}</span>
          <button type="button" class="comp-retry-btn btn btn-secondary">${COPY.retry}</button>
        </div>`
      : html`<div role="status" class="rounded-lg border border-border bg-muted/30 p-3 text-sm">${COPY.none}</div>`;
    renderInto(compScorePanelContent, html`<div class="space-y-3">
      ${message}
      ${unrankedTable(tracks, false)}
    </div>`);
    compScorePanelContent.querySelector('.comp-retry-btn')?.addEventListener('click', () => {
      options.onRetryPublishedScores?.();
    });
    wirePilotSelection(tracks.map(t => t.key));
  }

  /**
   * Render the open-distance score table: every pilot's straight-line scored
   * distance next to what they actually flew (track distance and airtime).
   */
  function renderOpenDistanceScore(result: OpenDistanceTaskScoreResult): void {
    const stats = result.stats;
    const allSelected = selectedPilots === null;
    const neverLeft = result.pilotScores.filter(
      ps => openDistanceStats?.get(ps.trackFile)?.leftTakeoff === false
    ).length;

    eventCountEl.textContent =
      `${result.pilotScores.length} pilots · best ${formatDistance(stats.bestDistance).withUnit}`;

    const rows = result.pilotScores.map((ps) => {
      const isChecked = allSelected || selectedPilots!.has(ps.trackFile);
      const od = openDistanceStats?.get(ps.trackFile);
      const stayedMark = od?.leftTakeoff === false
        ? html`<span class="text-caution" title="Never left the take-off cylinder — open distance is measured from the cylinder exit, so this flight scores 0">*</span>`
        : nothing;
      return html`<tr class="border-t border-border hover:bg-muted/30${!isChecked ? ' opacity-40' : ''}">
        <td class="px-2 py-1.5 sticky left-0 z-10 bg-background"><label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-pilot-cb accent-primary" aria-label="Show ${ps.pilotName}" data-pilot=${ps.trackFile} ?checked=${isChecked}></label></td>
        <td class="px-2 py-1.5 text-right font-medium tabular-nums sticky left-[28px] z-10 bg-background">${ps.rank}</td>
        <td class="px-2 py-1.5 truncate max-w-[140px] sticky left-[52px] z-10 bg-background after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border" title=${ps.pilotName}>${ps.pilotName}</td>
        <td class="px-2 py-1.5 text-right font-medium tabular-nums">${formatDistance(ps.flownDistance).withUnit}${stayedMark}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${od ? formatDistance(od.flownTrackDistance).withUnit : '—'}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${od && od.airtimeSeconds !== null ? formatHMS(od.airtimeSeconds) : '—'}</td>
      </tr>`;
    });

    renderInto(compScorePanelContent, html`<div class="space-y-3">
      <div class="flex justify-end"><a href="/scoring-open-distance.html" target="_blank" rel="noopener noreferrer" class="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>How Open Distance works</a></div>

      <div class="rounded-lg border border-border bg-muted/30 p-3">
        <div class="text-xs text-muted-foreground mb-1">Stats</div>
        <div class="flex gap-3 text-sm flex-wrap">
          <span title="Pilots with a tracklog${stats.numPresent !== stats.numFlying ? ` (of ${stats.numPresent} present)` : ''}">Pilots: ${stats.numFlying}${stats.numPresent !== stats.numFlying ? ` / ${stats.numPresent}` : ''}</span>
          <span>Best dist: ${formatDistance(stats.bestDistance).withUnit}</span>
          ${neverLeft > 0 ? html`<span title="Pilots who never left the take-off cylinder score 0">Never left launch: ${neverLeft}</span>` : nothing}
        </div>
      </div>

      <div class="rounded-lg border border-border overflow-x-auto overflow-y-hidden">
        <table class="text-sm">
          <thead class="bg-muted/50"><tr>
            <th class="px-2 py-1.5 text-left font-medium sticky left-0 z-10 bg-muted/50"><label class="touch-target inline-flex align-middle"><input type="checkbox" id="comp-select-all" class="comp-select-all accent-primary" aria-label="Show all pilots" ?checked=${allSelected}></label></th>
            <th class="px-2 py-1.5 text-right font-medium sticky left-[28px] z-10 bg-muted/50">#</th>
            <th class="px-2 py-1.5 text-left font-medium sticky left-[52px] z-10 bg-muted/50 after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">Pilot</th>
            <th class="px-2 py-1.5 text-right font-medium" title="Straight-line distance from the take-off cylinder exit to the furthest point reached — this is the score">Scored</th>
            <th class="px-2 py-1.5 text-right font-medium" title="Distance actually flown along the track">Flown</th>
            <th class="px-2 py-1.5 text-right font-medium" title="Time in the air (takeoff to landing)">Airtime</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>

      <p class="text-xs text-muted-foreground px-1">Scored distance is the straight line from where the pilot exits the take-off cylinder to the furthest point they reached, drawn on the map as a dashed line. Pilots who never leave the take-off cylinder score 0.</p>
    </div>`);

    wirePilotSelection(result.pilotScores.map(ps => ps.trackFile));
  }

  /**
   * Render the GAP competition score table (multi-track mode)
   */
  function renderGapCompetitionScore(result: GapTaskScoreResult): void {
    const params = result.parameters;
    const stats = result.stats;

    eventCountEl.textContent = `${result.pilotScores.length} pilots \u00b7 ${stats.numInGoal} in goal`;

    const summary = gapSummaryBoxes({
      params,
      validity: result.taskValidity,
      available: result.availablePoints,
      weights: result.weights,
      stats,
      fromTracklogs: true,
    });

    // Ranked scores table
    const allSelected = selectedPilots === null;
    const tableHead = html`<thead class="bg-muted/50"><tr>
      <th class="px-2 py-1.5 text-left font-medium sticky left-0 z-10 bg-muted/50"><label class="touch-target inline-flex align-middle"><input type="checkbox" id="comp-select-all" class="comp-select-all accent-primary" aria-label="Show all pilots" ?checked=${allSelected}></label></th>
      <th class="px-2 py-1.5 text-right font-medium sticky left-[28px] z-10 bg-muted/50">#</th>
      <th class="px-2 py-1.5 text-left font-medium sticky left-[52px] z-10 bg-muted/50 after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">Pilot</th>
      <th class="px-2 py-1.5 text-right font-medium">Dist</th>
      <th class="px-2 py-1.5 text-right font-medium" title="Speed Section Time">SS Time</th>
      <th class="px-2 py-1.5 text-right font-medium">${docLink('distance-points', 'Dist Pts')}</th>
      <th class="px-2 py-1.5 text-right font-medium">${docLink('time-points', 'Time Pts')}</th>
      <th class="px-2 py-1.5 text-right font-medium">${docLink('leading-points', 'Lead')}</th>
      ${params.useLeading ? html`<th class="px-2 py-1.5 text-right font-medium" title="Leading coefficient — lower means more time spent out front">${docLink('leading-coefficient', 'LC')}</th>` : nothing}
      ${params.scoring === 'HG' ? html`<th class="px-2 py-1.5 text-right font-medium">${docLink('arrival-points', 'Arr')}</th>` : nothing}
      <th class="px-2 py-1.5 text-right font-medium">${docLink('total-score', 'Total')}</th>
    </tr></thead>`;

    const colCount = 9 + (params.useLeading ? 1 : 0) + (params.scoring === 'HG' ? 1 : 0);

    // Expandable per-pilot breakdown (legs, sequence, points split, raw crossings).
    const renderDetail = (ps: (typeof result.pilotScores)[number]): TemplateResult => {
      const tr = ps.turnpointResult;
      const floored = tr.flownDistance < params.minimumDistance;
      const legsDone = tr.legs.filter(l => l.completed).length;

      const parts: TemplateResult[] = [
        html`<span>${docLink('distance-points', 'Distance')} ${ps.distancePoints.toFixed(1)}${ps.distanceDifficultyPoints > 0 ? html` <span class="text-muted-foreground">(${ps.distanceLinearPoints.toFixed(1)} linear + ${ps.distanceDifficultyPoints.toFixed(1)} difficulty)</span>` : nothing}</span>`,
        html`<span>${docLink('time-points', 'Time')} ${ps.timePoints.toFixed(1)}</span>`,
      ];
      if (params.useLeading) {
        parts.push(html`<span>${docLink('leading-points', 'Leading')} ${ps.leadingPoints.toFixed(1)} <span class="text-muted-foreground">(LC ${isFinite(ps.leadingCoefficient) ? ps.leadingCoefficient.toFixed(3) : '—'})</span></span>`);
      }
      if (params.scoring === 'HG') {
        parts.push(html`<span>${docLink('arrival-points', 'Arrival')} ${ps.arrivalPoints.toFixed(1)}</span>`);
      }
      parts.push(html`<span>${docLink('total-score', 'Total')} <span class="font-medium">${ps.totalScore}</span></span>`);

      const status = ps.madeGoal ? 'Made goal' : ps.reachedESS ? 'Reached ESS (no goal)' : 'Landed out';
      const statusBits: TemplateResult[] = [html`<span>${status}</span>`, html`<span>Legs ${legsDone}/${tr.legs.length}</span>`];
      if (floored) statusBits.push(html`<span title="Flew ${formatDistance(tr.flownDistance).withUnit}, raised to the ${formatDistance(params.minimumDistance).withUnit} minimum">Min-distance floored</span>`);
      if (!ps.madeGoal && tr.bestProgress) statusBits.push(html`<span>${formatDistance(tr.bestProgress.distanceToGoal).withUnit} from goal</span>`);

      const seq = tr.sequence.map(r => {
        const name = currentTask?.turnpoints[r.taskIndex]?.waypoint.name || '';
        const reason = r.candidateCount > 1 ? html` <span class="text-muted-foreground">(chosen from ${r.candidateCount})</span>` : nothing;
        return html`<span class="mr-3 whitespace-nowrap"><span class="text-muted-foreground">${formatTime(r.time)}</span> <span class="font-medium">${getTurnpointLabel(r.taskIndex)}</span>${name ? html` <span class="text-muted-foreground">${name}</span>` : nothing}${reason}</span>`;
      });

      return html`
        <div class="space-y-2 text-xs">
          <div class="flex flex-wrap gap-x-4 gap-y-1">${parts}</div>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">${statusBits}</div>
          ${seq.length > 0 ? html`<div class="leading-6"><span class="text-muted-foreground">Sequence: </span>${seq}</div>` : nothing}
          <div class="text-muted-foreground">${tr.crossings.length} raw cylinder crossing${tr.crossings.length === 1 ? '' : 's'} detected</div>
        </div>`;
    };

    const rows = result.pilotScores.map((ps) => {
      const isChecked = allSelected || selectedPilots!.has(ps.trackFile);
      const goalIcon = ps.madeGoal ? html`<span class="text-positive ml-1" title="Goal">&#10003;</span>` : nothing;
      const floored = ps.turnpointResult.flownDistance < params.minimumDistance;
      const distMark = floored ? html`<span class="text-caution" title="Raised to minimum distance">*</span>` : nothing;
      const distPtsCell = ps.distanceDifficultyPoints > 0
        ? html`<span class="cursor-help underline decoration-dotted" title="${ps.distanceLinearPoints.toFixed(1)} linear + ${ps.distanceDifficultyPoints.toFixed(1)} difficulty">${ps.distancePoints.toFixed(1)}</span>`
        : ps.distancePoints.toFixed(1);
      return html`<tr class="border-t border-border hover:bg-muted/30${!isChecked ? ' opacity-40' : ''}">
        <td class="px-2 py-1.5 sticky left-0 z-10 bg-background"><label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-pilot-cb accent-primary" aria-label="Show ${ps.pilotName}" data-pilot=${ps.trackFile} ?checked=${isChecked}></label></td>
        <td class="px-2 py-1.5 text-right font-medium tabular-nums sticky left-[28px] z-10 bg-background">${ps.rank}</td>
        <td class="comp-detail-toggle px-2 py-1.5 truncate max-w-[120px] sticky left-[52px] z-10 bg-background cursor-pointer select-none after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border" data-pilot=${ps.trackFile} title="Show scoring breakdown for ${ps.pilotName}"><span class="comp-caret inline-block text-muted-foreground transition-transform">&#9656;</span> ${ps.pilotName}${goalIcon}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${formatDistance(ps.flownDistance).withUnit}${distMark}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${ps.madeGoal && ps.speedSectionTime !== null ? formatHMS(ps.speedSectionTime) : ps.reachedESS ? 'ESS' : 'LO'}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${distPtsCell}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${ps.timePoints.toFixed(1)}</td>
        <td class="px-2 py-1.5 text-right tabular-nums">${ps.leadingPoints.toFixed(1)}</td>
        ${params.useLeading ? html`<td class="px-2 py-1.5 text-right tabular-nums text-muted-foreground">${isFinite(ps.leadingCoefficient) ? ps.leadingCoefficient.toFixed(3) : '—'}</td>` : nothing}
        ${params.scoring === 'HG' ? html`<td class="px-2 py-1.5 text-right tabular-nums">${ps.arrivalPoints.toFixed(1)}</td>` : nothing}
        <td class="px-2 py-1.5 text-right font-medium tabular-nums">${ps.totalScore}</td>
      </tr>
      <tr class="comp-detail-row hidden bg-muted/20" data-detail-for=${ps.trackFile}>
        <td colspan=${colCount} class="px-3 py-2 border-t border-border/40">${renderDetail(ps)}</td>
      </tr>`;
    });

    renderInto(compScorePanelContent, html`<div class="space-y-3">
      ${gapHelpRow}
      ${summary}
      <div class="rounded-lg border border-border overflow-x-auto overflow-y-hidden">
        <table class="text-sm">
          ${tableHead}
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`);

    // Wire checkbox handlers
    wirePilotSelection(result.pilotScores.map(ps => ps.trackFile));

    // Wire per-pilot detail toggles
    compScorePanelContent.querySelectorAll('.comp-detail-toggle').forEach(cell => {
      cell.addEventListener('click', () => {
        const pilot = (cell as HTMLElement).dataset.pilot ?? '';
        const detail = compScorePanelContent.querySelector(
          `.comp-detail-row[data-detail-for="${CSS.escape(pilot)}"]`
        );
        if (!detail) return;
        const nowHidden = detail.classList.toggle('hidden');
        const caret = cell.querySelector('.comp-caret') as HTMLElement | null;
        if (caret) caret.style.transform = nowHidden ? '' : 'rotate(90deg)';
      });
    });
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

    setAltitudes(altitudes: number[], timestamps?: Date[]) {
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

      selectedTurnpointIndex = turnpointIndex;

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
