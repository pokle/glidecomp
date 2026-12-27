/**
 * GET /api/comp/:comp_id/task/:task_id/my-track — "is my track for this task
 * in?", the line the task page shows a signed-in pilot (src/routes/my-track.ts).
 *
 * It answers only about the caller, so most tests here check what it does NOT
 * say: another pilot's track, a hidden competition, a shared cache.
 */
import { SELF } from "cloudflare:test";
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

beforeEach(async () => {
  await clearCompData();
});

function myTrack(compId: string, taskId: string, user: string | null) {
  return request("GET", `/api/comp/${compId}/task/${taskId}/my-track`, { user });
}

/** Register `user` in the comp under their own account, with no track. */
async function registerAs(compId: string, user: string, name: string): Promise<void> {
  // An organiser adds the entry; the pilot's account claims it with an
  // upload to another task, which is how a real entry becomes linked.
  const otherTask = await createTask(compId, { name: "Day 0", task_date: "2026-01-04" });
  const res = await uploadRequest(
    `/api/comp/${compId}/task/${otherTask}/igc`,
    await flightIgcPayload("2026-01-04"),
    { user, headers: { "x-comp-pilot": "new-pilot" } }
  );
  expect(res.status, name).toBe(201);
}

async function uploadOwn(compId: string, taskId: string, user: string): Promise<void> {
  const res = await uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc`,
    await flightIgcPayload(),
    { user, headers: { "x-comp-pilot": "new-pilot" } }
  );
  expect(res.status).toBe(201);
}

describe("what it says about the caller", () => {
  test("not registered: no entry under this account", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    // Someone else's entry does not make the caller registered.
    await authRequest("POST", `/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Pilot Three",
      pilot_class: "open",
    });

    const res = await myTrack(compId, taskId, "user-3");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ registered: false, track: null });
  });

  test("registered with no track for this task", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await registerAs(compId, "user-3", "Pilot Three");

    const res = await myTrack(compId, taskId, "user-3");
    expect(await res.json()).toEqual({ registered: true, track: null });
  });

  test("registered with a track: when it was uploaded", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await uploadOwn(compId, taskId, "user-3");

    const body = (await (await myTrack(compId, taskId, "user-3")).json()) as {
      registered: boolean;
      track: { uploaded_at: string } | null;
    };
    expect(body.registered).toBe(true);
    expect(body.track?.uploaded_at).toEqual(expect.any(String));
    expect(Object.keys(body.track!)).toEqual(["uploaded_at"]);
  });

  test("answers about the caller only, never another pilot", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await uploadOwn(compId, taskId, "user-2");
    await registerAs(compId, "user-3", "Pilot Three");

    // user-2's track is in; user-3, on the same roster, still has none.
    expect(await (await myTrack(compId, taskId, "user-3")).json()).toEqual({
      registered: true,
      track: null,
    });
    // The comp's admin, who flew nothing, is not registered by being admin.
    expect(await (await myTrack(compId, taskId, "user-1")).json()).toEqual({
      registered: false,
      track: null,
    });
  });

  test("a track on another task does not count for this one", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    await registerAs(compId, "user-3", "Pilot Three"); // its track is on Day 0
    expect(await (await myTrack(compId, taskId, "user-3")).json()).toEqual({
      registered: true,
      track: null,
    });
  });
});

describe("who may ask", () => {
  test("signed out: 401", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    expect((await myTrack(compId, taskId, null)).status).toBe(401);
  });

  test("a hidden comp is a 404 to anyone but its admins", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    expect((await myTrack(compId, taskId, "user-3")).status).toBe(404);
    expect((await myTrack(compId, taskId, "user-1")).status).toBe(200);
  });

  test("a hidden comp opens with its share link", async () => {
    const compId = await createComp({ test: true });
    const taskId = await createTask(compId);
    const { share_key } = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as {
      share_key: string;
    };
    expect((await myTrack(`${compId}_${share_key}`, taskId, "user-3")).status).toBe(200);
  });

  test("a task of another comp is a 404", async () => {
    const compId = await createComp();
    const other = await createComp({ name: "Other" });
    const otherTask = await createTask(other);
    expect((await myTrack(compId, otherTask, "user-3")).status).toBe(404);
  });

  test("an MCP access token is refused: the route is not in MCP_ROUTES", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const res = await SELF.fetch(
      `https://test/api/comp/${compId}/task/${taskId}/my-track`,
      { headers: { Authorization: "Bearer mcp.user-1.comp-read" } }
    );
    expect(res.status).toBe(403);
  });

  test("never lands in a shared cache", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId);
    const res = await myTrack(compId, taskId, "user-3");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
