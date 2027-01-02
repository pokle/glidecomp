/**
 * A cancelled task, as an organiser and a pilot meet it (pokle/glidecomp#1046):
 * the day was called off, so the task stays in the list with its tracks, and
 * scores nobody. Which totals leave it out is the worker's rule and its tests
 * hold it (competition-api test/cancelled-task.test.ts). This file turns the
 * setting on and off, and holds the screens to what it says.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { createScoredComp, FLYING_PILOTS, readFreshScore, type ScoredComp } from "./fixtures/scored-comp";

const PILOT = FLYING_PILOTS[0].name;
const NOT_SCORED = "This task is not scored and does not count towards the competition.";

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
  scored = await createScoredComp(admin, "cancelled task");
  await readFreshScore(admin, scored);
});

test.afterAll(async () => {
  if (scored?.compId) await admin.delete(`/api/comp/${scored.compId}`);
  await admin.dispose();
});

const taskUrl = () => `/comp/${scored.compId}/task/${scored.taskId}`;

/** Flip the setting and save it. The calendar above it loads late and pushes
 * it down, so wait for that first. */
async function saveCancelled(page: Page, on: boolean): Promise<void> {
  await page.goto(`${taskUrl()}/settings`);
  const main = page.getByRole("main");
  await expect(main.getByRole("gridcell").first()).toBeVisible({ timeout: 15_000 });
  await main.getByText("Cancelled", { exact: true }).click();
  await expect(main.getByRole("switch", { name: /^Cancelled/ })).toBeChecked({ checked: on });
  await expectNoSidewaysScroll(page);
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page).not.toHaveURL(/\/settings/);
}

test("the question before a delete says how many tracks go, and what keeps them", async ({ page }) => {
  await devLogin(page);
  await page.goto(`${taskUrl()}/settings`);
  await page.getByRole("button", { name: /^Delete task/ }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(
    /Its \d+ tracks will be deleted too\. This cannot be undone\. To keep the tracks, turn on Cancelled instead\./
  );
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
});

test("a cancelled task keeps its tracks and scores nobody, until it is put back", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await devLogin(page);
  await saveCancelled(page, true);

  // The organiser's page: nothing scored, and the tracks still to manage.
  await expect(page.getByText(NOT_SCORED)).toBeVisible();
  const grid = page.getByRole("grid", { name: /^Manage pilots & tracks/ });
  await expect(grid.getByRole("row").filter({ hasText: PILOT })).toContainText("Landed", { timeout: 30_000 });
  await grid.getByRole("row").filter({ hasText: PILOT }).click();
  const main = page.getByRole("main");
  await expect(main.getByText("This task was cancelled, so nothing here is scored.")).toBeVisible();
  await expect(main.getByRole("button", { name: /Replace track/ })).toBeVisible();

  // A pilot's: the flights are listed, and no page offers a score.
  const visitor = await browser.newContext({ baseURL: FRONTEND_URL });
  const pilot = await visitor.newPage();
  await pilot.goto(taskUrl());
  await expect(pilot.getByText(NOT_SCORED)).toBeVisible();
  await expect(pilot.getByText("This task was cancelled, so its flights are not scored.")).toBeVisible();
  const flight = pilot.getByRole("list", { name: "Flights" }).getByRole("link", { name: PILOT });
  await expect(flight).toBeVisible();
  await expect(pilot.getByRole("link", { name: /Task analysis/ })).toHaveCount(0);
  await expectNoSidewaysScroll(pilot);
  await pilot.goto(`/comp/${scored.compId}`);
  await expect(pilot.getByRole("link", { name: /Task 4/ }).filter({ hasText: "Cancelled" })).toBeVisible();
  await expect(pilot.getByRole("link", { name: new RegExp(PILOT) })).toHaveCount(0);
  await expectNoSidewaysScroll(pilot);

  // Put back, it is scored again from the tracks it kept.
  await saveCancelled(page, false);
  await expect(page.getByText(NOT_SCORED)).toHaveCount(0);
  await readFreshScore(admin, scored);
  await pilot.goto(taskUrl());
  await expect(pilot.getByText(NOT_SCORED)).toHaveCount(0);
  await expect(pilot.getByRole("link", { name: /Task analysis/ })).toBeVisible();
  await expect(pilot.getByRole("link", { name: new RegExp(PILOT) }).first()).toBeVisible();
  await visitor.close();
});
