/**
 * Copying a competition in from another GlideComp instance
 * (docs/comp-transfer.md), through the page a developer uses:
 * /dev/import-comp.
 *
 * The other instance here is this one. That is the hardest case, not the
 * easiest: the competition being read is the one being replaced, so every
 * source id the copy still needs vanishes halfway through. It is also the
 * only source the suite has.
 *
 * What this spec pins:
 * - the page asks the SOURCE who the person is, on the source's own consent
 *   page, and asks for one permission: to copy a competition;
 * - what is about to happen is shown before anything changes, including that
 *   a competition here will be replaced;
 * - afterwards the competition has the same id, its tasks, pilots and tracks
 *   have new ones, every tracklog file opens, and the task scores.
 *
 * The rules of the copy itself (which rows travel, how ids are remapped, that
 * a failure changes nothing) are competition-api's comp-export.test.ts.
 */
import { test, expect, type APIRequestContext } from "./fixtures/test";
import { E2E_ORGANISER, FRONTEND_URL } from "./fixtures/stack";
import {
  createScoredComp,
  FLYING_PILOTS,
  openClass,
  readFreshScore,
  type ScoredComp,
} from "./fixtures/scored-comp";

let admin: APIRequestContext;
let fixture: ScoredComp;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: E2E_ORGANISER });
  expect(signIn.ok(), await signIn.text()).toBeTruthy();
  fixture = await createScoredComp(admin, "import", ["Dora Nonflyer"]);
  // Hidden: the page address alone opens nothing, so the copy has to get in
  // on who the person is.
  const hide = await admin.patch(`/api/comp/${fixture.compId}`, { data: { test: true } });
  expect(hide.ok(), await hide.text()).toBeTruthy();
});

test.afterAll(async () => {
  if (fixture) {
    const res = await admin.delete(`/api/comp/${fixture.compId}`);
    expect(res.status(), `cleanup: DELETE /api/comp/${fixture.compId}`).toBe(200);
  }
  await admin?.dispose();
});

test("an organiser copies their competition in, and it replaces the one that is here", async ({ page }) => {
  test.setTimeout(120_000);

  const login = await page.request.post("/api/auth/dev-login", { data: E2E_ORGANISER });
  expect(login.ok(), await login.text()).toBe(true);
  const session = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (session) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: session[1]!, domain: "localhost", path: "/" },
    ]);
  }

  // An address without the share key, as an organiser's bookmark might be.
  // The way in: a row on the competitions list, in builds that have the page.
  await page.goto("/comp");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Import from another instance…" }).click();
  await expect(page).toHaveURL(/\/dev\/import-comp$/);
  await page.getByLabel("Competition address").fill(`${FRONTEND_URL}/comp/some-old-name-${fixture.compId}`);
  await page.getByRole("button", { name: "Load" }).first().click();

  // The source's consent page: one permission, and it says what it covers.
  await page.waitForURL(/\/oauth\/consent/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/GlideComp dev \(localhost:\d+\)/);
  const asked = page.getByRole("listitem");
  await expect(asked).toHaveText([
    "Copy everything in a competition you organise, including pilots' contact details and tracklogs",
  ]);
  await page.getByRole("button", { name: "Allow", exact: true }).click();

  // Back here, with what would be copied and nothing changed yet.
  await page.waitForURL(/\/dev\/import-comp/);
  await expect(page.getByText("This replaces a competition that is here now")).toBeVisible();
  await expect(page.getByText(/· hidden/)).toBeVisible();
  const reading = (term: string) => page.locator(`dt:text-is("${term}") + dd`);
  await expect(reading("Tasks")).toHaveText("1");
  await expect(reading("Pilots")).toHaveText(String(FLYING_PILOTS.length + 1));
  await expect(reading("Tracklogs")).toContainText(String(FLYING_PILOTS.length));
  const before = await admin.get(`/api/comp/${fixture.compId}`);
  expect(((await before.json()) as { tasks: { task_id: string }[] }).tasks.map((t) => t.task_id)).toEqual([
    fixture.taskId,
  ]);

  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: /is here$/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/1 task, 4 pilots and 3 tracklogs copied/)).toBeVisible();
  await expect(page.getByText(/did not arrive/)).toHaveCount(0);

  // Same competition id, still theirs to organise; a new task id.
  const after = await admin.get(`/api/comp/${fixture.compId}`);
  expect(after.ok(), await after.text()).toBe(true);
  const comp = (await after.json()) as { is_admin: boolean; test: boolean; tasks: { task_id: string; name: string }[] };
  expect(comp.is_admin).toBe(true);
  expect(comp.test).toBe(true);
  expect(comp.tasks.map((t) => t.name)).toEqual(["Task 4"]);
  const taskId = comp.tasks[0]!.task_id;
  expect(taskId).not.toBe(fixture.taskId);
  expect((await admin.get(`/api/comp/${fixture.compId}/task/${fixture.taskId}`)).status()).toBe(404);

  // The copied files are real: the task scores from them, every pilot who flew.
  const score = await readFreshScore(admin, { compId: fixture.compId, taskId });
  const flown = openClass(score).pilots.filter((p) => p.flown_distance > 0).map((p) => p.pilot_name);
  expect(flown.sort()).toEqual(FLYING_PILOTS.map((p) => p.name).sort());

  // The link on the page opens the copy.
  await page.getByRole("link", { name: /^Open / }).click();
  await expect(page).toHaveURL(new RegExp(`/comp/[^/]*${fixture.compId}`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("import");
});
