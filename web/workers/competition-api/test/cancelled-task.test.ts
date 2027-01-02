/**
 * Cancelled tasks (migration 0052, pokle/glidecomp#1046): the day was called off after
 * the task was set. The task stays in the list with its route and its tracks,
 * scores nobody, and is in no total and no FTV count. Putting it back scores
 * it again.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  request,
  uploadRequest,
} from "./helpers";
import { decodeId, encodeId } from "../src/sqids";
import { revalidateTaskScores } from "../src/score-store";
import { SCORING_ENGINE_VERSION } from "@glidecomp/engine";

const ALPHABET = env.SQIDS_ALPHABET;
const ROUTE = () => JSON.parse(env.SAMPLE_TASK_XCTSK) as Record<string, unknown>;
const IGCS = Object.values(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>);

beforeEach(async () => {
  await clearCompData();
});

/** Ann's points on a task, stored as a rescore would store them. */
async function storeScore(taskId: string, compPilotId: string, points: number) {
  const blob = JSON.stringify({
    task_id: taskId,
    computed_at: "2026-01-06T00:00:00Z",
    classes: [
      {
        pilot_class: "open",
        task_validity: { task: 1 },
        pilots: [
          {
            pilot_name: "Ann",
            comp_pilot_id: compPilotId,
            rank: 1,
            total_score: points,
            made_goal: false,
            flown_distance: 1000,
            speed_section_time: null,
          },
        ],
      },
    ],
  });
  await env.DB.prepare(
    `INSERT INTO task_scores (task_id, response_json, state_key, computed_at,
                              engine_version, inputs_rev, computed_rev, revalidating_until)
     VALUES (?, ?, ?, '2026-01-06T00:00:00Z', ?, 5, 5, '')
     ON CONFLICT(task_id) DO UPDATE SET
       response_json = excluded.response_json, state_key = excluded.state_key,
       engine_version = excluded.engine_version, inputs_rev = 5, computed_rev = 5,
       revalidating_until = ''`
  )
    .bind(decodeId(ALPHABET, taskId), blob, `key-${taskId}`, SCORING_ENGINE_VERSION)
    .run();
}

async function addAnn(compId: string): Promise<string> {
  const row = await env.DB.prepare(
    "INSERT INTO comp_pilot (comp_id, registered_pilot_name, pilot_class) VALUES (?, 'Ann', 'open')"
  )
    .bind(decodeId(ALPHABET, compId))
    .run();
  return encodeId(ALPHABET, row.meta.last_row_id);
}

const setCancelled = (compId: string, taskId: string, cancelled: boolean) =>
  authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, { cancelled });

async function compScores(compId: string) {
  const res = await request("GET", `/api/comp/${compId}/scores`);
  expect(res.status).toBe(200);
  return {
    etag: res.headers.get("ETag"),
    body: (await res.json()) as {
      tasks: Array<{ task_id: string }>;
      ftv_factor?: number;
      class_scores: Array<{ pilots: Array<{ total_score: number }> }>;
    },
  };
}

async function auditLines(compId: string): Promise<string[]> {
  const res = await request("GET", `/api/comp/${compId}/audit`, { user: "user-1" });
  return ((await res.json()) as { entries: Array<{ description: string }> }).entries.map((e) => e.description);
}

const revOf = async (taskId: string) =>
  (await env.DB.prepare("SELECT inputs_rev, computed_rev FROM task_scores WHERE task_id = ?")
    .bind(decodeId(ALPHABET, taskId))
    .first<{ inputs_rev: number; computed_rev: number }>())!;

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("a cancelled task scores nobody", () => {
  test("it leaves the totals at once, and its own stored scores are not served", async () => {
    const compId = await createComp({ timezone: "Australia/Melbourne" });
    const off = await createTask(compId, { name: "Task 1", xctsk: ROUTE() });
    const flown = await createTask(compId, { name: "Task 2", task_date: "2026-01-06", xctsk: ROUTE() });
    const ann = await addAnn(compId);
    await storeScore(off, ann, 300);
    await storeScore(flown, ann, 500);
    const before = await compScores(compId);
    expect(before.body.class_scores[0].pilots[0].total_score).toBe(800);

    const res = await setCancelled(compId, off, true);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { cancelled: boolean }).cancelled).toBe(true);

    const after = await compScores(compId);
    expect(after.etag).not.toBe(before.etag);
    expect(after.body.tasks.map((t) => t.task_id)).toEqual([flown]);
    expect(after.body.class_scores[0].pilots[0].total_score).toBe(500);

    const own = await request("GET", `/api/comp/${compId}/task/${off}/score`);
    expect(own.status).toBe(422);
    expect(((await own.json()) as { error: string }).error).toContain("cancelled");
    const analysis = await request("GET", `/api/comp/${compId}/task/${off}/analysis`);
    expect(analysis.status).toBe(422);
    expect(((await analysis.json()) as { error: string }).error).toContain("cancelled");
    const comp = await request("GET", `/api/comp/${compId}/analysis`);
    expect((await comp.json()) as object).toMatchObject({ total_task_count: 1 });
  });

  test("it is not one of the tasks the FTV discard comes from, with or without tracks", async () => {
    // Seven tasks discard 25%; six discard 20%.
    const compId = await createComp({ category: "pg", series_scoring: "ftv", timezone: "Australia/Melbourne" });
    const ann = await addAnn(compId);
    const ids: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const id = await createTask(compId, { name: `T${i}`, task_date: `2026-01-1${i}`, xctsk: ROUTE() });
      await storeScore(id, ann, 1000);
      ids.push(id);
    }
    expect((await compScores(compId)).body.ftv_factor).toBe(0.25);
    await setCancelled(compId, ids[6], true);
    expect((await compScores(compId)).body.ftv_factor).toBe(0.2);
  });

  test("a change to it while cancelled computes nothing, and putting it back scores it again", async () => {
    const compId = await createComp({ timezone: "Australia/Melbourne" });
    const taskId = await createTask(compId, { xctsk: ROUTE() });
    await storeScore(taskId, await addAnn(compId), 300);

    await setCancelled(compId, taskId, true);
    const cancelled = await revOf(taskId);
    expect(cancelled.inputs_rev).toBe(6);
    await revalidateTaskScores(env, decodeId(ALPHABET, taskId)!);
    expect((await revOf(taskId)).computed_rev).toBe(cancelled.computed_rev);
    // A re-score of the competition is not of this task.
    const rescore = await authRequest("POST", `/api/comp/${compId}/rescore`);
    expect(((await rescore.json()) as { task_count: number }).task_count).toBe(0);

    await setCancelled(compId, taskId, false);
    expect((await revOf(taskId)).inputs_rev).toBe(7);
    // The save starts the re-score in the background; wait for it to land.
    await vi.waitFor(
      async () => {
        await revalidateTaskScores(env, decodeId(ALPHABET, taskId)!);
        expect((await revOf(taskId)).computed_rev).toBe(7);
      },
      { timeout: 5000 }
    );
    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/score`);
    expect(res.status).toBe(200);
    // Scored from what is on file, which is no track: not the 300 from before.
    const body = (await res.json()) as { class_scores: Array<{ pilots: unknown[] }> };
    expect(body.class_scores.flatMap((c) => c.pilots)).toEqual([]);
  });
});

describe("a cancelled task keeps what it has", () => {
  test("its tracks and its route, and it still takes a track, with no score card promised", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: ROUTE() });
    const path = `/api/comp/${compId}/task/${taskId}/igc`;
    const first = await uploadRequest(path, await gzip(IGCS[0]), { user: "user-1" });
    expect((await first.json()) as object).toMatchObject({ task_has_route: true, task_cancelled: false });

    await setCancelled(compId, taskId, true);
    const second = await uploadRequest(path, await gzip(IGCS[1]), { user: "user-2" });
    expect(second.status).toBe(201);
    expect((await second.json()) as object).toMatchObject({ task_has_route: true, task_cancelled: true });

    const task = (await (await request("GET", `/api/comp/${compId}/task/${taskId}`)).json()) as {
      cancelled: boolean;
      track_count: number;
      xctsk: unknown;
    };
    expect(task).toMatchObject({ cancelled: true, track_count: 2 });
    expect(task.xctsk).not.toBeNull();
    const { tracks } = (await (await request("GET", path)).json()) as { tracks: unknown[] };
    expect(tracks).toHaveLength(2);
  });

  test("a pilot's list of flights says so, and shows no rank from before", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: ROUTE() });
    const up = await uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, await gzip(IGCS[0]), { user: "user-1" });
    const { comp_pilot_id } = (await up.json()) as { comp_pilot_id: string };
    await storeScore(taskId, comp_pilot_id, 300);
    const flight = async () =>
      ((await (await request("GET", "/api/comp/pilot/flights", { user: "user-1" })).json()) as {
        flights: Array<{ cancelled: boolean; rank: number | null }>;
      }).flights[0];
    expect(await flight()).toMatchObject({ cancelled: false, rank: 1 });
    await setCancelled(compId, taskId, true);
    expect(await flight()).toMatchObject({ cancelled: true, rank: null });
  });
});

describe("the cancelled setting", () => {
  test("is off for a new task and for a clone, and is in the comp's list of tasks", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Task 1" });
    await setCancelled(compId, taskId, true);
    const clone = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    expect((await clone.json()) as object).toMatchObject({ name: "Task 2", cancelled: false });
    const comp = (await (await request("GET", `/api/comp/${compId}`)).json()) as {
      tasks: Array<{ name: string; cancelled: boolean }>;
    };
    expect(comp.tasks.map((t) => [t.name, t.cancelled])).toEqual([
      ["Task 1", true],
      ["Task 2", false],
    ]);
  });

  test("each change is in the public log, and a save that changes nothing is not", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await setCancelled(compId, taskId, true);
    await setCancelled(compId, taskId, true);
    await setCancelled(compId, taskId, false);
    const lines = await auditLines(compId);
    const on =
      "Cancelled the task — it is not scored and does not count towards the competition; its tracks are kept";
    expect(lines.filter((l) => l === on)).toHaveLength(1);
    expect(lines).toContain("Put the task back — it was cancelled, and is scored again");
  });

  test("only an organiser may change it", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const res = await request("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      user: "user-2",
      body: { cancelled: true },
    });
    expect(res.status).toBe(403);
  });

  test("cancelling a day, and flying another task instead, adds no class warning", async () => {
    const compId = await createComp({ pilot_classes: ["open", "sport"], default_pilot_class: "open" });
    const both = { pilot_classes: ["open", "sport"] };
    await createTask(compId, { ...both, name: "Task 1", task_date: "2026-01-04" });
    const off = await createTask(compId, { ...both, name: "Task 2", task_date: "2026-01-05" });
    const warnings = async () =>
      ((await (await request("GET", `/api/comp/${compId}`)).json()) as { class_coverage_warnings: unknown[] })
        .class_coverage_warnings;
    await setCancelled(compId, off, true);
    expect(await warnings()).toEqual([]);
    await createTask(compId, { ...both, name: "Task 2b", task_date: "2026-01-05" });
    expect(await warnings()).toEqual([]);
  });
});
