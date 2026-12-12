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
  it("combines the circles' wind as the task analysis does", () => {
    // Direction from the vector mean, speed the median estimate.
    const data = findLastThermalData([circle(0, 9, 5, 0), circle(10, 19, 5, 90)], fixes, 30);
    expect(data?.wind?.direction).toBeCloseTo(45, 6);
    expect(data?.wind?.speed).toBeCloseTo(5, 6);
  });

  it('takes the median speed, not the mean', () => {
    const data = findLastThermalData(
      [circle(0, 9, 4, 10), circle(10, 19, 5, 10), circle(20, 29, 30, 10)],
      fixes,
      40,
    );
    expect(data?.wind?.speed).toBeCloseTo(5, 6);
    expect(data?.wind?.direction).toBeCloseTo(10, 6);
  });

  it('reports the highest fix of the circles', () => {
    const data = findLastThermalData([circle(0, 9, 5, 0), circle(10, 19, 5, 90)], fixes, 30);
    expect(data?.maxAltitude).toBe(1019);
    expect(data?.circleCount).toBe(2);
  });
});
