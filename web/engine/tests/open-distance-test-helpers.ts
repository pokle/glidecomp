// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Fixtures for the open-distance analysis tests: one take-off cylinder, a
 * field scored by the real open-distance scorer, and tracks drawn by hand.
 * Shared by field-open-distance.test.ts (the window and the report) and
 * field-open-distance-metrics.test.ts (the distance-craft family).
 */

import { expect } from 'bun:test';
import type { IGCFix } from '../src/igc-parser';
import type { XCTask } from '../src/xctsk-parser';
import type { PilotFlight } from '../src/gap-scoring';
import { scoreOpenDistance } from '../src/open-distance-scoring';
import { buildFieldContext, type FieldContext, type TaskAnalysisReport } from '../src/analysis';
import { createFix, TEST_ORIGIN, DEG_LON_PER_M } from './field-test-helpers';

// Off the round kilometre on purpose: no fix of a 10 m/s track sits on the edge.
export const CYLINDER_RADIUS = 1_050;

/** One take-off cylinder at TEST_ORIGIN — the whole of an open-distance task. */
export function openDistanceTask(radius = CYLINDER_RADIUS): XCTask {
  return {
    taskType: 'OPEN-DISTANCE',
    version: 1,
    turnpoints: [
      {
        type: 'TAKEOFF',
        radius,
        waypoint: { name: 'LAUNCH', lat: TEST_ORIGIN.lat, lon: TEST_ORIGIN.lon, altSmoothed: 300 },
      },
    ],
  } as XCTask;
}

/**
 * A track through a list of [seconds, metres east of the take-off] points,
 * one fix every 10 s, moving in a straight line between them.
 */
export function along(points: Array<[number, number]>, altitude = 1500): IGCFix[] {
  const fixes: IGCFix[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [t0, e0] = points[i];
    const [t1, e1] = points[i + 1];
    const last = i === points.length - 2;
    for (let t = t0; last ? t <= t1 : t < t1; t += 10) {
      const east = e0 + ((e1 - e0) * (t - t0)) / (t1 - t0);
      fixes.push(createFix(t, TEST_ORIGIN.lat, TEST_ORIGIN.lon + east * DEG_LON_PER_M, altitude));
    }
  }
  return fixes;
}

/** An open-distance field, scored by the real scorer. */
export function openDistanceField(
  pilots: Array<{ name: string; fixes: IGCFix[] }>,
  task = openDistanceTask(),
): FieldContext {
  const flights: PilotFlight[] = pilots.map((p) => ({
    pilotName: p.name,
    trackFile: `${p.name}.igc`,
    fixes: p.fixes,
  }));
  return buildFieldContext(task, flights, scoreOpenDistance(task, flights), 'hg');
}

export function pilot(field: FieldContext, name: string) {
  const p = field.pilots.find((x) => x.trackFile === `${name}.igc`);
  expect(p).toBeDefined();
  return p!;
}

export function valueFor(report: TaskAnalysisReport, metricId: string, name: string) {
  const metric = report.metrics.find((m) => m.id === metricId)!;
  expect(metric).toBeDefined();
  const idx = report.pilots.findIndex((p) => p.trackFile === `${name}.igc`);
  expect(idx).toBeGreaterThanOrEqual(0);
  return metric.perPilot[idx].value;
}
