/**
 * Merging two entries for one pilot (issue #1048), from the pilot's page to
 * the scores: the other entry is pointed out and never chosen, nothing is live
 * until the organiser has answered, and what they chose is what is scored.
 *
 * Runs in BOTH Playwright projects (fixtures/mobile.ts): two entries side by
 * side is the hardest thing on the page to fit on a phone. What a merge does
 * to each table is competition-api's test/pilot-merge.test.ts.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import {
  createScoredComp,
  openClass,
  pilotIn,
  readFreshScore,
  registerPilot,
  spikedIgc,
  uploadTrack,
  type ScoredComp,
} from "./fixtures/scored-comp";

const TEST_USER = { name: "E2E Merge Organiser", email: "e2e-pilot-merge@test.local" };

function baseUrl(): string {
  return process.env.DEV_FRONTEND_PORT
    ? `http://localhost:${process.env.DEV_FRONTEND_PORT}`
    : "http://localhost:3000";
}

let api: APIRequestContext;
const created: string[] = [];

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: baseUrl() });
  const login = await api.post("/api/auth/dev-login", { data: TEST_USER });
  expect(login.ok(), await login.text()).toBe(true);
});

test.afterAll(async () => {
  for (const id of created) await api.delete(`/api/comp/${id}`);
  await api.dispose();
});

test.beforeEach(async ({ page }) => {
  const login = await page.request.post("/api/auth/dev-login", { data: TEST_USER });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token[1], domain: "localhost", path: "/" },
    ]);
  }
});

/** "Ada", with an email and a track, beside "Ada Adler", with another track
 * and a penalty. */
async function twoAdas(label: string): Promise<ScoredComp> {
  const comp = await createScoredComp(api, label);
  created.push(comp.compId);
  const ada = await registerPilot(api, comp.compId, "Ada");
  comp.pilotIds.set("Ada", ada);
  const edit = await api.patch(`/api/comp/${comp.compId}/pilot/${ada}`, {
    data: { registered_pilot_email: "ada@example.com" },
  });
  expect(edit.ok(), await edit.text()).toBe(true);
  await uploadTrack(api, comp, "Ada", spikedIgc());
  const penalty = await api.patch(
    `/api/comp/${comp.compId}/task/${comp.taskId}/igc/${comp.pilotIds.get("Ada Adler")}`,
    { data: { penalty_points: 50, penalty_reason: "Airspace" } }
  );
  expect(penalty.ok(), await penalty.text()).toBe(true);
  return comp;
}

/** The bar's, which is first: the foot's is drawn once there is an answer. */
const commit = (page: Page) => page.getByRole("button", { name: "Merge", exact: true }).first();
const question = (page: Page, name: RegExp | string) => page.getByRole("radiogroup", { name });

test("two entries become one, with the result the organiser chose", async ({ page }) => {
  const comp = await twoAdas("Merge");
  const ada = comp.pilotIds.get("Ada")!;
  const adler = comp.pilotIds.get("Ada Adler")!;

  // The pilot's page points the other entry out. The way in is in ⋯ too.
  await page.goto(`/comp/${comp.compId}/pilots/${ada}`);
  await expect(page.getByText("Ada Adler may be the same pilot.")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Merge with another pilot…" }).click();

  // Which other entry: the likely one first, with the reason.
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Merge");
  const likely = page.getByRole("link", { name: /^Ada Adler Similar name/ });
  await expect(likely).toBeVisible();
  await expect(page.getByRole("heading", { name: "Everyone else" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await likely.click();

  // Side by side, and nothing chosen.
  const table = page.getByRole("table", { name: "The details of the two entries" });
  await expect(table.getByRole("row", { name: /Email ada@example\.com None/ })).toBeVisible();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(commit(page)).toBeDisabled();
  await expectNoSidewaysScroll(page);
  // The step is in the URL.
  await page.reload();
  await expect(table).toBeVisible({ timeout: 20_000 });

  await question(page, "Which entry do you keep?").getByText("Ada Adler", { exact: true }).click();
  await expect(page.getByText("Filled in from Ada: email.")).toBeVisible();
  await expect(commit(page)).toBeDisabled();

  const task = question(page, /^Task 4/);
  await expect(task.getByText(/Penalty of 50 points: Airspace/)).toBeVisible();
  await task.getByText("Ada: Track", { exact: true }).click();
  await expect(
    page.getByText(/Ada Adler’s track is kept for 30 days.*Its penalty of 50 points does not move\./)
  ).toBeVisible();
  await expect(commit(page)).toBeEnabled();
  await expectNoSidewaysScroll(page);
  for (const radio of await page.getByRole("radiogroup").locator("label").all()) {
    expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  // It asks, and Cancel changes nothing.
  await commit(page).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Merge Ada into Ada Adler?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(commit(page)).toBeEnabled();
  await commit(page).click();
  await dialog.getByRole("button", { name: "Merge" }).click();

  // The list, with one Ada on it.
  await expect(page.getByText("Merged Ada into Ada Adler")).toBeVisible();
  const list = page.getByRole("grid", { name: "Pilots" });
  await expect(list.getByRole("row", { name: /^Ada/ })).toHaveCount(1);

  // Scored once, from Ada's track, without the other one's penalty.
  const cls = openClass(await readFreshScore(api, comp));
  expect(cls.pilots).toHaveLength(3);
  expect(pilotIn(cls, "Ada Adler")).toMatchObject({ comp_pilot_id: adler, penalty_points: 0 });

  // The track not chosen is where the page said it would be.
  await page.goto(`/comp/${comp.compId}/task/${comp.taskId}/pilot/${adler}/manage`);
  await expect(page.getByRole("heading", { name: "Earlier tracks" })).toBeVisible({
    timeout: 20_000,
  });

  const log = await api.get(`/api/comp/${comp.compId}/audit`);
  expect(await log.text()).toContain('Merged the entry \\"Ada\\" into \\"Ada Adler\\"');
});

test("an entry that changed since the page was loaded is not merged", async ({ page }) => {
  const comp = await twoAdas("Merge changed");
  const ada = comp.pilotIds.get("Ada")!;
  const adler = comp.pilotIds.get("Ada Adler")!;
  await page.goto(`/comp/${comp.compId}/pilots/${ada}/merge?with=${adler}`);
  await question(page, "Which entry do you keep?").getByText("Ada", { exact: true }).click();
  await question(page, /^Task 4/).getByText("Ada: Track", { exact: true }).click();

  const status = await api.put(
    `/api/comp/${comp.compId}/task/${comp.taskId}/pilot-status/${adler}`,
    { data: { status_key: "dnf", note: null } }
  );
  expect(status.ok(), await status.text()).toBe(true);

  await commit(page).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Merge" }).click();
  const banner = page.locator("[data-form-error]");
  await expect(banner).toContainText("has changed since you opened this page. Nothing was merged.");
  await expect(banner).toBeFocused();
  const roster = (await (await api.get(`/api/comp/${comp.compId}/pilot`)).json()) as {
    pilots: unknown[];
  };
  expect(roster.pilots).toHaveLength(4);
});
