/**
 * "Is my track for this task in?" — the one line the task page shows a
 * signed-in pilot above the scores.
 *
 * It answers only about the caller: whether their account is on this
 * competition's roster, and whether they have an active track for this task.
 * It never names another pilot, so it can be asked of a competition whose
 * roster the caller could not otherwise read.
 *
 * The task page used to work this out on the client from the whole roster and
 * the whole track list, matching on `linked_email` — which the public roster
 * sets to null (routes/pilot.ts, SEC-15). It never matched, so the line never
 * appeared, and two full lists were downloaded on every visit for nothing.
 *
 * "Registered" means the caller's account is linked to a `comp_pilot` row.
 * An unclaimed registration under their address is not theirs until they
 * claim it (`findEntry` in roster-entry.ts), so it does not count here either.
 *
 * Reads gate through `readVisibleComp()` like every read route. The answer
 * is about one person, so it is never shared-cached. A route an MCP access
 * token may call is listed in MCP_ROUTES on purpose; this one is not, so a
 * token gets a 403.
 */
import { Hono } from "hono";
import type { AuthedEnv } from "../env";
import { requireAuth } from "../middleware/auth";
import { sqidsMiddleware } from "../middleware/sqids";
import { firstRow, readVisibleComp } from "../comp-visibility";

export const myTrackRoutes = new Hono<AuthedEnv>().get(
  "/api/comp/:comp_id/task/:task_id/my-track",
  requireAuth,
  sqidsMiddleware,
  async (c) => {
    const compId = c.var.ids.comp_id!;
    const taskId = c.var.ids.task_id!;
    const userId = c.var.user.id;
    const db = c.env.DB;

    const read = await readVisibleComp(
      c,
      compId,
      "comp_id",
      db
        .prepare("SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?")
        .bind(taskId, compId),
      db
        .prepare(
          `SELECT cp.comp_pilot_id
           FROM comp_pilot cp JOIN pilot p ON p.pilot_id = cp.pilot_id
           WHERE cp.comp_id = ? AND p.user_id = ?
           LIMIT 1`
        )
        .bind(compId, userId),
      db
        .prepare(
          `SELECT tt.uploaded_at
           FROM task_track tt
           JOIN comp_pilot cp ON cp.comp_pilot_id = tt.comp_pilot_id
           JOIN pilot p ON p.pilot_id = cp.pilot_id
           WHERE tt.task_id = ? AND cp.comp_id = ? AND p.user_id = ? AND tt.active = 1
           ORDER BY tt.uploaded_at DESC
           LIMIT 1`
        )
        .bind(taskId, compId, userId)
    );
    if (!read) return c.json({ error: "Not found" }, 404);
    const [taskRow, mineRow, trackRow] = read.rows;
    if (!firstRow(taskRow!)) return c.json({ error: "Task not found" }, 404);

    const registered = firstRow(mineRow!) !== null;
    const track = firstRow<{ uploaded_at: string }>(trackRow!);
    c.header("Cache-Control", "private, no-store");
    return c.json({
      registered,
      track: registered && track ? { uploaded_at: track.uploaded_at } : null,
    });
  }
);
