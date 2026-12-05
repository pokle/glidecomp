/**
 * Which logger wrote a track, and which pilot that logger has flown for.
 *
 * `task_track.logger_id` (migration 0042) holds what `igcLoggerId()` reads out
 * of each file's A record: something unique to the device, the same on every
 * flight it records. That column IS the mapping from loggers to pilots. There
 * is no second table to keep in step with it: "who flies this logger?" is a
 * query over the tracks, so
 *
 *   - a pilot who is proposed the wrong name and files under another one has
 *     written a newer track, and the newest track answers next time;
 *   - a track that is replaced with another device's file, removed, or
 *     deactivated by the scorekeeper stops counting by itself.
 *
 * A LOGGER MAY PROPOSE, NEVER DISPOSE. It identifies a device and not a
 * person: trackers are lent, and a pilot flies a tracker one day and a phone
 * the next. Everything here hands back a pilot to show somebody, who then
 * says yes or picks another. Nothing may file, claim or link on the strength
 * of it without a person having seen the name. The same rule as names
 * (pilot-linker.ts), for the same reason. docs/track-submission.md, "Which
 * logger is this?".
 */

import { igcLoggerId } from "@glidecomp/engine";
import { findRegistrationsOfPilot } from "./pilot-linker";

/**
 * The column's "read, and the file names no device". NULL is "not read yet",
 * which the backfill below still owes an answer; this is an answer.
 */
export const NO_LOGGER_ID = "";

/** What the upload path stores for a file's text. */
export function loggerIdForStorage(igcText: string): string {
  return igcLoggerId(igcText) ?? NO_LOGGER_ID;
}

/** An ID a caller sent, if it could be one: `MFR:serial`, short, printable. */
export function isPlausibleLoggerId(value: string): boolean {
  return /^[A-Z0-9]{3}:[a-z0-9-]{3,64}$/.test(value);
}

// ---------------------------------------------------------------------------
// The backfill
// ---------------------------------------------------------------------------

/** The A record is the first line. This is far more than one line of text. */
const HEAD_CHARS = 2048;

/**
 * The logger ID of a track already in R2, reading only the start of it.
 *
 * `undefined` means "could not ask" — the read itself failed — and the caller
 * must leave the row unread so a later pass asks again (issue #481: a failure
 * to ask is not an answer). A missing or undecompressable object IS an answer:
 * there is nothing in it to read, now or later.
 */
export async function readStoredLoggerId(
  r2: R2Bucket,
  key: string
): Promise<string | undefined> {
  let object: R2ObjectBody | null;
  try {
    object = await r2.get(key);
  } catch {
    return undefined;
  }
  if (!object) return NO_LOGGER_ID;

  const reader = object.body.pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder("latin1");
  let head = "";
  try {
    while (head.length < HEAD_CHARS) {
      const { done, value } = await reader.read();
      if (done) break;
      head += decoder.decode(value, { stream: true });
    }
  } catch {
    // Not gzip, or cut short. Whatever was read before the fault still
    // counts: a truncated file's first line is intact.
  } finally {
    // The rest of the track is not wanted. Cancelling stops the download.
    reader.cancel().catch(() => {});
  }
  return loggerIdForStorage(head);
}

export interface LoggerScanResult {
  /** Rows this pass read and wrote an answer for. */
  scanned: number;
  /** How many of those named a device. */
  found: number;
  /** Rows still unread afterwards. */
  remaining: number;
}

/** R2 reads in flight at once. */
const SCAN_CONCURRENCY = 8;
/** Statements per D1 batch. */
const SCAN_WRITE_CHUNK = 50;

/**
 * Read the logger ID of up to `limit` tracks that have none recorded yet.
 *
 * This is the backfill for every track uploaded before migration 0042. The
 * hourly cron calls it until nothing is unread, after which it is one indexed
 * query that finds no rows. Safe to run at any time and from two places at
 * once: each write is guarded by `logger_id IS NULL`, so an upload that lands
 * mid-pass keeps the value it wrote itself.
 *
 * `limit` bounds the R2 reads, which are subrequests: a Worker invocation
 * gets 1,000 of them.
 */
export async function scanLoggerIds(
  db: D1Database,
  r2: R2Bucket,
  limit = 300
): Promise<LoggerScanResult> {
  const rows = await db
    .prepare(
      `SELECT task_track_id, igc_filename FROM task_track
       WHERE logger_id IS NULL ORDER BY task_track_id LIMIT ?`
    )
    .bind(limit)
    .all<{ task_track_id: number; igc_filename: string }>();

  const answers: { id: number; loggerId: string }[] = [];
  for (let i = 0; i < rows.results.length; i += SCAN_CONCURRENCY) {
    const slice = rows.results.slice(i, i + SCAN_CONCURRENCY);
    const read = await Promise.all(
      slice.map((row) => readStoredLoggerId(r2, row.igc_filename))
    );
    read.forEach((loggerId, n) => {
      if (loggerId !== undefined) answers.push({ id: slice[n].task_track_id, loggerId });
    });
  }

  for (let i = 0; i < answers.length; i += SCAN_WRITE_CHUNK) {
    await db.batch(
      answers.slice(i, i + SCAN_WRITE_CHUNK).map((a) =>
        db
          .prepare(
            "UPDATE task_track SET logger_id = ? WHERE task_track_id = ? AND logger_id IS NULL"
          )
          .bind(a.loggerId, a.id)
      )
    );
  }

  const left = await db
    .prepare("SELECT COUNT(*) AS n FROM task_track WHERE logger_id IS NULL")
    .first<{ n: number }>();

  return {
    scanned: answers.length,
    found: answers.filter((a) => a.loggerId !== NO_LOGGER_ID).length,
    remaining: left?.n ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Which pilot has this logger flown for?
// ---------------------------------------------------------------------------

/** The roster entry a logger points at, and why. */
export interface LoggerPilot {
  comp_pilot_id: number;
  registered_pilot_name: string;
  pilot_class: string;
  /**
   * `comp`: this logger's most recent track in THIS competition is this
   * pilot's. `account`: its most recent track anywhere belongs to an account
   * that is also on this roster.
   */
  via: "comp" | "account";
  /** The track that says so. Only for `comp`: another competition's task is
   * not this caller's to be told about. */
  last?: { task_id: number; task_name: string; task_date: string; uploaded_at: string };
}

/** Logger IDs one lookup may ask about. Each is a bound SQL parameter. */
export const MAX_LOGGERS_PER_LOOKUP = 25;

/**
 * One device flies for one pilot, and a lent one for two. An ID that has
 * flown for more people than this is not telling us who anybody is: a tracker
 * from a pool the organiser hands out afresh each day, or a header value that
 * was never unique to a device. It proposes nobody.
 */
const MAX_PILOTS_PER_LOGGER = 2;

/** Rows read for one lookup's loggers within a competition. */
const MAX_TRACK_ROWS = 2000;

/**
 * The pilot of this competition each logger most recently flew for.
 *
 * THE NEWEST TRACK WINS, and that one rule is how a wrong answer corrects
 * itself. Somebody who is proposed the wrong pilot and files under another
 * has written a newer track, so the next file from that logger proposes the
 * pilot they chose. Nothing is edited and nothing is remembered apart from
 * the tracks themselves.
 *
 * This competition's own tracks are asked first: an organiser hands a tracker
 * to one pilot for the event, and that outranks whoever had it last month.
 * Only when the logger has not flown here does another competition count, and
 * then only through an account (`pilot_id`) or the exact IDs and address that
 * account holds — never a name (pilot-linker.ts). An account with two entries
 * on this roster (one per class) is ambiguous, and ambiguity proposes nobody.
 *
 * Deactivated tracks do not count: the scorekeeper has said that file is not
 * this pilot's evidence.
 *
 * Returns an entry only for a logger that points at somebody. IDs that could
 * not be one, and anything past MAX_LOGGERS_PER_LOOKUP, are ignored.
 */
export async function findLoggerPilots(
  db: D1Database,
  compId: number,
  loggerIds: readonly string[]
): Promise<Map<string, LoggerPilot>> {
  const found = new Map<string, LoggerPilot>();
  const ids = [...new Set(loggerIds.filter(isPlausibleLoggerId))].slice(
    0,
    MAX_LOGGERS_PER_LOOKUP
  );
  if (ids.length === 0) return found;
  const placeholders = (list: readonly string[]) => list.map(() => "?").join(", ");

  // Newest first, so the first row seen for a logger is the answer and the
  // rest only say how many pilots it has flown for.
  const here = await db
    .prepare(
      `SELECT tt.logger_id, cp.comp_pilot_id, cp.registered_pilot_name, cp.pilot_class,
              t.task_id, t.name AS task_name, t.task_date, tt.uploaded_at
       FROM task_track tt
       JOIN task t ON t.task_id = tt.task_id
       JOIN comp_pilot cp ON cp.comp_pilot_id = tt.comp_pilot_id
       WHERE t.comp_id = ? AND tt.active = 1
         AND tt.logger_id IN (${placeholders(ids)})
       ORDER BY tt.uploaded_at DESC, tt.task_track_id DESC
       LIMIT ${MAX_TRACK_ROWS}`
    )
    .bind(compId, ...ids)
    .all<{
      logger_id: string;
      comp_pilot_id: number;
      registered_pilot_name: string;
      pilot_class: string;
      task_id: number;
      task_name: string;
      task_date: string;
      uploaded_at: string;
    }>();

  const pilotsOf = new Map<string, Set<number>>();
  for (const row of here.results) {
    let pilots = pilotsOf.get(row.logger_id);
    if (!pilots) {
      pilots = new Set();
      pilotsOf.set(row.logger_id, pilots);
      found.set(row.logger_id, {
        comp_pilot_id: row.comp_pilot_id,
        registered_pilot_name: row.registered_pilot_name,
        pilot_class: row.pilot_class,
        via: "comp",
        last: {
          task_id: row.task_id,
          task_name: row.task_name,
          task_date: row.task_date,
          uploaded_at: row.uploaded_at,
        },
      });
    }
    pilots.add(row.comp_pilot_id);
  }
  for (const [loggerId, pilots] of pilotsOf) {
    if (pilots.size > MAX_PILOTS_PER_LOGGER) found.delete(loggerId);
  }

  // Not flown here. Each one's most recent track anywhere, if that was filed
  // for somebody with an account. A logger that HAS flown here and was ruled
  // out above stays ruled out: this competition has already said it is shared.
  const rest = ids.filter((id) => !pilotsOf.has(id));
  if (rest.length === 0) return found;

  // "People" counts an account once however many competitions it has flown,
  // and every roster entry without an account as its own person: we cannot
  // know two of those are one pilot, and counting them apart only ever makes
  // this propose less.
  const elsewhere = await db
    .prepare(
      `WITH flown AS (
         SELECT tt.logger_id, cp.pilot_id, cp.comp_pilot_id, tt.uploaded_at, tt.task_track_id
         FROM task_track tt
         JOIN comp_pilot cp ON cp.comp_pilot_id = tt.comp_pilot_id
         WHERE tt.active = 1 AND tt.logger_id IN (${placeholders(rest)})
       )
       SELECT n.logger_id, n.pilot_id,
              (SELECT COUNT(DISTINCT COALESCE(f.pilot_id, -f.comp_pilot_id))
               FROM flown f WHERE f.logger_id = n.logger_id) AS people
       FROM (
         SELECT logger_id, pilot_id,
                ROW_NUMBER() OVER (
                  PARTITION BY logger_id
                  ORDER BY uploaded_at DESC, task_track_id DESC
                ) AS newest
         FROM flown
       ) n
       WHERE n.newest = 1 AND n.pilot_id IS NOT NULL`
    )
    .bind(...rest)
    .all<{ logger_id: string; pilot_id: number; people: number }>();

  // Two loggers of one pilot ask the roster once.
  const entriesOf = new Map<number, Awaited<ReturnType<typeof findRegistrationsOfPilot>>>();
  for (const row of elsewhere.results) {
    if (row.people > MAX_PILOTS_PER_LOGGER) continue;
    let entries = entriesOf.get(row.pilot_id);
    if (!entries) {
      entries = await findRegistrationsOfPilot(db, row.pilot_id, compId);
      entriesOf.set(row.pilot_id, entries);
    }
    if (entries.length !== 1) continue;
    found.set(row.logger_id, {
      comp_pilot_id: entries[0].comp_pilot_id,
      registered_pilot_name: entries[0].registered_pilot_name,
      pilot_class: entries[0].pilot_class,
      via: "account",
    });
  }
  return found;
}

/** {@link findLoggerPilots} for one logger. */
export async function findLoggerPilot(
  db: D1Database,
  compId: number,
  loggerId: string
): Promise<LoggerPilot | null> {
  return (await findLoggerPilots(db, compId, [loggerId])).get(loggerId) ?? null;
}
