/**
 * "Where the days went" on the competition page (docs/comp-map.md): the
 * pre-rendered map with every task's tracks on it.
 *
 * What only a browser can show: that the page's own data reaches the map,
 * that the lines land on the picture where the ground is, that the reader is
 * sent one picture of the right size and no map library, and that the tracks
 * failing leaves a map and a way to ask again.
 *
 * The local stack paints no pictures (nothing here goes out to the network
 * for terrain), so the picture is put into the answer on its way past.
 *
 * READ-ONLY against the seeded "Corryong Cup 2026" sample comp. In the
 * `mobile` project too: a phone is what the map was made small for.
 */
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL } from "./fixtures/stack";

const COMP_NAME = "Corryong Cup 2026";
const PICTURE = "00000000000000aa";
/** One grey pixel. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

let compId: string;
let tasks: Array<{ task_id: string; name: string; route: { turnpoints: Array<{ waypoint: { name: string; lat: number; lon: number } }> } }>;

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const { comps } = (await (await api.get("/api/comp")).json()) as {
    comps: Array<{ comp_id: string; name: string }>;
  };
  const comp = comps.find((c) => c.name === COMP_NAME);
  if (!comp) throw new Error(`Sample comp "${COMP_NAME}" not found — run \`bun run seed\``);
  compId = comp.comp_id;
  ({ tasks } = (await (await api.get(`/api/comp/${compId}`)).json()) as { tasks: typeof tasks });
  await api.dispose();
});

const LAT0 = -36.15;
const LON0 = 147.95;
const FRAME = { lat0: LAT0, lon0: LON0, metresPerUnit: 60, width: 1600, height: 1200 };

/** Give the competition a picture of the ground. Returns what was asked for. */
async function withPicture(page: Page): Promise<string[]> {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.route(`**/api/comp/${compId}`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      response: res,
      json: { ...body, map: { picture: PICTURE, frame: FRAME, towns: [{ name: "Walwa", x: 700, y: 300 }] } },
    });
  });
  await page.route(`**/api/comp/${compId}/map/**`, (route) =>
    route.fulfill({ contentType: "image/png", body: PIXEL })
  );
  return asked;
}

const card = (page: Page) => page.locator("#map");
const days = (page: Page) => card(page).locator("path[data-task]");

test("every task's tracks are on one map, and one task alone has its route", async ({ page, isMobile }) => {
  const asked = await withPicture(page);
  await page.goto(`${FRONTEND_URL}/comp/${compId}`);
  await expect(card(page).getByRole("heading", { name: "Where the days went" })).toBeVisible();
  // Under the list of tasks, which it is about.
  await expect(page.locator("#tasks ~ #map")).toHaveCount(1);
  await card(page).scrollIntoViewIfNeeded();
  await expect(card(page).getByRole("status")).toHaveText(new RegExp(`^${tasks.length} tasks: \\d+ tracks$`), {
    timeout: 30_000,
  });

  await expect(days(page)).toHaveCount(tasks.length);
  for (const d of await days(page).evaluateAll((els) => els.map((e) => e.getAttribute("d")!))) {
    expect(d.length).toBeGreaterThan(100);
  }
  // No route while there are several tasks: the lines would cross.
  await expect(card(page).locator("circle")).toHaveCount(0);

  // One picture, the small one on a phone, and no map library.
  const pictures = asked.filter((u) => u.includes("/map/"));
  expect(pictures).toHaveLength(1);
  expect(pictures[0]).toContain(`${PICTURE}-${isMobile ? "small" : "large"}.webp`);
  expect(asked.filter((u) => /mapbox/i.test(u))).toEqual([]);

  // Choosing a task leaves the ground, the map and the picker where they were.
  const ground = () => card(page).locator(".map-plane").evaluate((plane) => {
    const map = plane.closest(".map-box")!.getBoundingClientRect();
    const box = plane.getBoundingClientRect();
    const top = plane.closest("#map")!.getBoundingClientRect().y;
    const picker = document.querySelector("#map [role=radiogroup]")!.getBoundingClientRect();
    return [box.x - map.x, box.y - map.y, box.width, box.height, map.y - top, picker.y - top].map(Math.round);
  });
  const before = await ground();

  const [task] = tasks;
  await card(page).getByRole("radio", { name: task.name }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]day=${task.task_id}`));
  await expect(days(page)).toHaveCount(1);
  expect(await ground()).toEqual(before);
  await expect(card(page).locator("circle")).toHaveCount(task.route.turnpoints.length);
  await expect(card(page).getByRole("link", { name: `Open ${task.name}` })).toBeVisible();

  // The take-off is drawn where it is on the picture's ground.
  const { waypoint } = task.route.turnpoints[0];
  const drawn = await card(page).locator("circle").first().evaluate((c) => {
    const box = c.getBoundingClientRect();
    const ground = c.closest(".map-plane")!.getBoundingClientRect();
    return {
      x: (box.x + box.width / 2 - ground.x) / ground.width,
      y: (box.y + box.height / 2 - ground.y) / ground.height,
    };
  });
  // Metres to a degree of latitude, near enough for a check to 1%.
  const south = ((LAT0 - waypoint.lat) * 111_000) / FRAME.metresPerUnit;
  const east = ((waypoint.lon - LON0) * 111_320 * Math.cos((LAT0 * Math.PI) / 180)) / FRAME.metresPerUnit;
  // The frame's own place is its middle.
  const fromCorner = { x: 0.5 + east / FRAME.width, y: 0.5 + south / FRAME.height };
  expect(Math.abs(drawn.x - fromCorner.x)).toBeLessThan(0.01);
  expect(Math.abs(drawn.y - fromCorner.y)).toBeLessThan(0.01);

  // The map never widens the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a link to one task opens on it", async ({ page }) => {
  const task = tasks[1];
  await page.goto(`${FRONTEND_URL}/comp/${compId}?day=${task.task_id}`);
  await expect(card(page).getByRole("radio", { name: task.name })).toBeChecked();
  await expect(card(page).locator("circle")).toHaveCount(task.route.turnpoints.length);
});

test("tracks that fail leave a map, and can be asked for again", async ({ page }) => {
  let down = true;
  await page.route("**/diagram-tracks**", (route) =>
    down ? route.fulfill({ status: 503, body: "" }) : route.continue()
  );
  await page.goto(`${FRONTEND_URL}/comp/${compId}`);
  await expect(card(page).getByRole("heading", { name: "Where the days went" })).toBeVisible();
  await card(page).scrollIntoViewIfNeeded();
  await expect(card(page).getByRole("status")).toHaveText("Some tracks could not be loaded.", { timeout: 40_000 });
  // The map is still a map.
  await expect(card(page).getByTestId("terrain-map")).toBeVisible();
  down = false;
  await card(page).getByRole("button", { name: "Try again" }).click();
  await expect(card(page).getByRole("status")).toHaveText(/\d+ tracks$/, { timeout: 30_000 });
});
