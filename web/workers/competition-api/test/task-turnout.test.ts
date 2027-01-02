/**
 * Who flew each task, as the competition's task list counts it
 * (src/task-turnout.ts).
 */
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  onTheTaskDay,
  request,
  uploadRequest,
} from "./helpers";

const XCTSK = {
  taskType: "CLASSIC",
  version: 1,
  earthModel: "WGS84",
  turnpoints: [
    { type: "SSS", radius: 1000, waypoint: { name: "SSS", lat: 0, lon: 0.0 } },
    { type: "ESS", radius: 400, waypoint: { name: "GOAL", lat: 0, lon: 0.3 } },
  ],
  sss: { type: "RACE", direction: "EXIT" },
  goal: { type: "CYLINDER" },
};

async function addPilot(compId: string, name: string, pilotClass = "open"): Promise<string> {
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: name,
    pilot_class: pilotClass,
  });
  expect(res.ok).toBe(true);
  return ((await res.json()) as { comp_pilot_id: string }).comp_pilot_id;
}

const mark = async (compId: string, taskId: string, pilotId: string, status_key: string) => {
  const res = await authRequest(
    "PUT",
    `/api/comp/${compId}/task/${taskId}/pilot-status/${pilotId}`,
    { status_key }
  );
  expect(res.status).toBe(200);
};

const upload = async (compId: string, taskId: string, pilotId: string) => {
  const res = await uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc/${pilotId}`,
    await flightIgcPayload(),
    { user: "user-1", headers: { "x-filename": "flight.igc" } }
  );
  expect(res.ok, await res.clone().text()).toBe(true);
};

/** Each task's turnout by its name, as anyone reads it. */
const turnouts = async (compId: string) => {
  const res = await request("GET", `/api/comp/${compId}`);
  const { tasks } = (await res.json()) as { tasks: Array<{ name: string; turnout: unknown }> };
  return Object.fromEntries(tasks.map((t) => [t.name, t.turnout]));
};

beforeEach(clearCompData);

describe("a task's turnout", () => {
  onTheTaskDay();

  test("counts who flew, by track or by hand, who did not and who was absent", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "Flown", xctsk: XCTSK });
    await createTask(compId, { name: "Not flown" });
    const [tracked, byHand, dnf, absent] = [
      await addPilot(compId, "Ann Track"),
      await addPilot(compId, "Bo Hand"),
      await addPilot(compId, "Cy Ground"),
      await addPilot(compId, "Di Home"),
    ];
    await addPilot(compId, "Ed Silent");

    await upload(compId, taskId, tracked);
    const manual = await authRequest(
      "PUT",
      `/api/comp/${compId}/task/${taskId}/manual-flight/${byHand}`,
      { last_reached_tp_index: 0, landing_lat: 0, landing_lon: 0.15 }
    );
    expect(manual.ok).toBe(true);
    await mark(compId, taskId, dnf, "dnf");
    await mark(compId, taskId, absent, "absent");

    expect(await turnouts(compId)).toEqual({
      Flown: { pilots: 5, flew: 2, dnf: 1, absent: 1 },
      "Not flown": { pilots: 5, flew: 0, dnf: 0, absent: 0 },
    });
  });

  test("a pilot marked Did Not Fly over a track did not fly", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { name: "T" });
    const pilot = await addPilot(compId, "Ann Track");
    await upload(compId, taskId, pilot);
    await mark(compId, taskId, pilot, "dnf");
    expect(await turnouts(compId)).toEqual({ T: { pilots: 1, flew: 0, dnf: 1, absent: 0 } });
  });

  test("counts only the pilots in the task's classes, and is null with none", async () => {
    const compId = await createComp({ pilot_classes: ["open", "sport", "floater"] });
    await createTask(compId, { name: "Open", pilot_classes: ["open"] });
    await createTask(compId, { name: "Both", pilot_classes: ["open", "sport"] });
    await createTask(compId, { name: "Floater", pilot_classes: ["floater"] });
    await addPilot(compId, "Ann Open");
    await addPilot(compId, "Bo Sport", "sport");
    const nobody = { flew: 0, dnf: 0, absent: 0 };
    expect(await turnouts(compId)).toEqual({
      Open: { pilots: 1, ...nobody },
      Both: { pilots: 2, ...nobody },
      Floater: null,
    });
  });
});
