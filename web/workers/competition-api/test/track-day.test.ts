/**
 * A track is filed on the day it was flown, and on no other (track-day.ts).
 *
 * The owner's requirement (5 December 2026) is that a tracklog on the wrong
 * day be IMPOSSIBLE: refused by the server, on every door, for every caller,
 * organisers included. So there is a test per door here, and
 * `track-day-doors.test.ts` beside it fails when a new door appears.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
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

/** Three tasks on three days, and one registered pilot the organiser added. */
async function threeDays() {
  const compId = await createComp({ name: "Three Days" });
  const day1 = await createTask(compId, { name: "Day 1", task_date: "2026-01-05" });
  const day2 = await createTask(compId, { name: "Day 2", task_date: "2026-01-06" });
  const day4 = await createTask(compId, { name: "Day 4", task_date: "2026-01-08" });
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Jane Smith",
    pilot_class: "open",
    registered_pilot_civl_id: "12345",
  });
  expect(res.status).toBe(201);
  const { comp_pilot_id: jane } = (await res.json()) as { comp_pilot_id: string };
  return { compId, day1, day2, day4, jane };
}

async function trackRows(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM task_track").first<{ n: number }>();
  return row!.n;
}

async function r2Objects(): Promise<number> {
  return (await env.R2.list()).objects.length;
}

const REFUSAL =
  "This track was flown on Mon 5 Jan 2026. Day 4 is Thu 8 Jan 2026. " +
  "A track can only be filed on the day it was flown.";

async function expectWrongDay(res: Response): Promise<void> {
  expect(res.status, await res.clone().text()).toBe(409);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.code).toBe("wrong_day");
  expect(body.error).toBe(REFUSAL);
  expect(body.field).toBe("task");
  expect(body.flight_day).toBe("2026-01-05");
  expect(body.task_day).toBe("2026-01-08");
  // Refused means refused: nothing stored, nothing on file, nothing logged.
  expect(await trackRows()).toBe(0);
  expect(await r2Objects()).toBe(0);
  const audit = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE subject_type = 'track'"
  ).first<{ n: number }>();
  expect(audit!.n).toBe(0);
}

// The evening of Day 4, when Day 1's file is still on the pilot's phone.
onTheTaskDay("2026-01-08T06:00:00Z");

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
});

describe("a Day 1 flight is refused on Day 4, on every door", () => {
  test("the pilot's own upload", async () => {
    const { compId, day4 } = await threeDays();
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${day4}/igc`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-2", headers: { "x-comp-pilot": "new-pilot" } }
    );
    await expectWrongDay(res);
  });

  test("an upload on a pilot's behalf — the organiser is bound by it too", async () => {
    const { compId, day4, jane } = await threeDays();
    // user-1 is the competition's admin.
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${day4}/igc/${jane}`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-1" }
    );
    await expectWrongDay(res);
  });

  test("an anonymous submission", async () => {
    const { compId, day4 } = await threeDays();
    const res = await anonUploadRequest(compId, day4, await flightIgcPayload("2026-01-05"), {
      kind: "civl_id",
      value: "12345",
    });
    await expectWrongDay(res);
  });

  test("moving a track there", async () => {
    const { compId, day1, day4, jane } = await threeDays();
    const up = await uploadRequest(
      `/api/comp/${compId}/task/${day1}/igc/${jane}`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-1" }
    );
    expect(up.status).toBe(201);

    const res = await authRequest("POST", `/api/comp/${compId}/task/${day1}/igc/${jane}/move`, {
      to_task_id: day4,
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("wrong_day");
    expect(body.error).toBe(REFUSAL);
    // Still where it was.
    const row = await env.DB.prepare(
      "SELECT t.name FROM task_track tt JOIN task t ON t.task_id = tt.task_id"
    ).first<{ name: string }>();
    expect(row!.name).toBe("Day 1");
  });
});

describe("the day is the competition's, not UTC's", () => {
  test("one day out is refused: there is no tolerance", async () => {
    const { compId, day2, jane } = await threeDays();
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${day2}/igc/${jane}`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-1" }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("wrong_day");
  });

  test("the right day is accepted, and the scorer does not then call it wrong", async () => {
    const { compId, day1, jane } = await threeDays();
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${day1}/igc/${jane}`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-1" }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { track_quality: { findings: { id: string }[] } };
    expect(body.track_quality.findings.map((f) => f.id)).not.toContain("wrong-day");
  });
});

describe("a file that names no day", () => {
  test("is refused, even uploaded on the task's own day", async () => {
    const { compId, day1, jane } = await threeDays();
    const text = [
      "AXCT001Test",
      // A date header nobody can read: the parser then stamps the fixes with
      // the day the file was READ.
      "HFDTEXXXXXX",
      ...["010000", "010010", "010020"].map((t, i) => `B${t}0000000N0000${i}000EA0100001000`),
      "",
    ].join("\r\n");
    const res = await uploadRequest(
      `/api/comp/${compId}/task/${day1}/igc/${jane}`,
      await gzipIgc(text),
      { user: "user-1" }
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("no_flight_date");
    expect(body.error).toBe(
      "This file does not say which day it was flown, so we cannot accept it."
    );
    expect(body.field).toBe("file");
    expect(await trackRows()).toBe(0);
  });
});

describe("one flight cannot count for two days", () => {
  /** Two tasks on ONE day (two classes), so the date allows both. */
  async function twoTasksOneDay() {
    const compId = await createComp({ name: "Two Classes", pilot_classes: ["open", "sport"] });
    const open = await createTask(compId, { name: "Open task", pilot_classes: ["open"] });
    const sport = await createTask(compId, { name: "Sport task", pilot_classes: ["sport"] });
    const pilots: string[] = [];
    for (const name of ["Jane Smith", "Bob Brown"]) {
      const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
        registered_pilot_name: name,
        pilot_class: "open",
      });
      pilots.push(((await res.json()) as { comp_pilot_id: string }).comp_pilot_id);
    }
    return { compId, open, sport, jane: pilots[0], bob: pilots[1] };
  }

  test("the same file is refused on a second task, whoever it is filed for", async () => {
    const { compId, open, sport, jane, bob } = await twoTasksOneDay();
    const file = await flightIgcPayload();
    const first = await uploadRequest(`/api/comp/${compId}/task/${open}/igc/${jane}`, file, {
      user: "user-1",
    });
    expect(first.status).toBe(201);

    for (const pilot of [jane, bob]) {
      const res = await uploadRequest(`/api/comp/${compId}/task/${sport}/igc/${pilot}`, file, {
        user: "user-1",
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.code).toBe("on_another_task");
      expect(body.error).toBe(
        "This track is already on file for Open task. One flight cannot count for two days."
      );
      expect(body.field).toBe("file");
    }
    expect(await trackRows()).toBe(1);
  });

  test("the same file again for the same pilot and task is still a re-send", async () => {
    const { compId, open, jane } = await twoTasksOneDay();
    const file = await flightIgcPayload();
    const path = `/api/comp/${compId}/task/${open}/igc/${jane}`;
    expect((await uploadRequest(path, file, { user: "user-1" })).status).toBe(201);
    const again = await uploadRequest(path, file, { user: "user-1" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { duplicate?: boolean }).duplicate).toBe(true);
  });

  test("a track the scorekeeper deleted no longer holds its file", async () => {
    const { compId, open, sport, jane } = await twoTasksOneDay();
    const file = await flightIgcPayload();
    await uploadRequest(`/api/comp/${compId}/task/${open}/igc/${jane}`, file, { user: "user-1" });
    expect(
      (await authRequest("DELETE", `/api/comp/${compId}/task/${open}/igc/${jane}`)).status
    ).toBe(200);
    const res = await uploadRequest(`/api/comp/${compId}/task/${sport}/igc/${jane}`, file, {
      user: "user-1",
    });
    expect(res.status).toBe(201);
  });
});

describe("moving a track to the task it was flown on", () => {
  /** A Day 1 flight on file against Day 4, as it could be before the rule:
   * uploaded to Day 1, then the row pointed at Day 4 by hand. */
  async function misfiled() {
    const ctx = await threeDays();
    const up = await uploadRequest(
      `/api/comp/${ctx.compId}/task/${ctx.day1}/igc/${ctx.jane}`,
      await flightIgcPayload("2026-01-05"),
      { user: "user-1" }
    );
    expect(up.status).toBe(201);
    await env.DB.prepare(
      `UPDATE task_track SET task_id = (SELECT task_id FROM task WHERE name = 'Day 4'),
              quality_override = 1, penalty_points = 5, penalty_reason = 'Airspace'`
    ).run();
    return ctx;
  }

  test("an organiser moves it; the row, its file and its penalty go together", async () => {
    const { compId, day1, day4, jane } = await misfiled();
    const res = await authRequest("POST", `/api/comp/${compId}/task/${day4}/igc/${jane}/move`, {
      to_task_id: day1,
    });
    expect(res.status, await res.clone().text()).toBe(200);

    const row = await env.DB.prepare(
      `SELECT t.name, tt.igc_filename, tt.penalty_points, tt.quality_override, tt.active
       FROM task_track tt JOIN task t ON t.task_id = tt.task_id`
    ).first<Record<string, unknown>>();
    expect(row!.name).toBe("Day 1");
    expect(row!.penalty_points).toBe(5);
    // The override was a ruling about the other task.
    expect(row!.quality_override).toBe(0);
    expect(row!.active).toBe(1);
    expect(await env.R2.get(String(row!.igc_filename))).not.toBeNull();
    expect(await r2Objects()).toBe(1);

    // Both days recompute, and the public log says what happened.
    const stale = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM task_scores ts JOIN task t ON t.task_id = ts.task_id WHERE t.name IN ('Day 1', 'Day 4')"
    ).first<{ n: number }>();
    expect(stale!.n).toBe(2);
    const line = await env.DB.prepare(
      "SELECT description FROM audit_log WHERE description LIKE 'Moved the track%'"
    ).first<{ description: string }>();
    expect(line!.description).toBe(
      'Moved the track for Jane Smith from "Day 4" to "Day 1", the task of the day it was flown ' +
        "(Mon 5 Jan 2026). Its penalty of 5 points moved with it"
    );
  });

  test("off a cancelled task and onto a practice day, and back to a cancelled one", async () => {
    const { compId, day1, day4, jane } = await misfiled();
    const set = async (task: string, data: Record<string, unknown>) => {
      const res = await authRequest("PATCH", `/api/comp/${compId}/task/${task}`, data);
      expect(res.status, await res.clone().text()).toBe(200);
    };
    const move = (from: string, to: string) =>
      authRequest("POST", `/api/comp/${compId}/task/${from}/igc/${jane}/move`, { to_task_id: to });
    await set(day4, { cancelled: true });
    await set(day1, { practice: true });
    expect((await move(day4, day1)).status).toBe(200);

    // The day is still the rule, whichever of the two is cancelled.
    expect((await move(day1, day4)).status).toBe(409);
    await set(day4, { task_date: "2026-01-05" });
    expect((await move(day1, day4)).status).toBe(200);
  });

  test("only an organiser may", async () => {
    const { compId, day1, day4, jane } = await misfiled();
    const path = `/api/comp/${compId}/task/${day4}/igc/${jane}/move`;
    const res = await request("POST", path, { body: { to_task_id: day1 }, user: "user-2" });
    expect(res.status).toBe(403);
    const anon = await request("POST", path, { body: { to_task_id: day1 } });
    expect(anon.status).toBe(401);
  });

  test("not onto a task that already holds this pilot's track", async () => {
    const { compId, day1, day4, jane } = await misfiled();
    // A second, different Day 1 file, now on Day 1.
    const other = ["AXCT001Test", "HFDTE050126", "B0200000000000N00000000EA0100001000", "B0200100000000N00001000EA0100001000", ""].join("\r\n");
    const up = await uploadRequest(`/api/comp/${compId}/task/${day1}/igc/${jane}`, await gzipIgc(other), { user: "user-1" });
    expect(up.status, await up.clone().text()).toBe(201);

    const res = await authRequest("POST", `/api/comp/${compId}/task/${day4}/igc/${jane}/move`, {
      to_task_id: day1,
    });
    expect(res.status).toBe(409);
    const refusal = (await res.json()) as { code: string; field: string; error: string };
    expect(refusal).toMatchObject({ code: "target_occupied", field: "to_task_id" });
    // In the words of the row that does it ("Remove track").
    expect(refusal.error).toBe(
      "Jane Smith already has a track on file for Day 1. Remove that one first."
    );
  });

  test("not to a task of another competition", async () => {
    const { compId, day4, jane } = await misfiled();
    const elsewhere = await createComp({ name: "Elsewhere" });
    const theirs = await createTask(elsewhere);
    const res = await authRequest("POST", `/api/comp/${compId}/task/${day4}/igc/${jane}/move`, {
      to_task_id: theirs,
    });
    expect(res.status).toBe(400);
  });
});
