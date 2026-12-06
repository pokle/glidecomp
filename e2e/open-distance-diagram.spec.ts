/**
 * The open-distance task diagram (comp/OpenDistanceDiagram.tsx).
 *
 * An open-distance task is one take-off cylinder, so its task page draws the
 * country round the launch in place of a route: the comp's waypoints as
 * landmarks, rings of equal score, and each scored flight's line. The layout
 * rules have unit tests (open-distance-diagram-layout.test.ts). What only a
 * browser can show is here: that the page's own data reaches the drawing, and
 * that its names are painted at a readable size on a phone and a desktop.
 *
 * The weather request is refused throughout, so the view does not depend on
 * what a forecast model says about the fixture's day.
 *
 * The second block draws every pilot's tracklog over the seeded "Big Chip"
 * sample (hidden, so opened as an admin through its keyed URL): the tracks
 * arrive in the browser after the page has drawn its straight lines, and a
 * failed request leaves the straight lines in place.
 */
import { execSync } from "node:child_process";
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

const BASE_URL = FRONTEND_URL;
const LAUNCH = { name: "LAUNCH", lat: -35.86, lon: 142.89 };

/** Eight landmarks round the launch, the furthest 0.9° (about 100 km) north. */
const LANDMARKS = [
  ["NORTH", "North Lake", 0.9, 0],
  ["NEAST", "North East Hill", 0.5, 0.6],
  ["EAST", "East Town", 0, 0.8],
  ["SEAST", "South East Forest", -0.5, 0.6],
  ["SOUTH", "South Town", -0.7, 0],
  ["SWEST", "South West Silo", -0.4, -0.5],
  ["WEST", "West Lake", 0, -0.7],
  ["NWEST", "North West Hill", 0.4, -0.5],
].map(([code, name, dLat, dLon]) => ({
  code: code as string,
  name: name as string,
  latitude: LAUNCH.lat + (dLat as number),
  longitude: LAUNCH.lon + (dLon as number),
  radius: 400,
}));

async function devLogin(page: Page): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  if (!res.ok()) throw new Error(`Dev login failed: ${res.status()}`);
  const token = res.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

test.describe("the open-distance task diagram", () => {
  let admin: APIRequestContext;
  let compId: string;
  let taskId: string;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: BASE_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();

    const compRes = await admin.post("/api/comp", {
      data: {
        name: e2eCompName("open distance diagram"),
        category: "hg",
        pilot_classes: ["open"],
        scoring_format: "open_distance",
      },
    });
    expect(compRes.ok(), await compRes.text()).toBeTruthy();
    compId = ((await compRes.json()) as { comp_id: string }).comp_id;

    const wpRes = await admin.put(`/api/comp/${compId}/waypoints`, {
      data: { waypoints: LANDMARKS },
    });
    expect(wpRes.ok(), await wpRes.text()).toBeTruthy();

    const taskRes = await admin.post(`/api/comp/${compId}/task`, {
      data: {
        name: "Open distance day",
        task_date: "2026-01-05",
        pilot_classes: ["open"],
        xctsk: {
          taskType: "OPEN-DISTANCE",
          version: 1,
          earthModel: "WGS84",
          turnpoints: [{ type: "TAKEOFF", radius: 5000, waypoint: LAUNCH }],
        },
      },
    });
    expect(taskRes.ok(), await taskRes.text()).toBeTruthy();
    taskId = ((await taskRes.json()) as { task_id: string }).task_id;
  });

  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  async function open(page: Page) {
    await devLogin(page);
    await page.route("**/api/comp/*/task/*/weather", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: "{}" })
    );
    await page.goto(`${BASE_URL}/comp/${compId}/task/${taskId}`);
    const diagram = page.getByRole("img", { name: /^Open distance from LAUNCH/ });
    await expect(diagram).toBeVisible({ timeout: 20_000 });
    return diagram;
  }

  test("draws the comp's waypoints all round the launch, at a readable size", async ({ page }) => {
    const diagram = await open(page);

    // No wind and no flights: the full circle, every landmark marked.
    await expect(diagram).toHaveAttribute("data-view", "full");
    await expect(diagram.locator("[data-waypoint]")).toHaveCount(LANDMARKS.length);
    await expect(diagram).toHaveAccessibleName(/8 waypoints shown, with rings out to \d+ km\./);
    // Landmarks are named by their names, not their codes.
    await expect(diagram.getByText("North Lake", { exact: true })).toBeVisible();
    await expect(diagram.getByText(/^\d+ km$/).first()).toBeVisible();

    // Labels as painted, not as written: the SVG scales with its pane
    // (interaction guide 3.13).
    const painted = await diagram.locator("text").evaluateAll((els) =>
      els.map((el) => {
        const svg = (el as SVGTextElement).ownerSVGElement!;
        const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
        return parseFloat(getComputedStyle(el).fontSize) * scale;
      })
    );
    expect(painted.length).toBeGreaterThan(3);
    expect(Math.min(...painted)).toBeGreaterThanOrEqual(11);

    // The diagram never widens the page.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  });

  test("draws a scored flight from the launch, and opens the view that way", async ({ page }) => {
    // A manual flight is the cheapest scored flight: a landing point, no tracklog.
    const pilotRes = await admin.post(`/api/comp/${compId}/pilot`, {
      data: { registered_pilot_name: "Ada Farflight", pilot_class: "open" },
    });
    expect(pilotRes.ok(), await pilotRes.text()).toBeTruthy();
    const pilotId = ((await pilotRes.json()) as { comp_pilot_id: string }).comp_pilot_id;
    const flightRes = await admin.put(
      `/api/comp/${compId}/task/${taskId}/manual-flight/${pilotId}`,
      { data: { last_reached_tp_index: 0, landing_lat: LAUNCH.lat + 0.6, landing_lon: LAUNCH.lon + 0.7 } }
    );
    expect(flightRes.ok(), await flightRes.text()).toBeTruthy();

    // A manual flight has no tracklog, so the task has no track to draw:
    // the route answers 404, and the flight keeps its straight line.
    const bundles: number[] = [];
    page.on("response", (res) => {
      if (res.url().includes("/diagram-tracks")) bundles.push(res.status());
    });

    // Scores are stale-first: reload until the re-score that holds the flight
    // has been stored.
    await expect(async () => {
      const diagram = await open(page);
      await expect(diagram.locator("[data-flight]")).toHaveCount(1, { timeout: 3_000 });
    }).toPass({ timeout: 45_000 });

    const diagram = page.getByRole("img", { name: /^Open distance from LAUNCH/ });
    // With a flight and no wind, the view opens the way the field went
    // (north-east) and closes in on the flight: a landmark short of the
    // landing is in the frame, and the ones behind the launch are out of it.
    await expect(diagram).toHaveAttribute("data-view", "field");
    await expect(diagram.locator('[data-waypoint="North East Hill"]')).toHaveCount(1);
    await expect(diagram.locator('[data-waypoint="South West Silo"]')).toHaveCount(0);
    await expect(diagram).toHaveAccessibleName(/1 flight drawn; the furthest is Ada Farflight, \d+\.\d km\./);
    await expect(diagram.getByText(/^Ada Farflight · \d+\.\d km$/)).toBeVisible();

    await expect.poll(() => bundles.at(-1), { timeout: 15_000 }).toBe(404);
    await expect(diagram).toHaveAttribute("data-tracks", "0");
    await expect(diagram.locator("[data-flight] path")).toHaveCount(1);
  });
});

test.describe("the open-distance task diagram, with every pilot's tracklog", () => {
  let taskUrl: string;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(300_000);
    const api = await playwright.request.newContext({ baseURL: BASE_URL });
    const login = await api.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
    const find = async () => {
      const res = await api.get("/api/comp");
      const comps = res.ok()
        ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps
        : [];
      return comps.find((c) => c.name === "Big Chip");
    };
    let comp = await find();
    if (!comp) {
      execSync("bun run seed big-chip", { stdio: "inherit", timeout: 240_000 });
      comp = await find();
    }
    expect(comp, 'the seeded comp "Big Chip"').toBeDefined();
    const detail = (await (await api.get(`/api/comp/${comp!.comp_id}`)).json()) as {
      share_key: string | null;
      tasks: Array<{ task_id: string }>;
    };
    expect(detail.share_key, "Big Chip is hidden, so it has a share key").toBeTruthy();
    // The keyed id, as the comp's own pages build it (compUrlId).
    taskUrl = `/comp/${comp!.comp_id}_${detail.share_key}/task/${detail.tasks[0].task_id}`;
    // The scores must be stored before the page can draw any flight.
    await expect
      .poll(async () => (await api.get(`/api/comp/${comp!.comp_id}/task/${detail.tasks[0].task_id}/score`)).status(), {
        timeout: 120_000,
      })
      .toBe(200);
    await api.dispose();
  });

  async function openBigChip(page: Page) {
    await devLogin(page);
    await page.route("**/api/comp/*/task/*/weather", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: "{}" })
    );
    await page.goto(`${BASE_URL}${taskUrl}`);
    const diagram = page.getByRole("img", { name: /^Open distance from / });
    await expect(diagram).toBeVisible({ timeout: 20_000 });
    return diagram;
  }

  test("draws each pilot's tracklog in place of the straight line, the furthest on top", async ({ page }) => {
    const bundle = page.waitForRequest((req) => req.url().includes("/diagram-tracks"));
    const diagram = await openBigChip(page);

    // The share key goes with the request, so a hidden comp's link opens it.
    expect((await bundle).url()).toMatch(/\/api\/comp\/[^/]+_[^/]+\/task\/[^/]+\/diagram-tracks$/);

    await expect
      .poll(async () => Number(await diagram.getAttribute("data-tracks")), { timeout: 30_000 })
      .toBeGreaterThan(40);
    const tracks = Number(await diagram.getAttribute("data-tracks"));
    await expect(diagram.locator("path[data-track]")).toHaveCount(tracks);

    // A traced flight keeps its dot and loses its straight line.
    const flights = await diagram.locator("[data-flight]").count();
    expect(flights).toBeGreaterThan(40);
    expect(await diagram.locator("[data-flight] > path:not([data-track])").count()).toBe(0);

    // The furthest flight's track is heavier than the field's, and drawn
    // after every other track, so it lies on top.
    const order = await diagram.locator("path[data-track]").evaluateAll((els) =>
      els.map((el) => parseFloat(getComputedStyle(el).strokeWidth))
    );
    expect(order.at(-1)).toBeGreaterThan(Math.max(...order.slice(0, -1)));

    // The ring distances are still lettered, beside the tracks.
    await expect(diagram.getByText(/^\d+ km$/).first()).toBeVisible();

    // Each track is a screen pixel wide or more as painted, at any width.
    const widths = await diagram.locator("path[data-track]").evaluateAll((els) =>
      els.map((el) => parseFloat(getComputedStyle(el).strokeWidth))
    );
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(1);

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  });

  test("keeps the straight lines when the tracklogs cannot be fetched", async ({ page }) => {
    // A server error is retried (fetchWithRetry), then given up.
    let asked = 0;
    await page.route("**/api/comp/*/task/*/diagram-tracks", (route) => {
      asked++;
      return route.fulfill({ status: 503, body: "" });
    });
    const diagram = await openBigChip(page);
    await expect.poll(() => asked, { timeout: 15_000 }).toBe(3);
    await expect(diagram).toHaveAttribute("data-tracks", "0");
    expect(await diagram.locator("[data-flight] > path").count()).toBeGreaterThan(40);
    await expect(diagram.locator("path[data-track]")).toHaveCount(0);
  });
});
