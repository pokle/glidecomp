// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { Hono } from "hono";
import type { AuthedEnv, Env } from "../env";
import { sqidsMiddleware } from "../middleware/sqids";
import { optionalAuth } from "../middleware/auth";
import { firstRow, readVisibleComp } from "../comp-visibility";
import { SAMPLE_COMP_NAME } from "../sample";
import { encodeId } from "../sqids";
import { buildTask3dvisBundle, compute3dvisCacheKey, NoTracksToPack } from "../visualization";
import {
  diagramTrackLatLon,
  diagramTrackResolution,
  diagramTracks,
  overviewTracks,
  parseXCTask,
  readTraces,
  tracesReach,
  type DiagramTracks,
} from "@glidecomp/engine";
import type { LatLon } from "@glidecomp/base-map/frame";
import { paintCompMaps, recordTaskReach } from "../comp-map";
import { afterResponse } from "../lib/after-response";
import type { Context } from "hono";

/**
 * Response header on the sample route: `<comp id>/<task id>`, the public ids
 * of the task the sample resolved to. The viewer reads the published scores
 * with it (frontend `replay/published-scores.ts`).
 */
export const REPLAY_TASK_HEADER = "X-Replay-Task";

/**
 * These bundles are multi-megabyte (the bundled sample is ~3 MB), so the
 * expensive thing is re-sending one that hasn't changed.
 *
 * The URL is stable but the content is not — upload a track and the same URL
 * must answer differently — so a long max-age would serve a stale replay
 * through a live comp. The cache key already content-addresses the bundle, so
 * it makes a perfect ETag: a repeat view revalidates and gets a ~200-byte 304
 * instead of megabytes. That is the win; max-age stays short so freshness is
 * unchanged, and stale-while-revalidate keeps the revalidation off the
 * critical path.
 *
 * A signed-in viewer's bundle is `private`: the same URL answers differently
 * for an admin (a hidden `test` comp's bundle) than for everyone else (404),
 * so a shared cache holding the admin's copy would serve it to callers the
 * route itself would refuse — the same rule as the score route's
 * cacheControl(). `private` still lets the viewer's own browser cache and
 * revalidate, so the ETag saving is kept.
 *
 * With no key the answer is of no one state of the task (`serve3dvis`), so
 * nothing may keep it.
 */
export function bundleHeaders(cacheKey: string | null, signedIn: boolean): Record<string, string> {
  if (cacheKey === null) return { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" };
  return {
    "Content-Type": "application/octet-stream",
    "Cache-Control": `${signedIn ? "private" : "public"}, max-age=300, stale-while-revalidate=86400`,
    ETag: `"${cacheKey}"`,
  };
}

/**
 * Produce (or serve from KV) the 3D-replay bundle for a task. Shared by the
 * id-addressed and the sample routes.
 *
 * `body` is null when the caller's If-None-Match already matches: the bundle
 * is then never read out of KV at all, so a 304 costs one D1 key computation
 * rather than a multi-megabyte KV read.
 *
 * `cacheKey` is null when the task changed while its bundle was being built.
 * The bundle may then hold the new track under the old key, and an old key
 * comes back when a replaced track is put back (../track-restore.ts), so it is
 * not kept.
 */
async function serve3dvis(
  env: Env,
  taskId: number,
  ifNoneMatch?: string | null
): Promise<{ body: ArrayBuffer | null; cache: "HIT" | "MISS" | "304"; cacheKey: string | null }> {
  const t0 = performance.now();
  const cacheKey = await compute3dvisCacheKey(taskId, env.DB);
  if (ifNoneMatch && etagMatches(ifNoneMatch, cacheKey)) {
    console.log(`[3dvis] task ${taskId}: not modified (${cacheKey})`);
    return { body: null, cache: "304", cacheKey };
  }
  const cached = await env.glidecomp_scores_cache.get(cacheKey, "arrayBuffer");
  if (cached) {
    console.log(
      `[3dvis] task ${taskId}: cache HIT (${cacheKey}, ${cached.byteLength}B) ` +
        `in ${(performance.now() - t0).toFixed(0)}ms`
    );
    return { body: cached, cache: "HIT", cacheKey };
  }
  console.log(`[3dvis] task ${taskId}: cache MISS (${cacheKey}) — building bundle`);

  const bundle = await buildTask3dvisBundle(taskId, env.DB, env.R2, env.SQIDS_ALPHABET);
  const body = bundle.buffer.slice(
    bundle.byteOffset,
    bundle.byteOffset + bundle.byteLength
  ) as ArrayBuffer;
  if ((await compute3dvisCacheKey(taskId, env.DB)) !== cacheKey) {
    console.log(`[3dvis] task ${taskId}: changed while its bundle was built, not cached`);
    return { body, cache: "MISS", cacheKey: null };
  }
  const tPutStart = performance.now();
  await env.glidecomp_scores_cache.put(cacheKey, body, { expirationTtl: 604800 });
  console.log(
    `[3dvis] task ${taskId}: cached bundle (${(performance.now() - tPutStart).toFixed(0)}ms KV put) — ` +
      `total serve time ${(performance.now() - t0).toFixed(0)}ms`
  );
  return { body, cache: "MISS", cacheKey };
}

/**
 * serve3dvis, or null when the task has no track to draw. The routes answer
 * that 404: it is a fact about the task, and a 500 would be retried as a
 * failure by any caller that retries one.
 */
async function serve3dvisOrNothing(
  env: Env,
  taskId: number,
  ifNoneMatch?: string | null
): Promise<Awaited<ReturnType<typeof serve3dvis>> | null> {
  try {
    return await serve3dvis(env, taskId, ifNoneMatch);
  } catch (err) {
    if (err instanceof NoTracksToPack) return null;
    throw err;
  }
}

/**
 * Does an If-None-Match header cover this key? Handles the comma-separated
 * list, the `W/` weak prefix a proxy may add, and `*`.
 */
function etagMatches(ifNoneMatch: string, cacheKey: string): boolean {
  const mine = `"${cacheKey}"`;
  return ifNoneMatch
    .split(",")
    .map((t) => t.trim().replace(/^W\//, ""))
    .some((t) => t === mine || t === "*");
}

/**
 * The rule `diagram-tracks` thins by (engine diagramTrackResolution). Bump it
 * when the rule or the answer's shape changes, so every cached answer is
 * made again.
 */
const DIAGRAM_TRACKS_REV = 3;

/**
 * KV key and ETag of a task's diagram tracks: the 3D replay bundle's key,
 * which content-addresses every input (route, tracks, verdicts), under its
 * own prefix and with the rule's revision in it. The thinning is decided
 * from the tracks themselves, so the bundle's key settles it too.
 */
export function diagramTracksKey(bundleKey: string): string {
  return `diagram-tracks:v${DIAGRAM_TRACKS_REV}:${bundleKey.replace(/^3dvis:/, "")}`;
}

/**
 * The task named by the URL, if the caller may see it: the same gate for the
 * bundle and the tracks thinned from it. A hidden comp answers 404 to anyone
 * who is neither its admin nor holding its share link (hiddenFromViewer).
 */
async function visibleTask(
  c: Context<AuthedEnv>
): Promise<{ taskId: number; xctsk: string | null; measured: string | null } | Response> {
  const compId = c.var.ids.comp_id!;
  const taskId = c.var.ids.task_id!;
  // One D1 round trip: the gate and the task in one batch.
  const read = await readVisibleComp(
    c,
    compId,
    "name",
    c.env.DB.prepare(
      `SELECT t.xctsk, r.tracks AS measured FROM task t LEFT JOIN task_reach r ON r.task_id = t.task_id
        WHERE t.task_id = ? AND t.comp_id = ?`
    ).bind(taskId, compId)
  );
  if (!read) return c.json({ error: "Not found" }, 404);
  const task = firstRow<{ xctsk: string | null; measured: string | null }>(read.rows[0]);
  if (!task) return c.json({ error: "Task not found" }, 404);
  return { taskId, xctsk: task.xctsk, measured: task.measured };
}

/** The points of the flights in these tracks, without the drives round them. */
function* flownPlaces({ gridMetres, tracks }: DiagramTracks, takeoff: LatLon): Generator<LatLon> {
  for (const { steps, flight } of tracks) {
    const places = diagramTrackLatLon(steps, gridMetres, takeoff);
    const [first, last] = flight ?? [0, places.length - 1];
    for (const [lat, lon] of places.slice(first, last + 1)) yield { lat, lon };
  }
}

/** A task's thinned tracks as JSON: { grid_m, tolerance_m, tracks }. */
function tracksJson(thinned: { gridMetres: number; toleranceMetres: number; tracks: unknown[] }): string {
  return JSON.stringify({ grid_m: thinned.gridMetres, tolerance_m: thinned.toleranceMetres, tracks: thinned.tracks });
}

/** tracksJson, read back. */
function tracksOf(json: string): DiagramTracks {
  const { grid_m, tolerance_m, tracks } = JSON.parse(json) as {
    grid_m: number;
    tolerance_m: number;
    tracks: DiagramTracks["tracks"];
  };
  return { gridMetres: grid_m, toleranceMetres: tolerance_m, tracks };
}

/** The same body cut down for `?detail=overview` (engine overviewTracks). */
const overviewJson = (json: string): string => tracksJson(overviewTracks(tracksOf(json)));

export const visualizationRoutes = new Hono<AuthedEnv>()

  // ── GET /api/comp/sample-3dvis ── the public sample, resolved by name so the
  // sample page needs no environment-specific ids. Registered before the param
  // route so "sample-3dvis" is never decoded as a comp id.
  .get("/api/comp/sample-3dvis", async (c) => {
    const comp = await c.env.DB.prepare(
      "SELECT comp_id FROM comp WHERE name = ? AND test = 0 ORDER BY comp_id LIMIT 1"
    )
      .bind(SAMPLE_COMP_NAME)
      .first<{ comp_id: number }>();
    if (!comp) return c.json({ error: "Sample competition not seeded" }, 404);

    const task = await c.env.DB.prepare(
      "SELECT task_id FROM task WHERE comp_id = ? AND xctsk IS NOT NULL ORDER BY task_date, task_id LIMIT 1"
    )
      .bind(comp.comp_id)
      .first<{ task_id: number }>();
    if (!task) return c.json({ error: "Sample competition has no task" }, 404);

    const served = await serve3dvisOrNothing(c.env, task.task_id, c.req.header("If-None-Match"));
    if (!served) return c.json({ error: "No tracks to draw" }, 404);
    const { body, cache, cacheKey } = served;
    // No auth middleware on this route: the sample comp is public by
    // definition (test = 0 enforced in the lookup), so shared-cacheable.
    //
    // The bundle holds no ranks: the viewer reads the task's published
    // scores. A viewer on this route has no ids in its URL to ask with, so
    // the response names the task the sample resolved to.
    const headers = {
      ...bundleHeaders(cacheKey, false),
      "X-Cache": cache,
      [REPLAY_TASK_HEADER]: `${encodeId(c.env.SQIDS_ALPHABET, comp.comp_id)}/${encodeId(c.env.SQIDS_ALPHABET, task.task_id)}`,
    };
    if (!body) return c.body(null, 304, headers);
    return c.body(body, 200, headers);
  })

  // ── GET /api/comp/:comp_id/task/:task_id/3dvis ── packed replay bundle for a
  // task (public for non-test comps, like the score endpoint). A task with no
  // route has one too: the flights, with no turnpoints among them.
  .get(
    "/api/comp/:comp_id/task/:task_id/3dvis",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const visible = await visibleTask(c);
      if (visible instanceof Response) return visible;
      const { taskId } = visible;
      const user = c.var.user;

      const served = await serve3dvisOrNothing(c.env, taskId, c.req.header("If-None-Match"));
      if (!served) return c.json({ error: "No tracks to draw" }, 404);
      const { body, cache, cacheKey } = served;
      const headers = {
        ...bundleHeaders(cacheKey, user != null),
        "X-Cache": cache,
      };
      if (!body) return c.body(null, 304, headers);
      return c.body(body, 200, headers);
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id/diagram-tracks ── every pilot's
  // track, thinned for the task page's open-distance diagram: the bundle
  // above, decoded here and cut down to what a screen can show (engine
  // diagramTracks). The thinning is a thousandth of the furthest any track
  // went from the take-off, never coarser than 250 m, and the points are
  // written in metres from the take-off on a grid a fifth of that. A few
  // kilobytes where the bundle is hundreds or thousands. The same gate, the
  // same freshness (its key derives from the bundle's), and the same 404
  // when the task has no track to draw. Also read by assistants through
  // mcp-api's get_task_tracks (middleware/mcp-fence.ts). JSON:
  // { grid_m, tolerance_m, tracks: [{ id, name, steps, flight? }] }, where
  // `flight` says which points are the flight when the logger also recorded a
  // drive. `?detail=overview` answers with the flights alone, thinned to a
  // three hundredth and with no names, for the competition page's map of
  // every task at once.
  .get(
    "/api/comp/:comp_id/task/:task_id/diagram-tracks",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const visible = await visibleTask(c);
      if (visible instanceof Response) return visible;
      const { taskId, xctsk, measured } = visible;
      // The points are written from the take-off, which only a route names.
      if (!xctsk) return c.json({ error: "Task has no route" }, 422);

      const overview = c.req.query("detail") === "overview";
      const key = diagramTracksKey(await compute3dvisCacheKey(taskId, c.env.DB));
      const etag = overview ? `${key}:overview` : key;
      const headers = {
        "Content-Type": "application/json",
        "Cache-Control": bundleHeaders(key, c.var.user != null)["Cache-Control"],
        ETag: `"${etag}"`,
      };
      const takeoff = parseXCTask(xctsk).turnpoints[0]?.waypoint;
      // The map's picture reaches as far as the flights did. They are measured
      // whenever the tracks on file are not the ones measured last, cached or
      // not: put a replaced track back, and what was cached for it is found
      // again.
      const measure = async (json: string | null) => {
        if (!json || !takeoff || measured === key) return;
        const compId = c.var.ids.comp_id!;
        await recordTaskReach(c.env.DB, compId, taskId, key, flownPlaces(tracksOf(json), takeoff));
        await paintCompMaps(c.env, { compId });
      };
      const ifNoneMatch = c.req.header("If-None-Match");
      if (ifNoneMatch && etagMatches(ifNoneMatch, etag)) {
        if (measured !== key) afterResponse(c, c.env.glidecomp_scores_cache.get(key, "text").then(measure));
        return c.body(null, 304, headers);
      }

      const cached = await c.env.glidecomp_scores_cache.get(key, "text");
      if (cached) {
        afterResponse(c, measure(cached));
        return c.body(overview ? overviewJson(cached) : cached, 200, { ...headers, "X-Cache": "HIT" });
      }

      const served = await serve3dvisOrNothing(c.env, taskId);
      if (!served?.body) return c.json({ error: "No tracks to draw" }, 404);
      if (!takeoff) return c.json({ error: "Task has no take-off" }, 422);
      // Read finely first: the thinning depends on how far the field went,
      // and that is only known once the tracks are.
      const traces = await readTraces(served.body, 5, { flights: true });
      const thinned = diagramTracks(traces, takeoff, diagramTrackResolution(tracesReach(traces, takeoff)));
      const json = tracksJson(thinned);
      const body = overview ? overviewJson(json) : json;
      // The task changed on the way, so these are not the tracks `key` names.
      if (!served.cacheKey || diagramTracksKey(served.cacheKey) !== key) {
        return c.body(body, 200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Cache": "MISS" });
      }
      await c.env.glidecomp_scores_cache.put(key, json, { expirationTtl: 604800 });
      afterResponse(c, measure(json));
      return c.body(body, 200, { ...headers, "X-Cache": "MISS" });
    }
  );
