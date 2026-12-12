// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import type { TrackManifest } from '@glidecomp/engine';
import type { SceneFrame } from './scene-frame';

/**
 * A figure as the replay's instruments print it: a true minus (U+2212, as
 * wide as the plus in tabular figures, so a sign change does not shift the
 * row) and no "-0.0" or "+0.0" — a reading that rounds to zero has no sign to
 * show. Takes an already formatted figure (`FormattedValue.formatted`).
 */
export function signedFigure(figure: string): string {
  if (!/[1-9]/.test(figure)) return figure.replace(/^[+-]/, '');
  return figure.replace(/^-/, '−');
}

/** Glide ratio for display: '—' when not gliding, '∞' when level/climbing. */
export function fmtGlide(speed: number, climb: number): string {
  if (speed < 1) return '—';
  if (climb > -0.05) return '∞';
  const r = speed / -climb;
  return r > 40 ? '∞' : r.toFixed(1);
}

/**
 * The pilot's next turnpoint at replay time `tRel`, resolved from the packed
 * per-pilot reach times (before anything is reached, the start is next).
 * Aims at the optimised-line tagging point when available, like the 2D map.
 */
export function nextTurnpointTarget(
  manifest: Pick<TrackManifest, 'task' | 'pilots'>,
  frame: Pick<SceneFrame, 'latOfZ' | 'lonOfX'>,
  i: number,
  tRel: number,
): { name: string; lat: number; lon: number; altitude: number } | null {
  const task = manifest.task;
  if (!task) return null;
  let next = task.sssIndex ?? -1;
  for (const r of manifest.pilots[i].reached ?? []) {
    if (r.t > tRel) break;
    next = r.tp + 1;
  }
  if (next < 0 || next >= task.turnpoints.length) return null;
  const tp = task.turnpoints[next];
  if (tp.alt == null) return null;
  const opt = task.optimizedPath?.[next];
  return {
    name: tp.name || `TP${next + 1}`,
    lat: opt ? frame.latOfZ(opt.z) : tp.lat,
    lon: opt ? frame.lonOfX(opt.x) : tp.lon,
    altitude: tp.alt,
  };
}
