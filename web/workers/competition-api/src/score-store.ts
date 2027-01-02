/**
 * Stale-first score storage — the D1 `task_scores` table.
 * See docs/score-caching-stale-first-plan.md.
 *
 * Principle: reads never compute; writes do. Each task's scores are
 * materialized as one row holding the exact response the endpoint serves.
 * Score-affecting mutations bump `inputs_rev` (marking the row stale for
 * every reader, transactionally) and schedule a background revalidation;
 * revalidation takes a lease lock so N concurrent triggers run exactly one
 * compute, and its guarded write can never record a result computed from
 * superseded inputs as fresh.
 *
 * Freshness is derived, not stored: a row is fresh iff
 * `computed_rev = inputs_rev` AND the blob was computed by the running
 * scoring-engine version. The engine check makes deploys that change scoring
 * behaviour roll every row to stale with no migration step — recomputes then
 * spread over organic traffic instead of stampeding.
 *
 * Like audit(): calling bumpScoreInputs()/scheduleTaskRevalidation() beside
 * every score-affecting mutation is part of that handler being "done".
 */

import { SCORING_ENGINE_VERSION } from "@glidecomp/engine";
import type { Env } from "./env";
import { afterResponse, type BackgroundContext } from "./lib/after-response";
import { withTaskLease } from "./lib/lease";
import { bindList, chunkForBinds } from "./lib/bind-chunks";
import { taskAnalysisBumpStatement } from "./task-analysis-store";
import {
  computeScoreStateKey,
  computeTaskScore,
  type TaskScoreResponse,
} from "./scoring";

/** One materialized row of the task_scores table. */
export interface TaskScoreRow {
  task_id: number;
  response_json: string;
  state_key: string;
  computed_at: string;
  engine_version: number;
  inputs_rev: number;
  computed_rev: number;
  revalidating_until: string;
}

/** The stored response blob: the pure scoring result plus its compute
 * timestamp. The read-time `stale` flag is added by the endpoint. */
export type StoredTaskScore = TaskScoreResponse & { computed_at: string };

/** How long one revalidation may hold the lock before another may steal it.
 * Generous versus a worst-case cold compute so double-computes only happen
 * when a worker actually died mid-compute. */
export const REVALIDATION_LEASE_MS = 120_000;

/** True when the row's blob was computed from superseded inputs (or by a
 * different engine version) and a re-score is pending or in flight. */
export function isRowStale(row: TaskScoreRow): boolean {
  return (
    row.computed_rev < row.inputs_rev ||
    row.engine_version !== SCORING_ENGINE_VERSION
  );
}

/** True when the row carries a servable blob (false for placeholder rows
 * created by an inputs bump that landed before the first compute). */
export function rowHasResult(row: TaskScoreRow): boolean {
  return row.computed_rev >= 0 && row.response_json !== "";
}

/** The statement {@link readTaskScoreRow} runs, for a caller batching it with
 * other reads; the row is the result's first, or none. */
export function taskScoreRowStatement(db: D1Database, taskId: number): D1PreparedStatement {
  return db.prepare(`SELECT * FROM task_scores WHERE task_id = ?`).bind(taskId);
}

export async function readTaskScoreRow(
  db: D1Database,
  taskId: number
): Promise<TaskScoreRow | null> {
  return taskScoreRowStatement(db, taskId).first<TaskScoreRow>();
}

/** A task that counts towards its competition, as {@link countedTasksStatement} reads it. */
export interface CountedTask {
  task_id: number;
  name: string;
  task_date: string;
}

/**
 * The tasks that count towards a competition, in date order: those with a
 * route, less the practice days and the cancelled tasks. The ONE place that
 * decides it. Everything added up across tasks starts from this list (the
 * overall and team scores, the number of tasks the FTV discard comes from,
 * the comp analysis), so a practice day cannot be left out of one total and
 * counted in another.
 *
 * A practice day is still scored, rescored and analysed on its own page:
 * {@link taskIdsForComp} includes it. A cancelled task scores nobody, so
 * nothing computes it until it is put back.
 */
export function countedTasksStatement(
  db: D1Database,
  compId: number
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT task_id, name, task_date FROM task
       WHERE comp_id = ? AND xctsk IS NOT NULL AND practice = 0 AND cancelled = 0
       ORDER BY task_date, task_id`
    )
    .bind(compId);
}

/** The score rows of the tasks that count ({@link countedTasksStatement}), as
 * a statement to batch with other reads; {@link taskScoreRowsByTask} reads
 * its result. */
export function taskScoreRowsForCompStatement(
  db: D1Database,
  compId: number
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT ts.* FROM task_scores ts
       JOIN task t ON t.task_id = ts.task_id
       WHERE t.comp_id = ? AND t.xctsk IS NOT NULL AND t.practice = 0 AND t.cancelled = 0`
    )
    .bind(compId);
}

/** A comp's task_scores rows, keyed by task_id. */
export function taskScoreRowsByTask(result: D1Result): Map<number, TaskScoreRow> {
  return new Map((result.results as TaskScoreRow[]).map((r) => [r.task_id, r]));
}

// ---------------------------------------------------------------------------
// Mutation side: bump inputs_rev
// ---------------------------------------------------------------------------

/**
 * Mark tasks' DERIVED ANALYSES stale because a scoring input changed. Call
 * this right AFTER the mutation's DB write commits (never before — a bump
 * that precedes the write would let a concurrent revalidation record the
 * pre-mutation state as fresh), then scheduleTaskRevalidation() so fresh
 * scores follow within seconds. Upserts a placeholder row for tasks never
 * scored, so the very first mutation already gives readers a transactional
 * staleness signal.
 *
 * This bumps BOTH derived tables — `task_scores` and `task_analysis`
 * (migration 0019). Task analysis is a function of exactly the same inputs
 * as scores, so one call covers both and the 28 mutation call sites never
 * learn the second table exists. Anything added later that derives from
 * scoring inputs belongs here too.
 *
 * The two bumps run as SEPARATE batches, deliberately: a D1 batch is one
 * transaction, so folding them together would couple the sacred
 * "mutation ⇒ scores stale" invariant to the newer table's existence — a
 * worker deployed against a DB missing migration 0019 would roll back the
 * task_scores bump along with the failing task-analysis statement, and the
 * catch would swallow it. Scores bump first; a task-analysis failure then
 * costs only a stale analysis signal, never a stale score.
 *
 * (The two then revalidate differently: scores eagerly, via
 * scheduleTaskRevalidation below; task analysis lazily, on read — it is far
 * more expensive and read by far fewer people. See task-analysis-store.ts.)
 *
 * Best-effort like audit(): a failure must never fail the mutation itself.
 */
export async function bumpScoreInputs(
  db: D1Database,
  taskIds: number[]
): Promise<void> {
  if (taskIds.length === 0) return;
  try {
    await db.batch(
      taskIds.map((id) =>
        db
          .prepare(
            `INSERT INTO task_scores (
               task_id, response_json, state_key, computed_at,
               engine_version, inputs_rev, computed_rev, revalidating_until
             ) VALUES (?, '', '', '', 0, 1, -1, '')
             ON CONFLICT(task_id) DO UPDATE SET
               inputs_rev = task_scores.inputs_rev + 1`
          )
          .bind(id)
      )
    );
  } catch (err) {
    console.error("bumpScoreInputs failed", err, { taskIds });
  }
  try {
    await db.batch(
      taskIds.map((id) => taskAnalysisBumpStatement(db, id))
    );
  } catch (err) {
    console.error("bumpScoreInputs (task analysis) failed", err, { taskIds });
  }
}

/** Task IDs whose scores a change to these pilots can affect: the tasks
 * where they have a track, a manual flight (issue #306) OR a status row — a
 * DNF pilot with no track still counts in launch validity's numPresent
 * (S7F §9.1), so deleting or reclassing one changes everyone's score.
 * Query BEFORE deleting pilots — the cascade removes the very rows this
 * looks at. Chunked: D1 binds at most 100 parameters per statement. */
export async function taskIdsForPilots(
  db: D1Database,
  compPilotIds: number[]
): Promise<number[]> {
  const ids = new Set<number>();
  // Each statement binds the list three times, once per IN.
  for (const chunk of chunkForBinds(compPilotIds, 3)) {
    const placeholders = bindList(chunk.length);
    const rows = await db
      .prepare(
        `SELECT task_id FROM task_track WHERE comp_pilot_id IN (${placeholders})
         UNION
         SELECT task_id FROM task_manual_flight WHERE comp_pilot_id IN (${placeholders})
         UNION
         SELECT task_id FROM task_pilot_status WHERE comp_pilot_id IN (${placeholders})`
      )
      .bind(...chunk, ...chunk, ...chunk)
      .all<{ task_id: number }>();
    for (const r of rows.results) ids.add(r.task_id);
  }
  return [...ids];
}

/** All scoreable task IDs of a comp, practice days included — for comp-wide
 * scoring-input changes (scoring_format, gap_params). A cancelled task is not
 * one: putting it back bumps it, and it is scored from the inputs as they
 * are then. */
export async function taskIdsForComp(
  db: D1Database,
  compId: number
): Promise<number[]> {
  const rows = await db
    .prepare(
      `SELECT task_id FROM task WHERE comp_id = ? AND xctsk IS NOT NULL AND cancelled = 0`
    )
    .bind(compId)
    .all<{ task_id: number }>();
  return rows.results.map((r) => r.task_id);
}

// ---------------------------------------------------------------------------
// Revalidation: the only writer of response_json
// ---------------------------------------------------------------------------

/** The subset of Env revalidation needs — accepting it (rather than a Hono
 * context) keeps the store callable from tests and non-request code. */
export type ScoreStoreEnv = Pick<Env, "DB" | "R2" | "SQIDS_ALPHABET">;

/** Structural view of a Hono context: just the bindings and the (possibly
 * absent — the getter throws outside a Worker request) execution context. */
export interface ScoreStoreContext extends BackgroundContext {
  env: Env;
}

/**
 * Schedule background revalidation of the given tasks. Uses the request's
 * waitUntil so the caller's response is never blocked; outside a Worker
 * request context (no ExecutionContext) it runs fire-and-forget.
 */
export function scheduleTaskRevalidation(
  c: ScoreStoreContext,
  taskIds: number[]
): void {
  if (taskIds.length === 0) return;
  afterResponse(
    c,
    Promise.allSettled(taskIds.map((id) => revalidateTaskScores(c.env, id)))
  );
}

/** bumpScoreInputs + scheduleTaskRevalidation — the pairing every
 * score-affecting route handler calls right after its write, beside audit(). */
export async function bumpAndRevalidateScores(
  c: ScoreStoreContext,
  taskIds: number[]
): Promise<void> {
  await bumpScoreInputs(c.env.DB, taskIds);
  scheduleTaskRevalidation(c, taskIds);
}

/**
 * Recompute one task's scores if its inputs demand it — the background half
 * of stale-first. Exactly-once under concurrency:
 *
 * 1. Take the lock: a conditional UPDATE on revalidating_until. Zero rows
 *    changed means another revalidation holds a live lease (or the task has
 *    no row) — stop.
 * 2. Capture rev = inputs_rev, then compute from current inputs.
 * 3. Guarded write (see storeComputedTaskScore): fresh iff inputs_rev is
 *    still rev; otherwise the blob still lands but the row stays stale and
 *    the next trigger converges it.
 */
export async function revalidateTaskScores(
  env: ScoreStoreEnv,
  taskId: number
): Promise<void> {
  await withTaskLease(
    env.DB,
    {
      table: "task_scores",
      column: "revalidating_until",
      taskId,
      leaseMs: REVALIDATION_LEASE_MS,
      label: "score revalidation",
    },
    async () => {
      const row = await env.DB.prepare(
        `SELECT inputs_rev, computed_rev, engine_version FROM task_scores
         WHERE task_id = ?`
      )
        .bind(taskId)
        .first<Pick<TaskScoreRow, "inputs_rev" | "computed_rev" | "engine_version">>();
      const task = await env.DB.prepare(
        `SELECT xctsk, cancelled FROM task WHERE task_id = ?`
      )
        .bind(taskId)
        .first<{ xctsk: string | null; cancelled: number }>();
      if (!row || !task) return; // task deleted under us — cascade cleans up
      if (
        row.computed_rev >= 0 &&
        row.computed_rev === row.inputs_rev &&
        row.engine_version === SCORING_ENGINE_VERSION
      ) {
        // Already fresh. Another revalidation finished after our caller saw
        // the row as stale and before we took the lock. Do not recompute.
        return;
      }
      // Not scoreable (route cleared / never set, or the task was cancelled).
      // Leave the row — the endpoint 422s before ever reading it.
      if (!task.xctsk || task.cancelled) return;
      // Storing the result clears the lock. The store skips the write when
      // a newer result is already in place, and withTaskLease then clears
      // the lock.
      await computeAndStoreTaskScore(env, taskId, row.inputs_rev);
    }
  );
}

/**
 * Compute a task's scores from its current inputs and store them, tagged as
 * computed from revision `rev` (the inputs_rev captured BEFORE reading any
 * scoring input — pass 0 when the task has no row yet). Also the synchronous
 * cold path for rowless tasks.
 *
 * The write is a guarded upsert rather than a blind one:
 * - `computed_rev` is set to `rev`; whether the row then reads as fresh is
 *   simply whether inputs_rev still equals rev — a result computed from
 *   superseded inputs stays stale by construction, no flag to get wrong.
 * - The guard only lets a write through when it is newer than what the row
 *   holds (higher computed_rev, or a changed engine version), so a slow
 *   writer that lost a lock-lease race cannot regress a newer result.
 * - `inputs_rev` is never touched on conflict — mutations own it.
 *
 * Returns the stored blob (+ its state key) so the cold read path can serve
 * exactly what it stored. Storage failures are logged, not thrown — serving
 * the freshly computed result still beats a 500.
 */
export async function computeAndStoreTaskScore(
  env: ScoreStoreEnv,
  taskId: number,
  rev: number
): Promise<{ response: StoredTaskScore; stateKey: string }> {
  const result = await computeTaskScore(
    taskId,
    env.DB,
    env.R2,
    env.SQIDS_ALPHABET
  );
  const stateKey = await computeScoreStateKey(taskId, env.DB);
  const response: StoredTaskScore = {
    ...result,
    computed_at: new Date().toISOString(),
  };
  try {
    const write = await env.DB.prepare(
      `INSERT INTO task_scores (
         task_id, response_json, state_key, computed_at,
         engine_version, inputs_rev, computed_rev, revalidating_until
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, '')
       ON CONFLICT(task_id) DO UPDATE SET
         response_json = excluded.response_json,
         state_key = excluded.state_key,
         computed_at = excluded.computed_at,
         engine_version = excluded.engine_version,
         computed_rev = ?6,
         revalidating_until = ''
       WHERE task_scores.computed_rev < ?6
          OR task_scores.engine_version != ?5`
    )
      .bind(
        taskId,
        JSON.stringify(response),
        stateKey,
        response.computed_at,
        SCORING_ENGINE_VERSION,
        rev
      )
      .run();
    // The guard refused the write: a concurrent revalidation already stored
    // this rev (or a newer one). Serve that row, not this unstored copy —
    // its computed_at is in the ETag, and an ETag for a body that was never
    // stored can never revalidate.
    if (write.meta.changes === 0) {
      const row = await readTaskScoreRow(env.DB, taskId);
      if (row && rowHasResult(row)) {
        return {
          response: JSON.parse(row.response_json) as StoredTaskScore,
          stateKey: row.state_key,
        };
      }
    }
  } catch (err) {
    // E.g. the task was deleted mid-compute (FK) — nothing to store.
    console.error("task_scores store write failed", err, { taskId, rev });
  }
  return { response, stateKey };
}

// ---------------------------------------------------------------------------
// ETag helpers
// ---------------------------------------------------------------------------

/**
 * Cache-Control for a stale-first body (task scores, comp scores, task
 * analysis). Signed-in viewers never see another session's cached body.
 * Anonymous readers and crawlers may store it, but revalidate on every use:
 * the ETag (see {@link bodyIdentity}) makes an unchanged body a 304.
 *
 * Until 2026-12 the max-age grew with how long the body had already been
 * stable, up to three months, on the reasoning that a settled comp does not
 * change. Cloudflare does not cache these responses, so the lifetime lived
 * only in browsers, where it meant hours-old standings during a running comp
 * and a late correction unseen until the browser's copy lapsed.
 */
export function storedBodyCacheControl(signedIn: boolean): string {
  return signedIn ? "private, no-store" : "public, max-age=0, must-revalidate";
}

/**
 * The identity of one materialized body: its state key AND the instant it
 * was written. The state key alone is not enough — it hashes the inputs a
 * mutation path is known to touch, and misses others the body depends on
 * (comp/task `gap_params`, task classes, penalty reasons, a manual-flight
 * pilot's name), so a recompute after such a change kept the ETag and
 * clients got 304 over a changed body (review 2026-10-20, 2.4). Every write
 * of a body stamps a fresh `computed_at`, so this pair changes whenever the
 * served bytes can — without hashing (or, for task analysis, gunzipping) the
 * body on every conditional request.
 */
export function bodyIdentity(stateKey: string, computedAt: string): string {
  return `${stateKey}@${computedAt}`;
}

/** Wrap a state key as a quoted HTTP ETag value. */
export function toEtag(stateKey: string): string {
  return `"${stateKey}"`;
}

/** Does an If-None-Match header match this state key? Handles `*`, comma
 * lists, weak validators, and quoting — browsers echo the ETag back
 * verbatim, but intermediaries may weaken it. */
export function ifNoneMatchMatches(
  header: string | undefined,
  stateKey: string
): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header
    .split(",")
    .map((t) => t.trim().replace(/^W\//i, "").replace(/^"|"$/g, ""))
    .includes(stateKey);
}
