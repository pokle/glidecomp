/**
 * Track-list views for the analysis panel: Events, Glides, Climbs and Sinks.
 */

import { getEventStyle, sinksFromGlides, type FlightEvent, type FlightEventType, type FlightSegments } from '@glidecomp/engine';
import { html, renderInto, type TemplateResult } from '../render-html';
import { config } from './config';
import { formatDuration, formatTime, getEventFixIndex, getEventIcon, getEventTypeLabel } from './panel-formatters';
import { formatAltitude, formatDistance, formatSpeed, formatClimbRate } from './units-browser';

export interface SegmentSelection {
  startIndex: number;
  endIndex: number;
}

export interface SegmentViewContext {
  listContainer: HTMLElement;
  eventCountEl: HTMLElement;
  allEvents: FlightEvent[];
  filteredEvents: FlightEvent[];
  segments: FlightSegments;
  selectedSegment: SegmentSelection | null;
  onSelect: (event: FlightEvent, segment: SegmentSelection | null, fixIndex: number | null) => void;
}

/**
 * Event types to hide from the event list (raw crossings are
 * superseded by the scored reaching events).
 */
export const HIDDEN_EVENT_TYPES: ReadonlySet<FlightEventType> = new Set([
  'turnpoint_entry',
  'turnpoint_exit',
  'start_crossing',
  'goal_crossing',
  'circle_complete',
]);

/**
 * Render the event list.
 */
export function renderEventsView(ctx: SegmentViewContext): void {
  const { listContainer, eventCountEl, allEvents, filteredEvents, selectedSegment, onSelect } = ctx;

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
        onSelect(event, event.segment || null, getEventFixIndex(event));
        listContainer.querySelectorAll('.event-item').forEach(el => el.classList.remove('selected'));
        item.classList.add('selected');
      }
    });
  });

  // Restore selection
  if (selectedSegment) {
    const matchingEvent = filteredEvents.find(e =>
      e.segment?.startIndex === selectedSegment.startIndex &&
      e.segment?.endIndex === selectedSegment.endIndex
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
function renderSegmentList<T extends { id: string; sourceEvent: FlightEvent; segment: SegmentSelection }>(
  ctx: SegmentViewContext,
  opts: {
    items: T[];
    itemClass: string;
    dataAttr: string;
    emptyLabel: string;
    countLabel: string;
    sortDescription: string;
    renderItem: (item: T, index: number) => TemplateResult;
  },
): void {
  const { listContainer, eventCountEl, allEvents, selectedSegment, onSelect } = ctx;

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
        onSelect(item.sourceEvent, item.segment, item.segment.startIndex);
        listContainer.querySelectorAll(`.${opts.itemClass}`).forEach(e => e.classList.remove('selected'));
        el.classList.add('selected');
      }
    });
  });

  // Restore selection
  if (selectedSegment) {
    const match = opts.items.find(it =>
      it.segment.startIndex === selectedSegment.startIndex &&
      it.segment.endIndex === selectedSegment.endIndex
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

export function renderGlidesView(ctx: SegmentViewContext): void {
  renderSegmentList(ctx, {
    items: ctx.segments.glides,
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

export function renderClimbsView(ctx: SegmentViewContext): void {
  renderSegmentList(ctx, {
    items: ctx.segments.climbs,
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

export function renderSinksView(ctx: SegmentViewContext): void {
  const maxGlideRatioForSink = config.getThresholds().glide.maxGlideRatioForSink;
  renderSegmentList(ctx, {
    items: sinksFromGlides(ctx.segments.glides, maxGlideRatioForSink),
    itemClass: 'sink-item',
    dataAttr: 'data-sink-id',
    emptyLabel: 'No descents detected',
    countLabel: 'sinks',
    sortDescription: `Glides with L/D \u2264 ${maxGlideRatioForSink}:1, sorted by altitude lost`,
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
