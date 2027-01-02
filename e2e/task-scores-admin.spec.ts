/**
 * Where a refusal lands on the task's management tools (#808): the manage
 * grid's per-row actions, and the manual-flight page it links to.
 *
 * Each of them used to report a failed save as a toast — gone in seconds,
 * tied to nothing, and easy for a screen reader to miss. Now:
 *
 *  - The manual-flight page is a kit form (rac/form.tsx): a missing landing
 *    point lands under its Latitude and Longitude, and a server refusal naming
 *    `landing_lat` under Latitude, which is focused.
 *  - An action on the pilot's page (the status select, Upload track, Restore
 *    track) has no field to put a refusal under, so it goes in the kit's
 *    fixed place beside the controls, and takes focus. The actions were
 *    buttons in every row of the list until #860; a row now opens that page.
 *
 * What the kit itself does (one submit at a time, an edit clearing its error,
 * the words for a dropped connection) is e2e/forms.spec.ts's. This file only
 * holds these surfaces to it. It runs on a phone as well, because a task is
 * run from a hill.
 *
 * Nothing here is allowed to reach the scores: the refusals are made either
 * before anything is sent, or by intercepting the request, and each test ends
 * by checking the server holds nothing new.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { readFile } from "fs/promises";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { coordsFields, fillCoords } from "./fixtures/coords";
import {
  createScoredComp,
  FLYING_PILOTS,
  readFreshScore,
  sampleIgc,
  type ScoredComp,
} from "./fixtures/scored-comp";
import { readZip } from "../web/frontend/src/results-record/read-pdf";
import { barAction, barActionLabels } from "./fixtures/waypoints";

const BASE_URL = FRONTEND_URL;

/** A pilot with no tracklog, so every row action and the manual flight apply. */
const PILOT = "Nina NoTrack";

/** A landing point on the third leg — inside the route, short of goal. */
const LANDING = "-36.2212878474, 147.729549408";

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
let fixture: ScoredComp;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  admin = await playwright.request.newContext({ baseURL: BASE_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(signIn.ok(), "super admin dev-login").toBeTruthy();
  fixture = await createScoredComp(admin, "task admin refusals", [PILOT]);
});

test.afterAll(async () => {
  if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
  await admin.dispose();
});

test.beforeEach(async ({ page }) => {
  await devLogin(page);
});

/** The pilot's row in the manage list, once the admin check has mounted it. */
async function managedRow(page: Page) {
  await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);
  const grid = page.getByRole("grid", { name: /^Manage pilots & tracks/ });
  const row = grid.getByRole("row").filter({ hasText: PILOT });
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

/**
 * The pilot's own page for this task, opened from their row (#860): every
 * action on the pilot is here, and none is in the list. Returns the page's
 * content, where the tests used to hold the row.
 */
async function managedPilot(page: Page) {
  const row = await managedRow(page);
  await row.click();
  await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: `Status for ${PILOT}` })).toBeVisible({
    timeout: 30_000,
  });
  return main;
}

const pilotId = () => fixture.pilotIds.get(PILOT)!;

test("the manage list never scrolls sideways, and Add manual flight is in reach", async ({
  page,
}) => {
  // It was a six-column table, and on an iPhone the status select, Upload
  // track and Add manual flight were all off to the right of a sideways
  // scroll: the owner could not find how to add a manual flight. It is a list
  // of pilots now, at every width.
  const row = await managedRow(page);
  const section = page
    .getByRole("heading", { name: "Manage pilots & tracks", exact: true })
    .locator("..");

  await expectNoSidewaysScroll(page);
  const own = await section.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(own.scrollWidth, "the section must not scroll sideways").toBeLessThanOrEqual(
    own.clientWidth
  );
  // …nor anything inside it: the table scrolled inside a box of its own, which
  // a check on the page and the section alone would not see.
  const scrollers = await section.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>("*")]
      .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX))
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className)
  );
  expect(scrollers, "nothing in the section may scroll sideways").toEqual([]);

  // The row is the pilot's facts and nothing else: no button, no link, and
  // the whole row is the target. It opens the pilot's page for this task.
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(row.getByRole("link")).toHaveCount(0);
  const rowBox = await row.boundingBox();
  expect(rowBox!.height, "the row's height").toBeGreaterThanOrEqual(44);
  expect(rowBox!.height, "the row is two lines, not a card of buttons").toBeLessThan(110);
  await row.click();
  await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: PILOT })).toBeVisible();
  await expectNoSidewaysScroll(page);
  const pilot = page.getByRole("main");

  // In reach: inside the screen's width before anything is scrolled, then on
  // screen once scrolled to (down only), and a thumb-sized target.
  const add = pilot.getByRole("link", { name: "Add manual flight" });
  const before = await add.boundingBox();
  expect(before!.x).toBeGreaterThanOrEqual(0);
  expect(before!.x + before!.width).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth)
  );
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  const box = await add.boundingBox();
  expect(box!.height, "Add manual flight height").toBeGreaterThanOrEqual(44);
  for (const name of [`Status for ${PILOT}`, "Upload track"]) {
    const b = await pilot.getByRole("button", { name }).boundingBox();
    expect(b!.height, `${name} height`).toBeGreaterThanOrEqual(44);
  }

  await add.click();
  await expect(page.getByRole("heading", { name: "Manual flight" })).toBeVisible({
    timeout: 20_000,
  });
});

test("an action's refusal shows on the pilot's page, never in a toast", async ({
  page,
}) => {
  const row = await managedPilot(page);

  // Refused before anything is sent: the file is not a tracklog. The picker
  // only offers .igc, but a file can still be dropped or renamed past it.
  await row.locator('input[type="file"]').setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a tracklog"),
  });
  const refusal = row.getByRole("alert");
  await expect(refusal).toHaveText("That is not an IGC file.");
  await expect(refusal).toBeFocused();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

  // Refused by the server: its words, in the same place, and the select still
  // shows the status that is actually stored.
  const refusedWith = "Only admins or the pilot themselves can set status in this competition";
  await page.route(/\/pilot-status\//, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 403, json: { error: refusedWith } })
      : route.continue()
  );
  const status = row.getByRole("button", { name: `Status for ${PILOT}` });
  await status.click();
  await page.getByRole("option", { name: "Did Not Fly" }).click();
  await expect(refusal).toHaveText(refusedWith);
  // Answered faster than the status menu takes to close, which is the case
  // that used to hand focus back to the menu's trigger (rac/form.tsx).
  await expect(refusal).toBeFocused();
  await expect(refusal).toBeInViewport();
  await expect(status).toContainText("Present");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

  const statuses = await admin.get(
    `/api/comp/${fixture.compId}/task/${fixture.taskId}/pilot-status`
  );
  const { statuses: stored } = (await statuses.json()) as {
    statuses: Array<{ comp_pilot_id: string }>;
  };
  expect(stored.some((s) => s.comp_pilot_id === pilotId())).toBe(false);
});

test("manual flight: a missing or refused landing point is said under the field", async ({
  page,
}) => {
  const row = await managedPilot(page);
  await row.getByRole("link", { name: "Add manual flight" }).click();
  await expect(page.getByRole("heading", { name: "Manual flight" })).toBeVisible({
    timeout: 20_000,
  });

  let sent = 0;
  await page.route(/\/manual-flight\//, (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    sent++;
    // The shape the server's validator answers with (validators.ts), naming
    // one half of the pair the page types as one field.
    return route.fulfill({
      status: 400,
      json: {
        error: "landing_lat: Too big: expected number to be <=90",
        field: "landing_lat",
      },
    });
  });

  const { lat: landing, lon: landingLon } = coordsFields(page, "Landing point");
  const record = page.getByRole("button", { name: "Save", exact: true }).first();

  // Save is in the bar, with Cancel opposite, and live only once
  // there is a landing point (issue #863): nothing typed, nothing to send.
  await expect(record).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  expect(sent).toBe(0);

  // The server's refusal of landing_lat lands under Latitude, without its
  // "landing_lat: " prefix.
  await fillCoords(page, LANDING, "Landing point");
  await expect(record).toBeEnabled();
  await expect(landing).not.toHaveAttribute("aria-invalid", "true");
  await expect(landingLon).not.toHaveAttribute("aria-invalid", "true");
  await record.click();
  await expect(page.getByText("Too big: expected number to be <=90")).toBeVisible();
  await expect(landing).toHaveAttribute("aria-invalid", "true");
  await expect(landing).toBeFocused();
  await expect(landing).toBeInViewport();
  expect(sent).toBe(1);
  // Still on the page, with what was typed kept.
  await expect(page.getByRole("heading", { name: "Manual flight" })).toBeVisible();
  await expect(landing).toHaveValue("-36.2212878474");
  await expect(landingLon).toHaveValue("147.729549408");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

  const flights = await admin.get(
    `/api/comp/${fixture.compId}/task/${fixture.taskId}/manual-flight`
  );
  const { manual_flights } = (await flights.json()) as { manual_flights: unknown[] };
  expect(manual_flights).toHaveLength(0);
});

test("Tracks (ZIP) saves every scored track, or says which one it could not get", async ({
  page,
  browser,
}) => {
  await readFreshScore(admin, fixture);
  await managedRow(page);

  const saved = page.waitForEvent("download");
  await barAction(page, "Tracks (ZIP)");
  const download = await saved;
  expect(download.suggestedFilename()).toMatch(/-task-4-2020-12-12-tracks\.zip$/);
  // One folder, each pilot's file under their name, byte for byte.
  const files = readZip(new Uint8Array(await readFile(await download.path())));
  const folder = download.suggestedFilename().replace(/\.zip$/, "");
  expect([...files.keys()].sort()).toEqual(FLYING_PILOTS.map((p) => `${folder}/${p.name}.igc`));
  for (const p of FLYING_PILOTS) {
    expect(files.get(`${folder}/${p.name}.igc`), p.name).toBe(sampleIgc(p.igc));
  }
  // The page has a notice of its own on a 2020 task, so look for the refusal.
  const refusal = page.getByRole("alert").filter({ hasText: "track" }).filter({ hasText: "saved" });
  await expect(refusal).toHaveCount(0);

  // One track that will not come: no file, and the pilot's name.
  let downloads = 0;
  page.on("download", () => downloads++);
  const [missing] = FLYING_PILOTS;
  await page.route(`**/igc/${fixture.pilotIds.get(missing.name)}/download`, (route) =>
    route.fulfill({ status: 404, json: { error: "File not found in storage" } })
  );
  await barAction(page, "Tracks (ZIP)");
  await expect(refusal).toHaveText(
    `${missing.name}'s track could not be downloaded, so no file was saved. Try again.`
  );
  await expect(refusal).toBeFocused();
  expect(downloads).toBe(0);

  // The organisers' tool: a visitor's menu does not have it.
  const visitor = await browser.newPage();
  await visitor.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);
  await expect(visitor.getByRole("heading", { level: 1, name: "Task 4" })).toBeVisible();
  expect(await barActionLabels(visitor)).not.toContain("Tracks (ZIP)");
  await visitor.close();
});
