import { describe, expect, it } from 'vitest';
import { altitudeTicks, niceAltitudeStep, niceTimeStep, timeTicks } from './chart-axis';

const metres = (m: number) => m;
const feet = (m: number) => m / 0.3048;

describe('niceAltitudeStep', () => {
  it('rounds to 1, 2 or 5 times a power of ten in the unit shown', () => {
    expect(niceAltitudeStep(900, 3, metres)).toBe(200);
    expect(niceAltitudeStep(1500, 3, metres)).toBe(500);
    // 1,000 m a tick is 3,281 ft: 2,000 ft, said in metres.
    expect(niceAltitudeStep(3000, 3, feet)).toBeCloseTo(609.6, 6);
  });
});

describe('niceTimeStep', () => {
  it('takes the first round step at least as long as the rough one', () => {
    expect(niceTimeStep(60, 4)).toBe(15);
    expect(niceTimeStep(240, 5)).toBe(60);
    expect(niceTimeStep(5000, 4)).toBe(240);
  });
});

describe('altitudeTicks', () => {
  it('labels round altitudes inside the range', () => {
    expect(altitudeTicks(450, 1350, 3, metres)).toEqual([600, 800, 1000, 1200]);
    expect(altitudeTicks(500, 500, 3, metres)).toEqual([]);
  });
});

describe('timeTicks', () => {
  it('starts on the next round minute of the clock', () => {
    const start = Date.UTC(2026, 0, 1, 12, 7);
    const minutes = (ms: number) => {
      const d = new Date(ms);
      return d.getUTCHours() * 60 + d.getUTCMinutes();
    };
    const ticks = timeTicks(start, start + 60 * 60000, 4, minutes).map((ms) =>
      new Date(ms).toISOString().slice(11, 16),
    );
    expect(ticks).toEqual(['12:15', '12:30', '12:45', '13:00']);
  });
});
