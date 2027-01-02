/**
 * The tracks that were replaced, kept so that they can be put back.
 *
 * `task_track` holds the one track on file for a pilot on a task. When
 * another file replaces it, the row it held is copied to `task_track_version`
 * (migration 0046) in the same transaction, and its IGC file stays in R2.
 * For 30 days the pilot can put it back from the link in the email that told
 * them (routes/track-restore.ts), and an organiser from the pilot's page on
 * the task. The swap itself is track-restore.ts.
 *
 * Three rules hold this up, and each has one owner here:
 *
 * - **An upload never writes over a file.** Every upload has an R2 key of its
 *   own (`newTrackKey`).
 * - **An earlier track is never dropped to make room for a newer one.** The
 *   oldest is the one worth keeping. Where there is no room, the REPLACEMENT
 *   is refused (`keptLimitFor`).
 * - **The key in the emailed link is stored only as its hash**, and travels in
 *   the link's fragment, which a browser never sends to a server.
 */

import { sha256Hex } from "./lib/sha256";

/** How long a replaced track is kept. */
export const KEPT_DAYS = 30;
const KEPT_MS = KEPT_DAYS * 24 * 60 * 60 * 1000;

/** Rows the hourly job deletes at a time. */
const PURGE_BATCH = 200;

/** Who is replacing a track, as far as these rules care. */
export type Replacer =
  /** The pilot whose registration it is, signed in. */
  | "pilot"
  /** The account linked to the pilot's entry, where that link is not
   *  confirmed (worker-kit's entry-links.ts). */
  | "unconfirmed"
  /** An organiser of the competition. */
  | "organiser"
  /** Another pilot, signed in. */
  | "other"
  /** Nobody signed in. */
  | "anonymous";

/**
 * How many earlier tracks may be kept before this caller's replacement is
 * refused. Lower for a caller who is neither the pilot nor an organiser, so
 * that nobody else can use up the pilot's own room.
 */
export function keptLimitFor(replacer: Replacer): number {
  return replacer === "pilot" || replacer === "organiser" ? 30 : 10;
}

/** The R2 key for one upload. Never the key of an earlier one. */
export function newTrackKey(compId: number, taskId: number, compPilotId: number): string {
  return `c/${compId}/t/${taskId}/${compPilotId}-${crypto.randomUUID()}.igc`;
}

/** The columns a track carries with its file, in both tables. */
export interface TrackFileColumns {
  igc_filename: string;
  uploaded_at: string;
  file_size: number;
  igc_pilot_name: string | null;
  igc_sha256: string | null;
  logger_id: string | null;
  uploaded_by_user_id: string | null;
  uploaded_by_name: string | null;
  quality_override: number;
}

export const TRACK_FILE_COLUMNS = [
  "igc_filename",
  "uploaded_at",
  "file_size",
  "igc_pilot_name",
  "igc_sha256",
  "logger_id",
  "uploaded_by_user_id",
  "uploaded_by_name",
  "quality_override",
] as const satisfies readonly (keyof TrackFileColumns)[];

/**
 * The statement that keeps the track a row holds now. It goes in the same
 * batch as the update that replaces it, ahead of it. Both name the task and the
 * file that the rules were asked about, so a row that has changed since, or has
 * moved to another task, is left alone and the caller asks again.
 */
export function keepCurrentTrack(
  db: D1Database,
  track: { task_track_id: number; task_id: number; igc_filename: string },
  replacedAt: string
): D1PreparedStatement {
  const columns = TRACK_FILE_COLUMNS.join(", ");
  return db
    .prepare(
      `INSERT INTO task_track_version (task_track_id, ${columns}, replaced_at)
       SELECT task_track_id, ${columns}, ? FROM task_track
        WHERE task_track_id = ? AND task_id = ? AND igc_filename = ?`
    )
    .bind(replacedAt, track.task_track_id, track.task_id, track.igc_filename);
}

/**
 * The statements that put one pilot's track, with the earlier tracks it
 * replaced, under another track of the same task, and take its row away
 * (pilot-merge.ts: two entries for one pilot, each with a track on the task).
 * The track becomes an earlier track of the other one, kept for 30 days from
 * now. They go in a batch that has made sure both rows are as they were read.
 *
 * Its penalty goes with the row: a penalty was given to the result it was part
 * of, and an earlier track has none. The caller says so in the log.
 */
export function keepTrackUnder(
  db: D1Database,
  fromTrackId: number,
  underTrackId: number,
  replacedAt: string
): D1PreparedStatement[] {
  const columns = TRACK_FILE_COLUMNS.join(", ");
  return [
    db
      .prepare(
        `UPDATE task_track_version SET task_track_id = ?, restore_key_hash = NULL
         WHERE task_track_id = ?`
      )
      .bind(underTrackId, fromTrackId),
    db
      .prepare(
        `INSERT INTO task_track_version (task_track_id, ${columns}, replaced_at)
         SELECT ?, ${columns}, ? FROM task_track WHERE task_track_id = ?`
      )
      .bind(underTrackId, replacedAt, fromTrackId),
    // A pilot who asked that only somebody signed in may replace their track
    // asked it of the task, whichever entry it was under.
    db
      .prepare(
        `UPDATE task_track SET replace_needs_sign_in = 1
         WHERE task_track_id = ?
           AND EXISTS (SELECT 1 FROM task_track other
                       WHERE other.task_track_id = ? AND other.replace_needs_sign_in = 1)`
      )
      .bind(underTrackId, fromTrackId),
    db.prepare("DELETE FROM task_track WHERE task_track_id = ?").bind(fromTrackId),
  ];
}

/**
 * What the API calls one file (`version_id`). It names the file and not the
 * row, because restoring one makes the rows change places: asked twice for
 * the same track, the second time finds it on file already.
 */
export async function trackFileId(row: { igc_filename: string }): Promise<string> {
  return (await sha256Hex(row.igc_filename)).slice(0, 32);
}

/** The kept track that a `version_id` names, or null. */
export async function versionNamed(
  versions: TrackVersion[],
  versionId: string
): Promise<TrackVersion | null> {
  for (const version of versions) {
    if ((await trackFileId(version)) === versionId) return version;
  }
  return null;
}

export interface TrackVersion extends TrackFileColumns {
  task_track_version_id: number;
  task_track_id: number;
  replaced_at: string;
}

/** The oldest `replaced_at` that is still kept. */
function keptSince(now: Date): string {
  return new Date(now.getTime() - KEPT_MS).toISOString();
}

/** When a kept track is deleted. */
export function keptUntil(replacedAt: string): string {
  return new Date(new Date(replacedAt).getTime() + KEPT_MS).toISOString();
}

/** The earlier tracks of these rows of `task_track`, most recently replaced first. */
export async function keptVersions(
  db: D1Database,
  /** A clause over `task_track_version v`. */
  where: string,
  binds: unknown[],
  now: Date = new Date()
): Promise<TrackVersion[]> {
  const rows = await db
    .prepare(
      `SELECT v.task_track_version_id, v.task_track_id, v.replaced_at,
              ${TRACK_FILE_COLUMNS.map((c) => `v.${c}`).join(", ")}
       FROM task_track_version v
       WHERE v.replaced_at > ? AND (${where})
       ORDER BY v.replaced_at DESC, v.task_track_version_id DESC`
    )
    .bind(keptSince(now), ...binds)
    .all<TrackVersion>();
  return rows.results;
}

/** How many earlier tracks a row of `task_track` has. */
export async function countKept(
  db: D1Database,
  taskTrackId: number,
  now: Date = new Date()
): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM task_track_version WHERE task_track_id = ? AND replaced_at > ?")
    .bind(taskTrackId, keptSince(now))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// ── The emailed link ────────────────────────────────────────────────────────

/** 32 random bytes, base64url: 43 characters. */
const RESTORE_KEY = /^[A-Za-z0-9_-]{43}$/;

function newRestoreKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Give one kept track a key, and return the link that carries it. The key is
 * after the `#`, so it is in no request, no `Referer` and no access log; the
 * page posts it to the API. Opening the link changes nothing, because mail
 * scanners open every link: the page has a button.
 *
 * Null when the track that replaced it is no longer the one that counts. What
 * came after has its own notice, or is an organiser's ruling.
 */
export async function restoreLink(
  db: D1Database,
  versionId: number,
  origin: string,
  /** The address the message goes to. */
  sentTo: string,
  /** The file that replaced it. */
  replacedBy: string,
  now: Date = new Date()
): Promise<string | null> {
  const key = newRestoreKey();
  const written = await db
    .prepare(
      `UPDATE task_track_version
       SET restore_key_hash = ?, restore_key_sent_to = ?, restore_key_expires_at = ?
       WHERE task_track_version_id = ?
         AND EXISTS (SELECT 1 FROM task_track tt
                     WHERE tt.task_track_id = task_track_version.task_track_id
                       AND tt.igc_filename = ? AND tt.active = 1)`
    )
    .bind(
      await sha256Hex(key),
      await addressHash(key, sentTo),
      keptUntil(now.toISOString()),
      versionId,
      replacedBy
    )
    .run();
  return written.meta.changes ? `${origin}/restore-track#${key}` : null;
}

/** Hashed with the key, which is not stored, so that the row cannot be matched
 * with a list of addresses. */
const addressHash = (key: string, address: string) =>
  sha256Hex(`${key}:${address.trim().toLowerCase()}`);

/**
 * The kept track a link's key was issued for, or null. The link ends:
 *
 * - 30 days after it was sent, however often it is used. (A restore starts
 *   the 30 days of the track it displaces, not the link's);
 * - when the address it went to is no longer one of the pilot's: the
 *   organiser corrected it, or it was the address of an account whose link is
 *   gone or is not confirmed;
 * - when an organiser rules on the pilot's result (`endRestoreLinks`).
 *
 * The caller answers all of these, and a key that never was, in one way.
 */
export async function versionForKey(
  db: D1Database,
  key: string,
  now: Date = new Date()
): Promise<TrackVersion | null> {
  if (!RESTORE_KEY.test(key)) return null;
  const hash = await sha256Hex(key);
  const [version] = await keptVersions(
    db,
    "v.restore_key_hash = ? AND v.restore_key_expires_at > ?",
    [hash, now.toISOString()],
    now
  );
  if (!version) return null;
  const sent = await db
    .prepare(
      `SELECT v.restore_key_sent_to AS sent_to, cp.registered_pilot_email,
              CASE WHEN cp.link_basis IS NOT NULL THEN u.email END AS account_email
       FROM task_track_version v
       JOIN task_track tt ON tt.task_track_id = v.task_track_id
       JOIN comp_pilot cp ON cp.comp_pilot_id = tt.comp_pilot_id
       LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id
       LEFT JOIN "user" u ON u.id = p.user_id
       WHERE v.task_track_version_id = ?`
    )
    .bind(version.task_track_version_id)
    .first<{
      sent_to: string | null;
      registered_pilot_email: string | null;
      account_email: string | null;
    }>();
  for (const address of [sent?.registered_pilot_email, sent?.account_email]) {
    if (address && (await addressHash(key, address)) === sent?.sent_to) return version;
  }
  return null;
}

/**
 * End every link to a pilot's earlier tracks on a task. An organiser who
 * replaces or restores the track, or puts a status or a manual flight in its
 * place, has ruled on the pilot's result, and a link sent before that must not
 * undo the ruling.
 */
export function endRestoreLinks(
  db: D1Database,
  taskId: number,
  compPilotId: number
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE task_track_version SET restore_key_hash = NULL
       WHERE restore_key_hash IS NOT NULL
         AND task_track_id = (SELECT task_track_id FROM task_track
                              WHERE task_id = ? AND comp_pilot_id = ?)`
    )
    .bind(taskId, compPilotId);
}

// ── The hourly job ──────────────────────────────────────────────────────────

/** So that a restore which read its track in the last minute of the 30 days
 * has finished before the file can go. */
const PURGE_GRACE_MS = 60 * 60 * 1000;

/**
 * Delete the tracks that were replaced more than 30 days ago, file first. A
 * storage failure leaves the row, so the next hour tries again: deleting the
 * row first would leave a file that nothing names.
 */
export async function purgeReplacedTracks(
  db: D1Database,
  r2: R2Bucket,
  now: Date = new Date()
): Promise<number> {
  const before = keptSince(new Date(now.getTime() - PURGE_GRACE_MS));
  let purged = 0;
  for (;;) {
    const { results } = await db
      .prepare(
        `SELECT task_track_version_id AS id, igc_filename AS key FROM task_track_version
         WHERE replaced_at <= ? ORDER BY task_track_version_id LIMIT ?`
      )
      .bind(before, PURGE_BATCH)
      .all<{ id: number; key: string }>();
    if (results.length === 0) return purged;
    await r2.delete(results.map((r) => r.key));
    // The rows just read are the lowest ids that have expired, so the last of
    // them bounds the delete.
    await db
      .prepare("DELETE FROM task_track_version WHERE replaced_at <= ? AND task_track_version_id <= ?")
      .bind(before, results[results.length - 1].id)
      .run();
    purged += results.length;
  }
}
