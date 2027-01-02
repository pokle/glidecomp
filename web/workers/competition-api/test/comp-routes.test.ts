import { env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import { defaultsFor } from "@glidecomp/engine";
import {
  request,
  authRequest,
  createComp,
  createTask,
  clearCompData,
} from "./helpers";
import { decodeId, encodeId } from "../src/sqids";

const ALPHABET = env.SQIDS_ALPHABET;

/**
 * Comp-level audit sentences, oldest first. Pass the id from {@link lastAuditId}
 * to read only what a particular request wrote — creating the comp and its
 * first task both log lines of their own.
 */
async function compAuditLines(afterId = 0): Promise<string[]> {
  const rows = await env.DB.prepare(
    `SELECT description FROM audit_log
     WHERE subject_type = 'comp' AND audit_id > ? ORDER BY audit_id`
  )
    .bind(afterId)
    .all();
  return rows.results.map((r) => r.description as string);
}

/** The high-water mark of the audit log — the "before" of an audit assertion. */
async function lastAuditId(): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT MAX(audit_id) AS id FROM audit_log"
  ).first<{ id: number | null }>();
  return row?.id ?? 0;
}

/** A task's score-input revision — the counter a scoring mutation bumps. */
async function inputsRev(taskId: number): Promise<number | null> {
  const row = await env.DB.prepare(
    "SELECT inputs_rev FROM task_scores WHERE task_id = ?"
  )
    .bind(taskId)
    .first<{ inputs_rev: number }>();
  return row?.inputs_rev ?? null;
}

beforeEach(async () => {
  await clearCompData();
});

// ── POST /api/comp ──────────────────────────────────────────────────────────

describe("POST /api/comp", () => {
  test("creates a competition and returns encoded ID", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Bells 2026",
      category: "hg",
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Bells 2026");
    expect(data.category).toBe("hg");
    expect(typeof data.comp_id).toBe("string");
    expect((data.comp_id as string).length).toBeGreaterThanOrEqual(4);
    expect(data.pilot_classes).toEqual(["open"]);
    expect(data.default_pilot_class).toBe("open");

    // Verify in D1 directly
    const row = await env.DB.prepare("SELECT * FROM comp").first();
    expect(row!.name).toBe("Bells 2026");
  });

  test("a new comp starts hidden unless the caller asks for public", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Trying It Out",
      category: "hg",
    });
    expect(res.status).toBe(201);
    const { comp_id, test: hidden } = (await res.json()) as {
      comp_id: string;
      test: boolean;
    };
    expect(hidden).toBe(true);
    // Hidden means hidden: an anonymous reader neither finds it in the list
    // nor reaches it by id.
    const list = (await (await request("GET", "/api/comp")).json()) as {
      comps: Array<{ comp_id: string }>;
    };
    expect(list.comps.map((c) => c.comp_id)).not.toContain(comp_id);
    expect((await request("GET", `/api/comp/${comp_id}`)).status).toBe(404);

    const pub = await authRequest("POST", "/api/comp", {
      name: "Public From The Start",
      category: "hg",
      test: false,
    });
    expect(((await pub.json()) as { test: boolean }).test).toBe(false);
  });

  test("creates with custom pilot classes", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "PG Open",
      category: "pg",
      pilot_classes: ["open", "sport", "floater"],
      default_pilot_class: "sport",
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.pilot_classes).toEqual(["open", "sport", "floater"]);
    expect(data.default_pilot_class).toBe("sport");
  });

  test("creates with GAP parameters, stripping legacy pre-2026 keys", async () => {
    const gapParams = {
      // Legacy keys from pre-2026 editions — accepted but stripped, since
      // the S7F 2026 edition fixes their values.
      nominalLaunch: 0.96,
      nominalGoal: 0.2,
      // Live 2026-surface keys.
      nominalDistance: 70000,
      nominalTime: 5400,
      minimumDistance: 5000,
      scoring: "HG",
      useLeading: true,
      useArrival: true,
    };
    const res = await authRequest("POST", "/api/comp", {
      name: "GAP Comp",
      category: "hg",
      gap_params: gapParams,
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    const { nominalLaunch: _nl, nominalGoal: _ng, ...kept } = gapParams;
    expect(data.gap_params).toEqual(kept);
  });

  test("caller becomes first admin", async () => {
    const compId = await createComp();

    const row = await env.DB.prepare(
      "SELECT user_id FROM comp_admin"
    ).first();
    expect(row!.user_id).toBe("user-1");
  });

  test("rejects if default_pilot_class not in pilot_classes", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Bad Comp",
      category: "hg",
      pilot_classes: ["open"],
      default_pilot_class: "novice",
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    // In the organiser's words: the class, the classes there are, and why.
    expect(data.error).toBe(
      `"novice" is not one of this competition's pilot classes (open), so it cannot be the default pilot class.`
    );
    // Names the input it refuses, so a form can show it under that field.
    expect(data.field).toBe("default_pilot_class");
  });

  // The new-competition page (pages/NewCompPage.tsx) shows each of these
  // under the field it is about, by the `field` the refusal names.
  test("each refusal of a specific input names its field", async () => {
    // A schema failure names its path — a pilot class by its place in the list.
    const badClass = await authRequest("POST", "/api/comp", {
      name: "Bad Class",
      category: "hg",
      pilot_classes: ["open", "<b>"],
    });
    expect(badClass.status).toBe(400);
    expect(((await badClass.json()) as { field?: string }).field).toBe("pilot_classes.1");

    const noName = await authRequest("POST", "/api/comp", { name: "", category: "hg" });
    expect(noName.status).toBe(400);
    expect(((await noName.json()) as { field?: string }).field).toBe("name");

    // The route's own check on the FAI Class 2 list.
    const class2 = await authRequest("POST", "/api/comp", {
      name: "C2",
      category: "hg",
      pilot_classes: ["open"],
      gap_params: {
        nominalTime: 5400, minimumDistance: 5000, scoring: "HG",
        useLeading: true, useArrival: true, hgClass2Classes: ["floater"],
      },
    });
    expect(class2.status).toBe(400);
    expect(((await class2.json()) as { field?: string }).field).toBe(
      "gap_params.hgClass2Classes"
    );
  });

  test("rejects unauthenticated requests", async () => {
    const res = await request("POST", "/api/comp", {
      body: { name: "No Auth", category: "hg" },
    });
    expect(res.status).toBe(401);
  });

  test("validates name is required", async () => {
    const res = await authRequest("POST", "/api/comp", { category: "hg" });
    expect(res.status).toBe(400);
  });

  test("validates category enum", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Bad Cat",
      category: "invalid",
    });
    expect(res.status).toBe(400);
  });

  test("rejects name exceeding 128 chars", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "x".repeat(200),
      category: "hg",
    });
    expect(res.status).toBe(400);
  });

  test("rejects duplicate pilot classes", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Dup Classes",
      category: "hg",
      pilot_classes: ["open", "open"],
    });
    expect(res.status).toBe(400);
  });

  test("validation failures return a readable string error, not a ZodError object", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Bad Zone",
      category: "hg",
      timezone: "Mars/OlympusMons",
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: unknown };
    expect(typeof data.error).toBe("string");
    expect(data.error).toContain("timezone");
    expect(data.error).toContain("valid timezone");
  });

  test("string error names the offending field on nested paths", async () => {
    const comp = await authRequest("POST", "/api/comp", {
      name: "Email Comp",
      category: "hg",
    });
    const { comp_id } = (await comp.json()) as { comp_id: string };
    const res = await authRequest("PATCH", `/api/comp/${comp_id}`, {
      admin_emails: ["admin@example.com", "not-an-email"],
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: unknown; field?: unknown };
    expect(typeof data.error).toBe("string");
    expect(data.error).toBe("admin_emails.1: Invalid email address");
    expect(data.field).toBe("admin_emails.1");
  });

  test("a default class outside the class list is refused, naming the field", async () => {
    const comp = await authRequest("POST", "/api/comp", {
      name: "Default Class Comp",
      category: "hg",
      pilot_classes: ["open", "sport"],
    });
    const { comp_id } = (await comp.json()) as { comp_id: string };
    const res = await authRequest("PATCH", `/api/comp/${comp_id}`, {
      pilot_classes: ["open"],
      default_pilot_class: "sport",
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    // Against the classes as they will be after this save, not before it.
    expect(data.error).toBe(
      `"sport" is not one of this competition's pilot classes (open), so it cannot be the default pilot class.`
    );
    // So the settings page puts it under the Default pilot class field.
    expect(data.field).toBe("default_pilot_class");
  });
});

// ── GET /api/comp ───────────────────────────────────────────────────────────

describe("GET /api/comp", () => {
  test("returns empty list when no comps exist", async () => {
    const res = await authRequest("GET", "/api/comp");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { comps: unknown[] };
    expect(data.comps).toEqual([]);
  });

  test("returns admin comps for authenticated user", async () => {
    await createComp({ name: "My Comp" });

    const res = await authRequest("GET", "/api/comp");
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      comps: Array<{ name: string; is_admin: boolean }>;
    };
    expect(data.comps.length).toBe(1);
    expect(data.comps[0].name).toBe("My Comp");
    expect(data.comps[0].is_admin).toBe(true);
  });

  test("returns public (non-test) comps for anonymous users", async () => {
    await createComp({ name: "Public Comp" });

    const res = await request("GET", "/api/comp");
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      comps: Array<{ name: string; is_admin: boolean }>;
    };
    expect(data.comps.length).toBe(1);
    expect(data.comps[0].name).toBe("Public Comp");
    expect(data.comps[0].is_admin).toBe(false);
  });

  test("hides test comps from anonymous users", async () => {
    await createComp({ name: "Secret", test: true });

    const res = await request("GET", "/api/comp");
    const data = (await res.json()) as { comps: unknown[] };
    expect(data.comps.length).toBe(0);
  });

  test("shows test comps to their admin", async () => {
    await createComp({ name: "Secret", test: true });

    const res = await authRequest("GET", "/api/comp");
    const data = (await res.json()) as {
      comps: Array<{ name: string; test: boolean }>;
    };
    expect(data.comps.length).toBe(1);
    expect(data.comps[0].test).toBe(true);
  });

  test("sorts by most recent event first, creation date for task-less comps", async () => {
    // Created oldest-event-last so creation order and event order disagree.
    const recentId = await createComp({ name: "Recent Event" });
    await createTask(recentId, { task_date: "2026-06-01" });
    const noTasksId = await createComp({ name: "No Tasks" });
    const oldId = await createComp({ name: "Old Event" });
    await createTask(oldId, { task_date: "2020-05-10" });

    const res = await authRequest("GET", "/api/comp");
    const data = (await res.json()) as { comps: Array<{ name: string }> };
    // "No Tasks" falls back to its creation timestamp (today), which
    // outranks both events' task dates.
    expect(data.comps.map((c) => c.name)).toEqual([
      "No Tasks",
      "Recent Event",
      "Old Event",
    ]);
  });
});

describe("GET /api/comp?admin=1", () => {
  // The point popup on every map asks this to offer "Add waypoint to …"
  // (frontend analysis/map-add-waypoint.ts): only what the caller manages.
  test("lists only the caller's own comps, hidden ones included", async () => {
    await createComp({ name: "Mine" });
    await createComp({ name: "My Draft", test: true });
    await request("POST", "/api/comp", {
      user: "user-2",
      body: { name: "Someone Else's", category: "hg", test: false },
    });

    const all = (await (await authRequest("GET", "/api/comp")).json()) as {
      comps: Array<{ name: string }>;
    };
    expect(all.comps.map((c) => c.name)).toContain("Someone Else's");

    const res = await authRequest("GET", "/api/comp?admin=1");
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      comps: Array<{ name: string; is_admin: boolean }>;
    };
    expect(data.comps.map((c) => c.name).sort()).toEqual(["Mine", "My Draft"]);
    expect(data.comps.every((c) => c.is_admin)).toBe(true);
  });

  test("lists nothing for a visitor who is signed out", async () => {
    await createComp({ name: "Public Comp" });
    const res = await request("GET", "/api/comp?admin=1");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { comps: unknown[] };
    expect(data.comps).toEqual([]);
  });
});

// ── GET /api/comp/:comp_id ──────────────────────────────────────────────────

describe("GET /api/comp/:comp_id", () => {
  test("returns comp details with tasks, admins, pilot count", async () => {
    const compId = await createComp({ name: "Detail Comp", category: "pg" });

    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Detail Comp");
    expect(data.comp_id).toBe(compId);
    expect(Array.isArray(data.admins)).toBe(true);
    expect(
      (data.admins as Array<{ email: string }>)[0].email
    ).toBe("pilot@test.com");
    expect(Array.isArray(data.tasks)).toBe(true);
    expect(data.pilot_count).toBe(0);
    expect(Array.isArray(data.class_coverage_warnings)).toBe(true);
  });

  test("returns 404 for non-existent comp", async () => {
    const fakeId = encodeId(ALPHABET, 99999);
    const res = await authRequest("GET", `/api/comp/${fakeId}`);
    expect(res.status).toBe(404);
  });

  test("returns 400 for invalid sqid", async () => {
    const res = await authRequest("GET", "/api/comp/!!!!");
    expect(res.status).toBe(400);
  });

  test("hides test comp from non-admin", async () => {
    const compId = await createComp({ name: "Secret", test: true });

    // user-2 is not an admin
    const res = await request("GET", `/api/comp/${compId}`, {
      user: "user-2",
    });
    expect(res.status).toBe(404);
  });

  test("shows test comp to its admin", async () => {
    const compId = await createComp({ name: "Secret", test: true });

    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
  });

  test("allows anonymous access to non-test comp", async () => {
    const compId = await createComp({ name: "Public" });

    const res = await request("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { name: string };
    expect(data.name).toBe("Public");
  });

  test("flags GAP tasks defined without SSS/ESS turnpoint types", async () => {
    const compId = await createComp({ name: "Fallback Comp" });
    const taskId = await createTask(compId);

    // A realistic mis-set task: turnpoints exist but nobody marked SSS/ESS
    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      xctsk: {
        taskType: "CLASSIC",
        version: 1,
        turnpoints: [
          { type: "TAKEOFF", radius: 400, waypoint: { name: "Launch", lat: -37.0, lon: 144.0 } },
          { radius: 400, waypoint: { name: "TP1", lat: -37.1, lon: 144.1 } },
          { radius: 400, waypoint: { name: "Goal", lat: -37.2, lon: 144.2 } },
        ],
      },
    });

    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      tasks: Array<{ missing_sss: boolean; missing_ess: boolean }>;
    };
    expect(data.tasks[0].missing_sss).toBe(true);
    expect(data.tasks[0].missing_ess).toBe(true);
  });

  test("no speed-section flags when SSS/ESS are typed or no task is defined", async () => {
    const compId = await createComp({ name: "Well Set Comp" });
    const typedTaskId = await createTask(compId, { name: "Typed" });
    await createTask(compId, { name: "Empty" });

    await authRequest("PATCH", `/api/comp/${compId}/task/${typedTaskId}`, {
      xctsk: {
        taskType: "CLASSIC",
        version: 1,
        turnpoints: [
          { type: "SSS", radius: 1000, waypoint: { name: "Start", lat: -37.0, lon: 144.0 } },
          { type: "ESS", radius: 400, waypoint: { name: "Goal", lat: -37.1, lon: 144.1 } },
        ],
      },
    });

    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      tasks: Array<{ name: string; missing_sss: boolean; missing_ess: boolean; line_goal: boolean }>;
    };
    for (const task of data.tasks) {
      expect(task.missing_sss).toBe(false);
      expect(task.missing_ess).toBe(false);
      expect(task.line_goal).toBe(false);
    }
  });

  test("returns setup-guide signals: waypoint_count and settings_reviewed", async () => {
    const compId = await createComp();

    // Fresh comp: no waypoints, settings never saved.
    let res = await authRequest("GET", `/api/comp/${compId}`);
    let data = (await res.json()) as {
      waypoint_count: number;
      settings_reviewed: boolean;
    };
    expect(data.waypoint_count).toBe(0);
    expect(data.settings_reviewed).toBe(false);

    await authRequest("PUT", `/api/comp/${compId}/waypoints`, {
      waypoints: [
        { code: "A01", name: "Launch", latitude: -36.5, longitude: 147.0, altitude: 500, radius: 400 },
        { code: "A02", name: "Goal", latitude: -36.6, longitude: 147.1, altitude: 200, radius: 1000 },
      ],
    });

    res = await authRequest("GET", `/api/comp/${compId}`);
    data = (await res.json()) as typeof data;
    expect(data.waypoint_count).toBe(2);
  });

  test("flags a task with a LINE goal (informational badge)", async () => {
    const compId = await createComp({ name: "Line Goal Comp" });
    const taskId = await createTask(compId);

    await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, {
      xctsk: {
        taskType: "CLASSIC",
        version: 1,
        turnpoints: [
          { type: "SSS", radius: 1000, waypoint: { name: "Start", lat: -37.0, lon: 144.0 } },
          { type: "ESS", radius: 400, waypoint: { name: "Goal", lat: -37.1, lon: 144.1 } },
        ],
        goal: { type: "LINE" },
      },
    });

    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      tasks: Array<{ line_goal: boolean }>;
    };
    expect(data.tasks[0].line_goal).toBe(true);
  });
});

// ── PATCH /api/comp/:comp_id ────────────────────────────────────────────────

describe("PATCH /api/comp/:comp_id", () => {
  test("updates comp name", async () => {
    const compId = await createComp({ name: "Original" });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      name: "Updated",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { name: string };
    expect(data.name).toBe("Updated");

    // Verify in D1
    const row = await env.DB.prepare("SELECT name FROM comp").first();
    expect(row!.name).toBe("Updated");
  });

  test("any settings save flips settings_reviewed (setup guide)", async () => {
    const compId = await createComp();

    // Even a PATCH that changes nothing counts as a review.
    const res = await authRequest("PATCH", `/api/comp/${compId}`, {});
    expect(res.status).toBe(200);

    const detail = (await (
      await authRequest("GET", `/api/comp/${compId}`)
    ).json()) as { settings_reviewed: boolean };
    expect(detail.settings_reviewed).toBe(true);
  });

  test("updates category", async () => {
    const compId = await createComp({ category: "hg" });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      category: "pg",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { category: string };
    expect(data.category).toBe("pg");
  });

  test("updates pilot classes", async () => {
    const compId = await createComp();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open", "sport"],
      default_pilot_class: "sport",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      pilot_classes: string[];
      default_pilot_class: string;
    };
    expect(data.pilot_classes).toEqual(["open", "sport"]);
    expect(data.default_pilot_class).toBe("sport");
  });

  test("rejects non-admin updates", async () => {
    const compId = await createComp();

    const res = await request("PATCH", `/api/comp/${compId}`, {
      body: { name: "Hacked" },
      user: "user-2",
    });
    expect(res.status).toBe(403);
  });

  test("rejects unauthenticated updates", async () => {
    const compId = await createComp();

    const res = await request("PATCH", `/api/comp/${compId}`, {
      body: { name: "Hacked" },
    });
    expect(res.status).toBe(401);
  });

  test("updates admin list via emails", async () => {
    const compId = await createComp();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["pilot@test.com", "admin2@test.com"],
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      admins: Array<{ email: string }>;
    };
    expect(data.admins.length).toBe(2);
    expect(data.admins.map((a) => a.email)).toEqual(["pilot@test.com", "admin2@test.com"]);

    // Verify in D1
    const rows = await env.DB.prepare(
      "SELECT user_id FROM comp_admin ORDER BY user_id"
    ).all();
    expect(rows.results.length).toBe(2);
  });

  // The list used to come back in user id order, whatever was typed.
  test("keeps the admins in the order they were typed", async () => {
    const compId = await createComp();
    const shown = async () => {
      const res = await request("GET", `/api/comp/${compId}`);
      return ((await res.json()) as { admins: Array<{ email: string }> }).admins.map((a) => a.email);
    };

    for (const typed of [
      ["pilot3@test.com", "pilot@test.com", "admin2@test.com"],
      ["admin2@test.com", "pilot3@test.com", "pilot@test.com"],
    ]) {
      const res = await authRequest("PATCH", `/api/comp/${compId}`, { admin_emails: typed });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { admins: Array<{ email: string }> };
      expect(data.admins.map((a) => a.email)).toEqual(typed);
      expect(await shown()).toEqual(typed);
    }
  });

  test("an address typed twice is one admin, where it was typed first", async () => {
    const compId = await createComp();
    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["admin2@test.com", "pilot@test.com", "Admin2@test.com"],
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { admins: Array<{ email: string }> };
    expect(data.admins.map((a) => a.email)).toEqual(["admin2@test.com", "pilot@test.com"]);
  });

  // An account's address is stored lower-case. Typed with a capital, it named
  // nobody — refused when it was the only address, and silently left out of
  // the list when it was one of several.
  test("an admin's address matches whatever its capitals", async () => {
    const compId = await createComp();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["Pilot@Test.com", "ADMIN2@test.com"],
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { admins: Array<{ email: string }> };
    expect(data.admins.map((a) => a.email).sort()).toEqual([
      "admin2@test.com",
      "pilot@test.com",
    ]);
  });

  test("rejects admin_emails with no registered users, and saves nothing", async () => {
    // The Access page saves its switches, its close date and its admin list
    // in ONE request. The admin list used to be checked only after the comp
    // row and its audit lines were written, so a list naming nobody answered
    // 500 with half the form saved.
    const compId = await createComp({ close_date: "2030-01-01" });
    const id = decodeId(env.SQIDS_ALPHABET, compId)!;
    const row = () =>
      env.DB.prepare(
        "SELECT test, close_date, open_igc_upload, open_registration, settings_reviewed FROM comp WHERE comp_id = ?"
      )
        .bind(id)
        .first();
    const admins = () =>
      env.DB.prepare("SELECT user_id FROM comp_admin WHERE comp_id = ? ORDER BY user_id")
        .bind(id)
        .all();
    const rowBefore = await row();
    const adminsBefore = (await admins()).results;
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      test: true,
      open_registration: false,
      open_igc_upload: false,
      close_date: "2031-06-30",
      admin_emails: ["nobody@test.com"],
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string; field?: string };
    expect(data.error).toBe(
      "No GlideComp account uses nobody@test.com. Check the spelling, or ask them to sign in to GlideComp once, then save again."
    );
    // So the Access page puts it under the Admin emails field.
    expect(data.field).toBe("admin_emails");

    // Nothing written: not the switches, not the close date, not the admins,
    // and not a line in the public log claiming any of it.
    expect(await row()).toEqual(rowBefore);
    expect((await admins()).results).toEqual(adminsBefore);
    expect(await lastAuditId()).toBe(before);

    // More than one address, none of them an account: the same, in the plural.
    const many = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["nobody@test.com", "nobody-else@test.com"],
    });
    expect(many.status).toBe(400);
    expect(((await many.json()) as { error: string }).error).toBe(
      "No GlideComp account uses nobody@test.com or nobody-else@test.com. Check the spelling, or ask them to sign in to GlideComp once, then save again."
    );

    // One of them an account and one not: refused too, naming the one that is
    // not. It used to be left out without a word.
    const mixed = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["admin2@test.com", "nobody@test.com"],
    });
    expect(mixed.status).toBe(400);
    expect(await mixed.json()).toEqual({
      error: "No GlideComp account uses nobody@test.com. Check the spelling, or ask them to sign in to GlideComp once, then save again.",
      field: "admin_emails",
    });
    expect((await admins()).results).toEqual(adminsBefore);
    expect(await lastAuditId()).toBe(before);
  });

  test("an admin list replaces the old one, and the log counts who was written", async () => {
    const compId = await createComp();
    const id = decodeId(env.SQIDS_ALPHABET, compId)!;
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      admin_emails: ["admin2@test.com"],
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { admins: Array<{ email: string }> };
    expect(data.admins.map((a) => a.email)).toEqual(["admin2@test.com"]);
    const rows = await env.DB.prepare("SELECT user_id FROM comp_admin WHERE comp_id = ?")
      .bind(id)
      .all();
    expect(rows.results.length).toBe(1);
    expect(await compAuditLines(before)).toContain("Updated admin list (1 admin)");
  });

  test("rejects inconsistent default_pilot_class", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport"],
      default_pilot_class: "open",
    });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      default_pilot_class: "floater",
    });
    expect(res.status).toBe(400);
  });

  test("updates GAP parameters, allowing omitted nominalDistance", async () => {
    const compId = await createComp({ category: "pg" });

    const gapParams = {
      // nominalDistance omitted → scorer auto-computes per task
      nominalTime: 5400,
      minimumDistance: 4000,
      scoring: "PG",
      useLeading: true,
      useArrival: false,
    };
    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: gapParams,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { gap_params: Record<string, unknown> };
    expect(data.gap_params).toEqual(gapParams);
    expect(data.gap_params.nominalDistance).toBeUndefined();
  });

  test("writes specific audit lines for GAP parameter changes", async () => {
    const compId = await createComp({ category: "hg" });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: {
        nominalLaunch: 0.96,
        nominalGoal: 0.2,
        nominalTime: 6000,
        minimumDistance: 5000,
        scoring: "HG",
        useLeading: true,
        useArrival: true,
        distanceOrigin: "start",
        useDistanceDifficulty: false,
      },
    });
    expect(res.status).toBe(200);

    const descriptions = await compAuditLines(before);
    expect(descriptions).toContain("Disabled HG distance difficulty (pure linear distance points)");
    expect(descriptions).toContain("Changed nominal time from 90 min to 100 min");
    expect(descriptions).toContain('Changed distance origin from "takeoff" to "start"');
    // Leading and arrival were ALREADY on — they are the official HG defaults
    // this comp was being scored with, even though its gap_params was null.
    // Saying otherwise is issue #633.
    expect(descriptions).not.toContain("Enabled leading (departure) points");
    expect(descriptions).not.toContain("Enabled arrival points");
    // No generic catch-all line
    expect(descriptions).not.toContain("Updated GAP scoring parameters");
  });

  // ── FAI HG Class 2 (S7F §11, issue #601) ─────────────────────────────────
  test("audits each class marked or unmarked as FAI Class 2", async () => {
    const compId = await createComp({
      category: "hg",
      pilot_classes: ["open", "rigid", "sport"],
      default_pilot_class: "open",
    });
    const base = { nominalTime: 5400, minimumDistance: 5000, scoring: "HG", useLeading: true, useArrival: true };

    let before = await lastAuditId();
    let res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: { ...base, hgClass2Classes: ["rigid", "sport"] },
    });
    expect(res.status).toBe(200);
    let lines = await compAuditLines(before);
    expect(lines).toContain('Marked class "rigid" as FAI hang-gliding Class 2 (no arrival points, S7F §11)');
    expect(lines).toContain('Marked class "sport" as FAI hang-gliding Class 2 (no arrival points, S7F §11)');

    before = await lastAuditId();
    res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: { ...base, hgClass2Classes: ["rigid"] },
    });
    expect(res.status).toBe(200);
    lines = await compAuditLines(before);
    expect(lines).toEqual([
      'Unmarked class "sport" as FAI hang-gliding Class 2 (arrival points as configured)',
    ]);

    // Re-saving the same list moves nothing, so it says nothing.
    before = await lastAuditId();
    res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: { ...base, hgClass2Classes: ["rigid"] },
    });
    expect(res.status).toBe(200);
    expect(await compAuditLines(before)).toEqual([]);
  });

  test("rejects a Class 2 list naming a class the comp does not have", async () => {
    const compId = await createComp({ category: "hg", pilot_classes: ["open"] });
    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: {
        nominalTime: 5400, minimumDistance: 5000, scoring: "HG",
        useLeading: true, useArrival: true, hgClass2Classes: ["rigid"],
      },
    });
    expect(res.status).toBe(400);
    const refusal = (await res.json()) as { error: string; field?: string };
    // In the words of the Scoring page's "FAI Class 2 classes" field.
    expect(refusal.error).toBe(
      `"rigid" is not one of this competition's pilot classes (open), so it cannot fly FAI Class 2.`
    );
    // Named, so the settings page puts it under the Class 2 field.
    expect(refusal.field).toBe("gap_params.hgClass2Classes");

    // The create route asks the same question in the same words.
    const created = await authRequest("POST", "/api/comp", {
      name: "C2", category: "hg", pilot_classes: ["open"],
      gap_params: {
        nominalTime: 5400, minimumDistance: 5000, scoring: "HG",
        useLeading: true, useArrival: true, hgClass2Classes: ["floater", "rigid"],
      },
    });
    expect(created.status).toBe(400);
    expect(((await created.json()) as { error: string }).error).toBe(
      `"floater" and "rigid" are not among this competition's pilot classes (open), so they cannot fly FAI Class 2.`
    );
  });

  // ── The first settings save on an untouched comp (issue #633) ────────────
  //
  // Until somebody saves settings once, a comp's gap_params is null and the
  // scorer resolves it through the official per-category defaults. The audit
  // description used to resolve it through the raw engine baseline instead,
  // where leading/arrival/difficulty are OFF — so the first save announced
  // changes nobody made and rescored every task to identical numbers.

  /**
   * What the Settings dialog sends for a comp that has never saved: the
   * effective values it displays, which are the defaults the scorer is
   * already using. Nominal distance stays "auto" (null).
   */
  function untouchedSettings(category: "hg" | "pg") {
    const d = defaultsFor(category);
    return {
      scoring: d.scoring,
      nominalDistance: null,
      nominalTime: d.nominalTime,
      minimumDistance: d.minimumDistance,
      useLeading: d.useLeading,
      useArrival: d.useArrival,
      leadingTimeRatio: d.leadingTimeRatio,
      distanceOrigin: d.distanceOrigin,
      useDistanceDifficulty: d.useDistanceDifficulty,
      jumpTheGunFactor: d.jumpTheGunFactor,
      jumpTheGunMaxSeconds: d.jumpTheGunMaxSeconds,
      essNotGoalFactor: d.essNotGoalFactor,
    };
  }

  for (const category of ["hg", "pg"] as const) {
    test(`a first ${category.toUpperCase()} save that keeps the defaults writes no GAP audit lines and no score bump`, async () => {
      const compId = await createComp({ category });
      const taskId = decodeId(
        ALPHABET,
        await createTask(compId, { xctsk: JSON.parse(env.SAMPLE_TASK_XCTSK) })
      )!;
      const revBefore = await inputsRev(taskId);
      const before = await lastAuditId();

      const res = await authRequest("PATCH", `/api/comp/${compId}`, {
        gap_params: untouchedSettings(category),
      });
      expect(res.status).toBe(200);

      // The row is written (Save stays idempotent) but nothing moved.
      expect(await compAuditLines(before)).toEqual([]);
      expect(await inputsRev(taskId)).toBe(revBefore);
    });
  }

  test("an open-distance comp's first save is silent too", async () => {
    // The Settings dialog HIDES the Advanced section for an open-distance
    // comp but still submits gap_params, so an organiser who never sees a
    // GAP knob used to get the same phantom leading/arrival lines — on a
    // competition whose scores those parameters do not touch at all.
    const compId = await createComp({
      category: "hg",
      scoring_format: "open_distance",
    });
    // An open-distance task is one TAKEOFF turnpoint — the full sample route
    // is rejected by the format's own validation.
    const sample = JSON.parse(env.SAMPLE_TASK_XCTSK) as {
      turnpoints: Array<{ radius: number; waypoint: unknown }>;
    };
    const taskId = decodeId(
      ALPHABET,
      await createTask(compId, {
        xctsk: {
          taskType: "OPEN-DISTANCE",
          version: 1,
          earthModel: "WGS84",
          turnpoints: [
            { type: "TAKEOFF", radius: 400, waypoint: sample.turnpoints[0].waypoint },
          ],
        },
      })
    )!;
    const revBefore = await inputsRev(taskId);
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      scoring_format: "open_distance",
      gap_params: untouchedSettings("hg"),
    });
    expect(res.status).toBe(200);

    expect(await compAuditLines(before)).toEqual([]);
    expect(await inputsRev(taskId)).toBe(revBefore);
  });

  test("a save that changes only the nominal distance logs only that", async () => {
    const compId = await createComp({ category: "hg" });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: { ...untouchedSettings("hg"), nominalDistance: 60000 },
    });
    expect(res.status).toBe(200);

    expect(await compAuditLines(before)).toEqual([
      "Changed nominal distance from auto (per task) to 60 km",
    ]);
  });

  test("switching wing describes the parameters that really moved", async () => {
    // A PG comp that never saved: leading on, arrival off, pure-linear
    // distance, 26% leading-time ratio. Switching to HG turns arrival and
    // difficulty on and moves the ratio — and says so, once each.
    const compId = await createComp({ category: "pg" });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      category: "hg",
      gap_params: untouchedSettings("hg"),
    });
    expect(res.status).toBe(200);

    const descriptions = await compAuditLines(before);
    expect(descriptions).toContain("Changed wing from Paragliding to Hang Gliding");
    // The scoring class is the wing's copy inside the formula, so the line
    // above is the whole record of it — no second sentence saying it again.
    expect(descriptions).not.toContain('Changed scoring class from "PG" to "HG"');
    expect(descriptions).toContain("Enabled arrival points");
    expect(descriptions).toContain("Enabled HG distance difficulty");
    expect(descriptions).toContain(
      'Changed leading-time ratio from "26%" to "17.5%"'
    );
    // Leading is on for both disciplines, so the switch does not touch it.
    expect(descriptions).not.toContain("Enabled leading (departure) points");
  });

  // ── The wing is the global setting; gap_params.scoring is its copy ────────
  //
  // The read side lets a stored `scoring` outrank the wing
  // (resolveCompGapParams merges stored over defaultsFor), so the two must
  // never be allowed to disagree. Every write derives the copy.

  test("moving the wing alone is one sentence", async () => {
    // No stored gap_params to move, so the wing's own line is the whole
    // record — the per-wing profile it selects is what the sentence means.
    const compId = await createComp({ category: "hg" });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      category: "pg",
    });
    expect(res.status).toBe(200);

    expect(await compAuditLines(before)).toEqual([
      "Changed wing from Hang Gliding to Paragliding",
    ]);
  });

  test("a gap_params write takes its scoring class from the wing", async () => {
    // A PG comp told, over the API, that its formula is HG. The wing wins:
    // what gets STORED follows it, so nothing downstream can be handed a
    // scoring class the competition's own Wing contradicts.
    const compId = await createComp({ category: "pg" });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: { ...untouchedSettings("pg"), scoring: "HG" },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { gap_params: { scoring: string } };
    expect(data.gap_params.scoring).toBe("PG");

    const row = await env.DB.prepare("SELECT gap_params FROM comp").first<{
      gap_params: string;
    }>();
    expect(JSON.parse(row!.gap_params).scoring).toBe("PG");
  });

  test("creating a comp takes its scoring class from the wing too", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Mismatched",
      category: "pg",
      gap_params: { ...untouchedSettings("pg"), scoring: "HG" },
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as { gap_params: { scoring: string } };
    expect(data.gap_params.scoring).toBe("PG");

    const row = await env.DB.prepare("SELECT gap_params FROM comp").first<{
      gap_params: string;
    }>();
    expect(JSON.parse(row!.gap_params).scoring).toBe("PG");
  });

  test("moving the wing rewrites a stored scoring class the body never sent", async () => {
    // The case that would otherwise strand the copy: PATCH the wing alone on
    // a comp that HAS stored gap_params. Left behind on the old wing, the
    // stored value would outrank the new one at scoring time.
    const compId = await createComp({
      category: "hg",
      gap_params: untouchedSettings("hg"),
    });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      category: "pg",
    });
    expect(res.status).toBe(200);

    const row = await env.DB.prepare("SELECT gap_params FROM comp").first<{
      gap_params: string;
    }>();
    expect(JSON.parse(row!.gap_params).scoring).toBe("PG");
    // Still one sentence: the rewrite follows the wing, so it is not a
    // separate change to report.
    expect(await compAuditLines(before)).toEqual([
      "Changed wing from Hang Gliding to Paragliding",
    ]);
  });

  test("clearing gap_params that already held the defaults is a no-op", async () => {
    const compId = await createComp({
      category: "hg",
      gap_params: untouchedSettings("hg"),
    });
    const taskId = decodeId(
      ALPHABET,
      await createTask(compId, { xctsk: JSON.parse(env.SAMPLE_TASK_XCTSK) })
    )!;
    const revBefore = await inputsRev(taskId);
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: null,
    });
    expect(res.status).toBe(200);

    expect(await compAuditLines(before)).toEqual([]);
    expect(await inputsRev(taskId)).toBe(revBefore);
  });

  test("clearing gap_params that held an override is one reset line", async () => {
    const compId = await createComp({
      category: "hg",
      gap_params: { ...untouchedSettings("hg"), useArrival: false },
    });
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      gap_params: null,
    });
    expect(res.status).toBe(200);

    expect(await compAuditLines(before)).toEqual([
      "Reset GAP scoring parameters to defaults",
    ]);
  });
});

// ── The comp's classes change, and its tasks' with them ────────────────────

describe("PATCH /api/comp/:comp_id — a dropped or added class and the tasks", () => {
  /** A task's classes as stored, sorted. */
  async function taskClasses(taskId: number): Promise<string[]> {
    const rows = await env.DB.prepare(
      "SELECT pilot_class FROM task_class WHERE task_id = ? ORDER BY pilot_class"
    )
      .bind(taskId)
      .all<{ pilot_class: string }>();
    return rows.results.map((r) => r.pilot_class);
  }

  /** Task-level audit lines written after `afterId`, as "name: sentence". */
  async function taskAuditLines(afterId: number): Promise<string[]> {
    const rows = await env.DB.prepare(
      `SELECT subject_name, description FROM audit_log
       WHERE subject_type = 'task' AND audit_id > ? ORDER BY subject_name`
    )
      .bind(afterId)
      .all<{ subject_name: string; description: string }>();
    return rows.results.map((r) => `${r.subject_name}: ${r.description}`);
  }

  const id = (sqid: string) => decodeId(ALPHABET, sqid)!;

  test("removing a class takes it off each task, logs each task and rescores only those", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "floater"],
      default_pilot_class: "open",
    });
    const both = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open", "floater"] }));
    const openOnly = id(await createTask(compId, { name: "Day 2", pilot_classes: ["open"] }));
    const before = await lastAuditId();
    const openOnlyRev = await inputsRev(openOnly);
    const bothRev = await inputsRev(both);

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(both)).toEqual(["open"]);
    expect(await taskClasses(openOnly)).toEqual(["open"]);
    // The comp's line, and one line for the task that changed, in the words a
    // task's own save uses.
    expect(await compAuditLines(before)).toEqual([
      "Changed pilot classes from [open, floater] to [open]",
    ]);
    expect(await taskAuditLines(before)).toEqual([
      "Day 1: Changed pilot classes from [floater, open] to [open]",
    ]);
    // Who a task scores is a scoring input: the task that lost a class is
    // marked stale, and the one that did not is left alone.
    expect(await inputsRev(both)).not.toBe(bothRev);
    expect(await inputsRev(openOnly)).toBe(openOnlyRev);
  });

  test("a task whose only class is the dropped one is left alone", async () => {
    // Taking it would leave a task that scores nobody. It keeps its class,
    // and the task list keeps its warning.
    const compId = await createComp({
      pilot_classes: ["open", "floater"],
      default_pilot_class: "open",
    });
    const floaterOnly = id(
      await createTask(compId, { name: "Floater day", pilot_classes: ["floater"] })
    );
    const before = await lastAuditId();
    const rev = await inputsRev(floaterOnly);

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(floaterOnly)).toEqual(["floater"]);
    expect(await taskAuditLines(before)).toEqual([]);
    expect(await inputsRev(floaterOnly)).toBe(rev);
  });

  test("restating the classes clears a class that was dropped before", async () => {
    // The task list's "Remove floater from N tasks": a comp that dropped the
    // class before this rule existed sends its classes as they stand.
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));
    await env.DB.prepare("INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'floater')")
      .bind(taskId)
      .run();
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(taskId)).toEqual(["open"]);
    // Nothing about the comp itself changed, so only the task has a line.
    expect(await compAuditLines(before)).toEqual([]);
    expect(await taskAuditLines(before)).toEqual([
      "Day 1: Changed pilot classes from [floater, open] to [open]",
    ]);
  });

  test("a save that does not state the classes leaves the tasks alone", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));
    await env.DB.prepare("INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'floater')")
      .bind(taskId)
      .run();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, { name: "Renamed" });
    expect(res.status).toBe(200);

    expect(await taskClasses(taskId)).toEqual(["floater", "open"]);
  });

  // ── The other way: a class the comp gains (issue #1049) ──

  test("a new class goes on the tasks set for the whole comp, when the save says so", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "sport"],
      default_pilot_class: "open",
    });
    const all = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open", "sport"] }));
    const some = id(await createTask(compId, { name: "Day 2", pilot_classes: ["sport"] }));
    const before = await lastAuditId();
    const allRev = await inputsRev(all);
    const someRev = await inputsRev(some);

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open", "sport", "floater"],
      add_classes_to_tasks: ["floater"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(all)).toEqual(["floater", "open", "sport"]);
    expect(await inputsRev(all)).not.toBe(allRev);
    // A task that is only for some classes stays as it is.
    expect(await taskClasses(some)).toEqual(["sport"]);
    expect(await inputsRev(some)).toBe(someRev);
    expect(await taskAuditLines(before)).toEqual([
      "Day 1: Changed pilot classes from [open, sport] to [floater, open, sport]",
    ]);
  });

  test("a new class stays off the tasks when the save does not say so", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));
    const before = await lastAuditId();
    const rev = await inputsRev(taskId);

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open", "floater"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(taskId)).toEqual(["open"]);
    expect(await taskAuditLines(before)).toEqual([]);
    expect(await inputsRev(taskId)).toBe(rev);
  });

  test("the same save sent again after the comp already has the class still adds it", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "floater"],
      default_pilot_class: "open",
    });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));
    const body = { pilot_classes: ["open", "floater"], add_classes_to_tasks: ["floater"] };

    expect((await authRequest("PATCH", `/api/comp/${compId}`, body)).status).toBe(200);
    expect(await taskClasses(taskId)).toEqual(["floater", "open"]);

    // And once it is there, again changes nothing.
    const before = await lastAuditId();
    const rev = await inputsRev(taskId);
    expect((await authRequest("PATCH", `/api/comp/${compId}`, body)).status).toBe(200);
    expect(await taskAuditLines(before)).toEqual([]);
    expect(await inputsRev(taskId)).toBe(rev);
  });

  test("one class off and one on is one change and one line for the task", async () => {
    const compId = await createComp({
      pilot_classes: ["open", "floater"],
      default_pilot_class: "open",
    });
    const taskId = id(
      await createTask(compId, { name: "Day 1", pilot_classes: ["open", "floater"] })
    );
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open", "sport"],
      add_classes_to_tasks: ["sport"],
    });
    expect(res.status).toBe(200);

    expect(await taskClasses(taskId)).toEqual(["open", "sport"]);
    expect(await taskAuditLines(before)).toEqual([
      "Day 1: Changed pilot classes from [floater, open] to [open, sport]",
    ]);
  });

  test("a task's only class is kept when the comp swaps it for the new one", async () => {
    // The organiser was asked about adding, not about taking the old one off.
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["sport"],
      default_pilot_class: "sport",
      add_classes_to_tasks: ["sport"],
    });
    expect(res.status).toBe(200);
    expect(await taskClasses(taskId)).toEqual(["open", "sport"]);
  });

  test("refuses to add a class the comp does not have, and saves nothing", async () => {
    const compId = await createComp({ pilot_classes: ["open"] });
    const taskId = id(await createTask(compId, { name: "Day 1", pilot_classes: ["open"] }));
    const before = await lastAuditId();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      pilot_classes: ["open", "sport"],
      add_classes_to_tasks: ["floater"],
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: '"floater" is not one of this competition\'s pilot classes (open, sport).',
      field: "pilot_classes",
    });
    expect(await taskClasses(taskId)).toEqual(["open"]);
    expect(await compAuditLines(before)).toEqual([]);
  });
});

// ── DELETE /api/comp/:comp_id ───────────────────────────────────────────────

describe("DELETE /api/comp/:comp_id", () => {
  test("deletes a comp and cascades", async () => {
    const compId = await createComp({ name: "Doomed" });

    const res = await authRequest("DELETE", `/api/comp/${compId}`);
    expect(res.status).toBe(200);

    // Verify comp is gone
    const getRes = await authRequest("GET", `/api/comp/${compId}`);
    expect(getRes.status).toBe(404);

    // Verify in D1 directly
    const row = await env.DB.prepare("SELECT COUNT(*) as cnt FROM comp").first<{ cnt: number }>();
    expect(row!.cnt).toBe(0);

    // Verify admin rows cascaded
    const adminRow = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM comp_admin"
    ).first<{ cnt: number }>();
    expect(adminRow!.cnt).toBe(0);
  });

  test("rejects unauthenticated delete", async () => {
    const compId = await createComp();

    const res = await request("DELETE", `/api/comp/${compId}`);
    expect(res.status).toBe(401);
  });

  test("rejects non-admin delete", async () => {
    const compId = await createComp();

    const res = await request("DELETE", `/api/comp/${compId}`, {
      user: "user-2",
    });
    expect(res.status).toBe(403);

    // Comp still exists
    const row = await env.DB.prepare("SELECT COUNT(*) as cnt FROM comp").first<{ cnt: number }>();
    expect(row!.cnt).toBe(1);
  });
});

// ── Comp timezone setting (#269 / #274) ─────────────────────────────────────

describe("Comp timezone setting", () => {
  const corryongTask = {
    taskType: "CLASSIC",
    version: 1,
    turnpoints: [
      {
        type: "TAKEOFF",
        radius: 400,
        waypoint: { name: "Launch", lat: -36.195, lon: 147.9 },
      },
    ],
  };

  test("defaults to null on create and round-trips an explicit value", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "TZ Comp",
      category: "hg",
    });
    const data = (await res.json()) as { timezone: unknown };
    expect(data.timezone).toBeNull();

    const res2 = await authRequest("POST", "/api/comp", {
      name: "TZ Comp 2",
      category: "hg",
      timezone: "Australia/Melbourne",
    });
    const data2 = (await res2.json()) as { timezone: unknown };
    expect(data2.timezone).toBe("Australia/Melbourne");
  });

  test("rejects a garbage timezone", async () => {
    const res = await authRequest("POST", "/api/comp", {
      name: "Bad TZ",
      category: "hg",
      timezone: "Not/AZone",
    });
    expect(res.status).toBe(400);

    const compId = await createComp();
    const patch = await authRequest("PATCH", `/api/comp/${compId}`, {
      timezone: "gibberish",
    });
    expect(patch.status).toBe(400);
  });

  test("PATCH sets the timezone and audit-logs the change", async () => {
    const compId = await createComp();

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      timezone: "Europe/Paris",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { timezone: unknown };
    expect(data.timezone).toBe("Europe/Paris");

    const auditRes = await request("GET", `/api/comp/${compId}/audit`, {
      user: "user-1",
    });
    const auditData = (await auditRes.json()) as {
      entries: Array<{ description: string }>;
    };
    expect(
      auditData.entries.some((e) =>
        e.description.includes('Set timezone to "Europe/Paris"')
      )
    ).toBe(true);
  });

  test("PATCH with null re-derives from the task location", async () => {
    const compId = await createComp({ timezone: "Europe/Paris" });
    await createTask(compId, { xctsk: corryongTask });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      timezone: null,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { timezone: unknown };
    expect(data.timezone).toBe("Australia/Melbourne");

    const auditRes = await request("GET", `/api/comp/${compId}/audit`, {
      user: "user-1",
    });
    const auditData = (await auditRes.json()) as {
      entries: Array<{ description: string }>;
    };
    expect(
      auditData.entries.some((e) =>
        e.description.includes("Reset timezone to automatic")
      )
    ).toBe(true);
  });

  test("PATCH with null clears the timezone when no task has a route", async () => {
    const compId = await createComp({ timezone: "Europe/Paris" });

    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      timezone: null,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { timezone: unknown };
    expect(data.timezone).toBeNull();
  });
});
