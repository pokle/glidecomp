/**
 * Multi-track Competition Score tab views for the analysis panel:
 * published scores (GAP and open distance), unranked pilots, missing/failed
 * published scores, and local GAP / open-distance tables.
 */

import type { GapTaskScoreResult, OpenDistanceTaskScoreResult, TaskScoreResult, XCTask } from '@glidecomp/engine';
import { penaltyFigures } from '../react/comp/ruling-strings';
import { formatRankedScore } from '../react/lib/format';
import { html, nothing, renderInto, type TemplateResult } from '../render-html';
import type { FieldTrack, PublishedClass, PublishedField, PublishedRow } from './field-scores';
import { formatTime, getTurnpointLabel } from './panel-formatters';
import {
  docLink,
  formatHMS,
  gapHelpRow,
  gapSummaryBoxes,
  pts,
  STICKY_NAME,
  STICKY_RANK,
  STICKY_TICK,
} from './panel-score-tables';
import { formatDistance } from './units-browser';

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

export interface CompetitionScoreViewContext {
  container: HTMLElement;
  eventCountEl: HTMLElement;
  view: FieldScoreView | null;
  task: XCTask | null;
  selectedPilots: Set<string> | null;
  openDistanceStats: Map<string, OpenDistancePilotStats> | null;
  onPilotSelectionChange: (selectedPilots: Set<string> | null) => void;
  onRetryPublishedScores?: () => void;
}

/**
 * Render the competition score tab (multi-track mode): a competition
 * task's published scores, or the score of a sample or the reader's own
 * files, as a GAP breakdown or an open-distance table.
 */
export function renderCompetitionScoreView(ctx: CompetitionScoreViewContext): void {
  const { container, eventCountEl, view } = ctx;
  if (!view) {
    eventCountEl.textContent = 'No competition score';
    renderInto(container, html`
      <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
        Load multiple tracks and a task to see competition scores
      </div>
    `);
    return;
  }

  if (view.mode === 'published') {
    renderPublishedScore(ctx, view.field, view.pilotHref);
  } else if (view.mode === 'local') {
    // Branch on the result's own discriminant, not the comp record — a GAP
    // renderer pointed at an open-distance result would print validity and
    // parameters the result does not have.
    if (view.result.format === 'open-distance') {
      renderOpenDistanceScore(ctx, view.result);
    } else {
      renderGapCompetitionScore(ctx, view.result);
    }
  } else {
    renderNoPublishedScore(ctx, view.mode, view.tracks);
  }
}

/**
 * Wire the select-all + per-pilot checkboxes of a rendered score table.
 * Shared by every renderer; all emit the same `.comp-select-all` /
 * `.comp-pilot-cb` controls. `allKeys` is every track the table lists, by
 * `LoadedTrack.filename`: a pilot is selected by their track, never by
 * their name, which two pilots can share.
 */
function wirePilotSelection(ctx: CompetitionScoreViewContext, allKeys: string[]): void {
  const { container, selectedPilots, onPilotSelectionChange } = ctx;

  container.querySelectorAll<HTMLInputElement>('.comp-select-all').forEach(selectAllCb => {
    selectAllCb.addEventListener('change', () => {
      onPilotSelectionChange(selectAllCb.checked ? null : new Set());
    });
  });

  container.querySelectorAll('.comp-pilot-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      const input = cb as HTMLInputElement;
      const pilot = input.dataset.pilot!;
      let next: Set<string> | null;

      if (selectedPilots === null) {
        // Transitioning from "all selected" to individual selection:
        // populate the set with everyone, then toggle this one off
        next = new Set(allKeys);
        next.delete(pilot);
      } else if (input.checked) {
        next = new Set(selectedPilots);
        next.add(pilot);
        // If all are now checked, go back to null (= all selected)
        if (next.size === allKeys.length) {
          next = null;
        }
      } else {
        next = new Set(selectedPilots);
        next.delete(pilot);
      }

      onPilotSelectionChange(next);
    });
  });
}

function makeTableHelpers(selectedPilots: Set<string> | null) {
  const isPilotShown = (trackKey: string | null): boolean =>
    trackKey === null || selectedPilots === null || selectedPilots.has(trackKey);
  const rowClass = (trackKey: string | null): string =>
    `border-t border-border hover:bg-muted/30${isPilotShown(trackKey) ? '' : ' opacity-40'}`;
  /** The tick for a pilot's track. A pilot scored without a track here (a
   *  manual flight) has nothing to show on the map, so gets an empty cell. */
  const tickCell = (trackKey: string | null, pilotName: string): TemplateResult =>
    html`<td class="${STICKY_TICK} bg-background">${trackKey === null
      ? nothing
      : html`<label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-pilot-cb accent-primary" aria-label="Show ${pilotName}" data-pilot=${trackKey} ?checked=${isPilotShown(trackKey)}></label>`}</td>`;
  const tickHead = (): TemplateResult =>
    html`<th class="${STICKY_TICK} text-left font-medium bg-muted/50"><label class="touch-target inline-flex align-middle"><input type="checkbox" class="comp-select-all accent-primary" aria-label="Show all pilots" ?checked=${selectedPilots === null}></label></th>`;

  return { rowClass, tickCell, tickHead };
}

/**
 * The pilots who have a track on the map and no published result. They are
 * listed so their tracks can still be shown and hidden, and they are given
 * no rank: the page does not rank a pilot by a guess of its own.
 */
function unrankedTable(
  selectedPilots: Set<string> | null,
  tracks: FieldTrack[],
  headed = true,
): TemplateResult | typeof nothing {
  if (tracks.length === 0) return nothing;
  const { rowClass, tickCell, tickHead } = makeTableHelpers(selectedPilots);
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
 * Render a competition task's published scores: one table for each class,
 * as the scores page has them, then the pilots the scores do not name.
 * Nothing here is computed from a track except what is a fact of the track
 * (how far it flew along its path, and for how long).
 */
function renderPublishedScore(
  ctx: CompetitionScoreViewContext,
  field: PublishedField,
  pilotHref: (compPilotId: string, pilotName: string) => string,
): void {
  const { container, eventCountEl, selectedPilots, openDistanceStats } = ctx;
  const { rowClass, tickCell, tickHead } = makeTableHelpers(selectedPilots);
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

  renderInto(container, html`<div class="space-y-3">
    ${openDistance
      ? html`<div class="flex justify-end"><a href="/scoring-open-distance.html" target="_blank" rel="noopener noreferrer" class="touch-target flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>How Open Distance works</a></div>`
      : gapHelpRow}
    ${field.classes.map(openDistance ? openDistanceClass : gapClass)}
    ${unrankedTable(selectedPilots, field.unranked)}
    ${openDistance
      ? html`<p class="text-xs text-muted-foreground px-1">Scored distance is the straight line from where the pilot exits the take-off cylinder to the furthest point they reached, drawn on the map as a dashed line. Pilots who never leave the take-off cylinder score 0.</p>`
      : nothing}
  </div>`);

  wirePilotSelection(ctx, [
    ...rows.flatMap(r => (r.trackKey === null ? [] : [r.trackKey])),
    ...field.unranked.map(t => t.key),
  ]);
}

/**
 * A competition task with no published scores to show: the fetch failed
 * after its retries (`unavailable`), or the server answered that there are
 * none (`none`). Say which, and list the pilots with no rank. A score
 * computed here is never shown in their place.
 */
function renderNoPublishedScore(
  ctx: CompetitionScoreViewContext,
  mode: 'unavailable' | 'none',
  tracks: FieldTrack[],
): void {
  const { container, eventCountEl, selectedPilots, onRetryPublishedScores } = ctx;
  eventCountEl.textContent = `${tracks.length} pilots`;
  const message = mode === 'unavailable'
    ? html`<div role="alert" class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm flex flex-wrap items-center justify-between gap-2">
        <span>${COPY.unavailable}</span>
        <button type="button" class="comp-retry-btn btn btn-secondary">${COPY.retry}</button>
      </div>`
    : html`<div role="status" class="rounded-lg border border-border bg-muted/30 p-3 text-sm">${COPY.none}</div>`;
  renderInto(container, html`<div class="space-y-3">
    ${message}
    ${unrankedTable(selectedPilots, tracks, false)}
  </div>`);
  container.querySelector('.comp-retry-btn')?.addEventListener('click', () => {
    onRetryPublishedScores?.();
  });
  wirePilotSelection(ctx, tracks.map(t => t.key));
}

/**
 * Render the open-distance score table: every pilot's straight-line scored
 * distance next to what they actually flew (track distance and airtime).
 */
function renderOpenDistanceScore(
  ctx: CompetitionScoreViewContext,
  result: OpenDistanceTaskScoreResult,
): void {
  const { container, eventCountEl, selectedPilots, openDistanceStats } = ctx;
  const stats = result.stats;
  const allSelected = selectedPilots === null;
  const neverLeft = result.pilotScores.filter(
    ps => openDistanceStats?.get(ps.trackFile)?.leftTakeoff === false
  ).length;

  eventCountEl.textContent =
    `${result.pilotScores.length} pilots · best ${formatDistance(stats.bestDistance).withUnit}`;

  const rows = result.pilotScores.map((ps) => {
    const isChecked = allSelected || selectedPilots.has(ps.trackFile);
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

  renderInto(container, html`<div class="space-y-3">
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

  wirePilotSelection(ctx, result.pilotScores.map(ps => ps.trackFile));
}

/**
 * Render the GAP competition score table (multi-track mode).
 */
function renderGapCompetitionScore(
  ctx: CompetitionScoreViewContext,
  result: GapTaskScoreResult,
): void {
  const { container, eventCountEl, task, selectedPilots } = ctx;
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
      const name = task?.turnpoints[r.taskIndex]?.waypoint.name || '';
      const reason = r.candidateCount > 1 ? html` <span class="text-muted-foreground">(chosen from ${r.candidateCount})</span>` : nothing;
      return html`<span class="mr-3 whitespace-nowrap"><span class="text-muted-foreground">${formatTime(r.time)}</span> <span class="font-medium">${getTurnpointLabel(task, r.taskIndex)}</span>${name ? html` <span class="text-muted-foreground">${name}</span>` : nothing}${reason}</span>`;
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
    const isChecked = allSelected || selectedPilots.has(ps.trackFile);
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

  renderInto(container, html`<div class="space-y-3">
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
  wirePilotSelection(ctx, result.pilotScores.map(ps => ps.trackFile));

  // Wire per-pilot detail toggles
  container.querySelectorAll('.comp-detail-toggle').forEach(cell => {
    cell.addEventListener('click', () => {
      const pilot = (cell as HTMLElement).dataset.pilot ?? '';
      const detail = container.querySelector(
        `.comp-detail-row[data-detail-for="${CSS.escape(pilot)}"]`
      );
      if (!detail) return;
      const nowHidden = detail.classList.toggle('hidden');
      const caret = cell.querySelector('.comp-caret') as HTMLElement | null;
      if (caret) caret.style.transform = nowHidden ? '' : 'rotate(90deg)';
    });
  });
}
