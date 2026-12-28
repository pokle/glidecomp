/**
 * The map on the home page (docs/comp-map.md): one task with every track
 * flown on it, put into the HTML by the server that sends the page (src/home-map.ts).
 *
 * What only a browser can show: that the band reads with JavaScript off, that
 * its tracks lie on the picture, that nothing is fetched for it until the
 * reader comes near, that it moves nothing on the page, and that the whole
 * figure opens the task.
 *
 * The local stack paints no pictures, so its home page has no band. That is
 * the first check. For the rest the same code makes the band here, from the
 * seeded competition with a picture put into the answer, and it goes into the
 * page on its way past.
 *
 * READ-ONLY against the seeded "Corryong Cup 2026" sample comp. In the
 * `mobile` project too.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL } from "./fixtures/stack";
import { homeTracksResponse, loadHomeMap } from "../web/frontend/src/home-map";
import { taskPath } from "../web/frontend/src/react/lib/slug";

const COMP_NAME = "Corryong Cup 2026";
const TASK_NAME = "Task 1 (Open)";
const PICTURE = "00000000000000aa";
const FRAME = { lat0: -36.15, lon0: 147.95, metresPerUnit: 60, width: 1600, height: 1200 };
/** One grey pixel. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

let compId: string;
let taskId: string;

test.beforeAll(async () => {
  const { comps } = (await (await fetch(`${FRONTEND_URL}/api/comp`)).json()) as {
    comps: Array<{ comp_id: string; name: string }>;
  };
  const comp = comps.find((c) => c.name === COMP_NAME);
  if (!comp) throw new Error(`Sample comp "${COMP_NAME}" not found — run \`bun run seed\``);
  compId = comp.comp_id;
  const { tasks } = (await (await fetch(`${FRONTEND_URL}/api/comp/${compId}`)).json()) as {
    tasks: Array<{ task_id: string; name: string }>;
  };
  taskId = tasks.find((t) => t.name === TASK_NAME)!.task_id;
});

/** The API, with a picture of the ground for the competition. */
async function api(path: string): Promise<Response> {
  const res = await fetch(FRONTEND_URL + path);
  if (path !== `/api/comp/${compId}`) return res;
  const comp = (await res.json()) as object;
  return Response.json({ ...comp, map: { picture: PICTURE, frame: FRAME, towns: [{ name: "Walwa", x: 700, y: 400 }] } });
}

/** Open the home page with the band in it. Returns what the map asked for. */
async function openHome(page: Page): Promise<string[]> {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/\/map\/|home-tracks|mapbox/.test(r.url())) asked.push(r.url());
  });
  const band = await loadHomeMap(api, compId);
  await page.route(`${FRONTEND_URL}/`, async (route) => {
    const res = await route.fetch();
    const html = (await res.text()).replace(/<section class="home-map".*?<\/section>/s, "");
    const at = html.indexOf('<section class="stage"');
    expect(at, "the report card's section").toBeGreaterThan(0);
    await route.fulfill({ response: res, body: html.slice(0, at) + band + html.slice(at) });
  });
  await page.route("**/home-tracks.svg?**", async (route) => {
    const res = await homeTracksResponse(api, new URL(route.request().url()).searchParams, compId);
    await route.fulfill({ status: res.status, contentType: res.headers.get("Content-Type")!, body: await res.text() });
  });
  await page.route(`**/api/comp/${compId}/map/**`, (route) =>
    route.fulfill({ contentType: "image/png", body: PIXEL })
  );
  await page.goto(FRONTEND_URL);
  return asked;
}

const band = (page: Page) => page.getByRole("region", { name: "It draws every pilot’s track on one map" });

test("a page whose picture is not painted has no band and no gap", async ({ page, request }) => {
  const comp = (await (await request.get(`/api/comp/${compId}`)).json()) as { map: unknown };
  test.skip(!!comp.map, "this database has a painted picture");
  await page.goto(FRONTEND_URL);
  await expect(page.getByRole("heading", { name: "Competitions", exact: true })).toBeVisible();
  await expect(band(page)).toHaveCount(0);
  // The question the band stands under is there without it.
  await expect(page.getByRole("heading", { level: 2, name: "What is GlideComp?" })).toBeVisible();
  await expect(page.locator("#competitions + .what-is + section.stage")).toHaveCount(1);
});

test("the map is fetched when the reader comes near, and moves nothing", async ({ page, isMobile }) => {
  const asked = await openHome(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { shifted: number };
    w.shifted = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.shifted += (e as unknown as { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await band(page).scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      band(page)
        .locator("img:visible")
        .evaluateAll((els) => els.map((e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0))
    )
    .toEqual([true, true]);
  expect(await page.evaluate(() => (window as unknown as { shifted: number }).shifted)).toBeLessThan(0.01);

  // One picture, the small one on a phone; the tracks in one theme; and no
  // map library.
  expect(asked).toHaveLength(2);
  expect(asked.find((u) => u.includes("/map/"))).toContain(`${PICTURE}-${isMobile ? "small" : "large"}.webp`);
  expect(asked.find((u) => u.includes("home-tracks"))).toMatch(/scheme=(light|dark)$/);

  // The tracks lie on the picture exactly.
  const [picture, tracks] = await band(page)
    .locator("img:visible")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  for (const side of ["x", "y", "width", "height"] as const) {
    expect(Math.abs(picture[side] - tracks[side])).toBeLessThan(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a tap anywhere on the map opens the task", async ({ page }) => {
  await openHome(page);
  const map = band(page).getByRole("img", { name: `Map of ${TASK_NAME}` });
  await map.scrollIntoViewIfNeeded();
  const box = (await band(page).locator(".map-box").boundingBox())!;
  await page.mouse.click(box.x + box.width / 3, box.y + box.height / 3);
  await expect(page).toHaveURL(new RegExp(`${taskPath(compId, COMP_NAME, taskId, TASK_NAME)}$`));
});

test("the credit is its own link, on top of the map's", async ({ page }) => {
  await openHome(page);
  await band(page).getByRole("link", { name: "© OpenStreetMap and others" }).click();
  await expect(page).toHaveURL(/\/about#map-data$/);
});

test.describe("dark", () => {
  test.use({ colorScheme: "dark" });

  test("the tracks have the dark theme's colours", async ({ page }) => {
    const asked = await openHome(page);
    await band(page).scrollIntoViewIfNeeded();
    await expect.poll(() => asked.filter((u) => u.includes("home-tracks"))).toHaveLength(1);
    expect(asked.find((u) => u.includes("home-tracks"))).toContain("scheme=dark");
  });
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("the band is all there, with its map and its link", async ({ page }) => {
    const asked = await openHome(page);
    await expect(band(page).getByText(`${TASK_NAME} of ${COMP_NAME}, on 5 January.`)).toBeVisible();
    await expect(band(page).getByRole("listitem")).toHaveCount(3);
    await expect(band(page).getByRole("link", { name: `See ${TASK_NAME}` })).toHaveAttribute(
      "href",
      taskPath(compId, COMP_NAME, taskId, TASK_NAME)
    );
    // A browser with no script fetches every lazy image at once, the hidden
    // one too. The page is always light then.
    expect(asked.some((u) => u.includes("scheme=light"))).toBe(true);
    await expect(band(page).locator(".home-map-light")).toBeVisible();
    await expect(band(page).locator(".home-map-dark")).toBeHidden();
  });
});

test("the built page has the place the band goes in", () => {
  // Astro drops a comment that stands between two sections, and the page then
  // has no band and nothing says so.
  const built = resolve(dirname(fileURLToPath(import.meta.url)), "../web/frontend/dist/index.html");
  let html: string;
  try {
    html = readFileSync(built, "utf8");
  } catch {
    test.skip(true, "no build here: the dev server is under test");
    return;
  }
  expect(html).toContain("<!--home-map--><!--/home-map-->");
});
