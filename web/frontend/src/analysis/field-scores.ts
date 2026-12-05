// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * What the whole-field view shows for scores, and where it came from.
 *
 * On a competition task the ranks and points are the task's PUBLISHED scores,
 * read from the score endpoint. Until 2026-12 the page scored the field
 * itself in the browser, and that run could disagree with the scores page: it
 * knew the comp's GAP parameters and not the task's or a class's own, it
 * scored every class as one field, and it knew no penalties, no manual
 * flights, no stop time and no withheld tracks.
 *
 * The browser still scores a sample and the reader's own files: those have
 * no published scores. It never scores a competition task. The page once had
 * a "what-if" dialog that re-scored a task under other GAP settings; it went
 * with this change, so that the page has one set of figures for a task.
 *
 * A result is paired to a track by the pilot's public `comp_pilot_id`, never
 * by name: two pilots can share a name, and a roster name can change.
 *
 * No DOM in here, so the rules can be tested.
 */

import type { TaskScoreResult } from '@glidecomp/engine';
import type { ClassScore, PilotScoreEntry } from '../react/comp/types';
import type { ScoreFetch } from '../published-scores';

/** A loaded track, as far as scores are concerned. */
export interface FieldTrack {
  /** The track's key on this page: `LoadedTrack.filename`. */
  key: string;
  /** The pilot's public id, when the track came from a competition. */
  compPilotId: string | null;
  pilotName: string;
}

/** One published result, and the loaded track it belongs to (if any). */
export interface PublishedRow {
  entry: PilotScoreEntry;
  /** Null for a pilot scored without a track here: a manual flight, or a
   *  track that failed to download. */
  trackKey: string | null;
}

export interface PublishedClass {
  score: ClassScore;
  rows: PublishedRow[];
}

export interface PublishedField {
  format: 'gap' | 'open_distance';
  classes: PublishedClass[];
  /** Tracks the published scores do not name. Shown with no rank: the page
   *  does not rank a pilot by a guess of its own. */
  unranked: FieldTrack[];
}

/**
 * Read a score endpoint body and pair each result to its track.
 *
 * Null when the body is not a score body at all. A pilot entry without an id,
 * a rank or a total is left out, never guessed; its track then shows as
 * unranked. Every other field of an entry may be absent on a body stored
 * before the field existed, and the table prints a dash for it.
 */
export function pairPublishedField(body: unknown, tracks: FieldTrack[]): PublishedField | null {
  if (!body || typeof body !== 'object') return null;
  const { scoring_format, class_scores } = body as {
    scoring_format?: unknown;
    class_scores?: unknown;
  };
  if (!Array.isArray(class_scores)) return null;

  const trackByPilot = new Map<string, FieldTrack>();
  for (const track of tracks) {
    if (track.compPilotId !== null && !trackByPilot.has(track.compPilotId)) {
      trackByPilot.set(track.compPilotId, track);
    }
  }

  const ranked = new Set<string>();
  const classes: PublishedClass[] = [];
  for (const cls of class_scores as (Partial<ClassScore> | null)[]) {
    if (!cls || !Array.isArray(cls.pilots)) continue;
    const rows: PublishedRow[] = [];
    for (const entry of cls.pilots as Partial<PilotScoreEntry>[]) {
      if (
        typeof entry?.comp_pilot_id !== 'string' ||
        typeof entry.rank !== 'number' ||
        typeof entry.total_score !== 'number'
      ) {
        continue;
      }
      const track = trackByPilot.get(entry.comp_pilot_id);
      if (track) ranked.add(track.key);
      rows.push({ entry: entry as PilotScoreEntry, trackKey: track?.key ?? null });
    }
    classes.push({ score: cls as ClassScore, rows });
  }

  return {
    format: scoring_format === 'open_distance' ? 'open_distance' : 'gap',
    classes,
    unranked: tracks.filter((t) => !ranked.has(t.key)),
  };
}

/** Which figures the whole-field view is showing. */
export type FieldScoreMode =
  /** The task's published scores. */
  | 'published'
  /** A competition task whose scores could not be fetched or read. */
  | 'unavailable'
  /** A competition task the server says has no scores. */
  | 'none'
  /** Not a competition task: a sample, or the reader's own files. */
  | 'local';

/**
 * Decide what the whole-field view shows.
 *
 * The one rule that matters: a competition task is never scored in the
 * browser. A fetch that failed, or a body that could not be read, is
 * "unavailable", and is never covered up with a local score.
 */
export function fieldScoreMode(input: {
  /** The page was opened on a competition task. */
  compTask: boolean;
  /** How the score fetch ended. */
  fetched: ScoreFetch['status'];
  /** The fetched body read as a score body. */
  readable: boolean;
}): FieldScoreMode {
  if (!input.compTask) return 'local';
  if (input.fetched === 'none') return 'none';
  if (input.fetched === 'ok' && input.readable) return 'published';
  return 'unavailable';
}

/** A track's place in the field, for the map. */
export interface TrackStanding {
  trackKey: string;
  pilotName: string;
  /** Null for a track with no result: drawn, never ranked. */
  rank: number | null;
  /** Start-of-speed-section time (epoch ms) when the scorer found one. The
   *  map's scrubber lines the tracks up on it. */
  sssTime?: number | null;
}

/**
 * The published standings of the loaded tracks: ranked pilots first, best
 * rank first. Two classes each have a rank 1, so equal ranks fall back to the
 * better total, then the name. Unranked tracks go last, by name.
 */
export function publishedStandings(field: PublishedField): TrackStanding[] {
  const best = new Map<string, { entry: PilotScoreEntry; trackKey: string }>();
  for (const cls of field.classes) {
    for (const row of cls.rows) {
      if (row.trackKey === null) continue;
      const seen = best.get(row.trackKey);
      if (!seen || row.entry.rank < seen.entry.rank) {
        best.set(row.trackKey, { entry: row.entry, trackKey: row.trackKey });
      }
    }
  }
  const ranked = [...best.values()].sort(
    (a, b) =>
      a.entry.rank - b.entry.rank ||
      b.entry.total_score - a.entry.total_score ||
      pilotName(a.entry).localeCompare(pilotName(b.entry)),
  );
  const unranked = [...field.unranked].sort((a, b) => a.pilotName.localeCompare(b.pilotName));
  return [
    ...ranked.map(({ entry, trackKey }) => ({ trackKey, pilotName: pilotName(entry), rank: entry.rank })),
    ...unranked.map((t) => ({ trackKey: t.key, pilotName: t.pilotName, rank: null })),
  ];
}

function pilotName(entry: PilotScoreEntry): string {
  return typeof entry.pilot_name === 'string' ? entry.pilot_name : '';
}

/** The standings of a score computed in the browser, in the scorer's order. */
export function localStandings(result: TaskScoreResult): TrackStanding[] {
  return result.pilotScores.map((ps) => ({
    trackKey: ps.trackFile,
    pilotName: ps.pilotName,
    rank: ps.rank,
    sssTime: ps.turnpointResult?.sssReaching?.time.getTime() ?? null,
  }));
}

/** Every track with no rank, for a field whose scores are not to hand. */
export function unrankedStandings(tracks: FieldTrack[]): TrackStanding[] {
  return tracks.map((t) => ({ trackKey: t.key, pilotName: t.pilotName, rank: null }));
}

/**
 * The tracks in standing order, so the map's colours run from the leader to
 * the last pilot. A track the standings do not name keeps its place at the
 * end. `shown` narrows it to the tracks the reader ticked (null = all).
 */
export function tracksInStandingOrder<T extends { filename: string }>(
  tracks: T[],
  standings: TrackStanding[],
  shown: Set<string> | null = null,
): T[] {
  const place = new Map(standings.map((s, i) => [s.trackKey, i]));
  return tracks
    .filter((t) => shown === null || shown.has(t.filename))
    .map((track, i) => ({ track, at: place.get(track.filename) ?? standings.length + i }))
    .sort((a, b) => a.at - b.at)
    .map(({ track }) => track);
}

/** The furthest scored distance in the published field, in metres. */
export function bestPublishedDistance(field: PublishedField): number {
  let best = 0;
  for (const cls of field.classes) {
    for (const { entry } of cls.rows) {
      const d = field.format === 'open_distance' ? entry.total_score : entry.flown_distance;
      if (typeof d === 'number' && d > best) best = d;
    }
  }
  return best;
}

/** The published row of a track, if the scores name its pilot. */
export function publishedEntryFor(field: PublishedField, trackKey: string): PilotScoreEntry | null {
  for (const cls of field.classes) {
    for (const row of cls.rows) {
      if (row.trackKey === trackKey) return row.entry;
    }
  }
  return null;
}
