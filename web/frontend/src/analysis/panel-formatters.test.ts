import { describe, expect, it } from 'vitest';
import type { FlightEvent, FlightEventType, XCTask } from '@glidecomp/engine';
import { renderInto } from '../render-html';
import {
  formatDuration,
  formatTime,
  formatTimeShort,
  generateAltitudeSparkline,
  getEventFixIndex,
  getEventIcon,
  getEventTypeLabel,
  getTurnpointLabel,
} from './panel-formatters';

function makeTask(types: Array<'SSS' | 'ESS' | 'TAKEOFF' | undefined>): XCTask {
  return {
    taskType: 'CLASSIC',
    version: 1,
    turnpoints: types.map((type, i) => ({
      radius: 400,
      type,
      waypoint: { name: `WP${i + 1}`, lat: -36 + i * 0.1, lon: 147, altSmoothed: 1000 },
    })),
  };
}

function makeEvent(overrides: Partial<FlightEvent>): FlightEvent {
  return {
    id: 'e1',
    type: 'takeoff',
    time: new Date('2026-01-01T02:03:04Z'),
    latitude: -36.5,
    longitude: 147.2,
    altitude: 1000,
    description: '',
    ...overrides,
  };
}

describe('formatDuration', () => {
  it('formats seconds as m:ss with zero-padded seconds', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9.9)).toBe('0:09');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('62:05');
  });
});

describe('formatTime and formatTimeShort', () => {
  it('omits seconds only in the short form', () => {
    const d = new Date('2026-01-01T12:34:56Z');
    expect(formatTime(d)).toMatch(/^\d{2}:\d{2}:56$/);
    expect(formatTimeShort(d)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatTime(d).slice(0, 5)).toBe(formatTimeShort(d));
  });
});

describe('getEventTypeLabel and getEventIcon', () => {
  it('returns configured labels and falls back to the raw event type', () => {
    expect(getEventTypeLabel('takeoff')).toBe('Takeoff');
    expect(getEventTypeLabel('start_reaching')).toBe('Start (scored)');
    expect(getEventTypeLabel('unknown_type' as FlightEventType)).toBe('unknown_type');
  });

  it('renders an svg for both known and unknown event types', () => {
    const el = document.createElement('div');
    renderInto(el, getEventIcon('thermal_entry'));
    expect(el.querySelector('svg')).not.toBeNull();
    renderInto(el, getEventIcon('unknown_type' as FlightEventType));
    expect(el.querySelector('svg circle')).not.toBeNull();
  });
});

describe('getEventFixIndex', () => {
  it('prefers segment startIndex, then details.fixIndex, then null', () => {
    expect(
      getEventFixIndex(makeEvent({ segment: { startIndex: 12, endIndex: 30 }, details: { fixIndex: 99 } })),
    ).toBe(12);
    expect(getEventFixIndex(makeEvent({ details: { fixIndex: 42 } }))).toBe(42);
    expect(getEventFixIndex(makeEvent({}))).toBeNull();
  });
});

describe('getTurnpointLabel', () => {
  it('labels SSS, ESS, Takeoff, Goal, and numbered turnpoints', () => {
    const task = makeTask(['TAKEOFF', 'SSS', undefined, 'ESS', undefined]);
    expect(getTurnpointLabel(null, 0)).toBe('TP1');
    expect(getTurnpointLabel(task, 0)).toBe('Takeoff');
    expect(getTurnpointLabel(task, 1)).toBe('SSS');
    expect(getTurnpointLabel(task, 2)).toBe('TP3');
    expect(getTurnpointLabel(task, 3)).toBe('ESS');
    expect(getTurnpointLabel(task, 4)).toBe('Goal');
    expect(getTurnpointLabel(task, 9)).toBe('TP10');
  });
});

describe('generateAltitudeSparkline', () => {
  it('returns empty string for fewer than two altitudes', () => {
    expect(generateAltitudeSparkline([])).toBe('');
    expect(generateAltitudeSparkline([1200])).toBe('');
  });

  it('handles flat altitude series without producing NaN', () => {
    const svg = generateAltitudeSparkline([1000, 1000, 1000]);
    expect(svg).toContain('<svg ');
    expect(svg).not.toContain('NaN');
  });

  it('downsamples long series while keeping the final altitude', () => {
    const altitudes = Array.from({ length: 1000 }, (_, i) => i);
    const svg = generateAltitudeSparkline(altitudes);
    expect(svg).toContain('viewBox="0 0 200 100"');
    expect(svg).toContain('L200.0,0.0');
  });
});
