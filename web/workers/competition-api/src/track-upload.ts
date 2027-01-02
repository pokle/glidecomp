/**
 * Track upload: the one pipeline every submission route runs.
 *
 * There are three routes — self, on-behalf and anonymous — and they differ
 * entirely in the part before the file: who may upload, whose registration
 * this is, and what vocabulary the refusals use. From the moment the body is
 * read they are the same eleven steps, and they used to be the same eleven
 * steps written out three times.
 *
 * That cost real behaviour, not just lines. The anonymous route learned to say
 * how long the track it replaced had stood ("replacing a track uploaded 11
 * minutes earlier"); the two signed-in routes never did, though the value was
 * returned to all three. Nobody decided that — it is just where the paste
 * landed. The audit log is the competition's public transparency record, and
 * it was quietly better for anonymous overwrites than for the organiser's own.
 *
 * So {@link ingestTrackSubmission} owns the pipeline, including `audit()` and
 * `bumpAndRevalidateScores()`. Those two are "part of done" for a mutating
 * route and the earlier rule here was that they must stay written out at the
 * call site so a reviewer can see them happen. That rule protects against the
 * wrong failure: with three hand-composed copies, a fourth route can forget
 * one and nothing notices. With one pipeline it cannot — the invariant is
 * structural rather than remembered. What the call site still supplies, and a
 * reviewer still sees, is the audit SENTENCE: the routes genuinely say
 * different things ("on behalf", "by anonymous submission, matched on CIVL
 * ID"), and that is the part worth reading at the call site.
 */

import {
  parseIGC,
  parseXCTask,
  assessTrackQuality,
  summariseFlight,
  toFlightSummaryWire,
  unreadableTrackReport,
} from "@glidecomp/engine";
import type { FlightSummaryWire, IGCFile, TrackQualityReport } from "@glidecomp/engine";
import { ANONYMOUS_ACTOR_NAME, audit, type AuditEntry } from "./audit";
import { bumpAndRevalidateScores, type ScoreStoreContext } from "./score-store";
import { encodeId } from "./sqids";
import { fileText } from "./lib/file-text";
import { sha256Hex } from "./lib/sha256";
import type { AuthUser } from "./env";
import { applyStatusOnTrackUpload } from "./routes/pilot-status";
import { validateAndDecompressIgc, IgcValidationException } from "./igc-validation";
import {
  noticeAddress,
  noticeOnUpload,
  pilotAddresses,
  type NoticeSubmitter,
} from "./track-notice-email";
import { enteredByOthers, notConfirmedMessage } from "./entry-rights";
import { organisersOf, othersTooLate } from "./submission-gate";
import { findLoggerPilot, loggerIdForStorage, NO_LOGGER_ID } from "./track-logger";
import { trackPlacementRefusal, type TrackPlacementRefusal } from "./track-day";
import { deleteUnnamedFiles } from "./track-files";
import { afterResponse } from "./lib/after-response";
import {
  KEPT_DAYS,
  countKept,
  endRestoreLinks,
  keepCurrentTrack,
  keptLimitFor,
  newTrackKey,
  restoreLink,
  type Replacer,
} from "./track-versions";
import { fetchIgcFile } from "./scoring/track-store";

/** Above this a task stops being a competition and starts being a denial of service. */
export const MAX_PILOTS_PER_TASK = 250;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The wire shape the upload routes return alongside the stored track. */
export interface TrackQualityUploadResult {
  hard_failed: boolean;
  findings: { id: string; severity: string; title: string; detail: string }[];
}

// The flight summary's wire form lives in the engine, shared with the submit
// form's own preview (engine/src/flight-summary-wire.ts). Re-exported for the
// routes and tests that have always found it here.
export { toFlightSummaryWire, type FlightSummaryWire };

/**
 * Parse an uploaded tracklog ONCE.
 *
 * Every consumer downstream — the header pilot name, the quality assessment
 * and the flight summary — takes the result of this call. Parsing is the most
 * expensive thing on the upload path, and the routes used to do it twice.
 *
 * Returns null for a file the parser cannot read. That is not an error here:
 * the file is still stored, and scoring will skip it in the same way.
 */
export function parseUploadedIgc(igcText: string): IGCFile | null {
  try {
    return parseIGC(igcText);
  } catch {
    return null;
  }
}

/**
 * The pilot name the file itself claims, for display beside the roster name.
 * Never used to decide whose track this is. Cut to the length of a typed name.
 */
export function igcPilotNameOf(igc: IGCFile | null): string | null {
  if (!igc) return null;
  return fileText(igc.header.pilot) ?? fileText(igc.header.competitionId);
}

export function flightSummaryOf(igc: IGCFile | null): FlightSummaryWire | null {
  if (!igc) return null;
  try {
    return toFlightSummaryWire(summariseFlight(igc));
  } catch {
    // A summary is a courtesy. Never fail an upload over one.
    return null;
  }
}

/**
 * Assess an uploaded tracklog against its task (engine track-quality.ts).
 *
 * Upload NEVER blocks on the result — this is not igc-validation.ts, which
 * rejects (SEC-11 size/gzip guards) and returns 400. A data-quality finding is
 * information: the file is kept, the flags are surfaced to the uploader and
 * the scorekeeper, and a HARD verdict withholds the track from scoring on the
 * read path, where an admin can overrule it (FAI S7A §4.4.6). Do not merge
 * the two concerns.
 *
 * The verdict is deliberately NOT written to track_analysis here: this handler
 * has no resolveTaskScoringConfig and duplicating that geometry hash is how
 * the two paths drift. The bumpAndRevalidateScores the routes already call
 * recomputes and caches it within seconds.
 *
 * A file that would not parse, or parsed with no fixes, is a HARD
 * `no-fixes` verdict: it holds no flight, so it must neither mark the pilot
 * Landed nor supersede a manual flight — and the scorer seats the pilot at 0
 * with that reason rather than dropping them (review 2026-10-20, 2.2).
 *
 * Returns null only when the task row is gone or the assessment throws.
 */
export async function assessUploadedTrack(
  db: D1Database,
  taskId: number,
  igc: IGCFile | null
): Promise<TrackQualityReport | null> {
  if (!igc) return unreadableTrackReport("the file could not be read as an IGC tracklog");
  if (igc.fixes.length === 0) return assessTrackQuality(igc.fixes, igc.header, {});

  const row = await db
    .prepare(
      `SELECT t.xctsk, t.task_date, c.category, c.timezone
       FROM task t JOIN comp c ON c.comp_id = t.comp_id
       WHERE t.task_id = ?`
    )
    .bind(taskId)
    .first<{
      xctsk: string | null;
      task_date: string;
      category: string;
      timezone: string | null;
    }>();
  if (!row) return null;

  try {
    return assessTrackQuality(igc.fixes, igc.header, {
      task: row.xctsk ? parseXCTask(row.xctsk) : undefined,
      taskDate: row.task_date,
      timeZone: row.timezone ?? undefined,
      category: row.category === "pg" ? "pg" : "hg",
    });
  } catch {
    return null;
  }
}

/** The wire form of a report, always present so the client has one shape. */
export function toUploadResult(
  report: TrackQualityReport | null
): TrackQualityUploadResult {
  return {
    hard_failed: report?.hardFailed ?? false,
    findings: (report?.findings ?? []).map((f) => ({
      id: f.id,
      severity: f.severity,
      title: f.title,
      detail: f.detail,
    })),
  };
}

/** The audit sentence for a flagged upload — the audit log is the public
 * transparency record, so a silent flag is worse than a noisy one. */
export function qualityAuditLine(
  pilotName: string,
  report: TrackQualityReport
): string | null {
  if (report.findings.length === 0) return null;
  const detail = report.findings.map((f) => `${f.title}: ${f.detail}`).join(" ");
  return report.hardFailed
    ? `Uploaded track for ${pilotName} was flagged and excluded from scoring — ${detail} ` +
        `It scores 0 until a correct tracklog is uploaded or the scorekeeper accepts it.`
    : `Uploaded track for ${pilotName} was flagged for review — ${detail} It is still scored.`;
}

/**
 * Who is recorded as having done the upload.
 *
 * `userId` is null for an anonymous submission — there is no account to point
 * at, and inventing one would make the audit trail lie. The name still has to
 * say something true, so the anonymous routes pass a phrase rather than a
 * person.
 */
export interface TrackUploader {
  userId: string | null;
  name: string;
}

export interface StoredTrack {
  taskTrackId: number;
  r2Key: string;
  uploadedAt: string;
  fileSize: number;
  replaced: boolean;
  /** When the track being replaced was uploaded — null on a first upload. */
  previousUploadedAt: string | null;
  /** The kept copy of the track this one replaced — null on a first upload. */
  keptVersionId: number | null;
}

/** The track a pilot already has on a task, as the replacement rules read it. */
interface TrackOnFile {
  task_track_id: number;
  task_id: number;
  igc_filename: string;
  uploaded_at: string;
  uploaded_by_user_id: string | null;
  uploaded_by_name: string | null;
  quality_override: number;
  replace_needs_sign_in: number;
}

function trackOnFile(
  db: D1Database,
  taskId: number,
  compPilotId: number
): Promise<TrackOnFile | null> {
  return db
    .prepare(
      `SELECT task_track_id, task_id, igc_filename, uploaded_at, uploaded_by_user_id,
              uploaded_by_name, quality_override, replace_needs_sign_in
       FROM task_track WHERE task_id = ? AND comp_pilot_id = ?`
    )
    .bind(taskId, compPilotId)
    .first<TrackOnFile>();
}

/** Does the task already hold MAX_PILOTS_PER_TASK tracks? */
async function taskIsFull(db: D1Database, taskId: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(*) as cnt FROM task_track WHERE task_id = ?")
    .bind(taskId)
    .first<{ cnt: number }>();
  return (row?.cnt ?? 0) >= MAX_PILOTS_PER_TASK;
}

/** SHA-256 (hex) of a track's raw IGC text — the content identity a
 * re-seed compares against (migration 0032). */
export const igcSha256Hex: (igcText: string) => Promise<string> = sha256Hex;

/**
 * Put the file in R2 and record it in D1, replacing this pilot's existing
 * track for the task if there is one.
 *
 * Identity is `(task_id, comp_pilot_id)`, and the R2 key is made here, new for
 * every upload — a submitter can never name an object, and an upload can never
 * write over the file it replaces. The replaced track is kept, row and file,
 * for 30 days (track-versions.ts), in the same transaction that replaces it.
 *
 * A replacement preserves any penalty the scorekeeper applied and re-activates
 * the row; it does not count against the per-task pilot cap, because the pilot
 * was already there. The scorekeeper's ruling on data quality does not carry
 * over: it was about the other file (FAI S7A §4.4.6), and stays with it.
 *
 * The caller is still responsible for `bumpAndRevalidateScores()` and
 * `audit()`. See this module's header for why. Not exported: the one caller
 * is `ingestTrackSubmission`, which has asked `trackPlacementRefusal()`
 * first, and nothing may store a track that has not.
 *
 * Answers null, having stored nothing, when what is on file is no longer
 * `existingTrack`: the rules were asked about that one, so the caller has to
 * ask them again.
 */
async function storeUploadedTrack(
  db: D1Database,
  r2: R2Bucket,
  opts: {
    compId: number;
    taskId: number;
    compPilotId: number;
    body: ArrayBuffer;
    igcPilotName: string | null;
    /** SHA-256 (hex) of the RAW IGC text (migration 0032) — lets a re-seed
     * skip re-uploading this exact content. Written on insert AND on
     * replacement, so a row can never keep a stale hash for new content. */
    igcSha256: string | null;
    /** What the file's A record says of its logger, '' when it names no
     * device (migration 0042; track-logger.ts). Written on insert AND on
     * replacement, like the hash: a row must never keep one file's logger
     * for another file's content. */
    loggerId: string;
    uploader: TrackUploader;
    /** What the row holds now, as `ingestTrackSubmission` read it. */
    existingTrack: TrackOnFile | null;
    /** An organiser's replacement ends the links that would undo it. */
    byOrganiser: boolean;
  }
): Promise<StoredTrack | null> {
  const {
    compId,
    taskId,
    compPilotId,
    body,
    igcPilotName,
    igcSha256,
    loggerId,
    uploader,
    existingTrack,
    byOrganiser,
  } = opts;

  const r2Key = newTrackKey(compId, taskId, compPilotId);
  const now = new Date().toISOString();

  const base = {
    r2Key,
    uploadedAt: now,
    fileSize: body.byteLength,
    replaced: existingTrack !== null,
    previousUploadedAt: existingTrack?.uploaded_at ?? null,
  };
  try {
    await r2.put(r2Key, body, {
      httpMetadata: {
        contentType: "application/octet-stream",
        contentEncoding: "gzip",
      },
    });

    if (existingTrack) {
      const [kept] = await db.batch([
        keepCurrentTrack(db, existingTrack, now),
        db
          .prepare(
            `UPDATE task_track
             SET igc_filename = ?, uploaded_at = ?, file_size = ?, igc_pilot_name = ?,
                 igc_sha256 = ?, logger_id = ?, uploaded_by_user_id = ?, uploaded_by_name = ?,
                 quality_override = 0, active = 1
             WHERE task_track_id = ? AND task_id = ? AND igc_filename = ?`
          )
          .bind(
            r2Key,
            now,
            body.byteLength,
            igcPilotName,
            igcSha256,
            loggerId,
            uploader.userId,
            uploader.name,
            existingTrack.task_track_id,
            taskId,
            existingTrack.igc_filename
          ),
        ...(byOrganiser ? [endRestoreLinks(db, taskId, compPilotId)] : []),
      ]);
      if (!kept.meta.changes) {
        await deleteUnnamedFiles(db, r2, [r2Key]);
        return null;
      }
      return {
        ...base,
        taskTrackId: existingTrack.task_track_id,
        keptVersionId: kept.meta.last_row_id,
      };
    }

    const inserted = await db
      .prepare(
        `INSERT INTO task_track (task_id, comp_pilot_id, igc_filename, uploaded_at, file_size, igc_pilot_name, igc_sha256, logger_id, uploaded_by_user_id, uploaded_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (task_id, comp_pilot_id) DO NOTHING`
      )
      .bind(
        taskId,
        compPilotId,
        r2Key,
        now,
        body.byteLength,
        igcPilotName,
        igcSha256,
        loggerId,
        uploader.userId,
        uploader.name
      )
      .run();
    if (!inserted.meta.changes) {
      await deleteUnnamedFiles(db, r2, [r2Key]);
      return null;
    }
    return { ...base, taskTrackId: inserted.meta.last_row_id, keptVersionId: null };
  } catch (err) {
    // The write may have happened, and only its answer been lost. Then the
    // track is on file, and everything that follows an upload still has to.
    const filed = await db
      .prepare(
        `SELECT tt.task_track_id, v.task_track_version_id
         FROM task_track tt
         LEFT JOIN task_track_version v
           ON v.task_track_id = tt.task_track_id AND v.igc_filename = ?
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND tt.igc_filename = ?`
      )
      .bind(existingTrack?.igc_filename ?? "", taskId, compPilotId, r2Key)
      .first<{ task_track_id: number; task_track_version_id: number | null }>()
      .catch(() => null);
    if (filed) {
      return {
        ...base,
        taskTrackId: filed.task_track_id,
        keptVersionId: filed.task_track_version_id,
      };
    }
    await deleteUnnamedFiles(db, r2, [r2Key]);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

/**
 * How long the track being replaced had been up.
 *
 * The audit log is read by people, so it says "eleven minutes earlier" rather
 * than printing an ISO timestamp mid-sentence. Relative, because what matters
 * to somebody scanning the log is whether this was a pilot fixing their own
 * upload or somebody overwriting a track that had stood all day.
 */
export function describePrevious(previousAt: string | null, now: string): string {
  if (!previousAt) return "";
  const gapMs = new Date(now).getTime() - new Date(previousAt).getTime();
  if (!Number.isFinite(gapMs) || gapMs < 0) return "";
  const minutes = Math.round(gapMs / 60_000);
  if (minutes < 1) return " — replacing a track uploaded moments earlier";
  if (minutes < 60) {
    return ` — replacing a track uploaded ${minutes} minute${minutes === 1 ? "" : "s"} earlier`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) {
    return ` — replacing a track uploaded ${hours} hour${hours === 1 ? "" : "s"} earlier`;
  }
  const days = Math.round(hours / 24);
  return ` — replacing a track uploaded ${days} days earlier`;
}

/** Everything a route knows that the pipeline does not. */
export interface TrackSubmission {
  compId: number;
  taskId: number;
  /** The entry the track is for. Null when `settleEntry` will make it. */
  compPilotId: number | null;
  /**
   * Links the entry to the account, or makes it, and answers its id. Set when
   * the roster has to change for this track. Called once, after everything
   * that could refuse the file and before it is stored, so a refused file
   * leaves the roster as it was.
   */
  settleEntry?: () => Promise<number | TrackSubmissionRejection>;
  comp: { name: string; timezone: string | null };
  task: { name: string; task_date: string; has_xctsk: number; cancelled: number };
  /** The gzip-compressed request body, already read. */
  body: ArrayBuffer;
  /**
   * The name the track is FILED under, which is not always the submitter's: a
   * pilot who just claimed "Jane Smith" is Jane Smith on this roster. Every
   * audit sentence and the notice email use this.
   */
  filedForName: string;
  /** Who is recorded as having done it — null user for anonymous. */
  actor: AuthUser | null;
  /** Who this is to the pilot, which decides what they may replace. */
  replacer: Replacer;
  /**
   * Takes one replacement from the caller's allowance (the anonymous route's
   * per-address budget) and says whether there was one left. Asked last,
   * once nothing else stands in the way of a replacement, and never for a
   * first upload.
   */
  takeReplacement?: () => Promise<boolean>;
  uploader: TrackUploader;
  submitter: NoticeSubmitter;
  /**
   * How the upload audit line reads, given whether it replaced a track. The
   * routes genuinely differ here, and this is the part of the transparency
   * record worth seeing at the call site.
   */
  describeUpload: (opts: { replaced: boolean; size: string; previously: string }) => string;
  /** Suppresses the notice when the address is provably the submitter's own. */
  submitterEmail?: string | null;
  /**
   * Set by a route that let the caller in BECAUSE of a logger (the anonymous
   * route's `logger_id` kind): the file has to be from that logger, or the
   * claim that admitted the request was about some other file. Checked once
   * the body is decompressed, which is the first moment anyone can.
   */
  expectedLoggerId?: string;
}

/** What the routes echo back to the client, plus each route's own extras. */
export interface TrackSubmissionResult {
  task_track_id: string;
  comp_pilot_id: string;
  igc_filename: string;
  uploaded_at: string;
  file_size: number;
  replaced: boolean;
  /**
   * True when these exact bytes were already this pilot's track for this task,
   * so nothing was stored, logged or emailed again. See `alreadySubmitted()`.
   */
  duplicate?: boolean;
  track_quality: TrackQualityUploadResult;
  flight_summary: FlightSummaryWire | null;
  notified: Awaited<ReturnType<typeof noticeOnUpload>>;
  pilot_name: string;
  /**
   * False when the task has no route. The flight is then on the task's page
   * and has no score card, so the receipt must not promise one.
   */
  task_has_route: boolean;
  /** The task was cancelled: the track is kept, and has no score card. */
  task_cancelled: boolean;
  /**
   * Set when the file's logger last flew for ANOTHER pilot of this
   * competition. A fact for the submitter to check and the organiser to see,
   * never a refusal: trackers are lent (track-logger.ts).
   */
  logger_last_flew_for?: { comp_pilot_id: string; name: string };
}

/** A refusal the pipeline itself produces, phrased by `uploadRejection()` in
 * submission-gate.ts for all three routes alike. */
export type TrackSubmissionRejection =
  | { kind: "invalid_file"; message: string; reason: string }
  | { kind: "task_pilot_limit"; message: string }
  | { kind: "logger_mismatch"; message: string }
  // What is on file stays: see `replacementRefusal()`.
  | { kind: "replace_needs_sign_in"; message: string }
  | { kind: "no_flight_in_file"; message: string }
  | { kind: "replaced_too_often"; message: string }
  // What somebody else entered stays: see entry-rights.ts.
  | { kind: "link_not_confirmed"; message: string }
  // The roster changed while the file was on its way, or has no room.
  | { kind: "entry_taken"; message: string }
  | { kind: "comp_full"; message: string }
  // The file may not sit on this task (track-day.ts): flown another day,
  // naming no day, or already another task's track.
  | TrackPlacementRefusal;

/**
 * This pilot's track for this task, if it is already exactly these bytes.
 *
 * A pilot on a hill with one bar of signal presses Submit, sees nothing come
 * back, and presses it again; the outbox on their phone re-sends what it could
 * not confirm. Both are the SAME submission, and treating the second as a
 * replacement meant a second audit line, a second email to the pilot, a score
 * recompute, and one more of an anonymous pilot's six a day spent on nothing.
 * So a re-send is answered as the success it already was and changes nothing.
 *
 * Only an ACTIVE row counts. A track the scorekeeper deactivated and somebody
 * then uploads again is a real act — it puts the track back — and takes the
 * full path. A row from before migration 0032 has no hash and never matches.
 */
async function alreadySubmitted(
  db: D1Database,
  taskId: number,
  compPilotId: number,
  igcSha256: string
): Promise<{
  task_track_id: number;
  igc_filename: string;
  uploaded_at: string;
  file_size: number;
  logger_id: string | null;
} | null> {
  return db
    .prepare(
      `SELECT task_track_id, igc_filename, uploaded_at, file_size, logger_id
       FROM task_track
       WHERE task_id = ? AND comp_pilot_id = ? AND active = 1 AND igc_sha256 = ?`
    )
    .bind(taskId, compPilotId, igcSha256)
    .first();
}

/**
 * Why this file may not take the place of the track on file, or null when it
 * may. Asked after `alreadySubmitted()`, so a re-send of a file that did
 * arrive is never refused, and before anything is stored.
 *
 * 1. WITHOUT SIGNING IN, a track may replace only another track that was filed
 *    without signing in, and only while there is an address to tell the pilot
 *    at. One that somebody signed in to file, and one the pilot has already
 *    put back, need a sign-in to replace. So does everything from an address
 *    that has used up its replacements for the day. All of these are one
 *    answer, because which one it was says something about the pilot (that no
 *    email is registered for them, say) and the repair is the same.
 * 2. A FILE WITH NO FLIGHT IN IT never replaces a track that has one, whoever
 *    sends it (`flightIn()`).
 * 3. NO ROOM. Earlier tracks are kept, not dropped, so there is a limit to how
 *    many times a track can be replaced (`keptLimitFor`).
 */
async function replacementRefusal(
  c: ScoreStoreContext,
  sub: TrackSubmission & { compPilotId: number },
  onFile: TrackOnFile,
  igc: IGCFile | null,
  quality: TrackQualityReport | null
): Promise<TrackSubmissionRejection | null> {
  const db = c.env.DB;
  const name = sub.filedForName;
  const needsSignIn = {
    kind: "replace_needs_sign_in",
    message: `${name} already has a track on file for ${sub.task.name}. Sign in to replace it.`,
  } as const;

  if (sub.replacer === "anonymous") {
    const filedAnonymously =
      onFile.uploaded_by_user_id === null && onFile.uploaded_by_name === ANONYMOUS_ACTOR_NAME;
    const allowed =
      filedAnonymously &&
      !onFile.replace_needs_sign_in &&
      noticeAddress(await pilotAddresses(db, sub.compPilotId)) !== null;
    if (!allowed) return needsSignIn;
  }

  const holds = flightIn(igc, quality);
  if (holds < FlightIn.flight) {
    const held = await fetchIgcFile(c.env.R2, onFile.igc_filename);
    if (holds < flightIn(held, await assessUploadedTrack(db, sub.taskId, held))) {
      return {
        kind: "no_flight_in_file",
        message: `This file has no flight in it. We kept the track on file for ${name}.`,
      };
    }
  }

  if ((await countKept(db, onFile.task_track_id)) >= keptLimitFor(sub.replacer)) {
    return {
      kind: "replaced_too_often",
      message:
        `${name}'s track for ${sub.task.name} has been replaced too many times in the ` +
        `last ${KEPT_DAYS} days. ` +
        (sub.replacer === "organiser"
          ? "Delete the track on file, then upload this one."
          : "Ask the organiser to upload this one."),
    };
  }

  // Last, because it is spent by asking.
  if (sub.takeReplacement && !(await sub.takeReplacement())) return needsSignIn;
  return null;
}

/** How much of a flight a file holds. Ordered: no file takes the place of one
 * that holds more. */
export enum FlightIn {
  noFixes,
  /** The data-quality checks say that the logger never left the ground: it
   * recorded the drive to launch, say. */
  neverAirborne,
  flight,
}

export function flightIn(igc: IGCFile | null, quality: TrackQualityReport | null): FlightIn {
  if (!igc || igc.fixes.length === 0) return FlightIn.noFixes;
  return quality?.findings.some((f) => f.id === "never-airborne")
    ? FlightIn.neverAirborne
    : FlightIn.flight;
}

/** How often a submission starts again because the track on file changed
 * while it was being stored. */
const MAX_ATTEMPTS = 3;

/**
 * The audit sentence for a track whose logger last flew for somebody else.
 *
 * Not an accusation and not a finding: trackers are lent, and a pilot who
 * borrowed one has done nothing to explain. It is in the public record because
 * it is also what a track filed under the wrong pilot looks like, and the
 * organiser reading the log is the one person placed to tell which.
 */
export function loggerAuditLine(pilotName: string, lastFlewFor: string): string {
  return (
    `The track uploaded for ${pilotName} was recorded by the logger that last ` +
    `flew for ${lastFlewFor} in this competition.`
  );
}

/**
 * Validate, store, score, log and announce one track submission.
 *
 * The steps, in the order they have to happen: decompress (SEC-11 caps
 * both compressed and decompressed size and rejects non-gzip blobs before
 * touching R2) → parse ONCE → assess data quality → stop here if these exact
 * bytes are already this pilot's track (`alreadySubmitted()`) → REFUSE a file
 * that was not flown on this task's day, or is another task's track
 * (`trackPlacementRefusal()`, for every caller), or may not take the place of
 * what is on file (`enteredByOthers()`, `replacementRefusal()`) → link or make
 * the roster entry, if the track needs one → store, keeping the replaced
 * track for 30 days → mark scores stale → audit the upload → audit any quality
 * finding, and a logger that last flew for somebody else → set the pilot's
 * status → email the registered pilot → answer.
 *
 * Returns either the wire result or a rejection, which every route answers
 * through `uploadRejection()` (submission-gate.ts) — so a signed-in pilot who
 * hits the task's pilot limit is told who to write to, as an anonymous one is.
 */
export function ingestTrackSubmission(
  c: ScoreStoreContext,
  sub: TrackSubmission
): Promise<IngestOutcome> {
  // Finished even if the browser goes away in the middle: a track is not on
  // file without its new scores, its line in the log and the pilot's notice.
  const work = ingest(c, sub, 1);
  afterResponse(c, work.catch(() => {}));
  return work;
}

type IngestOutcome =
  | { ok: true; result: TrackSubmissionResult; status: 200 | 201 }
  | { ok: false; rejection: TrackSubmissionRejection };

async function ingest(
  c: ScoreStoreContext,
  sub: TrackSubmission,
  attempt: number,
  /** The entry was linked or made for this file, by an earlier attempt. */
  settledBefore = false
): Promise<IngestOutcome> {
  const db = c.env.DB;
  const alphabet = c.env.SQIDS_ALPHABET;
  const { compId, taskId, filedForName } = sub;

  let igcText: string;
  try {
    igcText = await validateAndDecompressIgc(sub.body);
  } catch (err) {
    if (err instanceof IgcValidationException) {
      return {
        ok: false,
        rejection: {
          kind: "invalid_file",
          message: err.detail.message,
          reason: err.detail.kind,
        },
      };
    }
    throw err;
  }

  const loggerId = loggerIdForStorage(igcText);
  if (sub.expectedLoggerId !== undefined && loggerId !== sub.expectedLoggerId) {
    return {
      ok: false,
      rejection: {
        kind: "logger_mismatch",
        message:
          "This file is not from the logger we recognised. Tell us who the track is for instead.",
      },
    };
  }

  // ONE parse, shared by the header name, the quality assessment and the
  // flight summary.
  const igc = parseUploadedIgc(igcText);

  // Data quality (FAI S7A §4.4.2). Never blocks the upload.
  const quality = await assessUploadedTrack(db, taskId, igc);

  const igcSha256 = await igcSha256Hex(igcText);

  // The same bytes again: the submission that already happened. Answer it as
  // such and stop — no store, no bump, no audit, no status, no email.
  // The roster stays as it is too: the entry is the one it was filed under.
  const same =
    sub.compPilotId !== null &&
    (await alreadySubmitted(db, taskId, sub.compPilotId, igcSha256));
  if (same) {
    // The one thing a re-send may still settle: a row the logger backfill has
    // not reached yet. The bytes are in hand, so read them here.
    if (same.logger_id === null) {
      await db
        .prepare(
          "UPDATE task_track SET logger_id = ? WHERE task_track_id = ? AND logger_id IS NULL"
        )
        .bind(loggerId, same.task_track_id)
        .run();
    }
    return {
      ok: true,
      status: 200,
      result: {
        task_track_id: encodeId(alphabet, same.task_track_id),
        comp_pilot_id: encodeId(alphabet, sub.compPilotId!),
        igc_filename: same.igc_filename,
        uploaded_at: same.uploaded_at,
        file_size: same.file_size,
        replaced: false,
        duplicate: true,
        track_quality: toUploadResult(quality),
        flight_summary: flightSummaryOf(igc),
        notified: { emailed: false, reason: "already_submitted" },
        pilot_name: filedForName,
        task_has_route: !!sub.task.has_xctsk,
        task_cancelled: !!sub.task.cancelled,
      },
    };
  }

  // A track is filed on the day it was flown, and one flight is one task's.
  // Nobody passes this: not an organiser, not an API key (track-day.ts).
  const misplaced = await trackPlacementRefusal(db, { compId, taskId, igc, igcSha256 });
  if (misplaced) return { ok: false, rejection: misplaced };

  // What is on file for the entry, if there is an entry yet, and whether this
  // file may take its place.
  let onFile: TrackOnFile | null = null;
  if (sub.compPilotId !== null) {
    const entry = { ...sub, compPilotId: sub.compPilotId };
    if (
      sub.replacer === "unconfirmed" &&
      othersTooLate(sub.task.task_date, sub.comp.timezone) &&
      (await enteredByOthers(db, taskId, entry.compPilotId, sub.uploader.userId ?? ""))
    ) {
      return {
        ok: false,
        rejection: {
          kind: "link_not_confirmed",
          message: notConfirmedMessage(filedForName, sub.task.name),
        },
      };
    }
    onFile = await trackOnFile(db, taskId, entry.compPilotId);
    const kept = onFile && (await replacementRefusal(c, entry, onFile, igc, quality));
    if (kept) return { ok: false, rejection: kept };
  }
  if (!onFile && (await taskIsFull(db, taskId))) {
    return {
      ok: false,
      rejection: {
        kind: "task_pilot_limit",
        message: `Maximum ${MAX_PILOTS_PER_TASK} pilots per task`,
      },
    };
  }

  // The file is taken. Now the roster may change for it.
  const settled = sub.settleEntry ? await sub.settleEntry() : sub.compPilotId;
  if (settled === null) throw new Error("A track needs a roster entry to be filed under.");
  if (typeof settled !== "number") return { ok: false, rejection: settled };
  const compPilotId = settled;

  // Asked before the track is stored: afterwards the account has always filed
  // one. The first track of an account whose link is not confirmed tells the
  // pilot about the link too.
  const addresses = await pilotAddresses(db, compPilotId);
  const own = sub.replacer === "pilot" || sub.replacer === "unconfirmed";
  if (own && addresses.account_user_id !== sub.uploader.userId) {
    // An organiser unlinked the account while the file was on its way.
    return {
      ok: false,
      rejection: {
        kind: "entry_taken",
        message:
          "That registration is not linked to your account any more. Ask the organiser if it should be yours.",
      },
    };
  }
  const settledNow = settledBefore || sub.settleEntry !== undefined;
  const announceLink =
    own && !addresses.account_confirmed && (settledNow || !addresses.account_has_filed);

  // Who this logger last flew for here, asked BEFORE the store: afterwards the
  // newest track is this one, and the answer is always "this pilot".
  const loggerBefore =
    loggerId === NO_LOGGER_ID ? null : await findLoggerPilot(db, compId, loggerId);
  const loggerLastFlewFor =
    loggerBefore && loggerBefore.via === "comp" && loggerBefore.comp_pilot_id !== compPilotId
      ? loggerBefore
      : null;

  const stored = await storeUploadedTrack(db, c.env.R2, {
    compId,
    taskId,
    compPilotId,
    body: sub.body,
    igcPilotName: igcPilotNameOf(igc),
    igcSha256,
    loggerId,
    uploader: sub.uploader,
    existingTrack: onFile,
    byOrganiser: sub.replacer === "organiser",
  });
  if (!stored) {
    // Another upload, a restore or a delete got there first. Every question
    // above was about a track that is no longer the one on file, so ask again.
    // The entry is settled, and is not asked for twice.
    if (attempt < MAX_ATTEMPTS) {
      return ingest(
        c,
        { ...sub, compPilotId, settleEntry: undefined },
        attempt + 1,
        settledNow
      );
    }
    throw new Error("The track on file kept changing while this one was being stored.");
  }

  await bumpAndRevalidateScores(c, [taskId]);

  const auditTrack = (description: string): Promise<void> =>
    audit(db, sub.actor, compId, {
      subject_type: "track",
      subject_id: stored.taskTrackId,
      subject_name: filedForName,
      description,
    } satisfies AuditEntry);

  await auditTrack(
    sub.describeUpload({
      replaced: stored.replaced,
      size: formatBytes(stored.fileSize),
      previously: stored.replaced
        ? describePrevious(stored.previousUploadedAt, stored.uploadedAt)
        : "",
    })
  );

  if (onFile?.quality_override) {
    await auditTrack(
      `The organiser's acceptance of ${filedForName}'s earlier tracklog does not ` +
        `cover this one, which goes through the data-quality checks again.`
    );
  }

  const qualityLine = quality && qualityAuditLine(filedForName, quality);
  if (qualityLine) await auditTrack(qualityLine);

  if (loggerLastFlewFor) {
    await auditTrack(loggerAuditLine(filedForName, loggerLastFlewFor.registered_pilot_name));
  }

  // A hard-failed file is not evidence that this pilot flew this task, so it
  // must not stamp them "Landed" — and, critically, must not supersede an
  // existing scorekeeper-entered manual flight, which would destroy a real
  // result on the strength of a rejected upload.
  if (!quality?.hardFailed) {
    await applyStatusOnTrackUpload(db, sub.actor, compId, taskId, compPilotId, filedForName);
  }

  // Tell the registered pilot. On EVERY submission, not only replacements:
  // the submit form promises the notice unconditionally, and a first upload
  // against somebody's registration is exactly as unverified as a replacement.
  const origin = c.env.SITE_ORIGIN ?? "https://glidecomp.com";
  const { keptVersionId } = stored;
  const known = noticeAddress(addresses);
  const notified = await noticeOnUpload(
    {
      email: c.env.EMAIL,
      waitUntil: (p) => c.executionCtx.waitUntil(p),
      origin,
    },
    {
      compId,
      taskId,
      compPilotId,
      // With no address known to be the pilot's, the linked account is told
      // about what somebody else filed, without the means to undo it.
      to: known ?? (own ? null : addresses.account_email),
      registeredEmail: addresses.registered_pilot_email,
      // Bare-id paths are valid URLs on their own — building a slugged one
      // would put URL knowledge in the worker, which is where it drifts.
      taskUrl: `${origin}/comp/${encodeId(alphabet, compId)}/task/${encodeId(alphabet, taskId)}`,
      compName: sub.comp.name,
      taskName: sub.task.name,
      pilotName: filedForName,
      submitter: sub.submitter,
      replaced: stored.replaced,
      claimedRegistration: announceLink,
      ownEntry: own,
      // The pilot can undo what somebody else did to their track. An
      // organiser's replacement is a ruling: that is theirs to undo.
      restoreLink:
        known !== null && keptVersionId !== null && sub.replacer !== "organiser"
          ? (sentTo) => restoreLink(db, keptVersionId, origin, sentTo, stored.r2Key)
          : undefined,
      organisers: await organisersOf(db, compId),
      submitterEmail: sub.submitterEmail,
      audit: auditTrack,
    }
  );

  return {
    ok: true,
    status: stored.replaced ? 200 : 201,
    result: {
      task_track_id: encodeId(alphabet, stored.taskTrackId),
      comp_pilot_id: encodeId(alphabet, compPilotId),
      igc_filename: stored.r2Key,
      uploaded_at: stored.uploadedAt,
      file_size: stored.fileSize,
      replaced: stored.replaced,
      track_quality: toUploadResult(quality),
      flight_summary: flightSummaryOf(igc),
      notified,
      pilot_name: filedForName,
      task_has_route: !!sub.task.has_xctsk,
      task_cancelled: !!sub.task.cancelled,
      ...(loggerLastFlewFor
        ? {
            logger_last_flew_for: {
              comp_pilot_id: encodeId(alphabet, loggerLastFlewFor.comp_pilot_id),
              name: loggerLastFlewFor.registered_pilot_name,
            },
          }
        : {}),
    },
  };
}
