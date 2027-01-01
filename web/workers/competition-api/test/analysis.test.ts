/**
 * Stale-first task-analysis store + endpoints (migration 0019).
 *
 * Same contract as the score store, with two deliberate departures this file
 * pins down: the cold read path NEVER computes synchronously (it returns
 * `pending` and schedules), and revalidation is triggered by reads rather
 * than by mutations.
 *
 * Like score-store.test.ts, the store-level describes seed with direct D1 +
 * R2 writes so no route-scheduled background work races the assertions.
 */
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import { AS_NEW_PILOT, request, uploadRequest, clearCompData } from "./helpers";
import { encodeId } from "../src/sqids";
import {
  computeAndStoreTaskAnalysis,
  readTaskAnalysisRow,
  decodeTaskAnalysisRow,
  revalidateTaskAnalysis,
  FIELD_REVALIDATION_LEASE_MS,
  fieldRowHasResult,
  isFieldRowStale,
  type TaskAnalysisRow,
} from "../src/task-analysis-store";
import { computeAndStoreTaskScore } from "../src/score-store";
import { climbsReport } from "../src/task-analysis-slices";

/** How many sample tracks each seeded task gets. Enough pilots that the
 * metrics have a field to compare against, few enough to stay quick. */
const TRACK_COUNT = 6;

async function compressText(text: string): Promise<Uint8Array> {
  const stream = new Response(text).body!.pipeThrough(
    new CompressionStream("gzip")
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function sampleIgcEntries(): Array<[string, string]> {
  const files = JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>;
  return Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
}

/** A single-take-off open-distance task from the sample task's launch. */
function openDistanceXctskFromSample(): string {
  const sample = JSON.parse(env.SAMPLE_TASK_XCTSK) as {
    turnpoints: Array<{ waypoint: unknown }>;
  };
  return JSON.stringify({
    taskType: "OPEN-DISTANCE",
    version: 1,
    earthModel: "WGS84",
    turnpoints: [
      { type: "TAKEOFF", radius: 400, waypoint: sample.turnpoints[0].waypoint },
    ],
  });
}

interface ServedAnalysis {
  task_id: string;
  computed_at: string | null;
  stale: boolean;
  pending: boolean;
  error: string | null;
  classes: Array<{
    pilot_class: string;
    report: {
      format?: "open-distance";
      benchmark?: {
        kind: string;
        trackFile: string;
        scoredMeters: number;
        whole: { meters: number; seconds: number };
        rows: Array<{
          trackFile: string;
          reason?: string;
          toMeters?: number;
          pilot?: { seconds: number };
          benchmark?: { seconds: number };
          beyond?: { meters: number; seconds: number };
        }>;
      };
      basis: {
        pilotCount: number;
        goalCount?: number;
        distance?: { furthestMeters: number; medianMeters: number };
      };
      pilots: Array<{ trackFile: string; pilotName: string; rank: number }>;
      metrics: Array<{
        id: string;
        family: string;
        correlation: { rho: number; n: number } | null;
      }>;
    };
    excluded: Array<{ pilot_name: string; reason: string }>;
  }>;
}

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  if (listed.objects.length > 0) {
    await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
  }
});

interface SeededTask {
  compIdNum: number;
  taskIdNum: number;
  compId: string;
  taskId: string;
  path: string;
  compPath: string;
  refreshPath: string;
  trackKeys: string[];
  pilotIdNums: number[];
}

/**
 * Seed a comp (admin: user-1) + task + n gzip'd tracks with direct writes.
 * Does NOT compute the analysis — each test decides when that happens.
 */
async function seedTask(
  opts: { scoringFormat?: string; nTracks?: number; xctsk?: string } = {}
): Promise<SeededTask> {
  const nTracks = opts.nTracks ?? TRACK_COUNT;
  const now = "2026-01-01T00:00:00Z";
  // With the zone its route gives it, as the API leaves every comp that has
  // one: a comp without a zone takes it from the next waypoint save, and that
  // rescores its tasks (src/comp-timezone.ts).
  const comp = await env.DB.prepare(
    `INSERT INTO comp (name, creation_date, category, scoring_format, timezone)
     VALUES ('Task Analysis Comp', ?, 'hg', ?, 'Australia/Melbourne')`
  )
    .bind(now, opts.scoringFormat ?? "gap")
    .run();
  const compIdNum = comp.meta.last_row_id;
  await env.DB.prepare(
    `INSERT INTO comp_admin (comp_id, user_id) VALUES (?, 'user-1')`
  )
    .bind(compIdNum)
    .run();

  const task = await env.DB.prepare(
    `INSERT INTO task (comp_id, name, task_date, creation_date, xctsk)
     VALUES (?, 'Task 1', '2026-01-05', ?, ?)`
  )
    .bind(compIdNum, now, opts.xctsk ?? env.SAMPLE_TASK_XCTSK)
    .run();
  const taskIdNum = task.meta.last_row_id;
  await env.DB.prepare(
    `INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'open')`
  )
    .bind(taskIdNum)
    .run();

  const entries = sampleIgcEntries();
  const trackKeys: string[] = [];
  const pilotIdNums: number[] = [];
  for (let i = 0; i < nTracks; i++) {
    const cp = await env.DB.prepare(
      `INSERT INTO comp_pilot (comp_id, registered_pilot_name, pilot_class)
       VALUES (?, ?, 'open')`
    )
      .bind(compIdNum, `FA Pilot ${i + 1}`)
      .run();
    const r2Key = `c/${compIdNum}/t/${taskIdNum}/${cp.meta.last_row_id}.igc`;
    const gz = await compressText(entries[i][1]);
    await env.R2.put(r2Key, gz);
    await env.DB.prepare(
      `INSERT INTO task_track (task_id, comp_pilot_id, igc_filename, uploaded_at, file_size)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(taskIdNum, cp.meta.last_row_id, r2Key, now, gz.byteLength)
      .run();
    trackKeys.push(r2Key);
    pilotIdNums.push(cp.meta.last_row_id);
  }

  const compId = encodeId(env.SQIDS_ALPHABET, compIdNum);
  const taskId = encodeId(env.SQIDS_ALPHABET, taskIdNum);
  return {
    compIdNum,
    taskIdNum,
    compId,
    taskId,
    path: `/api/comp/${compId}/task/${taskId}/analysis`,
    compPath: `/api/comp/${compId}/analysis`,
    refreshPath: `/api/comp/${compId}/task/${taskId}/analysis/refresh`,
    trackKeys,
    pilotIdNums,
  };
}

/** The stored report itself, with the fields only the server reads
 * (`totals`, `pilot_key_by_track_file`) that no route serves. */
async function storedClasses(taskId: number) {
  const body = await decodeTaskAnalysisRow(await getRow(taskId));
  expect(body).not.toBeNull();
  return body!.classes;
}

async function getRow(taskId: number): Promise<TaskAnalysisRow> {
  const row = await readTaskAnalysisRow(env.DB, taskId);
  expect(row).not.toBeNull();
  return row!;
}

/** GET as the comp admin. */
function adminGet(path: string): Promise<Response> {
  return request("GET", path, { user: "user-1" });
}

function conditionalAdminGet(path: string, etag: string): Promise<Response> {
  return SELF.fetch(`https://test${path}`, {
    headers: { "If-None-Match": etag, Cookie: "better-auth.test-user=user-1" },
  });
}

// ---------------------------------------------------------------------------

/**
 * The rename left three `/field-analysis` URLs behind. A tab still running the
 * pre-rename bundle polls them, and on those pages a 404 is terminal — nothing
 * re-fetches it — so they redirect rather than break.
 */
describe("superseded /field-analysis paths", () => {
  test("a GET redirects to the new path, carrying the query string", async () => {
    const t = await seedTask();
    const res = await SELF.fetch(
      `https://test/api/comp/${t.compId}/task/${t.taskId}/field-analysis?class=open`,
      { headers: { Cookie: "better-auth.test-user=user-1" }, redirect: "manual" }
    );
    expect(res.status).toBe(308);
    // `?class=` is the shareable half of these URLs; dropping it would land the
    // reader on a different class than the link they followed.
    expect(res.headers.get("Location")).toBe(
      `/api/comp/${t.compId}/task/${t.taskId}/analysis?class=open`
    );
  });

  test("the comp-level path redirects too", async () => {
    const t = await seedTask();
    const res = await SELF.fetch(`https://test/api/comp/${t.compId}/field-analysis`, {
      headers: { Cookie: "better-auth.test-user=user-1" },
      redirect: "manual",
    });
    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe(`/api/comp/${t.compId}/analysis`);
  });

  test("308 (not 302) so the admin refresh POST stays a POST", async () => {
    const t = await seedTask();
    const res = await SELF.fetch(
      `https://test/api/comp/${t.compId}/task/${t.taskId}/field-analysis/refresh`,
      { method: "POST", headers: { Cookie: "better-auth.test-user=user-1" }, redirect: "manual" }
    );
    // 301/302 would let a client downgrade the POST to GET and silently skip
    // the recompute; 308 forbids that.
    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe(
      `/api/comp/${t.compId}/task/${t.taskId}/analysis/refresh`
    );
  });

  test("following the redirect lands on the real handler", async () => {
    const t = await seedTask();
    const res = await SELF.fetch(
      `https://test/api/comp/${t.compId}/task/${t.taskId}/field-analysis`,
      { headers: { Cookie: "better-auth.test-user=user-1" } }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as ServedAnalysis).pending).toBe(true);
  });
});

describe("task analysis read path", () => {
  test("a cold task returns pending WITHOUT computing on the request path", async () => {
    const t = await seedTask();
    const res = await adminGet(t.path);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const data = (await res.json()) as ServedAnalysis;
    expect(data.pending).toBe(true);
    expect(data.stale).toBe(true);
    expect(data.computed_at).toBeNull();
    expect(data.classes).toEqual([]);
  });

  test("a materialized row serves the report as a HIT with an fa:-prefixed ETag", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    const res = await adminGet(t.path);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("HIT");
    // The fa: prefix keeps this body from ever matching a score ETag — the
    // two share the same state_key because they share the same inputs.
    expect(res.headers.get("ETag")).toMatch(/^"fa:/);

    const data = (await res.json()) as ServedAnalysis;
    expect(data.stale).toBe(false);
    expect(data.pending).toBe(false);
    expect(data.classes).toHaveLength(1);

    const cls = data.classes[0];
    // A race report carries no benchmark: that view is open distance's (v38).
    expect(cls.report.benchmark).toBeUndefined();
    expect(cls.pilot_class).toBe("open");
    expect(cls.report.pilots.length).toBeGreaterThan(0);
    expect(cls.report.basis.pilotCount).toBe(cls.report.pilots.length);
    // Every registered metric family reports, and the separation ranking has
    // something to rank.
    expect(new Set(cls.report.metrics.map((m) => m.family))).toEqual(
      new Set(["day", "climbing", "gliding", "decision", "gaggle", "racecraft"])
    );
    // Cross-task pairing keys are exact comp_pilot ids, not filename guesses.
    // Only the comp aggregate reads them, from the stored report.
    const [storedCls] = await storedClasses(t.taskIdNum);
    for (const key of Object.values(storedCls.pilot_key_by_track_file)) {
      expect(key).toMatch(/^cp:\d+$/);
    }
  });

  test("ranks come from the official scores, and totals match them", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    const faRes = await adminGet(t.path);
    const fa = (await faRes.json()) as ServedAnalysis;
    const scoreRes = await adminGet(
      `/api/comp/${t.compId}/task/${t.taskId}/score`
    );
    const scores = (await scoreRes.json()) as {
      class_scores: Array<{
        pilots: Array<{ comp_pilot_id: string; rank: number; total_score: number }>;
      }>;
    };

    // `fa.classes` (task analysis) and `scores.class_scores` (task score) are
    // different endpoints — only the score one was renamed.
    const cls = fa.classes[0];
    const [storedCls] = await storedClasses(t.taskIdNum);
    const totalByTrackFile = new Map(
      storedCls.totals.map((x) => [x.trackFile, x.totalScore])
    );
    for (const official of scores.class_scores[0].pilots) {
      // Pair by comp_pilot_id → trackFile, never by array index.
      const idx = t.pilotIdNums.findIndex(
        (n) => encodeId(env.SQIDS_ALPHABET, n) === official.comp_pilot_id
      );
      expect(idx).toBeGreaterThanOrEqual(0);
      const trackFile = t.trackKeys[idx];
      const analysed = cls.report.pilots.find((p) => p.trackFile === trackFile);
      if (!analysed) continue; // unreadable track — reported in `excluded`
      expect(analysed.rank).toBe(official.rank);
      expect(totalByTrackFile.get(trackFile)).toBe(official.total_score);
    }
  });

  test("a repeat GET with the served ETag is a 304", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const first = await adminGet(t.path);
    const etag = first.headers.get("ETag")!;
    const second = await conditionalAdminGet(t.path, etag);
    expect(second.status).toBe(304);
  });

  test("a stale body's ETag differs from the fresh one for the same state key", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const fresh = (await adminGet(t.path)).headers.get("ETag")!;

    await env.DB.prepare(
      `UPDATE task_analysis SET inputs_rev = inputs_rev + 1 WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .run();

    const staleRes = await adminGet(t.path);
    const stale = staleRes.headers.get("ETag")!;
    expect(staleRes.headers.get("X-Cache")).toBe("HIT-STALE");
    expect(stale).not.toBe(fresh);
    expect(stale).toContain(":stale");
    const data = (await staleRes.json()) as ServedAnalysis;
    // Stale is still SERVED, not withheld — the whole point of stale-first.
    expect(data.stale).toBe(true);
    expect(data.classes).toHaveLength(1);
  });

  test("an unsupported task stores its reason and serves it instead of retrying forever", async () => {
    const t = await seedTask({ nTracks: 0 });
    const stored = await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    expect(stored.report).toBeNull();
    expect(stored.error).toMatch(/needs tracks/i);

    const res = await adminGet(t.path);
    expect(res.status).toBe(200);
    const data = (await res.json()) as ServedAnalysis;
    expect(data.pending).toBe(false);
    expect(data.error).toMatch(/needs tracks/i);
    expect(data.classes).toEqual([]);
  });

  /**
   * Refused until analysis v33. An open-distance task has no start gate and
   * no goal, so its report measures each pilot from their last departure from
   * the take-off cylinder to their furthest fix, says which kind of report it
   * is, and leaves out the behaviours that need a course.
   */
  test("an open-distance task is analysed, and its report says what it is", async () => {
    const t = await seedTask({
      scoringFormat: "open_distance",
      xctsk: openDistanceXctskFromSample(),
    });
    const stored = await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    expect(stored.error).toBe("");

    const data = (await (await adminGet(t.path)).json()) as ServedAnalysis;
    expect(data.error).toBeNull();
    expect(data.classes).toHaveLength(1);
    const cls = data.classes[0];
    const report = cls.report;
    expect(report.format).toBe("open-distance");

    // How far the field went stands where the goal share does on a race.
    expect(report.basis.goalCount).toBeUndefined();
    expect(report.basis.distance).toBeDefined();
    expect(report.basis.distance!.furthestMeters).toBeGreaterThan(0);
    expect(report.basis.distance!.furthestMeters).toBeGreaterThanOrEqual(
      report.basis.distance!.medianMeters
    );

    // No course, so no race craft and no course-line or start-gate metric:
    // left out, not carried as rows of nothing.
    expect(report.metrics.some((m) => m.family === "racecraft")).toBe(false);
    const ids = report.metrics.map((m) => m.id);
    expect(ids).not.toContain("glide.extra_distance");
    expect(ids).not.toContain("gaggle.departure_winrate");
    // The window-scoped behaviours read the departure-to-furthest window.
    // Low saves are a rate here (v35): a count grows with the hours flown.
    expect(ids).not.toContain("decision.low_saves");
    for (const id of ["glide.speed", "decision.low_save_rate", "climb.selectivity"]) {
      const metric = report.metrics.find((m) => m.id === id)!;
      expect(metric, id).toBeDefined();
      expect(metric.correlation, id).not.toBeNull();
      expect(metric.correlation!.n, id).toBeGreaterThan(0);
    }

    // In race craft's place the format has metrics of its own (v35): the
    // score's two parts, and the behaviours a distance day rewards.
    for (const id of [
      "dist.speed_made_good",
      "dist.time_on_task",
      "dist.launch_time",
      "dist.track_efficiency",
    ]) {
      const metric = report.metrics.find((m) => m.id === id)!;
      expect(metric, id).toBeDefined();
      expect(metric.family, id).toBe("distance");
      expect(metric.correlation, id).not.toBeNull();
    }
    expect(report.metrics.find((m) => m.id === "dist.speed_made_good")!.outcome).toBe(true);

    // Every pilot against the furthest flight (v38): stored with the report,
    // so the page that shows it computes nothing. The benchmark is the pilot
    // ranked first here, and every OTHER analysed pilot has one row.
    const bench = report.benchmark!;
    expect(bench).toBeDefined();
    expect(bench.kind).toBe("furthest");
    expect(report.pilots.find((p) => p.trackFile === bench.trackFile)!.rank).toBe(1);
    expect(bench.whole.meters).toBeGreaterThan(0);
    // The headline distance is the scored one: what the basis calls furthest.
    expect(bench.scoredMeters).toBe(report.basis.distance!.furthestMeters);
    expect(bench.rows.map((r) => r.trackFile).sort()).toEqual(
      report.pilots
        .map((p) => p.trackFile)
        .filter((f) => f !== bench.trackFile)
        .sort()
    );
    for (const row of bench.rows) {
      if (row.reason) continue;
      // The shared stretch ends no further than the benchmark flew, and
      // what the benchmark did after it is never negative.
      expect(row.toMeters!).toBeLessThanOrEqual(bench.whole.meters + 1);
      expect(row.pilot!.seconds).toBeGreaterThan(0);
      expect(row.benchmark!.seconds).toBeGreaterThan(0);
      expect(row.beyond!.meters).toBeGreaterThanOrEqual(0);
    }

    // The official-rank overlay holds for this format too: ranks and totals
    // are the published scores', paired by track file.
    const scores = (await (
      await adminGet(`/api/comp/${t.compId}/task/${t.taskId}/score`)
    ).json()) as {
      scoring_format: string;
      class_scores: Array<{
        pilots: Array<{ comp_pilot_id: string; rank: number; total_score: number }>;
      }>;
    };
    expect(scores.scoring_format).toBe("open_distance");
    const [storedCls] = await storedClasses(t.taskIdNum);
    const totalByTrackFile = new Map(
      storedCls.totals.map((x) => [x.trackFile, x.totalScore])
    );
    let paired = 0;
    for (const official of scores.class_scores[0].pilots) {
      const idx = t.pilotIdNums.findIndex(
        (n) => encodeId(env.SQIDS_ALPHABET, n) === official.comp_pilot_id
      );
      const trackFile = t.trackKeys[idx];
      const analysed = report.pilots.find((p) => p.trackFile === trackFile);
      if (!analysed) continue;
      paired++;
      expect(analysed.rank).toBe(official.rank);
      expect(totalByTrackFile.get(trackFile)).toBe(official.total_score);
    }
    expect(paired).toBe(report.basis.pilotCount);
    expect(paired).toBeGreaterThan(1);

    // The comp analysis collects it like any other task: before v33 every
    // task of an open-distance comp was a refusal, and the page had nothing.
    const comp = (await (await adminGet(t.compPath)).json()) as {
      task_labels: string[];
      pending_task_count: number;
      classes: Array<{
        aggregate: {
          format?: string;
          pilots: Array<{ key: string }>;
          metrics: Array<{ id: string; family: string; perTaskRho: (number | null)[] }>;
        };
      }>;
    };
    expect(comp.task_labels).toEqual(["T1"]);
    expect(comp.pending_task_count).toBe(0);
    expect(comp.classes).toHaveLength(1);
    const agg = comp.classes[0].aggregate;
    expect(agg.pilots.length).toBe(report.basis.pilotCount);
    expect(agg.metrics.map((m) => m.id)).toEqual(ids);
    expect(agg.metrics.some((m) => m.family === "racecraft")).toBe(false);
    // Every task is open distance, so the aggregate says so and the page
    // can show its totals as distance.
    expect(agg.format).toBe("open-distance");
  });

  test("a task with no route is 422", async () => {
    const t = await seedTask({ nTracks: 0 });
    await env.DB.prepare(`UPDATE task SET xctsk = NULL WHERE task_id = ?`)
      .bind(t.taskIdNum)
      .run();
    const res = await adminGet(t.path);
    expect(res.status).toBe(422);
  });
});

describe("task analysis visibility (public; test comps admin-only)", () => {
  test("anyone can read a public (non-test) comp's task analysis", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    // Anonymous and a signed-in non-admin both get the report now.
    expect((await request("GET", t.path)).status).toBe(200);
    expect((await request("GET", t.path, { user: "user-3" })).status).toBe(200);
    expect((await request("GET", t.compPath)).status).toBe(200);
  });

  test("a hidden `test` comp stays admin-only — 404 for others, not 403", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    await env.DB.prepare(`UPDATE comp SET test = 1 WHERE comp_id = ?`)
      .bind(t.compIdNum)
      .run();

    expect((await request("GET", t.path)).status).toBe(404);
    expect((await request("GET", t.path, { user: "user-3" })).status).toBe(404);
    expect((await request("GET", t.compPath)).status).toBe(404);

    // The comp admin and a super-admin still get it.
    expect((await adminGet(t.path)).status).toBe(200);
    expect(
      (await request("GET", t.path, { user: "user-super" })).status
    ).toBe(200);
  });

  test("the comp admin and a super-admin both get the report", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    expect((await adminGet(t.path)).status).toBe(200);
    expect(
      (await request("GET", t.path, { user: "user-super" })).status
    ).toBe(200);
  });
});

describe("task analysis cache headers", () => {
  test("an anonymous reader may store it but revalidates every time", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    const res = await request("GET", t.path);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");

    // A signed-in viewer is never shared-cached (names every pilot).
    expect((await adminGet(t.path)).headers.get("Cache-Control")).toBe(
      "private, no-store"
    );
  });

  test("a long-stable report still revalidates every time", async () => {
    // Until 2026-12 a report stable for 40 days was cacheable for about as
    // long, so a late correction went unseen in browsers holding it.
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const old = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE task_analysis SET computed_at = ? WHERE task_id = ?`
    )
      .bind(old, t.taskIdNum)
      .run();

    const res = await request("GET", t.path);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
  });
});

/**
 * The thermal shapes are three quarters of a stored report, and only the
 * Thermals section, the thermal map and the 3D replay draw them, so they are
 * served from their own route (task-analysis-slices.ts). Both routes read the
 * same row through the same gate and carry the same headers.
 */
describe("the thermal shapes route", () => {
  interface ServedThermals {
    computed_at: string;
    stale: boolean;
    pending: boolean;
    error: string | null;
    classes: Array<{
      pilot_class: string;
      pilot_count: number;
      thermals: { shapes: Array<{ id: number }>; totalShapeCount: number } | null;
    }>;
  }
  const thermalsPath = (t: SeededTask, compId = t.compId) =>
    `/api/comp/${compId}/task/${t.taskId}/analysis/thermals`;

  test("the main report carries no shapes, and the thermals route carries them all", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const [stored] = await storedClasses(t.taskIdNum);
    const storedThermals = stored.report.thermals!;
    expect(storedThermals).toBeDefined();

    const main = (await (await adminGet(t.path)).json()) as {
      classes: Array<Record<string, unknown> & {
        report: { thermals?: { shapes: unknown[]; shapeCount: number; totalShapeCount: number } };
      }>;
    };
    const mainCls = main.classes[0];
    // Read only by the server's comp aggregate, from the stored report.
    expect(mainCls).not.toHaveProperty("totals");
    expect(mainCls).not.toHaveProperty("pilot_key_by_track_file");
    // An empty array, not an absent one: a client deployed before this
    // change reads `thermals.shapes.length` without a guard.
    expect(mainCls.report.thermals!.shapes).toEqual([]);
    expect(mainCls.report.thermals!.shapeCount).toBe(storedThermals.shapes.length);
    expect(mainCls.report.thermals!.totalShapeCount).toBe(storedThermals.totalShapeCount);

    const res = await adminGet(thermalsPath(t));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("HIT");
    const data = (await res.json()) as ServedThermals;
    expect(data.pending).toBe(false);
    expect(data.stale).toBe(false);
    expect(data.error).toBeNull();
    expect(data.classes).toHaveLength(1);
    expect(data.classes[0].pilot_class).toBe("open");
    expect(data.classes[0].pilot_count).toBe(stored.report.pilots.length);
    expect(data.classes[0].thermals).toEqual(storedThermals);
    // Nothing else of the report rides along.
    expect(data.classes[0]).not.toHaveProperty("report");
  });

  test("a cold task is pending on this route too, and schedules the compute", async () => {
    const t = await seedTask();
    const res = await request("GET", thermalsPath(t));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    const data = (await res.json()) as ServedThermals;
    expect(data.pending).toBe(true);
    expect(data.classes).toEqual([]);
  });

  test("its ETag is its own, a repeat GET with it is a 304, and a stale body's differs", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const mainEtag = (await adminGet(t.path)).headers.get("ETag")!;
    const first = await adminGet(thermalsPath(t));
    const etag = first.headers.get("ETag")!;
    expect(etag).toMatch(/^"fa:.*:thermals"$/);
    expect(etag).not.toBe(mainEtag);
    expect((await conditionalAdminGet(thermalsPath(t), etag)).status).toBe(304);

    await env.DB.prepare(
      `UPDATE task_analysis SET inputs_rev = inputs_rev + 1 WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .run();
    const staleRes = await adminGet(thermalsPath(t));
    expect(staleRes.headers.get("X-Cache")).toBe("HIT-STALE");
    expect(staleRes.headers.get("ETag")).toContain(":stale");
    expect((await conditionalAdminGet(thermalsPath(t), etag)).status).toBe(200);
    expect(((await staleRes.json()) as ServedThermals).stale).toBe(true);
  });

  test("the same Cache-Control as the main report", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    expect((await request("GET", thermalsPath(t))).headers.get("Cache-Control")).toBe(
      "public, max-age=0, must-revalidate"
    );
    expect((await adminGet(thermalsPath(t))).headers.get("Cache-Control")).toBe(
      "private, no-store"
    );
  });

  test("a hidden comp's shapes are for its admins and its share link only", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const shareKey = "k3y9share2ab";
    await env.DB.prepare(`UPDATE comp SET test = 1, share_key = ? WHERE comp_id = ?`)
      .bind(shareKey, t.compIdNum)
      .run();

    expect((await request("GET", thermalsPath(t))).status).toBe(404);
    expect((await request("GET", thermalsPath(t), { user: "user-3" })).status).toBe(404);
    expect((await adminGet(thermalsPath(t))).status).toBe(200);
    const keyed = await request("GET", thermalsPath(t, `${t.compId}_${shareKey}`));
    expect(keyed.status).toBe(200);
    // A keyed response is never shared-cached (sqidsMiddleware).
    expect(keyed.headers.get("Cache-Control")).toMatch(/^private/);
    // A wrong key opens nothing.
    expect(
      (await request("GET", thermalsPath(t, `${t.compId}_aaaaaaaaaaaa`))).status
    ).toBe(404);
  });

  test("a task with no route is 422, as on the main report", async () => {
    const t = await seedTask({ nTracks: 0 });
    await env.DB.prepare(`UPDATE task SET xctsk = NULL WHERE task_id = ?`)
      .bind(t.taskIdNum)
      .run();
    expect((await request("GET", thermalsPath(t))).status).toBe(422);
  });
});

/**
 * Every pilot's climbs after the start, for the report card's comparison with
 * the leader: a third part of the same stored row (task-analysis-slices.ts).
 */
describe("the climbs route", () => {
  interface ServedClimbs {
    stale: boolean;
    pending: boolean;
    classes: Array<{
      pilot_class: string;
      pilots: Array<{
        comp_pilot_id: string;
        start_ms: number;
        climbs: Array<{ fromMs: number; toMs: number; gainMeters: number; climbRate: number }> | null;
        fix_interval_seconds: number | null;
      }> | null;
    }>;
  }
  const climbsPath = (t: SeededTask, compId = t.compId) =>
    `/api/comp/${compId}/task/${t.taskId}/analysis/climbs`;

  test("carries each pilot's climbs under their public id, and the main report carries none", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const [stored] = await storedClasses(t.taskIdNum);
    const storedPilots = stored.report.climbs!.pilots;
    expect(storedPilots.length).toBeGreaterThan(0);

    const main = (await (await adminGet(t.path)).json()) as {
      classes: Array<{ report: Record<string, unknown> }>;
    };
    expect(main.classes[0].report).not.toHaveProperty("climbs");

    const res = await adminGet(climbsPath(t));
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toMatch(/^"fa:.*:climbs"$/);
    const data = (await res.json()) as ServedClimbs;
    expect(data.pending).toBe(false);
    expect(data.classes).toHaveLength(1);
    expect(data.classes[0]).not.toHaveProperty("report");
    const pilots = data.classes[0].pilots!;
    expect(pilots.map((p) => p.climbs)).toEqual(storedPilots.map((p) => p.climbs));

    // The ids are the ones the score names the same pilots by.
    const score = (await (
      await adminGet(`/api/comp/${t.compId}/task/${t.taskId}/score`)
    ).json()) as { class_scores: Array<{ pilots: Array<{ comp_pilot_id: string }> }> };
    const scoredIds = score.class_scores.flatMap((c) => c.pilots.map((p) => p.comp_pilot_id));
    for (const p of pilots) expect(scoredIds).toContain(p.comp_pilot_id);
    // The row names no track file.
    expect(JSON.stringify(data)).not.toContain(".igc");
  });

  test("a report stored before climbs existed says so with null, not with none", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const body = { classes: await storedClasses(t.taskIdNum) } as unknown as Parameters<
      typeof climbsReport
    >[0];
    delete body.classes[0].report.climbs;
    expect(climbsReport(body, env.SQIDS_ALPHABET).classes[0].pilots).toBeNull();
  });

  test("a cold task is pending, and a hidden comp's climbs are for its admins only", async () => {
    const t = await seedTask();
    const cold = (await (await request("GET", climbsPath(t))).json()) as ServedClimbs;
    expect(cold.pending).toBe(true);
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    await env.DB.prepare(`UPDATE comp SET test = 1 WHERE comp_id = ?`).bind(t.compIdNum).run();
    expect((await request("GET", climbsPath(t))).status).toBe(404);
    expect((await adminGet(climbsPath(t))).status).toBe(200);
  });
});

describe("task analysis revalidation", () => {
  /**
   * REGRESSION: revalidation takes its lease with an UPDATE, which changes
   * nothing when the task has no row — and nothing else creates one, because
   * task analysis never computes on the request path. Without
   * ensureTaskAnalysisRow every never-mutated task stayed "pending" forever.
   * Caught by driving the real app, not by the tests that pre-seed a row.
   */
  test("a task that has never had a row still gets one computed", async () => {
    const t = await seedTask();
    expect(await readTaskAnalysisRow(env.DB, t.taskIdNum)).toBeNull();

    await revalidateTaskAnalysis(env, t.taskIdNum);

    const row = await getRow(t.taskIdNum);
    expect(fieldRowHasResult(row)).toBe(true);
    expect(isFieldRowStale(row)).toBe(false);
  });

  test("a cold GET schedules work that actually converges to a report", async () => {
    const t = await seedTask();
    const first = await adminGet(t.path);
    expect(((await first.json()) as ServedAnalysis).pending).toBe(true);

    // Drain the scheduled revalidation, then the next read must be a HIT.
    for (let i = 0; i < 30; i++) {
      const row = await readTaskAnalysisRow(env.DB, t.taskIdNum);
      if (row && fieldRowHasResult(row)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const res = await adminGet(t.path);
    const data = (await res.json()) as ServedAnalysis;
    expect(data.pending).toBe(false);
    expect(data.classes.length).toBeGreaterThan(0);
  });

  test("revalidation recomputes a stale row and clears its lock", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    await env.DB.prepare(
      `UPDATE task_analysis SET inputs_rev = inputs_rev + 1 WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .run();
    expect(isFieldRowStale(await getRow(t.taskIdNum))).toBe(true);

    await revalidateTaskAnalysis(env, t.taskIdNum);

    const row = await getRow(t.taskIdNum);
    expect(isFieldRowStale(row)).toBe(false);
    expect(row.revalidating_until).toBe("");
    expect(row.compute_ms).toBeGreaterThan(0);
  });

  test("a live lease makes a concurrent revalidation a no-op", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const before = await getRow(t.taskIdNum);

    await env.DB.prepare(
      `UPDATE task_analysis
       SET inputs_rev = inputs_rev + 1, revalidating_until = ?
       WHERE task_id = ?`
    )
      .bind(
        new Date(Date.now() + FIELD_REVALIDATION_LEASE_MS).toISOString(),
        t.taskIdNum
      )
      .run();

    await revalidateTaskAnalysis(env, t.taskIdNum);

    // Locked out: the blob is untouched and the row is still stale.
    const after = await getRow(t.taskIdNum);
    expect(after.computed_at).toBe(before.computed_at);
    expect(isFieldRowStale(after)).toBe(true);
  });

  test("a stale writer cannot regress a newer report", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 5);
    const newer = await getRow(t.taskIdNum);

    // A slow writer that lost the lease race finishing with an older rev.
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 2);

    const after = await getRow(t.taskIdNum);
    expect(after.computed_rev).toBe(newer.computed_rev);
    expect(after.computed_at).toBe(newer.computed_at);
  });

  test("a metric-version roll makes every stored row stale with no migration", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    expect(isFieldRowStale(await getRow(t.taskIdNum))).toBe(false);

    await env.DB.prepare(
      `UPDATE task_analysis SET analysis_version = analysis_version + 1
       WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .run();

    expect(isFieldRowStale(await getRow(t.taskIdNum))).toBe(true);
  });
});

describe("task analysis invalidation is shared with scores", () => {
  /**
   * THE INVARIANT BEHIND THE SINGLE-BUMP DESIGN. bumpScoreInputs() bumps both
   * derived tables in one batch, which is what keeps the 28 score-affecting
   * mutation sites from ever having to know this table exists. If someone
   * re-splits that bump, this test fails.
   */
  test("an IGC upload through the real route marks the task analysis stale", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const before = await getRow(t.taskIdNum);
    expect(isFieldRowStale(before)).toBe(false);

    // The upload route takes gzipped IGC and registers the uploading account
    // as a pilot. AS_NEW_PILOT because the seeded task already has unclaimed
    // registrations, and the route now refuses to guess whether user-1 is one
    // of them rather than silently making a duplicate.
    const entries = sampleIgcEntries();
    const res = await uploadRequest(
      `/api/comp/${t.compId}/task/${t.taskId}/igc`,
      await compressText(entries[TRACK_COUNT][1]),
      { user: "user-1", headers: AS_NEW_PILOT }
    );
    expect(res.status).toBeLessThan(300);

    const after = await getRow(t.taskIdNum);
    expect(after.inputs_rev).toBeGreaterThan(before.inputs_rev);
    expect(isFieldRowStale(after)).toBe(true);
  });

  test("the explicit refresh action bumps only the analysis, not the scores", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const faBefore = await getRow(t.taskIdNum);
    const scoreBefore = await env.DB.prepare(
      `SELECT inputs_rev FROM task_scores WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .first<{ inputs_rev: number }>();

    const res = await request("POST", t.refreshPath, { user: "user-1" });
    expect(res.status).toBe(200);

    const faAfter = await getRow(t.taskIdNum);
    expect(faAfter.inputs_rev).toBeGreaterThan(faBefore.inputs_rev);

    const scoreAfter = await env.DB.prepare(
      `SELECT inputs_rev FROM task_scores WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .first<{ inputs_rev: number }>();
    expect(scoreAfter?.inputs_rev ?? 0).toBe(scoreBefore?.inputs_rev ?? 0);
  });

  /**
   * Analysis v39. An open-distance report names each thermal against the
   * comp's waypoints, so on those comps the waypoint set is an input to the
   * stored analysis (and never to a score). A race reads no waypoints.
   */
  test("an open-distance comp's waypoints name its thermals, and a change to them marks the analysis stale", async () => {
    type Place =
      | { kind: "at" | "near" | "off"; turnpoint: string }
      | { kind: "between"; from: string; to: string };
    const places = async (path: string): Promise<Place[]> => {
      const data = (await (await adminGet(`${path}/thermals`)).json()) as {
        classes: Array<{ thermals: { shapes: Array<{ place?: Place }> } | null }>;
      };
      return (data.classes[0].thermals?.shapes ?? []).flatMap((s) =>
        s.place ? [s.place] : []
      );
    };

    const t = await seedTask({
      scoringFormat: "open_distance",
      xctsk: openDistanceXctskFromSample(),
    });
    expect((await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0)).error).toBe("");

    // No waypoints yet: every thermal is named against the take-off.
    const launch = (
      JSON.parse(env.SAMPLE_TASK_XCTSK) as {
        turnpoints: Array<{ waypoint: { name: string; lat: number; lon: number } }>;
      }
    ).turnpoints[0].waypoint;
    const before = await places(t.path);
    expect(before.length).toBeGreaterThan(0);
    for (const p of before) {
      expect(p.kind).not.toBe("between");
      if (p.kind !== "between") expect(p.turnpoint).toBe(launch.name);
    }
    // The sample field leaves the 400 m cylinder, so some thermal is outside it.
    expect(before.some((p) => p.kind !== "at")).toBe(true);

    // The organiser saves a waypoint set. One point, at the launch, under a
    // name of its own: the nearest waypoint to every thermal.
    const rowBefore = await getRow(t.taskIdNum);
    const scoreBefore = await env.DB.prepare(
      `SELECT inputs_rev FROM task_scores WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .first<{ inputs_rev: number }>();
    const put = await request("PUT", `/api/comp/${t.compId}/waypoints`, {
      user: "user-1",
      body: {
        waypoints: [
          {
            code: "PADDOCK",
            name: "Launch Paddock",
            latitude: launch.lat,
            longitude: launch.lon,
            radius: 400,
          },
        ],
      },
    });
    expect(put.status).toBe(200);

    // The analysis is stale; the scores are not.
    const rowAfter = await getRow(t.taskIdNum);
    expect(rowAfter.inputs_rev).toBeGreaterThan(rowBefore.inputs_rev);
    const scoreAfter = await env.DB.prepare(
      `SELECT inputs_rev FROM task_scores WHERE task_id = ?`
    )
      .bind(t.taskIdNum)
      .first<{ inputs_rev: number }>();
    expect(scoreAfter?.inputs_rev ?? 0).toBe(scoreBefore?.inputs_rev ?? 0);

    expect(
      (await computeAndStoreTaskAnalysis(env, t.taskIdNum, rowAfter.inputs_rev)).error
    ).toBe("");
    const after = await places(t.path);
    expect(after).toHaveLength(before.length);
    for (const [i, p] of after.entries()) {
      if (before[i].kind === "at") expect(p.kind).toBe("at");
      expect(p.kind).not.toBe("between");
      if (p.kind === "between") continue;
      // Inside the take-off cylinder it is still the take-off. Outside, it
      // is the waypoint.
      expect(p.turnpoint).toBe(p.kind === "at" ? launch.name : "Launch Paddock");
    }
    expect(after.some((p) => p.kind !== "at")).toBe(true);
  });

  test("a race comp's waypoints are no input to its analysis", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    const before = await getRow(t.taskIdNum);
    const put = await request("PUT", `/api/comp/${t.compId}/waypoints`, {
      user: "user-1",
      body: {
        waypoints: [
          { code: "TOWN", name: "Town", latitude: -36.2, longitude: 147.9, radius: 400 },
        ],
      },
    });
    expect(put.status).toBe(200);
    expect((await getRow(t.taskIdNum)).inputs_rev).toBe(before.inputs_rev);
  });

  test("a non-admin cannot trigger a refresh", async () => {
    const t = await seedTask();
    const res = await request("POST", t.refreshPath, { user: "user-3" });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe("comp-level aggregate", () => {
  test("a stale-but-served task is NOT counted pending, and a stale refusal IS", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    // Second task: a refusal row (no tracks), then its inputs move — the
    // "tracks arrived after the refusal" shape that must be rescheduled and
    // reported pending, not silently dropped from the comp page forever.
    const second = await env.DB.prepare(
      `INSERT INTO task (comp_id, name, task_date, creation_date, xctsk)
       VALUES (?, 'Task 2', '2026-01-05', '2026-01-01T00:00:00Z', ?)`
    )
      .bind(t.compIdNum, env.SAMPLE_TASK_XCTSK)
      .run();
    const secondId = second.meta.last_row_id;
    await env.DB.prepare(
      `INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'open')`
    )
      .bind(secondId)
      .run();
    const refusal = await computeAndStoreTaskAnalysis(env, secondId, 0);
    expect(refusal.error).toMatch(/needs tracks/i);

    // Mark BOTH stale (as any scoring-input mutation would).
    await env.DB.prepare(
      `UPDATE task_analysis SET inputs_rev = inputs_rev + 1`
    ).run();

    const res = await adminGet(t.compPath);
    const data = (await res.json()) as {
      stale: boolean;
      pending_task_count: number;
      task_labels: string[];
    };
    // The served-but-stale first task is in the aggregate — pending would
    // falsely tell the admin it was "left out of the figures below".
    expect(data.task_labels).toEqual(["T1"]);
    expect(data.stale).toBe(true);
    // The stale REFUSAL is genuinely absent, so it IS pending (and got
    // rescheduled — pre-fix it was skipped entirely and vanished forever).
    expect(data.pending_task_count).toBe(1);
  });

  test("a real compute failure lands in the error column instead of pending forever", async () => {
    const t = await seedTask();
    // Delete every track object from R2 but keep the D1 rows: fetchIgcFixes
    // returns null for all of them, which surfaces as an Unsupported "no
    // analysable tracks" refusal — stored, not thrown, so the row is fresh
    // with an explanation rather than an invisible retry loop.
    const listed = await env.R2.list();
    await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));

    const stored = await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);
    expect(stored.report).toBeNull();
    expect(stored.error).not.toBe("");

    const res = await adminGet(t.path);
    const data = (await res.json()) as ServedAnalysis;
    expect(data.pending).toBe(false);
    expect(data.error).not.toBeNull();
  });

  test("aggregates the stored task reports and reports pending tasks", async () => {
    const t = await seedTask();

    // A second task in the same comp, left cold on purpose.
    const second = await env.DB.prepare(
      `INSERT INTO task (comp_id, name, task_date, creation_date, xctsk)
       VALUES (?, 'Task 2', '2026-01-05', '2026-01-01T00:00:00Z', ?)`
    )
      .bind(t.compIdNum, env.SAMPLE_TASK_XCTSK)
      .run();
    await env.DB.prepare(
      `INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'open')`
    )
      .bind(second.meta.last_row_id)
      .run();

    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    const res = await adminGet(t.compPath);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      task_labels: string[];
      tasks: Array<{ task_id: string }>;
      classes: Array<{
        pilot_class: string;
        tasks: Array<{ task_id: string; pilot_count: number }>;
        aggregate: {
          taskLabels: string[];
          pilots: Array<{ key: string; rank: number }>;
          metrics: Array<{ id: string; perTaskRho: (number | null)[] }>;
        };
      }>;
      pending_task_count: number;
      total_task_count: number;
    };

    expect(data.task_labels).toEqual(["T1"]);
    expect(data.total_task_count).toBe(2);
    expect(data.pending_task_count).toBe(1);
    expect(data.classes).toHaveLength(1);

    const agg = data.classes[0].aggregate;
    expect(agg.taskLabels).toEqual(["T1"]);
    expect(agg.pilots.length).toBeGreaterThan(0);
    // The class names its own tasks, parallel to its labels, so the page can
    // link a reader to their class's task analysis and no other.
    expect(data.classes[0].tasks).toEqual([
      { task_id: data.tasks[0].task_id, pilot_count: expect.any(Number) },
    ]);
    expect(data.classes[0].tasks[0].pilot_count).toBeGreaterThan(0);
    expect(agg.pilots[0].key).toMatch(/^cp:\d+$/);
    expect(agg.metrics.length).toBeGreaterThan(0);
    for (const m of agg.metrics) {
      expect(m.perTaskRho).toHaveLength(1);
    }
  });

  test("comp ρ is measured against the official comp ranking once every task is scored (review 5.1)", async () => {
    const t = await seedTask();
    await computeAndStoreTaskAnalysis(env, t.taskIdNum, 0);

    type Agg = {
      classes: Array<{
        aggregate: {
          rankBasis: string;
          pilots: Array<{ key: string; rank: number; totalScore: number }>;
        };
      }>;
    };

    // No stored task score yet: the aggregate ranks on its own analysed
    // totals and says so.
    const before = (await (await adminGet(t.compPath)).json()) as Agg;
    expect(before.classes[0].aggregate.rankBasis).toBe("analysed-task-totals");
    const etagBefore = (await adminGet(t.compPath)).headers.get("ETag");

    await computeAndStoreTaskScore(env, t.taskIdNum, 0);
    const res = await adminGet(t.compPath);
    // The ranking it is measured against changed, so the ETag must too.
    expect(res.headers.get("ETag")).not.toBe(etagBefore);
    const after = (await res.json()) as Agg;
    const agg = after.classes[0].aggregate;
    expect(agg.rankBasis).toBe("official");

    // Same ranks as the published comp standings.
    const scores = (await (
      await adminGet(`/api/comp/${encodeId(env.SQIDS_ALPHABET, t.compIdNum)}/scores`)
    ).json()) as {
      class_scores: Array<{
        pilots: Array<{ comp_pilot_id: string; rank: number }>;
      }>;
    };
    const official = new Map(
      scores.class_scores[0].pilots.map((p) => [p.comp_pilot_id, p.rank])
    );
    expect(agg.pilots.length).toBeGreaterThan(0);
    for (const p of agg.pilots) {
      const id = Number(p.key.slice(3));
      expect(official.get(encodeId(env.SQIDS_ALPHABET, id))).toBe(p.rank);
    }
  });
});
