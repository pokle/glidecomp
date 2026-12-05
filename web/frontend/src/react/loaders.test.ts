import { describe, it, expect } from "vitest";
import {
  loadCompetitions,
  loadCompDetail,
  loadCompWaypoints,
  loadTaskDetail,
  loadPilotScoreDetail,
  loadCompPilotScores,
  NotFoundError,
  type FetchFn,
} from "./loaders";

/**
 * A fake FetchFn backed by a path → {status, body, etag} table. Records the
 * paths requested so tests can assert the loader hit the right endpoints.
 */
function fakeFetch(
  table: Record<string, { status?: number; body?: unknown; etag?: string }>
): { fetch: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchFn = (path) => {
    calls.push(path);
    const entry = table[path];
    if (!entry) return Promise.resolve(new Response("not mapped", { status: 500 }));
    const headers = new Headers();
    if (entry.etag) headers.set("ETag", entry.etag);
    const status = entry.status ?? 200;
    const body = status === 200 && entry.body !== undefined ? JSON.stringify(entry.body) : "";
    return Promise.resolve(new Response(body, { status, headers }));
  };
  return { fetch, calls };
}

describe("loadCompetitions", () => {
  it("GETs /api/comp and returns the comps", async () => {
    const { fetch, calls } = fakeFetch({
      "/api/comp": { body: { comps: [{ comp_id: "a", name: "Alpha" }] } },
    });
    const data = await loadCompetitions(fetch);
    expect(calls).toEqual(["/api/comp"]);
    expect(data.comps[0].name).toBe("Alpha");
  });
});

describe("loadCompPilotScores", () => {
  const comp = { comp_id: "abc", name: "Corryong", timezone: "Australia/Melbourne", tasks: [] };
  const scores = {
    comp_id: "abc",
    tasks: [],
    class_scores: [
      { pilot_class: "open", pilots: [{ comp_pilot_id: "pq", pilot_name: "Jon", rank: 1, total_score: 1000, tasks: [] }] },
    ],
    computed_at: null,
    stale: false,
  };

  it("returns the scores page's data for a pilot the standings name", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: comp },
      "/api/comp/abc/scores": { body: scores, etag: 'W/"v1"' },
    });
    const data = await loadCompPilotScores(fetch, "abc", "pq");
    expect(data.scores?.class_scores[0].pilots[0].pilot_name).toBe("Jon");
    expect(data.scoresEtag).toBe('W/"v1"');
  });

  it("404s a pilot the standings do not name", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: comp },
      "/api/comp/abc/scores": { body: scores },
    });
    await expect(loadCompPilotScores(fetch, "abc", "zz")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("renders without the standings when they are unavailable, rather than 404", async () => {
    // A blip in /scores is not "no such pilot" (issue #481): the page fetches
    // the standings itself and decides then.
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: comp },
      "/api/comp/abc/scores": { status: 503 },
    });
    const data = await loadCompPilotScores(fetch, "abc", "zz");
    expect(data.scores).toBeNull();
  });
});

describe("loadCompDetail", () => {
  it("fetches comp + scores in parallel and computes today", async () => {
    const { fetch, calls } = fakeFetch({
      "/api/comp/abc": {
        body: { comp_id: "abc", name: "Corryong", timezone: "Australia/Melbourne", tasks: [] },
      },
      "/api/comp/abc/scores": {
        body: { comp_id: "abc", tasks: [], class_scores: [], computed_at: null, stale: false },
        etag: 'W/"v1"',
      },
    });
    const data = await loadCompDetail(fetch, "abc");
    expect(calls).toContain("/api/comp/abc");
    expect(calls).toContain("/api/comp/abc/scores");
    expect(data.comp.name).toBe("Corryong");
    expect(data.scores).not.toBeNull();
    expect(data.scoresEtag).toBe('W/"v1"');
    // "today" is a bare YYYY-MM-DD string.
    expect(data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("tolerates unavailable scores (null), still returns the comp", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: { comp_id: "abc", name: "Corryong", timezone: null, tasks: [] } },
      "/api/comp/abc/scores": { status: 503 },
    });
    const data = await loadCompDetail(fetch, "abc");
    expect(data.comp.name).toBe("Corryong");
    expect(data.scores).toBeNull();
    expect(data.scoresEtag).toBeNull();
  });

  it("throws NotFoundError when the comp is 404 (missing / hidden test comp)", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { status: 404 },
      "/api/comp/abc/scores": { status: 404 },
    });
    await expect(loadCompDetail(fetch, "abc")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("throws NotFoundError when the comp id is invalid (API 400)", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/zzz": { status: 400 },
      "/api/comp/zzz/scores": { status: 400 },
    });
    await expect(loadCompDetail(fetch, "zzz")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("loadCompWaypoints", () => {
  it("fetches comp + waypoints in parallel", async () => {
    const wp = { code: "A01", name: "Launch", latitude: -36.1, longitude: 147.9, altitude: 1050, radius: 400 };
    const { fetch, calls } = fakeFetch({
      "/api/comp/abc": { body: { comp_id: "abc", name: "Corryong", is_admin: false } },
      "/api/comp/abc/waypoints": { body: { waypoints: [wp], updated_at: "2026-01-01T00:00:00Z" } },
    });
    const data = await loadCompWaypoints(fetch, "abc");
    expect(calls).toContain("/api/comp/abc");
    expect(calls).toContain("/api/comp/abc/waypoints");
    expect(data.comp.name).toBe("Corryong");
    expect(data.waypoints).toEqual([wp]);
  });

  it("tolerates a failed waypoints fetch (empty set), still returns the comp", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: { comp_id: "abc", name: "Corryong" } },
      "/api/comp/abc/waypoints": { status: 503 },
    });
    const data = await loadCompWaypoints(fetch, "abc");
    expect(data.comp.name).toBe("Corryong");
    expect(data.waypoints).toEqual([]);
  });

  it("throws NotFoundError when the comp is 404 (missing / hidden test comp)", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { status: 404 },
      "/api/comp/abc/waypoints": { body: { waypoints: [] } },
    });
    await expect(loadCompWaypoints(fetch, "abc")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("loadTaskDetail", () => {
  it("returns task + comp + score; task drives the 404", async () => {
    const { fetch, calls } = fakeFetch({
      "/api/comp/abc/task/t1": { body: { task_id: "t1", name: "Task 1" } },
      "/api/comp/abc": { body: { comp_id: "abc", name: "Corryong" } },
      "/api/comp/abc/task/t1/score": { body: { task_id: "t1", classes: [] } },
    });
    const data = await loadTaskDetail(fetch, "abc", "t1");
    expect(calls).toContain("/api/comp/abc/task/t1");
    expect(data.task.name).toBe("Task 1");
    expect(data.comp?.name).toBe("Corryong");
    expect(data.score).not.toBeNull();
  });

  it("asks for the waypoints of an open-distance comp, and of no other", async () => {
    const wp = { code: "SEALAK", name: "Sea Lake", latitude: -35.5, longitude: 142.85 };
    const table = (scoring_format: string) => ({
      "/api/comp/abc/task/t1": { body: { task_id: "t1", name: "Task 1" } },
      "/api/comp/abc": { body: { comp_id: "abc", name: "Big Chip", scoring_format } },
      "/api/comp/abc/task/t1/score": { body: { task_id: "t1", classes: [] } },
      "/api/comp/abc/waypoints": { body: { waypoints: [wp] } },
    });
    const open = fakeFetch(table("open_distance"));
    expect((await loadTaskDetail(open.fetch, "abc", "t1")).waypoints).toEqual([wp]);

    const gap = fakeFetch(table("gap"));
    expect((await loadTaskDetail(gap.fetch, "abc", "t1")).waypoints).toBeUndefined();
    expect(gap.calls).not.toContain("/api/comp/abc/waypoints");
  });

  it("renders an open-distance task without its waypoints when that fetch fails", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc/task/t1": { body: { task_id: "t1", name: "Task 1" } },
      "/api/comp/abc": { body: { comp_id: "abc", scoring_format: "open_distance" } },
      "/api/comp/abc/task/t1/score": { status: 503 },
      "/api/comp/abc/waypoints": { status: 503 },
    });
    const data = await loadTaskDetail(fetch, "abc", "t1");
    expect(data.waypoints).toEqual([]);
    expect(data.task.name).toBe("Task 1");
  });

  it("throws NotFoundError when the task is missing", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc/task/t1": { status: 404 },
      "/api/comp/abc": { body: { name: "Corryong" } },
      "/api/comp/abc/task/t1/score": { status: 404 },
    });
    await expect(loadTaskDetail(fetch, "abc", "t1")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("loadPilotScoreDetail", () => {
  it("fetches comp + task + score + analysis", async () => {
    const { fetch, calls } = fakeFetch({
      "/api/comp/abc": { body: { comp_id: "abc", name: "Corryong" } },
      "/api/comp/abc/task/t1": { body: { task_id: "t1", name: "Task 1" } },
      "/api/comp/abc/task/t1/score": { body: { task_id: "t1", classes: [] } },
      "/api/comp/abc/task/t1/pilot/p1/analysis": { body: { comp_pilot_id: "p1" } },
    });
    const data = await loadPilotScoreDetail(fetch, "abc", "t1", "p1");
    expect(calls).toContain("/api/comp/abc/task/t1/pilot/p1/analysis");
    expect(data.analysis.comp_pilot_id).toBe("p1");
  });

  it("throws NotFoundError when the analysis is 404", async () => {
    const { fetch } = fakeFetch({
      "/api/comp/abc": { body: { name: "Corryong" } },
      "/api/comp/abc/task/t1": { body: { name: "Task 1" } },
      "/api/comp/abc/task/t1/score": { body: { classes: [] } },
      "/api/comp/abc/task/t1/pilot/p1/analysis": { status: 404 },
    });
    await expect(loadPilotScoreDetail(fetch, "abc", "t1", "p1")).rejects.toBeInstanceOf(
      NotFoundError
    );
  });
});
