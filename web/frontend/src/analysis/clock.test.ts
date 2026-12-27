import { afterEach, describe, expect, it } from 'vitest';
import { clockMinutesOfDay, clockZone, formatClock, setClockZone } from './clock';

// 01:30:05 UTC is 12:30:05 in Melbourne (AEDT, UTC+11) and 20:30:05 the day
// before in New York (EST, UTC-5).
const T = new Date('2026-02-07T01:30:05Z');

afterEach(() => setClockZone(null));

describe('formatClock', () => {
  it('reads in the competition zone once one is set', () => {
    setClockZone('Australia/Melbourne');
    expect(formatClock(T)).toBe('12:30:05');
    expect(formatClock(T, { seconds: false })).toBe('12:30');
  });

  it('is 24-hour with two-digit fields', () => {
    setClockZone('America/New_York');
    expect(formatClock(T)).toBe('20:30:05');
    setClockZone('UTC');
    expect(formatClock(new Date('2026-02-07T00:05:00Z'))).toBe('00:05:00');
  });

  it('takes a zone given for one call', () => {
    expect(formatClock(T, { timeZone: 'UTC' })).toBe('01:30:05');
    expect(() => formatClock(T, { timeZone: 'Not/AZone' })).not.toThrow();
  });

  it('ignores a zone the runtime does not know', () => {
    setClockZone('Not/AZone');
    expect(clockZone()).toBeUndefined();
    expect(() => formatClock(T)).not.toThrow();
  });
});

describe('clockMinutesOfDay', () => {
  it('counts from midnight in the clock zone', () => {
    setClockZone('Australia/Melbourne');
    expect(clockMinutesOfDay(T)).toBe(12 * 60 + 30);
  });
});
