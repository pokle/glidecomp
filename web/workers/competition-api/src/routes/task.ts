import { Hono } from "hono";
import type { AuthedEnv } from "../env";
import { encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { allRows, firstRow, readVisibleComp } from "../comp-visibility";
import { createTaskSchema, updateTaskSchema, validated } from "../validators";
import { audit, auditAll, describeChange, excerpt } from "../audit";
import {
  boolFromDb,
  boolToDb,
  deepChanged,
  planPatch,
  type PatchFieldTable,
} from "../lib/patch-fields";
import type { z } from "zod";
import {
  bumpAndRevalidateScores,
  isRowStale,
  readTaskScoreRow,
  rowHasResult,
  scheduleTaskRevalidation,
  type StoredTaskScore,
} from "../score-store";
import { planScoresMark, taskMarkWire } from "../scores-mark";
import { summarizeXctskChange, describeTaskSummary } from "../xctsk-summary";
import { ensureCompTimezone } from "../comp-timezone";
import { deleteWithTrackFiles, trackFilesOf } from "../track-files";
import { taskClassRefusal } from "../pilot-classes";
import { addDays, cloneTaskName, rebaseXctskTimes } from "../task-clone";

const MAX_TASKS_PER_COMP = 50;

/**
 * Validate a task's geometry against the competition's scoring format.
 *
 * Open-distance competitions score from the take-off exit with no goal, so
 * every task must define exactly one turnpoint, typed TAKEOFF. GAP tasks are
 * unconstrained here. Returns an error message, or null when the geometry is
 * acceptable (including when no route is set yet).
 */
function validateTaskGeometryForFormat(
  scoringFormat: string,
  xctsk: { turnpoints?: { type?: string }[] } | null | undefined
): string | null {
  if (scoringFormat !== "open_distance" || !xctsk) return null;
  const turnpoints = xctsk.turnpoints ?? [];
  if (turnpoints.length !== 1 || turnpoints[0]?.type !== "TAKEOFF") {
    return "Open distance tasks must have exactly one turnpoint, of type Takeoff.";
  }
  return null;
}

/**
 * What each updatable task field means: where it is stored, and what a change
 * to it does to the audit log and to the published scores.
 *
 * Read the `bumpsScores` column down: the task's date, its scored classes, its
 * route, a stop and a cancellation feed the scored output; weather notes, the submissions-closed
 * flag and the practice flag deliberately do not. Weather notes are prose about the day and change
 * no score. Closing the task is not a scoring input either — nothing the
 * scorer reads depends on whether further evidence may arrive, and closing the
 * day does not retroactively change a single points figure. Nor is a practice
 * day: it changes the competition's totals, which are added up on every read
 * (`countedTasksStatement()`), and not one point of the task's own. All three
 * are still audit-logged: the notes are published text attributed to the
 * organisers, the close is the record that makes a later organiser upload
 * legible rather than mysterious, and the practice flag moves every total.
 *
 * `pilot_classes` is absent from the table on purpose — it lives in
 * `task_class`, not on the task row, so its write and its diff are handled by
 * the caller. So is `scores_mark`: whether it may be set depends on the rest of
 * the save and on the stored scores (`planScoresMark()`). It bumps nothing.
 */
function taskFieldTable(
  normalisedStopTime: string | null | undefined
): PatchFieldTable<z.infer<typeof updateTaskSchema>> {
  return {
    name: {
      column: "name",
      describe: (was, now) => describeChange("task name", was, now),
    },
    task_date: {
      column: "task_date",
      describe: (was, now) => describeChange("task date", was, now),
      bumpsScores: true,
    },
    // Compared as PARSED routes, not as the stored strings: two encodings of
    // the same route are the same route, and only the summariser wants the
    // JSON back.
    xctsk: {
      column: "xctsk",
      toDb: (v) => (v ? JSON.stringify(v) : null),
      fromDb: (v) => (v ? JSON.parse(v as string) : null),
      changed: deepChanged,
      describe: (was, now) => {
        if (!was && now) return `Set task route: ${describeTaskSummary(now)}`;
        if (was && !now) return "Cleared task route";
        if (!was || !now) return [];
        const summary = summarizeXctskChange(JSON.stringify(was), now);
        return summary ? `Updated task route: ${summary}` : "Updated task route";
      },
      bumpsScores: true,
    },
    // Stopped tasks (issue #264, S7F §13.4): stored as a normalised ISO UTC
    // instant so the scorer and the UI agree on it. Stopping (or un-stopping)
    // a task rescores every pilot in it — the §13.4 machinery turns on and off
    // with this field.
    stop_announcement_time: {
      column: "stop_announcement_time",
      toDb: () => normalisedStopTime,
      changed: (was) => was !== normalisedStopTime,
      describe: (was) => {
        if (was === null && normalisedStopTime !== null) {
          return `Stopped the task — stop announcement time ${normalisedStopTime} (scored per FAI S7F §13.4)`;
        }
        if (normalisedStopTime === null) {
          return "Cleared the task stop — task scored as run to completion";
        }
        return describeChange(
          "task stop announcement time",
          was,
          normalisedStopTime
        );
      },
      bumpsScores: true,
    },
    // The audit line quotes an EXCERPT rather than the field: a
    // 4000-character debrief pasted verbatim into the public audit log would
    // bury every other entry around it.
    weather_notes: {
      column: "weather_notes",
      fromDb: (v) => (v as string | null) ?? "",
      describe: (was, now) => {
        const text = (now as string).trim();
        if (text.length === 0) return "Cleared the weather notes";
        const had = (was as string).trim().length > 0;
        return `${had ? "Updated" : "Added"} the weather notes: "${excerpt(text)}"`;
      },
    },
    // Says who may still submit, because that is the part an organiser gets
    // wrong: they close the task and are then surprised to find they can
    // still upload.
    submissions_closed: {
      column: "submissions_closed",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (_was, now) =>
        now
          ? "Closed the task for track submissions — organisers can still upload"
          : "Reopened the task for track submissions",
    },
    practice: {
      column: "practice",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (_was, now) =>
        now
          ? "Made the task a practice day — its points do not count towards the competition"
          : "Made the task count towards the competition — it was a practice day",
    },
    // Nothing is computed while the task is cancelled. The bump matters when it
    // is put back: what changed meanwhile is scored then.
    cancelled: {
      column: "cancelled",
      toDb: boolToDb,
      fromDb: boolFromDb,
      describe: (_was, now) =>
        now
          ? "Cancelled the task — it is not scored and does not count towards the competition; its tracks are kept"
          : "Put the task back — it was cancelled, and is scored again",
      bumpsScores: true,
    },
  };
}

export const taskRoutes = new Hono<AuthedEnv>()
  // ── POST /api/comp/:comp_id/task ── Create task
  .post(
    "/api/comp/:comp_id/task",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", createTaskSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      // Verify comp exists
      const comp = await c.env.DB.prepare(
        "SELECT pilot_classes, scoring_format FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ pilot_classes: string; scoring_format: string }>();

      if (!comp) {
        return c.json({ error: "Competition not found" }, 404);
      }

      // The task's pilot classes must all be this comp's. Each refusal about
      // one input names it (`field`), so the new-task page's kit form shows it
      // under that field rather than above the form.
      const classProblem = taskClassRefusal(
        JSON.parse(comp.pilot_classes) as string[],
        body.pilot_classes
      );
      if (classProblem) return c.json(classProblem, 400);

      // Validate task geometry against the comp's scoring format
      const geometryError = validateTaskGeometryForFormat(
        comp.scoring_format,
        body.xctsk
      );
      if (geometryError) {
        return c.json({ error: geometryError, field: "xctsk" }, 400);
      }

      // Enforce task limit
      const countRow = await c.env.DB.prepare(
        "SELECT COUNT(*) as cnt FROM task WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ cnt: number }>();

      if (countRow && countRow.cnt >= MAX_TASKS_PER_COMP) {
        return c.json(
          { error: `Maximum ${MAX_TASKS_PER_COMP} tasks per competition` },
          400
        );
      }

      const now = new Date().toISOString();

      const taskResult = await c.env.DB.prepare(
        `INSERT INTO task (comp_id, name, task_date, creation_date, xctsk, practice)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(
          compId,
          body.name,
          body.task_date,
          now,
          body.xctsk ? JSON.stringify(body.xctsk) : null,
          boolToDb(body.practice ?? false)
        )
        .run();

      const taskId = taskResult.meta.last_row_id;

      // Insert task_class entries
      if (body.pilot_classes.length > 0) {
        const batch = body.pilot_classes.map((cls) =>
          c.env.DB.prepare(
            "INSERT INTO task_class (task_id, pilot_class) VALUES (?, ?)"
          ).bind(taskId, cls)
        );
        await c.env.DB.batch(batch);
      }

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "task",
        subject_id: taskId,
        subject_name: body.name,
        description:
          `Created ${body.practice ? "practice day" : "task"} "${body.name}" ` +
          `(${body.task_date}, classes: ${body.pilot_classes.join(", ")})`,
      });

      // Bumps the task too when it has a route, which materializes a scores
      // row right away (empty field for now), so the public's first visit
      // reads a row instead of computing.
      await ensureCompTimezone(c, compId, body.xctsk ? [taskId] : []);

      return c.json(
        {
          task_id: encodeId(alphabet, taskId),
          comp_id: encodeId(alphabet, compId),
          name: body.name,
          task_date: body.task_date,
          creation_date: now,
          xctsk: body.xctsk ?? null,
          has_xctsk: !!body.xctsk,
          practice: body.practice ?? false,
          cancelled: false,
          pilot_classes: body.pilot_classes,
        },
        201
      );
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id ── Get task details
  .get(
    "/api/comp/:comp_id/task/:task_id",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // One D1 round trip: the comp's visibility gate and the task's reads
      // go in one batch.
      const db = c.env.DB;
      const read = await readVisibleComp(
        c,
        compId,
        "name",
        db.prepare(
          `SELECT task_id, comp_id, name, task_date, creation_date, xctsk,
                  stop_announcement_time, weather_notes, submissions_closed, practice, cancelled, scores_mark
           FROM task WHERE task_id = ? AND comp_id = ?`
        ).bind(taskId, compId),
        db.prepare("SELECT pilot_class FROM task_class WHERE task_id = ?").bind(taskId),
        db.prepare("SELECT COUNT(*) as cnt FROM task_track WHERE task_id = ?").bind(taskId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const [taskRows, classRows, trackCountRows] = read.rows;

      const task = firstRow<Record<string, unknown>>(taskRows);
      if (!task) {
        return c.json({ error: "Task not found" }, 404);
      }
      const tc = { results: allRows<{ pilot_class: string }>(classRows) };
      const trackCount = firstRow<{ cnt: number }>(trackCountRows);

      return c.json({
        task_id: encodeId(alphabet, task.task_id as number),
        comp_id: encodeId(alphabet, task.comp_id as number),
        name: task.name,
        task_date: task.task_date,
        creation_date: task.creation_date,
        xctsk: task.xctsk ? JSON.parse(task.xctsk as string) : null,
        stop_announcement_time: (task.stop_announcement_time as string | null) ?? null,
        // Public: the organizer's account of the day's conditions is the
        // ground truth pilots read the modelled weather and the field
        // analysis against, so everyone who can see the task can see it.
        weather_notes: (task.weather_notes as string | null) ?? "",
        // Public too: a pilot has to be able to see that the task stopped
        // taking files without first trying to send one.
        submissions_closed: !!task.submissions_closed,
        // Public: a pilot has to know that these points are not part of the
        // competition.
        practice: !!task.practice,
        // Public: why a day with a route and tracks has no scores.
        cancelled: !!task.cancelled,
        // Public: provisional, with when complaints close, or official.
        scores_mark: taskMarkWire((task.scores_mark as string | null) ?? null),
        pilot_classes: tc.results.map((r) => r.pilot_class),
        track_count: trackCount?.cnt ?? 0,
      });
    }
  )

  // ── PATCH /api/comp/:comp_id/task/:task_id ── Update task
  .patch(
    "/api/comp/:comp_id/task/:task_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", updateTaskSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      // Verify task exists and belongs to comp; capture current state for audit
      const task = await c.env.DB.prepare(
        `SELECT task_id, name, task_date, xctsk, stop_announcement_time,
                weather_notes, submissions_closed, practice, cancelled, scores_mark
         FROM task WHERE task_id = ? AND comp_id = ?`
      )
        .bind(taskId, compId)
        .first<{
          task_id: number;
          name: string;
          task_date: string;
          xctsk: string | null;
          stop_announcement_time: string | null;
          weather_notes: string | null;
          submissions_closed: number;
          practice: number;
          cancelled: number;
          scores_mark: string | null;
        }>();

      if (!task) {
        return c.json({ error: "Task not found" }, 404);
      }

      // If a route is being set, validate it against the comp's scoring format
      if (body.xctsk) {
        const comp = await c.env.DB.prepare(
          "SELECT scoring_format FROM comp WHERE comp_id = ?"
        )
          .bind(compId)
          .first<{ scoring_format: string }>();
        const geometryError = validateTaskGeometryForFormat(
          comp?.scoring_format ?? "gap",
          body.xctsk
        );
        if (geometryError) {
          return c.json({ error: geometryError }, 400);
        }
      }

      // Fetch current pilot classes for audit diff
      const currentClassesRes = await c.env.DB.prepare(
        "SELECT pilot_class FROM task_class WHERE task_id = ?"
      )
        .bind(taskId)
        .all<{ pilot_class: string }>();
      const currentClasses = currentClassesRes.results
        .map((r) => r.pilot_class)
        .sort();

      // Validate pilot_classes if provided
      if (body.pilot_classes) {
        const comp = await c.env.DB.prepare(
          "SELECT pilot_classes FROM comp WHERE comp_id = ?"
        )
          .bind(compId)
          .first<{ pilot_classes: string }>();

        if (!comp) return c.json({ error: "Competition not found" }, 404);

        // A class the task already carries may stay, even one the comp has
        // dropped since: see taskClassRefusal.
        const classProblem = taskClassRefusal(
          JSON.parse(comp.pilot_classes) as string[],
          body.pilot_classes,
          currentClasses
        );
        if (classProblem) return c.json(classProblem, 400);
      }

      // Stopped tasks: normalise the announcement to an ISO UTC instant
      // before it is compared or stored.
      const normalisedStopTime =
        body.stop_announcement_time !== undefined
          ? body.stop_announcement_time === null
            ? null
            : new Date(Date.parse(body.stop_announcement_time)).toISOString()
          : undefined;

      const plan = planPatch(
        body,
        task as unknown as Record<string, unknown>,
        taskFieldTable(normalisedStopTime)
      );

      // The scored classes live in their own table, so their diff sits outside
      // the field table.
      const newClasses = body.pilot_classes && [...body.pilot_classes].sort();
      const classesMoved =
        !!newClasses && JSON.stringify(newClasses) !== JSON.stringify(currentClasses);
      const scoreInputsChanged = plan.bumpsScores || classesMoved;

      // Decided before anything is written, so a refusal saves nothing.
      if (body.scores_mark !== undefined) {
        const comp = await c.env.DB.prepare("SELECT timezone FROM comp WHERE comp_id = ?")
          .bind(compId)
          .first<{ timezone: string | null }>();
        const hasRoute = body.xctsk === undefined ? task.xctsk !== null : body.xctsk !== null;
        const mark = await planScoresMark(body.scores_mark, task.scores_mark, {
          timezone: comp?.timezone ?? null,
          unscored: (body.cancelled ?? !!task.cancelled) ? "cancelled" : hasRoute ? null : "no-route",
          movesScores: scoreInputsChanged,
          scores: async () => {
            const row = await readTaskScoreRow(c.env.DB, taskId);
            if (!row || !rowHasResult(row) || isRowStale(row)) return null;
            return (JSON.parse(row.response_json) as StoredTaskScore).classes;
          },
        });
        if (mark.kind === "refused") {
          if (mark.rescoring) scheduleTaskRevalidation(c, [taskId]);
          return c.json({ error: mark.error, field: "scores_mark" }, mark.status);
        }
        if (mark.kind === "write") {
          plan.assignments.push("scores_mark = ?");
          plan.values.push(mark.stored);
          plan.audits.push(mark.audit);
        }
      }

      if (plan.assignments.length > 0) {
        await c.env.DB.prepare(
          `UPDATE task SET ${plan.assignments.join(", ")} WHERE task_id = ?`
        )
          .bind(...plan.values, taskId)
          .run();
      }

      const auditChanges = [...plan.audits];
      if (body.pilot_classes) {
        const statements: D1PreparedStatement[] = [
          c.env.DB.prepare("DELETE FROM task_class WHERE task_id = ?").bind(taskId),
          ...body.pilot_classes.map((cls) =>
            c.env.DB.prepare(
              "INSERT INTO task_class (task_id, pilot_class) VALUES (?, ?)"
            ).bind(taskId, cls)
          ),
        ];
        await c.env.DB.batch(statements);

        if (classesMoved) {
          auditChanges.push(
            `Changed pilot classes from [${currentClasses.join(", ")}] to [${newClasses!.join(", ")}]`
          );
        }
      }

      const changedTasks = scoreInputsChanged ? [taskId] : [];
      // A route can be the first thing to say where the competition flies.
      if (body.xctsk) await ensureCompTimezone(c, compId, changedTasks);
      else if (scoreInputsChanged) await bumpAndRevalidateScores(c, changedTasks);

      const taskName = body.name ?? task.name;
      await auditAll(
        c.env.DB,
        c.var.user,
        compId,
        auditChanges.map((description) => ({
          subject_type: "task" as const,
          subject_id: taskId,
          subject_name: taskName,
          description,
        }))
      );

      // Return updated task
      const updated = await c.env.DB.prepare(
        `SELECT task_id, comp_id, name, task_date, creation_date, xctsk,
                stop_announcement_time, weather_notes, submissions_closed, practice, cancelled, scores_mark
         FROM task WHERE task_id = ?`
      )
        .bind(taskId)
        .first<Record<string, unknown>>();

      if (!updated) return c.json({ error: "Task not found" }, 404);

      const tc = await c.env.DB.prepare(
        "SELECT pilot_class FROM task_class WHERE task_id = ?"
      )
        .bind(taskId)
        .all<{ pilot_class: string }>();

      return c.json({
        task_id: encodeId(alphabet, updated.task_id as number),
        comp_id: encodeId(alphabet, updated.comp_id as number),
        name: updated.name,
        task_date: updated.task_date,
        creation_date: updated.creation_date,
        xctsk: updated.xctsk ? JSON.parse(updated.xctsk as string) : null,
        stop_announcement_time:
          (updated.stop_announcement_time as string | null) ?? null,
        weather_notes: (updated.weather_notes as string | null) ?? "",
        submissions_closed: !!updated.submissions_closed,
        practice: !!updated.practice,
        cancelled: !!updated.cancelled,
        scores_mark: taskMarkWire((updated.scores_mark as string | null) ?? null),
        pilot_classes: tc.results.map((r) => r.pilot_class),
      });
    }
  )

  // ── POST /api/comp/:comp_id/task/:task_id/clone ── Clone task
  //
  // A new task in the same competition with this one's details: its route,
  // its pilot classes, its scoring parameters, and whether it is a practice
  // day. The name's last number
  // moves on to the first one no task holds, and the date moves on by the
  // same number of days ("Day 1" on 20 Jan → "Day 2" on 21 Jan). What
  // belongs to the day that was flown stays behind: tracks, statuses,
  // penalties, the stop, a cancellation, the weather notes, the official
  // results, the mark on the scores, and a closed submissions switch. See
  // docs/comp-copy.md.
  .post(
    "/api/comp/:comp_id/task/:task_id/clone",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      const source = await c.env.DB.prepare(
        `SELECT task_id, name, task_date, xctsk, gap_params, practice
         FROM task WHERE task_id = ? AND comp_id = ?`
      )
        .bind(taskId, compId)
        .first<{
          task_id: number;
          name: string;
          task_date: string;
          xctsk: string | null;
          gap_params: string | null;
          practice: number;
        }>();
      if (!source) {
        return c.json({ error: "Task not found" }, 404);
      }

      const comp = await c.env.DB.prepare(
        "SELECT timezone FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ timezone: string | null }>();

      const names = await c.env.DB.prepare(
        "SELECT name FROM task WHERE comp_id = ?"
      )
        .bind(compId)
        .all<{ name: string }>();
      if (names.results.length >= MAX_TASKS_PER_COMP) {
        return c.json(
          { error: `Maximum ${MAX_TASKS_PER_COMP} tasks per competition` },
          400
        );
      }

      const { name, steps } = cloneTaskName(
        source.name,
        names.results.map((r) => r.name)
      );
      const taskDate = addDays(source.task_date, steps);
      // The route's start gates and deadlines are UTC times of day; keep
      // them at the same time on the hill if the new date is across a
      // daylight-saving change.
      const xctsk = source.xctsk
        ? rebaseXctskTimes(
            JSON.parse(source.xctsk) as Record<string, unknown>,
            source.task_date,
            taskDate,
            comp?.timezone ?? null
          )
        : null;

      const classes = await c.env.DB.prepare(
        "SELECT pilot_class FROM task_class WHERE task_id = ?"
      )
        .bind(taskId)
        .all<{ pilot_class: string }>();
      const pilotClasses = classes.results.map((r) => r.pilot_class);

      const now = new Date().toISOString();
      const inserted = await c.env.DB.prepare(
        `INSERT INTO task (comp_id, name, task_date, creation_date, xctsk, gap_params, practice)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          compId,
          name,
          taskDate,
          now,
          xctsk ? JSON.stringify(xctsk) : null,
          source.gap_params,
          source.practice
        )
        .run();
      const newTaskId = inserted.meta.last_row_id;

      if (pilotClasses.length > 0) {
        await c.env.DB.batch(
          pilotClasses.map((cls) =>
            c.env.DB.prepare(
              "INSERT INTO task_class (task_id, pilot_class) VALUES (?, ?)"
            ).bind(newTaskId, cls)
          )
        );
      }

      const copied = [
        xctsk ? `its route (${describeTaskSummary(xctsk)})` : null,
        source.gap_params ? "its scoring parameters" : null,
      ].filter((s): s is string => s !== null);
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "task",
        subject_id: newTaskId,
        subject_name: name,
        description:
          `Created ${source.practice ? "practice day" : "task"} "${name}" ` +
          `(${taskDate}, classes: ${pilotClasses.join(", ")}) ` +
          `as a clone of "${source.name}"` +
          (copied.length > 0 ? `, with ${copied.join(" and ")}` : ""),
      });

      // As on create: with a route, a scores row from the start, so the
      // public's first visit reads one instead of computing.
      await ensureCompTimezone(c, compId, xctsk ? [newTaskId] : []);

      return c.json(
        {
          task_id: encodeId(alphabet, newTaskId),
          comp_id: encodeId(alphabet, compId),
          name,
          task_date: taskDate,
          creation_date: now,
          xctsk,
          has_xctsk: !!xctsk,
          practice: !!source.practice,
          cancelled: false,
          pilot_classes: pilotClasses,
        },
        201
      );
    }
  )

  // ── DELETE /api/comp/:comp_id/task/:task_id ── Delete task
  .delete(
    "/api/comp/:comp_id/task/:task_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;

      // Verify task exists and capture name for audit
      const task = await c.env.DB.prepare(
        "SELECT task_id, name FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first<{ task_id: number; name: string }>();

      if (!task) {
        return c.json({ error: "Task not found" }, 404);
      }

      // D1 cascade deletes handle task_class and task_track rows; the track
      // files are R2's, so they are named before the cascade removes the rows.
      await deleteWithTrackFiles(
        c.env.DB,
        c.env.R2,
        [trackFilesOf(c.env.DB, "task_id = ?", taskId)],
        [c.env.DB.prepare("DELETE FROM task WHERE task_id = ?").bind(taskId)]
      );

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "task",
        subject_id: taskId,
        subject_name: task.name,
        description: `Deleted task "${task.name}"`,
      });

      // TODO (Iteration 9): Enqueue R2 cleanup via Cloudflare Queue

      return c.json({ success: true });
    }
  )

;

