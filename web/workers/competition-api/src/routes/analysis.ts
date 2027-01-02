/**
 * Task analysis endpoints — the behavioural metrics (climbing, gliding,
 * decision-making, gaggle, race craft, day profile) and the Spearman ranking
 * of which of them actually separate the leaderboard.
 *
 * PUBLIC, same visibility rule as scores: readable by anyone for a normal
 * comp, hidden with the comp for a `test` one. See the visibility note below.
 * (The pages are still served a noindex client shell rather than SSR'd — SSR
 * is deferred because the cold path can't produce a report synchronously; see
 * the compute note below and functions/comp/[[path]].ts.)
 *
 * Stale-first like scores (see task-analysis-store.ts), with one deliberate
 * departure: the cold path NEVER computes synchronously. A cold analysis
 * parses every pilot's tracklog; blocking a request on that is the wrong
 * trade, so a task with no stored report returns `pending: true`, schedules
 * the work, and the UI polls.
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { aggregateComp, type CompTaskResult } from "@glidecomp/engine";
import type { AuthedEnv } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { optionalAuth, requireAuth, requireCompAdmin } from "../middleware/auth";
import { allRows, firstRow, readVisibleComp } from "../comp-visibility";
import { audit } from "../audit";
import { decodeId, encodeId } from "../sqids";
import { buildCompStandings } from "../comp-standings";
import { shortHash } from "../scoring";
import {
  bodyIdentity,
  ifNoneMatchMatches,
  storedBodyCacheControl,
  rowHasResult,
  taskScoreRowsByTask,
  countedTasksStatement,
  taskScoreRowsForCompStatement,
  toEtag,
  type CountedTask,
  type StoredTaskScore,
} from "../score-store";
import {
  bumpTaskAnalysisInputs,
  decodeTaskAnalysisRow,
  fieldRowHasResult,
  isFieldRowStale,
  scheduleTaskAnalysisRevalidation,
  taskAnalysisRowStatement,
  taskAnalysisRowsByTask,
  taskAnalysisRowsForCompStatement,
  type StoredTaskAnalysis,
  type TaskAnalysisRow,
} from "../task-analysis-store";
import { climbsReport, mainReport, thermalsReport } from "../task-analysis-slices";

/*
 * Who may read task analysis: anyone, for a normal comp; a hidden `test` comp
 * opens for its admins (competition admins + super-admins) and for whoever
 * holds its share link. That is `hiddenFromViewer()`, applied by
 * `readVisibleComp()` as on every read route, so this cannot drift from the
 * score route.
 *
 * The GET routes use `optionalAuth` (not `requireAuth`) so an anonymous
 * request to a test comp 404s rather than 401ing in middleware — the
 * endpoint's existence shouldn't be a signal.
 *
 * Still deferred (not "done" by making this public): SSR + a ROUTES entry in
 * functions/comp/[[path]].ts. The pages stay a noindex client shell because
 * the cold path returns `pending` and computes in the background (see the
 * file header) — SSR would render an empty shell for any un-warmed report, so
 * it needs a pre-warming strategy first.
 */

/** Cache-Control for this route's stale-first bodies (see score-store). */
function cacheControl(c: Context<AuthedEnv>): string {
  return storedBodyCacheControl(!!c.var.user);
}

/** Short per-task label used as a column header in the comp aggregate —
 * "Task 1 (2026-01-05)" reads as "T1" in a matrix of them. */
function taskLabel(name: string, index: number): string {
  const short = name.match(/task\s*(\d+)/i);
  return short ? `T${short[1]}` : `T${index + 1}`;
}

/**
 * These endpoints were `/field-analysis` until the comp/task analysis rename.
 *
 * A browser tab still running the pre-rename bundle keeps polling the old path,
 * and on those pages a 404 is TERMINAL — nothing re-fetches it, so the tab
 * would sit on a permanent "not found" until someone reloaded. One redirect
 * costs nothing and removes that window entirely.
 *
 * 308, not 302: it preserves the method and body, so the admin refresh POST
 * survives the hop as a POST. `fetch()` follows it transparently, so no client
 * needed changing. The query string is carried across — `?class=` is the
 * shareable half of these URLs.
 *
 * Deletable once no pre-rename bundle can still be live.
 */
function redirectSupersededPath(c: Context): Response {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.replace("/field-analysis", "/analysis");
  return c.redirect(url.pathname + url.search, 308);
}

/**
 * Serve one part of a task's stored analysis: the main report, its thermal
 * shapes or its pilots' climbs (task-analysis-slices.ts). Every part reads
 * the same row through the same gate and carries the same headers, so they
 * can never disagree about which report is current, who may read it, or
 * whether it is pending.
 *
 * The ETag is the row's, plus `:thermals` or `:climbs` for those parts. A
 * browser keys its cache by URL, so the suffix is not needed for that; it
 * keeps the bodies' validators apart for anything that compares them by value.
 */
async function serveTaskAnalysis(
  c: Context<AuthedEnv>,
  part: "main" | "thermals" | "climbs"
): Promise<Response> {
  const compId = c.var.ids.comp_id!;
  const taskId = c.var.ids.task_id!;

  // One D1 round trip: the comp's visibility gate, the task, and its
  // stored analysis row go in one batch.
  const read = await readVisibleComp(
    c,
    compId,
    "name",
    c.env.DB.prepare(
      `SELECT task_id, (xctsk IS NOT NULL) AS has_xctsk, cancelled
       FROM task WHERE task_id = ? AND comp_id = ?`
    ).bind(taskId, compId),
    taskAnalysisRowStatement(c.env.DB, taskId)
  );
  if (!read) return c.json({ error: "Not found" }, 404);
  const [taskRows, analysisRows] = read.rows;

  const task = firstRow<{ task_id: number; has_xctsk: number; cancelled: number }>(taskRows);
  if (!task) return c.json({ error: "Task not found" }, 404);
  if (!task.has_xctsk) {
    return c.json(
      { error: "Task has no route defined — nothing to analyse" },
      422
    );
  }
  if (task.cancelled) {
    return c.json({ error: "This task was cancelled, so it is not analysed" }, 422);
  }

  const row = firstRow<TaskAnalysisRow>(analysisRows);
  const stale = row ? isFieldRowStale(row) : true;

  if (row && fieldRowHasResult(row)) {
    if (stale) scheduleTaskAnalysisRevalidation(c, [taskId]);
    // `fa:` prefix because scores and task analysis share the same
    // state_key (identical inputs) — without it a browser could match a
    // score ETag against this body. analysis_version folded in because a
    // metrics bump recomputes the body from UNCHANGED scoring inputs —
    // state_key alone would 304-revalidate the outdated report. The
    // staleness label rides on the ETag so a stale body can never
    // revalidate a fresh one.
    // bodyIdentity adds the write's computed_at: state_key misses inputs
    // the report depends on (gap_params among them).
    const etagKey = `fa:${row.analysis_version}:${bodyIdentity(row.state_key, row.computed_at)}${part === "main" ? "" : `:${part}`}${stale ? ":stale" : ""}`;
    const headers = {
      ETag: toEtag(etagKey),
      "X-Cache": stale ? "HIT-STALE" : "HIT",
      "Cache-Control": cacheControl(c),
    };
    if (ifNoneMatchMatches(c.req.header("If-None-Match"), etagKey)) {
      return c.body(null, 304, headers);
    }
    const body = await decodeTaskAnalysisRow(row);
    if (body) {
      const sliced =
        part === "main"
          ? mainReport(body)
          : part === "thermals"
            ? thermalsReport(body)
            : climbsReport(body, c.env.SQIDS_ALPHABET);
      return c.json(
        { ...sliced, stale, pending: false, error: null },
        200,
        headers
      );
    }
    // Corrupt blob on a row that claims a result. Self-heal by marking
    // it stale — without the bump, the cold branch below would schedule
    // a revalidation that bails as already-fresh, and the task would
    // read "pending" forever.
    await bumpTaskAnalysisInputs(c.env.DB, [taskId]);
  }

  // A row that computed successfully but produced nothing analysable
  // (no tracks, too many tracks) carries the reason. It is
  // not pending — recomputing would reach the same refusal.
  if (row && row.error && !stale) {
    return c.json(
      {
        task_id: encodeId(c.env.SQIDS_ALPHABET, taskId),
        comp_id: encodeId(c.env.SQIDS_ALPHABET, compId),
        classes: [],
        computed_at: row.computed_at,
        stale: false,
        pending: false,
        error: row.error,
      },
      200,
      { "Cache-Control": cacheControl(c) }
    );
  }

  // Cold. Unlike scores, do NOT compute on the request path — schedule it
  // and let the client poll.
  scheduleTaskAnalysisRevalidation(c, [taskId]);
  return c.json(
    {
      task_id: encodeId(c.env.SQIDS_ALPHABET, taskId),
      comp_id: encodeId(c.env.SQIDS_ALPHABET, compId),
      classes: [],
      computed_at: null,
      stale: true,
      pending: true,
      error: null,
    },
    200,
    { "X-Cache": "MISS", "Cache-Control": cacheControl(c) }
  );
}

export const analysisRoutes = new Hono<AuthedEnv>()

  // ── Superseded `/field-analysis` paths → `/analysis` ──
  .all("/api/comp/:comp_id/field-analysis", redirectSupersededPath)
  .all("/api/comp/:comp_id/task/:task_id/field-analysis", redirectSupersededPath)
  .all("/api/comp/:comp_id/task/:task_id/field-analysis/refresh", redirectSupersededPath)

  // ── GET /api/comp/:comp_id/task/:task_id/analysis ── (public)
  // The report without its thermal shapes (task-analysis-slices.ts).
  .get(
    "/api/comp/:comp_id/task/:task_id/analysis",
    optionalAuth,
    sqidsMiddleware,
    (c) => serveTaskAnalysis(c, "main")
  )

  // ── GET /api/comp/:comp_id/task/:task_id/analysis/thermals ── (public)
  // The thermal shapes alone: the Thermals section, the thermal map and the
  // 3D replay. Same row, same gate, same headers as the main report.
  .get(
    "/api/comp/:comp_id/task/:task_id/analysis/thermals",
    optionalAuth,
    sqidsMiddleware,
    (c) => serveTaskAnalysis(c, "thermals")
  )

  // ── GET /api/comp/:comp_id/task/:task_id/analysis/climbs ── (public)
  // Every pilot's climbs after the start, for the report card's comparison
  // with the leader. Same row, same gate, same headers as the main report.
  .get(
    "/api/comp/:comp_id/task/:task_id/analysis/climbs",
    optionalAuth,
    sqidsMiddleware,
    (c) => serveTaskAnalysis(c, "climbs")
  )

  // ── GET /api/comp/:comp_id/analysis ── Comp aggregate (public)
  //
  // Pure aggregation over the per-task rows — aggregateComp is arithmetic
  // over already-stored reports, so there is nothing comp-level to
  // materialize or keep consistent. Tasks with no stored report yet are
  // scheduled and reported as pending rather than computed inline.
  .get(
    "/api/comp/:comp_id/analysis",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // One D1 round trip: the comp's visibility gate and every read below go
      // in one batch.
      const db = c.env.DB;
      const read = await readVisibleComp<{
        comp_id: number;
        name: string;
        category: string | null;
        scoring_format: string;
        series_scoring: string;
        ftv_factor: number | null;
      }>(
        c,
        compId,
        "comp_id, name, category, scoring_format, series_scoring, ftv_factor",
        // The tasks that count: a practice day has its own analysis page and
        // no place in the competition's, and a cancelled task has none.
        countedTasksStatement(db, compId),
        taskAnalysisRowsForCompStatement(db, compId),
        // For the official comp ranking, below
        taskScoreRowsForCompStatement(db, compId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const { comp } = read;
      const [taskRows, analysisResult, scoreResult] = read.rows;

      const tasks = {
        results: allRows<CountedTask>(taskRows),
      };
      const rows = taskAnalysisRowsByTask(analysisResult);

      // Pass 1 — classify WITHOUT decoding. Everything the ETag and the
      // scheduling decisions need (state_key, analysis_version, staleness)
      // lives on the raw rows, and this endpoint is polled with
      // If-None-Match by the freshness banner — gunzipping every task's
      // report just to answer 304 would put the endpoint's whole CPU cost
      // on requests that transfer nothing.
      //
      // `pending` = tasks with NO servable report (they really are absent
      // from the figures). A stale-but-served task is NOT pending — it is
      // in the aggregate and flagged by `stale` — conflating the two made
      // the UI claim visible tasks were "left out".
      const included: { row: TaskAnalysisRow; taskIdNum: number; index: number }[] = [];
      const scheduleIds: number[] = [];
      const stateKeys: string[] = [];
      let pendingCount = 0;
      let anyStale = false;
      let oldestComputedAt: string | null = null;

      for (const [i, task] of tasks.results.entries()) {
        const row = rows.get(task.task_id);
        if (!row || !fieldRowHasResult(row)) {
          // No servable report. Schedule unless it is a FRESH refusal
          // (recomputing would reach the same refusal). A STALE refusal —
          // "no tracks yet", then tracks arrived — MUST be rescheduled, or
          // the task silently vanishes from this page forever.
          if (!row || isFieldRowStale(row)) {
            scheduleIds.push(task.task_id);
            pendingCount++;
          }
          continue;
        }
        if (isFieldRowStale(row)) {
          anyStale = true;
          scheduleIds.push(task.task_id); // refresh in background; still served
        }
        // analysis_version folded in: a metrics bump recomputes the report
        // from unchanged scoring inputs, so state_key alone would let a
        // client 304-revalidate the outdated body.
        stateKeys.push(`${bodyIdentity(row.state_key, row.computed_at)}:${row.analysis_version}`);
        if (!oldestComputedAt || row.computed_at < oldestComputedAt) {
          oldestComputedAt = row.computed_at;
        }
        included.push({ row, taskIdNum: task.task_id, index: i });
      }

      if (scheduleIds.length > 0) {
        scheduleTaskAnalysisRevalidation(c, scheduleIds);
      }

      // The comp ρ is measured against the OFFICIAL comp ranking (engine
      // review 2026-10-20, 5.1): the same standings the comp scores endpoint
      // publishes, FTV and manual flights included. Built from the stored
      // task scores only — never computed here; if any task has no stored
      // score yet, the aggregate falls back to its own analysed totals and
      // says so through `rankBasis`.
      const scoreRows = taskScoreRowsByTask(scoreResult);
      const scoredTasks = tasks.results.flatMap((t) => {
        const r = scoreRows.get(t.task_id);
        return r && rowHasResult(r) ? [{ task: t, row: r }] : [];
      });
      const haveAllScores = scoredTasks.length === tasks.results.length;
      if (haveAllScores) {
        stateKeys.push(
          ...scoredTasks.map(({ row }) =>
            `score=${bodyIdentity(row.state_key, row.computed_at)}`
          ),
          `series=${comp.series_scoring}`,
          `ftvf=${comp.ftv_factor ?? "auto"}`
        );
      } else {
        stateKeys.push("score=incomplete");
      }

      const etagKey = `compfa:${compId}:${await shortHash(
        stateKeys.join("|")
      )}${anyStale ? ":stale" : ""}`;
      // Any still-pending task means the aggregate is still filling in, so it
      // must not be long-cached — treat it as stale for freshness purposes.
      const headers = {
        ETag: toEtag(etagKey),
        "Cache-Control": cacheControl(c),
      };
      if (ifNoneMatchMatches(c.req.header("If-None-Match"), etagKey)) {
        return c.body(null, 304, headers);
      }

      // Pass 2 — a 200 body is actually due: decode and aggregate.
      // Per class: the ordered list of task reports aggregateComp needs.
      // Classes are never mixed (engine aggregate.ts), so a comp with an
      // open and a floater class produces one aggregate each.
      const byClass = new Map<string, CompTaskResult[]>();
      // Which tasks each class's aggregate covers, parallel to its
      // taskLabels. The labels alone cannot say: a comp that sets one task per
      // class per day labels both "T1", so the page could not tell an Open
      // reader which of the two task analyses is theirs.
      const tasksByClass = new Map<string, { task_id: string; pilot_count: number }[]>();
      const taskLabels: string[] = [];
      const includedTasks: {
        task_id: string;
        task_name: string;
        task_date: string;
        label: string;
      }[] = [];

      for (const { row, taskIdNum, index } of included) {
        const report: StoredTaskAnalysis | null = await decodeTaskAnalysisRow(row);
        const task = tasks.results[index];
        if (!report) {
          // Corrupt blob. Self-heal: mark it stale so revalidation actually
          // recomputes (a fresh-looking corrupt row would otherwise bail as
          // already-fresh and stay unservable forever).
          pendingCount++;
          await bumpTaskAnalysisInputs(c.env.DB, [taskIdNum]);
          scheduleTaskAnalysisRevalidation(c, [taskIdNum]);
          continue;
        }

        const label = taskLabel(task.name, index);
        taskLabels.push(label);
        includedTasks.push({
          task_id: encodeId(alphabet, taskIdNum),
          task_name: task.name,
          task_date: task.task_date,
          label,
        });

        for (const cls of report.classes) {
          const list = byClass.get(cls.pilot_class) ?? [];
          list.push({
            label,
            report: cls.report,
            pilotKeyByTrackFile: cls.pilot_key_by_track_file,
            totals: cls.totals,
          });
          byClass.set(cls.pilot_class, list);
          const classTasks = tasksByClass.get(cls.pilot_class) ?? [];
          classTasks.push({
            task_id: encodeId(alphabet, taskIdNum),
            pilot_count: cls.report.pilots.length,
          });
          tasksByClass.set(cls.pilot_class, classTasks);
        }
      }

      // Official standings per class, keyed as the task reports key pilots
      // (`cp:<comp_pilot_id>`).
      const rankingByClass = new Map<
        string,
        Record<string, { rank: number; totalScore: number }>
      >();
      if (haveAllScores) {
        const { classScores } = buildCompStandings(
          comp,
          scoredTasks.map(({ task, row }) => ({
            task_id: String(task.task_id),
            task_date: task.task_date,
            classes: (JSON.parse(row.response_json) as StoredTaskScore).classes,
          }))
        );
        for (const cls of classScores) {
          const ranking: Record<string, { rank: number; totalScore: number }> = {};
          for (const p of cls.pilots) {
            const id = decodeId(alphabet, p.comp_pilot_id);
            if (id === null) continue;
            ranking[`cp:${id}`] = { rank: p.rank, totalScore: p.total_score };
          }
          rankingByClass.set(cls.pilot_class, ranking);
        }
      }

      const classes = [...byClass.entries()].map(([pilotClass, taskResults]) => {
        const compRanking = rankingByClass.get(pilotClass);
        return {
          pilot_class: pilotClass,
          tasks: tasksByClass.get(pilotClass) ?? [],
          aggregate: aggregateComp(
            taskResults,
            compRanking ? { compRanking } : undefined
          ),
        };
      });

      return c.json(
        {
          comp_id: encodeId(alphabet, compId),
          comp_name: comp.name,
          tasks: includedTasks,
          task_labels: taskLabels,
          classes,
          computed_at: oldestComputedAt,
          stale: anyStale,
          pending_task_count: pendingCount,
          total_task_count: tasks.results.length,
        },
        200,
        headers
      );
    }
  )

  // ── POST /api/comp/:comp_id/task/:task_id/analysis/refresh ──
  //
  // Explicit "recompute now". The store already recomputes after any
  // scoring-input change, so this is for recovering a task whose background
  // revalidation got wedged or whose compute errored. Bumps ONLY the
  // analysis row — re-scoring is a separate, heavier action (POST /rescore).
  .post(
    "/api/comp/:comp_id/task/:task_id/analysis/refresh",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;

      const task = await c.env.DB.prepare(
        "SELECT task_id, name FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first<{ task_id: number; name: string }>();
      if (!task) return c.json({ error: "Task not found" }, 404);

      await bumpTaskAnalysisInputs(c.env.DB, [taskId]);
      scheduleTaskAnalysisRevalidation(c, [taskId]);

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "task",
        subject_id: taskId,
        subject_name: task.name,
        description: `Triggered a manual task-analysis recompute for task "${task.name}"`,
      });

      return c.json({ ok: true });
    }
  );
