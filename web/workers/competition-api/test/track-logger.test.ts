/**
 * Which logger wrote a track, and which pilot that logger has flown for
 * (migration 0042, src/track-logger.ts), plus the idempotent re-send that
 * shares the upload pipeline with it.
 *
 * The rules under test, each one a decision rather than an implementation
 * detail:
 *
 *   - the mapping from loggers to pilots is the tracks themselves, and the
 *     NEWEST track answers — so filing under another pilot is what corrects
 *     a wrong proposal;
 *   - a logger proposes and never disposes: the anonymous route still needs
 *     the pilot the submitter confirmed, and the file has to be that logger's;
 *   - the same bytes again are the submission that already happened.
 */
import { env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import {
  AS_NEW_PILOT,
  authRequest,
  clearCompData,
  createComp,
  createTask,
  gzipIgc,
  onTheTaskDay,
  request,
  uploadRequest,
} from "./helpers";
import { decodeId } from "../src/sqids";
import { NO_LOGGER_ID, findLoggerPilot, scanLoggerIds } from "../src/track-logger";

const ALPHABET = env.SQIDS_ALPHABET;

// Made-up devices, in the shapes real loggers write.
const PHONE = "XCT:1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const PHONE_A = "AXCT1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const TRACKER = "XFM:123456";
const TRACKER_A = "AXFMSFP Flymaster Live, V1.0, S/N 123456";
/** A logger that says nothing about itself. */
const SILENT_A = "AXXXFFL Free Flyers Logbook";

/** An IGC from the given logger. `n` makes the bytes differ: another flight. */
function igc(aRecord: string, n = 0): Promise<Uint8Array> {
  return gzipIgc(`${aRecord}\r\nHFDTE010126\r\nLGLIDECOMP TEST FLIGHT ${n}\r\n`);
}

async function addPilot(compId: string, name: string, extra: Record<string, unknown> = {}) {
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: name,
    pilot_class: "open",
    ...extra,
  });
  expect(res.status).toBeLessThan(300);
  return ((await res.json()) as { comp_pilot_id: string }).comp_pilot_id;
}

/** The organiser (user-1) files a track for a roster pilot. */
function fileFor(compId: string, taskId: string, compPilotId: string, body: Uint8Array) {
  return uploadRequest(`/api/comp/${compId}/task/${taskId}/igc/${compPilotId}`, body, {
    user: "user-1",
  });
}

function submitByLogger(
  compId: string,
  taskId: string,
  body: Uint8Array,
  loggerId: string,
  confirmedPilot: string | null
) {
  return uploadRequest(`/api/comp/${compId}/task/${taskId}/igc/open-submit`, body, {
    headers: {
      "x-pilot-ident-kind": "logger_id",
      "x-pilot-ident": encodeURIComponent(loggerId),
      ...(confirmedPilot ? { "x-comp-pilot": confirmedPilot } : {}),
    },
  });
}

function resolveLoggers(compId: string, loggerIds: string[], user: string | null = null) {
  return request("POST", `/api/comp/${compId}/logger/resolve`, {
    body: { logger_ids: loggerIds },
    user,
  });
}

async function trackAudit(): Promise<string[]> {
  const rows = await env.DB.prepare(
    "SELECT description FROM audit_log WHERE subject_type = 'track' ORDER BY audit_id"
  ).all<{ description: string }>();
  return rows.results.map((r) => r.description);
}

/** A comp with two tasks and two roster pilots. */
async function twoPilotComp() {
  const compId = await createComp();
  const day1 = await createTask(compId, { name: "Day 1" });
  const day2 = await createTask(compId, { name: "Day 2" });
  // An address each: without one, a track cannot be replaced without signing in.
  const jane = await addPilot(compId, "Jane Smith", {
    registered_pilot_civl_id: "111",
    registered_pilot_email: "jane@example.com",
  });
  const bob = await addPilot(compId, "Bob Jones", {
    registered_pilot_civl_id: "222",
    registered_pilot_email: "bob@example.com",
  });
  return { compId, day1, day2, jane, bob };
}

onTheTaskDay();

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  if (listed.objects.length > 0) {
    await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
  }
});

describe("logger_id on upload", () => {
  test("stored on first upload and restamped on replacement", async () => {
    const { compId, day1, jane } = await twoPilotComp();

    expect((await fileFor(compId, day1, jane, await igc(PHONE_A))).status).toBe(201);
    const first = await env.DB.prepare("SELECT logger_id FROM task_track").first<{
      logger_id: string | null;
    }>();
    expect(first!.logger_id).toBe(PHONE);

    // Jane flew her tracker instead and uploads that file: the row must not
    // keep the phone's ID for the tracker's content.
    expect((await fileFor(compId, day1, jane, await igc(TRACKER_A))).status).toBe(200);
    const second = await env.DB.prepare("SELECT logger_id FROM task_track").all<{
      logger_id: string | null;
    }>();
    expect(second.results).toHaveLength(1);
    expect(second.results[0].logger_id).toBe(TRACKER);
  });

  test("a file that names no device is stored as read, not as unread", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(SILENT_A));
    const row = await env.DB.prepare("SELECT logger_id FROM task_track").first<{
      logger_id: string | null;
    }>();
    // '' is an answer. NULL would have the backfill read it again for ever.
    expect(row!.logger_id).toBe(NO_LOGGER_ID);
  });
});

describe("the backfill of tracks stored before the column existed", () => {
  /** Two stored tracks made to look as they did before migration 0042. */
  async function unreadTracks() {
    const { compId, day1, jane, bob } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A));
    await fileFor(compId, day1, bob, await igc(SILENT_A));
    await env.DB.prepare("UPDATE task_track SET logger_id = NULL").run();
    return { compId, day1, jane, bob };
  }

  const loggerOf = async (compPilotSqid: string) =>
    (
      await env.DB.prepare("SELECT logger_id FROM task_track WHERE comp_pilot_id = ?")
        .bind(decodeId(ALPHABET, compPilotSqid))
        .first<{ logger_id: string | null }>()
    )?.logger_id;

  test("reads each track's A record out of storage", async () => {
    const { jane, bob } = await unreadTracks();

    const result = await scanLoggerIds(env.DB, env.R2);
    expect(result).toEqual({ scanned: 2, found: 1, remaining: 0 });
    expect(await loggerOf(jane)).toBe(PHONE);
    expect(await loggerOf(bob)).toBe(NO_LOGGER_ID);

    // Nothing left: a second pass is one query that finds no rows.
    expect(await scanLoggerIds(env.DB, env.R2)).toEqual({ scanned: 0, found: 0, remaining: 0 });
  });

  test("works through a backlog a batch at a time", async () => {
    await unreadTracks();
    expect(await scanLoggerIds(env.DB, env.R2, 1)).toEqual({ scanned: 1, found: 1, remaining: 1 });
    expect(await scanLoggerIds(env.DB, env.R2, 1)).toEqual({ scanned: 1, found: 0, remaining: 0 });
  });

  test("a track whose file is gone is settled, not retried for ever", async () => {
    const { jane } = await unreadTracks();
    const row = await env.DB.prepare("SELECT igc_filename FROM task_track WHERE comp_pilot_id = ?")
      .bind(decodeId(ALPHABET, jane))
      .first<{ igc_filename: string }>();
    await env.R2.delete(row!.igc_filename);

    const result = await scanLoggerIds(env.DB, env.R2);
    expect(result.remaining).toBe(0);
    expect(await loggerOf(jane)).toBe(NO_LOGGER_ID);
  });

  test("makes a pilot's earlier tracks count for their next submission", async () => {
    // The point of the backfill: these pilots uploaded before any of this
    // existed, and the logger they used then should recognise them now.
    const { compId, jane } = await unreadTracks();
    expect(await findLoggerPilot(env.DB, decodeId(ALPHABET, compId)!, PHONE)).toBeNull();

    await scanLoggerIds(env.DB, env.R2);
    const found = await findLoggerPilot(env.DB, decodeId(ALPHABET, compId)!, PHONE);
    expect(found?.comp_pilot_id).toBe(decodeId(ALPHABET, jane));
  });

  test("writes no audit entry and marks no score stale", async () => {
    await unreadTracks();
    const audit = (await trackAudit()).length;
    const rev = await env.DB.prepare("SELECT inputs_rev FROM task_scores").first<{
      inputs_rev: number;
    }>();

    await scanLoggerIds(env.DB, env.R2);

    expect(await trackAudit()).toHaveLength(audit);
    expect(
      await env.DB.prepare("SELECT inputs_rev FROM task_scores").first<{ inputs_rev: number }>()
    ).toEqual(rev);
  });

  test("a super admin can run a pass by hand, and nobody else can", async () => {
    await unreadTracks();

    expect((await request("POST", "/api/admin/logger-ids/scan")).status).toBe(401);
    // user-1 administers the comp. That is not a super admin.
    expect((await request("POST", "/api/admin/logger-ids/scan", { user: "user-1" })).status).toBe(
      403
    );

    const res = await request("POST", "/api/admin/logger-ids/scan", { user: "user-super" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scanned: 2, found: 1, remaining: 0 });
  });
});

describe("the same file again is the submission that already happened", () => {
  test("an on-behalf re-send stores, logs and re-scores nothing", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    const body = await igc(PHONE_A);

    const first = await fileFor(compId, day1, jane, body);
    expect(first.status).toBe(201);
    const stored = (await first.json()) as Record<string, any>;
    const audit = await trackAudit();
    const rev = await env.DB.prepare("SELECT inputs_rev FROM task_scores").first<{
      inputs_rev: number;
    }>();

    const again = await fileFor(compId, day1, jane, body);
    expect(again.status).toBe(200);
    const data = (await again.json()) as Record<string, any>;
    expect(data.duplicate).toBe(true);
    expect(data.replaced).toBe(false);
    // The receipt is the first one's: same track, same moment.
    expect(data.task_track_id).toBe(stored.task_track_id);
    expect(data.uploaded_at).toBe(stored.uploaded_at);
    expect(data.pilot_name).toBe("Jane Smith");
    expect(data.notified).toEqual({ emailed: false, reason: "already_submitted" });
    expect(data.track_quality).toBeDefined();

    expect(await trackAudit()).toEqual(audit);
    expect(
      await env.DB.prepare("SELECT inputs_rev FROM task_scores").first<{ inputs_rev: number }>()
    ).toEqual(rev);
  });

  test("a pilot's own re-send is answered the same way", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const body = await igc(PHONE_A);
    const upload = () =>
      uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, body, { user: "user-1" });

    expect((await upload()).status).toBe(201);
    const audit = await trackAudit();
    const again = await upload();
    expect(again.status).toBe(200);
    expect(((await again.json()) as Record<string, any>).duplicate).toBe(true);
    expect(await trackAudit()).toEqual(audit);
  });

  test("a different file is still a replacement", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A, 1));
    const res = await fileFor(compId, day1, jane, await igc(PHONE_A, 2));
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, any>;
    expect(data.replaced).toBe(true);
    expect(data.duplicate).toBeUndefined();
  });

  test("the same file for ANOTHER pilot is a submission of its own", async () => {
    const { compId, day1, jane, bob } = await twoPilotComp();
    const body = await igc(PHONE_A);
    await fileFor(compId, day1, jane, body);
    const res = await fileFor(compId, day1, bob, body);
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).duplicate).toBeUndefined();
  });

  test("uploading a deactivated track's file again puts it back", async () => {
    // The scorekeeper set the track aside. Sending the file again is a real
    // act with a real effect, so it takes the whole path.
    const { compId, day1, jane } = await twoPilotComp();
    const body = await igc(PHONE_A);
    await fileFor(compId, day1, jane, body);
    await env.DB.prepare("UPDATE task_track SET active = 0").run();

    const res = await fileFor(compId, day1, jane, body);
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, any>;
    expect(data.replaced).toBe(true);
    expect(data.duplicate).toBeUndefined();
    const row = await env.DB.prepare("SELECT active FROM task_track").first<{ active: number }>();
    expect(row!.active).toBe(1);
  });

  test("an anonymous re-send does not spend the pilot's six a day", async () => {
    const { compId, day1 } = await twoPilotComp();
    const body = await igc(PHONE_A);
    const submit = (b: Uint8Array) =>
      uploadRequest(`/api/comp/${compId}/task/${day1}/igc/open-submit`, b, {
        headers: { "x-pilot-ident-kind": "civl_id", "x-pilot-ident": "111" },
      });

    expect((await submit(body)).status).toBe(201);
    // A phone with one bar of signal, sending what it could not confirm.
    for (let i = 0; i < 8; i++) {
      const again = await submit(body);
      expect(again.status).toBe(200);
      expect(((await again.json()) as Record<string, any>).duplicate).toBe(true);
    }
    // Nine requests in, the pilot can still upload a corrected file.
    const fixed = await submit(await igc(PHONE_A, 99));
    expect(fixed.status).toBe(200);
    expect(((await fixed.json()) as Record<string, any>).replaced).toBe(true);
  });

  test("a re-send settles a row the backfill has not reached", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    const body = await igc(PHONE_A);
    await fileFor(compId, day1, jane, body);
    await env.DB.prepare("UPDATE task_track SET logger_id = NULL").run();

    await fileFor(compId, day1, jane, body);
    const row = await env.DB.prepare("SELECT logger_id FROM task_track").first<{
      logger_id: string | null;
    }>();
    expect(row!.logger_id).toBe(PHONE);
  });
});

describe("POST /api/comp/:comp_id/logger/resolve", () => {
  test("names the pilot a logger last flew for, signed out", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A));

    const res = await resolveLoggers(compId, [PHONE, TRACKER]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const data = (await res.json()) as { loggers: Record<string, any> };
    expect(data.loggers[PHONE]).toEqual({
      comp_pilot_id: jane,
      name: "Jane Smith",
      pilot_class: "open",
      via: "comp",
      last_task: { task_id: day1, name: "Day 1", task_date: expect.any(String) },
    });
    // A logger nobody has flown is simply absent.
    expect(data.loggers[TRACKER]).toBeUndefined();
  });

  test("the newest track wins, so filing under another pilot corrects it", async () => {
    // Day 1: the organiser files the tracker's flight under Jane by mistake.
    const { compId, day1, day2, jane, bob } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(TRACKER_A, 1));
    await env.DB.prepare("UPDATE task_track SET uploaded_at = '2026-01-04T08:00:00.000Z'").run();

    // Day 2: Bob is proposed Jane, says no, and files as himself.
    const res = await fileFor(compId, day2, bob, await igc(TRACKER_A, 2));
    expect(res.status).toBe(201);

    // From now on the tracker proposes Bob. Nothing was edited to make it so.
    const data = (await (await resolveLoggers(compId, [TRACKER])).json()) as {
      loggers: Record<string, any>;
    };
    expect(data.loggers[TRACKER].comp_pilot_id).toBe(bob);
    expect(data.loggers[TRACKER].last_task.task_id).toBe(day2);
  });

  test("a deactivated track stops counting", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A));
    await env.DB.prepare("UPDATE task_track SET active = 0").run();

    const data = (await (await resolveLoggers(compId, [PHONE])).json()) as {
      loggers: Record<string, any>;
    };
    expect(data.loggers).toEqual({});
  });

  test("a logger that has flown for three pilots proposes nobody", async () => {
    // A tracker from a pool handed out afresh each day says nothing about who
    // has it today.
    const { compId, day1, jane, bob } = await twoPilotComp();
    const cara = await addPilot(compId, "Cara Lee");
    for (const pilot of [jane, bob, cara]) {
      await fileFor(compId, day1, pilot, await igc(TRACKER_A));
    }
    const data = (await (await resolveLoggers(compId, [TRACKER])).json()) as {
      loggers: Record<string, any>;
    };
    expect(data.loggers).toEqual({});
  });

  test("recognises an account's logger in a competition it has not flown yet", async () => {
    // Last month: user-2 uploaded their own track from their phone.
    const earlier = await createComp({ name: "Last month" });
    const earlierTask = await createTask(earlier);
    const self = await uploadRequest(
      `/api/comp/${earlier}/task/${earlierTask}/igc`,
      await igc(PHONE_A, 1),
      { user: "user-2", headers: AS_NEW_PILOT }
    );
    expect(self.status).toBe(201);

    // This month: the organiser has them on the roster by the same address.
    const compId = await createComp({ name: "This month" });
    await createTask(compId);
    const entry = await addPilot(compId, "A. Two", { registered_pilot_email: "admin2@test.com" });
    await addPilot(compId, "Somebody Else");

    const data = (await (await resolveLoggers(compId, [PHONE])).json()) as {
      loggers: Record<string, any>;
    };
    expect(data.loggers[PHONE]).toEqual({
      comp_pilot_id: entry,
      name: "A. Two",
      pilot_class: "open",
      via: "account",
    });
  });

  test("a logger flown elsewhere by somebody with no account proposes nobody", async () => {
    const earlier = await twoPilotComp();
    await fileFor(earlier.compId, earlier.day1, earlier.jane, await igc(PHONE_A));

    // Another comp with a Jane Smith on it. A name is not an identity.
    const compId = await createComp({ name: "Another" });
    await addPilot(compId, "Jane Smith");
    const data = (await (await resolveLoggers(compId, [PHONE])).json()) as {
      loggers: Record<string, any>;
    };
    expect(data.loggers).toEqual({});
  });

  test("a hidden competition answers as a missing one", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    const jane = await addPilot(compId, "Jane Smith");
    await fileFor(compId, taskId, jane, await igc(PHONE_A));

    expect((await resolveLoggers(compId, [PHONE])).status).toBe(404);
    expect((await resolveLoggers(compId, [PHONE], "user-2")).status).toBe(404);
    // Its own admin rehearsing the competition is answered.
    const mine = await resolveLoggers(compId, [PHONE], "user-1");
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as { loggers: Record<string, any> }).loggers[PHONE].name).toBe(
      "Jane Smith"
    );
  });

  test("refuses a request that asks about too many loggers", async () => {
    const compId = await createComp();
    const many = Array.from({ length: 26 }, (_, i) => `XFM:${100000 + i}`);
    expect((await resolveLoggers(compId, many)).status).toBe(400);
    expect((await resolveLoggers(compId, [])).status).toBe(400);
  });

  test("misses are budgeted and hits are free", async () => {
    const { compId, day1, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A));
    const count = async () =>
      (
        await env.DB.prepare(
          `SELECT COALESCE(SUM(count), 0) AS n FROM "rateLimit" WHERE key LIKE '%logger-miss%'`
        ).first<{ n: number }>()
      )!.n;

    await resolveLoggers(compId, [PHONE]);
    expect(await count()).toBe(0);
    await resolveLoggers(compId, [TRACKER]);
    expect(await count()).toBe(1);
  });
});

describe("anonymous submission by a recognised logger", () => {
  /** Jane's phone has flown day 1; she lands on day 2 signed out. */
  async function janeHasFlown() {
    const comp = await twoPilotComp();
    await fileFor(comp.compId, comp.day1, comp.jane, await igc(PHONE_A, 1));
    return comp;
  }

  test("files the track for the pilot the submitter confirmed", async () => {
    const { compId, day2, jane } = await janeHasFlown();

    const res = await submitByLogger(compId, day2, await igc(PHONE_A, 2), PHONE, jane);
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, any>;
    expect(data.comp_pilot_id).toBe(jane);
    expect(data.pilot_name).toBe("Jane Smith");
    expect(data.matched_on).toBe("logger_id");

    // The public record says how the pilot was named, as for a typed ID.
    expect((await trackAudit()).join("\n")).toContain(
      "Uploaded IGC for Jane Smith by anonymous submission, matched on logger"
    );
  });

  test("refuses when the submitter confirmed a different pilot", async () => {
    const { compId, day2, bob } = await janeHasFlown();
    const res = await submitByLogger(compId, day2, await igc(PHONE_A, 2), PHONE, bob);
    expect(res.status).toBe(409);
    const data = (await res.json()) as Record<string, any>;
    expect(data.code).toBe("logger_mismatch");
    expect(data.field).toBe("identifier");
    // Nothing was filed for either of them.
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM task_track").first<{ n: number }>())!.n
    ).toBe(1);
  });

  test("refuses without the confirmed pilot, and for a logger nobody has flown", async () => {
    const { compId, day2, jane } = await janeHasFlown();
    expect((await submitByLogger(compId, day2, await igc(PHONE_A, 2), PHONE, null)).status).toBe(
      409
    );
    expect(
      (await submitByLogger(compId, day2, await igc(TRACKER_A, 2), TRACKER, jane)).status
    ).toBe(409);
  });

  test("refuses a file that is not from the logger it claims", async () => {
    // The headers name Jane's phone; the file is from a tracker. The claim
    // that let the request in was about some other file.
    const { compId, day2, jane } = await janeHasFlown();
    const res = await submitByLogger(compId, day2, await igc(TRACKER_A, 2), PHONE, jane);
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, any>).code).toBe("logger_mismatch");
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM task_track").first<{ n: number }>())!.n
    ).toBe(1);
  });

  test("refuses something that could not be a logger ID", async () => {
    const { compId, day2, jane } = await janeHasFlown();
    const res = await submitByLogger(compId, day2, await igc(PHONE_A, 2), "not a logger", jane);
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).code).toBe("bad_identifier");
  });

  test("stays shut when the organiser has not opened anonymous submission", async () => {
    const { compId, day2, jane } = await janeHasFlown();
    await authRequest("PATCH", `/api/comp/${compId}`, { open_igc_upload: false });
    const res = await submitByLogger(compId, day2, await igc(PHONE_A, 2), PHONE, jane);
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).code).toBe("anonymous_not_permitted");
  });
});

describe("a logger that last flew for somebody else", () => {
  test("is told to the submitter and written in the public log", async () => {
    const { compId, day1, day2, jane, bob } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(TRACKER_A, 1));

    // Bob borrowed the tracker. The upload stands; the fact is recorded.
    const res = await fileFor(compId, day2, bob, await igc(TRACKER_A, 2));
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, any>;
    expect(data.logger_last_flew_for).toEqual({ comp_pilot_id: jane, name: "Jane Smith" });
    expect(await trackAudit()).toContain(
      "The track uploaded for Bob Jones was recorded by the logger that last flew for " +
        "Jane Smith in this competition."
    );
  });

  test("says nothing when the pilot is flying their own logger again", async () => {
    const { compId, day1, day2, jane } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(PHONE_A, 1));
    const res = await fileFor(compId, day2, jane, await igc(PHONE_A, 2));
    const data = (await res.json()) as Record<string, any>;
    expect(data.logger_last_flew_for).toBeUndefined();
    expect((await trackAudit()).join("\n")).not.toContain("recorded by the logger");
  });

  test("says nothing for a file that names no device", async () => {
    const { compId, day1, jane, bob } = await twoPilotComp();
    await fileFor(compId, day1, jane, await igc(SILENT_A, 1));
    const res = await fileFor(compId, day1, bob, await igc(SILENT_A, 2));
    expect(((await res.json()) as Record<string, any>).logger_last_flew_for).toBeUndefined();
  });
});

describe("registration/resolve with the file's logger", () => {
  test("puts the entry that logger flew for first, and selects nothing", async () => {
    // The organiser filed Zed's day-1 track for him. On day 2 Zed signs in
    // (user-3, "Pilot Three": a name that matches nobody on the roster).
    const compId = await createComp();
    const taskId = await createTask(compId);
    await addPilot(compId, "Aaron Aardvark");
    const zed = await addPilot(compId, "Zed Zulu");
    await fileFor(compId, taskId, zed, await igc(PHONE_A));

    const plain = await request("POST", `/api/comp/${compId}/registration/resolve`, {
      body: {},
      user: "user-3",
    });
    const before = (await plain.json()) as { state: string; candidates: any[] };
    expect(before.state).toBe("choose");
    expect(before.candidates[0].registered_pilot_name).toBe("Aaron Aardvark");
    expect(before.candidates.some((c) => c.logger_match)).toBe(false);

    const withLogger = await request("POST", `/api/comp/${compId}/registration/resolve`, {
      body: { logger_id: PHONE },
      user: "user-3",
    });
    const after = (await withLogger.json()) as { state: string; candidates: any[] };
    // Still a question for the pilot to answer.
    expect(after.state).toBe("choose");
    expect(after.candidates[0]).toMatchObject({ comp_pilot_id: zed, logger_match: true });
    expect(after.candidates).toHaveLength(2);
    expect(after.candidates[1].logger_match).toBeUndefined();
  });
});
