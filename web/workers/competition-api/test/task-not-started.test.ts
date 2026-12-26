/**
 * A task whose day has not come takes no tracks.
 *
 * Organisers make the week's tasks ahead, and the submit page offered them:
 * a pilot could file today's flight against Friday's task. The rule is one
 * function (`taskNotStarted` in submission-gate.ts) asked at the same four
 * places as a closed task, and this suite is red if one of them forgets.
 * `open-comps.test.ts` holds the other half: the picker does not list them.
 */
import { beforeEach, describe, expect, test } from "vitest";
import {
  AS_NEW_PILOT,
  authRequest,
  anonUploadRequest,
  clearCompData,
  createComp,
  createTask,
  isoDaysFromToday,
  request,
  uploadRequest,
} from "./helpers";

/** A minimal gzip IGC — enough to pass the upload's shape checks. */
function fakeIgcPayload(): Uint8Array {
  return new Uint8Array([
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x73, 0x8c,
    0x70, 0x0e, 0x31, 0x30, 0x30, 0x0c, 0x49, 0x2d, 0x2e, 0xe1, 0xe5, 0xf2,
    0x70, 0x73, 0x09, 0x71, 0x35, 0x30, 0x34, 0x30, 0x34, 0x32, 0xe3, 0xe5,
    0x02, 0x00, 0x19, 0xac, 0x90, 0xbb, 0x1a, 0x00, 0x00, 0x00,
  ]);
}

/** A route, because a manual flight needs geometry to measure against. */
const TASK_XCTSK = {
  taskType: "CLASSIC",
  version: 1,
  earthModel: "WGS84",
  turnpoints: [
    { type: "SSS", radius: 1000, waypoint: { name: "SSS", lat: 0, lon: 0.0 } },
    { radius: 400, waypoint: { name: "TP1", lat: 0, lon: 0.1 } },
    { radius: 400, waypoint: { name: "GOAL", lat: 0, lon: 0.2 } },
  ],
  sss: { type: "RACE", direction: "EXIT" },
  goal: { type: "CYLINDER" },
};

const PILOT_EMAIL = "bystander@test.local";

interface Fixture {
  compId: string;
  taskId: string;
  /** Another pilot, whom nobody has an account for. */
  compPilotId: string;
  /** The entry of user-2, who is NOT a comp admin. */
  ownId: string;
}

/**
 * A comp owned by user-1 (its admin) with user-2 on the roster as a plain
 * pilot, so both sides of the admin bypass can be exercised.
 */
async function fixture(): Promise<Fixture> {
  const compId = await createComp();
  const taskId = await createTask(compId, { xctsk: TASK_XCTSK });

  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Bystander",
    pilot_class: "open",
    registered_pilot_email: PILOT_EMAIL,
  });
  const { comp_pilot_id: compPilotId } = (await res.json()) as {
    comp_pilot_id: string;
  };

  // user-2 uploads once while the task is OPEN, which puts a roster row of
  // their own in place. Without this they are not "a registered pilot in this
  // comp" and the on-behalf route would 403 for the wrong reason.
  //
  // AS_NEW_PILOT because Bystander above is an unclaimed registration, and the
  // route now refuses to guess whether user-2 is them.
  const warmUp = await uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc`,
    fakeIgcPayload(),
    { user: "user-2", headers: AS_NEW_PILOT }
  );
  expect(warmUp.status, "user-2 joins while the task is open").toBe(201);

  const { comp_pilot_id: ownId } = (await warmUp.json()) as { comp_pilot_id: string };

  return { compId, taskId, compPilotId, ownId };
}

/** Move the task to a day relative to today, as its organiser. */
async function moveTask(f: Fixture, dayOffset: number): Promise<void> {
  const res = await authRequest("PATCH", `/api/comp/${f.compId}/task/${f.taskId}`, {
    task_date: isoDaysFromToday(dayOffset),
  });
  expect(res.status).toBe(200);
}

beforeEach(async () => {
  await clearCompData();
});

describe("a task dated after today", () => {
  test("refuses a pilot's own upload, and says when the task is", async () => {
    const f = await fixture();
    await moveTask(f, 1);

    const res = await uploadRequest(
      `/api/comp/${f.compId}/task/${f.taskId}/igc`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, any>;
    // Names the task field: picking the task they did fly is the repair.
    expect(body).toMatchObject({
      code: "task_not_started",
      field: "task",
      task: { name: "Test Task" },
    });
    expect(body.error).toContain(isoDaysFromToday(1));
  });

  test("refuses an upload on behalf of another pilot", async () => {
    const f = await fixture();
    await moveTask(f, 1);

    const res = await uploadRequest(
      `/api/comp/${f.compId}/task/${f.taskId}/igc/${f.compPilotId}`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).code).toBe("task_not_started");
  });

  test("refuses an anonymous submission", async () => {
    const f = await fixture();
    await moveTask(f, 1);

    const res = await anonUploadRequest(f.compId, f.taskId, fakeIgcPayload(), {
      kind: "email",
      value: PILOT_EMAIL,
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).code).toBe("task_not_started");
  });

  test("refuses a manual flight, because that is evidence too", async () => {
    const f = await fixture();
    await moveTask(f, 1);

    const res = await request(
      "PUT",
      `/api/comp/${f.compId}/task/${f.taskId}/manual-flight/${f.ownId}`,
      {
        body: { last_reached_tp_index: 1, landing_lat: 0, landing_lon: 0.15 },
        user: "user-2",
      }
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).code).toBe("task_not_started");
  });

  test("still lets the organiser upload and record a manual flight", async () => {
    // An organiser rehearses a comp with test tracks before it starts.
    const f = await fixture();
    await moveTask(f, 1);

    const behalf = await uploadRequest(
      `/api/comp/${f.compId}/task/${f.taskId}/igc/${f.compPilotId}`,
      fakeIgcPayload(),
      { user: "user-1" }
    );
    expect([200, 201]).toContain(behalf.status);

    const manual = await authRequest(
      "PUT",
      `/api/comp/${f.compId}/task/${f.taskId}/manual-flight/${f.compPilotId}`,
      { last_reached_tp_index: 1, landing_lat: 0, landing_lon: 0.15 }
    );
    expect(manual.status).toBe(200);
  });

  test("takes the track once its day has come", async () => {
    const f = await fixture();
    await moveTask(f, 1);
    await moveTask(f, 0);

    const res = await uploadRequest(
      `/api/comp/${f.compId}/task/${f.taskId}/igc`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(res.status).toBe(200);
  });

  // The task's day is a day in the comp's own zone. Far east of Greenwich
  // the local day starts while UTC is still on the day before.
  test("judges the day in the competition's own zone", async () => {
    const zone = "Pacific/Kiritimati"; // UTC+14
    const localToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const nextDay = new Date(`${localToday}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);

    const compId = await createComp({ timezone: zone });
    const today = await createTask(compId, { name: "Today", task_date: localToday });
    const tomorrow = await createTask(compId, {
      name: "Tomorrow",
      task_date: nextDay.toISOString().slice(0, 10),
    });

    const flown = await uploadRequest(
      `/api/comp/${compId}/task/${today}/igc`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(flown.status).toBe(201);

    const ahead = await uploadRequest(
      `/api/comp/${compId}/task/${tomorrow}/igc`,
      fakeIgcPayload(),
      { user: "user-2" }
    );
    expect(ahead.status).toBe(403);
    expect(((await ahead.json()) as Record<string, any>).code).toBe("task_not_started");
  });
});
