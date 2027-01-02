/**
 * Merging two entries for one pilot: what it would do, and doing it
 * (pilot-merge.ts). Organisers only, and not in the assistants' fence
 * (middleware/mcp-fence.ts): it says that two people are one.
 */
import { Hono } from "hono";
import type { AuthedEnv } from "../env";
import { requireAuth, requireCompAdmin } from "../middleware/auth";
import { sqidsMiddleware } from "../middleware/sqids";
import {
  loadMergePlan,
  mergePilots,
  mergedDetails,
  trackPenalty,
  type MergePlan,
  type TaskRecord,
} from "../pilot-merge";
import { decodeId, encodeId } from "../sqids";
import { mergePilotSchema, mergePlanSchema, validated } from "../validators";
import { serializeCompPilot } from "./pilot";

/** What one entry has on one task, as the page shows it. */
function serializeRecord(record: TaskRecord | null, unit: MergePlan["unit"]) {
  if (!record) return null;
  const { track, manualFlight, status } = record;
  return {
    track: track && {
      active: track.active === 1,
      uploaded_at: track.uploaded_at,
      uploaded_by_name: track.uploaded_by_name,
      igc_pilot_name: track.igc_pilot_name,
      penalty: trackPenalty(track, unit),
      penalty_reason: track.penalty_reason,
      earlier_tracks: track.earlier,
    },
    manual_flight: manualFlight && {
      made_goal: manualFlight.made_goal === 1,
      distance: manualFlight.computed_distance,
      set_by_name: manualFlight.set_by_name,
    },
    status_key: status?.status_key ?? null,
    status_note: status?.note ?? null,
  };
}

export const pilotMergeRoutes = new Hono<AuthedEnv>()
  // ── GET /api/comp/:comp_id/pilot/:comp_pilot_id/merge?with= ── Admin: what
  // merging these two entries would do, whichever is kept
  .get(
    "/api/comp/:comp_id/pilot/:comp_pilot_id/merge",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("query", mergePlanSchema),
    async (c) => {
      const alphabet = c.env.SQIDS_ALPHABET;
      const withId = decodeId(alphabet, c.req.valid("query").with);
      const plan =
        withId === null
          ? null
          : await loadMergePlan(c.env.DB, c.var.ids.comp_id!, c.var.ids.comp_pilot_id!, withId);
      if (!plan) return c.json({ error: "Pilot not found in this competition" }, 404);

      c.header("Cache-Control", "private, no-store");
      const [a, b] = plan.entries;
      return c.json({
        state: plan.state,
        refusal: plan.refusal,
        /** In the order asked for. `if_kept` is what becomes of the details of
         * both when this is the one that stays. */
        entries: [
          [a, b],
          [b, a],
        ].map(([entry, other]) => {
          const { filled, lost } = mergedDetails(entry, other);
          return {
            ...serializeCompPilot(alphabet, entry),
            if_kept: { filled: filled.map((d) => d.label), lost: lost.map((d) => d.label) },
          };
        }),
        tasks: plan.tasks.map((t) => {
          const records = plan.entries.map((e) => t.records.get(e.comp_pilot_id) ?? null);
          const files = records.map((r) => r?.track?.igc_sha256 ?? null);
          return {
            task_id: encodeId(alphabet, t.task_id),
            name: t.name,
            task_date: t.task_date,
            pilot_classes: t.classes,
            clash: t.clash,
            same_file: files[0] !== null && files[0] === files[1],
            /** What each has, in the order of `entries`. */
            records: records.map((r) => serializeRecord(r, plan.unit)),
          };
        }),
      });
    }
  )

  // ── POST /api/comp/:comp_id/pilot/:comp_pilot_id/merge ── Admin: merge
  // another entry into this one. Audited and re-scored by mergePilots().
  .post(
    "/api/comp/:comp_id/pilot/:comp_pilot_id/merge",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", mergePilotSchema),
    async (c) => {
      const alphabet = c.env.SQIDS_ALPHABET;
      const body = c.req.valid("json");
      const removeId = decodeId(alphabet, body.remove);
      if (removeId === null) return c.json({ error: "Pilot not found in this competition" }, 404);

      const results = new Map<number, number>();
      for (const [task, pilot] of Object.entries(body.results)) {
        const taskId = decodeId(alphabet, task);
        const pilotId = decodeId(alphabet, pilot);
        if (taskId !== null && pilotId !== null) results.set(taskId, pilotId);
      }
      const merged = await mergePilots(c, {
        compId: c.var.ids.comp_id!,
        keepId: c.var.ids.comp_pilot_id!,
        removeId,
        state: body.state,
        results,
        user: c.var.user,
        taskRef: (taskId) => encodeId(alphabet, taskId),
      });
      if (!merged.ok) return c.json(merged.body, merged.status);
      return c.json({ success: true as const });
    }
  );
