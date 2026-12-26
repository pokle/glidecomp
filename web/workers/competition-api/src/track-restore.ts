/**
 * Putting an earlier track back: the one swap behind both ways of asking for
 * it, the link in the pilot's email (routes/track-restore.ts) and the
 * organiser's button (routes/igc.ts).
 *
 * The two files change places. The earlier one becomes the track on file,
 * with its own upload record and the organiser's ruling on it, and the one it
 * displaces is kept in its place for 30 days. So a restore can be undone the
 * same way, and it takes no more room than before.
 *
 * It asks the question an upload asks before it puts a file on a task,
 * `trackPlacementRefusal()`: the earlier track may be from before that rule,
 * or the row may have moved to another task since.
 */

import { ANONYMOUS_ACTOR_NAME, audit } from "./audit";
import type { AuthUser } from "./env";
import { validateAndDecompressIgc } from "./igc-validation";
import { afterResponse } from "./lib/after-response";
import { applyStatusOnTrackUpload } from "./routes/pilot-status";
import { bumpAndRevalidateScores, type ScoreStoreContext } from "./score-store";
import { fetchIgcFile } from "./scoring/track-store";
import { todayInZone } from "./submission-gate";
import { formatCalendarDay, trackPlacementRefusal, type TrackPlacementRefusal } from "./track-day";
import {
  FlightIn,
  assessUploadedTrack,
  flightIn,
  igcSha256Hex,
  parseUploadedIgc,
  qualityAuditLine,
} from "./track-upload";
import {
  TRACK_FILE_COLUMNS,
  endRestoreLinks,
  trackFileId,
  versionNamed,
  type TrackFileColumns,
  type TrackVersion,
} from "./track-versions";

/** The track a swap is about, with the names its audit line needs. */
export interface RestorableTrack extends TrackFileColumns {
  task_track_id: number;
  task_id: number;
  comp_id: number;
  comp_pilot_id: number;
  registered_pilot_name: string;
  /** The competition's zone, which says what day a track was filed on. */
  timezone: string | null;
}

/** Read one track by a clause over `task_track tt`, `task t` and `comp_pilot cp`. */
export function restorableTrack(
  db: D1Database,
  where: string,
  ...binds: unknown[]
): Promise<RestorableTrack | null> {
  return db
    .prepare(
      `SELECT tt.task_track_id, tt.task_id, t.comp_id, tt.comp_pilot_id, cp.registered_pilot_name,
              c.timezone, ${TRACK_FILE_COLUMNS.map((c) => `tt.${c}`).join(", ")}
       FROM task_track tt
       JOIN task t ON t.task_id = tt.task_id
       JOIN comp c ON c.comp_id = t.comp_id
       JOIN comp_pilot cp ON cp.comp_pilot_id = tt.comp_pilot_id AND cp.comp_id = t.comp_id
       WHERE ${where}`
    )
    .bind(...binds)
    .first<RestorableTrack>();
}

export type RestoreRefusal =
  /** No longer kept, or never this track's. */
  | { kind: "version_gone"; message: string }
  | { kind: "file_missing"; message: string }
  /** Somebody changed the track between the read and the write. */
  | { kind: "track_changed"; message: string }
  | { kind: "no_flight_in_file"; message: string }
  | TrackPlacementRefusal;

/**
 * Put one of a track's earlier files back on file.
 *
 * Asked for the file that is on file now, it answers yes and changes nothing.
 * That is what a second press, or a request sent again because the answer to
 * the first was lost, asks for.
 */
export function restoreTrackVersion(
  c: ScoreStoreContext,
  opts: RestoreOptions
): Promise<RestoreOutcome> {
  // Finished even if the browser goes away in the middle: the swap, its line in
  // the log and the new scores belong together.
  const work = restore(c, opts);
  afterResponse(c, work.catch(() => {}));
  return work;
}

interface RestoreOptions {
  track: RestorableTrack;
  /** The track's earlier files. */
  versions: TrackVersion[];
  /** Which one, as `trackFileId()` names it. */
  versionId: string;
  /** Null for the emailed link: it proves the mailbox, not an account. */
  actor: AuthUser | null;
  /** From now on only somebody signed in may replace this track. */
  lock: boolean;
  /** How the audit sentence ends: how it was asked for, when not by an organiser. */
  note?: string;
}

type RestoreOutcome = { ok: true } | { ok: false; refusal: RestoreRefusal };

async function restore(c: ScoreStoreContext, opts: RestoreOptions): Promise<RestoreOutcome> {
  const db = c.env.DB;
  const { track, actor } = opts;
  const { comp_id: compId, task_id: taskId, comp_pilot_id: compPilotId } = track;
  const pilotName = track.registered_pilot_name;

  if ((await trackFileId(track)) === opts.versionId) return { ok: true };
  const version = await versionNamed(opts.versions, opts.versionId);
  if (!version) {
    return {
      ok: false,
      refusal: { kind: "version_gone", message: "That track is no longer kept, so it cannot be restored." },
    };
  }

  const object = await c.env.R2.get(version.igc_filename);
  const igcText = object
    ? await validateAndDecompressIgc(await object.arrayBuffer()).catch(() => null)
    : null;
  if (igcText === null) {
    return {
      ok: false,
      refusal: { kind: "file_missing", message: "We could not read that track's file, so it cannot be restored." },
    };
  }
  const igc = parseUploadedIgc(igcText);

  const misplaced = await trackPlacementRefusal(db, {
    compId,
    taskId,
    igc,
    igcSha256: await igcSha256Hex(igcText),
    ignoreTaskTrackId: track.task_track_id,
  });
  if (misplaced) return { ok: false, refusal: misplaced };

  const quality = await assessUploadedTrack(db, taskId, igc);
  const holds = flightIn(igc, quality);
  if (holds < FlightIn.flight) {
    const held = await fetchIgcFile(c.env.R2, track.igc_filename);
    if (holds < flightIn(held, await assessUploadedTrack(db, taskId, held))) {
      return {
        ok: false,
        refusal: {
          kind: "no_flight_in_file",
          message: `That track has no flight in it, so the one on file for ${pilotName} stays.`,
        },
      };
    }
  }

  // The two rows change contents. Each statement names the file it expects to
  // find, so a track replaced or restored in the meantime changes nothing.
  const set = TRACK_FILE_COLUMNS.map((column) => `${column} = ?`).join(", ");
  const values = (row: TrackFileColumns) => TRACK_FILE_COLUMNS.map((column) => row[column]);
  const swap = [
    db
      .prepare(
        `UPDATE task_track
         SET ${set}, active = 1, replace_needs_sign_in = MAX(replace_needs_sign_in, ?)
         WHERE task_track_id = ? AND task_id = ? AND igc_filename = ?
           AND EXISTS (SELECT 1 FROM task_track_version
                       WHERE task_track_version_id = ? AND igc_filename = ?)`
      )
      .bind(
        ...values(version),
        opts.lock ? 1 : 0,
        track.task_track_id,
        taskId,
        track.igc_filename,
        version.task_track_version_id,
        version.igc_filename
      ),
    db
      .prepare(
        `UPDATE task_track_version SET ${set}, replaced_at = ?
         WHERE task_track_version_id = ? AND igc_filename = ?
           AND EXISTS (SELECT 1 FROM task_track WHERE task_track_id = ? AND igc_filename = ?)`
      )
      .bind(
        ...values(track),
        new Date().toISOString(),
        version.task_track_version_id,
        version.igc_filename,
        track.task_track_id,
        version.igc_filename
      ),
    // The stored analyses are of the other file, and are dated later than this
    // one, so they would stand in its way (scoring/track-store.ts).
    db.prepare("DELETE FROM track_analysis WHERE task_track_id = ?").bind(track.task_track_id),
    // An organiser's restore is a ruling, which no link sent before it undoes.
    ...(actor ? [endRestoreLinks(db, taskId, compPilotId)] : []),
  ];
  const onFileNow = async () =>
    (await db
      .prepare("SELECT 1 FROM task_track WHERE task_track_id = ? AND igc_filename = ?")
      .bind(track.task_track_id, version.igc_filename)
      .first()) !== null;
  let swapped: boolean;
  try {
    swapped = !!(await db.batch(swap))[0].meta.changes;
  } catch (err) {
    // It may have happened, and only its answer been lost.
    if (!(await onFileNow())) throw err;
    swapped = true;
  }
  if (!swapped) {
    // The same request, a moment ago.
    if (await onFileNow()) return { ok: true };
    return {
      ok: false,
      refusal: {
        kind: "track_changed",
        message: "The track on file changed while you were looking. Look again, then restore.",
      },
    };
  }

  await bumpAndRevalidateScores(c, [taskId]);

  const auditTrack = (description: string) =>
    audit(db, actor, compId, {
      subject_type: "track",
      subject_id: track.task_track_id,
      subject_name: pilotName,
      description,
    });
  await auditTrack(
    `Restored the track for ${pilotName} that was filed${filedBy(version)} on ` +
      `${formatCalendarDay(todayInZone(track.timezone, new Date(version.uploaded_at)))}, ` +
      `in place of the one filed${filedBy(track) || " later"}${opts.note ?? ""}`
  );
  const qualityLine = quality && !version.quality_override && qualityAuditLine(pilotName, quality);
  if (qualityLine) await auditTrack(qualityLine);

  // As for an upload: a file with a hard finding is not evidence that the
  // pilot flew, unless an organiser accepted that very file. The status is a
  // scoring input of its own, so the scores are marked again.
  if (!quality?.hardFailed || version.quality_override) {
    await applyStatusOnTrackUpload(db, actor, compId, taskId, compPilotId, pilotName, "restored");
    await bumpAndRevalidateScores(c, [taskId]);
  }

  return { ok: true };
}

/** Who filed a track, as the sentence above says it. Empty for a track from
 * before the uploader was recorded. */
function filedBy(row: Pick<TrackFileColumns, "uploaded_by_name">): string {
  if (!row.uploaded_by_name) return "";
  return row.uploaded_by_name === ANONYMOUS_ACTOR_NAME
    ? " without signing in"
    : ` by ${row.uploaded_by_name}`;
}
