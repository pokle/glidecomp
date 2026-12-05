/**
 * A track is filed on the day it was flown, and on no other.
 *
 * Until 2026-12 a wrong-day file was STORED and then withheld from scoring
 * (track-quality.ts). Withholding worked: on Big K 2026 a pilot's Day 1 and
 * Day 2 flights were uploaded to Day 4 and Day 5, flagged, and scored 0. But
 * they stayed on file, so Day 4 — a day nobody else had a track for — showed
 * a pilot, and a third file, one day out, was scored outright until its pilot
 * replaced it. The owner's decision (5 December 2026): the situation must be
 * impossible, for everyone, organisers included, with no exception.
 *
 * So this module is the ONE place the server decides whether a tracklog may
 * sit on a task, and every path that puts one there asks it:
 *
 * - the upload pipeline (`ingestTrackSubmission`, behind the self, on-behalf
 *   and anonymous routes — and so behind API keys, which use those routes);
 * - moving a track to another task (`POST …/igc/:comp_pilot_id/move`).
 *
 * `test/track-day-doors.test.ts` fails when a file outside that list writes a
 * track's task, so a new door cannot forget the rule.
 *
 * Two independent refusals:
 *
 * 1. THE DAY. `judgeTrackDay()` in the engine is the rule — the same function
 *    track quality uses on the read path, so a track cannot be accepted here
 *    and then called "from a different day" by the scorer, or the reverse. A
 *    file with no date header names no day and is refused as such.
 * 2. THE FILE. The same bytes already on file for ANOTHER task of the
 *    competition. One flight cannot count for two days, and this needs no
 *    dates at all. (The same bytes for the same pilot and task is not this:
 *    it is a re-send, answered `duplicate: true` before this is asked.)
 *
 * What it does not cover, because neither is a file arriving: an organiser
 * changing a task's date, or a competition's zone, under tracks already on
 * file. The engine's check then withholds them on the read path, and
 * `web/scripts/find-misfiled-tracks.ts` lists them.
 */

import { judgeTrackDay } from "@glidecomp/engine";
import type { IGCFile } from "@glidecomp/engine";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * "Mon 30 Nov 2026" for a "YYYY-MM-DD" calendar day. Built from numbers, never
 * from `Intl` words, so it reads the same in every runtime (docs/ssr.md).
 */
export function formatCalendarDay(day: string): string {
  const ms = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return day;
  const d = new Date(ms);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Why a tracklog may not sit on a task. */
export type TrackPlacementRefusal =
  | { kind: "wrong_day"; message: string; flight_day: string; task_day: string }
  | { kind: "no_flight_date"; message: string }
  | { kind: "on_another_task"; message: string; other_task_name: string };

/**
 * May this file be this task's track? Null when it may.
 *
 * `igc` is the parsed file, or null for one the parser could not read. A file
 * with no flight in it has no day to be wrong about: it is stored and seated
 * at 0 as "Track holds no flight" (track-quality's `no-fixes`), as before.
 * The second refusal still applies to it.
 */
export async function trackPlacementRefusal(
  db: D1Database,
  opts: {
    compId: number;
    taskId: number;
    igc: IGCFile | null;
    /** SHA-256 (hex) of the raw IGC text. */
    igcSha256: string;
    /** A move's own row: the track being moved is not "another task's". */
    ignoreTaskTrackId?: number;
  }
): Promise<TrackPlacementRefusal | null> {
  const { compId, taskId, igc, igcSha256, ignoreTaskTrackId = -1 } = opts;

  const task = await db
    .prepare(
      `SELECT t.name, t.task_date, c.timezone
       FROM task t JOIN comp c ON c.comp_id = t.comp_id
       WHERE t.task_id = ? AND t.comp_id = ?`
    )
    .bind(taskId, compId)
    .first<{ name: string; task_date: string; timezone: string | null }>();

  if (task && igc && igc.fixes.length > 0) {
    const verdict = judgeTrackDay(igc.fixes, igc.header, {
      taskDate: task.task_date,
      timeZone: task.timezone ?? undefined,
    });
    if (verdict.kind === "no-date") {
      return {
        kind: "no_flight_date",
        message: "This file does not say which day it was flown, so we cannot accept it.",
      };
    }
    if (verdict.kind === "wrong-day" && verdict.flightDay) {
      return {
        kind: "wrong_day",
        message:
          `This track was flown on ${formatCalendarDay(verdict.flightDay)}. ` +
          `${task.name} is ${formatCalendarDay(verdict.taskDay)}. ` +
          `A track can only be filed on the day it was flown.`,
        flight_day: verdict.flightDay,
        task_day: verdict.taskDay,
      };
    }
  }

  // Only an ACTIVE track speaks for a task: one the scorekeeper deactivated
  // is no longer that day's evidence.
  const elsewhere = await db
    .prepare(
      `SELECT t.name FROM task_track tt
       JOIN task t ON t.task_id = tt.task_id
       WHERE t.comp_id = ? AND tt.task_id != ? AND tt.active = 1 AND tt.igc_sha256 = ?
         AND tt.task_track_id != ?
       ORDER BY t.task_date, t.task_id LIMIT 1`
    )
    .bind(compId, taskId, igcSha256, ignoreTaskTrackId)
    .first<{ name: string }>();
  if (elsewhere) {
    return {
      kind: "on_another_task",
      message:
        `This track is already on file for ${elsewhere.name}. ` +
        `One flight cannot count for two days.`,
      other_task_name: elsewhere.name,
    };
  }

  return null;
}
