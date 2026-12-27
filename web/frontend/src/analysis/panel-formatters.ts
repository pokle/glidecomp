/**
 * Pure formatting, event metadata, turnpoint label and altitude sparkline
 * helpers used by the analysis panel and its view modules.
 */

import type { FixIndexDetails, FlightEvent, FlightEventType, XCTask } from '@glidecomp/engine';
import { html, type TemplateResult } from '../render-html';
import { formatClock } from './clock';

/**
 * Format time as HH:MM:SS, in the page's clock zone (see clock.ts).
 */
export function formatTime(date: Date): string {
  return formatClock(date);
}

/**
 * Format a time as HH:MM (24h, in the clock zone to match the event list).
 */
export function formatTimeShort(date: Date): string {
  return formatClock(date, { seconds: false });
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

/** Default icon used when an event type has no specific icon. */
const DEFAULT_EVENT_ICON = html`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`;

export function getEventTypeLabel(type: FlightEventType): string {
  return EVENT_METADATA[type]?.label || type;
}

export function getEventIcon(type: FlightEventType): TemplateResult {
  return EVENT_METADATA[type]?.icon || DEFAULT_EVENT_ICON;
}

/**
 * Get the fix index for an event (segment start or point fixIndex).
 */
export function getEventFixIndex(event: FlightEvent): number | null {
  if (event.segment) return event.segment.startIndex;
  const details = event.details as FixIndexDetails | undefined;
  return details?.fixIndex ?? null;
}

/**
 * Get human-readable label for a turnpoint by task index.
 */
export function getTurnpointLabel(task: XCTask | null, taskIndex: number): string {
  if (!task) return `TP${taskIndex + 1}`;
  const tp = task.turnpoints[taskIndex];
  if (!tp) return `TP${taskIndex + 1}`;
  if (tp.type === 'SSS') return 'SSS';
  if (tp.type === 'ESS') return 'ESS';
  if (tp.type === 'TAKEOFF') return 'Takeoff';
  // Last turnpoint is implicitly the goal
  if (taskIndex === task.turnpoints.length - 1) return 'Goal';
  return `TP${taskIndex + 1}`;
}

/**
 * Format duration in mm:ss.
 */
export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Generate an SVG altitude sparkline (area chart) from an array of altitude values.
 * Returns an SVG string with a vertical gradient fill matching the track altitude colours.
 */
export function generateAltitudeSparkline(altitudes: number[]): string {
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
