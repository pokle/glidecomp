/**
 * The map on the home page (docs/comp-map.md): one task with every track
 * flown on it, behind the headline's card, put into the HTML by the server
 * that sends the page (src/home-map.ts).
 *
 * What only a browser can show: that it reads with JavaScript off, that its
 * tracks lie on the picture, that the task is clear of the card, that the
 * headline stays where it is when the map arrives, and that the map opens the
 * task and the card does not.
 *
 * The local stack paints no pictures, so its home page has no map. That is
 * the first check. For the rest the same code makes the map here, from the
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
import { cutAtHomeMap, HOME_MAP_GROUND, HOME_MAP_NONE, overHomeMap } from "../web/frontend/src/home-comps";
import { homeTracksResponse, loadHomeMap } from "../web/frontend/src/home-map";
import { taskPath } from "../web/frontend/src/react/lib/slug";

const COMP_NAME = "Corryong Cup 2026";
const TASK_NAME = "Task 1 (Open)";
const PICTURE = "00000000000000aa";
/** The one the picture in production has. */
const FRAME = { lat0: -36.13827, lon0: 147.90817, metresPerUnit: 64.82, width: 1600, height: 916 };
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

/** Open the home page with this after its headline: the map, unless told
 * otherwise. Returns what the map asked for. */
async function openHome(page: Page, afterHeadline?: string): Promise<string[]> {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/\/map\/|home-tracks|mapbox/.test(r.url())) asked.push(r.url());
  });
  const map = afterHeadline ?? (await loadHomeMap(api, compId));
  await page.route(`${FRONTEND_URL}/`, async (route) => {
    const res = await route.fetch();
    const html = await res.text();
    const hero = cutAtHomeMap(html);
    // No place left: this database has a picture, and the map is in already.
    const body = hero
      ? overHomeMap(hero.headline) + map + hero.after
      : html.replace(/<section class="home-map".*?<\/section>/s, () => map);
    await route.fulfill({ response: res, body });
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

const band = (page: Page) => page.getByRole("region", { name: "How the winner flew it" });
const headline = (page: Page) => page.getByRole("heading", { level: 1 });

test("a page whose picture is not painted has the headline by itself, and no gap", async ({ page, request }) => {
  const comp = (await (await request.get(`/api/comp/${compId}`)).json()) as { map: unknown };
  test.skip(!!comp.map, "this database has a painted picture");
  await page.goto(FRONTEND_URL);
  await expect(page.getByRole("heading", { name: "Competitions", exact: true })).toBeVisible();
  await expect(band(page)).toHaveCount(0);
  await expect(page.locator(".hero + #competitions + .what-is + section.stage")).toHaveCount(1);
  const plain = await headline(page).boundingBox();
  await expect(headline(page)).toHaveCSS("text-align", "center");

  // A map that was promised and did not come leaves the same page.
  await openHome(page, HOME_MAP_NONE);
  expect(await headline(page).boundingBox()).toEqual(plain);
});

test("the headline is where it will be before the map is there", async ({ page }) => {
  await openHome(page, "");
  const before = await headline(page).boundingBox();
  await page.unrouteAll();
  await openHome(page);
  await expect(band(page)).toBeVisible();
  expect(await headline(page).boundingBox()).toEqual(before);
});

test("the map is one picture and one image of tracks, and moves nothing", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { shifted: number };
    w.shifted = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const { value, sources } = e as unknown as { value: number; sources: Array<{ node: Node | null }> };
        // The page's own font swaps words about. This is about the map.
        if (sources.some(({ node }) => (node as Element | null)?.closest?.(".home-map"))) w.shifted += value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const asked = await openHome(page);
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
});

test("the task is clear of the card, the caption and the credit at every width", async ({ page }) => {
  await openHome(page);
  for (const [width, height] of [[320, 568], [390, 664], [640, 900], [768, 1024], [940, 800], [1280, 800], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    const at = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect().toJSON() as DOMRect;
      const one = (of: string) => box(document.querySelector(of)!);
      return {
        shown: one(".map-box"),
        // Start, Goal, and the winner's way between: the route's dashed line.
        task: [...document.querySelectorAll(".home-map-point, .map-lines path[stroke-dasharray]")].map(box),
        over: [".hero-card", ".home-map-caption", ".home-map-credit"].map(one),
        wide: document.documentElement.scrollWidth,
      };
    });
    expect(at.wide, `${width}: no sideways scroll`).toBeLessThanOrEqual(width);
    expect(at.task).toHaveLength(3);
    for (const t of at.task) {
      expect(t.left, `${width}`).toBeGreaterThanOrEqual(at.shown.left);
      expect(t.right, `${width}`).toBeLessThanOrEqual(at.shown.right);
      expect(t.top, `${width}`).toBeGreaterThanOrEqual(at.shown.top);
      expect(t.bottom, `${width}`).toBeLessThanOrEqual(at.shown.bottom);
      for (const o of at.over) {
        const apart = t.right <= o.left || o.right <= t.left || t.bottom <= o.top || o.bottom <= t.top;
        expect(apart, `${width}: nothing is over the task`).toBe(true);
      }
    }
  }
});

test("with the map, both buttons and the Competitions heading are on screen on an iPhone", async ({ page }) => {
  // The same rule as without it: e2e/track-submission.spec.ts.
  await page.setViewportSize({ width: 390, height: 664 });
  await openHome(page);
  await expect(band(page)).toBeVisible();
  for (const it of [
    page.locator(".hero-cta").getByRole("link", { name: "Submit your track" }),
    page.locator(".hero-cta").getByRole("link", { name: "All competitions" }),
    page.getByRole("heading", { name: "Competitions", exact: true }),
  ]) {
    const box = (await it.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(664);
  }
});

test("a tap on the map opens the task, and a tap on the card does not", async ({ page }) => {
  await openHome(page);
  for (const text of [".hero-title", ".hero-description", ".hero-note"]) await page.locator(text).click();
  // The card's own edge, beside the button.
  const card = (await page.locator(".hero-card").boundingBox())!;
  const button = (await page.locator(".hero-cta a").first().boundingBox())!;
  await page.mouse.click(card.x + 6, button.y + button.height / 2);
  await expect(page).toHaveURL(`${FRONTEND_URL}/`);

  const map = (await band(page).locator(".map-box").boundingBox())!;
  await page.mouse.click(map.x + map.width - 40, map.y + map.height - 60);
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
    await expect.poll(() => asked.filter((u) => u.includes("home-tracks"))).toHaveLength(1);
    expect(asked.find((u) => u.includes("home-tracks"))).toContain("scheme=dark");
  });
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("the headline, the map and its link are all there", async ({ page }) => {
    const asked = await openHome(page);
    await expect(headline(page)).toBeVisible();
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

test("the built page has the places the map goes in", () => {
  // Astro drops a comment that no element is around, and the page then has no
  // map and nothing says so.
  const built = resolve(dirname(fileURLToPath(import.meta.url)), "../web/frontend/dist/index.html");
  let html: string;
  try {
    html = readFileSync(built, "utf8");
  } catch {
    test.skip(true, "no build here: the dev server is under test");
    return;
  }
  expect(html).toContain(HOME_MAP_GROUND);
  expect(html).toContain("<!--home-map--><!--/home-map-->");
});
