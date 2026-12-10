/**
 * Route loaders for the public SSR routes. Each is parameterized by a
 * `FetchFn` so the same code runs on the server (over the COMPETITION_API
 * service binding, forwarding the visitor's cookie) and in the browser
 * (window.fetch with credentials). Loaders fetch raw string paths — not the
 * Hono client — so they stay origin-agnostic (the server has no page origin).
 *
 * The returned shapes mirror what each page already fetches in useEffect, so a
 * page can seed its state from a loader result and render identically to its
 * post-fetch state (see lib/initial-data.tsx).
 */
import type {
  CompDetailData,
  TaskDetailData,
  TaskScoreData,
  PilotAnalysisData,
} from "./comp/types";
import type {
  CompAnalysisData,
  TaskAnalysisData,
  TaskThermalsData,
} from "./analysis/types";
import {
  readTraces,
  traceToleranceMetres,
  type AreaFeatureCollection,
  type AreaFeatureSource,
  type PilotTrace,
  type WaypointFileRecord,
} from "@glidecomp/engine";
import type { AuditEntry, AuditResponse } from "./comp/types";
import { todayInZone } from "./lib/format";
import { fetchWithRetry, retry } from "./lib/retry";

export type FetchFn = (path: string, init?: RequestInit) => Promise<Response>;

/** Thrown when an upstream API returns 404 so the SSR layer can emit a real 404. */
export class NotFoundError extends Error {
  constructor(path: string) {
    super(`Not found: ${path}`);
    this.name = "NotFoundError";
  }
}

async function getJson<T>(f: FetchFn, path: string): Promise<T> {
  const res = await f(path);
  // 404 = missing (or a test comp hidden from this visitor); 400 = an
  // undecodable id sqid ("Invalid comp_id"). Both mean "no such page" for these
  // by-id GETs, so surface a real 404 rather than the generic error fallback.
  if (res.status === 404 || res.status === 400) throw new NotFoundError(path);
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return (await res.json()) as T;
}

// ── /comp ──────────────────────────────────────────────────────────────────

/** One row of GET /api/comp (presentational fields only). */
export type { CompListEntry } from "./comp/types";
import type { CompListEntry } from "./comp/types";

export interface CompetitionsLoaderData {
  comps: CompListEntry[];
}

export function loadCompetitions(f: FetchFn): Promise<CompetitionsLoaderData> {
  return getJson<CompetitionsLoaderData>(f, "/api/comp");
}

// ── /comp/:compId ────────────────────────────────────────────────────────────

export type { CompScores } from "./comp/types";
import type { CompScores } from "./comp/types";


export interface CompDetailLoaderData {
  comp: CompDetailData;
  /** null when scores are unavailable (no scored tasks yet, or a transient error). */
  scores: CompScores | null;
  scoresEtag: string | null;
  /** "today" as YYYY-MM-DD in the comp timezone, computed server-side so that
   *  "has this comp finished flying?" — which decides whether the scores or
   *  the tasks lead the page — is deterministic across server and client. */
  today: string;
}

export async function loadCompDetail(
  f: FetchFn,
  compId: string
): Promise<CompDetailLoaderData> {
  const [comp, scoresRes] = await Promise.all([
    getJson<CompDetailData>(f, `/api/comp/${encodeURIComponent(compId)}`),
    f(`/api/comp/${encodeURIComponent(compId)}/scores`),
  ]);
  let scores: CompScores | null = null;
  let scoresEtag: string | null = null;
  if (scoresRes.ok) {
    scores = (await scoresRes.json()) as CompScores;
    scoresEtag = scoresRes.headers.get("ETag");
  }
  // Compute "today" here (it needs the comp's own timezone) so it is a single
  // value baked into the SSR HTML and reused by the client on hydration.
  return { comp, scores, scoresEtag, today: todayInZone(comp.timezone) };
}

// ── /comp/:compId/scores ─────────────────────────────────────────────────────

export interface CompScoresLoaderData {
  comp: CompDetailData;
  /** null when scores are unavailable (no scored tasks yet, or a transient error). */
  scores: CompScores | null;
  scoresEtag: string | null;
}

export async function loadCompScores(
  f: FetchFn,
  compId: string
): Promise<CompScoresLoaderData> {
  const cid = encodeURIComponent(compId);
  const [comp, scoresRes] = await Promise.all([
    getJson<CompDetailData>(f, `/api/comp/${cid}`),
    f(`/api/comp/${cid}/scores`),
  ]);
  let scores: CompScores | null = null;
  let scoresEtag: string | null = null;
  if (scoresRes.ok) {
    scores = (await scoresRes.json()) as CompScores;
    scoresEtag = scoresRes.headers.get("ETag");
  }
  return { comp, scores, scoresEtag };
}

// ── /comp/:compId/scores/:pilotId ────────────────────────────────────────────

/**
 * One pilot's scores in a competition. The same data as the scores page — the
 * whole comp's standings, which carry every pilot's task entries — so the
 * page and the scores page can never disagree, and no endpoint was added.
 *
 * A pilot the standings do not name is a 404. The standings answered (200),
 * so that is a real answer, not a blip. When the standings are unavailable
 * (no scored task yet, or a transient error) the page renders without them
 * and fetches them itself, as the scores page does.
 */
export async function loadCompPilotScores(
  f: FetchFn,
  compId: string,
  pilotId: string
): Promise<CompScoresLoaderData> {
  const data = await loadCompScores(f, compId);
  if (
    data.scores &&
    !data.scores.class_scores.some((cls) => cls.pilots.some((p) => p.comp_pilot_id === pilotId))
  ) {
    throw new NotFoundError(`/api/comp/${encodeURIComponent(compId)}/scores#${pilotId}`);
  }
  return data;
}

// ── /comp/:compId/scores.pdf ─────────────────────────────────────────────────

/** One task as the results record shows it: its route and its scores. */
export interface ResultsRecordTask {
  task: TaskDetailData;
  /** null when the task has no route, so nothing was scored. */
  score: TaskScoreData | null;
  /**
   * Every pilot's tracklog, thinned for paper: an open-distance comp's PDF
   * draws them (engine track-traces.ts). Absent everywhere else, and empty
   * for a task with no track to draw.
   */
  traces?: PilotTrace[];
}

export interface ResultsRecordLoaderData {
  comp: CompDetailData;
  /** null when no task has been scored yet. */
  scores: CompScores | null;
  /** Every task, in the comp's own order. */
  tasks: ResultsRecordTask[];
  /** The comp's audit log, newest first. */
  audit: AuditEntry[];
  /** True when the log was longer than the record carries (AUDIT_MAX_PAGES). */
  auditTruncated: boolean;
  /**
   * The comp's waypoint set, for an open-distance comp only: each task's
   * diagram draws them as landmarks round the launch, as the task page does
   * (loadTaskDetail). Absent for every other comp.
   */
  waypoints?: WaypointFileRecord[];
}

/** 200 entries a page (the route's maximum) × 50 pages = 10,000 entries. */
const AUDIT_PAGE_SIZE = 200;
const AUDIT_MAX_PAGES = 50;

/**
 * Everything the results record (`/comp/:id/scores.pdf`) prints: the comp,
 * its scores, every task's route and per-class results, and the audit log.
 *
 * Unlike the page loaders, a missing piece is NOT degraded to an empty
 * section. The file is a record someone keeps, so a task whose scores failed
 * to load must fail the whole export rather than leave a record that quietly
 * lacks a day (issue #481: a failure to ask is not an answer). Every request
 * goes through `fetchWithRetry` first, which retries a 5xx or a dropped
 * request and hands a 4xx straight back.
 */
export async function loadResultsRecord(
  f: FetchFn,
  compId: string,
  {
    traces: wantTraces = false,
  }: {
    /** Fetch each open-distance task's tracklogs. Only the PDF draws them. */
    traces?: boolean;
  } = {}
): Promise<ResultsRecordLoaderData> {
  const cid = encodeURIComponent(compId);
  const get = (path: string) => fetchWithRetry(() => f(path));

  const compRes = await get(`/api/comp/${cid}`);
  if (compRes.status === 404 || compRes.status === 400) throw new NotFoundError(`/api/comp/${cid}`);
  if (!compRes.ok) throw new Error(`/api/comp/${cid} -> ${compRes.status}`);
  const comp = (await compRes.json()) as CompDetailData;

  const [scores, tasks, auditLog, waypoints] = await Promise.all([
    (async () => {
      const res = await get(`/api/comp/${cid}/scores`);
      // 404 here means "no scored task yet" for a comp that does exist.
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`/api/comp/${cid}/scores -> ${res.status}`);
      return (await res.json()) as CompScores;
    })(),
    Promise.all(
      comp.tasks.map(async (summary): Promise<ResultsRecordTask> => {
        const tid = encodeURIComponent(summary.task_id);
        const [taskRes, scoreRes] = await Promise.all([
          get(`/api/comp/${cid}/task/${tid}`),
          summary.has_xctsk ? get(`/api/comp/${cid}/task/${tid}/score`) : null,
        ]);
        if (!taskRes.ok) throw new Error(`task ${summary.task_id} -> ${taskRes.status}`);
        const task = (await taskRes.json()) as TaskDetailData;
        // 422 is the route's own "this task has no route" — a real answer.
        if (!scoreRes || scoreRes.status === 422) return { task, score: null };
        if (!scoreRes.ok) throw new Error(`task ${summary.task_id} score -> ${scoreRes.status}`);
        return { task, score: (await scoreRes.json()) as TaskScoreData };
      })
    ),
    (async () => {
      const entries: AuditEntry[] = [];
      let before: number | null = null;
      for (let page = 0; page < AUDIT_MAX_PAGES; page++) {
        const query: string =
          `limit=${AUDIT_PAGE_SIZE}` + (before != null ? `&before=${before}` : "");
        const res = await get(`/api/comp/${cid}/audit?${query}`);
        if (!res.ok) throw new Error(`/api/comp/${cid}/audit -> ${res.status}`);
        const body = (await res.json()) as AuditResponse;
        entries.push(...body.entries);
        if (!body.has_more || body.next_before == null) return { entries, truncated: false };
        before = body.next_before;
      }
      return { entries, truncated: true };
    })(),
    // One more request, and only for the comps whose diagram draws them. A
    // comp with no waypoint set answers an empty list, so a failure here is
    // a failure, and fails the export like any other piece.
    (async () => {
      if (comp.scoring_format !== "open_distance") return undefined;
      const res = await get(`/api/comp/${cid}/waypoints`);
      if (!res.ok) throw new Error(`/api/comp/${cid}/waypoints -> ${res.status}`);
      return ((await res.json()) as { waypoints: WaypointFileRecord[] }).waypoints;
    })(),
  ]);

  // Every pilot's tracklog, for an open-distance comp's PDF: each task's
  // 3D replay bundle, which holds every track the scorer reads. One task at a
  // time, each thinned before the next is fetched, because a raw bundle can
  // run to tens of megabytes. A 404 is the API's answer that the task has no
  // track to draw (none uploaded, or every one withheld); any other failure
  // fails the export, like every other piece of the record.
  if (wantTraces && comp.scoring_format === "open_distance") {
    for (const t of tasks) {
      if (!t.score || !t.task.xctsk || t.task.track_count === 0) continue;
      const path = `/api/comp/${cid}/task/${encodeURIComponent(t.task.task_id)}/3dvis`;
      const res = await get(path);
      if (res.status === 404) {
        t.traces = [];
        continue;
      }
      if (!res.ok) throw new Error(`${path} -> ${res.status}`);
      const furthest = Math.max(
        0,
        ...t.score.class_scores.flatMap((c) => c.pilots.map((p) => p.flown_distance))
      );
      const reach = (t.task.xctsk.turnpoints[0]?.radius ?? 0) + furthest;
      t.traces = await readTraces(await res.arrayBuffer(), traceToleranceMetres(reach));
    }
  }

  return {
    comp,
    scores,
    tasks,
    audit: auditLog.entries,
    auditTruncated: auditLog.truncated,
    ...(waypoints ? { waypoints } : {}),
  };
}

// ── /comp/:compId/waypoints ──────────────────────────────────────────────────

export interface CompWaypointsLoaderData {
  /** GET /api/comp/:id — the API adds a server-computed `is_admin` flag. */
  comp: CompDetailData & { is_admin?: boolean };
  waypoints: WaypointFileRecord[];
  /**
   * The comp's hazards and areas of interest (docs/area-features.md). Null
   * when the fetch failed: the page then asks again itself, because "could
   * not ask" must never be shown as "there are no hazards" (#481).
   */
  areaFeatures: AreaFeaturesData | null;
}

/** GET /api/comp/:id/area-features. */
export interface AreaFeaturesData {
  features: AreaFeatureCollection;
  source: AreaFeatureSource | null;
  updated_at: string | null;
}

export async function loadCompWaypoints(
  f: FetchFn,
  compId: string
): Promise<CompWaypointsLoaderData> {
  const cid = encodeURIComponent(compId);
  const [comp, wpRes, areaRes] = await Promise.all([
    getJson<CompDetailData & { is_admin?: boolean }>(f, `/api/comp/${cid}`),
    f(`/api/comp/${cid}/waypoints`),
    // Never fails the page: a rejection is the same "could not ask" as a 5xx.
    f(`/api/comp/${cid}/area-features`).catch(() => null),
  ]);
  // The waypoint set is non-critical: a failed fetch renders the empty state.
  const waypoints = wpRes.ok
    ? ((await wpRes.json()) as { waypoints: WaypointFileRecord[] }).waypoints
    : [];
  const areaFeatures = areaRes?.ok ? ((await areaRes.json()) as AreaFeaturesData) : null;
  return { comp, waypoints, areaFeatures };
}

// ── /comp/:compId/task/:taskId ───────────────────────────────────────────────

export interface TaskDetailLoaderData {
  task: TaskDetailData;
  /** null when the comp fetch fails (non-critical — used for the admin check + name). */
  comp: CompDetailData | null;
  /** null when scores are unavailable. */
  score: TaskScoreData | null;
  /**
   * The comp's waypoint set, for an open-distance comp only: its task page
   * draws them as landmarks round the launch (OpenDistanceDiagram). Absent for
   * every other comp, and empty when the fetch failed: the diagram is
   * complete without them.
   */
  waypoints?: WaypointFileRecord[];
}

export async function loadTaskDetail(
  f: FetchFn,
  compId: string,
  taskId: string
): Promise<TaskDetailLoaderData> {
  const cid = encodeURIComponent(compId);
  const tid = encodeURIComponent(taskId);
  const [task, compRes, scoreRes] = await Promise.all([
    getJson<TaskDetailData>(f, `/api/comp/${cid}/task/${tid}`),
    f(`/api/comp/${cid}`),
    f(`/api/comp/${cid}/task/${tid}/score`),
  ]);
  const comp = compRes.ok ? ((await compRes.json()) as CompDetailData) : null;
  const score = scoreRes.ok ? ((await scoreRes.json()) as TaskScoreData) : null;
  if (comp?.scoring_format !== "open_distance") return { task, comp, score };
  // One more request, and only for the comps whose diagram draws them.
  const wpRes = await f(`/api/comp/${cid}/waypoints`);
  const waypoints = wpRes.ok
    ? ((await wpRes.json()) as { waypoints: WaypointFileRecord[] }).waypoints
    : [];
  return { task, comp, score, waypoints };
}

// ── /comp/:compId/task/:taskId/pilot/:pilotId ────────────────────────────────

export interface PilotScoreLoaderData {
  comp: CompDetailData;
  task: TaskDetailData;
  score: TaskScoreData;
  analysis: PilotAnalysisData;
}

export async function loadPilotScoreDetail(
  f: FetchFn,
  compId: string,
  taskId: string,
  pilotId: string
): Promise<PilotScoreLoaderData> {
  const cid = encodeURIComponent(compId);
  const tid = encodeURIComponent(taskId);
  const pid = encodeURIComponent(pilotId);
  // Four concurrent DB-backed calls; retry each through a transient D1 blip so
  // one hiccup doesn't 404 the whole page (see lib/retry). This page is always
  // reached via a link that had the pilot, so retrying even a 404 is safe.
  const [comp, task, score, analysis] = await Promise.all([
    retry(() => getJson<CompDetailData>(f, `/api/comp/${cid}`)),
    retry(() => getJson<TaskDetailData>(f, `/api/comp/${cid}/task/${tid}`)),
    retry(() => getJson<TaskScoreData>(f, `/api/comp/${cid}/task/${tid}/score`)),
    retry(() =>
      getJson<PilotAnalysisData>(
        f,
        `/api/comp/${cid}/task/${tid}/pilot/${pid}/analysis`
      )
    ),
  ]);
  return { comp, task, score, analysis };
}

// ── /comp/:compId/analysis ───────────────────────────────────────────────────

export interface CompAnalysisLoaderData {
  /** GET /api/comp/:id/analysis — the aggregate, or a pending placeholder
   *  (pending_task_count > 0) while the first per-task computes run. */
  analysis: CompAnalysisData;
  analysisEtag: string | null;
  /** null when the comp fetch fails (cosmetic — name + timezone only). */
  comp: CompDetailData | null;
}

export async function loadCompAnalysis(
  f: FetchFn,
  compId: string
): Promise<CompAnalysisLoaderData> {
  const cid = encodeURIComponent(compId);
  const [analysisRes, compRes] = await Promise.all([
    f(`/api/comp/${cid}/analysis`),
    f(`/api/comp/${cid}`),
  ]);
  // 404/400 (missing, or a test comp hidden from this visitor) → real 404.
  if (analysisRes.status === 404 || analysisRes.status === 400)
    throw new NotFoundError(`/api/comp/${cid}/analysis`);
  if (!analysisRes.ok) throw new Error(`task-analysis -> ${analysisRes.status}`);
  const analysis = (await analysisRes.json()) as CompAnalysisData;
  const analysisEtag = analysisRes.headers.get("ETag");
  const comp = compRes.ok ? ((await compRes.json()) as CompDetailData) : null;
  return { analysis, analysisEtag, comp };
}

// ── /comp/:compId/task/:taskId/analysis ──────────────────────────────────────

export interface TaskAnalysisLoaderData {
  /** GET /api/comp/:id/task/:id/analysis. A warm report, a `pending`
   *  placeholder (cold — a background compute was just scheduled), or an
   *  `error` body (422: the task has no route to analyse). */
  analysis: TaskAnalysisData;
  analysisEtag: string | null;
  /** GET …/analysis/thermals: the thermal shapes, which the report leaves
   *  out. Only the Thermals section asks for them (its server-rendered HTML
   *  draws them); every other page leaves this out, and the page fetches
   *  them itself if it needs them (use-task-thermals.ts). Null when the
   *  fetch fails: the page then fetches them as if it had not been asked. */
  thermals?: TaskThermalsData | null;
  /** null when the fetch fails (cosmetic — heading + breadcrumb names). */
  task: TaskDetailData | null;
  comp: CompDetailData | null;
}

export async function loadTaskAnalysis(
  f: FetchFn,
  compId: string,
  taskId: string,
  opts: { thermals?: boolean } = {}
): Promise<TaskAnalysisLoaderData> {
  const cid = encodeURIComponent(compId);
  const tid = encodeURIComponent(taskId);
  const [analysisRes, taskRes, compRes, thermalsRes] = await Promise.all([
    f(`/api/comp/${cid}/task/${tid}/analysis`),
    f(`/api/comp/${cid}/task/${tid}`),
    f(`/api/comp/${cid}`),
    // In parallel with the report, not after it: the same stored row, so
    // asking before knowing whether there are shapes costs no extra wait.
    opts.thermals ? f(`/api/comp/${cid}/task/${tid}/analysis/thermals`) : null,
  ]);
  if (analysisRes.status === 404 || analysisRes.status === 400)
    throw new NotFoundError(`/api/comp/${cid}/task/${tid}/analysis`);
  let analysis: TaskAnalysisData;
  if (analysisRes.status === 422) {
    // Task exists but has no route to analyse — a real, renderable page (the
    // "No analysis for this task" state), not a 404. Mirror the client fetch.
    const body = (await analysisRes.json()) as { error?: string };
    analysis = {
      task_id: taskId,
      comp_id: compId,
      classes: [],
      computed_at: null,
      stale: false,
      pending: false,
      error: body.error ?? "This task cannot be analysed",
    };
  } else if (!analysisRes.ok) {
    throw new Error(`task-analysis -> ${analysisRes.status}`);
  } else {
    analysis = (await analysisRes.json()) as TaskAnalysisData;
  }
  const analysisEtag = analysisRes.headers.get("ETag");
  const task = taskRes.ok ? ((await taskRes.json()) as TaskDetailData) : null;
  const comp = compRes.ok ? ((await compRes.json()) as CompDetailData) : null;
  if (!thermalsRes) return { analysis, analysisEtag, task, comp };
  const thermals = thermalsRes.ok
    ? ((await thermalsRes.json()) as TaskThermalsData)
    : null;
  return { analysis, analysisEtag, thermals, task, comp };
}
