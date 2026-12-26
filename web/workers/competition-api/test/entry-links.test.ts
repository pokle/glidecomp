/**
 * The link between a roster entry and an account, and what confirms it: how
 * each way of making one records it, what an unconfirmed one may not do
 * (src/entry-rights.ts), and what an organiser's Confirm and Unlink do.
 *
 * Sign-in is the other place a link is made: auth-api's
 * pilot-bootstrap.test.ts.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  AS_NEW_PILOT,
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  onTheTaskDay,
  request,
  uploadRequest,
} from "./helpers";
import { decodeId } from "../src/sqids";

type Body = Record<string, any>;
const bodyOf = async (res: Response) => (await res.json()) as Body;

/** Two turnpoints and a goal, for a manual flight to be measured against. */
const ROUTE = {
  taskType: "CLASSIC",
  version: 1,
  earthModel: "WGS84",
  turnpoints: [
    { type: "SSS", radius: 1000, waypoint: { name: "SSS", lat: 0, lon: 0 } },
    { radius: 400, waypoint: { name: "TP1", lat: 0, lon: 0.1 } },
    { radius: 400, waypoint: { name: "GOAL", lat: 0, lon: 0.3 } },
  ],
  sss: { type: "RACE", direction: "EXIT" },
  goal: { type: "CYLINDER" },
};

/** An account, with whatever its profile says. */
async function account(user: string, ids: Record<string, string> = {}): Promise<number> {
  const columns = Object.keys(ids);
  const res = await env.DB.prepare(
    `INSERT INTO pilot (user_id, name${columns.map((c) => `, ${c}`).join("")})
     VALUES (?, ?${columns.map(() => ", ?").join("")})`
  )
    .bind(user, `Account ${user}`, ...Object.values(ids))
    .run();
  return res.meta.last_row_id;
}

/** An entry an organiser makes. */
async function enter(compId: string, pilot: Record<string, unknown> = {}): Promise<Body> {
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Jane Smith",
    pilot_class: "open",
    ...pilot,
  });
  expect(res.status).toBe(201);
  return bodyOf(res);
}

const edit = async (compId: string, id: string, fields: Record<string, unknown>) =>
  bodyOf(await authRequest("PATCH", `/api/comp/${compId}/pilot/${id}`, fields));

const upload = async (
  compId: string,
  taskId: string,
  user: string,
  headers: Record<string, string> = {},
  n = 0
) =>
  uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, await flightIgcPayload(undefined, n), {
    user,
    headers,
  });

const saveProfile = async (user: string, fields: Record<string, unknown>) => {
  const res = await request("PATCH", "/api/comp/pilot", { user, body: fields });
  expect(res.status).toBe(200);
};

/** Who has the entry, and on what basis. */
async function linkOf(id: string): Promise<{ user: string | null; basis: string | null }> {
  const row = await env.DB.prepare(
    `SELECT p.user_id AS user, cp.link_basis AS basis FROM comp_pilot cp
     LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id WHERE cp.comp_pilot_id = ?`
  )
    .bind(decodeId(env.SQIDS_ALPHABET, id))
    .first<{ user: string | null; basis: string | null }>();
  return row!;
}

async function setLink(id: string, user: string, basis: string | null): Promise<void> {
  await env.DB.prepare(
    `UPDATE comp_pilot SET link_basis = ?,
       pilot_id = (SELECT pilot_id FROM pilot WHERE user_id = ?)
     WHERE comp_pilot_id = ?`
  )
    .bind(basis, user, decodeId(env.SQIDS_ALPHABET, id))
    .run();
}

async function unlink(compId: string, id: string): Promise<void> {
  const { pilots } = await bodyOf(await authRequest("GET", `/api/comp/${compId}/pilot`));
  const { linked_account } = pilots.find((p: Body) => p.comp_pilot_id === id);
  const res = await authRequest("POST", `/api/comp/${compId}/pilot/${id}/unlink`, { linked_account });
  expect(res.status).toBe(200);
}

const rosterSize = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM comp_pilot").first<{ n: number }>())!.n;

const auditLines = async () =>
  (await env.DB.prepare("SELECT description FROM audit_log ORDER BY audit_id").all<{ description: string }>())
    .results.map((r) => r.description);

beforeEach(async () => {
  await clearCompData();
});

describe("what a link rests on", () => {
  onTheTaskDay();

  test("the address the organiser entered confirms it, whichever way the two meet", async () => {
    await account("user-2");
    const created = await createComp();
    const byEntry = await enter(created, { registered_pilot_email: "Admin2@Test.com" });
    expect(await linkOf(byEntry.comp_pilot_id)).toEqual({ user: "user-2", basis: "email" });
    expect(byEntry.link_state).toBe("confirmed");
    // The organiser entered it, so may see that it is the account's.
    expect(byEntry.linked_email).toBe("admin2@test.com");
  });

  test("an ID links, and does not confirm", async () => {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    expect(await linkOf(jane.comp_pilot_id)).toEqual({ user: "user-2", basis: null });
    expect(jane).toMatchObject({ linked: true, link_state: "unconfirmed", linked_email: null });
    expect((await auditLines()).at(-1)).toContain("(matched by CIVL ID, not confirmed)");
  });

  test("on an upload: an ID, a choice, the pilot's own address, and a new entry", async () => {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    const taskId = await createTask(compId);
    // Entered before the account had the ID, as far as the link goes.
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    await env.DB.prepare("UPDATE comp_pilot SET pilot_id = NULL").run();
    expect((await upload(compId, taskId, "user-2")).status).toBe(201);
    expect(await linkOf(jane.comp_pilot_id)).toEqual({ user: "user-2", basis: null });
    expect(await auditLines()).toContain(
      'Linked pre-registered pilot "Jane Smith" to GlideComp account ' +
        "(matched by CIVL ID on first upload, not confirmed)"
    );

    const chosen = await enter(compId, { registered_pilot_name: "Jon Smith" });
    const claim = await upload(compId, taskId, "user-3", { "x-comp-pilot": chosen.comp_pilot_id }, 1);
    expect(claim.status).toBe(201);
    expect(await linkOf(chosen.comp_pilot_id)).toEqual({ user: "user-3", basis: null });
    expect(await auditLines()).toContain(
      'Pilot Three claimed the registration for "Jon Smith" when uploading a track (not confirmed)'
    );

    const self = await bodyOf(await upload(compId, taskId, "user-1", {}, 2));
    expect(await linkOf(self.comp_pilot_id)).toEqual({ user: "user-1", basis: "self" });
    const { pilots } = await bodyOf(await authRequest("GET", `/api/comp/${compId}/pilot`));
    expect(pilots.map((p: Body) => [p.name, p.link_state]).sort()).toEqual([
      ["Jane Smith", "unconfirmed"],
      ["Jon Smith", "unconfirmed"],
      ["Test Pilot", "self"],
    ]);
  });

  test("the address wins over an account that is not confirmed, and over no other", async () => {
    await account("user-2");
    await account("user-3");
    const compId = await createComp();
    const jane = await enter(compId);
    await env.DB.prepare("UPDATE comp_pilot SET registered_pilot_email = 'pilot3@test.com'").run();

    await setLink(jane.comp_pilot_id, "user-2", "organiser");
    await saveProfile("user-3", { name: "Jane Smith" });
    expect((await linkOf(jane.comp_pilot_id)).user).toBe("user-2");

    await setLink(jane.comp_pilot_id, "user-2", null);
    await saveProfile("user-3", { name: "Jane Smith" });
    expect(await linkOf(jane.comp_pilot_id)).toEqual({ user: "user-3", basis: "email" });
    expect(await auditLines()).toContain(
      'Linked "Jane Smith" to another GlideComp account, in place of one that was not confirmed ' +
        "(matched by email)"
    );
  });

  test("an ID that two accounts hold is nobody's", async () => {
    await account("user-2", { civl_id: "C-1" });
    await account("user-3", { civl_id: "C-1" });
    const compId = await createComp();
    const taskId = await createTask(compId);
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    expect(jane.linked).toBe(false);
    await saveProfile("user-2", { civl_id: "C-1" });
    expect((await linkOf(jane.comp_pilot_id)).user).toBeNull();
    const res = await upload(compId, taskId, "user-2");
    expect(res.status).toBe(409);
    expect((await bodyOf(res)).code).toBe("identity_ambiguous");
  });
});

describe("a file that is refused leaves the roster as it was", () => {
  onTheTaskDay();

  /** Not flown on the task's day. */
  const wrongDay = () => flightIgcPayload("2026-01-02");

  test("for an entry that matches, one that is chosen, and a new one", async () => {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    const taskId = await createTask(compId);
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    await env.DB.prepare("UPDATE comp_pilot SET pilot_id = NULL").run();
    const before = await auditLines();
    const path = `/api/comp/${compId}/task/${taskId}/igc`;

    for (const [user, headers] of [
      ["user-2", {}],
      ["user-3", { "x-comp-pilot": jane.comp_pilot_id }],
      ["user-3", AS_NEW_PILOT],
    ] as const) {
      const res = await uploadRequest(path, await wrongDay(), { user, headers });
      expect(res.status).toBe(409);
      expect((await bodyOf(res)).code).toBe("wrong_day");
    }
    expect((await linkOf(jane.comp_pilot_id)).user).toBeNull();
    expect(await rosterSize()).toBe(1);
    expect(await auditLines()).toEqual(before);
  });

  test("a file that is on file already links nobody either", async () => {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    const taskId = await createTask(compId);
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    await env.DB.prepare("UPDATE comp_pilot SET pilot_id = NULL").run();
    await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${jane.comp_pilot_id}`,
      await flightIgcPayload(),
      { user: "user-1" }
    );
    const res = await upload(compId, taskId, "user-2");
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ duplicate: true, pilot_name: "Jane Smith" });
    expect((await linkOf(jane.comp_pilot_id)).user).toBeNull();
  });

  test("two first uploads at once make one entry", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const both = await Promise.all([1, 2].map((n) => upload(compId, taskId, "user-2", {}, n)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await rosterSize()).toBe(1);
  });
});

describe("an organiser's unlink stands", () => {
  onTheTaskDay();

  async function unlinked(pilot: Record<string, unknown>) {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    await env.DB.prepare("UPDATE comp SET open_registration = 0").run();
    const taskId = await createTask(compId);
    const jane = await enter(compId, pilot);
    expect((await linkOf(jane.comp_pilot_id)).user).toBe("user-2");
    await unlink(compId, jane.comp_pilot_id);
    return { compId, taskId, jane: jane.comp_pilot_id as string };
  }

  test("the account does not link again by its ID, its address or a choice", async () => {
    for (const pilot of [
      { registered_pilot_civl_id: "C-1" },
      { registered_pilot_email: "admin2@test.com" },
    ]) {
      await clearCompData();
      const { compId, taskId, jane } = await unlinked(pilot);
      await saveProfile("user-2", { civl_id: "C-1" });
      expect((await linkOf(jane)).user).toBeNull();

      const auto = await upload(compId, taskId, "user-2");
      expect((await bodyOf(auto)).code).toBe("registration_closed");
      const claim = await upload(compId, taskId, "user-2", { "x-comp-pilot": jane });
      expect(claim.status).toBe(409);
      expect(await bodyOf(claim)).toMatchObject({
        code: "claim_rejected",
        reason: "unlinked",
        error:
          "An organiser unlinked your account from that registration. Ask them if it should be yours.",
      });
      expect((await linkOf(jane)).user).toBeNull();
      expect(await rosterSize()).toBe(1);

      // Nor does the submit page offer it.
      for (const identifier of [undefined, { kind: "civl_id", value: "C-1" }]) {
        const preview = await request("POST", `/api/comp/${compId}/registration/resolve`, {
          user: "user-2",
          body: { identifier },
        });
        expect(preview.status).toBe(200);
        expect(JSON.stringify(await preview.json())).not.toContain(jane);
      }
    }
  });

  test("another account may still choose the entry", async () => {
    const { compId, taskId, jane } = await unlinked({ registered_pilot_civl_id: "C-1" });
    expect((await upload(compId, taskId, "user-3", { "x-comp-pilot": jane })).status).toBe(201);
    expect((await linkOf(jane)).user).toBe("user-3");
  });

  test("an edit does not bring it back, until the organiser enters the account's address", async () => {
    const { compId, jane } = await unlinked({ registered_pilot_civl_id: "C-1" });
    await edit(compId, jane, { team_name: "Alpha" });
    await edit(compId, jane, { registered_pilot_safa_id: "S-9" });
    expect((await linkOf(jane)).user).toBeNull();

    const saved = await edit(compId, jane, { registered_pilot_email: "admin2@test.com" });
    expect(saved.link_state).toBe("confirmed");
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: "email" });
    // And that is the end of it: a later edit finds nothing in the way.
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM comp_pilot_unlinked").first<Body>();
    expect(left!.n).toBe(0);
  });
});

describe("an organiser's edit and the link", () => {
  async function linkedAs(basis: string | null, pilot: Record<string, unknown> = {}) {
    await account("user-2", { civl_id: "C-1" });
    await account("user-3", { civl_id: "C-3" });
    const compId = await createComp();
    const jane = (await enter(compId, pilot)).comp_pilot_id as string;
    await setLink(jane, "user-2", basis);
    return { compId, jane };
  }

  test("an address moves the entry to its account, whoever had it", async () => {
    for (const basis of [null, "self", "organiser", "email"]) {
      await clearCompData();
      const { compId, jane } = await linkedAs(basis);
      await edit(compId, jane, { registered_pilot_email: "pilot3@test.com" });
      expect(await linkOf(jane), `from ${basis}`).toEqual({ user: "user-3", basis: "email" });
    }
  });

  test("an ID of another account moves nothing that was confirmed or chosen", async () => {
    for (const basis of [null, "self", "organiser"]) {
      await clearCompData();
      const { compId, jane } = await linkedAs(basis);
      await edit(compId, jane, { registered_pilot_civl_id: "C-3" });
      expect(await linkOf(jane), `from ${basis}`).toEqual({ user: "user-2", basis });
    }
  });

  test("an ID that was wrong, put right, moves the link it made", async () => {
    const { compId, jane } = await linkedAs(null, { registered_pilot_civl_id: "C-1" });
    await edit(compId, jane, { registered_pilot_civl_id: "C-3" });
    expect(await linkOf(jane)).toEqual({ user: "user-3", basis: null });
    await edit(compId, jane, { registered_pilot_civl_id: null });
    expect(await linkOf(jane)).toEqual({ user: null, basis: null });
  });

  test("without the address that confirmed it, a link goes, or rests on the ID alone", async () => {
    const { compId, jane } = await linkedAs("email", { registered_pilot_email: "admin2@test.com" });
    await edit(compId, jane, { registered_pilot_email: "somebody@else.test" });
    expect(await linkOf(jane)).toEqual({ user: null, basis: null });

    await edit(compId, jane, {
      registered_pilot_email: "admin2@test.com",
      registered_pilot_civl_id: "C-1",
    });
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: "email" });
    await edit(compId, jane, { registered_pilot_email: "somebody@else.test" });
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: null });
    expect((await auditLines()).at(-1)).toBe(
      'The GlideComp account linked to "Jane Smith" is no longer confirmed'
    );
  });

  test("a confirmed link does not come to depend on the address", async () => {
    const { compId, jane } = await linkedAs("organiser");
    await edit(compId, jane, { registered_pilot_email: "admin2@test.com" });
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: "organiser" });
    await edit(compId, jane, { registered_pilot_email: null });
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: "organiser" });
  });

  test("the bulk save keeps each link and what it rests on", async () => {
    const { compId, jane } = await linkedAs(null);
    const row = { comp_pilot_id: jane, registered_pilot_name: "Jane Smith", pilot_class: "open" };
    const save = (fields = {}) =>
      authRequest("POST", `/api/comp/${compId}/pilot/bulk`, { pilots: [{ ...row, ...fields }], remove: [] });
    expect((await save({ team_name: "Alpha" })).status).toBe(200);
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: null });
    expect((await save({ registered_pilot_email: "admin2@test.com" })).status).toBe(200);
    expect(await linkOf(jane)).toEqual({ user: "user-2", basis: "email" });
  });
});

describe("Confirm", () => {
  test("is the organiser's word for it, and is logged", async () => {
    await account("user-2", { civl_id: "C-1" });
    const compId = await createComp();
    const jane = await enter(compId, { registered_pilot_civl_id: "C-1" });
    const res = await authRequest(
      "POST",
      `/api/comp/${compId}/pilot/${jane.comp_pilot_id}/confirm-link`,
      { linked_account: jane.linked_account }
    );
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({
      link_state: "confirmed",
      linked_username: null,
      // Confirming whose account it is does not show its address.
      linked_email: null,
    });
    expect(await linkOf(jane.comp_pilot_id)).toEqual({ user: "user-2", basis: "organiser" });
    expect((await auditLines()).at(-1)).toBe('Confirmed the GlideComp account linked to "Jane Smith"');
  });

  test("the public list does not say which links are confirmed, or whose they are", async () => {
    await account("user-2");
    const compId = await createComp();
    await enter(compId, { registered_pilot_email: "admin2@test.com" });
    for (const user of [null, "user-2"]) {
      const { pilots } = await bodyOf(await request("GET", `/api/comp/${compId}/pilot`, { user }));
      expect(pilots[0]).toMatchObject({
        linked: true,
        link_state: null,
        linked_account: null,
        linked_email: null,
      });
    }
  });
});

describe("what an account may change on its entry", () => {
  onTheTaskDay();

  interface Setup {
    compId: string;
    taskId: string;
    jane: string;
  }

  async function setUp(basis: string | null, comp: Record<string, unknown> = {}): Promise<Setup> {
    await account("user-2");
    const compId = await createComp(comp);
    const taskId = await createTask(compId, { xctsk: ROUTE });
    const jane = (await enter(compId)).comp_pilot_id;
    await setLink(jane, "user-2", basis);
    return { compId, taskId, jane };
  }

  const status = (s: Setup, user: string, key = "dnf") =>
    request("PUT", `/api/comp/${s.compId}/task/${s.taskId}/pilot-status/${s.jane}`, {
      user,
      body: { status_key: key },
    });
  const flight = (s: Setup, user: string) =>
    request("PUT", `/api/comp/${s.compId}/task/${s.taskId}/manual-flight/${s.jane}`, {
      user,
      body: { last_reached_tp_index: 0, landing_lat: 0, landing_lon: 0.05 },
    });
  const dropFlight = (s: Setup, user: string) =>
    request("DELETE", `/api/comp/${s.compId}/task/${s.taskId}/manual-flight/${s.jane}`, { user });
  const track = async (s: Setup, user: string, n: number) =>
    uploadRequest(
      `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`,
      await flightIgcPayload(undefined, n),
      { user }
    );

  const NOT_CONFIRMED =
    "Somebody else entered Jane Smith's result for Test Task. An organiser has to confirm that " +
    "this entry is yours before you can change it.";

  test("not confirmed: its own entries, and not somebody else's", async () => {
    const s = await setUp(null);
    // Where there is nothing, it may enter a result, and change its own.
    expect((await flight(s, "user-2")).status).toBe(200);
    expect((await status(s, "user-2")).status).toBe(200);
    expect((await flight(s, "user-2")).status).toBe(200);
    expect((await dropFlight(s, "user-2")).status).toBe(200);

    for (const entered of [
      () => status(s, "user-1", "absent"),
      () => flight(s, "user-1"),
      () => track(s, "user-1", 1),
    ]) {
      expect((await entered()).ok).toBe(true);
      for (const res of [await status(s, "user-2"), await flight(s, "user-2"), await dropFlight(s, "user-2")]) {
        expect(res.status).toBe(403);
        expect(await bodyOf(res)).toEqual({
          error: NOT_CONFIRMED,
          code: "link_not_confirmed",
          organisers: [{ email: "pilot@test.com", name: "Test Pilot" }],
        });
      }
    }
  });

  test("confirmed: all of its own results", async () => {
    for (const basis of ["email", "organiser", "self"]) {
      await clearCompData();
      const s = await setUp(basis);
      await track(s, "user-1", 1);
      expect((await status(s, "user-2")).status, basis).toBe(200);
      await status(s, "user-1", "absent");
      expect((await flight(s, "user-2")).status, basis).toBe(200);
    }
  });

  test("not confirmed: a track, for as long as anybody's is taken, then only its own", async () => {
    const s = await setUp(null);
    await track(s, "user-1", 1);
    expect((await upload(s.compId, s.taskId, "user-2", {}, 2)).status).toBe(200);
    await track(s, "user-1", 3);

    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    for (const res of [
      await upload(s.compId, s.taskId, "user-2", {}, 4),
      // The other route, naming its own entry.
      await track(s, "user-2", 4),
    ]) {
      expect(res.status).toBe(403);
      expect(await bodyOf(res)).toEqual({
        error: NOT_CONFIRMED,
        code: "link_not_confirmed",
        organisers: [{ email: "pilot@test.com", name: "Test Pilot" }],
      });
    }

    await setLink(s.jane, "user-2", "organiser");
    expect((await upload(s.compId, s.taskId, "user-2", {}, 4)).status).toBe(200);
    // That one is its own, so it may be changed whatever the link rests on.
    await setLink(s.jane, "user-2", null);
    expect((await upload(s.compId, s.taskId, "user-2", {}, 5)).status).toBe(200);
  });

  test("not confirmed: a first track is taken after the two days", async () => {
    const s = await setUp(null);
    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    expect((await upload(s.compId, s.taskId, "user-2", {}, 1)).status).toBe(201);
  });

  test("not confirmed: nor a result entered as a manual flight or a status, after the two days", async () => {
    const s = await setUp(null);
    await flight(s, "user-1");
    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    expect((await upload(s.compId, s.taskId, "user-2", {}, 1)).status).toBe(403);
    await status(s, "user-1", "absent");
    expect((await upload(s.compId, s.taskId, "user-2", {}, 1)).status).toBe(403);
  });

  test("once the competition has closed, a status and a manual flight are the organisers'", async () => {
    const s = await setUp("email", { close_date: "2026-01-08" });
    expect((await flight(s, "user-2")).status).toBe(200);
    vi.setSystemTime(new Date("2026-01-12T06:00:00Z"));
    for (const res of [await status(s, "user-2"), await flight(s, "user-2"), await dropFlight(s, "user-2")]) {
      expect(res.status).toBe(403);
      expect(await bodyOf(res)).toEqual({
        error: "Test Comp has closed. Only an organiser can change this now.",
        code: "comp_closed",
        organisers: [{ email: "pilot@test.com", name: "Test Pilot" }],
      });
    }
    expect((await status(s, "user-1")).status).toBe(200);
  });

  test("an earlier manual flight is put back by an organiser", async () => {
    const s = await setUp("email");
    const { task_manual_flight_id } = await bodyOf(await flight(s, "user-2"));
    expect((await status(s, "user-1")).status).toBe(200);
    const restore = (user: string) =>
      request(
        "POST",
        `/api/comp/${s.compId}/task/${s.taskId}/manual-flight/${s.jane}/restore/${task_manual_flight_id}`,
        { user }
      );
    expect((await restore("user-2")).status).toBe(403);
    expect((await restore("user-1")).status).toBe(200);
  });
});

describe("a copied roster", () => {
  test("brings each link, what it rests on, and the unlinked accounts", async () => {
    await account("user-1");
    await account("user-2", { civl_id: "C-1" });
    const from = await createComp({ name: "From" });
    const jane = (await enter(from, { registered_pilot_name: "Jane", registered_pilot_civl_id: "C-1" }))
      .comp_pilot_id;
    await unlink(from, jane);
    const own = (await enter(from, { registered_pilot_name: "Self" })).comp_pilot_id;
    await setLink(own, "user-1", "self");
    // Added after the entry, so nothing has linked it.
    await enter(from, { registered_pilot_name: "Late", registered_pilot_email: "pilot3@test.com" });
    await account("user-3");

    const clone = await authRequest("POST", `/api/comp/${from}/clone`, { name: "To" });
    expect(clone.status).toBe(201);
    const { comp_id: to } = await bodyOf(clone);
    const rows = await env.DB.prepare(
      `SELECT cp.registered_pilot_name AS name, p.user_id AS user, cp.link_basis AS basis,
              (SELECT GROUP_CONCAT(up.user_id) FROM comp_pilot_unlinked un
               JOIN pilot up ON up.pilot_id = un.pilot_id
               WHERE un.comp_pilot_id = cp.comp_pilot_id) AS unlinked
       FROM comp_pilot cp LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id
       WHERE cp.comp_id = ? ORDER BY name`
    )
      .bind(decodeId(env.SQIDS_ALPHABET, to))
      .all();
    expect(rows.results).toEqual([
      { name: "Jane", user: null, basis: null, unlinked: "user-2" },
      { name: "Late", user: "user-3", basis: "email", unlinked: null },
      { name: "Self", user: "user-1", basis: "self", unlinked: null },
    ]);
  });
});

describe("the links that migration 0047 found", () => {
  test("are confirmed by the address, or by the line the log got on registering", async () => {
    await account("user-1");
    await account("user-2");
    await account("user-3");
    const compId = await createComp();
    const ids: Record<string, string> = {};
    for (const [name, user, email] of [
      ["Address", "user-2", "ADMIN2@test.com"],
      ["Chosen", "user-3", null],
      ["Self", "user-1", null],
    ] as const) {
      ids[name] = (await enter(compId, { registered_pilot_name: name })).comp_pilot_id;
      await setLink(ids[name], user, null);
      if (email) await env.DB.prepare("UPDATE comp_pilot SET registered_pilot_email = ? WHERE registered_pilot_name = ?").bind(email, name).run();
    }
    const other = await createComp({ name: "Other" });
    ids.Unlinked = (await enter(other, { registered_pilot_name: "Unlinked" })).comp_pilot_id;
    await setLink(ids.Unlinked, "user-1", null);
    const log = (id: string, comp: string, user: string, description: string) =>
      env.DB.prepare(
        `INSERT INTO audit_log (comp_id, timestamp, actor_user_id, actor_name, subject_type, subject_id, subject_name, description)
         VALUES (?, '2026-08-10T00:00:00Z', ?, 'x', 'pilot', ?, 'x', ?)`
      )
        .bind(decodeId(env.SQIDS_ALPHABET, comp), user, decodeId(env.SQIDS_ALPHABET, id), description)
        .run();
    const registered = (name: string) =>
      `Registered pilot "${name}" (class: open, CIVL ID 7) on first upload, declining 1 unclaimed registration already on the roster`;
    await log(ids.Self, compId, "user-1", registered("Self"));
    await log(ids.Unlinked, other, "user-1", registered("Unlinked"));
    await log(ids.Unlinked, other, "user-1", 'Unlinked "Unlinked" from GlideComp account');
    // Somebody else's registration says nothing about this account.
    await log(ids.Chosen, compId, "user-1", registered("Chosen"));

    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0047_"))!;
    const updates = migration.queries.filter((q) => q.includes("UPDATE comp_pilot SET"));
    expect(updates).toHaveLength(2);
    for (const sql of updates) await env.DB.prepare(sql).run();

    expect((await linkOf(ids.Address)).basis).toBe("email");
    expect((await linkOf(ids.Self)).basis).toBe("self");
    expect((await linkOf(ids.Chosen)).basis).toBeNull();
    expect((await linkOf(ids.Unlinked)).basis).toBeNull();
  });
});
