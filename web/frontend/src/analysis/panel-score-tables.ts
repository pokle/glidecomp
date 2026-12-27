/**
 * The pieces of the analysis panel's whole-field score tables that need
 * nothing of the panel: the GAP summary above a table, its links into the
 * scoring page, the number formats, and the sticky cells' classes. Pure
 * templates (analysis-panel.ts renders them).
 */
import { resolveLeadingTimeRatio, type GAPParameters } from '@glidecomp/engine';
import { html, nothing, type TemplateResult } from '../render-html';
import { formatDistance } from './units-browser';

/**
 * Format seconds as HH:MM:SS
 */
export function formatHMS(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/** A link into the GAP scoring page, for a term a reader may not know. */
export const docLink = (anchor: string, text: string): TemplateResult =>
  html`<a href="/scoring-gap.html#${anchor}" target="_blank" rel="noopener noreferrer" class="touch-target underline decoration-dotted hover:text-foreground">${text}</a>`;
const pct1 = (n: number): string => `${(n * 100).toFixed(1)}%`;
const wPct = (n: number): string => `${Math.round(n * 100)}%`;
/** A points figure, or a dash where a stored score does not carry one. */
export const pts = (n: unknown): string => (typeof n === 'number' && isFinite(n) ? n.toFixed(1) : '—');

/** The way out of the table for a reader who does not know GAP. */
export const gapHelpRow = html`<div class="flex justify-end gap-3"><a href="/scoring-gap.html" target="_blank" rel="noopener noreferrer" class="touch-target flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>How GAP works</a></div>`;

/**
 * The numbers above a GAP table: the parameters in effect, the validity
 * factors, the available points and the field's stats. One shape for a
 * score computed here and for a published class, so the two read alike.
 * A published score stored before a field existed does not carry it:
 * `params`, `weights` and `stats` are then null, and what needs them is
 * left out rather than guessed.
 */
export interface GapSummary {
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

export function gapSummaryBoxes(summary: GapSummary): TemplateResult {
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
export const STICKY_TICK = 'px-2 py-1.5 sticky left-0 z-10';
export const STICKY_RANK = 'px-2 py-1.5 text-right font-medium sticky left-[28px] z-10';
export const STICKY_NAME = 'px-2 py-1.5 sticky left-[52px] z-10 after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border';
