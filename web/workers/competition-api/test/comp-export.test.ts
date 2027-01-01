// Copying a whole competition between instances (docs/comp-transfer.md):
// the export routes here, and the dev-only importer in workers/dev-router
// that is their one reader. The importer is tested in this suite because this
// is where a real database with the real migrations is: a round trip through
// both halves is the only test that proves a column was not lost on the way.

import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  AUDIT_SUBJECT_REFS,
  NOT_TRANSFERRED,
  TRANSFER_TABLES,
  type CompManifest,
  type TransferRow,
} from "@glidecomp/worker-kit/comp-transfer";
import {
  TransferError,
  copiedTrackKey,
  importCompRows,
  importTrackBatch,
  previewImport,
  removeOtherFiles,
} from "../../dev-router/src/comp-import";
import { decodeId } from "../src/sqids";
import { fencedRoute } from "../src/middleware/mcp-fence";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  request,
  uploadRequest,
} from "./helpers";

const EXPORTER = "mcp.user-1.comp-export";

function withToken(path: string, token: string): Promise<Response> {
  return SELF.fetch(`https://test${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

async function clearAll(): Promise<void> {
  await clearCompData();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM task_pilot_status"),
    env.DB.prepare("DELETE FROM task_manual_flight"),
    env.DB.prepare(`DELETE FROM "user" WHERE id LIKE 'far-%' OR email LIKE '%@elsewhere.test'`),
  ]);
  const listed = await env.R2.list();
  if (listed.objects.length > 0) await env.R2.delete(listed.objects.map((o) => o.key));
}

interface Fixture {
  compRef: string;
  compId: number;
  /** The file of each task's day: the tracks are one of these two. */
  payloads: Uint8Array[];
}

/**
 * A competition with something in every table that travels: two organisers,
 * waypoints, two tasks, a claimed and an unclaimed registration, tracks (one
 * penalised, one removed), a status, a manual flight and an audit log.
 */
async function buildComp(): Promise<Fixture> {
  const compRef = await createComp({ name: "Far Comp", test: true, pilot_classes: ["open", "sport"] });
  const compId = decodeId(env.SQIDS_ALPHABET, compRef)!;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO comp_admin (comp_id, user_id, position) VALUES (?, 'user-2', 1)`).bind(compId),
    env.DB.prepare(`INSERT INTO comp_waypoints (comp_id, waypoints, updated_at) VALUES (?, ?, ?)`).bind(
      compId,
      JSON.stringify([{ code: "BEACH", name: "Beach", latitude: -36.1, longitude: 147.9, altitude: 0, radius: 400 }]),
      "2026-01-04T00:00:00Z"
    ),
    env.DB.prepare(`INSERT INTO pilot (user_id, name, phone, emergency_contact_name) VALUES ('user-3', 'Pilot Three', '0400 000 000', 'Next Of Kin')`),
  ]);

  const task1 = await createTask(compRef, { name: "Task 1" });
  const task2 = await createTask(compRef, { name: "Task 2", task_date: "2026-01-06", pilot_classes: ["open", "sport"] });

  const pilots: string[] = [];
  for (const body of [
    { registered_pilot_name: "Alice Unclaimed", pilot_class: "open", registered_pilot_civl_id: "46402", team_name: "Alpha Gliders" },
    { registered_pilot_name: "Pilot Three", pilot_class: "sport", registered_pilot_email: "pilot3@test.com" },
  ]) {
    const res = await authRequest("POST", `/api/comp/${compRef}/pilot`, body);
    expect(res.status, await res.clone().text()).toBe(201);
    pilots.push(((await res.json()) as { comp_pilot_id: string }).comp_pilot_id);
  }
  const [alice, three] = pilots.map((p) => decodeId(env.SQIDS_ALPHABET, p)!);
  await env.DB.prepare(
    `UPDATE comp_pilot SET pilot_id = (SELECT pilot_id FROM pilot WHERE user_id = 'user-3') WHERE comp_pilot_id = ?`
  )
    .bind(three)
    .run();

  // A file for each task's own day: a track is filed on the day it was flown.
  const day1 = await flightIgcPayload();
  const day2 = await flightIgcPayload("2026-01-06");
  for (const [task, pilot, payload] of [
    [task1, pilots[0], day1],
    [task1, pilots[1], day1],
    [task2, pilots[0], day2],
  ] as const) {
    const res = await uploadRequest(`/api/comp/${compRef}/task/${task}/igc/${pilot}`, payload, { user: "user-1" });
    expect(res.status, await res.clone().text()).toBe(201);
  }

  const t1 = decodeId(env.SQIDS_ALPHABET, task1)!;
  const t2 = decodeId(env.SQIDS_ALPHABET, task2)!;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE task_track SET penalty_points = 12.5, penalty_reason = 'Airspace', quality_override = 1
        WHERE task_id = ? AND comp_pilot_id = ?`
    ).bind(t1, alice),
    env.DB.prepare(`UPDATE task_track SET active = 0 WHERE task_id = ? AND comp_pilot_id = ?`).bind(t1, three),
    env.DB.prepare(
      `INSERT INTO task_pilot_status (comp_id, task_id, comp_pilot_id, status_key, note, set_by_user_id, set_by_name, set_at)
       VALUES (?, ?, ?, 'dnf', 'Did not launch', 'user-2', 'Admin Two', '2026-01-06T05:00:00Z')`
    ).bind(compId, t2, three),
    env.DB.prepare(
      `INSERT INTO task_manual_flight (task_id, comp_pilot_id, last_reached_tp_index, landing_lat, landing_lon,
                                       made_goal, duration_seconds, computed_distance, active, set_by_user_id, set_by_name, set_at)
       VALUES (?, ?, 1, -36, 148.25, 0, NULL, 12345.5, 1, 'user-1', 'Test Pilot', '2026-01-06T06:00:00Z')`
    ).bind(t2, three),
    env.DB.prepare(
      `INSERT INTO task_weather (task_id, weather_json, query_key, schema_version, provider_id, fetched_at)
       VALUES (?, '{"wind":[1,2]}', 'k', 3, 'test', '2026-01-06T07:00:00Z')`
    ).bind(t1),
    // An audit entry about a pilot who has since been deleted.
    env.DB.prepare(
      `INSERT INTO audit_log (comp_id, timestamp, actor_user_id, actor_name, subject_type, subject_id, subject_name, description)
       VALUES (?, '2026-01-06T08:00:00Z', NULL, 'Former Admin', 'pilot', 999999, 'Gone Pilot', 'Removed pilot "Gone Pilot"')`
    ).bind(compId),
  ]);

  return { compRef, compId, payloads: [day1, day2] };
}

async function exportManifest(compRef: string): Promise<CompManifest> {
  const res = await withToken(`/api/comp/${compRef}/export`, EXPORTER);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as CompManifest;
}

const NONCE = "abc123";

/** Copy every task's files through the importer, as the dev instance does. */
async function copyTracks(manifest: CompManifest): Promise<number> {
  let copied = 0;
  for (const batch of manifest.track_batches) {
    const res = await withToken(batch.path, EXPORTER);
    expect(res.status).toBe(200);
    copied += (await importTrackBatch(env.R2, res.body!, manifest.comp_id, NONCE)).copied;
  }
  return copied;
}

/**
 * A manifest with every id replaced by its position, so two exports of the
 * same competition under different ids compare equal. Rows are exported in
 * key order and imported in that order, so position survives the copy.
 */
function shape(manifest: CompManifest): Record<string, TransferRow[]> {
  const position: Record<string, Map<unknown, number>> = {};
  for (const table of TRANSFER_TABLES) {
    if (!table.key?.mints) continue;
    position[table.key.mints] = new Map(manifest.tables[table.name]!.map((r, i) => [r[table.key!.column], i]));
  }
  const emailOf = new Map(manifest.users.map((u) => [u.id, u.email]));
  const pilotEmail = new Map(manifest.pilots.map((p) => [p.pilot_id, emailOf.get(p.user_id)]));

  const out: Record<string, TransferRow[]> = {};
  for (const table of TRANSFER_TABLES) {
    out[table.name] = manifest.tables[table.name]!.map((original, i) => {
      const row: TransferRow = { ...original };
      if (table.key) row[table.key.column] = i;
      for (const [column, kind] of Object.entries(table.refs)) {
        const value = row[column];
        if (value === null) continue;
        if (kind === "user") row[column] = emailOf.get(String(value)) ?? `unknown:${String(value)}`;
        else if (kind === "pilot") row[column] = pilotEmail.get(Number(value)) ?? `unknown:${String(value)}`;
        else row[column] = position[kind]!.get(value) ?? null;
      }
      if (table.name === "audit_log" && row.subject_id !== null) {
        const kind = AUDIT_SUBJECT_REFS[String(row.subject_type)];
        if (kind) row.subject_id = position[kind]!.get(row.subject_id) ?? null;
      }
      if (table.name === "task_track") row.igc_filename = `file:${String(row.task_id)}:${String(row.comp_pilot_id)}`;
      if (table.name === "comp_admin") row.user_id = emailOf.get(String(original.user_id)) ?? String(original.user_id);
      return row;
    });
  }
  out.comp_admin!.sort((a, b) => String(a.user_id).localeCompare(String(b.user_id)));
  return out;
}

beforeEach(clearAll);

describe("who may export a competition", () => {
  test("an organiser may, by session or by a token with comp:export; nobody else", async () => {
    const { compRef } = await buildComp();

    expect((await authRequest("GET", `/api/comp/${compRef}/export`)).status).toBe(200);
    expect((await withToken(`/api/comp/${compRef}/export`, EXPORTER)).status).toBe(200);

    // Signed out, signed in as somebody else, and an organiser's token
    // without the scope: each refused, and none told the comp exists.
    expect((await request("GET", `/api/comp/${compRef}/export`)).status).toBe(401);
    expect((await request("GET", `/api/comp/${compRef}/export`, { user: "user-3" })).status).toBe(403);
    expect((await withToken(`/api/comp/${compRef}/export`, "mcp.user-3.comp-export")).status).toBe(403);
    const reader = await withToken(`/api/comp/${compRef}/export`, "mcp.user-1.comp-read_task-write");
    expect(reader.status).toBe(403);
    expect(((await reader.json()) as { code: string }).code).toBe("INSUFFICIENT_SCOPE");
  });

  test("the tracklog route is fenced the same way, and a token with comp:export reaches nothing else", async () => {
    const { compRef } = await buildComp();
    const manifest = await exportManifest(compRef);
    const path = manifest.track_batches[0]!.path;

    expect(fencedRoute("GET", path)?.scope).toBe("comp:export");
    expect((await withToken(path, EXPORTER)).status).toBe(200);
    expect((await request("GET", path, { user: "user-3" })).status).toBe(403);
    expect((await withToken(path, "mcp.user-1.comp-read")).status).toBe(403);

    // The export scope is not a reading scope: the comp's own page data is
    // outside it.
    expect((await withToken(`/api/comp/${compRef}`, EXPORTER)).status).toBe(403);
    expect((await withToken(`/api/comp/${compRef}/pilot`, EXPORTER)).status).toBe(403);
  });

  test("a task of another competition is not found under this one", async () => {
    const { compRef } = await buildComp();
    const other = await createComp({ name: "Other" });
    const otherTask = await createTask(other);
    expect((await authRequest("GET", `/api/comp/${compRef}/export/tracks/${otherTask}`)).status).toBe(404);
  });

  test("the answer is never shared-cached", async () => {
    const { compRef } = await buildComp();
    const res = await withToken(`/api/comp/${compRef}/export`, EXPORTER);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("what an export holds", () => {
  test("every row of the competition, and only the accounts an organiser already sees", async () => {
    const { compRef, compId } = await buildComp();
    const manifest = await exportManifest(compRef);

    expect(manifest.comp_id).toBe(compId);
    expect(manifest.tables.comp![0]!.name).toBe("Far Comp");
    expect(manifest.tables.comp![0]!.share_key).toEqual(expect.any(String));
    expect(manifest.tables.task!.map((t) => t.name)).toEqual(["Task 1", "Task 2"]);
    expect(manifest.tables.comp_pilot).toHaveLength(2);
    expect(manifest.tables.task_track).toHaveLength(3);
    // The one set by hand, beside the ones an upload sets by itself.
    expect(manifest.tables.task_pilot_status!.map((r) => r.status_key)).toContain("dnf");
    expect(manifest.tables.task_manual_flight).toHaveLength(1);
    expect(manifest.tables.task_weather).toHaveLength(1);
    expect(manifest.tables.comp_waypoints).toHaveLength(1);
    expect(manifest.tables.audit_log!.length).toBeGreaterThan(3);

    // A removed track travels with its row.
    expect(manifest.track_batches.map((b) => [b.task_name, b.count])).toEqual([
      ["Task 1", 2],
      ["Task 2", 1],
    ]);

    expect(manifest.users.map((u) => u.email).sort()).toEqual(["admin2@test.com", "pilot3@test.com", "pilot@test.com"]);
    // The linked pilot's profile is the link and no more: not their phone
    // number, not their emergency contact.
    expect(manifest.pilots).toHaveLength(1);
    expect(Object.keys(manifest.pilots[0]!).sort()).toEqual(["name", "pilot_id", "user_id"]);
    expect(JSON.stringify(manifest)).not.toContain("0400 000 000");
    expect(JSON.stringify(manifest)).not.toContain("Next Of Kin");
  });

  test("a pilot's account address goes along only if the organisers entered it", async () => {
    const { compRef } = await buildComp();
    await env.DB.prepare(
      `UPDATE comp_pilot SET registered_pilot_email = 'other@test.com' WHERE pilot_id IS NOT NULL`
    ).run();
    const manifest = await exportManifest(compRef);
    // The organisers' own stay: each sees the others' on the settings page.
    expect(manifest.users.map((u) => u.email).sort()).toEqual([
      "admin2@test.com",
      "pilot@test.com",
      "user-3@withheld.invalid",
    ]);
    expect(manifest.users.find((u) => u.id === "user-3")!.name).toBe("Pilot Three");
    expect(JSON.stringify(manifest)).not.toContain("pilot3@test.com");
  });

  test("another competition's rows are not in it", async () => {
    const { compRef } = await buildComp();
    const other = await createComp({ name: "Other Comp" });
    await createTask(other, { name: "Other Task" });
    await authRequest("POST", `/api/comp/${other}/pilot`, { registered_pilot_name: "Other Pilot", pilot_class: "open" });

    const text = JSON.stringify(await exportManifest(compRef));
    expect(text).not.toContain("Other Comp");
    expect(text).not.toContain("Other Task");
    expect(text).not.toContain("Other Pilot");
  });
});

describe("the table list covers the schema", () => {
  /** Columns that say a row belongs to a competition or to something in one. */
  const OWNERSHIP = ["comp_id", "task_id", "comp_pilot_id", "task_track_id"];

  test("a table that names a competition's rows either travels or says why not", async () => {
    const tables = await env.DB.prepare(
      `SELECT name FROM pragma_table_list WHERE type = 'table' AND schema = 'main' AND name NOT LIKE 'sqlite_%'
          AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' AND name NOT LIKE 'search_fts%'`
    ).all<{ name: string }>();
    const listed = new Set([...TRANSFER_TABLES.map((t) => t.name), ...Object.keys(NOT_TRANSFERRED)]);
    const unlisted: string[] = [];
    for (const { name } of tables.results) {
      const columns = await env.DB.prepare(`PRAGMA table_info("${name}")`).all<{ name: string }>();
      if (columns.results.some((c) => OWNERSHIP.includes(c.name)) && !listed.has(name)) unlisted.push(name);
    }
    // A new table here belongs in TRANSFER_TABLES (it is the competition's
    // data) or NOT_TRANSFERRED (it is derived), in
    // workers/shared/src/comp-transfer.ts.
    expect(unlisted).toEqual([]);
  });

  test("every column that points at another row is declared, so the import rewrites it", async () => {
    const undeclared: string[] = [];
    for (const table of TRANSFER_TABLES) {
      const keys = await env.DB.prepare(`PRAGMA foreign_key_list("${table.name}")`).all<{ from: string; table: string }>();
      for (const fk of keys.results) {
        if (fk.table === "comp") continue; // the comp keeps its id
        const declared = table.refs[fk.from];
        if (declared !== fk.table) undeclared.push(`${table.name}.${fk.from} -> ${fk.table}`);
      }
    }
    expect(undeclared).toEqual([]);
  });
});

describe("importing an export", () => {
  test("a copy over the same competition is the same competition, under new ids", async () => {
    const { compRef, compId, payloads } = await buildComp();
    const before = await exportManifest(compRef);
    const oldKeys = before.tables.task_track!.map((t) => String(t.igc_filename));

    // Files first, while the rows that name them on the source still exist:
    // here the source IS this instance.
    expect(await copyTracks(before)).toBe(3);

    const result = await importCompRows(env.DB, before, "user-1", NONCE);
    expect(result).toMatchObject({
      comp_id: compId,
      name: "Far Comp",
      test: true,
      replaced: "Far Comp",
      counts: { tasks: 2, pilots: 2, tracks: 3, accounts_created: 0 },
    });

    const after = await exportManifest(compRef);
    expect(shape(after)).toEqual(shape(before));

    // New ids for everything under the comp, none shared with the old rows.
    for (const table of TRANSFER_TABLES) {
      if (!table.key) continue;
      const was = new Set(before.tables[table.name]!.map((r) => r[table.key!.column]));
      for (const row of after.tables[table.name]!) expect(was.has(row[table.key.column])).toBe(false);
    }

    // The files follow their rows, byte for byte, then the old ones go.
    expect(after.tables.task_track!.map((t) => t.igc_filename).sort()).toEqual(
      oldKeys.map((k) => copiedTrackKey(compId, NONCE, k)).sort()
    );
    for (const track of after.tables.task_track!) {
      const object = await env.R2.get(String(track.igc_filename));
      expect(object, String(track.igc_filename)).not.toBeNull();
      const bytes = new Uint8Array(await object!.arrayBuffer());
      expect(payloads.some((p) => p.length === bytes.length && p.every((b, i) => b === bytes[i]))).toBe(true);
      expect(object!.httpMetadata?.contentEncoding).toBe("gzip");
    }
    expect(await removeOtherFiles(env.DB, env.R2, compId)).toEqual({ removed: 3, missing: [] });
    expect((await env.R2.list()).objects.map((o) => o.key).sort()).toEqual(
      after.tables.task_track!.map((t) => String(t.igc_filename)).sort()
    );

    // And the competition works: its organiser opens a task and downloads a track.
    const comp = await authRequest("GET", `/api/comp/${compRef}`);
    expect(comp.status).toBe(200);
    const tasks = ((await comp.json()) as { tasks: Array<{ task_id: string; name: string }> }).tasks;
    expect(tasks.map((t) => t.name)).toEqual(["Task 1", "Task 2"]);
    const tracks = await authRequest("GET", `/api/comp/${compRef}/task/${tasks[1]!.task_id}/igc`);
    expect(tracks.status).toBe(200);
  });

  test("on an instance that has never seen it: accounts are matched by email or created bare, and the importer is an organiser", async () => {
    const { compRef, compId } = await buildComp();
    const manifest = await exportManifest(compRef);
    // Another instance: the comp is not here, the source's accounts are not
    // here under those ids, and one of them is here under another id.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM comp WHERE comp_id = ?").bind(compId),
      env.DB.prepare("DELETE FROM pilot"),
    ]);
    manifest.users = manifest.users.map((u) =>
      u.id === "user-2"
        ? { id: "far-admin", name: "Far Admin", email: "far.admin@elsewhere.test", username: "pilot3" }
        : u.id === "user-3"
          ? { ...u, id: "far-three" }
          : u
    );
    manifest.pilots = manifest.pilots.map((p) => ({ ...p, user_id: "far-three" }));
    manifest.tables.comp_admin = manifest.tables.comp_admin!.map((r) =>
      r.user_id === "user-2" ? { ...r, user_id: "far-admin" } : r
    );

    const result = await importCompRows(env.DB, manifest, "user-super", NONCE);
    expect(result.replaced).toBeNull();
    expect(result.counts.accounts_created).toBe(1);

    // far.admin has no local account: created bare, without a username that
    // a local account already holds.
    const created = await env.DB.prepare(`SELECT * FROM "user" WHERE email = 'far.admin@elsewhere.test'`).first<Record<string, unknown>>();
    expect(created).toMatchObject({ id: "far-admin", name: "Far Admin", emailVerified: 0, username: null });

    const admins = await env.DB.prepare(`SELECT user_id FROM comp_admin WHERE comp_id = ? ORDER BY position, user_id`).bind(compId).all<{ user_id: string }>();
    expect(admins.results.map((a) => a.user_id)).toEqual(["user-1", "far-admin", "user-super"]);

    // pilot3@test.com matched the local user-3, whose claim on the
    // registration survives through a new local profile.
    const linked = await env.DB.prepare(
      `SELECT p.user_id FROM comp_pilot cp JOIN pilot p ON p.pilot_id = cp.pilot_id
        WHERE cp.comp_id = ? AND cp.registered_pilot_name = 'Pilot Three'`
    )
      .bind(compId)
      .first<{ user_id: string }>();
    expect(linked?.user_id).toBe("user-3");

    // A status set by an account that did not travel under that id keeps the
    // name it was set under.
    const status = await env.DB.prepare(
      `SELECT set_by_user_id, set_by_name FROM task_pilot_status WHERE comp_id = ? AND status_key = 'dnf'`
    )
      .bind(compId)
      .first();
    expect(status).toEqual({ set_by_user_id: null, set_by_name: "Admin Two" });
  });

  test("other local competitions are untouched", async () => {
    const { compRef } = await buildComp();
    const other = await createComp({ name: "Local Comp" });
    const otherTask = await createTask(other, { name: "Local Task" });
    const pilot = await authRequest("POST", `/api/comp/${other}/pilot`, { registered_pilot_name: "Local Pilot", pilot_class: "open" });
    const otherPilot = ((await pilot.json()) as { comp_pilot_id: string }).comp_pilot_id;
    const upload = await uploadRequest(`/api/comp/${other}/task/${otherTask}/igc/${otherPilot}`, await flightIgcPayload(), { user: "user-1" });
    expect(upload.status).toBe(201);
    const localBefore = await (await authRequest("GET", `/api/comp/${other}/export`)).json();

    await importCompRows(env.DB, await exportManifest(compRef), "user-1", NONCE);

    const localAfter = (await (await authRequest("GET", `/api/comp/${other}/export`)).json()) as CompManifest;
    expect({ ...localAfter, exported_at: "" }).toEqual({ ...(localBefore as CompManifest), exported_at: "" });
  });

  test("a preview says what would be replaced and writes nothing", async () => {
    const { compRef, compId } = await buildComp();
    const manifest = await exportManifest(compRef);
    expect(await previewImport(env.DB, manifest)).toMatchObject({
      comp_id: compId,
      name: "Far Comp",
      replaces: "Far Comp",
      tasks: 2,
      pilots: 2,
      tracks: 3,
    });
    expect(shape(await exportManifest(compRef))).toEqual(shape(manifest));
  });

  test("an export from another migration is refused whole, naming the difference", async () => {
    const { compRef } = await buildComp();
    const manifest = await exportManifest(compRef);
    manifest.columns.task = [...manifest.columns.task!, "wind_dummy"];

    await expect(importCompRows(env.DB, manifest, "user-1", NONCE)).rejects.toThrow(TransferError);
    await expect(importCompRows(env.DB, manifest, "user-1", NONCE)).rejects.toThrow(/task: this instance lacks wind_dummy/);
    // Refused before anything was deleted.
    expect((await authRequest("GET", `/api/comp/${compRef}`)).status).toBe(200);
  });

  test("a failed write leaves the competition that was there", async () => {
    const { compRef } = await buildComp();
    const manifest = await exportManifest(compRef);
    // A track whose pilot row is not NULL-able: the batch fails after the
    // delete statement ran, and the transaction takes the delete back.
    manifest.tables.task_track![0]!.uploaded_at = null;

    await expect(importCompRows(env.DB, manifest, "user-1", NONCE)).rejects.toThrow();
    const still = await exportManifest(compRef);
    expect(still.tables.task_track).toHaveLength(3);
    expect(still.tables.task).toHaveLength(2);
  });

  test("a file the source has lost is reported, not invented", async () => {
    const { compRef } = await buildComp();
    const manifest = await exportManifest(compRef);
    const lost = String(manifest.tables.task_track![0]!.igc_filename);
    await env.R2.delete(lost);

    expect(await copyTracks(manifest)).toBe(2);
    await importCompRows(env.DB, manifest, "user-1", NONCE);
    expect(await removeOtherFiles(env.DB, env.R2, manifest.comp_id)).toEqual({
      removed: 2,
      missing: ["Alice Unclaimed (Task 1)"],
    });
  });
});
