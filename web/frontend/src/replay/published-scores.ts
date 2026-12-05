// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * The replay's ranks and results, read from the task's published scores.
 *
 * The replay bundle holds tracks and no results. Until 2026-12 it ranked the
 * field itself with a GAP run at pack time, whatever the competition's
 * format: an open-distance task scored 0 for every pilot, and every pilot
 * wore rank 1. A second scorer can also disagree with the first on a GAP
 * task (penalties, classes, a task's own parameters). So the replay asks the
 * score endpoint, the one the scores page reads, and pairs each result to
 * its track by the pilot's public id.
 *
 * A pilot with no published result gets no rank chip. That is the honest
 * reading of "not scored", and it is also what a failed fetch leaves behind:
 * the replay is still a replay without its ranks.
 */

import type { TrackPilotMeta } from '@glidecomp/engine';

export type ScoringFormat = 'gap' | 'open_distance';

export interface PublishedResult {
  /** 1-based rank within the pilot's class. */
  rank: number;
  /** Total points (GAP), or metres (open distance). */
  score: number;
}

export interface PublishedScores {
  format: ScoringFormat;
  /** Keyed by the pilot's public comp_pilot id — `TrackPilotMeta.id`. */
  byPilot: Map<string, PublishedResult>;
}

/** The fields of the score endpoint's body that the replay reads. */
interface ScoreBody {
  scoring_format?: unknown;
  class_scores?: unknown;
}

/**
 * Read a score endpoint body. Null when it is not a score body at all; a
 * pilot entry with a missing field is left out, never guessed.
 */
export function readPublishedScores(body: unknown): PublishedScores | null {
  if (!body || typeof body !== 'object') return null;
  const { scoring_format, class_scores } = body as ScoreBody;
  if (!Array.isArray(class_scores)) return null;
  const byPilot = new Map<string, PublishedResult>();
  for (const cls of class_scores) {
    const pilots = (cls as { pilots?: unknown } | null)?.pilots;
    if (!Array.isArray(pilots)) continue;
    for (const p of pilots as {
      comp_pilot_id?: unknown;
      rank?: unknown;
      total_score?: unknown;
    }[]) {
      if (
        typeof p?.comp_pilot_id === 'string' &&
        typeof p.rank === 'number' &&
        typeof p.total_score === 'number'
      ) {
        byPilot.set(p.comp_pilot_id, { rank: p.rank, score: p.total_score });
      }
    }
  }
  return {
    format: scoring_format === 'open_distance' ? 'open_distance' : 'gap',
    byPilot,
  };
}

/**
 * Set every pilot's rank and score from the published scores, in place. A
 * pilot the scores do not name loses any rank it carried: a bundle packed
 * before this change still holds the old pack-time ranks, and they must not
 * show beside published ones.
 */
export function applyPublishedScores(
  pilots: TrackPilotMeta[],
  scores: PublishedScores | null,
): void {
  for (const p of pilots) {
    const result = scores?.byPilot.get(p.id);
    if (result) {
      p.rank = result.rank;
      p.score = result.score;
    } else {
      delete p.rank;
      delete p.score;
    }
  }
}

/**
 * Legend order: published rank, best first. Two classes each have a rank 1,
 * so equal ranks fall back to the better score, then the name. Pilots with
 * no rank go last, by name.
 */
export function legendOrder(pilots: TrackPilotMeta[]): number[] {
  return pilots
    .map((_, i) => i)
    .sort((a, b) => {
      const pa = pilots[a];
      const pb = pilots[b];
      if (pa.rank != null && pb.rank != null) {
        if (pa.rank !== pb.rank) return pa.rank - pb.rank;
        const byScore = (pb.score ?? 0) - (pa.score ?? 0);
        if (byScore !== 0) return byScore;
      } else if (pa.rank != null) {
        return -1;
      } else if (pb.rank != null) {
        return 1;
      }
      return pa.name.localeCompare(pb.name);
    });
}

/**
 * A pilot's result as text. Open distance scores metres, so it reads as a
 * distance in the reader's unit; GAP reads as whole points, with "pts" where
 * `withUnit` asks for it. Empty for a pilot with no published result.
 */
export function resultLabel(
  score: number | undefined,
  format: ScoringFormat,
  formatDistance: (metres: number) => string,
  withUnit: boolean,
): string {
  if (score == null) return '';
  if (format === 'open_distance') return formatDistance(score);
  const points = String(Math.round(score));
  return withUnit ? `${points} pts` : points;
}

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;

/**
 * Fetch a task's published scores. `comp` is the id as the page's URL carries
 * it, share key included, so a hidden competition answers its link holder.
 *
 * A dropped request or a 5xx is retried, because a failure to ask is not an
 * answer. A 4xx is an answer (no such task, or no route to score) and ends
 * it. Null in every failing case: the replay then shows no ranks.
 */
export async function fetchPublishedScores(
  comp: string,
  task: string,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
  delayMs: number = RETRY_DELAY_MS,
): Promise<PublishedScores | null> {
  const url = `/api/comp/${encodeURIComponent(comp)}/task/${encodeURIComponent(task)}/score`;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delayMs * attempt));
    try {
      const res = await fetcher(url, { credentials: 'include' });
      if (res.ok) return readPublishedScores(await res.json());
      if (res.status < 500) return null;
    } catch {
      // dropped request: ask again
    }
  }
  return null;
}
