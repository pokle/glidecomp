/**
 * Provisional and official scores (pokle/glidecomp#1052), as an organiser sets
 * them in Task settings and a pilot reads them: above the scores, with the time
 * complaints close, and with a line that says so when official scores have
 * moved. When they count as moved is the worker's rule, and its tests hold it
 * (competition-api test/scores-mark.test.ts). Server-rendered, so
 * `ssr.spec.ts` has the mark in the HTML.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { createScoredComp, FLYING_PILOTS, readFreshScore, type ScoredComp } from "./fixtures/scored-comp";

const PILOT = FLYING_PILOTS[0].name;
const CHANGED = "The scores have changed since they were made official.";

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

let admin: APIRequestContext;
let scored: ScoredComp;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(signIn.ok(), "super admin dev-login").toBeTruthy();
  scored = await createScoredComp(admin, "scores mark");
  await readFreshScore(admin, scored);
});

test.afterAll(async () => {
  if (scored?.compId) await admin.delete(`/api/comp/${scored.compId}`);
  await admin.dispose();
});

const taskUrl = () => `/comp/${scored.compId}/task/${scored.taskId}`;
const scoresUrl = () => `/comp/${scored.compId}/scores?task=${scored.taskId}`;
const cardUrl = () => `${taskUrl()}/pilot/${scored.pilotIds.get(PILOT)}`;

/** Task settings, once the calendar that pushes the rest down has loaded. */
async function openSettings(page: Page) {
  await page.goto(`${taskUrl()}/settings`);
  const main = page.getByRole("main");
  await expect(main.getByRole("gridcell").first()).toBeVisible({ timeout: 15_000 });
  const status = main.getByRole("radiogroup", { name: "Scores status" });
  await expect(status).toBeVisible();
  return { main, choose: (label: string) => status.getByText(label, { exact: true }).click(), status };
}

async function save(page: Page): Promise<void> {
  await expectNoSidewaysScroll(page);
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page).not.toHaveURL(/\/settings/);
}

async function setPenalty(points: number): Promise<void> {
  const res = await admin.patch(
    `/api/comp/${scored.compId}/task/${scored.taskId}/igc/${scored.pilotIds.get(PILOT)}`,
    { data: { penalty_points: points, penalty_reason: points ? "Airspace" : null } }
  );
  expect(res.ok(), await res.text()).toBeTruthy();
  await readFreshScore(admin, scored);
}

test("an organiser marks the scores provisional, then official, and readers see it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await devLogin(page);
  const visitor = await browser.newContext({ baseURL: FRONTEND_URL });
  const pilot = await visitor.newPage();
  const main = pilot.getByRole("main");

  // No mark: the page says nothing about it.
  await pilot.goto(taskUrl());
  await expect(main.getByText(/^Scores computed/)).toBeVisible();
  await expect(main.getByText(/^Issued/)).toHaveCount(0);

  // Provisional, with the time complaints close on the task's own evening.
  let settings = await openSettings(page);
  await settings.choose("Provisional");
  await settings.main.getByRole("spinbutton", { name: /^hour/ }).last().click();
  await page.keyboard.type("2030");
  await expect(settings.main.getByText("⚠ That time has passed.")).toBeVisible();
  await save(page);
  for (const url of [taskUrl(), scoresUrl(), cardUrl()]) {
    await pilot.goto(url);
    await expect(main.getByText("Provisional", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(main.getByText(/Complaints close:.*12 Dec 2020, 20:30/)).toBeVisible();
    await expectNoSidewaysScroll(pilot);
  }

  // Settings opens on what was saved. Then official: no deadline any more.
  settings = await openSettings(page);
  await expect(settings.status.getByRole("radio", { name: /^Provisional/ })).toBeChecked();
  await settings.choose("Official");
  await save(page);
  await pilot.goto(scoresUrl());
  await expect(main.getByText("Official", { exact: true })).toBeVisible();
  await expect(main.getByText(/Complaints close:/)).toHaveCount(0);
  await expect(main.getByText(CHANGED)).toHaveCount(0);

  // A penalty moves them: still official, and the page says they have changed.
  await setPenalty(10);
  for (const url of [taskUrl(), scoresUrl(), cardUrl()]) {
    await pilot.goto(url);
    await expect(main.getByText("Official", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(main.getByText(CHANGED)).toBeVisible();
    await expectNoSidewaysScroll(pilot);
  }

  // The organiser makes them official as they are now.
  settings = await openSettings(page);
  await expect(settings.main.getByText(CHANGED)).toBeVisible();
  await settings.main.getByText("Make the scores official as they are now").click();
  await save(page);
  await pilot.goto(taskUrl());
  await expect(main.getByText("Official", { exact: true })).toBeVisible();
  await expect(main.getByText(CHANGED)).toHaveCount(0);

  // The log has each step.
  const { entries } = (await (await admin.get(`/api/comp/${scored.compId}/audit`)).json()) as {
    entries: Array<{ description: string }>;
  };
  const log = entries.map((e) => e.description).join("\n");
  expect(log).toContain("Marked the scores provisional — complaints close Sat 12 Dec 2020, 20:30");
  expect(log).toContain("Made the scores official — they were provisional");
  expect(log).toContain("Made the scores official again, as they are now");

  // Taken off, the page is as it was.
  settings = await openSettings(page);
  await settings.choose("No mark");
  await save(page);
  await pilot.goto(taskUrl());
  await expect(main.getByText(/^Scores computed/)).toBeVisible();
  await expect(main.getByText("Official", { exact: true })).toHaveCount(0);
  await visitor.close();
});

test("scores still being worked out cannot be made official, and the form says why", async ({ page }) => {
  await devLogin(page);
  const { main, choose } = await openSettings(page);
  await page.route("**/api/comp/*/task/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 409,
          json: {
            error: "The scores are being worked out again. Check them, then make them official",
            field: "scores_mark",
          },
        })
      : route.fallback()
  );
  await choose("Official");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(main.getByText(/being worked out again/)).toBeVisible();
  await expect(page).toHaveURL(/\/settings/);
});

test("a cancelled task has no scores to mark", async ({ page }) => {
  await devLogin(page);
  const { main, status } = await openSettings(page);
  await main.getByText("Cancelled", { exact: true }).click();
  await expect(status).toHaveCount(0);
});
