/**
 * Merging two entries for one pilot (src/pilot-merge.ts, issue #1048): what
 * moves, what the organiser has to choose, what becomes of what they did not
 * choose, and when two entries cannot be merged.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  request,
  uploadRequest,
} from "./helpers";
import { decodeId } from "../src/sqids";

type Body = Record<string, any>;
const bodyOf = async (res: Response) => (await res.json()) as Body;
const num = (id: string) => decodeId(env.SQIDS_ALPHABET, id)!;

const DAY_1 = "2026-01-05";
const DAY_2 = "2026-01-06";

let compId: string;
let task1: string;
let task2: string;
/** What the organiser typed: a first name, and their email. */
let tom: string;
/** What the pilot made for themselves. */
let tomSmith: string;

beforeEach(async () => {
  await clearCompData();
  compId = await createComp({ pilot_classes: ["open", "floater"], default_pilot_class: "open" });
  task1 = await createTask(compId, { name: "Task 1", task_date: DAY_1 });
  task2 = await createTask(compId, { name: "Task 2", task_date: DAY_2 });
  tom = await enter("Tom");
  tomSmith = await enter("Tom Smith");
  await env.DB.prepare("DELETE FROM audit_log").run();
});

async function enter(name: string, fields: Body = {}, comp = compId): Promise<string> {
  const res = await authRequest("POST", `/api/comp/${comp}/pilot`, {
    registered_pilot_name: name,
    pilot_class: "open",
    ...fields,
  });
  expect(res.status).toBe(201);
  return (await bodyOf(res)).comp_pilot_id;
}

async function edit(id: string, fields: Body) {
  expect((await authRequest("PATCH", `/api/comp/${compId}/pilot/${id}`, fields)).status).toBe(200);
}

/** `n` makes another file of the same day. */
async function upload(task: string, pilot: string, n = 0) {
  const res = await uploadRequest(
    `/api/comp/${compId}/task/${task}/igc/${pilot}`,
    await flightIgcPayload(task === task1 ? DAY_1 : DAY_2, n),
    { user: "user-1" }
  );
  expect(res.status, await res.clone().text()).toBeLessThan(300);
}

async function setStatus(task: string, pilot: string, status_key: string, note: string | null = null) {
  const res = await authRequest("PUT", `/api/comp/${compId}/task/${task}/pilot-status/${pilot}`, {
    status_key,
    note,
  });
  expect(res.status).toBe(200);
}

async function penalise(task: string, pilot: string, points: number, reason: string) {
  const res = await authRequest("PATCH", `/api/comp/${compId}/task/${task}/igc/${pilot}`, {
    penalty_points: points,
    penalty_reason: reason,
  });
  expect(res.status).toBe(200);
}

const manualFlight = (task: string, pilot: string) =>
  env.DB.prepare(
    `INSERT INTO task_manual_flight (task_id, comp_pilot_id, last_reached_tp_index, landing_lat,
       landing_lon, set_by_name, set_at) VALUES (?, ?, 1, 0, 0.1, 'Test Pilot', '2026-01-05T00:00:00Z')`
  )
    .bind(num(task), num(pilot))
    .run();

/** Give an entry to an account directly, on a basis. */
async function link(pilot: string, user: string, basis: string | null): Promise<number> {
  const res = await env.DB.prepare("INSERT INTO pilot (user_id, name) VALUES (?, ?)")
    .bind(user, `Account ${user}`)
    .run();
  const pilotId = res.meta.last_row_id;
  await env.DB.prepare("UPDATE comp_pilot SET pilot_id = ?, link_basis = ? WHERE comp_pilot_id = ?")
    .bind(pilotId, basis, num(pilot))
    .run();
  return pilotId;
}

const getPlan = (keep: string, remove: string, user: string | null = "user-1", comp = compId) =>
  request("GET", `/api/comp/${comp}/pilot/${keep}/merge?with=${remove}`, { user });
const plan = async (keep = tomSmith, remove = tom) => {
  const res = await getPlan(keep, remove);
  expect(res.status).toBe(200);
  return bodyOf(res);
};

async function merge(
  results: Record<string, string> = {},
  { keep = tomSmith, remove = tom, state }: { keep?: string; remove?: string; state?: string } = {}
) {
  return authRequest("POST", `/api/comp/${compId}/pilot/${keep}/merge`, {
    remove,
    state: state ?? (await plan(keep, remove)).state,
    results,
  });
}

async function merged(...args: Parameters<typeof merge>) {
  const res = await merge(...args);
  expect(res.status, await res.clone().text()).toBe(200);
}

const rows = async (sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(sql).bind(...binds).all<Body>()).results;
const tracksOf = (pilot: string) =>
  rows(
    "SELECT * FROM task_track WHERE comp_pilot_id = ? ORDER BY task_id",
    num(pilot)
  );
const statusesOf = (pilot: string) =>
  rows("SELECT * FROM task_pilot_status WHERE comp_pilot_id = ? ORDER BY task_id", num(pilot));
const entryOf = async (pilot: string) =>
  (await rows("SELECT * FROM comp_pilot WHERE comp_pilot_id = ?", num(pilot)))[0];
const auditLines = async () =>
  (await rows("SELECT description FROM audit_log ORDER BY audit_id")).map(
    (r) => r.description as string
  );
const inputsRev = async (task: string) =>
  ((await rows("SELECT inputs_rev FROM task_scores WHERE task_id = ?", num(task)))[0]
    ?.inputs_rev as number | undefined) ?? 0;

/** Everything a refused merge must leave alone. */
const everything = async () =>
  JSON.stringify([
    await rows("SELECT * FROM comp_pilot ORDER BY 1"),
    await rows("SELECT * FROM task_track ORDER BY 1"),
    await rows("SELECT * FROM task_track_version ORDER BY 1"),
    await rows("SELECT * FROM task_pilot_status ORDER BY 1"),
    await rows("SELECT * FROM task_manual_flight ORDER BY 1"),
    await rows("SELECT description FROM audit_log ORDER BY audit_id"),
  ]);

describe("what moves", () => {
  test("a track, its penalty and its earlier tracks, a status and a manual flight", async () => {
    await upload(task1, tom);
    await upload(task1, tom, 1);
    await penalise(task1, tom, 10, "Late start");
    await setStatus(task2, tom, "dnf", "Hurt ankle");
    await env.DB.prepare("DELETE FROM audit_log").run();
    const [before] = await tracksOf(tom);

    expect((await plan()).tasks.map((t: Body) => t.clash)).toEqual([false, false]);
    await merged();

    expect(await entryOf(tom)).toBeUndefined();
    const [track, ...more] = await tracksOf(tomSmith);
    expect(more).toEqual([]);
    expect(track).toEqual({ ...before, comp_pilot_id: num(tomSmith) });
    expect(track.penalty_points).toBe(10);
    expect(
      await rows("SELECT * FROM task_track_version WHERE task_track_id = ?", track.task_track_id)
    ).toHaveLength(1);
    expect((await statusesOf(tomSmith)).map((s) => [s.status_key, s.note])).toEqual([
      ["landed", null],
      ["dnf", "Hurt ankle"],
    ]);

    expect(await auditLines()).toEqual([
      'Merged the entry "Tom" into "Tom Smith", as the same pilot, and removed "Tom". Moved its ' +
        "results: Task 1 (a track with a penalty of 10 points, Landed), Task 2 (Did Not Fly)",
    ]);
  });

  test("the manual flight counts for the entry that is kept", async () => {
    await manualFlight(task1, tom);
    await merged();
    const flights = await rows("SELECT comp_pilot_id, active FROM task_manual_flight");
    expect(flights).toEqual([{ comp_pilot_id: num(tomSmith), active: 1 }]);
  });

  test("the tasks the removed entry was on are rescored, and no others", async () => {
    await upload(task1, tom);
    await upload(task2, tomSmith);
    const before = [await inputsRev(task1), await inputsRev(task2)];
    await merged();
    expect([await inputsRev(task1), await inputsRev(task2)]).toEqual([before[0] + 1, before[1]]);
  });

  test("what the kept entry leaves blank is filled in, and what it says stands", async () => {
    await edit(tom, {
      registered_pilot_email: "tom@example.com",
      registered_pilot_glider: "Moyes RX",
      team_name: "Alpha",
      driver_contact: "0400 000 000",
      wprs_points: 120,
      civl_ranking_slug: "hg-1",
      civl_ranking_date: "2026-01-01",
    });
    await edit(tomSmith, { registered_pilot_glider: "Wills T3", registered_pilot_civl_id: "42" });
    await env.DB.prepare("DELETE FROM audit_log").run();

    const { entries } = await plan();
    expect(entries.map((e: Body) => e.name)).toEqual(["Tom Smith", "Tom"]);
    expect(entries[0].if_kept).toEqual({
      filled: ["email", "team", "driver", "WPRS points"],
      lost: ["name", "glider"],
    });
    await merged();

    expect(await entryOf(tomSmith)).toMatchObject({
      registered_pilot_name: "Tom Smith",
      registered_pilot_email: "tom@example.com",
      registered_pilot_glider: "Wills T3",
      registered_pilot_civl_id: "42",
      team_name: "Alpha",
      wprs_points: 120,
      civl_ranking_slug: "hg-1",
      civl_ranking_date: "2026-01-01",
    });
    const [line] = await auditLines();
    expect(line).toContain("Filled in from it: email, team, driver, WPRS points");
    expect(line).toContain('Not kept from it: glider "Moyes RX"');
    // The log is public.
    expect(line).not.toContain("tom@example.com");
    expect(line).not.toContain("0400");
  });

  test("the class is the kept entry's, and the plan says which classes each task scores", async () => {
    await edit(tom, { pilot_class: "floater" });
    await upload(task1, tom);
    const before = await plan();
    expect(before.entries[0].if_kept.lost).toContain("class");
    expect(before.tasks[0].pilot_classes).toEqual(["open"]);
    await merged();
    expect((await entryOf(tomSmith)).pilot_class).toBe("open");
  });

  test("the official results follow the pilot", async () => {
    const results = (id: string) =>
      JSON.stringify({ source: "AirScore", results: [{ comp_pilot_id: num(id), rank: 3, total: 812 }] });
    await env.DB.prepare("UPDATE task SET official_results = ? WHERE task_id = ?")
      .bind(results(tom), num(task1))
      .run();
    await merged();
    const [task] = await rows("SELECT official_results FROM task WHERE task_id = ?", num(task1));
    expect(task.official_results).toBe(results(tomSmith));
  });

  test("every table that refers to an entry is one this merge knows", async () => {
    // A new one fails here. Decide what a merge does with it, in
    // src/pilot-merge.ts, then add it.
    const tables = await rows(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND sql LIKE '%comp_pilot_id%' ORDER BY name`
    );
    expect(tables.map((t) => t.name)).toEqual([
      "comp_pilot",
      "comp_pilot_unlinked",
      "search_doc",
      "task_manual_flight",
      "task_pilot_status",
      "task_track",
    ]);
  });
});

describe("where both have something on a task", () => {
  test("nothing is merged until the organiser has chosen", async () => {
    await upload(task1, tom);
    await upload(task1, tomSmith, 1);
    const ann = await enter("Ann");
    const before = await everything();
    // No answer, an answer that names neither entry, and one for another task.
    for (const results of [{}, { [task1]: ann }, { [task2]: tom }]) {
      const res = await merge(results);
      expect(res.status).toBe(400);
      expect(await bodyOf(res)).toEqual({
        error: "Choose whose result counts for Task 1.",
        code: "choose_result",
        field: `result:${task1}`,
      });
    }
    expect(await everything()).toBe(before);
  });

  test.each([
    ["the removed entry's", () => tom, () => tomSmith],
    ["the kept entry's", () => tomSmith, () => tom],
  ])("two tracks: %s is chosen, and the other can be put back", async (_, winner, loser) => {
    await upload(task1, tom);
    await upload(task1, tomSmith, 1);
    await upload(task1, loser(), 2);
    await penalise(task1, loser(), 25, "Airspace");
    await penalise(task1, winner(), 5, "Late");
    await env.DB.prepare("DELETE FROM audit_log").run();
    const [chosen] = await tracksOf(winner());
    const [other] = await tracksOf(loser());

    await merged({ [task1]: winner() });

    const now = await tracksOf(tomSmith);
    expect(now).toEqual([{ ...chosen, comp_pilot_id: num(tomSmith) }]);
    // The other track, and the one it had replaced itself.
    const versions = await rows(
      "SELECT * FROM task_track_version WHERE task_track_id = ? ORDER BY replaced_at DESC",
      chosen.task_track_id
    );
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({
      igc_filename: other.igc_filename,
      uploaded_at: other.uploaded_at,
      uploaded_by_name: other.uploaded_by_name,
    });
    expect(await env.R2.head(other.igc_filename)).not.toBeNull();

    const lines = await auditLines();
    expect(lines[1]).toContain("for Task 1, kept the result of");
    expect(lines[1]).toContain(
      ". The track not chosen is kept as an earlier track for 30 days" +
        ". Its penalty of 25 points (Airspace) did not move"
    );

    // And back, by the organiser's ordinary button.
    const list = await bodyOf(await authRequest("GET", `/api/comp/${compId}/task/${task1}/igc`));
    const [mine] = list.tracks;
    const earlier = mine.earlier_tracks[0];
    const res = await authRequest(
      "POST",
      `/api/comp/${compId}/task/${task1}/igc/${tomSmith}/restore`,
      { version_id: earlier.version_id }
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await tracksOf(tomSmith))[0].igc_filename).toBe(other.igc_filename);
  });

  test("a link that was emailed for either track no longer undoes the choice", async () => {
    await upload(task1, tom);
    await upload(task1, tom, 1);
    await upload(task1, tomSmith, 2);
    await env.DB.prepare("UPDATE task_track_version SET restore_key_hash = 'k'").run();
    await merged({ [task1]: tomSmith });
    const versions = await rows("SELECT restore_key_hash FROM task_track_version");
    expect(versions.map((v) => v.restore_key_hash)).toEqual([null, null]);
  });

  test("a pilot's lock on their track holds after the merge", async () => {
    await upload(task1, tom);
    await upload(task1, tomSmith, 1);
    await env.DB.prepare("UPDATE task_track SET replace_needs_sign_in = 1 WHERE comp_pilot_id = ?")
      .bind(num(tom))
      .run();
    await merged({ [task1]: tomSmith });
    expect((await tracksOf(tomSmith))[0].replace_needs_sign_in).toBe(1);
  });

  test("a track against a status: the status is chosen, and the track stays, not counted", async () => {
    await upload(task1, tom);
    await penalise(task1, tom, 10, "Late");
    await setStatus(task1, tomSmith, "dnf");
    await env.DB.prepare("DELETE FROM audit_log").run();
    await merged({ [task1]: tomSmith });
    expect(await tracksOf(tomSmith)).toMatchObject([{ active: 0, penalty_points: 10 }]);
    expect(await statusesOf(tomSmith)).toMatchObject([{ status_key: "dnf" }]);
    expect((await auditLines())[1]).toBe(
      'Merging "Tom" into "Tom Smith": for Task 1, kept the result of "Tom Smith" (Did Not Fly) and ' +
        'not that of "Tom" (a track with a penalty of 10 points, Landed). The track not chosen stays ' +
        "on file and does not count"
    );
  });

  test("a track against a status: the track is chosen, and the status goes", async () => {
    await upload(task1, tom);
    await setStatus(task1, tomSmith, "absent");
    await merged({ [task1]: tom });
    expect(await tracksOf(tomSmith)).toMatchObject([{ active: 1 }]);
    expect(await statusesOf(tomSmith)).toMatchObject([{ status_key: "landed" }]);
  });

  test("two manual flights: one counts, and the other is kept", async () => {
    await manualFlight(task1, tom);
    await manualFlight(task1, tomSmith);
    const mine = num(tomSmith);
    await merged({ [task1]: tom });
    const flights = await rows(
      "SELECT comp_pilot_id, active FROM task_manual_flight ORDER BY task_manual_flight_id"
    );
    expect(flights).toEqual([
      { comp_pilot_id: mine, active: 1 },
      { comp_pilot_id: mine, active: 0 },
    ]);
  });

  test("a track against a manual flight: one of them counts", async () => {
    await upload(task1, tom);
    await manualFlight(task1, tomSmith);
    await merged({ [task1]: tomSmith });
    expect(await tracksOf(tomSmith)).toMatchObject([{ active: 0 }]);
    expect(await rows("SELECT active FROM task_manual_flight")).toEqual([{ active: 1 }]);
  });

  test("the same status with the same note is not a question, and with another note it is", async () => {
    await setStatus(task1, tom, "dnf");
    await setStatus(task1, tomSmith, "dnf");
    await setStatus(task2, tom, "absent", "Rang in sick");
    await setStatus(task2, tomSmith, "absent");
    expect((await plan()).tasks.map((t: Body) => t.clash)).toEqual([false, true]);
    await merged({ [task2]: tom });
    expect((await statusesOf(tomSmith)).map((s) => [s.status_key, s.note])).toEqual([
      ["dnf", null],
      ["absent", "Rang in sick"],
    ]);
  });
});

describe("the account", () => {
  const linkOf = async (pilot: string) => {
    const { pilot_id, link_basis } = await entryOf(pilot);
    return { pilot_id, link_basis };
  };

  test.each([
    // The basis it had, the address on the kept entry, the basis it has now.
    ["email", null, "email"],
    ["email", "other@example.com", "organiser"],
    ["organiser", null, "organiser"],
    ["organiser", "PILOT3@test.com", "email"],
    ["self", null, "organiser"],
    [null, null, null],
    [null, "pilot3@test.com", null],
  ])("one confirmed by %s, with %s on the kept entry, becomes %s", async (basis, kept, after) => {
    if (kept) await edit(tomSmith, { registered_pilot_email: kept });
    if (basis === "email") await edit(tom, { registered_pilot_email: "pilot3@test.com" });
    const pilotId = await link(tom, "user-3", basis);
    await merged();
    expect(await linkOf(tomSmith)).toEqual({ pilot_id: pilotId, link_basis: after });
    expect((await auditLines()).at(-1)).toBe(
      'Moved the GlideComp account linked to "Tom" to "Tom Smith"' +
        (after === null ? " (not confirmed)" : "")
    );
  });

  test("the kept entry's own link stays as it is", async () => {
    const pilotId = await link(tomSmith, "user-3", "self");
    await edit(tom, { registered_pilot_email: "other@example.com" });
    await merged();
    expect(await linkOf(tomSmith)).toEqual({ pilot_id: pilotId, link_basis: "self" });
  });

  test("two accounts are refused, whichever is kept, and no address is shown", async () => {
    await link(tom, "user-2", "self");
    await link(tomSmith, "user-3", "self");
    const before = await everything();
    for (const [keep, remove] of [
      [tom, tomSmith],
      [tomSmith, tom],
    ]) {
      const shown = await plan(keep, remove);
      expect(shown.refusal.code).toBe("different_accounts");
      expect(JSON.stringify(shown)).not.toContain("@test.com");
      const res = await merge({}, { keep, remove });
      expect(res.status).toBe(409);
      expect(await bodyOf(res)).toMatchObject({ code: "different_accounts" });
    }
    expect(await everything()).toBe(before);
  });

  test("after one of them is unlinked they merge, and the unlink stands", async () => {
    const unlinked = await link(tom, "user-2", "self");
    await link(tomSmith, "user-3", "self");
    const { linked_account } = (await plan()).entries[1];
    await authRequest("POST", `/api/comp/${compId}/pilot/${tom}/unlink`, { linked_account });
    await merged();
    expect(await rows("SELECT * FROM comp_pilot_unlinked")).toEqual([
      { comp_pilot_id: num(tomSmith), pilot_id: unlinked },
    ]);
  });

  test("an account an organiser unlinked from one entry does not come back by a merge", async () => {
    const pilotId = await link(tom, "user-3", "self");
    await env.DB.prepare("INSERT INTO comp_pilot_unlinked (comp_pilot_id, pilot_id) VALUES (?, ?)")
      .bind(num(tomSmith), pilotId)
      .run();
    for (const [keep, remove] of [
      [tom, tomSmith],
      [tomSmith, tom],
    ]) {
      const res = await merge({}, { keep, remove });
      expect(res.status).toBe(409);
      expect(await bodyOf(res)).toMatchObject({ code: "account_unlinked" });
    }
  });
});

describe("who, and which", () => {
  test("only an organiser of the competition may see the plan or merge", async () => {
    await upload(task1, tom);
    const { state } = await plan();
    const before = await everything();
    for (const [user, status] of [
      ["user-2", 403],
      [null, 401],
    ] as const) {
      expect((await getPlan(tomSmith, tom, user)).status).toBe(status);
      const res = await request("POST", `/api/comp/${compId}/pilot/${tomSmith}/merge`, {
        user,
        body: { remove: tom, state, results: {} },
      });
      expect(res.status).toBe(status);
    }
    expect(await everything()).toBe(before);
  });

  test("an entry from another competition is not found, on either side", async () => {
    const other = await createComp({ name: "Other" });
    const stranger = await enter("Tom", {}, other);
    const { state } = await plan();
    for (const [keep, remove] of [
      [tomSmith, stranger],
      [stranger, tom],
      [tom, tom],
    ]) {
      expect((await getPlan(keep, remove)).status).toBe(404);
      expect((await merge({}, { keep, remove, state })).status).toBe(404);
    }
    expect(await entryOf(stranger)).toBeDefined();
  });

  test("two pilots in the official results of one task are two pilots", async () => {
    await env.DB.prepare("UPDATE task SET official_results = ? WHERE task_id = ?")
      .bind(
        JSON.stringify({
          source: "AirScore",
          results: [tom, tomSmith].map((id, i) => ({ comp_pilot_id: num(id), rank: i + 1, total: 9 })),
        }),
        num(task1)
      )
      .run();
    expect((await merge()).status).toBe(409);
    expect((await plan()).refusal.code).toBe("both_in_official_results");
  });
});

describe("rows that change in between", () => {
  test("a track that arrived after the page was loaded stops the merge", async () => {
    await upload(task1, tom);
    const { state } = await plan();
    await upload(task1, tomSmith, 1);
    const before = await everything();
    const res = await merge({}, { state });
    expect(res.status).toBe(409);
    expect(await bodyOf(res)).toMatchObject({ code: "entries_changed" });
    expect(await everything()).toBe(before);
  });

  test("one that arrives between the check and the write rolls the whole batch back", async () => {
    await upload(task1, tom);
    const { state } = await plan();
    // The merge's batch is the second one it sends: the first reads the plan.
    const proto = Object.getPrototypeOf(env.DB);
    const original = proto.batch;
    let after = "";
    proto.batch = async function (this: D1Database, statements: D1PreparedStatement[]) {
      const first = (statements[0] as unknown as { statement?: string }).statement ?? "";
      if (first.includes("AS unchanged")) {
        proto.batch = original;
        await setStatus(task1, tomSmith, "dnf");
        after = await everything();
      }
      return original.call(this, statements);
    };
    try {
      const res = await merge({}, { state });
      expect(after).not.toBe("");
      expect(res.status).toBe(409);
      expect(await bodyOf(res)).toMatchObject({ code: "entries_changed" });
    } finally {
      proto.batch = original;
    }
    expect(await everything()).toBe(after);
  });

  test("pressed twice, the second finds nobody to merge", async () => {
    await upload(task1, tom);
    const { state } = await plan();
    await merged({}, { state });
    expect((await merge({}, { state })).status).toBe(404);
  });
});
