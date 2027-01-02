/**
 * Taking a track off a task, from the organiser's page for one pilot on it
 * (`/comp/:c/task/:t/pilot/:p/manage`, pages/TaskPilotPage.tsx; issue #1047):
 *
 *  - "Move to another day", a page with one choice
 *    (pages/TaskPilotMovePage.tsx). The server refuses a day the track was not
 *    flown on, and a day the pilot already has a track for. Both are said
 *    under the list.
 *  - "Remove track", which asks first: it deletes the file and the earlier
 *    tracks it replaced.
 *
 * It runs on a phone too: a task is run from a hill. What the server may
 * refuse is competition-api's test/track-day.test.ts.
 */
import { test, expect, type APIRequestContext, type Locator, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import {
  createScoredComp,
  openClass,
  pilotIn,
  readFreshScore,
  sampleIgc,
  spikedIgc,
  TASK_DATE,
  uploadTrack,
  FLYING_PILOTS,
  type ScoredComp,
} from "./fixtures/scored-comp";
import { FILING_STRINGS as S, removeTrackMessage } from "../web/frontend/src/react/comp/track-filing";

const [ADA, BRUNO, CARA] = FLYING_PILOTS.map((p) => p.name);

let admin: APIRequestContext;
/** `comp.taskId` is the task the tracks are on, whose date is now wrong. */
let comp: ScoredComp;
/** The task of the day they were flown. */
let rightDay: ScoredComp;
/** A cancelled task of a third day. */
let otherDay: ScoredComp;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(signIn.ok(), "super admin dev-login").toBeTruthy();
  comp = await createScoredComp(admin, "move and remove");
  const taskUrl = `/api/comp/${comp.compId}/task/${comp.taskId}`;
  const { xctsk } = (await (await admin.get(taskUrl)).json()) as { xctsk: unknown };
  const addTask = async (name: string, task_date: string): Promise<ScoredComp> => {
    const res = await admin.post(`/api/comp/${comp.compId}/task`, {
      data: { name, task_date, pilot_classes: ["open"], xctsk },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return { ...comp, taskId: ((await res.json()) as { task_id: string }).task_id };
  };
  const patch = async (path: string, data: unknown) => {
    const res = await admin.patch(path, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  rightDay = await addTask("Right day", TASK_DATE);
  otherDay = await addTask("Other day", "2020-12-14");
  await patch(`/api/comp/${comp.compId}/task/${otherDay.taskId}`, { cancelled: true });
  // The tracks were filed on the day they were flown. Change the day under
  // them, which is how a track comes to be on the wrong one.
  await patch(taskUrl, { task_date: "2020-12-13" });
  await patch(`${taskUrl}/igc/${comp.pilotIds.get(ADA)}`, {
    penalty_points: 10,
    penalty_reason: "Entered restricted airspace",
  });
  // Bruno has a track of his own on the right day.
  await uploadTrack(admin, rightDay, BRUNO, spikedIgc());
});

test.afterAll(async () => {
  if (comp?.compId) await admin.delete(`/api/comp/${comp.compId}`);
  await admin.dispose();
});

test.beforeEach(async ({ page }) => {
  const res = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(res.ok(), "dev login").toBeTruthy();
  const token = res.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
});

const managePath = (on: ScoredComp, pilot: string) =>
  `/comp/${on.compId}/task/${on.taskId}/pilot/${on.pilotIds.get(pilot)}/manage`;

/** The pilots with a track on the task, counting or not. */
async function onFile(on: ScoredComp): Promise<string[]> {
  const res = await admin.get(`/api/comp/${on.compId}/task/${on.taskId}/igc`);
  expect(res.ok()).toBeTruthy();
  const { tracks } = (await res.json()) as { tracks: Array<{ pilot_name: string }> };
  return tracks.map((t) => t.pilot_name).sort();
}

async function auditLines(): Promise<string[]> {
  const res = await admin.get(`/api/comp/${comp.compId}/audit`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { entries: Array<{ description: string }> }).entries.map(
    (e) => e.description
  );
}

async function expectTarget(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const box = (await control.boundingBox())!;
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  expect(box.height).toBeGreaterThanOrEqual(coarse ? 44 : 24);
}

/** From the pilot's page to the list of days. */
async function openMove(page: Page, pilot: string): Promise<Locator> {
  await page.goto(managePath(comp, pilot));
  const main = page.getByRole("main");
  const row = main.getByRole("link", { name: new RegExp(`^${S.move}`) });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expectTarget(page, row);
  await row.click();
  await expect(page).toHaveURL(/\/pilot\/[^/]+\/move$/);
  await expect(page.getByRole("heading", { level: 1, name: S.move })).toBeVisible();
  return page.getByRole("radiogroup", { name: S.taskLabel });
}

/** The row is the target; the radio in it is a visually hidden input. */
const day = (page: Page, name: string) =>
  page.locator("label").filter({ has: page.getByRole("radio", { name }) });
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true }).first();

test("a track is refused on a day it was not flown, then moved to the one it was", async ({ page }) => {
  test.setTimeout(120_000);
  const days = await openMove(page, ADA);
  await expect(days.getByRole("radio")).toHaveCount(2);
  await expect(days).toContainText("Mon, 14 Dec 2020. Cancelled: the track is kept and not scored.");
  await expect(page.getByText("The track takes its penalty (10 points off) with it.")).toBeVisible();
  await expect(save(page)).toBeDisabled();
  await expectTarget(page, day(page, "Right day"));
  await expectNoSidewaysScroll(page);

  await day(page, "Other day").click();
  await save(page).click();
  // Under the list, in the server's words, and not in a toast.
  await expect(days).toContainText(
    "This track was flown on Sat 12 Dec 2020. Other day is Mon 14 Dec 2020."
  );
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  expect(await onFile(comp)).toContain(ADA);
  expect(await onFile(otherDay)).toEqual([]);

  await day(page, "Right day").click();
  await save(page).click();
  await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/);
  await expect(page.getByText(S.moved(ADA, "Right day"))).toBeVisible();
  // Nothing left here to move or remove, whether or not the rescore is in.
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /^Upload track/ })).toBeVisible();
  await expect(main.getByText("Landed", { exact: true })).toHaveCount(0);
  await expect(main.getByRole("link", { name: new RegExp(`^${S.move}`) })).toHaveCount(0);
  await expect(main.getByRole("button", { name: new RegExp(`^${S.remove}`) })).toHaveCount(0);

  expect(await onFile(comp)).not.toContain(ADA);
  const there = pilotIn(openClass(await readFreshScore(admin, rightDay)), ADA);
  expect(there?.penalty_points).toBe(10);
  expect(there?.total_score).toBeGreaterThan(0);
  expect(pilotIn(openClass(await readFreshScore(admin, comp)), ADA)).toBeUndefined();
  expect((await auditLines()).some((l) => l.startsWith(`Moved the track for ${ADA} from "Task 4" to "Right day"`))).toBe(true);
});

test("a day the pilot already has a track for is refused, and Cancel asks before it leaves", async ({ page }) => {
  const days = await openMove(page, BRUNO);
  await day(page, "Right day").click();
  await save(page).click();
  await expect(days).toContainText(
    `${BRUNO} already has a track on file for Right day. Remove that one first.`
  );
  expect(await onFile(comp)).toContain(BRUNO);

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(S.unsaved(BRUNO));
});

test("removing a track asks first, and takes the earlier ones with it", async ({ page }) => {
  test.setTimeout(120_000);
  // Cara's track on the right day replaced another.
  await uploadTrack(admin, rightDay, CARA, `${sampleIgc(FLYING_PILOTS[2].igc)}LTRACK 1\r\n`);
  await uploadTrack(admin, rightDay, CARA, `${sampleIgc(FLYING_PILOTS[2].igc)}LTRACK 2\r\n`);

  await page.goto(managePath(rightDay, CARA));
  const main = page.getByRole("main");
  const row = main.getByRole("button", { name: new RegExp(`^${S.remove}`) });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole("heading", { name: "Earlier tracks" })).toBeVisible();
  await expectTarget(page, row);
  await expectNoSidewaysScroll(page);

  await row.click();
  const ask = page.getByRole("alertdialog", { name: S.removeTitle(CARA) });
  await expect(ask).toContainText(removeTrackMessage({ points: 0, earlier: 1 }, false));
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(row).toBeFocused();
  expect(await onFile(rightDay)).toContain(CARA);

  await row.click();
  await ask.getByRole("button", { name: S.removeConfirm }).click();
  await expect(page.getByText(S.removed(CARA))).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(main.getByRole("heading", { name: "Earlier tracks" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: /^Upload track/ })).toBeVisible();
  // The row that was pressed is gone, and the focus is on the page's heading.
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  expect(await onFile(rightDay)).not.toContain(CARA);
  expect(pilotIn(openClass(await readFreshScore(admin, rightDay)), CARA)).toBeUndefined();
  expect(await auditLines()).toContain(`Deleted IGC for ${CARA}`);
});

test("a track that no longer counts, and one on a cancelled task, can be taken off too", async ({ page }) => {
  // Absent sets the track aside. It is still on file, and still in the way of
  // a move to this task.
  const status = await admin.put(
    `/api/comp/${comp.compId}/task/${comp.taskId}/pilot-status/${comp.pilotIds.get(CARA)}`,
    { data: { status_key: "absent", note: null } }
  );
  expect(status.ok(), await status.text()).toBeTruthy();
  const cancel = async (cancelled: boolean) => {
    const res = await admin.patch(`/api/comp/${comp.compId}/task/${comp.taskId}`, { data: { cancelled } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await cancel(true);
  try {
    await page.goto(managePath(comp, CARA));
    const main = page.getByRole("main");
    await expect(main.getByText("This task was cancelled, so nothing here is scored.")).toBeVisible({
      timeout: 30_000,
    });
    await expect(main.getByRole("link", { name: new RegExp(`^${S.move}`) })).toBeVisible();
    await main.getByRole("button", { name: new RegExp(`^${S.remove}`) }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: S.removeConfirm }).click();
    await expect(page.getByText(S.removed(CARA))).toBeVisible();
    expect(await onFile(comp)).not.toContain(CARA);
  } finally {
    await cancel(false);
  }
});
