import { env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import {
  request,
  authRequest,
  createComp,
  createTask,
  clearCompData,
} from "./helpers";
import { encodeId, decodeId } from "../src/sqids";

const ALPHABET = env.SQIDS_ALPHABET;

beforeEach(async () => {
  await clearCompData();
});

// ── POST /api/comp/:comp_id/task ──────────────────────────────────────────

describe("POST /api/comp/:comp_id/task", () => {
  test("creates a task and returns encoded ID", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport"],
      default_pilot_class: "open",
    });

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Day 1",
      task_date: "2026-01-15",
      pilot_classes: ["open", "sport"],
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Day 1");
    expect(data.task_date).toBe("2026-01-15");
    expect(data.has_xctsk).toBe(false);
    expect(data.pilot_classes).toEqual(["open", "sport"]);
    expect(typeof data.task_id).toBe("string");
    expect((data.task_id as string).length).toBeGreaterThanOrEqual(4);

    // Verify in D1
    const row = await env.DB.prepare("SELECT * FROM task").first();
    expect(row!.name).toBe("Day 1");

    // Verify task_class entries
    const tc = await env.DB.prepare("SELECT * FROM task_class").all();
    expect(tc.results.length).toBe(2);
  });

  test("rejects pilot classes not in comp", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Bad Task",
      task_date: "2026-01-15",
      pilot_classes: ["open", "novice"],
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    expect(data.error).toBe(`"novice" is not one of this competition's pilot classes (open).`);
    // Named, so the new-task page's form shows it under the classes field.
    expect(data.field).toBe("pilot_classes");
  });

  test("rejects invalid task_date format", async () => {
    const compId = await createComp();

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Bad Date",
      task_date: "January 15",
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { field?: string };
    expect(data.field).toBe("task_date");
  });

  test("rejects unauthenticated requests", async () => {
    const compId = await createComp();

    const res = await request("POST", `/api/comp/${compId}/task`, {
      body: { name: "No Auth", task_date: "2026-01-15", pilot_classes: ["open"] },
    });
    expect(res.status).toBe(401);
  });

  test("rejects non-admin requests", async () => {
    const compId = await createComp();

    const res = await request("POST", `/api/comp/${compId}/task`, {
      body: { name: "Not Admin", task_date: "2026-01-15", pilot_classes: ["open"] },
      user: "user-2",
    });
    expect(res.status).toBe(403);
  });

  test("enforces 50 tasks per comp limit", async () => {
    const compId = await createComp();

    // Resolve numeric comp_id from DB
    const compRow = await env.DB.prepare("SELECT comp_id FROM comp").first<{ comp_id: number }>();
    const numericCompId = compRow!.comp_id;

    // Insert 50 tasks directly
    for (let i = 0; i < 50; i++) {
      await env.DB.prepare(
        "INSERT INTO task (comp_id, name, task_date, creation_date) VALUES (?, ?, ?, ?)"
      )
        .bind(numericCompId, `Task ${i}`, "2026-01-15", new Date().toISOString())
        .run();
    }

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "One Too Many",
      task_date: "2026-01-15",
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("50");
  });

  test("rejects missing name", async () => {
    const compId = await createComp();

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      task_date: "2026-01-15",
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(400);
  });

  test("rejects empty pilot_classes", async () => {
    const compId = await createComp();

    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "No Classes",
      task_date: "2026-01-15",
      pilot_classes: [],
    });
    expect(res.status).toBe(400);
  });
});

// ── GET /api/comp/:comp_id/task/:task_id ──────────────────────────────────

describe("GET /api/comp/:comp_id/task/:task_id", () => {
  test("returns task details", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport"],
      default_pilot_class: "open",
    });
    const taskId = await createTask(compId, {
      name: "Day 1",
      pilot_classes: ["open", "sport"],
    });

    const res = await authRequest(
      "GET",
      `/api/comp/${compId}/task/${taskId}`
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Day 1");
    expect(data.task_id).toBe(taskId);
    expect(data.xctsk).toBeNull();
    expect(data.pilot_classes).toEqual(["open", "sport"]);
    expect(data.track_count).toBe(0);
  });

  test("allows anonymous access to non-test comp task", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request(
      "GET",
      `/api/comp/${compId}/task/${taskId}`
    );
    expect(res.status).toBe(200);
  });

  test("hides test comp task from non-admin", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);

    const res = await request(
      "GET",
      `/api/comp/${compId}/task/${taskId}`,
      { user: "user-2" }
    );
    expect(res.status).toBe(404);
  });

  test("returns 404 for non-existent task", async () => {
    const compId = await createComp();
    const fakeTaskId = encodeId(ALPHABET, 99999);

    const res = await authRequest(
      "GET",
      `/api/comp/${compId}/task/${fakeTaskId}`
    );
    expect(res.status).toBe(404);
  });

  test("returns 404 for task in wrong comp", async () => {
    const compId1 = await createComp({ name: "Comp 1" });
    const compId2 = await createComp({ name: "Comp 2" });
    const taskId = await createTask(compId1);

    const res = await authRequest(
      "GET",
      `/api/comp/${compId2}/task/${taskId}`
    );
    expect(res.status).toBe(404);
  });
});

// ── PATCH /api/comp/:comp_id/task/:task_id ────────────────────────────────

describe("PATCH /api/comp/:comp_id/task/:task_id", () => {
  test("updates task name", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { name: "Updated Name" }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { name: string };
    expect(data.name).toBe("Updated Name");
  });

  test("refuses a pilot class the comp does not have, naming the field", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = await createTask(compId);

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { pilot_classes: ["open", "novice"] }
    );
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    expect(data.error).toBe(`"novice" is not one of this competition's pilot classes (open).`);
    // So the task's settings page puts it under the Pilot classes field.
    expect(data.field).toBe("pilot_classes");
  });

  test("updates task date", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { task_date: "2026-02-20" }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { task_date: string };
    expect(data.task_date).toBe("2026-02-20");
  });

  test("updates xctsk data", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const xctsk = {
      taskType: "CLASSIC",
      version: 1,
      turnpoints: [
        {
          type: "SSS",
          radius: 1000,
          waypoint: { name: "Start", lat: -37.0, lon: 144.0 },
        },
      ],
    };

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { xctsk }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { xctsk: unknown };
    expect(data.xctsk).toEqual(xctsk);
  });

  test("clears xctsk with null", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Set xctsk
    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      xctsk: { taskType: "CLASSIC" },
    });

    // Clear it
    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { xctsk: null }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { xctsk: unknown };
    expect(data.xctsk).toBeNull();
  });

  test("updates pilot classes", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport", "floater"],
      default_pilot_class: "open",
    });
    const taskId = await createTask(compId, {
      pilot_classes: ["open"],
    });

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { pilot_classes: ["open", "sport"] }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { pilot_classes: string[] };
    expect(data.pilot_classes).toEqual(
      expect.arrayContaining(["open", "sport"])
    );
    expect(data.pilot_classes.length).toBe(2);
  });

  test("rejects invalid pilot classes", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = await createTask(compId);

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { pilot_classes: ["open", "novice"] }
    );
    expect(res.status).toBe(400);
  });

  test("keeps a class the task already carries after the comp dropped it", async () => {
    // The task's settings list the dropped class, ticked. A save for anything
    // else must not have to decide who the task scores, so what is already
    // there may stay; unticking it is how it goes.
    const compId = await createComp({
      pilot_classes: ["open", "floater"],
      default_pilot_class: "open",
    });
    const taskId = await createTask(compId, { pilot_classes: ["open", "floater"] });
    // Written directly: the comp's own save now takes the class off its tasks.
    await env.DB.prepare(`UPDATE comp SET pilot_classes = '["open"]' WHERE comp_id = ?`)
      .bind(decodeId(ALPHABET, compId)!)
      .run();

    const kept = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      name: "Renamed",
      pilot_classes: ["open", "floater"],
    });
    expect(kept.status).toBe(200);
    const keptBody = (await kept.json()) as { pilot_classes: string[] };
    expect([...keptBody.pilot_classes].sort()).toEqual(["floater", "open"]);

    const removed = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      pilot_classes: ["open"],
    });
    expect(removed.status).toBe(200);

    // Once it is off the task it is a class the comp does not have, like any
    // other: keeping is not adding.
    const added = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      pilot_classes: ["open", "floater"],
    });
    expect(added.status).toBe(400);
    const addedBody = (await added.json()) as { error: string; field?: string };
    expect(addedBody.error).toBe(
      `"floater" is not one of this competition's pilot classes (open).`
    );
    expect(addedBody.field).toBe("pilot_classes");
  });

  // Stopped tasks (issue #264, S7F §13.4)
  test("sets and clears the task stop announcement time, audit-logged and score-bumping", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const setRes = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { stop_announcement_time: "2026-01-15T03:45:00Z" }
    );
    expect(setRes.status).toBe(200);
    const setData = (await setRes.json()) as { stop_announcement_time: string | null };
    expect(setData.stop_announcement_time).toBe("2026-01-15T03:45:00.000Z");

    // GET reflects it
    const getRes = await authRequest("GET", `/api/comp/${compId}/task/${taskId}`);
    const getData = (await getRes.json()) as { stop_announcement_time: string | null };
    expect(getData.stop_announcement_time).toBe("2026-01-15T03:45:00.000Z");

    // Audit-logged as a stop
    const auditRows = await env.DB.prepare(
      "SELECT description FROM audit_log ORDER BY audit_id"
    ).all<{ description: string }>();
    expect(
      auditRows.results.some((r) => r.description.includes("Stopped the task"))
    ).toBe(true);

    // Scores marked stale (inputs_rev bumped on the task_scores row)
    const scoresRow = await env.DB.prepare(
      "SELECT inputs_rev FROM task_scores WHERE task_id = ?"
    )
      .bind(decodeId(ALPHABET, taskId))
      .first<{ inputs_rev: number }>();
    expect(scoresRow?.inputs_rev ?? 0).toBeGreaterThanOrEqual(1);

    // Clearing the stop is audit-logged too
    const clearRes = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { stop_announcement_time: null }
    );
    expect(clearRes.status).toBe(200);
    const clearData = (await clearRes.json()) as { stop_announcement_time: string | null };
    expect(clearData.stop_announcement_time).toBeNull();
    const auditRows2 = await env.DB.prepare(
      "SELECT description FROM audit_log ORDER BY audit_id"
    ).all<{ description: string }>();
    expect(
      auditRows2.results.some((r) =>
        r.description.includes("Cleared the task stop")
      )
    ).toBe(true);
  });

  test("rejects an unparseable stop announcement time", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { stop_announcement_time: "yesterday-ish" }
    );
    expect(res.status).toBe(400);
  });

  test("rejects non-admin updates", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { body: { name: "Hacked" }, user: "user-2" }
    );
    expect(res.status).toBe(403);
  });

  test("rejects unauthenticated updates", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}`,
      { body: { name: "Hacked" } }
    );
    expect(res.status).toBe(401);
  });
});

// ── DELETE /api/comp/:comp_id/task/:task_id ───────────────────────────────

describe("DELETE /api/comp/:comp_id/task/:task_id", () => {
  test("deletes a task and cascades task_class", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await authRequest(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}`
    );
    expect(res.status).toBe(200);

    // Verify task is gone
    const getRes = await authRequest(
      "GET",
      `/api/comp/${compId}/task/${taskId}`
    );
    expect(getRes.status).toBe(404);

    // Verify task_class rows cascaded
    const tcRow = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM task_class"
    ).first<{ cnt: number }>();
    expect(tcRow!.cnt).toBe(0);
  });

  test("rejects unauthenticated delete", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}`
    );
    expect(res.status).toBe(401);
  });

  test("rejects non-admin delete", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}`,
      { user: "user-2" }
    );
    expect(res.status).toBe(403);
  });

  test("returns 404 for non-existent task", async () => {
    const compId = await createComp();
    const fakeTaskId = encodeId(ALPHABET, 99999);

    const res = await authRequest(
      "DELETE",
      `/api/comp/${compId}/task/${fakeTaskId}`
    );
    expect(res.status).toBe(404);
  });
});

// ── Open-distance task geometry guard ─────────────────────────────────────

describe("Open distance task geometry", () => {
  const wp = (name: string, lat: number, lon: number) => ({ name, lat, lon });

  const takeoffOnly = {
    taskType: "OPEN-DISTANCE",
    version: 1,
    earthModel: "WGS84",
    turnpoints: [{ type: "TAKEOFF", radius: 400, waypoint: wp("Launch", -36.2, 147.9) }],
  };

  const multiTurnpoint = {
    taskType: "CLASSIC",
    version: 1,
    earthModel: "WGS84",
    turnpoints: [
      { type: "TAKEOFF", radius: 400, waypoint: wp("Launch", -36.2, 147.9) },
      { type: "SSS", radius: 1000, waypoint: wp("Start", -36.1, 148.0) },
      { radius: 2000, waypoint: wp("TP1", -36.0, 148.2) },
    ],
  };

  test("accepts a single Takeoff turnpoint", async () => {
    const compId = await createComp({ scoring_format: "open_distance" });
    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "OD Task",
      task_date: "2026-01-15",
      pilot_classes: ["open"],
      xctsk: takeoffOnly,
    });
    expect(res.status).toBe(201);
  });

  test("rejects a multi-turnpoint route", async () => {
    const compId = await createComp({ scoring_format: "open_distance" });
    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Bad OD",
      task_date: "2026-01-15",
      pilot_classes: ["open"],
      xctsk: multiTurnpoint,
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    expect(data.error).toContain("Takeoff");
    expect(data.field).toBe("xctsk");
  });

  test("rejects a single non-Takeoff turnpoint", async () => {
    const compId = await createComp({ scoring_format: "open_distance" });
    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Bad OD 2",
      task_date: "2026-01-15",
      pilot_classes: ["open"],
      xctsk: {
        taskType: "X",
        version: 1,
        earthModel: "WGS84",
        turnpoints: [{ type: "SSS", radius: 1000, waypoint: wp("Start", -36, 148) }],
      },
    });
    expect(res.status).toBe(400);
  });

  test("does not constrain GAP comps", async () => {
    const compId = await createComp({ scoring_format: "gap" });
    const res = await authRequest("POST", `/api/comp/${compId}/task`, {
      name: "Gap Task",
      task_date: "2026-01-15",
      pilot_classes: ["open"],
      xctsk: multiTurnpoint,
    });
    expect(res.status).toBe(201);
  });

  test("blocks switching an open-distance task to multi-turnpoint via PATCH", async () => {
    const compId = await createComp({ scoring_format: "open_distance" });
    const taskId = await createTask(compId, {
      xctsk: takeoffOnly,
      pilot_classes: ["open"],
    });
    const res = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      xctsk: multiTurnpoint,
    });
    expect(res.status).toBe(400);
  });
});

// ── Timezone derivation on route save (#269) ───────────────────────────────

describe("Comp timezone derivation from task location", () => {
  const corryongTask = {
    taskType: "CLASSIC",
    version: 1,
    turnpoints: [
      {
        type: "TAKEOFF",
        radius: 400,
        // Corryong, VIC → Australia/Melbourne
        waypoint: { name: "Launch", lat: -36.195, lon: 147.9 },
      },
    ],
  };

  async function getCompTimezone(compId: string): Promise<unknown> {
    const res = await request("GET", `/api/comp/${compId}`, { user: "user-1" });
    const data = (await res.json()) as { timezone: unknown };
    return data.timezone;
  }

  test("creating a task with a route fills in the comp timezone", async () => {
    const compId = await createComp();
    expect(await getCompTimezone(compId)).toBeNull();

    await createTask(compId, { xctsk: corryongTask });
    expect(await getCompTimezone(compId)).toBe("Australia/Melbourne");
  });

  test("saving a route via PATCH fills in the comp timezone", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    expect(await getCompTimezone(compId)).toBeNull();

    const res = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      xctsk: corryongTask,
    });
    expect(res.status).toBe(200);
    expect(await getCompTimezone(compId)).toBe("Australia/Melbourne");
  });

  test("derivation never overwrites an explicit comp timezone", async () => {
    const compId = await createComp({ timezone: "Europe/Paris" });
    await createTask(compId, { xctsk: corryongTask });
    expect(await getCompTimezone(compId)).toBe("Europe/Paris");
  });

  test("derivation is audit-logged against the comp", async () => {
    const compId = await createComp();
    await createTask(compId, { xctsk: corryongTask });

    const res = await request("GET", `/api/comp/${compId}/audit`, {
      user: "user-1",
    });
    const data = (await res.json()) as {
      entries: Array<{ subject_type: string; description: string }>;
    };
    const entry = data.entries.find((e) =>
      e.description.includes("Australia/Melbourne")
    );
    expect(entry).toBeDefined();
    expect(entry!.subject_type).toBe("comp");
    expect(entry!.description).toContain("derived from the task location");
  });

  test("a task without a route leaves the timezone unset", async () => {
    const compId = await createComp();
    await createTask(compId);
    expect(await getCompTimezone(compId)).toBeNull();
  });
});

// ── POST /api/comp/:comp_id/task/:task_id/clone ───────────────────────────

describe("POST /api/comp/:comp_id/task/:task_id/clone", () => {
  const route = {
    taskType: "CLASSIC",
    version: 1,
    earthModel: "WGS84",
    turnpoints: [
      { type: "TAKEOFF", radius: 400, waypoint: { name: "Launch", lat: -36.2, lon: 147.9 } },
      { type: "SSS", radius: 3000, waypoint: { name: "Start", lat: -36.25, lon: 147.95 } },
      { radius: 400, waypoint: { name: "Goal", lat: -36.4, lon: 148.1 } },
    ],
    sss: { type: "RACE", direction: "EXIT", timeGates: ["02:00:00Z"] },
    goal: { type: "CYLINDER", deadline: "08:00:00Z" },
  };

  test("copies the route and classes under the next name and date", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport"],
      default_pilot_class: "open",
    });
    const taskId = await createTask(compId, {
      name: "Day 1",
      task_date: "2026-01-20",
      pilot_classes: ["open", "sport"],
      xctsk: route,
    });

    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    expect(res.status).toBe(201);
    const data = (await res.json()) as {
      task_id: string;
      name: string;
      task_date: string;
      xctsk: unknown;
      pilot_classes: string[];
    };
    expect(data.name).toBe("Day 2");
    expect(data.task_date).toBe("2026-01-21");
    expect(data.task_id).not.toBe(taskId);

    const got = await authRequest("GET", `/api/comp/${compId}/task/${data.task_id}`);
    const clone = (await got.json()) as {
      name: string;
      task_date: string;
      xctsk: unknown;
      pilot_classes: string[];
      track_count: number;
    };
    expect(clone.name).toBe("Day 2");
    expect(clone.xctsk).toEqual(route);
    expect([...clone.pilot_classes].sort()).toEqual(["open", "sport"]);
    expect(clone.track_count).toBe(0);

    // A scores row from the start, as on create.
    const scores = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM task_scores WHERE task_id = ?"
    )
      .bind(decodeId(ALPHABET, data.task_id))
      .first<{ n: number }>();
    expect(scores!.n).toBe(1);

    const log = await env.DB.prepare(
      "SELECT description FROM audit_log ORDER BY audit_id DESC LIMIT 1"
    ).first<{ description: string }>();
    expect(log!.description).toBe(
      'Created task "Day 2" (2026-01-21, classes: open, sport) as a clone of "Day 1", with its route (3 turnpoints, race, goal cylinder)'
    );
  });

  test("skips a name already taken and moves the date by as many days", async () => {
    const compId = await createComp();
    const day1 = await createTask(compId, { name: "Day 1", task_date: "2026-01-20" });
    await createTask(compId, { name: "Day 2", task_date: "2026-01-21" });

    const res = await authRequest("POST", `/api/comp/${compId}/task/${day1}/clone`);
    expect(res.status).toBe(201);
    const data = (await res.json()) as { name: string; task_date: string; xctsk: unknown };
    expect(data.name).toBe("Day 3");
    expect(data.task_date).toBe("2026-01-22");
    expect(data.xctsk).toBeNull();
  });

  test("leaves the day's own record behind", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Day 1", xctsk: route });
    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      weather_notes: "Blown out by 2pm",
      submissions_closed: true,
      stop_announcement_time: "2026-01-05T04:00:00Z",
    });

    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    const { task_id } = (await res.json()) as { task_id: string };
    const got = await authRequest("GET", `/api/comp/${compId}/task/${task_id}`);
    const clone = (await got.json()) as {
      weather_notes: string;
      submissions_closed: boolean;
      stop_announcement_time: string | null;
    };
    expect(clone.weather_notes).toBe("");
    expect(clone.submissions_closed).toBe(false);
    expect(clone.stop_announcement_time).toBeNull();
  });

  test("copies the task's own scoring parameters", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Day 1" });
    await env.DB.prepare("UPDATE task SET gap_params = ? WHERE task_id = ?")
      .bind('{"nominalDistance":35000}', decodeId(ALPHABET, taskId))
      .run();

    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    const { task_id } = (await res.json()) as { task_id: string };
    const row = await env.DB.prepare("SELECT gap_params FROM task WHERE task_id = ?")
      .bind(decodeId(ALPHABET, task_id))
      .first<{ gap_params: string | null }>();
    expect(row!.gap_params).toBe('{"nominalDistance":35000}');
  });

  test("refuses anyone but the competition's organisers", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const anon = await request("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    expect(anon.status).toBe(401);
    const other = await request("POST", `/api/comp/${compId}/task/${taskId}/clone`, {
      user: "user-2",
    });
    expect(other.status).toBe(403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM task").first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  test("answers not found for a task of another competition", async () => {
    const compA = await createComp();
    const compB = await createComp();
    const taskB = await createTask(compB);

    const res = await authRequest("POST", `/api/comp/${compA}/task/${taskB}/clone`);
    expect(res.status).toBe(404);
  });

  test("enforces the tasks-per-comp limit", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Day 1" });
    const numericCompId = decodeId(ALPHABET, compId);
    for (let i = 0; i < 49; i++) {
      await env.DB.prepare(
        "INSERT INTO task (comp_id, name, task_date, creation_date) VALUES (?, ?, ?, ?)"
      )
        .bind(numericCompId, `Extra ${i}`, "2026-01-15", new Date().toISOString())
        .run();
    }

    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("50");
  });
});
