import { describe, expect, it } from 'vitest';
import type { FlightEvent, IGCFix } from '@glidecomp/engine';
import { findLastThermalData } from './map-provider-shared';

const fixes = Array.from({ length: 40 }, (_, i) => ({
  time: new Date(Date.UTC(2026, 0, 1, 12, 0, i)),
  latitude: -36,
  longitude: 147,
  gnssAltitude: 1000 + i,
  pressureAltitude: 1000 + i,
  valid: true,
})) as unknown as IGCFix[];

const circle = (startIndex: number, endIndex: number, windSpeed: number, windDirection: number) =>
  ({
    type: 'circle_complete',
    segment: { startIndex, endIndex },
    details: { climbRate: 1.5, windSpeed, windDirection },
  }) as unknown as FlightEvent;

describe('findLastThermalData', () => {
  it("takes the vector mean of the circles' wind", () => {
    const data = findLastThermalData([circle(0, 9, 5, 0), circle(10, 19, 5, 90)], fixes, 30);
    expect(data?.wind?.direction).toBeCloseTo(45, 6);
    // Two 5 m/s winds a right angle apart: 5·cos 45°, not 5.
    expect(data?.wind?.speed).toBeCloseTo(5 * Math.SQRT1_2, 6);
  });

  it('finds no wind in circles drifting opposite ways', () => {
    const data = findLastThermalData([circle(0, 9, 5, 0), circle(10, 19, 5, 180)], fixes, 30);
    expect(data?.wind?.speed).toBeCloseTo(0, 6);
  });

  it('reports the highest fix of the circles', () => {
    const data = findLastThermalData([circle(0, 9, 5, 0), circle(10, 19, 5, 90)], fixes, 30);
    expect(data?.maxAltitude).toBe(1019);
    expect(data?.circleCount).toBe(2);
  });
});
