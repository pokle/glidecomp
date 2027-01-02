import { SELF, env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  onTheTaskDay,
  replacementIgcPayload,
  request,
  uploadRequest,
} from "./helpers";
import { encodeId } from "../src/sqids";

const ALPHABET = env.SQIDS_ALPHABET;

/** Create a fake gzip-compressed IGC payload. */
function fakeIgcPayload(): Uint8Array {
  // Precomputed gzip of "AXCT001Test\r\nHFDTE010126\r\n" — the minimal
  // content the SEC-04 IGC-shape check in `validateAndDecompressIgc`
  // requires (manufacturer record + HFDTE date header).
  return new Uint8Array([
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x73, 0x8c,
    0x70, 0x0e, 0x31, 0x30, 0x30, 0x0c, 0x49, 0x2d, 0x2e, 0xe1, 0xe5, 0xf2,
    0x70, 0x73, 0x09, 0x71, 0x35, 0x30, 0x34, 0x30, 0x34, 0x32, 0xe3, 0xe5,
    0x02, 0x00, 0x19, 0xac, 0x90, 0xbb, 0x1a, 0x00, 0x00, 0x00,
  ]);
}

/** Shorthand: upload IGC as user-1 */
function uploadIgc(compId: string, taskId: string, user = "user-1") {
  return uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, fakeIgcPayload(), { user });
}

beforeEach(async () => {
  await clearCompData();
  // Clean up R2
  const listed = await env.R2.list();
  if (listed.objects.length > 0) {
    await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
  }
});

// ── POST /api/comp/:comp_id/task/:task_id/igc ────────────────────────────

describe("what an upload tells the client back", () => {
  // The submit form's whole success panel reads from these two fields. Before
  // this, only the anonymous route pinned flight_summary and NOTHING pinned
  // track_quality on any route.
  test("the self route returns track_quality and flight_summary", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const res = await uploadIgc(compId, taskId);
    const data = (await res.json()) as Record<string, any>;

    // Always present, so the client has one shape to read. This fixture has
    // no B records: it holds no flight, which is a HARD verdict (review
    // 2026-10-20, 2.2) — the uploader is told it will not be scored.
    expect(data.track_quality.hard_failed).toBe(true);
    expect(data.track_quality.findings.map((f: { id: string }) => f.id)).toEqual(["no-fixes"]);
    // Every derived field is null rather than a confidently wrong zero — but
    // the header it does carry is read.
    expect(data.flight_summary).not.toBeNull();
    expect(data.flight_summary.flight_date).toBe("2026-01-01");
    expect(data.flight_summary.fix_count).toBe(0);
    expect(data.flight_summary.duration_seconds).toBeNull();
    expect(data.flight_summary.track_length_m).toBeNull();
  });

  test("the on-behalf route returns them too", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const pilotRes = await authRequest("POST", `/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Bob Behalf",
      pilot_class: "open",
    });
    const { comp_pilot_id } = (await pilotRes.json()) as { comp_pilot_id: string };

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, any>;
    expect(data.track_quality.hard_failed).toBe(true);
    expect(data.flight_summary.flight_date).toBe("2026-01-01");
  });
});

describe("the close date is the end of its day", () => {
  // The date-only → end-of-day rule is copy-pasted across three routes. Only
  // one copy had a test, and the boundary the rule exists FOR — a comp whose
  // close date is today — had none at all.
  const yesterday = () => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };

  test("a comp closing today still accepts a track (self route)", async () => {
    const compId = await createComp({ close_date: new Date().toISOString().slice(0, 10) });
    const taskId = await createTask(compId);
    expect((await uploadIgc(compId, taskId)).status).toBe(201);
  });

  test("a comp that closed yesterday does not (self route)", async () => {
    const compId = await createComp({ close_date: yesterday() });
    const taskId = await createTask(compId);
    expect((await uploadIgc(compId, taskId)).status).toBe(400);
  });

  test("the on-behalf route enforces it as well", async () => {
    const compId = await createComp({ close_date: yesterday() });
    const taskId = await createTask(compId);
    const pilotRes = await authRequest("POST", `/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Bob Behalf",
      pilot_class: "open",
    });
    const { comp_pilot_id } = (await pilotRes.json()) as { comp_pilot_id: string };

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );
    expect(res.status).toBe(400);
  });
});

describe("a hidden test comp only takes tracks from its admins", () => {
  // SEC-38: both signed-in upload routes read close_date but not `test`, so
  // any account that knew the two ids could write a track into somebody's
  // unpublished rehearsal. Being signed in is not a claim to a competition.
  async function countsFor(): Promise<{ tracks: number; pilots: number }> {
    const t = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM task_track"
    ).first<{ n: number }>();
    const p = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM comp_pilot"
    ).first<{ n: number }>();
    return { tracks: t!.n, pilots: p!.n };
  }

  test("the self route answers a non-admin as a missing comp", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);

    const res = await uploadIgc(compId, taskId, "user-2");
    expect(res.status).toBe(404);
    // Nothing written: not the track, and not the roster row the route would
    // otherwise have created on the way to writing it.
    expect(await countsFor()).toEqual({ tracks: 0, pilots: 0 });
  });

  test("the on-behalf route answers a non-admin as a missing comp", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    const pilotRes = await authRequest("POST", `/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Bob Behalf",
      pilot_class: "open",
    });
    const { comp_pilot_id } = (await pilotRes.json()) as { comp_pilot_id: string };

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(res.status).toBe(404);
    expect((await countsFor()).tracks).toBe(0);
  });

  test("its own admin submits to it as usual", async () => {
    // The flag hides a rehearsal; it does not stop the organiser rehearsing.
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    expect((await uploadIgc(compId, taskId, "user-1")).status).toBe(201);
  });

  test("a super admin submits to somebody else's hidden comp", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    expect((await uploadIgc(compId, taskId, "user-super")).status).toBe(201);
  });

  test("an ordinary comp is unaffected", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    expect((await uploadIgc(compId, taskId, "user-2")).status).toBe(201);
  });
});

describe("POST .../igc — open registration is on the record", () => {
  test("audits the pilot joining, not just the track arriving", async () => {
    // Uploading to a comp you are not registered for silently creates your
    // comp_pilot row. That is a roster change, and the pilot count feeds
    // launch validity (S7F §10.1) — so the public audit log has to show it, or
    // it reads as a track uploaded for somebody who was never registered.
    const compId = await createComp();
    const taskId = await createTask(compId);
    await uploadIgc(compId, taskId);

    const rows = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE subject_type = 'pilot'"
    ).all<{ description: string }>();
    const lines = rows.results.map((r) => r.description);
    expect(lines.some((d) => d.startsWith('Registered pilot "Test Pilot"'))).toBe(true);
    expect(lines.some((d) => d.includes("on first upload"))).toBe(true);
  });

  test("the new roster entry takes the IDs on the pilot's own profile", async () => {
    // The roster is what an organiser reads and exports. A self-registered
    // entry used to carry a name and nothing else.
    const compId = await createComp();
    const taskId = await createTask(compId);
    const saved = await request("PATCH", "/api/comp/pilot", {
      body: { safa_id: "54321", civl_id: " 777 " },
      user: "user-2",
    });
    expect(saved.status).toBe(200);
    expect((await uploadIgc(compId, taskId, "user-2")).status).toBe(201);

    const row = await env.DB.prepare(
      `SELECT registered_pilot_safa_id AS safa, registered_pilot_civl_id AS civl,
              registered_pilot_fai_id AS fai
       FROM comp_pilot`
    ).first<{ safa: string | null; civl: string | null; fai: string | null }>();
    // An ID the profile does not hold stays absent, not an empty string.
    expect(row).toEqual({ safa: "54321", civl: "777", fai: null });

    // They are the pilot's own claim, so the public record says which came.
    const audited = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE description LIKE 'Registered pilot%'"
    ).first<{ description: string }>();
    expect(audited?.description).toContain("CIVL ID 777, SAFA ID 54321");
  });

  test("is on by default, so every existing comp behaves as it always did", async () => {
    const compId = await createComp();
    const res = await authRequest("GET", `/api/comp/${compId}`);
    expect(((await res.json()) as { open_registration: boolean }).open_registration).toBe(
      true
    );
  });

  test("refuses an unregistered pilot once the organiser closes registration", async () => {
    const compId = await createComp();
    await authRequest("PATCH", `/api/comp/${compId}`, { open_registration: false });
    const taskId = await createTask(compId);

    // user-3 has no comp_pilot row and cannot make one.
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      fakeIgcPayload(),
      { user: "user-3" }
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, any>;
    expect(body.code).toBe("registration_closed");
    // The pilot cannot fix this themselves, so the answer names who can.
    expect(body.organisers.length).toBeGreaterThan(0);

    const rows = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM task_track"
    ).first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });

  test("still lets a pilot the organiser registered submit when it is closed", async () => {
    // Closing registration stops STRANGERS joining. It must not lock out the
    // roster the organiser built, or it would break the comps that use it.
    const compId = await createComp();
    await authRequest("PATCH", `/api/comp/${compId}`, { open_registration: false });
    const taskId = await createTask(compId);
    await authRequest("POST", `/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Pilot Three",
      pilot_class: "open",
      registered_pilot_email: "pilot3@test.com",
    });

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      fakeIgcPayload(),
      { user: "user-3" }
    );
    expect(res.status).toBe(201);
  });

  test("audits the organiser turning it off", async () => {
    const compId = await createComp();
    await authRequest("PATCH", `/api/comp/${compId}`, { open_registration: false });
    const rows = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE description LIKE '%registration%'"
    ).all<{ description: string }>();
    expect(rows.results.map((r) => r.description).join("\n")).toContain(
      "Disabled open registration"
    );
  });

  test("does not claim a second registration when the pilot is already on the roster", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await uploadIgc(compId, taskId);
    await env.DB.prepare("DELETE FROM audit_log").run();

    // A replacement upload must not re-announce the registration.
    await uploadIgc(compId, taskId);
    const rows = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE description LIKE 'Registered pilot%'"
    ).all<{ description: string }>();
    expect(rows.results).toHaveLength(0);
  });
});

describe("POST .../igc (upload)", () => {
  test("uploads IGC and auto-registers pilot", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const payload = fakeIgcPayload();

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      payload,
      { user: "user-1" }
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.replaced).toBe(false);
    expect(typeof data.task_track_id).toBe("string");
    expect(typeof data.comp_pilot_id).toBe("string");

    // Verify pilot was auto-created
    const pilot = await env.DB.prepare("SELECT * FROM pilot WHERE user_id = ?")
      .bind("user-1")
      .first();
    expect(pilot).not.toBeNull();
    expect(pilot!.name).toBe("Test Pilot");

    // Verify comp_pilot was auto-created
    const cp = await env.DB.prepare("SELECT * FROM comp_pilot WHERE pilot_id = ?")
      .bind(pilot!.pilot_id)
      .first();
    expect(cp).not.toBeNull();
    expect(cp!.pilot_class).toBe("open");

    // Verify task_track was created
    const tt = await env.DB.prepare("SELECT * FROM task_track").first();
    expect(tt).not.toBeNull();
    expect(tt!.file_size).toBe(payload.byteLength);

    // Verify R2 object exists
    const r2Obj = await env.R2.get(tt!.igc_filename as string);
    expect(r2Obj).not.toBeNull();
  });

  test("re-upload replaces track but preserves penalties", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // First upload
    const res1 = await uploadIgc(compId, taskId);
    expect(res1.status).toBe(201);

    // Set penalty on the track
    const tt = await env.DB.prepare("SELECT task_track_id FROM task_track").first<{ task_track_id: number }>();
    await env.DB.prepare(
      "UPDATE task_track SET penalty_points = 50, penalty_reason = 'Airspace' WHERE task_track_id = ?"
    )
      .bind(tt!.task_track_id)
      .run();

    // Re-upload — a different file: the same bytes again would be answered
    // as the submission that already happened.
    const res2 = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      await replacementIgcPayload(),
      { user: "user-1" }
    );
    expect(res2.status).toBe(200);
    const data = (await res2.json()) as Record<string, unknown>;
    expect(data.replaced).toBe(true);

    // Verify penalty was preserved
    const updated = await env.DB.prepare("SELECT penalty_points, penalty_reason FROM task_track").first();
    expect(updated!.penalty_points).toBe(50);
    expect(updated!.penalty_reason).toBe("Airspace");
  });

  test("rejects upload when comp is closed", async () => {
    const compId = await createComp({ close_date: "2020-01-01T00:00:00Z" });
    const taskId = await createTask(compId);

    const res = await uploadIgc(compId, taskId);
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("closed");
  });

  test("rejects unauthenticated upload", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      fakeIgcPayload()
    );
    expect(res.status).toBe(401);
  });

  test("rejects empty body", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc`,
      new Uint8Array(0),
      { user: "user-1" }
    );
    expect(res.status).toBe(400);
  });

  // Bumped timeout: this test does ~1250 sequential D1 inserts in setup
  // (250 pilots × ~5 queries each). Under full-parallel test execution
  // it can exceed the default 5s cap; in isolation it finishes well under.
  test("enforces 250 pilots per task limit", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Get numeric IDs
    const compRow = await env.DB.prepare("SELECT comp_id FROM comp").first<{ comp_id: number }>();
    const taskRow = await env.DB.prepare("SELECT task_id FROM task").first<{ task_id: number }>();

    // Insert 250 fake pilots + comp_pilots + task_tracks directly
    for (let i = 0; i < 250; i++) {
      const userId = `fake-user-${i}`;
      await env.DB.prepare(
        `INSERT OR REPLACE INTO "user" (id, name, email, "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, ?)`
      ).bind(userId, `Pilot ${i}`, `pilot${i}@test.com`, "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z").run();

      await env.DB.prepare(
        "INSERT INTO pilot (user_id, name) VALUES (?, ?)"
      ).bind(userId, `Pilot ${i}`).run();

      const pilotRow = await env.DB.prepare("SELECT pilot_id FROM pilot WHERE user_id = ?")
        .bind(userId).first<{ pilot_id: number }>();

      await env.DB.prepare(
        "INSERT INTO comp_pilot (comp_id, pilot_id, registered_pilot_name, pilot_class) VALUES (?, ?, ?, ?)"
      ).bind(compRow!.comp_id, pilotRow!.pilot_id, `Pilot ${i}`, "open").run();

      const cpRow = await env.DB.prepare(
        "SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?"
      ).bind(compRow!.comp_id, pilotRow!.pilot_id).first<{ comp_pilot_id: number }>();

      await env.DB.prepare(
        "INSERT INTO task_track (task_id, comp_pilot_id, igc_filename, uploaded_at, file_size) VALUES (?, ?, ?, ?, ?)"
      ).bind(taskRow!.task_id, cpRow!.comp_pilot_id, `fake-${i}.igc`, "2026-01-15T00:00:00Z", 100).run();
    }

    // A 251st pilot is not added to the roster by uploading.
    const newcomer = await uploadIgc(compId, taskId);
    expect(newcomer.status).toBe(409);
    expect(await newcomer.json()).toMatchObject({
      code: "comp_full",
      error:
        "You are not registered for Test Comp, and it already has 250 pilots, the most a " +
        "competition can hold. The organiser has to remove one before you can be added.",
      organisers: [{ email: "pilot@test.com", name: "Test Pilot" }],
    });
    const roster = await env.DB.prepare("SELECT COUNT(*) AS n FROM comp_pilot").first<{ n: number }>();
    expect(roster!.n).toBe(250);

    // One who is on it, on a task with 250 tracks.
    await env.DB.prepare(
      `INSERT INTO comp_pilot (comp_id, pilot_id, registered_pilot_name, pilot_class)
       SELECT ?, pilot_id, 'Test Pilot', 'open' FROM pilot WHERE user_id = 'user-1'`
    )
      .bind(compRow!.comp_id)
      .run();
    const res = await uploadIgc(compId, taskId);
    expect(res.status).toBe(400);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.error).toContain("250");
    // A full task is the organiser's to fix, so a signed-in pilot is told who
    // to write to — the same body the anonymous route answers with. Until
    // 2026-11 the signed-in routes dropped the code and the organisers.
    expect(data.code).toBe("task_pilot_limit");
    expect(data.organisers).toEqual([{ email: "pilot@test.com", name: "Test Pilot" }]);
    expect(data).not.toHaveProperty("field");
  }, 30_000);
});

// ── GET /api/comp/:comp_id/task/:task_id/igc ─────────────────────────────

describe("GET .../igc (list tracks)", () => {
  test("lists tracks with pilot info", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Upload a track
    await uploadIgc(compId, taskId);

    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/igc`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { tracks: Array<Record<string, unknown>> };
    expect(data.tracks.length).toBe(1);
    expect(data.tracks[0].pilot_name).toBe("Test Pilot");
    expect(data.tracks[0].pilot_class).toBe("open");
    expect(data.tracks[0].penalty_points).toBe(0);
    expect(data.tracks[0].quality_override).toBe(false);
  });

  test("allows anonymous access to non-test comp tracks", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/igc`);
    expect(res.status).toBe(200);
  });

  test("hides test comp tracks from non-admin", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);

    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/igc`, {
      user: "user-2",
    });
    expect(res.status).toBe(404);
  });
});

// ── PATCH .../igc/:comp_pilot_id (penalty) ───────────────────────────────

describe("PATCH .../igc/:comp_pilot_id (penalty)", () => {
  test("admin can set penalty", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const uploadRes = await uploadIgc(compId, taskId);
    const uploadData = (await uploadRes.json()) as { comp_pilot_id: string };

    const res = await authRequest(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}/igc/${uploadData.comp_pilot_id}`,
      { penalty_points: 25, penalty_reason: "Low save" }
    );
    expect(res.status).toBe(200);

    // Verify in DB
    const tt = await env.DB.prepare("SELECT penalty_points, penalty_reason FROM task_track").first();
    expect(tt!.penalty_points).toBe(25);
    expect(tt!.penalty_reason).toBe("Low save");
  });

  test("non-admin cannot set penalty", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const uploadRes = await uploadIgc(compId, taskId);
    const uploadData = (await uploadRes.json()) as { comp_pilot_id: string };

    const res = await request(
      "PATCH",
      `/api/comp/${compId}/task/${taskId}/igc/${uploadData.comp_pilot_id}`,
      { body: { penalty_points: 25 }, user: "user-2" }
    );
    expect(res.status).toBe(403);
  });

  // Issue #799: the organiser's page sets, changes and removes a penalty, and
  // the public log must say which.
  test("logs a set, a new reason and a removal in their own words, and a no-op not at all", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const uploadRes = await uploadIgc(compId, taskId);
    const { comp_pilot_id } = (await uploadRes.json()) as { comp_pilot_id: string };
    const url = `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`;
    const log = async () =>
      (
        await env.DB.prepare(
          "SELECT description FROM audit_log WHERE subject_type = 'track' ORDER BY audit_id"
        ).all<{ description: string }>()
      ).results
        .map((r) => r.description)
        .filter((d) => d.includes("penalty"));

    await authRequest("PATCH", url, { penalty_points: 10, penalty_reason: "Airspace" });
    await authRequest("PATCH", url, { penalty_points: 10, penalty_reason: "Airspace" });
    await authRequest("PATCH", url, { penalty_points: 10, penalty_reason: "Entered CTA" });
    await authRequest("PATCH", url, { penalty_points: 0, penalty_reason: null });

    expect(await log()).toEqual([
      "Gave Test Pilot a penalty of 10 pts: Airspace",
      "Changed the reason for Test Pilot's 10 pt penalty to: Entered CTA",
      "Removed Test Pilot's penalty of 10 pts",
    ]);
    const tt = await env.DB.prepare("SELECT penalty_points, penalty_reason FROM task_track").first();
    expect(tt!.penalty_points).toBe(0);
    expect(tt!.penalty_reason).toBeNull();
  });

  // #265: a percentage penalty and a bonus, through the same route.
  test("sets a percentage and a bonus, keeps a percentage the request leaves out, and removes both", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const uploadRes = await uploadIgc(compId, taskId);
    const { comp_pilot_id } = (await uploadRes.json()) as { comp_pilot_id: string };
    const url = `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`;
    const row = () =>
      env.DB.prepare("SELECT penalty_points, penalty_percent, penalty_reason FROM task_track").first<{
        penalty_points: number;
        penalty_percent: number;
        penalty_reason: string | null;
      }>();

    expect(
      (await authRequest("PATCH", url, { penalty_points: 0, penalty_percent: 10, penalty_reason: "Airspace" })).status
    ).toBe(200);
    expect(await row()).toEqual({ penalty_points: 0, penalty_percent: 10, penalty_reason: "Airspace" });

    // A caller from before #265 sends the points alone: the percentage stays.
    await authRequest("PATCH", url, { penalty_points: -20, penalty_reason: "Airspace" });
    expect(await row()).toEqual({ penalty_points: -20, penalty_percent: 10, penalty_reason: "Airspace" });

    const listed = (await (await authRequest("GET", `/api/comp/${compId}/task/${taskId}/igc`)).json()) as {
      tracks: Array<{ penalty_percent: number }>;
    };
    expect(listed.tracks[0].penalty_percent).toBe(10);

    await authRequest("PATCH", url, { penalty_points: 0, penalty_percent: 0, penalty_reason: null });
    expect(await row()).toEqual({ penalty_points: 0, penalty_percent: 0, penalty_reason: null });

    const log = (
      await env.DB.prepare(
        "SELECT description FROM audit_log WHERE subject_type = 'track' ORDER BY audit_id"
      ).all<{ description: string }>()
    ).results
      .map((r) => r.description)
      .filter((d) => /penalty|bonus/.test(d));
    expect(log).toEqual([
      "Gave Test Pilot a penalty of 10%: Airspace",
      "Changed Test Pilot's penalty of 10% to a penalty of 10% and a bonus of 20 pts: Airspace",
      "Removed Test Pilot's penalty of 10% and a bonus of 20 pts",
    ]);
  });

  test("refuses a percentage outside −100 to 100", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const uploadRes = await uploadIgc(compId, taskId);
    const { comp_pilot_id } = (await uploadRes.json()) as { comp_pilot_id: string };
    const res = await authRequest("PATCH", `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`, {
      penalty_points: 0,
      penalty_percent: 150,
      penalty_reason: "Too much",
    });
    expect(res.status).toBe(400);
  });
});

// ── DELETE .../igc/:comp_pilot_id ────────────────────────────────────────

describe("DELETE .../igc/:comp_pilot_id", () => {
  test("admin can delete a track", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const uploadRes = await uploadIgc(compId, taskId);
    const uploadData = (await uploadRes.json()) as { comp_pilot_id: string };

    const res = await authRequest(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}/igc/${uploadData.comp_pilot_id}`
    );
    expect(res.status).toBe(200);

    // Verify gone from D1
    const tt = await env.DB.prepare("SELECT COUNT(*) as cnt FROM task_track").first<{ cnt: number }>();
    expect(tt!.cnt).toBe(0);

    // The task is scored again, and the public log says so.
    const stale = await env.DB.prepare("SELECT COUNT(*) AS n FROM task_scores").first<{ n: number }>();
    expect(stale!.n).toBe(1);
    const line = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE description LIKE 'Deleted IGC for %'"
    ).first<{ n: number }>();
    expect(line!.n).toBe(1);
  });

  test("non-admin cannot delete a track", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    const uploadRes = await uploadIgc(compId, taskId);
    const uploadData = (await uploadRes.json()) as { comp_pilot_id: string };

    const res = await request(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}/igc/${uploadData.comp_pilot_id}`,
      { user: "user-2" }
    );
    expect(res.status).toBe(403);
  });

  test("returns 404 for non-existent track", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const fakeCompPilotId = encodeId(ALPHABET, 99999);

    const res = await authRequest(
      "DELETE",
      `/api/comp/${compId}/task/${taskId}/igc/${fakeCompPilotId}`
    );
    expect(res.status).toBe(404);
  });
});

// ── POST .../igc/:comp_pilot_id (admin upload on behalf) ─────────────────

describe("POST .../igc/:comp_pilot_id (admin upload on behalf)", () => {
  test("admin can upload for a registered pilot", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // First, upload as user-1 to auto-register them
    await uploadIgc(compId, taskId);

    // Get the comp_pilot_id
    const cp = await env.DB.prepare("SELECT comp_pilot_id FROM comp_pilot").first<{ comp_pilot_id: number }>();
    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);

    // Delete the existing track so we can test a fresh admin upload
    await env.DB.prepare("DELETE FROM task_track").run();

    // Admin uploads on behalf
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.replaced).toBe(false);
    expect(data.comp_pilot_id).toBe(cpEncoded);
  });

  test("admin upload replaces existing track preserving penalties", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Upload as user-1 to auto-register
    await uploadIgc(compId, taskId);

    // Set penalty
    const tt = await env.DB.prepare("SELECT task_track_id FROM task_track").first<{ task_track_id: number }>();
    await env.DB.prepare(
      "UPDATE task_track SET penalty_points = 30, penalty_reason = 'Late start' WHERE task_track_id = ?"
    ).bind(tt!.task_track_id).run();

    // Get comp_pilot_id
    const cp = await env.DB.prepare("SELECT comp_pilot_id FROM comp_pilot").first<{ comp_pilot_id: number }>();
    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);

    // Admin re-uploads on behalf
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      await replacementIgcPayload(),
      { user: "user-1" }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.replaced).toBe(true);

    // Verify penalty preserved
    const updated = await env.DB.prepare("SELECT penalty_points, penalty_reason FROM task_track").first();
    expect(updated!.penalty_points).toBe(30);
    expect(updated!.penalty_reason).toBe("Late start");
  });

  test("non-admin cannot upload on behalf", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Register user-1 as a pilot
    await uploadIgc(compId, taskId);
    const cp = await env.DB.prepare("SELECT comp_pilot_id FROM comp_pilot").first<{ comp_pilot_id: number }>();
    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(res.status).toBe(403);
  });

  test("returns 404 for non-existent comp_pilot", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const fakeId = encodeId(ALPHABET, 99999);

    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${fakeId}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );
    expect(res.status).toBe(404);
  });
});

// ── 8f: Upload-on-behalf authorisation + attribution ────────────────────────

describe("open_igc_upload flag (8f)", () => {
  test("defaults to true on comp creation", async () => {
    const compId = await createComp();
    const res = await authRequest("GET", `/api/comp/${compId}`);
    const data = (await res.json()) as { open_igc_upload: boolean };
    expect(data.open_igc_upload).toBe(true);
  });

  test("can be toggled via PATCH and audited", async () => {
    const compId = await createComp();
    const res = await authRequest("PATCH", `/api/comp/${compId}`, {
      open_igc_upload: false,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { open_igc_upload: boolean };
    expect(data.open_igc_upload).toBe(false);

    // Verify audit entry
    const auditRow = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE description LIKE ? LIMIT 1"
    )
      .bind("%open IGC upload%")
      .first<{ description: string }>();
    expect(auditRow).not.toBeNull();
    expect(auditRow!.description).toContain("Disabled");
  });
});

describe("POST .../igc/:comp_pilot_id (upload on behalf, 8f)", () => {
  onTheTaskDay();

  test("registered pilot CAN upload on behalf when open_igc_upload=1", async () => {
    // user-1 is the comp admin; register user-2 as a pilot, then user-3 as
    // another pilot. user-3 uploads for user-2.
    const compId = await createComp();
    const taskId = await createTask(compId);

    // user-2 registers themselves
    await uploadIgc(compId, taskId, "user-2");
    // user-3 registers themselves
    await uploadIgc(compId, taskId, "user-3");

    // Delete user-2's track so we can test a fresh upload on their behalf
    const cp2 = await env.DB.prepare(
      "SELECT cp.comp_pilot_id FROM comp_pilot cp JOIN pilot p ON cp.pilot_id = p.pilot_id WHERE p.user_id = ?"
    )
      .bind("user-2")
      .first<{ comp_pilot_id: number }>();
    await env.DB.prepare("DELETE FROM task_track WHERE comp_pilot_id = ?")
      .bind(cp2!.comp_pilot_id)
      .run();

    const cpEncoded = encodeId(ALPHABET, cp2!.comp_pilot_id);
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-3" }
    );
    expect(res.status).toBe(201);
  });

  test("registered pilot CANNOT upload on behalf when open_igc_upload=0", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Disable open upload
    await authRequest("PATCH", `/api/comp/${compId}`, {
      open_igc_upload: false,
    });

    // Register user-2 and user-3
    await uploadIgc(compId, taskId, "user-2");
    await uploadIgc(compId, taskId, "user-3");

    const cp2 = await env.DB.prepare(
      "SELECT cp.comp_pilot_id FROM comp_pilot cp JOIN pilot p ON cp.pilot_id = p.pilot_id WHERE p.user_id = ?"
    )
      .bind("user-2")
      .first<{ comp_pilot_id: number }>();
    await env.DB.prepare("DELETE FROM task_track WHERE comp_pilot_id = ?")
      .bind(cp2!.comp_pilot_id)
      .run();

    const cpEncoded = encodeId(ALPHABET, cp2!.comp_pilot_id);
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-3" }
    );
    expect(res.status).toBe(403);
  });

  test("admin can upload on behalf regardless of open_igc_upload setting", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Disable open upload — admin should still succeed
    await authRequest("PATCH", `/api/comp/${compId}`, {
      open_igc_upload: false,
    });

    // Register user-2 as a pilot
    await uploadIgc(compId, taskId, "user-2");
    const cp = await env.DB.prepare(
      "SELECT cp.comp_pilot_id FROM comp_pilot cp JOIN pilot p ON cp.pilot_id = p.pilot_id WHERE p.user_id = ?"
    )
      .bind("user-2")
      .first<{ comp_pilot_id: number }>();
    await env.DB.prepare("DELETE FROM task_track WHERE comp_pilot_id = ?")
      .bind(cp!.comp_pilot_id)
      .run();

    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-1" } // admin
    );
    expect(res.status).toBe(201);
  });

  test("non-registered non-admin user gets 403 even with open_igc_upload=1", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // user-2 registers as a pilot
    await uploadIgc(compId, taskId, "user-2");
    const cp = await env.DB.prepare(
      "SELECT comp_pilot_id FROM comp_pilot"
    ).first<{ comp_pilot_id: number }>();
    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);

    // user-3 is NOT registered in this comp, open_igc_upload is default (1)
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-3" }
    );
    expect(res.status).toBe(403);
  });

  test("uploaded_by_user_id and uploaded_by_name are populated on insert", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // user-2 registers themselves — uploaded_by should be user-2
    await uploadIgc(compId, taskId, "user-2");
    const row = await env.DB.prepare(
      "SELECT uploaded_by_user_id, uploaded_by_name FROM task_track"
    ).first<{ uploaded_by_user_id: string; uploaded_by_name: string }>();
    expect(row!.uploaded_by_user_id).toBe("user-2");
    expect(row!.uploaded_by_name).toBe("Admin Two");
  });

  test("uploaded_by reflects the actual uploader on on-behalf uploads", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // user-2 auto-registers
    await uploadIgc(compId, taskId, "user-2");
    const cp = await env.DB.prepare(
      "SELECT comp_pilot_id FROM comp_pilot"
    ).first<{ comp_pilot_id: number }>();
    // wipe the track so we can test a fresh admin-on-behalf insert
    await env.DB.prepare("DELETE FROM task_track").run();

    const cpEncoded = encodeId(ALPHABET, cp!.comp_pilot_id);
    await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${cpEncoded}`,
      fakeIgcPayload(),
      { user: "user-1" } // admin user-1 uploads for user-2
    );

    const row = await env.DB.prepare(
      "SELECT uploaded_by_user_id, uploaded_by_name FROM task_track"
    ).first<{ uploaded_by_user_id: string; uploaded_by_name: string }>();
    expect(row!.uploaded_by_user_id).toBe("user-1");
    expect(row!.uploaded_by_name).toBe("Test Pilot");
  });

  test("track list returns uploaded_by_name and uploaded_on_behalf flag", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // user-2 auto-registers (uploaded_by = user-2)
    await uploadIgc(compId, taskId, "user-2");

    // user-3 registers separately, then user-1 (admin) uploads for user-3
    await uploadIgc(compId, taskId, "user-3");
    const cp3 = await env.DB.prepare(
      "SELECT cp.comp_pilot_id FROM comp_pilot cp JOIN pilot p ON cp.pilot_id = p.pilot_id WHERE p.user_id = ?"
    )
      .bind("user-3")
      .first<{ comp_pilot_id: number }>();
    await env.DB.prepare(
      "DELETE FROM task_track WHERE comp_pilot_id = ?"
    )
      .bind(cp3!.comp_pilot_id)
      .run();
    await uploadRequest(
      `/api/comp/${compId}/task/${taskId}/igc/${encodeId(ALPHABET, cp3!.comp_pilot_id)}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );

    // List
    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/igc`);
    const data = (await res.json()) as {
      tracks: Array<{
        pilot_name: string;
        uploaded_by_name: string | null;
        uploaded_on_behalf: boolean;
      }>;
    };

    const selfUpload = data.tracks.find((t) => t.pilot_name === "Admin Two")!;
    expect(selfUpload.uploaded_by_name).toBe("Admin Two");
    expect(selfUpload.uploaded_on_behalf).toBe(false);

    const onBehalf = data.tracks.find((t) => t.pilot_name === "Pilot Three")!;
    expect(onBehalf.uploaded_by_name).toBe("Test Pilot");
    expect(onBehalf.uploaded_on_behalf).toBe(true);
  });
});

// ── GET /api/comp/:comp_id/pilot (pilot list) ───────────────────────────

describe("GET /api/comp/:comp_id/pilot", () => {
  test("lists registered pilots", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);

    // Upload to auto-register
    await uploadIgc(compId, taskId);

    const res = await request("GET", `/api/comp/${compId}/pilot`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { pilots: Array<Record<string, unknown>> };
    expect(data.pilots.length).toBe(1);
    expect(data.pilots[0].name).toBe("Test Pilot");
    expect(data.pilots[0].pilot_class).toBe("open");
  });

  test("returns empty list for comp with no pilots", async () => {
    const compId = await createComp();

    const res = await request("GET", `/api/comp/${compId}/pilot`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { pilots: unknown[] };
    expect(data.pilots.length).toBe(0);
  });

  test("hides test comp pilots from non-admin", async () => {
    const compId = await createComp({ test: true });

    const res = await request("GET", `/api/comp/${compId}/pilot`, {
      user: "user-2",
    });
    expect(res.status).toBe(404);
  });
});

// ── Pilot profile routes ─────────────────────────────────────────────────

describe("GET /api/comp/pilot", () => {
  test("returns default profile for user without pilot row", async () => {
    const res = await authRequest("GET", "/api/comp/pilot");
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Test Pilot");
    expect(data.civl_id).toBeNull();
    expect(data.glider).toBeNull();
  });

  test("returns existing pilot profile", async () => {
    await env.DB.prepare(
      "INSERT INTO pilot (user_id, name, glider) VALUES (?, ?, ?)"
    ).bind("user-1", "Test Pilot", "Moyes Litespeed").run();

    const res = await authRequest("GET", "/api/comp/pilot");
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Test Pilot");
    expect(data.glider).toBe("Moyes Litespeed");
  });

  test("requires authentication", async () => {
    const res = await request("GET", "/api/comp/pilot");
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/comp/pilot", () => {
  test("creates and updates pilot profile", async () => {
    const res = await authRequest("PATCH", "/api/comp/pilot", {
      name: "Updated Name",
      glider: "Moyes Litespeed RX3.5",
      civl_id: "12345",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.name).toBe("Updated Name");
    expect(data.glider).toBe("Moyes Litespeed RX3.5");
    expect(data.civl_id).toBe("12345");

    // Verify in DB
    const pilot = await env.DB.prepare("SELECT * FROM pilot WHERE user_id = ?")
      .bind("user-1")
      .first();
    expect(pilot).not.toBeNull();
    expect(pilot!.name).toBe("Updated Name");
  });

  test("updates multiple sporting body IDs as flat columns", async () => {
    const res = await authRequest("PATCH", "/api/comp/pilot", {
      safa_id: "12345",
      civl_id: "67890",
      ushpa_id: "99999",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.safa_id).toBe("12345");
    expect(data.civl_id).toBe("67890");
    expect(data.ushpa_id).toBe("99999");
    expect(data.bhpa_id).toBeNull();
  });

  test("requires authentication", async () => {
    const res = await request("PATCH", "/api/comp/pilot", {
      body: { name: "Hacked" },
    });
    expect(res.status).toBe(401);
  });
});
