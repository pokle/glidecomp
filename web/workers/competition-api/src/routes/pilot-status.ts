import { Hono } from "hono";
import type { AuthUser, AuthedEnv } from "../env";
import { encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth } from "../middleware/auth";
import { isCompAdmin } from "../super-admin";
import { hiddenFromCaller, visibleComp } from "../comp-visibility";
import {
  upsertPilotStatusSchema,
  updatePilotStatusNoteSchema,
  validated,
} from "../validators";
import { audit, describeChange } from "../audit";
import { pilotStatusLabel } from "../pilot-statuses";
import { bumpAndRevalidateScores } from "../score-store";
import { othersLastDay, othersTooLate } from "../submission-gate";
import { formatCalendarDay } from "../track-day";
import {
  supersedeActiveTrack,
  supersedeActiveManualFlights,
  markLandedFromEvidence,
} from "../manual-flight-store";

interface StatusRow {
  task_pilot_status_id: number;
  task_id: number;
  comp_pilot_id: number;
  status_key: string;
  note: string | null;
  set_by_name: string;
  set_at: string;
}

/**
 * Serialize a task_pilot_status row for API responses. The status
 * vocabulary is fixed (see pilot-statuses.ts), so the human-readable label
 * is derived from the stored key rather than joined from per-comp config.
 */
function serializeStatus(
  alphabet: string,
  row: StatusRow & { pilot_name: string }
) {
  return {
    task_pilot_status_id: encodeId(alphabet, row.task_pilot_status_id),
    task_id: encodeId(alphabet, row.task_id),
    comp_pilot_id: encodeId(alphabet, row.comp_pilot_id),
    pilot_name: row.pilot_name,
    status_key: row.status_key,
    status_label: pilotStatusLabel(row.status_key),
    note: row.note,
    set_by_name: row.set_by_name,
    set_at: row.set_at,
  };
}

/**
 * Authorisation: a caller may mutate pilot status if they are
 *   (a) a comp admin, or
 *   (b) themselves the pilot being marked (self-service), or
 *   (c) a registered pilot in the same comp AND `open_igc_upload` is
 *       enabled (buddy marking). We reuse the existing `open_igc_upload`
 *       flag because it expresses the same "pilots trust each other" mode
 *       that's already configured for on-behalf track uploads — no new
 *       setting to explain. It ends when on-behalf uploads end, two days
 *       after the task (`othersTooLate`): a status or a manual flight can
 *       take a pilot's track out of the scores, as another track would.
 *
 * Returns null on success, or an error tuple to return.
 */
export async function authorizeStatusMutation(
  db: D1Database,
  compId: number,
  taskId: number,
  targetCompPilotId: number,
  user: AuthUser,
  openIgcUpload: boolean
): Promise<{ status: 403; error: string } | null> {
  if (await isCompAdmin(db, compId, user)) return null;

  // Is the caller the registered pilot themselves?
  const self = await db
    .prepare(
      `SELECT cp.comp_pilot_id FROM comp_pilot cp
       JOIN pilot p ON cp.pilot_id = p.pilot_id
       WHERE cp.comp_pilot_id = ? AND p.user_id = ?`
    )
    .bind(targetCompPilotId, user.id)
    .first();
  if (self) return null;

  if (!openIgcUpload) {
    return {
      status: 403,
      error: "Only admins or the pilot themselves can set status in this competition",
    };
  }

  // Buddy marking — caller must be registered in this comp
  const buddy = await db
    .prepare(
      `SELECT cp.comp_pilot_id FROM comp_pilot cp
       JOIN pilot p ON cp.pilot_id = p.pilot_id
       WHERE cp.comp_id = ? AND p.user_id = ?`
    )
    .bind(compId, user.id)
    .first();
  if (!buddy) {
    return {
      status: 403,
      error: "Only registered pilots can set status on behalf of others in this competition",
    };
  }

  const task = await db
    .prepare(
      `SELECT t.name, t.task_date, c.timezone FROM task t JOIN comp c ON c.comp_id = t.comp_id
       WHERE t.task_id = ? AND t.comp_id = ?`
    )
    .bind(taskId, compId)
    .first<{ name: string; task_date: string; timezone: string | null }>();
  if (task && othersTooLate(task.task_date, task.timezone)) {
    return {
      status: 403,
      error:
        `Other pilots could change this for ${task.name} until ` +
        `${formatCalendarDay(othersLastDay(task.task_date))}. ` +
        `Now only the pilot, signed in, or an organiser can.`,
    };
  }
  return null;
}

export const pilotStatusRoutes = new Hono<AuthedEnv>()
  // ── GET /api/comp/:comp_id/task/:task_id/pilot-status ── List all statuses
  // Public (same visibility rules as scores): test comps require admin.
  // Only pilots marked away from the Present default (absent/dnf/landed) have
  // a row; everyone else is Present implicitly.
  .get(
    "/api/comp/:comp_id/task/:task_id/pilot-status",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      const comp = await visibleComp(c, compId);
      if (!comp) return c.json({ error: "Not found" }, 404);

      // Verify task belongs to this comp
      const task = await c.env.DB.prepare(
        "SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first();
      if (!task) return c.json({ error: "Task not found" }, 404);

      const rows = await c.env.DB.prepare(
        `SELECT tps.task_pilot_status_id, tps.task_id, tps.comp_pilot_id,
                tps.status_key, tps.note, tps.set_by_name, tps.set_at,
                cp.registered_pilot_name AS pilot_name
         FROM task_pilot_status tps
         JOIN comp_pilot cp ON tps.comp_pilot_id = cp.comp_pilot_id
         WHERE tps.task_id = ?`
      )
        .bind(taskId)
        .all<StatusRow & { pilot_name: string }>();

      return c.json({
        statuses: rows.results.map((r) => serializeStatus(alphabet, r)),
      });
    }
  )

  // ── PUT /api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id ──
  // Upsert a pilot's status for a task. Any valid status replaces the
  // previous one (mutually exclusive). To make a pilot Present again, DELETE.
  //
  // Deliberately NOT gated by task.submissions_closed. Marking the day's
  // absentees and DNFs is exactly what an organiser does AFTER closing the
  // task for submissions; gating it here would make the flag unusable.
  .put(
    "/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    validated("json", upsertPilotStatusSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const user = c.var.user;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      const comp = await c.env.DB.prepare(
        "SELECT comp_id, open_igc_upload, test FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ comp_id: number; open_igc_upload: number; test: number }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);

      // A hidden test comp answers as a missing one, exactly as this file's
      // own GET does. A status is a scoring input — absent/DNF/landed feed
      // launch validity (S7F §10.1) — so writing one into somebody's
      // unpublished rehearsal is not the harmless annotation it looks like.
      if (await hiddenFromCaller(c.env.DB, compId, comp.test, user)) {
        return c.json({ error: "Competition not found" }, 404);
      }

      // Verify task belongs to this comp
      const task = await c.env.DB.prepare(
        "SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first();
      if (!task) return c.json({ error: "Task not found" }, 404);

      // Verify pilot belongs to this comp and get display name
      const cp = await c.env.DB.prepare(
        "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
      )
        .bind(compPilotId, compId)
        .first<{ comp_pilot_id: number; registered_pilot_name: string }>();
      if (!cp) return c.json({ error: "Pilot not found in this competition" }, 404);

      const authErr = await authorizeStatusMutation(
        c.env.DB,
        compId,
        taskId,
        compPilotId,
        user,
        !!comp.open_igc_upload
      );
      if (authErr) return c.json({ error: authErr.error }, authErr.status);

      // Load previous row for audit diff
      const prev = await c.env.DB.prepare(
        `SELECT task_pilot_status_id, status_key, note
         FROM task_pilot_status WHERE task_id = ? AND comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .first<{
          task_pilot_status_id: number;
          status_key: string;
          note: string | null;
        }>();

      const now = new Date().toISOString();
      const note = body.note ?? null;
      const newLabel = pilotStatusLabel(body.status_key);

      if (prev) {
        await c.env.DB.prepare(
          `UPDATE task_pilot_status
           SET status_key = ?, note = ?, set_by_user_id = ?, set_by_name = ?, set_at = ?
           WHERE task_pilot_status_id = ?`
        )
          .bind(
            body.status_key,
            note,
            user.id,
            user.name,
            now,
            prev.task_pilot_status_id
          )
          .run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO task_pilot_status
             (comp_id, task_id, comp_pilot_id, status_key, note, set_by_user_id, set_by_name, set_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            compId,
            taskId,
            compPilotId,
            body.status_key,
            note,
            user.id,
            user.name,
            now
          )
          .run();
      }

      // Setting Absent or DNF means the pilot did not record a scored flight:
      // supersede any active track OR manual flight (kept, not scored). This is
      // the fix for the bug where marking DNF left a still-scoring track on
      // disk — scoring now reads only active records (issue #306).
      const trackSuperseded = await supersedeActiveTrack(c.env.DB, user, compId, taskId, compPilotId);
      const manualSuperseded = await supersedeActiveManualFlights(
        c.env.DB,
        taskId,
        compPilotId
      );

      // A pilot's status is a scoring input: non-absent pilots count toward
      // launch validity's "pilots present" (FAI S7F §10.1). Bump right after
      // the write, beside audit().
      await bumpAndRevalidateScores(c, [taskId]);

      // Audit: describe the change in human-readable form, using the full
      // English label (never the stored TLA) for the transparency record.
      const prevLabel = prev ? pilotStatusLabel(prev.status_key) : null;
      let description: string;
      if (!prev) {
        description = `Set status for ${cp.registered_pilot_name} to "${newLabel}"`;
      } else if (prev.status_key !== body.status_key) {
        description = describeChange(
          `status for ${cp.registered_pilot_name}`,
          prevLabel,
          newLabel
        );
      } else if ((prev.note ?? "") !== (note ?? "")) {
        description = describeChange(
          `status note for ${cp.registered_pilot_name} (${newLabel})`,
          prev.note,
          note
        );
      } else {
        description = `Re-confirmed status for ${cp.registered_pilot_name} as "${newLabel}"`;
      }
      if (trackSuperseded || manualSuperseded) {
        const what = trackSuperseded ? "track" : "manual flight";
        description += ` (superseded their ${what}, no longer scored)`;
      }

      await audit(c.env.DB, user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: cp.registered_pilot_name,
        description,
      });

      // Return the fresh row
      const row = await c.env.DB.prepare(
        `SELECT tps.task_pilot_status_id, tps.task_id, tps.comp_pilot_id,
                tps.status_key, tps.note, tps.set_by_name, tps.set_at,
                cp.registered_pilot_name AS pilot_name
         FROM task_pilot_status tps
         JOIN comp_pilot cp ON tps.comp_pilot_id = cp.comp_pilot_id
         WHERE tps.task_id = ? AND tps.comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .first<StatusRow & { pilot_name: string }>();

      return c.json(serializeStatus(alphabet, row!));
    }
  )

  // ── PATCH /api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id ──
  // Edit just the note on an existing status, leaving the status key
  // unchanged. Used by the inline-editable note UI. A note carries no
  // scoring meaning, so this does not bump scores.
  .patch(
    "/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    validated("json", updatePilotStatusNoteSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const user = c.var.user;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      const comp = await c.env.DB.prepare(
        "SELECT comp_id, open_igc_upload, test FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ comp_id: number; open_igc_upload: number; test: number }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);

      // Same gate as the upsert above: a hidden test comp is missing to
      // everyone but its admins.
      if (await hiddenFromCaller(c.env.DB, compId, comp.test, user)) {
        return c.json({ error: "Competition not found" }, 404);
      }

      const cp = await c.env.DB.prepare(
        "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
      )
        .bind(compPilotId, compId)
        .first<{ comp_pilot_id: number; registered_pilot_name: string }>();
      if (!cp) return c.json({ error: "Pilot not found in this competition" }, 404);

      const task = await c.env.DB.prepare(
        "SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first();
      if (!task) return c.json({ error: "Task not found" }, 404);

      const authErr = await authorizeStatusMutation(
        c.env.DB,
        compId,
        taskId,
        compPilotId,
        user,
        !!comp.open_igc_upload
      );
      if (authErr) return c.json({ error: authErr.error }, authErr.status);

      const prev = await c.env.DB.prepare(
        `SELECT task_pilot_status_id, status_key, note
         FROM task_pilot_status WHERE task_id = ? AND comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .first<{
          task_pilot_status_id: number;
          status_key: string;
          note: string | null;
        }>();
      if (!prev) {
        return c.json(
          { error: "No status set for this pilot; PUT first to create one" },
          404
        );
      }

      const now = new Date().toISOString();
      await c.env.DB.prepare(
        `UPDATE task_pilot_status
         SET note = ?, set_by_user_id = ?, set_by_name = ?, set_at = ?
         WHERE task_pilot_status_id = ?`
      )
        .bind(body.note, user.id, user.name, now, prev.task_pilot_status_id)
        .run();

      if ((prev.note ?? "") !== (body.note ?? "")) {
        await audit(c.env.DB, user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: cp.registered_pilot_name,
          description: describeChange(
            `status note for ${cp.registered_pilot_name} (${pilotStatusLabel(prev.status_key)})`,
            prev.note,
            body.note
          ),
        });
      }

      const row = await c.env.DB.prepare(
        `SELECT tps.task_pilot_status_id, tps.task_id, tps.comp_pilot_id,
                tps.status_key, tps.note, tps.set_by_name, tps.set_at,
                cp.registered_pilot_name AS pilot_name
         FROM task_pilot_status tps
         JOIN comp_pilot cp ON tps.comp_pilot_id = cp.comp_pilot_id
         WHERE tps.task_id = ? AND tps.comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .first<StatusRow & { pilot_name: string }>();

      return c.json(serializeStatus(alphabet, row!));
    }
  )

  // ── DELETE /api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id ──
  // Clear a pilot's status, returning them to the Present default.
  .delete(
    "/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const user = c.var.user;

      const comp = await c.env.DB.prepare(
        "SELECT comp_id, open_igc_upload, test FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ comp_id: number; open_igc_upload: number; test: number }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);

      // Same gate as the upsert above: a hidden test comp is missing to
      // everyone but its admins.
      if (await hiddenFromCaller(c.env.DB, compId, comp.test, user)) {
        return c.json({ error: "Competition not found" }, 404);
      }

      const cp = await c.env.DB.prepare(
        "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
      )
        .bind(compPilotId, compId)
        .first<{ comp_pilot_id: number; registered_pilot_name: string }>();
      if (!cp) return c.json({ error: "Pilot not found in this competition" }, 404);

      const task = await c.env.DB.prepare(
        "SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first();
      if (!task) return c.json({ error: "Task not found" }, 404);

      const authErr = await authorizeStatusMutation(
        c.env.DB,
        compId,
        taskId,
        compPilotId,
        user,
        !!comp.open_igc_upload
      );
      if (authErr) return c.json({ error: authErr.error }, authErr.status);

      const prev = await c.env.DB.prepare(
        `SELECT status_key FROM task_pilot_status
         WHERE task_id = ? AND comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .first<{ status_key: string }>();
      if (!prev) return c.json({ success: true });

      await c.env.DB.prepare(
        `DELETE FROM task_pilot_status
         WHERE task_id = ? AND comp_pilot_id = ?`
      )
        .bind(taskId, compPilotId)
        .run();

      // Explicitly returning a pilot to Present supersedes any active flight
      // record (a Landed pilot's track/manual): Present means "no scored
      // flight". Retained, not deleted, so it can be restored (issue #306).
      const trackSuperseded = await supersedeActiveTrack(c.env.DB, user, compId, taskId, compPilotId);
      const manualSuperseded = await supersedeActiveManualFlights(
        c.env.DB,
        taskId,
        compPilotId
      );

      // Clearing a status changes who counts as present — bump scores.
      await bumpAndRevalidateScores(c, [taskId]);

      const supersededNote =
        trackSuperseded || manualSuperseded
          ? ` (superseded their ${trackSuperseded ? "track" : "manual flight"}, no longer scored)`
          : "";
      await audit(c.env.DB, user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: cp.registered_pilot_name,
        description: `Cleared status "${pilotStatusLabel(prev.status_key)}" for ${cp.registered_pilot_name} (back to Present)${supersededNote}`,
      });

      return c.json({ success: true });
    }
  );

/**
 * Track-upload hook. Called by igc.ts after a successful IGC insert or
 * replace: a pilot with a track has flown (the track is the active evidence),
 * so their outcome becomes Landed (overriding any prior Present/Absent/DNF).
 * Evidence is a track XOR a manual flight, so this also supersedes any active
 * manual flight for the pilot (retained, not scored). Idempotent — if the
 * pilot is already Landed with a track and nothing to supersede, no audit
 * noise is emitted.
 *
 * The surrounding upload already bumps the task's scores, and these writes
 * commit before that bump's deferred revalidation runs, so the recompute sees
 * the reconciled state — no separate bump needed here.
 *
 * Never throws. The track is on file and scored by now, and the caller has
 * still to tell the pilot about it.
 *
 * `user` is null for an anonymous submission; the status row and the audit
 * line then name the source rather than a person (see markLandedFromEvidence).
 */
export async function applyStatusOnTrackUpload(
  db: D1Database,
  user: AuthUser | null,
  compId: number,
  taskId: number,
  compPilotId: number,
  pilotName: string,
  how: "uploaded" | "restored" = "uploaded"
): Promise<void> {
  try {
    // A track is now the active evidence — supersede any active manual flight.
    const manualSuperseded = await supersedeActiveManualFlights(db, taskId, compPilotId);
    const prevKey = await markLandedFromEvidence(db, user, compId, taskId, compPilotId);

    // Nothing changed (already Landed via a track, no manual to supersede).
    if (prevKey === "landed" && !manualSuperseded) return;

    await audit(db, user, compId, {
      subject_type: "pilot",
      subject_id: compPilotId,
      subject_name: pilotName,
      description:
        `Set status "Landed" for ${pilotName} because a track was ${how}` +
        (manualSuperseded ? " (superseded their manual flight)" : ""),
    });
  } catch (err) {
    console.error("status not set after a track arrived", err);
  }
}
