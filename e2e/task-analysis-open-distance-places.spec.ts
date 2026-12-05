/**
 * Where a thermal was, on an open-distance task (analysis v39).
 *
 * A race names each thermal against its turnpoints. An open-distance task
 * usually has one, the take-off, so every thermal read as a distance from
 * it. Its report names a thermal against the nearest of the COMPETITION's
 * waypoints instead, which on these comps are landmarks. The engine holds
 * the rule (thermal-place.test.ts) and the worker holds the wiring
 * (analysis.test.ts). What only a browser can check is that the waypoint an
 * organiser saved is the name a reader sees on "The day's thermals".
 *
 * A PRIVATE comp, and not the seeded "Big Chip": Big Chip's synthetic
 * tracklogs glide and climb without one detectable circle, so its report
 * reconstructs no thermal and its thermals page has nothing to name. This
 * builds a hidden open-distance comp from three of the bundled Unungra
 * tracklogs (the files fixtures/scored-comp.ts uses), under invented pilot
 * names, and gives it that task's turnpoints as its waypoint set.
 *
 * Desktop only: nothing here is layout.
 *
 * Never wait on "networkidle": an analysis page keeps a freshness poll in
 * flight by design.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type APIRequestContext } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";
import { FLYING_PILOTS, TASK_DATE, registerPilot, uploadTrack } from "./fixtures/scored-comp";

const SAMPLES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "web/samples/comps/unungra-cup-2020-open-t4"
);

interface SampleWaypoint {
  name: string;
  description: string;
  lat: number;
  lon: number;
}

let admin: APIRequestContext;
let compId: string;
let taskId: string;
/** The take-off's name on the task, and the names of the comp's waypoints. */
let takeoffName: string;
let waypointNames: string[];

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();

  const sample = JSON.parse(readFileSync(resolve(SAMPLES, "task.xctsk"), "utf8")) as {
    turnpoints: Array<{ waypoint: SampleWaypoint }>;
  };
  const launch = sample.turnpoints[0].waypoint;
  takeoffName = launch.name;

  // Hidden: it is a fixture, and the pages are opened as its admin.
  const compRes = await admin.post("/api/comp", {
    data: {
      name: e2eCompName("Open distance places"),
      category: "hg",
      pilot_classes: ["open"],
      scoring_format: "open_distance",
      test: true,
    },
  });
  expect(compRes.ok(), await compRes.text()).toBeTruthy();
  compId = ((await compRes.json()) as { comp_id: string }).comp_id;

  // The comp's waypoints: the sample route's points, each under its name.
  const seen = new Set<string>();
  const waypoints = sample.turnpoints
    .map((tp) => tp.waypoint)
    .filter((w) => (seen.has(w.name) ? false : (seen.add(w.name), true)))
    .map((w) => ({
      code: w.name,
      name: w.description,
      latitude: w.lat,
      longitude: w.lon,
      radius: 400,
    }));
  waypointNames = waypoints.map((w) => w.name);
  const put = await admin.put(`/api/comp/${compId}/waypoints`, { data: { waypoints } });
  expect(put.ok(), await put.text()).toBeTruthy();

  // One take-off cylinder, and nothing else: an open-distance task.
  const taskRes = await admin.post(`/api/comp/${compId}/task`, {
    data: {
      name: "Task 1",
      task_date: TASK_DATE,
      pilot_classes: ["open"],
      xctsk: {
        taskType: "OPEN-DISTANCE",
        version: 1,
        earthModel: "WGS84",
        turnpoints: [{ type: "TAKEOFF", radius: 1000, waypoint: launch }],
      },
    },
  });
  expect(taskRes.ok(), await taskRes.text()).toBeTruthy();
  taskId = ((await taskRes.json()) as { task_id: string }).task_id;

  const pilotIds = new Map<string, string>();
  const comp = { compId, taskId, pilotIds };
  for (const p of FLYING_PILOTS) pilotIds.set(p.name, await registerPilot(admin, compId, p.name));
  for (const p of FLYING_PILOTS) {
    await uploadTrack(admin, comp, p.name, readFileSync(resolve(SAMPLES, p.igc)));
  }

  // A cold report is computed in the background and the first read answers
  // `pending`. Wait it out here, so the test does not race the compute.
  await expect
    .poll(
      async () => {
        const res = await admin.get(`/api/comp/${compId}/task/${taskId}/analysis`);
        if (!res.ok()) return `status ${res.status()}`;
        const body = (await res.json()) as {
          pending: boolean;
          stale: boolean;
          error: string | null;
          classes: unknown[];
        };
        if (body.error) return `error: ${body.error}`;
        return body.pending || body.stale || body.classes.length === 0 ? "pending" : "ready";
      },
      { timeout: 180_000, intervals: [1_000] }
    )
    .toBe("ready");
});

test.afterAll(async () => {
  if (compId) await admin.delete(`/api/comp/${compId}`);
  await admin.dispose();
});

test("each thermal is named against the comp's waypoints, not the take-off", async ({ page }) => {
  test.setTimeout(120_000);
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  await page.goto(`/comp/${compId}/task/${taskId}/analysis/thermals`, {
    waitUntil: "domcontentloaded",
  });

  const census = page.getByRole("grid", { name: "Reconstructed thermals" });
  await census.waitFor({ timeout: 60_000 });
  const text = (await census.evaluate((el) => el.textContent)) ?? "";

  // The field flew out over the sample route's country, so some thermal is a
  // distance and bearing from one of its waypoints, by the waypoint's NAME.
  const away = waypointNames.filter((n) => n !== waypointNames[0]);
  const named = new RegExp(`\\d+\\.\\d\\s(km|mi) [NESW]{1,2} of (${away.join("|")})`);
  expect(text).toMatch(named);

  // No thermal is a distance from the take-off any more: where the launch is
  // the nearest point, it is the comp's waypoint there that names it.
  expect(text).not.toMatch(new RegExp(` of ${takeoffName}\\b`));
  // And without a course there is no "between".
  expect(text).not.toMatch(/Between .+ and /);
});
