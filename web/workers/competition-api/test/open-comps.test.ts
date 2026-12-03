import { env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import { decodeId } from "../src/sqids";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  isoDaysFromToday,
  request,
} from "./helpers";

/**
 * This endpoint keys off `new Date()`, not off SAMPLE_TASK_DATE, so every task
 * here is dated RELATIVE to today. A fixture date would pass on the day it was
 * written and silently stop covering anything afterwards.
 */
async function compWithTaskOn(
  dayOffset: number,
  overrides: Record<string, unknown> = {}
) {
  const compId = await createComp(overrides);
  const taskId = await createTask(compId, {
    task_date: isoDaysFromToday(dayOffset),
  });
  return { compId, taskId };
}

async function openNow() {
  const res = await request("GET", "/api/comp/open-now");
  return {
    res,
    body: (await res.json()) as {
      generated_at: string;
      window: { from: string; to: string; today: string };
      comps: {
        comp_id: string;
        name: string;
        suggested_task_id: string;
        tasks: { task_id: string; task_date: string; pilot_classes: string[] }[];
      }[];
    },
  };
}

beforeEach(async () => {
  await clearCompData();
});

describe("GET /api/comp/open-now", () => {
  test("lists a competition flying today, with its tasks", async () => {
    const { compId, taskId } = await compWithTaskOn(0, { name: "Corryong Cup" });

    const { res, body } = await openNow();
    expect(res.status).toBe(200);
    expect(body.comps).toHaveLength(1);
    expect(body.comps[0].comp_id).toBe(compId);
    expect(body.comps[0].name).toBe("Corryong Cup");
    expect(body.comps[0].tasks[0].task_id).toBe(taskId);
    expect(body.comps[0].tasks[0].pilot_classes).toEqual(["open"]);
    // Today's task is the one-click answer.
    expect(body.comps[0].suggested_task_id).toBe(taskId);
  });

  // D1 binds at most 100 parameters per statement, and the classes of every
  // listed task were fetched with one IN list — up to 400 ids. The local
  // SQLite allows far more, so the failure itself cannot be reproduced here;
  // what can is that a list too long for one statement still gives every task
  // its classes.
  test("more than a hundred tasks still each carry their classes", async () => {
    const today = isoDaysFromToday(0);
    for (let c = 0; c < 6; c++) {
      const compId = await createComp({ name: `Busy Week ${c}` });
      const id = decodeId(env.SQIDS_ALPHABET, compId)!;
      const inserted = await env.DB.batch<{ task_id: number }>(
        Array.from({ length: 20 }, (_, t) =>
          env.DB.prepare(
            `INSERT INTO task (comp_id, name, task_date, creation_date)
             VALUES (?, ?, ?, ?) RETURNING task_id`
          ).bind(id, `Task ${t + 1}`, today, today)
        )
      );
      await env.DB.batch(
        inserted.map((r) =>
          env.DB.prepare(
            "INSERT INTO task_class (task_id, pilot_class) VALUES (?, 'open')"
          ).bind(r.results[0].task_id)
        )
      );
    }

    const { res, body } = await openNow();
    expect(res.status).toBe(200);
    const tasks = body.comps.flatMap((comp) => comp.tasks);
    expect(tasks).toHaveLength(120);
    expect(tasks.every((t) => t.pilot_classes.join() === "open")).toBe(true);
  });

  test("is answerable without signing in and is edge-cacheable", async () => {
    await compWithTaskOn(0);
    const { res } = await openNow();
    expect(res.status).toBe(200);
    // The body does not vary by caller, which is what makes one shared cached
    // answer correct.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
  });

  test("keeps a comp whose last task was two days ago", async () => {
    await compWithTaskOn(-2, { name: "Just Finished" });
    const { body } = await openNow();
    expect(body.comps.map((c) => c.name)).toEqual(["Just Finished"]);
  });

  // Nobody has flown a task whose day has not come, and the upload routes
  // refuse it — so the picker must not offer it.
  test("drops a comp whose tasks are all still to come", async () => {
    await compWithTaskOn(2, { name: "Starts Soon" });
    const { body } = await openNow();
    expect(body.comps).toHaveLength(0);
  });

  test("never lists a task dated after today", async () => {
    const compId = await createComp({ name: "Week Made Ahead" });
    await createTask(compId, { name: "Day 1", task_date: isoDaysFromToday(-1) });
    const today = await createTask(compId, {
      name: "Day 2",
      task_date: isoDaysFromToday(0),
    });
    await createTask(compId, { name: "Day 3", task_date: isoDaysFromToday(1) });
    await createTask(compId, { name: "Day 4", task_date: isoDaysFromToday(2) });

    const { body } = await openNow();
    expect(body.comps[0].tasks.map((t) => t.name)).toEqual(["Day 2", "Day 1"]);
    expect(body.comps[0].suggested_task_id).toBe(today);
  });

  // The SQL's window runs a day past today so that a comp east of Greenwich
  // keeps its own today. A task inside that margin must not carry in a comp
  // whose flown tasks are all outside the window.
  test("a task dated tomorrow does not keep an old comp on the list", async () => {
    const compId = await createComp({ name: "Long Ago, And Tomorrow" });
    await createTask(compId, { name: "Old", task_date: isoDaysFromToday(-10) });
    await createTask(compId, { name: "Next", task_date: isoDaysFromToday(1) });
    const { body } = await openNow();
    expect(body.comps).toHaveLength(0);
  });

  test("drops a comp whose only task is well outside the window", async () => {
    await compWithTaskOn(10, { name: "Next Month" });
    const { body } = await openNow();
    expect(body.comps).toHaveLength(0);
  });

  test("never lists a hidden test comp", async () => {
    await compWithTaskOn(0, { name: "Scratch", test: true });
    const { body } = await openNow();
    // A submit flow must not be how somebody discovers a hidden comp.
    expect(body.comps).toHaveLength(0);
  });

  test("drops a comp that has closed for submissions", async () => {
    await compWithTaskOn(0, { name: "Closed", close_date: "2020-01-01" });
    const { body } = await openNow();
    expect(body.comps).toHaveLength(0);
  });

  test("drops a comp that asks pilots to sign in", async () => {
    const { compId } = await compWithTaskOn(0, { name: "Signed In Only" });
    await authRequest("PATCH", `/api/comp/${compId}`, {
      open_igc_upload: false,
    });
    const { body } = await openNow();
    expect(body.comps).toHaveLength(0);
  });

  test("puts the comp flying today ahead of the one that flew two days ago", async () => {
    await compWithTaskOn(-2, { name: "Earlier" });
    await compWithTaskOn(0, { name: "Today" });
    const { body } = await openNow();
    expect(body.comps.map((c) => c.name)).toEqual(["Today", "Earlier"]);
  });

  test("suggests the most recent task already flown when none is today", async () => {
    const compId = await createComp({ name: "Multi Day" });
    await createTask(compId, { name: "Task 1", task_date: isoDaysFromToday(-2) });
    const yesterday = await createTask(compId, {
      name: "Task 2",
      task_date: isoDaysFromToday(-1),
    });

    const { body } = await openNow();
    // A pilot uploads after landing, so the past beats the future on a tie.
    expect(body.comps[0].suggested_task_id).toBe(yesterday);
  });

  // A task's date is a calendar day where the comp is flown. West of
  // Greenwich the evening is already tomorrow in UTC, and a task made ahead
  // for the next day was suggested to a pilot who had just landed today's.
  test("suggests the task dated today in the comp's own zone", async () => {
    const zone = "Pacific/Pago_Pago"; // UTC−11
    const localToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const nextDay = new Date(`${localToday}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);

    const compId = await createComp({ name: "Far West Cup", timezone: zone });
    const flownToday = await createTask(compId, { name: "Today", task_date: localToday });
    await createTask(compId, {
      name: "Tomorrow",
      task_date: nextDay.toISOString().slice(0, 10),
    });

    const { body } = await openNow();
    expect(body.comps[0].suggested_task_id).toBe(flownToday);
    // And the task made ahead is not offered at all, even though its date
    // may already be UTC's today.
    expect(body.comps[0].tasks.map((t) => t.task_id)).toEqual([flownToday]);
  });

  test("lists a comp's tasks most recent first", async () => {
    // A pilot submits after landing, so the task they mean is at the recent
    // end. On day six of a comp, oldest-first makes them read past five days
    // they have already filed to reach the one they want.
    const compId = await createComp({ name: "Multi Day" });
    await createTask(compId, { name: "Task 1", task_date: isoDaysFromToday(-2) });
    await createTask(compId, { name: "Task 2", task_date: isoDaysFromToday(-1) });
    await createTask(compId, { name: "Task 3", task_date: isoDaysFromToday(0) });

    const { body } = await openNow();
    expect(body.comps[0].tasks.map((t) => t.task_date)).toEqual([
      isoDaysFromToday(0),
      isoDaysFromToday(-1),
      isoDaysFromToday(-2),
    ]);
  });

  test("two tasks on one day keep a stable order", async () => {
    // Same date is the ordinary case for a comp flying two classes, and an
    // unstable sort there would reshuffle the list between cached answers.
    const compId = await createComp({ name: "Two Classes" });
    await createTask(compId, { name: "Task 3 (Sports)", task_date: isoDaysFromToday(0) });
    await createTask(compId, { name: "Task 3 (Open)", task_date: isoDaysFromToday(0) });

    const { body } = await openNow();
    expect(body.comps[0].tasks.map((t) => t.name)).toEqual([
      "Task 3 (Open)",
      "Task 3 (Sports)",
    ]);
  });

  test("the suggestion survives the display order being reversed", async () => {
    // The suggestion is derived from the DATES, not from the array's ends.
    // It used to read tasks[tasks.length - 1], which silently meant "oldest"
    // the moment the wire order flipped.
    const compId = await createComp({ name: "Multi Day" });
    await createTask(compId, { name: "Task 1", task_date: isoDaysFromToday(-2) });
    const yesterday = await createTask(compId, {
      name: "Task 2",
      task_date: isoDaysFromToday(-1),
    });

    const { body } = await openNow();
    expect(body.comps[0].suggested_task_id).toBe(yesterday);
    // And it is the one now shown at the top.
    expect(body.comps[0].tasks[0].task_id).toBe(yesterday);
  });

  test("reports the window it used, so a cached answer is diagnosable", async () => {
    await compWithTaskOn(0);
    const { body } = await openNow();
    expect(body.window.today).toBe(isoDaysFromToday(0));
    expect(body.window.from).toBe(isoDaysFromToday(-2));
    expect(body.window.to).toBe(isoDaysFromToday(0));
    expect(typeof body.generated_at).toBe("string");
  });
});
