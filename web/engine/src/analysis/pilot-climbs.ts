// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Every pilot's climbs after the start, one by one (analysis v41).
 *
 * The metrics boil a flight's climbs down to one number. The report card
 * draws two pilots' climbs side by side, so it needs the climbs themselves,
 * and it must not download and analyse a second tracklog to get them.
 *
 * A race only: an open-distance task has no start to count from.
 */

import type { FieldContext, FieldPilotClimbs, PilotClimbs } from './types';
import { fixMsAt, coarseLoggerGate, isOpenDistance, THERMAL_EDGE_MAX_INTERVAL_S } from './metrics/util';

/**
 * The climbs of each pilot who started, in the field's rank order. Undefined
 * when there is nothing to store: an open-distance task, or nobody started.
 */
export function buildPilotClimbs(field: FieldContext): FieldPilotClimbs | undefined {
  if (isOpenDistance(field)) return undefined;
  const gate = coarseLoggerGate(field, THERMAL_EDGE_MAX_INTERVAL_S);
  const pilots: PilotClimbs[] = [];
  for (const p of field.pilots) {
    if (p.sssMs === null) continue;
    const startMs = p.sssMs;
    const excluded = gate.excluded.get(p.trackFile);
    if (excluded) {
      pilots.push({
        trackFile: p.trackFile,
        startMs,
        climbs: null,
        ...(p.fixIntervalSeconds !== null ? { fixIntervalSeconds: p.fixIntervalSeconds } : {}),
      });
      continue;
    }
    pilots.push({
      trackFile: p.trackFile,
      startMs,
      climbs: p.thermals
        .map((t) => ({
          fromMs: fixMsAt(p, t.startIndex),
          toMs: fixMsAt(p, t.endIndex),
          gainMeters: Math.round(t.endAltitude - t.startAltitude),
          climbRate: Math.round(t.avgClimbRate * 100) / 100,
        }))
        // A climb the pilot was in as they started is kept whole; whoever
        // counts climbing time cuts it at the start.
        .filter((c) => c.toMs > startMs),
    });
  }
  return pilots.length > 0 ? { pilots } : undefined;
}
