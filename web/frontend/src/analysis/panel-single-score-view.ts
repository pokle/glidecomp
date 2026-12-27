/**
 * Single-track Score tab view for the analysis panel: status banner,
 * fallback notes, distance bar, speed section, legs, sequence and best progress.
 */

import type { FlightEvent, TurnpointSequenceResult, XCTask } from '@glidecomp/engine';
import { html, nothing, renderInto, type TemplateResult } from '../render-html';
import { formatTime, getTurnpointLabel } from './panel-formatters';
import { formatHMS } from './panel-score-tables';
import { formatAltitude, formatDistance } from './units-browser';

export interface SingleScoreViewContext {
  container: HTMLElement;
  eventCountEl: HTMLElement;
  score: TurnpointSequenceResult | null;
  task: XCTask | null;
  onEventClick: (event: FlightEvent) => void;
}

/**
 * Render the Score panel content.
 */
export function renderSingleScoreView(ctx: SingleScoreViewContext): void {
  const { container, eventCountEl, score: result, task, onEventClick } = ctx;

  if (!result || !task) {
    eventCountEl.textContent = 'No score';
    renderInto(container, html`
      <div class="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
        Load a task and track to see scoring
      </div>
    `);
    return;
  }

  eventCountEl.textContent = result.madeGoal ? 'Goal' : result.sequence.length > 0 ? `${result.sequence.length} TPs reached` : 'Not started';

  const out: TemplateResult[] = [];

  // A. Status banner
  if (result.madeGoal) {
    out.push(html`<div class="rounded-lg bg-success/15 px-3 py-2 text-sm font-medium text-positive">Goal</div>`);
  } else if (result.sequence.length > 0) {
    const lastTP = result.sequence[result.sequence.length - 1];
    const tpName = task.turnpoints[lastTP.taskIndex]?.waypoint.name || getTurnpointLabel(task, lastTP.taskIndex);
    out.push(html`<div class="rounded-lg bg-warning/15 px-3 py-2 text-sm font-medium text-caution">${getTurnpointLabel(task, lastTP.taskIndex)} reached &ndash; ${tpName}</div>`);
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
    const fromName = tpWithLabel(task.turnpoints[leg.fromTaskIndex]?.waypoint.name, getTurnpointLabel(task, leg.fromTaskIndex));
    const toName = tpWithLabel(task.turnpoints[leg.toTaskIndex]?.waypoint.name, getTurnpointLabel(task, leg.toTaskIndex));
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
      const tp = task.turnpoints[reaching.taskIndex];
      const tpLabel = getTurnpointLabel(task, reaching.taskIndex);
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

  renderInto(container, html`<div class="space-y-3">${out}</div>`);

  // Click handlers for reachings
  container.querySelectorAll('.score-reaching-item').forEach(item => {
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
  const bpEl = container.querySelector('.score-best-progress');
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
