/**
 * Submitting from the page of a task older than the open list's two days.
 *
 * `GET /api/comp/open-now` lists the tasks of today and the two days before.
 * The server takes a track on an open task of any past day, so long as the
 * file was flown that day (competition-api `track-day.ts`). A pilot who
 * followed the task page's "Submit your track" link for an older task used
 * to get a card with no task line and no note, and a Submit that did
 * nothing they could see: the form read the file's day against the open
 * list alone, found nothing, and had nowhere on the card to say so.
 *
 * What this holds, on a phone and on a desktop:
 *  - a file flown on the linked task's day is that task's, shown on the card
 *    as a fact, and Submit sends it;
 *  - a file flown on another day says the competition has no task open for
 *    that day, on the card, before Submit and again when it is pressed.
 *
 * The tracklog is a bundled Unungra one, flown on 2020-12-12 (TASK_DATE).
 * A fresh competition, created as the super admin and deleted afterwards
 * (see the state-hygiene notes in e2e/fixtures/stack.ts).
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { readFileSync } from "fs";
import { readFile } from "fs/promises";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";
import { TASK_DATE } from "./fixtures/scored-comp";

const SAMPLES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "web/samples/comps/unungra-cup-2020-open-t4"
);
const FLOWN = readFileSync(resolve(SAMPLES, "webb_22736_121220.igc"), "utf8");
/** The same flight, its header dated the day after: 13 December 2020. */
const NEXT_DAY = FLOWN.replace("HFDTE121220", "HFDTE131220");

// A stable identity, not a per-run one (issue #477): dev-login signs up or
// in, so the account is made on the first run and reused after that.
const PILOT = { name: "Olive Oldtask", email: "old-task-pilot@test.local" };

async function signIn(page: Page, who: { email: string; name?: string }): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", { data: who });
  expect(res.ok(), "dev-login").toBeTruthy();
  const token = res.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

let admin: APIRequestContext;
let compId: string;
let compName: string;
let taskId: string;

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  expect((await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN })).ok()).toBeTruthy();
});

test.afterAll(async () => {
  await admin.dispose();
});

test.beforeEach(async ({ page }) => {
  await signIn(page, PILOT);
  // A pilot profile, so a roster entry carrying this email links to it.
  const profile = await page.request.patch("/api/comp/pilot", { data: { name: PILOT.name } });
  expect(profile.ok(), await profile.text()).toBeTruthy();

  compName = e2eCompName("old task link");
  const comp = await admin.post("/api/comp", {
    data: { name: compName, category: "hg", pilot_classes: ["open"], test: false },
  });
  expect(comp.ok(), await comp.text()).toBeTruthy();
  compId = ((await comp.json()) as { comp_id: string }).comp_id;

  // Routed, so the competition takes the route's zone (Australia/Sydney).
  const xctsk = JSON.parse(await readFile(resolve(SAMPLES, "task.xctsk"), "utf8")) as unknown;
  const task = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Task 4", task_date: TASK_DATE, pilot_classes: ["open"], xctsk },
  });
  expect(task.ok(), await task.text()).toBeTruthy();
  taskId = ((await task.json()) as { task_id: string }).task_id;

  const entry = await admin.post(`/api/comp/${compId}/pilot`, {
    data: { registered_pilot_name: PILOT.name, pilot_class: "open", registered_pilot_email: PILOT.email },
  });
  expect(entry.ok(), await entry.text()).toBeTruthy();
});

test.afterEach(async () => {
  if (compId) expect((await admin.delete(`/api/comp/${compId}`)).ok()).toBeTruthy();
});

/** From the task page, by its bar's "Submit your track" link. */
async function openFromTaskPage(page: Page) {
  await page.goto(`${FRONTEND_URL}/comp/${compId}/task/${taskId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Task 4", { timeout: 20_000 });
  const link = page.locator("header").getByRole("link", { name: "Submit your track" });
  await expect(link).toHaveCount(1, { timeout: 20_000 });
  await link.click();
  await expect(page).toHaveURL(`${FRONTEND_URL}/submit?comp=${compId}&task=${taskId}`);
}

function chooseFile(page: Page, name: string, text: string) {
  return page.locator('input[type="file"]').first().setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(text),
  });
}

const submit = (page: Page) => page.getByRole("button", { name: "Submit 1 track" }).first();

test("a file flown on an old task's day is that task's, and goes", async ({ page }) => {
  await openFromTaskPage(page);
  await chooseFile(page, "webb.igc", FLOWN);

  const card = page.getByTestId("file-card");
  await expect(page.getByText(`Competition: ${compName}`)).toBeVisible({ timeout: 20_000 });
  // The task of the day it was flown, as a fact on the card.
  await expect(card.getByText(/^Task 4 .*12 Dec 2020/)).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText(/has no task open for that day/)).toHaveCount(0);
  await expect(card.getByText(`${PILOT.name} (open) — your entry`, { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  await submit(page).click();
  await expect(page.getByText(`Track submitted for ${PILOT.name}`)).toBeVisible({
    timeout: 20_000,
  });

  // Filed against the linked task, under the pilot's own entry.
  const tracks = await admin.get(`/api/comp/${compId}/task/${taskId}/igc`);
  expect(tracks.ok()).toBeTruthy();
  const { tracks: list } = (await tracks.json()) as {
    tracks: { pilot_name: string; active: boolean }[];
  };
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ pilot_name: PILOT.name, active: true });
});

test("a file flown on another day says why it cannot go", async ({ page }) => {
  await openFromTaskPage(page);
  await chooseFile(page, "next-day.igc", NEXT_DAY);

  const card = page.getByTestId("file-card");
  const why = `This track was flown on Sun, 13 Dec 2020. ${compName} has no task open for that day.`;
  // Said on the card before anything is pressed.
  await expect(card.getByText(why)).toBeVisible({ timeout: 20_000 });

  // And Submit says it again, on the card, rather than doing nothing.
  await submit(page).click();
  await expect(card.getByRole("alert").filter({ hasText: why })).toBeVisible();
  await expect(page.getByText(/Track submitted/)).toHaveCount(0);

  const tracks = await admin.get(`/api/comp/${compId}/task/${taskId}/igc`);
  const { tracks: list } = (await tracks.json()) as { tracks: unknown[] };
  expect(list).toHaveLength(0);
});
