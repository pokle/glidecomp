/**
 * Practice days, as a pilot and an organiser meet them: a task that is scored
 * like any other and never counts towards its competition.
 *
 * Which totals leave it out is the worker's rule and its tests hold it
 * (competition-api test/practice-day.test.ts). This file holds the screens to
 * it: each page that shows a practice day's points says they do not count,
 * the scores page has something to show while a practice day is all there is,
 * and a practice day with no route still lists its flights and can be managed.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { installMapbox } from "./fixtures/mapbox";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import {
  createScoredComp,
  FLYING_PILOTS,
  readFreshScore,
  TASK_DATE,
  uploadTrack,
  type ScoredComp,
} from "./fixtures/scored-comp";

/** Two more of the day's tracklogs: a flight on file for one task is refused
 * for another, so the day with no route needs its own. */
const sample = (name: string) =>
  resolve(dirname(fileURLToPath(import.meta.url)), "../web/samples/comps/unungra-cup-2020-open-t4", name);
const FREE_FLIGHT = sample("ilinov_19362_121220.igc");
const ROUTED_FLIGHT = "wong_206676_121220.igc";
const PILOT = FLYING_PILOTS[0].name;
const NOT_COUNTED = "These points do not count towards the competition.";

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
/** One routed practice day, scored, and nothing that counts. */
let scored: ScoredComp;
/** The same competition's practice day with no route, one track on it. */
let routeless: ScoredComp;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(signIn.ok(), "super admin dev-login").toBeTruthy();
  scored = await createScoredComp(admin, "practice days", ["Nina NoTrack"]);
  const base = `/api/comp/${scored.compId}`;
  const patch = await admin.patch(`${base}/task/${scored.taskId}`, { data: { practice: true } });
  expect(patch.ok(), await patch.text()).toBeTruthy();
  const made = await admin.post(`${base}/task`, {
    data: { name: "Free flying", task_date: TASK_DATE, pilot_classes: ["open"], practice: true },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  routeless = { ...scored, taskId: ((await made.json()) as { task_id: string }).task_id };
  await uploadTrack(admin, routeless, PILOT, readFileSync(FREE_FLIGHT));
  await readFreshScore(admin, scored);
});

test.afterAll(async () => {
  if (scored?.compId) await admin.delete(`/api/comp/${scored.compId}`);
  await admin.dispose();
});

const taskUrl = (f: ScoredComp) => `/comp/${f.compId}/task/${f.taskId}`;

test("a practice day's points are shown, and said not to count, wherever they are read", async ({ page }) => {
  // The competition's own page: badged in the list, and no overall scores.
  await page.goto(`/comp/${scored.compId}`);
  const row = page.getByRole("link", { name: /Task 4/ }).filter({ hasText: "Practice day" });
  await expect(row).toBeVisible();
  await expect(
    page.getByText("No scores yet. Practice days are scored by task and do not count here.")
  ).toBeVisible();

  // The scores page opens on the only scores there are.
  await page.getByRole("link", { name: "Full scores" }).click();
  await expect(page.getByRole("tab", { name: "By task" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(NOT_COUNTED)).toBeVisible();
  const pilot = page.getByRole("link", { name: new RegExp(PILOT) });
  await expect(pilot).toBeVisible();
  await page.getByRole("tab", { name: "Overall" }).click();
  await expect(page.getByText(/^No scores yet\. Practice days/)).toBeVisible();
  await expect(page).toHaveURL(/view=overall/);
  await page.getByRole("tab", { name: "By task" }).click();

  // The score card: at the top, and where it says what the task did.
  await pilot.click();
  await expect(page.getByRole("heading", { level: 1, name: PILOT })).toBeVisible();
  await expect(page.getByText(NOT_COUNTED, { exact: true })).toBeVisible();
  await expect(page.getByText(`Practice day. ${NOT_COUNTED}`)).toBeVisible();
  await expect(page.getByText(/part of your .*-point competition total/)).toHaveCount(0);

  await page.goto(taskUrl(scored));
  await expect(page.getByText(NOT_COUNTED)).toBeVisible();
  await expect(page.getByRole("link", { name: /Task analysis/ })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test("a practice day with no route lists its flights", async ({ page, context }) => {
  await installMapbox(context);
  await page.goto(taskUrl(routeless));
  await expect(page.getByRole("heading", { name: "Flights", exact: true })).toBeVisible();
  await expect(page.getByText("This task has no route, so its flights are not scored.")).toBeVisible();
  const flight = page.getByRole("list", { name: "Flights" }).getByRole("link", { name: PILOT });
  await expect(flight).toBeVisible();

  const see = page.getByRole("navigation", { name: "See the flights" });
  await expect(see.getByRole("link", { name: /3D replay/ })).toBeVisible();
  await expect(see.getByRole("link", { name: /All tracks/ })).toBeVisible();
  // It reads the ranks, and there are none.
  await expect(see.getByRole("link", { name: /Task analysis/ })).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // Signed out, the flight opens on the analysis page: no sign-in between.
  await flight.click();
  await expect(page).toHaveURL(new RegExp(`/analysis\\?compId=${routeless.compId}.*pilotId=`));
  await expect(page.locator("#event-panel-container")).toContainText(/climb|glide/i, { timeout: 30_000 });
});

test("an organiser manages the pilots of a day with no route", async ({ page }) => {
  await devLogin(page);
  await page.goto(taskUrl(routeless));
  const grid = page.getByRole("grid", { name: /^Manage pilots & tracks/ });
  await expect(grid.getByRole("row").filter({ hasText: PILOT })).toContainText("Landed", { timeout: 30_000 });
  await expect(grid.getByRole("row").filter({ hasText: "Nina NoTrack" })).toContainText("Present");

  await grid.getByRole("row").filter({ hasText: PILOT }).click();
  await expect(page).toHaveURL(/\/manage$/);
  const main = page.getByRole("main");
  await expect(main.getByText("This task has no route, so nothing here is scored.")).toBeVisible();
  await expect(main.getByRole("button", { name: /Replace track/ })).toBeVisible();
  // Each of these is worked out against a route.
  await expect(main.getByText(/manual flight/i)).toHaveCount(0);
  await expect(main.getByText(/penalty/i)).toHaveCount(0);
});

/** Submit a file through the form, for a pilot the organiser names. */
async function submitFor(page: Page, task: ScoredComp, file: string, pilot: string): Promise<void> {
  await devLogin(page);
  await page.goto(`/submit?comp=${task.compId}&task=${task.taskId}`);
  await page.locator('input[type="file"]').first().setInputFiles(sample(file));
  await page.getByRole("button", { name: `Pilot for ${file}` }).click();
  await page.getByRole("option", { name: `${pilot} (open)` }).click();
  await page.getByRole("button", { name: /^Submit(?: \d+ tracks?)?$/ }).first().click();
  await expect(page.getByText(`Track submitted for ${pilot}`)).toBeVisible({ timeout: 30_000 });
}

test("the receipt of a track leads to its flight, or to its score card where there is a route", async ({ page }) => {
  await submitFor(page, routeless, "webb_22736_121220.igc", FLYING_PILOTS[2].name);
  await expect(page.getByText(/This task has no route, so the flight is not scored\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "Climbs and glides" }).first()).toBeVisible();
  await expect(page.getByText(/score card/i)).toHaveCount(0);

  await submitFor(page, scored, ROUTED_FLIGHT, "Nina NoTrack");
  await expect(page.getByText(/has no route/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View provisional score card" }).first()).toBeVisible();
});

/** Click the setting's row, once the calendar above it has loaded: that pushes
 * the row down, and a click made meanwhile lands where the row was. */
async function flipPractice(page: Page, on: boolean): Promise<void> {
  const main = page.getByRole("main");
  await expect(main.getByRole("gridcell").first()).toBeVisible({ timeout: 15_000 });
  await main.getByText("Practice day", { exact: true }).click();
  await expect(main.getByRole("switch", { name: /Practice day/ })).toBeChecked({ checked: on });
}

test("the organiser turns the setting on for a new task, and off again", async ({ page }) => {
  await devLogin(page);
  await page.goto(`/comp/${scored.compId}/task/new`);
  await page.getByLabel("Name").fill("Morning sled ride");
  await flipPractice(page, true);
  await page.getByRole("button", { name: "Create", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Morning sled ride" })).toBeVisible();
  await expect(page.getByText("This day does not count towards the competition.")).toBeVisible();
  const taskId = page.url().match(/-([a-z0-9]+)(?:\?|$)/)![1];

  await page.goto(`/comp/${scored.compId}/task/${taskId}/settings`);
  const practice = page.getByRole("switch", { name: /Practice day/ });
  await expect(practice).toBeChecked();
  await flipPractice(page, false);
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Morning sled ride" })).toBeVisible();
  await expect(page.getByText("This day does not count towards the competition.")).toHaveCount(0);
  await expect(page.getByText(/Route not set yet/)).toBeVisible();
});

test("moving the day of a task that has tracks warns before Save, and Clone task is named", async ({ page }) => {
  await devLogin(page);
  await page.goto(`${taskUrl(scored)}/settings`);
  const main = page.getByRole("main");
  await expect(main.getByRole("gridcell").first()).toBeVisible({ timeout: 15_000 });
  const warning = main.getByText(/This task has \d+ tracks on file\./);
  await expect(warning).toHaveCount(0);

  const day = (n: number) => main.getByRole("gridcell").getByRole("button", { name: new RegExp(`\\b${n} December 2020|December ${n}, 2020`) });
  const saved = Number(TASK_DATE.slice(8));
  await day(saved + 1).click();
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("will score 0");
  await expect(warning).toContainText("Clone task");
  await expectNoSidewaysScroll(page);

  // It is about the change, so putting the day back takes it away.
  await day(saved).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true }).first()).toBeDisabled();
});
