/**
 * The tracks that were replaced, kept 30 days so they can be put back
 * (src/track-versions.ts, src/track-restore.ts), what may replace what
 * (`replacementRefusal()` in src/track-upload.ts), and how long a task takes a
 * track from somebody other than its pilot (`othersTooLate`).
 */
import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  AS_NEW_PILOT,
  anonUploadRequest,
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  gzipIgc,
  onTheTaskDay,
  request,
  uploadRequest,
} from "./helpers";
import { forgeIgc, type XCTask } from "@glidecomp/engine";
import worker from "../src/index";
import type { Env } from "../src/env";
import type { EmailMessage } from "../src/track-notice-email";
import { decodeId } from "../src/sqids";
import { KEPT_DAYS, purgeReplacedTracks, restoreLink } from "../src/track-versions";
import { othersLastDay, othersTooLate } from "../src/submission-gate";

type Body = Record<string, any>;
const bodyOf = async (res: Response) => (await res.json()) as Body;

const JANE = { kind: "civl_id", value: "12345" };

interface Setup {
  compId: string;
  taskId: string;
  jane: string;
}

/** Four turnpoints along the equator, for a test that needs a route. */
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

/** An open comp with Jane Smith on its roster, who has an email address. */
async function setUp(
  pilot: Record<string, unknown> = {},
  comp: Record<string, unknown> = {}
): Promise<Setup> {
  const compId = await createComp({ open_igc_upload: true, ...comp });
  const taskId = await createTask(compId);
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Jane Smith",
    pilot_class: "open",
    registered_pilot_civl_id: "12345",
    registered_pilot_email: "jane@example.com",
    ...pilot,
  });
  return { compId, taskId, jane: (await bodyOf(res)).comp_pilot_id };
}

const anon = async (s: Setup, n: number) =>
  anonUploadRequest(s.compId, s.taskId, await flightIgcPayload(undefined, n), JANE);

const byOrganiser = async (s: Setup, n: number) =>
  uploadRequest(`/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`, await flightIgcPayload(undefined, n), {
    user: "user-1",
  });

/** Which file is on file: the `n` of the flight, read back from storage. */
async function onFile(): Promise<{ n: number; row: Body }> {
  const row = (await env.DB.prepare("SELECT * FROM task_track").first<Body>())!;
  const object = await env.R2.get(row.igc_filename);
  const stream = object!.body.pipeThrough(new DecompressionStream("gzip"));
  const text = await new Response(stream).text();
  return { n: Number(/TEST FLIGHT (\d+)/.exec(text)?.[1] ?? 0), row };
}

const versions = async () =>
  (await env.DB.prepare("SELECT * FROM task_track_version ORDER BY task_track_version_id").all<Body>())
    .results;

const auditLines = async () =>
  (await env.DB.prepare("SELECT description FROM audit_log ORDER BY audit_id").all<{ description: string }>())
    .results.map((r) => r.description);

/** A key for the newest kept track, as the email carries one. */
async function keyForNewest(sentTo = "jane@example.com"): Promise<string> {
  const kept = await versions();
  const { task_track_version_id, task_track_id } = kept[kept.length - 1];
  const track = await env.DB.prepare("SELECT igc_filename FROM task_track WHERE task_track_id = ?")
    .bind(task_track_id)
    .first<{ igc_filename: string }>();
  const link = await restoreLink(
    env.DB,
    task_track_version_id,
    "https://x",
    sentTo,
    track!.igc_filename
  );
  return link!.split("#")[1];
}

/** The worker with other bindings than the tests': a mailbox, or storage or a
 * database that does something in the middle of a request. */
async function callWith(
  bindings: Record<string, unknown>,
  path: string,
  init: RequestInit
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://test${path}`, { method: "POST", ...init }) as never,
    { ...env, ...bindings } as unknown as Env,
    ctx
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const anonWith = async (bindings: Record<string, unknown>, s: Setup, n: number) =>
  callWith(bindings, `/api/comp/${s.compId}/task/${s.taskId}/igc/open-submit`, {
    headers: { "x-pilot-ident-kind": JANE.kind, "x-pilot-ident": JANE.value },
    body: await flightIgcPayload(undefined, n),
  });

/** Worker tests have no EMAIL binding, so this is one. */
const mailbox = (sent: EmailMessage[]) => ({
  send: async (m: EmailMessage) => void sent.push(m),
});

/** The database, except that the answer to the first batch with `sql` in it
 * is lost after the batch has run. */
function losing(sql: string): D1Database {
  let lost = false;
  const text = new WeakMap<object, string>();
  const noting = (statement: D1PreparedStatement, source: string): D1PreparedStatement => {
    text.set(statement, source);
    const bind = statement.bind.bind(statement);
    statement.bind = (...args: unknown[]) => noting(bind(...args), source);
    return statement;
  };
  return new Proxy(env.DB, {
    get(target, name) {
      if (name === "prepare") return (source: string) => noting(target.prepare(source), source);
      if (name === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(statements);
          if (!lost && statements.some((st) => text.get(st)?.includes(sql))) {
            lost = true;
            throw new Error("D1_ERROR: Network connection lost.");
          }
          return results;
        };
      }
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Storage that runs `first` just before the first file is written. */
function storageThat(first: () => Promise<unknown>): R2Bucket {
  let done = false;
  return new Proxy(env.R2, {
    get(target, name) {
      if (name === "put") {
        return async (...args: Parameters<R2Bucket["put"]>) => {
          if (!done) {
            done = true;
            await first();
          }
          return target.put(...args);
        };
      }
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const look = (key: unknown) => request("POST", "/api/comp/restore-track/look", { body: { key } });
const restore = (key: unknown, version_id: unknown) =>
  request("POST", "/api/comp/restore-track", { body: { key, version_id } });

onTheTaskDay();

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
});

describe("a replaced track is kept", () => {
  test("its row and its file, beside the one that replaced it", async () => {
    const s = await setUp();
    expect((await anon(s, 1)).status).toBe(201);
    const first = await onFile();
    expect((await anon(s, 2)).status).toBe(200);

    expect((await onFile()).n).toBe(2);
    const kept = await versions();
    expect(kept).toHaveLength(1);
    expect(kept[0].igc_filename).toBe(first.row.igc_filename);
    expect(kept[0].uploaded_by_name).toBe("anonymous submission");
    expect(await env.R2.head(kept[0].igc_filename)).not.toBeNull();
  });

  test("the organiser's ruling stays with the file it was made about", async () => {
    const s = await setUp();
    await anon(s, 1);
    await env.DB.prepare("UPDATE task_track SET quality_override = 1").run();
    await anon(s, 2);

    expect((await onFile()).row.quality_override).toBe(0);
    expect((await versions())[0].quality_override).toBe(1);
    expect((await auditLines()).join("\n")).toContain("does not cover this one");
  });

  test("the hourly job deletes it, file and row, after 30 days and not before", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const [kept] = await versions();
    const day = 24 * 60 * 60 * 1000;
    const replaced = new Date(kept.replaced_at).getTime();

    expect(await purgeReplacedTracks(env.DB, env.R2, new Date(replaced + KEPT_DAYS * day - 1))).toBe(0);
    expect(await versions()).toHaveLength(1);

    // An hour on, so that no restore is still using it.
    const hour = 60 * 60 * 1000;
    expect(
      await purgeReplacedTracks(env.DB, env.R2, new Date(replaced + KEPT_DAYS * day + hour))
    ).toBe(1);
    expect(await versions()).toHaveLength(0);
    expect(await env.R2.head(kept.igc_filename)).toBeNull();
    expect((await onFile()).n).toBe(2);
  });

  test("the hourly run does it, as the privacy policy's \"within a day\" needs", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const [kept] = await versions();
    const hourly = () =>
      worker.scheduled!(
        createScheduledController({ cron: "19 * * * *" }),
        env as unknown as Env,
        createExecutionContext()
      );
    await hourly();
    expect(await versions()).toHaveLength(1);

    const longAgo = new Date(Date.now() - (KEPT_DAYS * 24 + 2) * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE task_track_version SET replaced_at = ?").bind(longAgo).run();
    await hourly();
    expect(await versions()).toHaveLength(0);
    expect(await env.R2.head(kept.igc_filename)).toBeNull();
  });

  test("deleting the track deletes the earlier ones' files too", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const res = await authRequest("DELETE", `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`);
    expect(res.status).toBe(200);
    expect((await env.R2.list()).objects).toHaveLength(0);
    expect(await versions()).toHaveLength(0);
  });
});

describe("what may replace what", () => {
  test("without signing in, not a track somebody signed in to file", async () => {
    const s = await setUp();
    expect((await byOrganiser(s, 1)).status).toBe(201);
    const res = await anon(s, 2);
    expect(res.status).toBe(403);
    const body = await bodyOf(res);
    expect(body.code).toBe("replace_needs_sign_in");
    expect(body.error).toBe(
      "Jane Smith already has a track on file for Test Task. Sign in to replace it."
    );
    expect(body.field).toBeUndefined();
    expect(body.organisers.length).toBeGreaterThan(0);
    expect((await onFile()).n).toBe(1);
    expect((await env.R2.list()).objects).toHaveLength(1);
  });

  test("without signing in, not when there is no address to tell the pilot at", async () => {
    const s = await setUp({ registered_pilot_email: null });
    expect((await anon(s, 1)).status).toBe(201);
    const res = await anon(s, 2);
    expect(res.status).toBe(403);
    // The same answer as above: which reason it was is about the pilot.
    expect((await bodyOf(res)).code).toBe("replace_needs_sign_in");
    expect((await onFile()).n).toBe(1);
  });

  test("the same file again is still the submission that arrived", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    const res = await anon(s, 1);
    expect(res.status).toBe(200);
    expect((await bodyOf(res)).duplicate).toBe(true);
  });

  test("no file without a flight replaces one that has one, whoever sends it", async () => {
    const s = await setUp();
    await anon(s, 1);
    const empty = await gzipIgc("AXCT001Test\r\nHFDTE050126\r\nLNO FIXES HERE\r\n");
    const answers = [
      await anonUploadRequest(s.compId, s.taskId, empty, JANE),
      await uploadRequest(`/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`, empty, {
        user: "user-1",
      }),
    ];
    for (const res of answers) {
      expect(res.status).toBe(409);
      const body = await bodyOf(res);
      expect(body.code).toBe("no_flight_in_file");
      expect(body.field).toBe("file");
    }
    expect((await onFile()).n).toBe(1);
  });

  test("nor does a log of the drive to launch replace a flight", async () => {
    const s = await setUp({}, { timezone: "UTC" });
    await authRequest("PATCH", `/api/comp/${s.compId}/task/${s.taskId}`, { xctsk: ROUTE });
    const flown = forgeIgc(ROUTE as unknown as XCTask, {
      pilot: "Jane Smith",
      glider: "Test",
      startSec: 2 * 3600,
      rate: 5,
      speedKmh: 40,
      headerDate: new Date("2026-01-05T00:00:00Z"),
      random: () => 0.5,
    }).text;
    // The same hours, on the ground: down a road at 60 km/h, at one altitude.
    const onRoad = Array.from({ length: 240 }, (_, i) => {
      const t = new Date(Date.UTC(2026, 0, 5, 2, 0, i * 10)).toISOString().slice(11, 19);
      const minutes = String(Math.round(i * 0.09 * 1000)).padStart(5, "0");
      return `B${t.replaceAll(":", "")}0000000N000${minutes}EA0030000300`;
    });
    const driven = ["AXCT001Test", "HFDTE050126", ...onRoad, ""].join("\r\n");
    const send = async (text: string) =>
      anonUploadRequest(s.compId, s.taskId, await gzipIgc(text), JANE);

    // The drive first, which the flight may replace, and not the other way.
    const first = await bodyOf(await send(driven));
    expect(first.track_quality.findings.map((f: Body) => f.id)).toContain("never-airborne");
    expect((await send(flown)).status).toBe(200);
    const again = await send(driven.replace("Test", "Again"));
    expect(again.status).toBe(409);
    expect((await bodyOf(again)).code).toBe("no_flight_in_file");
    // Nor does the pilot's own link put the drive back.
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    expect((await bodyOf(await restore(key, id))).code).toBe("no_flight_in_file");
  });

  test("an earlier track is never dropped to make room: the replacement is refused", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    await env.DB.batch(
      Array.from({ length: 9 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO task_track_version (task_track_id, igc_filename, uploaded_at, file_size, replaced_at)
           SELECT task_track_id, ?, uploaded_at, 1, uploaded_at FROM task_track`
        ).bind(`filler-${i}`)
      )
    );
    const res = await anon(s, 3);
    expect(res.status).toBe(409);
    expect((await bodyOf(res)).code).toBe("replaced_too_often");
    expect(await versions()).toHaveLength(10);
    // The organiser still can: nobody else uses up their room.
    expect((await byOrganiser(s, 3)).status).toBe(200);
  });

  test("an address that has replaced ten today is asked to sign in, and can still file a first track", async () => {
    const s = await setUp();
    const headers = { "cf-connecting-ip": "203.0.113.9" };
    const send = async (n: number, civl: string) =>
      uploadRequest(
        `/api/comp/${s.compId}/task/${s.taskId}/igc/open-submit`,
        await flightIgcPayload(undefined, n),
        { headers: { ...headers, "x-pilot-ident-kind": "civl_id", "x-pilot-ident": civl } }
      );
    expect((await send(1, "12345")).status).toBe(201);
    expect((await send(2, "12345")).status).toBe(200);
    const spent = await env.DB.prepare(
      `UPDATE "rateLimit" SET "count" = 10 WHERE "key" LIKE 'anon-igc:replace:%'`
    ).run();
    // Charged for the replacement, and by address.
    expect(spent.meta.changes).toBe(1);

    const refused = await send(3, "12345");
    expect(refused.status).toBe(403);
    expect((await bodyOf(refused)).code).toBe("replace_needs_sign_in");

    await authRequest("POST", `/api/comp/${s.compId}/pilot`, {
      registered_pilot_name: "Bob Jones",
      pilot_class: "open",
      registered_pilot_civl_id: "222",
    });
    expect((await send(4, "222")).status).toBe(201);
  });
});

describe("when two things happen at once", () => {
  test("a track filed meanwhile by an organiser is not replaced without signing in", async () => {
    const s = await setUp();
    await anon(s, 1);
    const res = await anonWith({ R2: storageThat(() => byOrganiser(s, 2)) }, s, 3);
    expect(res.status).toBe(403);
    expect((await bodyOf(res)).code).toBe("replace_needs_sign_in");
    expect((await onFile()).n).toBe(2);
    // Nothing of the refused file is left.
    expect((await env.R2.list()).objects).toHaveLength(2);
    expect(await versions()).toHaveLength(1);
  });

  test("two first tracks: the second replaces the first, which is kept", async () => {
    const s = await setUp();
    const res = await anonWith({ R2: storageThat(() => anon(s, 1)) }, s, 2);
    expect(res.status).toBe(200);
    expect((await bodyOf(res)).replaced).toBe(true);
    expect((await onFile()).n).toBe(2);
    expect(await versions()).toHaveLength(1);
    expect((await env.R2.list()).objects).toHaveLength(2);
  });

  test("the track is deleted meanwhile: this is a first track", async () => {
    const s = await setUp();
    await anon(s, 1);
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`;
    const res = await anonWith({ R2: storageThat(() => authRequest("DELETE", path)) }, s, 2);
    expect(res.status).toBe(201);
    expect((await onFile()).n).toBe(2);
    expect((await env.R2.list()).objects).toHaveLength(1);
  });

  test("a store that happened, though its answer was lost, is a submission like any other", async () => {
    const s = await setUp();
    await anon(s, 1);
    const sent: EmailMessage[] = [];
    const res = await anonWith(
      { DB: losing("INSERT INTO task_track_version"), EMAIL: mailbox(sent) },
      s,
      2
    );
    expect(res.status).toBe(200);
    expect((await onFile()).n).toBe(2);
    expect(sent[0].text).toContain("/restore-track#");
    expect((await auditLines()).join("\n")).toContain("Replaced");
  });

  test("a restore that happened, though its answer was lost, is logged and scored", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    const version_id = (await bodyOf(await look(key))).earlier[0].version_id;
    const res = await callWith(
      { DB: losing("UPDATE task_track_version SET") },
      "/api/comp/restore-track",
      { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, version_id }) }
    );
    expect(res.status).toBe(200);
    expect((await onFile()).n).toBe(1);
    expect((await auditLines()).join("\n")).toContain("Restored the track for Jane Smith");
  });

  test("a file stored though storage said it was not is not left behind", async () => {
    const s = await setUp();
    const R2 = new Proxy(env.R2, {
      get(target, name) {
        if (name === "put") {
          return async (...args: Parameters<R2Bucket["put"]>) => {
            await target.put(...args);
            throw new Error("put: Internal error (10001)");
          };
        }
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect((await anonWith({ R2 }, s, 1)).status).toBe(500);
    expect((await env.R2.list()).objects).toHaveLength(0);
  });

  test("a delete that happened, though its answer was lost, takes the files", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`;
    const res = await callWith({ DB: losing("DELETE FROM task_track WHERE") }, path, {
      method: "DELETE",
      headers: { Cookie: "better-auth.test-user=user-1" },
    });
    expect(res.status).toBe(500);
    expect((await env.R2.list()).objects).toHaveLength(0);
  });

  test("a track moved to another task meanwhile does not take the new file along", async () => {
    const s = await setUp();
    await anon(s, 1);
    const to = await createTask(s.compId, { name: "Same Day" });
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}/move`;
    const res = await anonWith(
      { R2: storageThat(() => authRequest("POST", path, { to_task_id: to })) },
      s,
      2
    );
    // The old task has none now, so this is a first track there.
    expect(res.status).toBe(201);
    const { results } = await env.DB.prepare(
      "SELECT task_id, igc_filename FROM task_track ORDER BY task_id"
    ).all<{ task_id: number; igc_filename: string }>();
    expect(results).toHaveLength(2);
    expect(await versions()).toHaveLength(0);
    expect((await env.R2.list()).objects).toHaveLength(2);
  });

  test("the same restore asked for twice at once succeeds twice", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    const answers = await Promise.all([restore(key, id), restore(key, id)]);
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect((await onFile()).n).toBe(1);
    expect((await auditLines()).filter((l) => l.startsWith("Restored"))).toHaveLength(1);
  });

  test("no link is made once an organiser has replaced the track that replaced it", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const [kept] = await versions();
    const replacedBy = (await onFile()).row.igc_filename;
    await byOrganiser(s, 3);
    expect(
      await restoreLink(
        env.DB,
        kept.task_track_version_id,
        "https://x",
        "jane@example.com",
        replacedBy
      )
    ).toBeNull();
  });

  test("the last replacement an address has left is spent once", async () => {
    const s = await setUp();
    const bob = await authRequest("POST", `/api/comp/${s.compId}/pilot`, {
      registered_pilot_name: "Bob Jones",
      pilot_class: "open",
      registered_pilot_civl_id: "222",
      registered_pilot_email: "bob@example.com",
    });
    expect(bob.status).toBe(201);
    const send = async (n: number, civl: string) =>
      anonUploadRequest(s.compId, s.taskId, await flightIgcPayload(undefined, n), {
        kind: "civl_id",
        value: civl,
      });
    await send(1, "12345");
    await send(2, "222");
    await send(3, "12345");
    await env.DB.prepare(
      `UPDATE "rateLimit" SET "count" = 9 WHERE "key" LIKE 'anon-igc:replace:%'`
    ).run();
    const answers = await Promise.all([send(4, "12345"), send(5, "222")]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 403]);
  });
});

describe("two days after the task", () => {
  test("the limit is the end of the second day, in the competition's zone", () => {
    expect(othersLastDay("2026-01-05")).toBe("2026-01-07");
    expect(othersLastDay("2026-12-30")).toBe("2027-01-01");
    const melbourne = "Australia/Melbourne"; // UTC+11 in January
    expect(othersTooLate("2026-01-05", melbourne, new Date("2026-01-07T12:59:59Z"))).toBe(false);
    expect(othersTooLate("2026-01-05", melbourne, new Date("2026-01-07T13:00:00Z"))).toBe(true);
    expect(othersTooLate("2026-01-05", "UTC", new Date("2026-01-07T23:59:59Z"))).toBe(false);
    expect(othersTooLate("2026-01-05", "UTC", new Date("2026-01-08T00:00:00Z"))).toBe(true);
    // No zone yet: until the day is over everywhere.
    expect(othersTooLate("2026-01-05", null, new Date("2026-01-08T11:59:59Z"))).toBe(false);
    expect(othersTooLate("2026-01-05", null, new Date("2026-01-08T12:00:00Z"))).toBe(true);
  });

  test("without signing in, a track is refused and a sign-in offered", async () => {
    const s = await setUp();
    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    const res = await anon(s, 1);
    expect(res.status).toBe(403);
    const body = await bodyOf(res);
    expect(body.code).toBe("anonymous_too_late");
    expect(body.error).toBe(
      "Test Task took tracks without signing in until Wed 7 Jan 2026. Sign in to submit yours."
    );
    expect(body.comp.name).toBe("Test Comp");
  });

  test("it says the same whether or not the identifier is on the roster", async () => {
    const s = await setUp();
    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    const known = await bodyOf(await anon(s, 1));
    const unknown = await bodyOf(
      await anonUploadRequest(s.compId, s.taskId, await flightIgcPayload(), {
        kind: "civl_id",
        value: "99999",
      })
    );
    expect(unknown).toEqual(known);
  });

  test("a pilot files and replaces their own, and an organiser anybody's", async () => {
    const s = await setUp();
    vi.setSystemTime(new Date("2026-01-20T06:00:00Z"));
    const own = async (n: number) =>
      uploadRequest(`/api/comp/${s.compId}/task/${s.taskId}/igc`, await flightIgcPayload(undefined, n), {
        user: "user-2",
        headers: AS_NEW_PILOT,
      });
    expect((await own(1)).status).toBe(201);
    expect((await own(2)).status).toBe(200);
    expect((await byOrganiser(s, 3)).status).toBe(201);
  });

  test("a pilot files for another pilot until then, and not after", async () => {
    const s = await setUp();
    const forJane = async (n: number) =>
      uploadRequest(
        `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`,
        await flightIgcPayload(undefined, n),
        { user: "user-2" }
      );
    const own = await uploadRequest(
      `/api/comp/${s.compId}/task/${s.taskId}/igc`,
      await flightIgcPayload(undefined, 9),
      { user: "user-2", headers: AS_NEW_PILOT }
    );
    const ownId = (await bodyOf(own)).comp_pilot_id;
    expect((await forJane(1)).status).toBe(201);

    vi.setSystemTime(new Date("2026-01-09T06:00:00Z"));
    const res = await forJane(2);
    expect(res.status).toBe(403);
    const body = await bodyOf(res);
    expect(body.code).toBe("others_too_late");
    expect(body.error).toContain("Jane Smith can still sign in and submit this one");

    // The same route, naming themselves, is their own upload.
    const again = await uploadRequest(
      `/api/comp/${s.compId}/task/${s.taskId}/igc/${ownId}`,
      await flightIgcPayload(undefined, 10),
      { user: "user-2" }
    );
    expect(again.status).toBe(200);
  });

  test("a pilot never changes another pilot's status or manual flight", async () => {
    const s = await setUp();
    await authRequest("PATCH", `/api/comp/${s.compId}/task/${s.taskId}`, { xctsk: ROUTE });
    const own = await uploadRequest(
      `/api/comp/${s.compId}/task/${s.taskId}/igc`,
      await flightIgcPayload(undefined, 9),
      { user: "user-2", headers: AS_NEW_PILOT }
    );
    const ownId = (await bodyOf(own)).comp_pilot_id;
    await byOrganiser(s, 1);
    const status = (pilot: string, user: string) =>
      request("PUT", `/api/comp/${s.compId}/task/${s.taskId}/pilot-status/${pilot}`, {
        user,
        body: { status_key: "dnf" },
      });
    const flight = (pilot: string, user: string) =>
      request("PUT", `/api/comp/${s.compId}/task/${s.taskId}/manual-flight/${pilot}`, {
        user,
        body: { last_reached_tp_index: 0, landing_lat: 47, landing_lon: 11 },
      });

    for (const res of [await status(s.jane, "user-2"), await flight(s.jane, "user-2")]) {
      expect(res.status).toBe(403);
      expect((await bodyOf(res)).code).toBe("not_your_result");
    }
    expect((await onFile()).row.active).toBe(1);
    // The pilot, and the organiser.
    expect((await flight(ownId, "user-2")).status).toBe(200);
    expect((await status(s.jane, "user-1")).status).toBe(200);
  });
});

describe("the link in the email", () => {
  const anonWithMail = (s: Setup, n: number, sent: EmailMessage[]) =>
    anonWith({ EMAIL: mailbox(sent) }, s, n);

  test("shows both tracks and puts the earlier one back, end to end", async () => {
    const s = await setUp();
    const sent: EmailMessage[] = [];
    expect((await anonWithMail(s, 1, sent)).status).toBe(201);
    expect(sent[0].text).not.toContain("restore-track");

    vi.setSystemTime(new Date("2026-01-05T09:00:00Z"));
    expect((await anonWithMail(s, 2, sent)).status).toBe(200);
    const link = /https:\/\/\S+\/restore-track#(\S+)/.exec(sent[1].text)!;
    const key = link[1];
    expect(sent[1].html).toContain(link[0]);

    // Stored as a hash, and in nothing public.
    const [kept] = await versions();
    expect(kept.restore_key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await versions())).not.toContain(key);
    expect((await auditLines()).join("\n")).not.toContain(key);

    // Looking changes nothing.
    const page = await look(key);
    expect(page.status).toBe(200);
    expect(page.headers.get("Cache-Control")).toBe("private, no-store");
    const seen = await bodyOf(page);
    expect(seen.pilot_name).toBe("Jane Smith");
    expect(seen.task.name).toBe("Test Task");
    expect(seen.closed).toBeNull();
    expect(seen.on_file.uploaded_at).toBe("2026-01-05T09:00:00.000Z");
    expect(seen.earlier).toHaveLength(1);
    expect(seen.earlier[0].uploaded_at).toBe("2026-01-05T06:00:00.000Z");
    expect(seen.earlier[0].flight_summary.fix_count).toBe(4);
    expect(JSON.stringify(seen)).not.toContain("jane@example.com");
    expect(JSON.stringify(seen)).not.toContain(".igc");
    expect((await onFile()).n).toBe(2);

    vi.setSystemTime(new Date("2026-01-06T06:00:00Z"));
    expect((await restore(key, seen.earlier[0].version_id)).status).toBe(200);

    const now = await onFile();
    expect(now.n).toBe(1);
    // With its own upload record: it was filed when it was filed.
    expect(now.row.uploaded_at).toBe("2026-01-05T06:00:00.000Z");
    expect(now.row.replace_needs_sign_in).toBe(1);
    // The one it displaced took its place, and the link still works.
    const after = await versions();
    expect(after).toHaveLength(1);
    expect(after[0].uploaded_at).toBe("2026-01-05T09:00:00.000Z");
    expect(after[0].replaced_at).toBe("2026-01-06T06:00:00.000Z");
    expect((await env.R2.list()).objects).toHaveLength(2);

    expect((await auditLines()).join("\n")).toContain(
      "Restored the track for Jane Smith that was filed without signing in on Mon 5 Jan 2026, " +
        "in place of the one filed without signing in, with the link emailed to the pilot"
    );

    // From here on, replacing it needs a sign-in.
    expect((await bodyOf(await anon(s, 3))).code).toBe("replace_needs_sign_in");

    // And the restore can be undone the same way.
    const again = await bodyOf(await look(key));
    expect((await restore(key, again.earlier[0].version_id)).status).toBe(200);
    expect((await onFile()).n).toBe(2);
  });

  test("an unknown, a malformed and an expired key answer the same", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;

    const unknown = await look("A".repeat(43));
    const malformed = await look("nope");
    vi.setSystemTime(new Date("2026-02-05T06:00:00Z"));
    const expired = await look(key);
    for (const res of [unknown, malformed, expired]) expect(res.status).toBe(404);
    const said = await bodyOf(unknown);
    expect(said.code).toBe("link_unknown");
    expect(await bodyOf(malformed)).toEqual(said);
    expect(await bodyOf(expired)).toEqual(said);
    expect((await restore(key, id)).status).toBe(404);
    expect((await onFile()).n).toBe(2);
  });

  test("asked twice for the same track, it is on file after both", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    expect((await restore(key, id)).status).toBe(200);
    const lines = await auditLines();
    // The answer was lost, so the pilot presses again.
    expect((await restore(key, id)).status).toBe(200);
    expect((await onFile()).n).toBe(1);
    expect(await auditLines()).toEqual(lines);
  });

  test("it ends 30 days after it was sent, however often it is used", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    vi.setSystemTime(new Date("2026-01-30T06:00:00Z"));
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    expect((await restore(key, id)).status).toBe(200);
    expect((await look(key)).status).toBe(200);
    vi.setSystemTime(new Date("2026-02-04T06:00:01Z"));
    expect((await look(key)).status).toBe(404);
    // The track it displaced is still kept: its own 30 days began later.
    expect(await versions()).toHaveLength(1);
  });

  test("it ends when the address it was sent to is no longer the pilot's", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    expect((await look(key)).status).toBe(200);
    const res = await authRequest("PATCH", `/api/comp/${s.compId}/pilot/${s.jane}`, {
      registered_pilot_email: "jane.smith@example.com",
    });
    expect(res.status).toBe(200);
    expect((await bodyOf(await look(key))).code).toBe("link_unknown");
  });

  test("it ends when an organiser replaces the track, or restores one", async () => {
    const replaced = await setUp();
    await anon(replaced, 1);
    await anon(replaced, 2);
    const first = await keyForNewest();
    expect((await byOrganiser(replaced, 3)).status).toBe(200);
    expect((await look(first)).status).toBe(404);

    const restored = await setUp();
    const path = `/api/comp/${restored.compId}/task/${restored.taskId}/igc`;
    await anon(restored, 4);
    await anon(restored, 5);
    const second = await keyForNewest();
    const [track] = (await bodyOf(await authRequest("GET", path))).tracks;
    const { version_id } = track.earlier_tracks[0];
    expect(
      (await authRequest("POST", `${path}/${restored.jane}/restore`, { version_id })).status
    ).toBe(200);
    expect((await look(second)).status).toBe(404);
  });

  test("it ends when an organiser sets the pilot's status, and not when the pilot does", async () => {
    const s = await setUp({ registered_pilot_email: "admin2@test.com" });
    await env.DB.prepare(
      `INSERT OR IGNORE INTO pilot (user_id, name) VALUES ('user-2', 'Admin Two')`
    ).run();
    await env.DB.prepare(
      `UPDATE comp_pilot SET link_basis = 'email',
         pilot_id = (SELECT pilot_id FROM pilot WHERE user_id = 'user-2')`
    ).run();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest("admin2@test.com");
    const dnf = (user: string) =>
      request("PUT", `/api/comp/${s.compId}/task/${s.taskId}/pilot-status/${s.jane}`, {
        user,
        body: { status_key: "dnf" },
      });
    expect((await dnf("user-2")).status).toBe(200);
    expect((await onFile()).row.active).toBe(0);
    expect((await look(key)).status).toBe(200);
    expect((await dnf("user-1")).status).toBe(200);
    expect((await look(key)).status).toBe(404);
  });

  test("it ends when an organiser makes a track count again", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    await env.DB.prepare("UPDATE task_track SET active = 1").run();
    const key = await keyForNewest();
    await env.DB.prepare("UPDATE task_track SET active = 0").run();
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}/restore`;
    expect((await authRequest("POST", path, {})).status).toBe(200);
    expect((await look(key)).status).toBe(404);
  });

  test("with many earlier tracks it says which it did not read, and reads the oldest", async () => {
    const s = await setUp();
    for (let n = 1; n <= 8; n++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 5, 6, n)));
      await env.DB.prepare(`DELETE FROM "rateLimit"`).run();
      expect((await anon(s, n)).status).toBe(n === 1 ? 201 : 200);
    }
    const { earlier } = await bodyOf(await look(await keyForNewest()));
    expect(earlier).toHaveLength(7);
    expect(earlier[6].flight_summary.fix_count).toBe(4);
    const unread = earlier.filter((t: Body) => !t.flight_read);
    expect(unread).toHaveLength(2);
    expect(unread.every((t: Body) => t.flight_summary === null)).toBe(true);
  });

  test("a hidden competition answers as an unknown key does", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    await authRequest("PATCH", `/api/comp/${s.compId}`, { test: true });
    const res = await look(key);
    expect(res.status).toBe(404);
    expect((await bodyOf(res)).code).toBe("link_unknown");
  });

  test("it reaches this pilot's tracks on this task and no others", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    // Another pilot's kept track, whose id the caller guessed.
    const other = await authRequest("POST", `/api/comp/${s.compId}/pilot`, {
      registered_pilot_name: "Bob Jones",
      pilot_class: "open",
    });
    const bob = { ...s, jane: (await bodyOf(other)).comp_pilot_id };
    await byOrganiser(bob, 5);
    await byOrganiser(bob, 6);
    const list = await bodyOf(await authRequest("GET", `/api/comp/${s.compId}/task/${s.taskId}/igc`));
    const bobs = list.tracks.find((t: Body) => t.pilot_name === "Bob Jones").earlier_tracks[0];

    expect((await bodyOf(await look(key))).earlier).toHaveLength(1);
    const res = await restore(key, bobs.version_id);
    expect(res.status).toBe(404);
    expect((await bodyOf(res)).code).toBe("version_gone");
  });

  test("once the task is closed, the organiser is who to ask", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    await authRequest("PATCH", `/api/comp/${s.compId}/task/${s.taskId}`, { submissions_closed: true });

    const page = await look(key);
    expect(page.status).toBe(200);
    const { closed } = await bodyOf(page);
    expect(closed.code).toBe("submissions_closed");
    expect(closed.organisers.length).toBeGreaterThan(0);

    const res = await restore(key, id);
    expect(res.status).toBe(403);
    expect((await bodyOf(res)).code).toBe("submissions_closed");
    expect((await onFile()).n).toBe(2);
  });

  test("it works past the two days: it is an undo, not a submission", async () => {
    const s = await setUp();
    await anon(s, 1);
    await anon(s, 2);
    const key = await keyForNewest();
    vi.setSystemTime(new Date("2026-01-20T06:00:00Z"));
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    expect((await restore(key, id)).status).toBe(200);
    expect((await onFile()).n).toBe(1);
  });

  test("a track with a flight is not swapped for one without", async () => {
    const s = await setUp();
    await anonUploadRequest(
      s.compId,
      s.taskId,
      await gzipIgc("AXCT001Test\r\nHFDTE050126\r\nLNO FIXES HERE\r\n"),
      JANE
    );
    expect((await anon(s, 2)).status).toBe(200);
    const key = await keyForNewest();
    const id = (await bodyOf(await look(key))).earlier[0].version_id;
    const res = await restore(key, id);
    expect(res.status).toBe(409);
    expect((await bodyOf(res)).code).toBe("no_flight_in_file");
    expect((await onFile()).n).toBe(2);
  });

  test("wrong keys from one address run out", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 41; i++) last = await look("B".repeat(43));
    expect(last!.status).toBe(429);
    expect(last!.headers.get("Retry-After")).toBeTruthy();
  });
});

describe("an account that says it is this pilot", () => {
  const upload = async (s: Setup, n: number, sent: EmailMessage[], headers = {}) =>
    callWith({ EMAIL: mailbox(sent) }, `/api/comp/${s.compId}/task/${s.taskId}/igc`, {
      headers: { Cookie: "better-auth.test-user=user-2", ...headers },
      body: await flightIgcPayload(undefined, n),
    });

  /** Jane's registration, linked to user-2's account, which has filed nothing. */
  async function linked(basis: "organiser" | null, pilot = {}): Promise<Setup> {
    const s = await setUp(pilot);
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO pilot (user_id, name) VALUES ('user-2', 'Admin Two')"),
      env.DB.prepare(
        `UPDATE comp_pilot SET pilot_id = (SELECT pilot_id FROM pilot WHERE user_id = 'user-2'),
           link_basis = ?
         WHERE comp_pilot_id = ?`
      ).bind(basis, decodeId(env.SQIDS_ALPHABET, s.jane)),
    ]);
    return s;
  }

  test("is announced to the registered address with its first track, and each one after", async () => {
    const s = await linked(null);
    await byOrganiser(s, 1);
    const sent: EmailMessage[] = [];
    expect((await upload(s, 2, sent)).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("jane@example.com");
    expect(sent[0].subject).toBe("Your registration for Test Comp was claimed");
    expect(sent[0].text).toContain(
      "If it was not you, sign in to GlideComp with this email address, and the registration " +
        "is linked to you instead."
    );
    // With the link, which works.
    const key = /restore-track#(\S+)/.exec(sent[0].text)![1];
    const { earlier } = await bodyOf(await look(key));
    expect((await restore(key, earlier[0].version_id)).status).toBe(200);
    expect((await onFile()).n).toBe(1);

    for (const n of [3, 4]) {
      sent.length = 0;
      expect((await upload(s, n, sent)).status).toBe(200);
      expect(sent.map((m) => [m.to, m.subject])).toEqual([
        ["jane@example.com", "Your track for Test Task was replaced"],
      ]);
    }
  });

  test("gets the notices, and the link in them, once it is confirmed", async () => {
    const s = await linked(null);
    const sent: EmailMessage[] = [];
    await anonWith({ EMAIL: mailbox(sent) }, s, 1);
    await anonWith({ EMAIL: mailbox(sent) }, s, 2);
    expect(sent.map((m) => m.to)).toEqual(["jane@example.com", "jane@example.com"]);
    sent.length = 0;

    await env.DB.prepare("UPDATE comp_pilot SET link_basis = 'organiser'").run();
    await anonWith({ EMAIL: mailbox(sent) }, s, 3);
    expect(sent.map((m) => m.to)).toEqual(["admin2@test.com"]);
    const key = /restore-track#(\S+)/.exec(sent[0].text)![1];
    expect((await look(key)).status).toBe(200);
    // Its link lasts as long as that does.
    await env.DB.prepare("UPDATE comp_pilot SET link_basis = NULL").run();
    expect((await look(key)).status).toBe(404);

    // Its own track is its own business.
    await env.DB.prepare("UPDATE comp_pilot SET link_basis = 'organiser'").run();
    sent.length = 0;
    await byOrganiser(s, 4);
    sent.length = 0;
    expect((await upload(s, 5, sent)).status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  test("with no registered address, is told what others filed, without the link", async () => {
    const s = await linked(null, { registered_pilot_email: undefined });
    await byOrganiser(s, 1);
    const sent: EmailMessage[] = [];
    const res = await callWith(
      { EMAIL: mailbox(sent) },
      `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}`,
      {
        headers: { Cookie: "better-auth.test-user=user-1" },
        body: await flightIgcPayload(undefined, 2),
      }
    );
    expect(res.status).toBe(200);
    expect(sent.map((m) => m.to)).toEqual(["admin2@test.com"]);
    expect(sent[0].text).not.toContain("restore-track");

    // Its own: nobody is known who could be told.
    sent.length = 0;
    const own = await bodyOf(await upload(s, 3, sent));
    expect(own.notified).toEqual({ emailed: false, reason: "own_entry_no_email" });
    expect(sent).toHaveLength(0);
    expect(await auditLines()).toContain(
      "Could not advise Jane Smith about this submission — no email address is registered for them"
    );
    // And without signing in, nobody replaces it.
    expect((await anon(s, 4)).status).toBe(403);
  });

  test("a pilot who puts themselves on the roster is nobody else, and hears nothing", async () => {
    const s = await setUp();
    const sent: EmailMessage[] = [];
    const res = await upload(s, 1, sent, AS_NEW_PILOT);
    expect(res.status).toBe(201);
    expect((await bodyOf(res)).notified.reason).toBe("submitter_is_recipient");
    expect(sent).toHaveLength(0);
  });
});

describe("the organiser's restore", () => {
  test("lists the earlier tracks to organisers, and to nobody else", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    await byOrganiser(s, 2);
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc`;
    const [mine] = (await bodyOf(await authRequest("GET", path))).tracks;
    expect(mine.earlier_tracks).toHaveLength(1);
    expect(mine.earlier_tracks[0].kept_until).toBe("2026-02-04T06:00:00.000Z");
    const [theirs] = (await bodyOf(await request("GET", path))).tracks;
    expect(theirs).not.toHaveProperty("earlier_tracks");
    const [pilots] = (await bodyOf(await request("GET", path, { user: "user-2" }))).tracks;
    expect(pilots).not.toHaveProperty("earlier_tracks");
  });

  test("a ruling on data quality is about the file the organiser was looking at", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc`;
    const [seen] = (await bodyOf(await authRequest("GET", path))).tracks;
    vi.setSystemTime(new Date("2026-01-05T07:00:00Z"));
    await byOrganiser(s, 2);
    const rule = (uploaded_at?: string) =>
      authRequest("PATCH", `${path}/${s.jane}/quality-override`, {
        quality_override: true,
        uploaded_at,
      });
    const late = await rule(seen.uploaded_at);
    expect(late.status).toBe(409);
    expect((await bodyOf(late)).code).toBe("track_changed");
    expect((await onFile()).row.quality_override).toBe(0);
    expect((await rule("2026-01-05T07:00:00.000Z")).status).toBe(200);
    expect((await onFile()).row.quality_override).toBe(1);
  });

  test("puts one back, with its ruling, and says who did", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    await env.DB.prepare("UPDATE task_track SET quality_override = 1").run();
    await byOrganiser(s, 2);
    const path = `/api/comp/${s.compId}/task/${s.taskId}/igc`;
    const [track] = (await bodyOf(await authRequest("GET", path))).tracks;
    const version_id = track.earlier_tracks[0].version_id;

    const denied = await request("POST", `${path}/${s.jane}/restore`, {
      body: { version_id },
      user: "user-2",
    });
    expect(denied.status).toBe(403);

    expect((await authRequest("POST", `${path}/${s.jane}/restore`, { version_id })).status).toBe(200);
    const now = await onFile();
    expect(now.n).toBe(1);
    expect(now.row.quality_override).toBe(1);
    // An organiser's restore does not change who may replace it.
    expect(now.row.replace_needs_sign_in).toBe(0);
    expect((await auditLines()).join("\n")).toContain(
      "Restored the track for Jane Smith that was filed by Test Pilot on Mon 5 Jan 2026"
    );
  });

  test("a version of another pilot's track is not found here", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    await byOrganiser(s, 2);
    const other = await setUp();
    await byOrganiser(other, 3);
    const path = (x: Setup) => `/api/comp/${x.compId}/task/${x.taskId}/igc`;
    const [track] = (await bodyOf(await authRequest("GET", path(s)))).tracks;
    const res = await authRequest("POST", `${path(other)}/${other.jane}/restore`, {
      version_id: track.earlier_tracks[0].version_id,
    });
    expect(res.status).toBe(404);
  });

  test("a move takes the earlier tracks along and drops the rulings on them", async () => {
    const s = await setUp();
    await byOrganiser(s, 1);
    await env.DB.prepare("UPDATE task_track SET quality_override = 1").run();
    await byOrganiser(s, 2);
    const before = await onFile();
    const to = await createTask(s.compId, { name: "Same Day" });
    const res = await authRequest("POST", `/api/comp/${s.compId}/task/${s.taskId}/igc/${s.jane}/move`, {
      to_task_id: to,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await onFile();
    expect(after.row.task_id).toBe(decodeId(env.SQIDS_ALPHABET, to));
    expect(after.row.igc_filename).toBe(before.row.igc_filename);
    expect((await versions())[0].quality_override).toBe(0);
    expect((await env.R2.list()).objects).toHaveLength(2);
  });
});
