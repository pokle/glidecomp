/**
 * The map of where each pilot landed, beside one task's scores
 * (docs/comp-map.md).
 *
 * What only a browser can show: that choosing a pilot on the map marks them
 * in the list and the other way round, by touch, by mouse and by keyboard;
 * that pilots too close together, and those in goal, can still be reached;
 * and what becomes of a pilot with no track.
 *
 * READ-ONLY against the seeded "Corryong Cup 2026" sample comp. In the
 * `mobile` project too: the map floats there.
 */
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL } from "./fixtures/stack";

const COMP_NAME = "Corryong Cup 2026";

interface Pilot {
  comp_pilot_id: string;
  pilot_name: string;
  rank: number;
  made_goal: boolean;
}

let compId: string;
let taskId: string;
let pilots: Pilot[];

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const { comps } = (await (await api.get("/api/comp")).json()) as { comps: Array<{ comp_id: string; name: string }> };
  const comp = comps.find((c) => c.name === COMP_NAME);
  if (!comp) throw new Error(`Sample comp "${COMP_NAME}" not found — run \`bun run seed\``);
  compId = comp.comp_id;
  const { tasks } = (await (await api.get(`/api/comp/${compId}`)).json()) as { tasks: Array<{ task_id: string }> };
  taskId = tasks[0].task_id;
  const score = (await (await api.get(`/api/comp/${compId}/task/${taskId}/score`)).json()) as {
    class_scores: Array<{ pilots: Pilot[] }>;
  };
  pilots = score.class_scores[0].pilots;
  await api.dispose();
});

const map = (page: Page) => page.getByTestId("terrain-map");
const pins = (page: Page) => map(page).locator("[data-pin]");
const row = (page: Page, p: Pilot) => page.locator(`[data-pilot="${p.comp_pilot_id}"]`);
const place = (page: Page, p: Pilot) => row(page, p).getByRole("button");
const chosen = (page: Page) => new URL(page.url()).searchParams.get("pilot");

async function open(page: Page, query = "") {
  await page.goto(`${FRONTEND_URL}/comp/${compId}/scores?task=${taskId}${query}`);
  await expect(pins(page).first()).toBeVisible({ timeout: 30_000 });
}

test("a pilot chosen in the list is on the map, and one on the map is marked in the list", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await open(page);

  const first = pilots[0];
  await expect(place(page, first)).toHaveAttribute("aria-pressed", "false");
  await place(page, first).click();
  await expect(place(page, first)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chosen(page)).toBe(first.comp_pilot_id);
  await expect(map(page).locator("[data-track]")).toHaveCount(1);
  await expect(pins(page).and(page.locator('[aria-pressed="true"]'))).toHaveText(String(first.rank));

  // On the map: a pin of one pilot.
  await page.evaluate(() => scrollTo(0, 0));
  const alone = pins(page).filter({ hasText: /^\d+$/ }).and(page.locator('[aria-pressed="false"]')).last();
  const rank = Number(await alone.textContent());
  await alone.click();
  const other = pilots.find((p) => p.rank === rank)!;
  await expect(place(page, other)).toHaveAttribute("aria-pressed", "true");
  await expect(place(page, first)).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("status").filter({ hasText: `${rank}. ${other.pilot_name}` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Report card" })).toHaveAttribute(
    "href",
    new RegExp(other.comp_pilot_id)
  );

  // Chosen again, they are let go.
  await place(page, other).click();
  await expect.poll(() => chosen(page)).toBeNull();
  await expect(map(page).locator("[data-track]")).toHaveCount(0);

  expect(asked.filter((u) => /mapbox/i.test(u))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("goal is one pin, and any pilot in it can be reached with the keyboard alone", async ({ page }) => {
  await open(page);
  const home = pilots.filter((p) => p.made_goal);
  const goal = map(page).getByRole("button", { name: `${home.length} in goal` });
  await goal.focus();
  // One stop for Tab; the arrows go between the pins.
  await expect(map(page).locator('[data-pin][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(pins(page).nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(goal).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveCount(home.length);
  // On the first pilot, and not on the list's box, so a screen reader says the
  // name. The list is drawn a moment before it takes the focus.
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => chosen(page)).toBe(home[1].comp_pilot_id);
  // Focus is on the pilot's own pin, not lost with the list.
  await expect(pins(page).last()).toBeFocused();
  await expect(pins(page).last()).toHaveText(String(home[1].rank));
});

test("a tap near a pin is a tap on it, and pins do not touch", async ({ page, isMobile }) => {
  await open(page);
  const boxes = await pins(page).and(page.locator('[data-pin="pilots"]')).evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })
  );
  for (const [i, a] of boxes.entries()) {
    expect(Math.min(a.w, a.h)).toBeGreaterThanOrEqual(24);
    for (const b of boxes.slice(i + 1)) {
      const apart = Math.max(Math.abs(a.x + a.w / 2 - b.x - b.w / 2) - (a.w + b.w) / 2, Math.abs(a.y - b.y) - a.h);
      expect(apart).toBeGreaterThan(-1);
    }
  }
  // Just off the last pin, over the ground.
  const last = boxes[boxes.length - 1];
  const at = { x: last.x + last.w / 2, y: last.y - 6 };
  if (isMobile) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  await expect.poll(async () => chosen(page) !== null || (await page.getByRole("menu").count()) > 0).toBe(true);
});

test("a manual flight is on the map with no track, and a pilot with neither is named", async ({ page }) => {
  const [flown, gone] = pilots.filter((p) => !p.made_goal);
  await page.route("**/diagram-tracks**", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { tracks: Array<{ id: string }> };
    const without = [flown.comp_pilot_id, gone.comp_pilot_id];
    await route.fulfill({ response: res, json: { ...body, tracks: body.tracks.filter((t) => !without.includes(t.id)) } });
  });
  await page.route(`**/task/${taskId}/manual-flight`, (route) =>
    route.fulfill({
      json: { manual_flights: [{ comp_pilot_id: flown.comp_pilot_id, landing_lat: -36.05, landing_lon: 147.7 }] },
    })
  );
  await open(page, `&pilot=${flown.comp_pilot_id}`);
  await expect(place(page, flown)).toHaveAttribute("aria-pressed", "true");
  await expect(pins(page).last()).toHaveText(String(flown.rank));
  await expect(map(page).locator("[data-track]")).toHaveCount(0);

  await expect(page.getByText(`No landing to show for ${gone.pilot_name}.`)).toBeVisible();
  await expect(place(page, gone)).toHaveCount(0);
  await expect(row(page, gone).getByRole("link")).toBeVisible();
});

test("landings that fail leave the scores, and can be asked for again", async ({ page }) => {
  let down = true;
  await page.route("**/diagram-tracks**", (route) => (down ? route.fulfill({ status: 503, body: "" }) : route.continue()));
  await page.goto(`${FRONTEND_URL}/comp/${compId}/scores?task=${taskId}`);
  await expect(page.getByText("Some landings could not be loaded.")).toBeVisible({ timeout: 40_000 });
  await expect(row(page, pilots[0]).getByRole("link")).toBeVisible();
  // Not known is not the same as none.
  await expect(page.getByText(/No landing to show/)).toHaveCount(0);
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(pins(page).first()).toBeVisible({ timeout: 30_000 });
});

test("on a phone the map floats over the list, and a place pressed there shows on it @phone-only", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The map is a column on a wide screen.");
  await open(page);
  const last = pilots[pilots.length - 1];
  await row(page, last).scrollIntoViewIfNeeded();
  const enlarge = page.getByRole("button", { name: "Enlarge map" });
  await expect(enlarge).toBeVisible();
  await place(page, last).click();
  // Small, it is a picture: a dot for each, and the one chosen.
  await expect(pins(page)).toHaveCount(1);
  await expect(pins(page)).toHaveText(String(last.rank));
  await enlarge.click();
  await expect.poll(() => pins(page).count()).toBeGreaterThan(1);
  await expect(page.getByRole("status").filter({ hasText: last.pilot_name })).toBeVisible();
});
