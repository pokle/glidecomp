/**
 * The page a track notice links to: the pilot looks at both tracks, and can
 * put their earlier one back (track-restore.ts does it).
 *
 * No sign-in. The key in the link is the permission, and it was sent only to
 * the address the notice goes to. It arrives in the body of a POST, never in
 * a URL, so no access log holds it. What a key can do is small and can be
 * undone: exchange the track on file for one that was on file in the last 30
 * days, for one pilot on one task. `versionForKey()` says when it ends.
 *
 * Unknown, ended and hidden answer the same. A hidden competition opens for
 * its organisers and whoever holds its own link, and this is neither.
 *
 * It is an undo, not a submission, so the two-day limit on tracks from other
 * people (`othersTooLate`) does not apply to it. The organiser's own stops do:
 * once the task or the competition is closed, the scores are theirs to change,
 * and the refusal says who to ask.
 */

import { Hono } from "hono";
import type { Context } from "hono";
import type { AnonEnv } from "../env";
import type { FlightSummaryWire } from "@glidecomp/engine";
import { encodeId } from "../sqids";
import {
  RESTORE_KEY_MISSES,
  RESTORE_LINK_USES,
  addressBucket,
  chargeBudget,
  peekBudget,
} from "../rate-limit";
import { fetchIgcFile } from "../scoring/track-store";
import { submissionComp, submissionTask, type SubmitRefusalBody } from "../submission-gate";
import { restorableTrack, restoreTrackVersion, type RestorableTrack } from "../track-restore";
import { flightSummaryOf } from "../track-upload";
import {
  keptUntil,
  keptVersions,
  trackFileId,
  versionForKey,
  type TrackFileColumns,
  type TrackVersion,
} from "../track-versions";
import { restoreByKeySchema, restoreKeySchema, validated } from "../validators";

/** Files read to say what is in them. The rest are listed without. */
const MAX_FILES_READ = 6;

/** A track on the page: the one on file, or an earlier one. */
export interface RestoreTrackWire {
  uploaded_at: string;
  uploaded_by_name: string | null;
  /** What is in the file; null when we could not read it, or did not try. */
  flight_summary: FlightSummaryWire | null;
  /** False when there were too many to read them all, and this was left out. */
  flight_read: boolean;
}

export interface RestorePageWire {
  pilot_name: string;
  comp_pilot_id: string;
  comp: { comp_id: string; name: string; timezone: string | null };
  task: { task_id: string; name: string; task_date: string };
  on_file: RestoreTrackWire;
  /** Most recently replaced first. */
  earlier: (RestoreTrackWire & { version_id: string; replaced_at: string; kept_until: string })[];
  /** Why nothing can be restored now, or null. */
  closed: SubmitRefusalBody | null;
}

type Opened = {
  /** The earlier track the link was sent about. */
  linked: TrackVersion;
  track: RestorableTrack;
  versions: TrackVersion[];
  comp: { name: string; timezone: string | null };
  task: { name: string; task_date: string };
  closed: SubmitRefusalBody | null;
};

/** What a key opens, or the response that turns it away. */
async function open(c: Context<AnonEnv>, key: string): Promise<Opened | { response: Response }> {
  const db = c.env.DB;
  const alphabet = c.env.SQIDS_ALPHABET;
  const address = addressBucket(c.req.header("cf-connecting-ip") ?? "unknown");
  const tooMany = (seconds: number) => ({
    response: c.json({ error: "Too many tries today. Try again tomorrow.", code: "rate_limited" }, 429, {
      "Retry-After": String(seconds),
    }),
  });
  const gone = async () => {
    await chargeBudget(db, "restore-miss", address, RESTORE_KEY_MISSES);
    return {
      response: c.json(
        {
          error:
            "This link does not work. A link lasts 30 days, and ends sooner if an organiser " +
            "changes your track, status or email address. If the wrong track is on file, ask the organiser.",
          code: "link_unknown",
        },
        404
      ),
    };
  };

  const misses = await peekBudget(db, "restore-miss", address, RESTORE_KEY_MISSES);
  if (!misses.allowed) return tooMany(misses.retryAfterSeconds);

  const linked = await versionForKey(db, key);
  const track = linked && (await restorableTrack(db, "tt.task_track_id = ?", linked.task_track_id));
  if (!linked || !track) return gone();

  const uses = await chargeBudget(db, "restore-use", linked.task_track_version_id, RESTORE_LINK_USES);
  if (!uses.allowed) return tooMany(uses.retryAfterSeconds);

  const row = await db
    .prepare(
      `SELECT c.name, c.timezone, c.test, t.name AS task_name, t.task_date
       FROM task t JOIN comp c ON c.comp_id = t.comp_id WHERE t.task_id = ?`
    )
    .bind(track.task_id)
    .first<{ name: string; timezone: string | null; test: number; task_name: string; task_date: string }>();
  if (!row || row.test) return gone();

  // The stops a pilot's own upload meets, in the same words.
  const comp = await submissionComp(db, alphabet, track.comp_id, null);
  const task =
    "refusal" in comp
      ? comp
      : await submissionTask(db, alphabet, comp.comp, track.task_id, async () => false);

  return {
    linked,
    track,
    versions: await keptVersions(db, "v.task_track_id = ?", [track.task_track_id]),
    comp: { name: row.name, timezone: row.timezone },
    task: { name: row.task_name, task_date: row.task_date },
    closed: "refusal" in task ? task.refusal.body : null,
  };
}

export const trackRestoreRoutes = new Hono<AnonEnv>()
  // Hyphenated so it can never be a comp's sqid, which is a–z only.
  // ── POST /api/comp/restore-track/look ── What the link is about
  .post("/api/comp/restore-track/look", validated("json", restoreKeySchema), async (c) => {
    const opened = await open(c, c.req.valid("json").key);
    if ("response" in opened) return opened.response;
    const { linked, track, versions, comp, task, closed } = opened;

    const wire = async (row: TrackFileColumns, read: boolean): Promise<RestoreTrackWire> => ({
      uploaded_at: row.uploaded_at,
      uploaded_by_name: row.uploaded_by_name,
      flight_summary: read ? flightSummaryOf(await fetchIgcFile(c.env.R2, row.igc_filename)) : null,
      flight_read: read,
    });

    // The one the email was about and the oldest are the likeliest to be
    // wanted, so they are read before the rest, newest first.
    const byWant = new Set(
      [linked, ...versions.slice(-1), ...versions].map((v) => v.igc_filename)
    );
    const toRead = new Set([...byWant].slice(0, MAX_FILES_READ - 1));

    // One file at a time: each is parsed whole.
    const onFile = await wire(track, true);
    const earlier: RestorePageWire["earlier"] = [];
    for (const version of versions) {
      earlier.push({
        ...(await wire(version, toRead.has(version.igc_filename))),
        version_id: await trackFileId(version),
        replaced_at: version.replaced_at,
        kept_until: keptUntil(version.replaced_at),
      });
    }

    c.header("Cache-Control", "private, no-store");
    const encode = (id: number) => encodeId(c.env.SQIDS_ALPHABET, id);
    return c.json({
      pilot_name: track.registered_pilot_name,
      comp_pilot_id: encode(track.comp_pilot_id),
      comp: { comp_id: encode(track.comp_id), ...comp },
      task: { task_id: encode(track.task_id), ...task },
      on_file: onFile,
      earlier,
      closed,
    } satisfies RestorePageWire);
  })

  // ── POST /api/comp/restore-track ── Put one of them back
  .post("/api/comp/restore-track", validated("json", restoreByKeySchema), async (c) => {
    const { key, version_id } = c.req.valid("json");
    const opened = await open(c, key);
    if ("response" in opened) return opened.response;
    const { track, versions, closed } = opened;
    if (closed) return c.json(closed, 403);

    const restored = await restoreTrackVersion(c, {
      track,
      versions,
      versionId: version_id,
      actor: null,
      lock: true,
      note: ", with the link emailed to the pilot. Replacing it now needs a sign-in",
    });
    if (!restored.ok) {
      const { kind, message } = restored.refusal;
      return c.json({ error: message, code: kind }, kind === "version_gone" ? 404 : 409);
    }
    return c.json({ success: true });
  });
