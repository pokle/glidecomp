/**
 * FAI S7F 2026 §9.4: "The smallest unit for time measurement is one second."
 * Crossings stay interpolated between fixes; the speed-section time rounds
 * each end to the nearest second before subtracting (issue #586).
 */
import { describe, it, expect } from 'bun:test';
import { resolveTurnpointSequence, toWholeSecondMs } from '../src/turnpoint-sequence';
import { destinationPoint } from '../src/geo';
import type { XCTask } from '../src/xctsk-parser';
import { createFix, BASE_TIME, type IGCFix } from './test-helpers';

const LAT = -36.0;
const LON = 147.0;
// ESS/goal 10 km due north of the start.
const ESS = destinationPoint(LAT, LON, 10_000, 0);

function task(timeGates?: string[]): XCTask {
  return {
    taskType: 'CLASSIC',
    version: 1,
    earthModel: 'WGS84',
    turnpoints: [
      { type: 'SSS', radius: 1000, waypoint: { name: 'START', lat: LAT, lon: LON } },
      { type: 'ESS', radius: 1000, waypoint: { name: 'GOAL', lat: ESS.lat, lon: ESS.lon } },
    ],
    sss: { type: 'RACE', direction: 'EXIT', ...(timeGates ? { timeGates } : {}) },
    goal: { type: 'CYLINDER' },
  };
}

/**
 * Fly due north from the start's centre at a steady 37 m every 3 s, so
 * neither boundary falls on a fix and both crossings land mid-second.
 */
function track(startSeconds = 0): IGCFix[] {
  const fixes: IGCFix[] = [];
  for (let i = 0; i * 37 <= 10_000; i++) {
    const p = destinationPoint(LAT, LON, i * 37, 0);
    fixes.push(createFix(startSeconds + i * 3, p.lat, p.lon));
  }
  return fixes;
}

describe('toWholeSecondMs', () => {
  it('rounds to the nearest second', () => {
    expect(toWholeSecondMs(12_000)).toBe(12_000);
    expect(toWholeSecondMs(12_499)).toBe(12_000);
    expect(toWholeSecondMs(12_500)).toBe(13_000);
    expect(toWholeSecondMs(12_999)).toBe(13_000);
  });
});

describe('speed-section time in whole seconds (S7F §9.4)', () => {
  it('rounds both crossings, then subtracts', () => {
    const r = resolveTurnpointSequence(task(), track());
    expect(r.sssReaching).not.toBeNull();
    expect(r.essReaching).not.toBeNull();
    const startMs = r.sssReaching!.time.getTime();
    const essMs = r.essReaching!.time.getTime();
    // The fixture really does put both crossings between whole seconds.
    expect(startMs % 1000).not.toBe(0);
    expect(essMs % 1000).not.toBe(0);

    expect(Number.isInteger(r.speedSectionTime)).toBe(true);
    expect(r.speedSectionTime).toBe(
      (Math.round(essMs / 1000) * 1000 - Math.round(startMs / 1000) * 1000) / 1000,
    );
    expect(r.speedSectionClock).toEqual({
      startMs: toWholeSecondMs(startMs),
      essMs: toWholeSecondMs(essMs),
    });
    expect((r.speedSectionClock!.essMs - r.speedSectionClock!.startMs) / 1000).toBe(
      r.speedSectionTime!,
    );
  });

  it('keeps the crossings themselves interpolated', () => {
    const r = resolveTurnpointSequence(task(), track());
    // Rounding is applied to the time, not written back into the reachings
    // that leading and arrival order read.
    expect(r.essReaching!.time.getTime()).not.toBe(r.speedSectionClock!.essMs);
  });

  it('times a gated race from the gate, which is already a whole second', () => {
    // The gate opens 30 s before the pilot leaves the centre, so they start
    // after it and the clock runs from the gate.
    const gate = new Date(BASE_TIME.getTime() - 30_000).toISOString().slice(11, 19);
    const r = resolveTurnpointSequence(task([gate]), track());
    expect(r.startGate).toBeDefined();
    expect(r.speedSectionClock!.startMs).toBe(r.startGate!.time.getTime());
    expect(r.speedSectionClock!.essMs).toBe(toWholeSecondMs(r.essReaching!.time.getTime()));
    expect(Number.isInteger(r.speedSectionTime)).toBe(true);
  });

  it('has no clock when the pilot never reaches ESS', () => {
    const r = resolveTurnpointSequence(task(), track().slice(0, 100));
    expect(r.speedSectionTime).toBeNull();
    expect(r.speedSectionClock).toBeUndefined();
  });
});
