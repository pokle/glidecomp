/**
 * The report card's flight charts: the points bar, the race leg by leg
 * against the leader, the flight in cross-section, the climbs and where the
 * gap came from.
 *
 * The arithmetic is unit tested (score-detail/flight-comparison.test.ts).
 * What only a browser can show is here: that the page's figures are the
 * published ones, that they add up as PRINTED, that a leg picked in one
 * place is the leg in all of them and in the address, and that a keyboard and
 * a finger can do what a mouse can. And that the map beside them is the same
 * choice, both ways.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { installMapbox, stubTerrainElevations } from "./fixtures/mapbox";
import {
  createScoredComp,
  openClass,
  readFreshScore,
  type ScoredComp,
  type ScoredPilot,
} from "./fixtures/scored-comp";

/** "+1:02:03", "−0:30", "0:00" to seconds. */
function seconds(text: string): number {
  const m = text.match(/([+−]?)(?:(\d+):)?(\d+):(\d\d)/);
  if (!m) throw new Error(`no time in "${text}"`);
  const s = Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
  return m[1] === "−" ? -s : s;
}

test.describe("the report card's flight charts", () => {
  let admin: APIRequestContext;
  let fixture: ScoredComp;
  let pilots: ScoredPilot[];
  const card = (p: ScoredPilot) =>
    `${FRONTEND_URL}/comp/${fixture.compId}/task/${fixture.taskId}/pilot/${p.comp_pilot_id}`;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();
    fixture = await createScoredComp(admin, "flight charts");
    pilots = openClass(await readFreshScore(admin, fixture)).pilots;
    expect(pilots.length).toBeGreaterThan(1);
  });

  test.afterAll(async () => {
    if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
    await admin.dispose();
  });

  test.beforeEach(async ({ context }) => {
    await installMapbox(context);
    await stubTerrainElevations(context, 200);
  });

  const legs = (page: Page) => page.locator('[data-chart="legs"]');
  /** The charts load as the reader comes near them. */
  async function openCharts(page: Page, url: string): Promise<void> {
    await page.goto(url);
    await page.locator("[data-flight-charts]").scrollIntoViewIfNeeded({ timeout: 30_000 });
    await expect(legs(page).getByRole("radio").first()).toBeVisible({ timeout: 30_000 });
  }

  test("the points bar states the published points and leads to the working", async ({ page }) => {
    const [winner] = pilots;
    await page.goto(card(winner));
    const bar = page.locator('[data-chart="points-split"]');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await expect(bar.getByRole("img")).toHaveAttribute("aria-label", /^Points earned and lost: /);
    await bar.getByRole("link", { name: /^Distance/ }).click();
    await expect(page.getByRole("heading", { name: "Distance points" })).toBeInViewport();
  });

  test("what follows the charts stays where it is while they load", async ({ page }) => {
    // Each chart arrives on its own request. The first one in used to shrink
    // the space held for all of them, and a press on the score curve below
    // landed on a link a screen further down.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/analysis\/climbs/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(card(pilots[1]));
    const after = page.locator("#points-distance");
    await after.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const top = () => after.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await top();

    // The legs are in, and the climbs are not.
    await expect(legs(page).getByRole("radio").first()).toBeAttached({ timeout: 30_000 });
    await expect(page.locator('[data-chart="climbs"][data-pending]')).toBeAttached();
    expect(Math.abs((await top()) - before)).toBeLessThan(48);

    release();
    await expect(page.locator('[data-chart="gap"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.locator("[data-flight-charts] [data-pending]")).toHaveCount(0);
    expect(Math.abs((await top()) - before)).toBeLessThan(48);
  });

  test("a picked leg is the leg on every chart, and in the address", async ({ page }) => {
    await openCharts(page, card(pilots[1]));
    await expect(legs(page).getByRole("heading", { level: 2 })).toHaveText(
      `Leg by leg against ${pilots[0].pilot_name}`,
    );
    const rows = legs(page).getByRole("radio");
    const sentence = legs(page).locator("[data-leg-sentence]");
    const shaded = page.locator('[data-chart="profile"]').getByText(/^Shaded: leg/);

    await rows.first().click();
    await expect(rows.first()).toBeChecked();
    await expect(sentence).toHaveText(/^Leg 1, .+ against .+(lost|gained|level)\.$/);
    await expect(shaded).toHaveText(/^Shaded: leg 1, /);
    await expect(page).toHaveURL(/[?&]leg=1(&|$)/);

    // The address is enough to come back to the same leg.
    await page.reload();
    await page.locator("[data-flight-charts]").scrollIntoViewIfNeeded();
    await expect(rows.first()).toBeChecked({ timeout: 30_000 });

    // And the keyboard moves between legs.
    if ((await rows.count()) > 1) {
      await rows.first().focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Space");
      await expect(sentence).toHaveText(/^Leg 2, /);
      await expect(page).toHaveURL(/[?&]leg=2(&|$)/);
    }
  });

  test("the parts of the gap add up to it, as printed", async ({ page }) => {
    await openCharts(page, card(pilots[1]));
    const gap = page.locator('[data-chart="gap"]');
    // The climbs come from the task analysis, which may still be being made.
    await expect(gap).toBeVisible({ timeout: 60_000 });
    const printed = (await gap.getByRole("listitem").allInnerTexts()).map((row) => {
      const signed = row.match(/[+−](?:\d+:)?\d+:\d\d/);
      return signed ? seconds(signed[0]) : 0;
    });
    const total = printed.pop()!;
    expect(printed.reduce((a, b) => a + b, 0)).toBe(total);

    // The same figure the leg list ends on.
    const last = await legs(page).getByRole("radio").last().innerText();
    expect(seconds(last.match(/[+−](?:\d+:)?\d+:\d\d/)?.[0] ?? "0:00")).toBe(total);
  });

  test("the cross-section reads out the moment picked, by key and by touch", async ({
    page,
    isMobile,
  }) => {
    await openCharts(page, card(pilots[0]));
    const profile = page.locator('[data-chart="profile"]');
    await expect(profile.locator("[data-ground]").first()).toBeAttached({ timeout: 30_000 });

    const slider = profile.getByRole("slider", { name: "Moment on the height chart" });
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute(
      "aria-valuetext",
      /^\d\d:\d\d:\d\d.*, \d+\sm, about \d+\sm above the ground/,
    );
    const first = await slider.getAttribute("aria-valuetext");

    // The map's slider is the same moment. A phone's floating map has none.
    if (!isMobile) {
      const mapSlider = page.getByRole("slider", { name: "Flight time" });
      await expect(mapSlider).toHaveAttribute("aria-valuetext", first!.split(",")[0]);
    }

    const drawing = profile.getByRole("img");
    await drawing.scrollIntoViewIfNeeded();
    const box = (await drawing.boundingBox())!;
    await drawing.click({ position: { x: box.width * 0.6, y: box.height * 0.5 } });
    await expect(slider).not.toHaveAttribute("aria-valuetext", first!);
    await expect(profile.locator("[data-chart-readout]")).toContainText("above the ground");
  });

  test("without ground heights the flight is still drawn", async ({ page }) => {
    await page.route("**/v4/mapbox.terrain-rgb/**", (route) => route.abort());
    await openCharts(page, card(pilots[0]));
    const profile = page.locator('[data-chart="profile"]');
    await expect(profile.getByRole("img")).toBeVisible();
    await expect(profile.locator("[data-ground]")).toHaveCount(0);
    await expect(
      profile.getByRole("slider", { name: "Moment on the height chart" }),
    ).not.toHaveAttribute("aria-valuetext", /above the ground/);
  });

  test.describe("the map, the charts and the explanation are one choice", () => {
    const map = (page: Page) => page.locator("[data-flight-map]");
    const mark = (page: Page) => map(page).locator("[data-mark-label]");
    const track = (page: Page) => map(page).locator("[data-track]");
    const steps = (page: Page) => page.locator("[data-step-line]");
    /** The next picture of the map is where it is, not where it is going. */
    const settle = (page: Page) =>
      page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

    test("no map library is asked for when the card opens", async ({ page }) => {
      const asked: string[] = [];
      page.on("request", (r) => {
        if (/mapbox-(gl|provider)|api\.mapbox\.com\/styles/.test(r.url())) asked.push(r.url());
      });
      await openCharts(page, card(pilots[1]));
      await expect(track(page)).toHaveAttribute("data-track", "whole");
      await page.waitForLoadState("networkidle");
      expect(asked).toEqual([]);
    });

    test("a step marks its place, and the map does not move", async ({ page }) => {
      await page.goto(card(pilots[0]));
      await expect(track(page)).toHaveAttribute("data-track", "whole", { timeout: 30_000 });
      // The small window has a narrower margin: the ground shown is the same.
      const view = async () =>
        (await map(page).locator(".map-plane").getAttribute("style"))!.replace(/--m-pad:[^;]*;/, "");
      const before = await view();
      const goal = steps(page).filter({ hasText: /^Goal/ }).first();
      await goal.click();
      await expect(goal).toHaveAttribute("aria-pressed", "true");
      await expect(mark(page)).toContainText("Goal");
      await expect(track(page)).toHaveAttribute("data-track", "until");
      expect(await view()).toBe(before);

      // The whole flight again, from the slider's own button. A phone's small
      // window has no slider.
      const whole = page.getByRole("button", { name: "Show the whole flight" });
      if (await whole.isVisible()) {
        await whole.click();
        await expect(track(page)).toHaveAttribute("data-track", "whole");
        await expect(goal).toHaveAttribute("aria-pressed", "false");
        await expect(whole).toBeHidden();
      }
    });

    test("a press on a place chooses its step, and on the track its moment", async ({ page }) => {
      await page.goto(card(pilots[0]));
      await expect(track(page)).toHaveAttribute("data-track", "whole", { timeout: 30_000 });
      const placeOf = async (selector: string) =>
        map(page)
          .locator(selector)
          .first()
          .evaluate((el) => {
            el.scrollIntoView({ block: "center" });
            const b = el.getBoundingClientRect();
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
          });
      const at = await placeOf('[data-step^="reaching-"]');
      await page.mouse.click(at.x, at.y);
      await expect(steps(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
      await expect(mark(page)).toHaveCount(1);

      // On the slider, and so on the cross-section.
      const slider = page.getByRole("slider", { name: "Flight time" });
      await expect(slider).not.toHaveAttribute("aria-valuetext", "Whole flight");
    });

    test("a picked leg is brought out on the map, and a moment on the chart moves the mark", async ({
      page,
      isMobile,
    }) => {
      await openCharts(page, card(pilots[1]));
      await expect(track(page)).toHaveAttribute("data-track", "whole", { timeout: 30_000 });
      await legs(page).getByRole("radio").first().click();
      await expect(track(page)).toHaveAttribute("data-track", "leg");
      await expect(mark(page)).toContainText("Leg 1");

      const drawing = page.locator('[data-chart="profile"]').getByRole("img");
      await drawing.scrollIntoViewIfNeeded();
      await settle(page);
      const box = (await drawing.boundingBox())!;
      if (!isMobile) {
        // A mouse over the chart shows the moment on the map, and takes it
        // away again.
        await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6);
        await expect(mark(page)).toHaveText(/^\d\d:\d\d:\d\d · /);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height + 120);
        await expect(mark(page)).toContainText("Leg 1");
      }
      await drawing.click({ position: { x: box.width * 0.7, y: box.height * 0.6 } });
      await expect(mark(page)).toHaveText(/^\d\d:\d\d:\d\d/);
      await expect(track(page), "the leg is still the one brought out").toHaveAttribute(
        "data-track",
        "leg",
      );
    });

    test("a track that will not load is said, and can be asked for again", async ({ page }) => {
      let refuse = true;
      await page.route(/\/igc\/[^/]+\/download/, (route) =>
        refuse ? route.fulfill({ status: 500, json: { error: "no" } }) : route.continue(),
      );
      await page.goto(card(pilots[0]));
      await expect(page.getByText("The track could not be loaded.")).toBeVisible({ timeout: 30_000 });
      // The route and the places are still there.
      await expect(map(page).locator("[data-step]").first()).toBeAttached();
      refuse = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(track(page)).toHaveAttribute("data-track", "whole", { timeout: 30_000 });
    });
  });
});
