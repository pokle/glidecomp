/**
 * Practice days (migration 0049): a task that is scored like any other and
 * never counts towards its competition.
 *
 * The rule has one owner, countedTasksStatement() in src/score-store.ts, and
 * this suite holds every total that starts from it: the overall and team
 * scores, the number of tasks the FTV discard comes from, and the comp
 * analysis. It also pins what a practice day keeps: its own score, its
 * place in the task list, and its tracks when it has no route at all.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  request,
  uploadRequest,
} from "./helpers";
import { decodeId, encodeId } from "../src/sqids";
import { SCORING_ENGINE_VERSION } from "@glidecomp/engine";

const ALPHABET = env.SQIDS_ALPHABET;
const ROUTE = () => JSON.parse(env.SAMPLE_TASK_XCTSK) as Record<string, unknown>;

beforeEach(async () => {
  await clearCompData();
});

/** Points on one task, by pilot name, stored as a rescore would store them. */
async function storeScore(taskId: string, points: Record<string, number>, pilots: Map<string, string>) {
  const rows = Object.entries(points)
    .sort(([, a], [, b]) => b - a)
    .map(([name, total_score], i) => ({
      pilot_name: name,
      comp_pilot_id: pilots.get(name)!,
      rank: i + 1,
      total_score,
      made_goal: false,
      flown_distance: total_score * 100,
      speed_section_time: null,
    }));
  const blob = JSON.stringify({
    task_id: taskId,
    computed_at: "2026-01-06T00:00:00Z",
    classes: [{ pilot_class: "open", task_validity: { task: 1 }, pilots: rows }],
  });
  await env.DB.prepare(
    `INSERT INTO task_scores (task_id, response_json, state_key, computed_at,
                              engine_version, inputs_rev, computed_rev, revalidating_until)
     VALUES (?, ?, ?, '2026-01-06T00:00:00Z', ?, 5, 5, '')
     ON CONFLICT(task_id) DO UPDATE SET response_json = excluded.response_json,
       state_key = excluded.state_key, computed_at = excluded.computed_at,
       engine_version = excluded.engine_version, inputs_rev = 5, computed_rev = 5,
       revalidating_until = ''`
  )
    .bind(decodeId(ALPHABET, taskId), blob, `key-${taskId}`, SCORING_ENGINE_VERSION)
    .run();
}

async function addPilots(compId: string, names: string[], team: string | null = null) {
  const ids = new Map<string, string>();
  for (const name of names) {
    const row = await env.DB.prepare(
      `INSERT INTO comp_pilot (comp_id, registered_pilot_name, pilot_class, team_name)
       VALUES (?, ?, 'open', ?)`
    )
      .bind(decodeId(ALPHABET, compId), name, team)
      .run();
    ids.set(name, encodeId(ALPHABET, row.meta.last_row_id));
  }
  return ids;
}

interface CompScores {
  tasks: Array<{ task_id: string; task_name: string }>;
  series_scoring: string;
  ftv_factor?: number;
  class_scores: Array<{
    pilots: Array<{ pilot_name: string; rank: number; total_score: number; tasks: Array<{ task_id: string }> }>;
  }>;
}

async function compScores(compId: string) {
  const res = await request("GET", `/api/comp/${compId}/scores`);
  expect(res.status).toBe(200);
  return { body: (await res.json()) as CompScores, etag: res.headers.get("ETag") };
}

async function auditLines(compId: string): Promise<string[]> {
  const res = await request("GET", `/api/comp/${compId}/audit`, { user: "user-1" });
  return ((await res.json()) as { entries: Array<{ description: string }> }).entries.map((e) => e.description);
}

/** A practice day won by Bo, and one task that counts, won by Ann. */
async function practiceThenTask() {
  const compId = await createComp({ timezone: "Australia/Melbourne" });
  const practice = await createTask(compId, {
    name: "Practice day",
    task_date: "2026-01-04",
    xctsk: ROUTE(),
    practice: true,
  });
  const task = await createTask(compId, { name: "Task 1", xctsk: ROUTE() });
  const pilots = await addPilots(compId, ["Ann", "Bo"]);
  await storeScore(practice, { Bo: 900, Ann: 100 }, pilots);
  await storeScore(task, { Ann: 500, Bo: 400 }, pilots);
  return { compId, practice, task, pilots };
}

describe("a practice day does not count towards the competition", () => {
  test("not in the overall scores, and still scored on its own page", async () => {
    const { compId, practice, task } = await practiceThenTask();
    const { body } = await compScores(compId);
    expect(body.tasks.map((t) => t.task_id)).toEqual([task]);
    expect(body.class_scores[0].pilots.map((p) => [p.pilot_name, p.rank, p.total_score])).toEqual([
      ["Ann", 1, 500],
      ["Bo", 2, 400],
    ]);
    for (const p of body.class_scores[0].pilots) expect(p.tasks.map((t) => t.task_id)).toEqual([task]);

    const own = await request("GET", `/api/comp/${compId}/task/${practice}/score`);
    expect(own.status).toBe(200);
    const day = (await own.json()) as { class_scores: Array<{ pilots: Array<{ pilot_name: string; rank: number }> }> };
    expect(day.class_scores[0].pilots.map((p) => [p.pilot_name, p.rank])).toEqual([
      ["Bo", 1],
      ["Ann", 2],
    ]);
  });

  test("turning the setting off and on moves the totals at once, with no rescore", async () => {
    const { compId, practice } = await practiceThenTask();
    const before = await compScores(compId);
    const rev = () =>
      env.DB.prepare("SELECT inputs_rev FROM task_scores WHERE task_id = ?")
        .bind(decodeId(ALPHABET, practice))
        .first<{ inputs_rev: number }>();
    const revBefore = (await rev())!.inputs_rev;

    const off = await authRequest("PATCH", `/api/comp/${compId}/task/${practice}`, { practice: false });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { practice: boolean }).practice).toBe(false);
    const counted = await compScores(compId);
    expect(counted.etag).not.toBe(before.etag);
    expect(counted.body.class_scores[0].pilots.map((p) => [p.pilot_name, p.total_score])).toEqual([
      ["Bo", 1300],
      ["Ann", 600],
    ]);

    await authRequest("PATCH", `/api/comp/${compId}/task/${practice}`, { practice: true });
    expect((await compScores(compId)).body).toEqual(before.body);
    expect((await rev())!.inputs_rev).toBe(revBefore);

    const lines = await auditLines(compId);
    expect(lines).toContain("Made the task count towards the competition — it was a practice day");
    expect(lines).toContain("Made the task a practice day — its points do not count towards the competition");
  });

  test("not in the number of tasks the FTV discard comes from", async () => {
    // Seven tasks that count discard 25%; six discard 20%. The practice day
    // would be the seventh.
    const compId = await createComp({
      category: "pg",
      series_scoring: "ftv",
      timezone: "Australia/Melbourne",
    });
    const pilots = await addPilots(compId, ["Ann"]);
    const practice = await createTask(compId, {
      name: "Practice",
      task_date: "2026-01-04",
      xctsk: ROUTE(),
      practice: true,
    });
    await storeScore(practice, { Ann: 1000 }, pilots);
    for (let i = 1; i <= 6; i++) {
      const id = await createTask(compId, { name: `T${i}`, task_date: `2026-01-1${i}`, xctsk: ROUTE() });
      await storeScore(id, { Ann: 1000 }, pilots);
    }
    const { body } = await compScores(compId);
    expect(body.series_scoring).toBe("ftv");
    expect(body.ftv_factor).toBe(0.2);

    await authRequest("PATCH", `/api/comp/${compId}/task/${practice}`, { practice: false });
    expect((await compScores(compId)).body.ftv_factor).toBe(0.25);
  });

  test("a competition with only a practice day has no overall scores yet", async () => {
    const compId = await createComp({ timezone: "Australia/Melbourne" });
    const practice = await createTask(compId, { xctsk: ROUTE(), practice: true });
    await storeScore(practice, { Ann: 500 }, await addPilots(compId, ["Ann"]));
    const { body } = await compScores(compId);
    expect(body.tasks).toEqual([]);
    expect(body.class_scores).toEqual([]);
  });

  test("not in the comp analysis, whose count of tasks to come leaves it out", async () => {
    const { compId } = await practiceThenTask();
    const res = await request("GET", `/api/comp/${compId}/analysis`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { pending_task_count: number; total_task_count: number };
    expect(body).toMatchObject({ pending_task_count: 1, total_task_count: 1 });
  });
});

describe("the practice setting", () => {
  test("off unless asked for, and in every answer that names the task", async () => {
    const compId = await createComp();
    const plain = await createTask(compId, { name: "Task 1" });
    const made = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Practice day 1",
      task_date: "2026-01-04",
      pilot_classes: ["open"],
      practice: true,
    });
    expect(made.status).toBe(201);
    const { task_id: practice, practice: flag } = (await made.json()) as { task_id: string; practice: boolean };
    expect(flag).toBe(true);

    const comp = (await (await request("GET", `/api/comp/${compId}`)).json()) as {
      tasks: Array<{ task_id: string; practice: boolean }>;
    };
    expect(new Map(comp.tasks.map((t) => [t.task_id, t.practice]))).toEqual(
      new Map([
        [plain, false],
        [practice, true],
      ])
    );
    const task = (await (await request("GET", `/api/comp/${compId}/task/${practice}`)).json()) as { practice: boolean };
    expect(task.practice).toBe(true);
    expect(await auditLines(compId)).toContain(
      'Created practice day "Practice day 1" (2026-01-04, classes: open)'
    );
  });

  test("a save that does not change it logs nothing", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { practice: true });
    const before = (await auditLines(compId)).length;
    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, { practice: true });
    expect((await auditLines(compId)).length).toBe(before);
  });

  test("a clone of a practice day is a practice day", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Practice day 1", practice: true });
    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    expect(res.status).toBe(201);
    expect((await res.json()) as object).toMatchObject({ name: "Practice day 2", practice: true });
    expect(await auditLines(compId)).toContain(
      'Created practice day "Practice day 2" (2026-01-06, classes: open) as a clone of "Practice day 1"'
    );
  });

  test("a class a practice day leaves out is not a warning", async () => {
    const compId = await createComp({ pilot_classes: ["open", "sport"], default_pilot_class: "open" });
    const taskId = await createTask(compId, { task_date: "2026-01-04", practice: true });
    await createTask(compId, { pilot_classes: ["open", "sport"] });
    const warnings = async () =>
      ((await (await request("GET", `/api/comp/${compId}`)).json()) as { class_coverage_warnings: unknown[] })
        .class_coverage_warnings;
    expect(await warnings()).toEqual([]);
    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, { practice: false });
    expect((await warnings()).length).toBeGreaterThan(0);
  });

  test("a pilot's list of flights says which were practice", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { practice: true });
    const [igc] = Object.values(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>);
    expect((await uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, await gzip(igc), { user: "user-1" })).status).toBe(201);
    const res = await request("GET", "/api/comp/pilot/flights", { user: "user-1" });
    const { flights } = (await res.json()) as { flights: Array<{ practice: boolean; rank: number | null }> };
    expect(flights).toHaveLength(1);
    expect(flights[0]).toMatchObject({ practice: true, rank: null });
  });
});

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("a practice day with no route", () => {
  test("takes tracks, and the answer says there is no score card", async () => {
    const compId = await createComp();
    const bare = await createTask(compId, { practice: true });
    const [igc] = Object.values(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>);
    const body = await gzip(igc);
    const path = `/api/comp/${compId}/task/${bare}/igc`;
    const first = await uploadRequest(path, body, { user: "user-1" });
    expect(first.status).toBe(201);
    expect(((await first.json()) as { task_has_route: boolean }).task_has_route).toBe(false);
    // The same file again is answered from what is on file.
    const again = await uploadRequest(path, body, { user: "user-1" });
    expect((await again.json()) as object).toMatchObject({ duplicate: true, task_has_route: false });

    await authRequest("PATCH", `/api/comp/${compId}/task/${bare}`, { xctsk: ROUTE() });
    const routed = await uploadRequest(path, body, { user: "user-1" });
    expect(((await routed.json()) as { task_has_route: boolean }).task_has_route).toBe(true);
  });

  test("its flights can be replayed, with no task among them", async () => {
    const compId = await createComp({ timezone: "Australia/Melbourne" });
    const taskId = await createTask(compId, { practice: true });
    const base = `/api/comp/${compId}/task/${taskId}`;
    expect((await request("GET", `${base}/3dvis`)).status).toBe(404);

    const files = Object.values(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>);
    for (const [i, user] of ["user-1", "user-2"].entries()) {
      expect((await uploadRequest(`${base}/igc`, await gzip(files[i]), { user })).status).toBe(201);
    }
    const res = await request("GET", `${base}/3dvis`);
    expect(res.status).toBe(200);
    const raw = await res.arrayBuffer();
    const manifest = JSON.parse(
      new TextDecoder().decode(new Uint8Array(raw, 4, new DataView(raw).getUint32(0, true)))
    ) as { task?: unknown; timezone?: string; pilots: unknown[] };
    expect(manifest.pilots).toHaveLength(2);
    expect(manifest.task).toBeUndefined();
    expect(manifest.timezone).toBe("Australia/Melbourne");

    // The thinned copy is written from the take-off, which a route names.
    expect((await request("GET", `${base}/diagram-tracks`)).status).toBe(422);
  });
});

describe("the competition's time zone, with no route to say where it is", () => {
  // Three near Corryong, and one mistyped onto the equator.
  const WAYPOINTS = [
    { code: "OOPS", name: "Mistyped", latitude: 0, longitude: 0, radius: 400 },
    { code: "ELLIOT", name: "Mt Elliot", latitude: -36.185, longitude: 147.977, radius: 400 },
    { code: "CORRY", name: "Corryong", latitude: -36.195, longitude: 147.9, radius: 400 },
    { code: "KHANCO", name: "Tintaldra", latitude: -36.05, longitude: 147.93, radius: 400 },
  ];
  const revOf = async (taskId: string) =>
    (await env.DB.prepare("SELECT inputs_rev FROM task_scores WHERE task_id = ?")
      .bind(decodeId(ALPHABET, taskId))
      .first<{ inputs_rev: number }>())!.inputs_rev;
  const zoneOf = async (compId: string) =>
    ((await (await request("GET", `/api/comp/${compId}`)).json()) as { timezone: string | null }).timezone;

  test("saving the waypoints sets it", async () => {
    const compId = await createComp();
    expect(await zoneOf(compId)).toBeNull();
    expect((await authRequest("PUT", `/api/comp/${compId}/waypoints`, { waypoints: WAYPOINTS })).status).toBe(200);
    expect(await zoneOf(compId)).toBe("Australia/Melbourne");
    expect(await auditLines(compId)).toContain(
      'Set timezone to "Australia/Melbourne" (derived from the competition\'s waypoints; adjustable in Competition Settings)'
    );
  });

  test("a task with no route sets it from waypoints saved before", async () => {
    const compId = await createComp();
    // As a competition whose set was saved before the zone came from it.
    await env.DB.prepare("INSERT INTO comp_waypoints (comp_id, waypoints, updated_at) VALUES (?, ?, '2026-01-01')")
      .bind(decodeId(ALPHABET, compId), JSON.stringify(WAYPOINTS))
      .run();
    await createTask(compId, { practice: true });
    expect(await zoneOf(compId)).toBe("Australia/Melbourne");
  });

  test("a zone already set is left alone", async () => {
    const compId = await createComp({ timezone: "Europe/Paris" });
    await authRequest("PUT", `/api/comp/${compId}/waypoints`, { waypoints: WAYPOINTS });
    await createTask(compId, { practice: true });
    expect(await zoneOf(compId)).toBe("Europe/Paris");
  });

  test("an empty set says nothing", async () => {
    const compId = await createComp();
    await authRequest("PUT", `/api/comp/${compId}/waypoints`, { waypoints: [] });
    expect(await zoneOf(compId)).toBeNull();
  });

  test("back to automatic uses the waypoints when there is no route", async () => {
    const compId = await createComp({ timezone: "Europe/Paris" });
    await authRequest("PUT", `/api/comp/${compId}/waypoints`, { waypoints: WAYPOINTS });
    const res = await authRequest("PATCH", `/api/comp/${compId}`, { timezone: null });
    expect(((await res.json()) as { timezone: string }).timezone).toBe("Australia/Melbourne");
    expect(await auditLines(compId)).toContain(
      'Reset timezone to automatic — derived "Australia/Melbourne" from the competition\'s waypoints'
    );
  });

  test("the tasks scored without a zone are scored again with one", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: ROUTE() });
    // A competition from before the zone was filled in from its first route.
    await env.DB.prepare("UPDATE comp SET timezone = NULL").run();
    const before = await revOf(taskId);
    await authRequest("PUT", `/api/comp/${compId}/waypoints`, { waypoints: WAYPOINTS });
    expect(await revOf(taskId)).toBe(before + 1);
  });

  // A second bump, landing while the first is computed, would leave the scores
  // stale until somebody read them.
  test("a route that sets the zone bumps its task once", async () => {
    const compId = await createComp();
    const withRoute = await createTask(compId, { xctsk: ROUTE() });
    expect(await zoneOf(compId)).toBe("Australia/Melbourne");
    const next = await createTask(compId, { xctsk: ROUTE() });
    expect(await revOf(withRoute)).toBe(await revOf(next));

    const later = await createComp();
    const edited = await createTask(later);
    expect((await authRequest("PATCH", `/api/comp/${later}/task/${edited}`, { xctsk: ROUTE() })).status).toBe(200);
    expect(await zoneOf(later)).toBe("Australia/Melbourne");
    expect(await revOf(edited)).toBe(await revOf(next));
  });
});
