/**
 * The private record of a deleted competition (src/comp-deletion.ts,
 * migration 0045).
 *
 * The trigger writes nothing before 7 January 2027, and SQLite's clock cannot
 * be faked, so these tests swap in the shipped trigger with its date moved
 * into the past or the future. Everything else about it is as shipped.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { authRequest, clearCompData, createComp, createTask, request } from "./helpers";

const RECORDS_FROM = "2027-01-07";
let shipped: string;

async function recordFrom(date: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DROP TRIGGER comp_deletion_bd"),
    env.DB.prepare(shipped.replace(RECORDS_FROM, date)),
  ]);
}

beforeEach(async () => {
  await clearCompData();
  const row = await env.DB.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'comp_deletion_bd'"
  ).first<{ sql: string }>();
  shipped = row!.sql;
  await recordFrom("2000-01-01");
});

afterEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DROP TRIGGER IF EXISTS block_copy"),
    env.DB.prepare("DROP TRIGGER IF EXISTS block_record"),
  ]);
  await recordFrom(RECORDS_FROM);
});

async function records() {
  return (await env.DB.prepare("SELECT * FROM comp_deletion").all<Record<string, unknown>>()).results;
}

async function compIdOf(name: string): Promise<number> {
  const row = await env.DB.prepare("SELECT comp_id FROM comp WHERE name = ?").bind(name).first<{ comp_id: number }>();
  return row!.comp_id;
}

/** One track row and its file, without going through an upload. */
async function addTrack(compId: number, key: string): Promise<void> {
  await env.R2.put(key, "track");
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO comp_pilot (comp_id, registered_pilot_name, pilot_class) VALUES (?, 'Secret Pilot', 'open')"
    ).bind(compId),
    env.DB.prepare(
      `INSERT INTO task_track (task_id, comp_pilot_id, igc_filename, uploaded_at, file_size)
       SELECT (SELECT MIN(task_id) FROM task WHERE comp_id = ?1),
              (SELECT MIN(comp_pilot_id) FROM comp_pilot WHERE comp_id = ?1), ?2, '2026-01-05', 5`
    ).bind(compId, key),
  ]);
}

describe("the date gate", () => {
  test("the shipped trigger starts on the day the policy takes effect", () => {
    expect(shipped).toContain(`WHEN strftime('%Y-%m-%d', 'now') >= '${RECORDS_FROM}'`);
  });

  test("before that day a delete works and records nothing", async () => {
    await recordFrom("9999-01-01");
    const id = await createComp({ name: "Too early" });
    expect((await authRequest("DELETE", `/api/comp/${id}`)).status).toBe(200);
    expect((await authRequest("GET", `/api/comp/${id}`)).status).toBe(404);
    expect(await records()).toEqual([]);
  });
});

describe("from that day", () => {
  test("records which competition, when, how much and who", async () => {
    const id = await createComp({ name: "Doomed Cup", test: true });
    await createTask(id);
    await createTask(id, { name: "Task 2" });
    const compId = await compIdOf("Doomed Cup");
    await addTrack(compId, "c/doomed.igc");
    const { share_key } = (await env.DB.prepare("SELECT share_key FROM comp WHERE comp_id = ?")
      .bind(compId)
      .first<{ share_key: string }>())!;
    expect(share_key).toBeTruthy();

    const before = new Date().toISOString();
    expect((await authRequest("DELETE", `/api/comp/${id}`)).status).toBe(200);

    const rows = await records();
    expect(rows).toEqual([
      {
        deletion_id: expect.any(Number),
        comp_id: compId,
        comp_name: "Doomed Cup",
        was_hidden: 1,
        deleted_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
        task_count: 2,
        pilot_count: 1,
        track_count: 1,
        in_app: 1,
        actor_user_id: "user-1",
        actor_name: "Test Pilot",
      },
    ]);
    expect(String(rows[0].deleted_at) >= before).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(share_key);
    expect(JSON.stringify(rows)).not.toContain("Secret Pilot");
    expect(await env.R2.get("c/doomed.igc")).toBeNull();
  });

  test("a refused delete records nothing", async () => {
    const id = await createComp();
    expect((await request("DELETE", `/api/comp/${id}`, { user: "user-2" })).status).toBe(403);
    expect((await request("DELETE", `/api/comp/${id}`)).status).toBe(401);
    expect(await records()).toEqual([]);
  });

  test("if the record cannot be written, the competition and its files stay", async () => {
    const id = await createComp({ name: "Survivor" });
    await createTask(id);
    await addTrack(await compIdOf("Survivor"), "c/survivor.igc");
    await env.DB.prepare(
      `CREATE TRIGGER block_record BEFORE UPDATE ON comp_deletion
       BEGIN SELECT RAISE(ABORT, 'blocked'); END`
    ).run();

    expect((await authRequest("DELETE", `/api/comp/${id}`)).status).toBe(500);

    expect(await compIdOf("Survivor")).toBeGreaterThan(0);
    expect(await env.R2.get("c/survivor.igc").then((o) => o?.text())).toBe("track");
    expect(await records()).toEqual([]);
  });

  test("a competition deleted straight from the database is recorded, with nobody's name", async () => {
    await createComp({ name: "By hand" });
    await env.DB.prepare("DELETE FROM comp WHERE name = 'By hand'").run();
    expect(await records()).toMatchObject([
      { comp_name: "By hand", in_app: 0, actor_user_id: null, actor_name: null },
    ]);
  });

  test("a copy that failed part-way leaves no record", async () => {
    const id = await createComp({ name: "Source" });
    await env.DB.prepare(
      `CREATE TRIGGER block_copy BEFORE INSERT ON comp_admin
       BEGIN SELECT RAISE(ABORT, 'blocked'); END`
    ).run();
    expect((await authRequest("POST", `/api/comp/${id}/clone`, { name: "Copy" })).status).toBe(500);
    const left = await env.DB.prepare("SELECT name FROM comp").all();
    expect(left.results).toEqual([{ name: "Source" }]);
    expect(await records()).toEqual([]);
  });
});
