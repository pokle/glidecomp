import { Hono } from "hono";
import type { Context } from "hono";
import { SCORING_ENGINE_VERSION } from "@glidecomp/engine";
import type { AuthedEnv } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { optionalAuth, requireAuth, requireCompAdmin } from "../middleware/auth";
import { allRows, firstRow, readVisibleComp } from "../comp-visibility";
import { audit } from "../audit";
import { encodeId } from "../sqids";
import { mapWithConcurrency } from "../lib/concurrency";
import {
  computePilotAnalysis,
  pilotAnalysisInputs,
  pilotAnalysisReads,
} from "../pilot-analysis";
import { buildCompStandings } from "../comp-standings";
import {
  shortHash,
  type OfficialResultsWire,
  type StoredOfficialResults,
  type TaskScoreResponse,
} from "../scoring";
import { scoresMarkWire, type ScoresMarkOnScoresWire } from "../scores-mark";
import {
  bumpAndRevalidateScores,
  computeAndStoreTaskScore,
  ifNoneMatchMatches,
  isRowStale,
  storedBodyCacheControl,
  taskScoreRowStatement,
  taskScoreRowsByTask,
  countedTasksStatement,
  taskScoreRowsForCompStatement,
  rowHasResult,
  scheduleTaskRevalidation,
  taskIdsForComp,
  toEtag,
  bodyIdentity,
  type CountedTask,
  type StoredTaskScore,
  type TaskScoreRow,
} from "../score-store";

/** How many rowless (cold) tasks to score in parallel for the comp-level
 * endpoint. Each task itself fans out over its tracks, so this stays small
 * to bound total R2 concurrency. Normal tasks are materialized rows and
 * never hit this path. */
const COMP_TASK_CONCURRENCY = 3;

/**
 * Storage shape → wire shape for a task score.
 *
 * The wire calls the per-class array `class_scores`, matching the comp-level
 * endpoint so a consumer can read both with one code path. The STORED blob
 * (`task_scores.response_json`) still calls it `classes`, and deliberately
 * keeps doing so:
 *
 *  - the store is stale-first, so a row written before this change is still
 *    SERVED while its revalidation runs. Renaming the stored key would mean
 *    every such row arrives at a client reading `class_scores` as undefined —
 *    a task page showing no scores at all until that row happened to be
 *    recomputed;
 *  - `routes/pilot-profile.ts` reads the blob with raw SQL
 *    (`json_each(ts.response_json, '$.classes')`) to get per-task ranks for a
 *    pilot's profile. A migration that blanked or reshaped the cache would
 *    empty that column for every task not yet re-read.
 *
 * So the rename lives here, at the boundary, and the cache format is left
 * alone. It is an internal derived cache, not a contract with anyone.
 */
function toTaskScoreWire(
  body: StoredTaskScore | TaskScoreResponse,
  stale: boolean,
  engineVersion: number,
  mark: ScoresMarkOnScoresWire | null,
  official?: OfficialResultsWire | null
): Record<string, unknown> {
  const { classes, ...rest } = body;
  return {
    ...rest,
    class_scores: classes,
    stale,
    engine_generation: engineGeneration(engineVersion),
    scores_mark: mark,
    ...(official ? { official_results: official } : {}),
  };
}

/**
 * The engine generation that computed a served body, as 12 hex digits — the
 * leading 48 bits of SCORING_SOURCE_FINGERPRINT (docs/scoring-version.md), so
 * it can be matched against a deploy's fingerprint by eye.
 *
 * Read from the ROW, not the running engine: a stale row is served while its
 * re-score runs, and it was computed by whatever generation wrote it. The
 * results record prints this, and a record that named the current engine
 * for numbers an older one produced would misdescribe itself.
 */
/**
 * The comp's classes, in its own order, for ordering the standings. Ordering
 * is presentation, so a value that does not parse orders nothing rather than
 * failing the scores.
 */
function parseClassOrder(json: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function engineGeneration(version: number): string {
  return version.toString(16).padStart(12, "0");
}

/**
 * The task's officially published results (migration 0031, issue #603) in
 * wire shape: stored comp_pilot ids become the same sqids the score entries
 * carry, keyed for per-row lookup. Read live from the task row — NOT from
 * the cached score blob, because official results are display-only and must
 * never invalidate or ride inside a scoring artefact. Returns null for the
 * common case (no official record) and for an unreadable column, which is
 * an annotation not worth failing a scores page over.
 */
/**
 * Only ever hand an `http(s):` URL to the client — `task.official_results`
 * is populated by an offline importer, not a live route, but the wire
 * response is rendered straight into an anchor's `href` on public score
 * pages, so a `javascript:`-scheme (or any other non-web-scheme) value must
 * never reach it.
 */
function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function officialResultsWire(
  raw: string | null,
  alphabet: string
): OfficialResultsWire | null {
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw) as StoredOfficialResults;
    if (!Array.isArray(stored.results) || stored.results.length === 0) return null;
    const ranks: OfficialResultsWire["ranks"] = {};
    for (const r of stored.results) {
      ranks[encodeId(alphabet, r.comp_pilot_id)] = { rank: r.rank, total: r.total };
    }
    return {
      source: stored.source ?? "AirScore",
      comp_url: safeExternalUrl(stored.comp_url),
      task_url: safeExternalUrl(stored.task_url),
      ranks,
    };
  } catch (err) {
    console.error("unreadable task.official_results", err);
    return null;
  }
}

/** Cache-Control for this route's stale-first bodies (see score-store). */
function cacheControl(c: Context<AuthedEnv>): string {
  return storedBodyCacheControl(!!c.var.user);
}

export const scoreRoutes = new Hono<AuthedEnv>()

  // ── GET /api/comp/:comp_id/task/:task_id/score ── Task scores (public for non-test)
  //
  // Stale-first: served from the task's materialized task_scores row in a
  // single D1 read. A stale row is served immediately (labelled stale) while
  // revalidation runs in the background; only a task with no usable row —
  // one predating this feature or that slipped past the mutation hooks —
  // computes synchronously.
  .get(
    "/api/comp/:comp_id/task/:task_id/score",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;

      // One D1 round trip: the comp's visibility gate, the task, and its
      // stored score row go in one batch. A score poll answered 304 costs
      // exactly this.
      const read = await readVisibleComp(
        c,
        compId,
        "name",
        // Verify task exists, belongs to comp, and has an xctsk. Only the
        // route's existence matters here, not the route.
        c.env.DB.prepare(
          `SELECT task_id, (xctsk IS NOT NULL) AS has_xctsk, cancelled, official_results, scores_mark
           FROM task WHERE task_id = ? AND comp_id = ?`
        ).bind(taskId, compId),
        taskScoreRowStatement(c.env.DB, taskId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const [taskRows, scoreRows] = read.rows;

      const task = firstRow<{
        task_id: number;
        has_xctsk: number;
        cancelled: number;
        official_results: string | null;
        scores_mark: string | null;
      }>(taskRows);

      if (!task) return c.json({ error: "Task not found" }, 404);

      if (!task.has_xctsk) {
        return c.json(
          { error: "Task has no xctsk defined — cannot score without a task definition" },
          422
        );
      }
      // The stored scores of a task cancelled after it was scored are still in
      // the row, and are nobody's scores now.
      if (task.cancelled) {
        return c.json({ error: "This task was cancelled, so it is not scored" }, 422);
      }

      // The official annotation rides OUTSIDE the cached score blob (it is
      // not a scoring input), so it joins the response — and the ETag, which
      // is the identity of the served body — at read time.
      const official = officialResultsWire(
        task.official_results,
        c.env.SQIDS_ALPHABET
      );
      const officialTag = task.official_results
        ? `:official:${await shortHash(task.official_results)}`
        : "";
      // So does the organiser's mark. What it says of these scores follows from
      // the mark and the body, and the ETag names both.
      const extraTag =
        officialTag + (task.scores_mark ? `:mark:${await shortHash(task.scores_mark)}` : "");

      const row = firstRow<TaskScoreRow>(scoreRows);

      if (row && rowHasResult(row)) {
        const stale = isRowStale(row);
        if (stale) scheduleTaskRevalidation(c, [taskId]);
        // The ETag is the identity of the served body (bodyIdentity: the
        // stored state_key and the write's computed_at) plus the staleness
        // label riding on it — a stale-labelled body must
        // never revalidate a fresh one (or a browser would re-serve the
        // banner after the re-score concluded). Re-score polls carry the
        // stale ETag: 304 while the row is unchanged (one D1 read, no body),
        // 200 the moment the re-score lands — even a no-op re-score whose
        // recomputed state_key is identical.
        const identity = bodyIdentity(row.state_key, row.computed_at);
        const etagKey = (stale ? `${identity}:stale` : identity) + extraTag;
        const headers = {
          ETag: toEtag(etagKey),
          "X-Cache": stale ? "HIT-STALE" : "HIT",
          "Cache-Control": cacheControl(c),
        };
        if (ifNoneMatchMatches(c.req.header("If-None-Match"), etagKey)) {
          return c.body(null, 304, headers);
        }
        const body = JSON.parse(row.response_json) as StoredTaskScore;
        const mark = await scoresMarkWire(task.scores_mark, body.classes);
        return c.json(toTaskScoreWire(body, stale, row.engine_version, mark, official), 200, headers);
      }

      // Cold — no servable blob. Compute synchronously, store, serve.
      const { response, stateKey } = await computeAndStoreTaskScore(
        c.env,
        taskId,
        row?.inputs_rev ?? 0
      );
      const mark = await scoresMarkWire(task.scores_mark, response.classes);
      return c.json(toTaskScoreWire(response, false, SCORING_ENGINE_VERSION, mark, official), 200, {
        ETag: toEtag(bodyIdentity(stateKey, response.computed_at) + extraTag),
        "X-Cache": "MISS",
        "Cache-Control": cacheControl(c),
      });
    }
  )

  // ── GET /api/comp/:comp_id/scores ── Competition-level scores (public for non-test)
  //
  // Pure aggregation over the per-task task_scores rows plus live team
  // assignments — no comp-level materialization to keep consistent. Reports
  // computed_at = the oldest constituent task's, stale = any task stale.
  .get(
    "/api/comp/:comp_id/scores",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // One D1 round trip: the comp's visibility gate and every read below go
      // in one batch. A scores poll answered 304 costs exactly this.
      const db = c.env.DB;
      const read = await readVisibleComp<{
        comp_id: number;
        pilot_classes: string;
        scoring_format: string;
        series_scoring: string;
        ftv_factor: number | null;
        team_best_count: number | null;
        category: string | null;
      }>(
        c,
        compId,
        "comp_id, pilot_classes, scoring_format, series_scoring, ftv_factor, team_best_count, category",
        // The tasks that count: those with a route, less the practice days
        // and the cancelled tasks
        countedTasksStatement(db, compId),
        // Team assignments are embedded in the response (for the Teams view).
        // Read fresh every time and folded into the comp ETag — a team edit
        // needs no cache handling at all.
        db.prepare(
          `SELECT comp_pilot_id, team_name FROM comp_pilot
           WHERE comp_id = ? ORDER BY comp_pilot_id`
        ).bind(compId),
        // Every task's materialized scores. Stale rows are served as-is
        // (revalidation is scheduled below); only rowless tasks compute
        // synchronously.
        taskScoreRowsForCompStatement(db, compId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const { comp } = read;
      const [taskRows, teamResult, scoreResult] = read.rows;

      const tasks = {
        results: allRows<CountedTask>(taskRows),
      };
      const teamRows = {
        results: allRows<{ comp_pilot_id: number; team_name: string | null }>(teamResult),
      };
      const teamByPilot = new Map(
        teamRows.results.map((r) => [
          encodeId(alphabet, r.comp_pilot_id),
          r.team_name,
        ])
      );
      const scoreRows = taskScoreRowsByTask(scoreResult);

      const staleTaskIds: number[] = [];
      let anyCold = false;

      const taskScores = await mapWithConcurrency(
        tasks.results,
        COMP_TASK_CONCURRENCY,
        async (task) => {
          const row = scoreRows.get(task.task_id);
          let score: StoredTaskScore;
          let stateKey: string;
          let stale = false;
          if (row && rowHasResult(row)) {
            score = JSON.parse(row.response_json) as StoredTaskScore;
            stateKey = bodyIdentity(row.state_key, row.computed_at);
            stale = isRowStale(row);
            if (stale) staleTaskIds.push(task.task_id);
          } else {
            anyCold = true;
            const computed = await computeAndStoreTaskScore(
              c.env,
              task.task_id,
              row?.inputs_rev ?? 0
            );
            score = computed.response;
            stateKey = bodyIdentity(computed.stateKey, computed.response.computed_at);
          }

          return {
            task_id: encodeId(alphabet, task.task_id),
            task_name: task.name,
            task_date: task.task_date,
            classes: score.classes,
            computed_at: score.computed_at,
            state_key: stateKey,
            stale,
          };
        }
      );

      if (staleTaskIds.length > 0) scheduleTaskRevalidation(c, staleTaskIds);

      const anyStale = taskScores.some((t) => t.stale);
      // Oldest constituent compute: the honest "as of" for aggregated
      // scores. Null for a comp with no scoreable tasks.
      const computedAt = taskScores.reduce<string | null>(
        (oldest, t) =>
          oldest === null || t.computed_at < oldest ? t.computed_at : oldest,
        null
      );

      const compClassOrder = parseClassOrder(comp.pilot_classes);

      // Comp-level ETag: the identity of everything the response is built
      // from — each task's body identity plus the team assignments, with
      // the staleness label folded in (as on the task endpoint) so a
      // stale-labelled body never revalidates a fresh one.
      // The series-scoring settings change the scores (FTV vs sum, and the
      // discard factor) without touching any per-task state_key, so they must
      // be folded in here or a toggle would serve a stale cached body.
      const compStateString = [
        ...taskScores.map((t) => t.state_key),
        ...teamRows.results.map((r) => `${r.comp_pilot_id}=${r.team_name ?? ""}`),
        `series=${comp.series_scoring}`,
        `ftvf=${comp.ftv_factor ?? "auto"}`,
        `team=${comp.team_best_count ?? "all"}`,
        // The standings follow the comp's class order, which no task's
        // state_key carries.
        `classes=${compClassOrder.join(",")}`,
      ].join("|");
      const compEtagKey =
        `compscores:${compId}:${await shortHash(compStateString)}` +
        (anyStale ? ":stale" : "");
      const headers = {
        ETag: toEtag(compEtagKey),
        "X-Cache": anyCold ? "MISS" : anyStale ? "HIT-STALE" : "HIT",
        "Cache-Control": cacheControl(c),
      };
      if (ifNoneMatchMatches(c.req.header("If-None-Match"), compEtagKey)) {
        return c.body(null, 304, headers);
      }

      const { classScores, ftvActive, ftvFactor } = buildCompStandings(
        comp,
        taskScores,
        teamByPilot,
        compClassOrder
      );

      const result = {
        comp_id: encodeId(alphabet, compId),
        tasks: taskScores.map((t) => ({
          task_id: t.task_id,
          task_name: t.task_name,
          task_date: t.task_date,
          classes: t.classes.map((cls) => cls.pilot_class),
        })),
        class_scores: classScores,
        computed_at: computedAt,
        stale: anyStale,
        series_scoring: ftvActive ? "ftv" : "total",
        ...(ftvFactor !== null ? { ftv_factor: ftvFactor } : {}),
        team_best_count: comp.team_best_count,
      };

      return c.json(result, 200, headers);
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id/pilot/:comp_pilot_id/analysis ──
  // Per-pilot scoring transparency: the turnpoint-sequence result (GAP) or
  // the scored open-distance line, for the score-details explanation. Same
  // engine + inputs as the scorer; public for non-test comps like the scores.
  .get(
    "/api/comp/:comp_id/task/:task_id/pilot/:comp_pilot_id/analysis",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;

      // One D1 round trip: the comp's visibility gate, the task and pilot
      // checks, and every read the analysis starts from go in one batch. A
      // stopped task adds one more read.
      const db = c.env.DB;
      const read = await readVisibleComp(
        c,
        compId,
        "name",
        // Verify task belongs to comp
        db.prepare("SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?").bind(
          taskId,
          compId
        ),
        db.prepare(
          "SELECT comp_pilot_id FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
        ).bind(compPilotId, compId),
        ...pilotAnalysisReads(db, taskId, compPilotId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const [taskRows, pilotRows, ...analysisRows] = read.rows;

      if (!firstRow(taskRows)) {
        return c.json({ error: "Task not found" }, 404);
      }
      if (!firstRow(pilotRows)) {
        return c.json({ error: "Pilot not found" }, 404);
      }

      try {
        const result = await computePilotAnalysis(
          pilotAnalysisInputs(analysisRows),
          compPilotId,
          c.env.DB,
          c.env.R2,
          c.env.SQIDS_ALPHABET
        );
        if (!result) {
          return c.json({ error: "Track not found" }, 404);
        }
        return c.json(result);
      } catch (err) {
        console.error("Pilot analysis failed:", err);
        return c.json({ error: "Failed to analyze track" }, 500);
      }
    }
  )

  // ── POST /api/comp/:comp_id/rescore ── Force a full re-score (admin only)
  //
  // The stale-first store already recomputes automatically after any
  // scoring-input change, so this is rarely needed — but it gives admins an
  // explicit "recompute now" affordance (issue #343): reassurance that scores
  // are current, or a way to recover a task whose background revalidation got
  // wedged. It bumps every scoreable task's inputs_rev (marking them stale)
  // and schedules revalidation, exactly as a real input change would. Scoring
  // is deterministic, so a task whose inputs are unchanged simply recomputes
  // to the same result — and the ScoreFreshness poll still detects the landing
  // (the ETag folds the staleness label in), so the UI can confirm it ran.
  .post(
    "/api/comp/:comp_id/rescore",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;

      const comp = await c.env.DB.prepare(
        "SELECT name FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ name: string }>();
      if (!comp) return c.json({ error: "Not found" }, 404);

      const taskIds = await taskIdsForComp(c.env.DB, compId);
      await bumpAndRevalidateScores(c, taskIds);

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "comp",
        subject_id: compId,
        subject_name: comp.name,
        description: `Triggered a manual re-score of ${taskIds.length} task${taskIds.length === 1 ? "" : "s"}`,
      });

      return c.json({ ok: true, task_count: taskIds.length });
    }
  );

/** Response type of the task score endpoint (materialized blob + read-time
 * staleness), re-exported for tests and typed clients. */
export type ServedTaskScore = TaskScoreResponse & {
  computed_at: string;
  stale: boolean;
  /** The officially published record beside the rescored one (issue #603) —
   * read live from the task row, absent when no official result is known. */
  official_results?: OfficialResultsWire;
  /** The organiser's mark, and what has moved since; null with none. */
  scores_mark: ScoresMarkOnScoresWire | null;
};
