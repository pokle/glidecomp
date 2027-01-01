/**
 * The routed task editors (issue #637) — the second half of the conversion
 * `comp-settings-pages.spec.ts` covers the first half of. What used to be the
 * Task Settings dialog, the weather-notes dialog and the route-editor dialog
 * are now three SIBLING routes under the task: `/settings`, `/weather` and
 * `/route`. Each is reached from the part of the task page it edits, which is
 * why none nests under another.
 *
 * What this spec pins:
 * - the flat settings form and its Danger-zone foot — the shape that
 *   deliberately differs from the competition's grouped index, and which
 *   carries no nav rows for the sibling editors;
 * - that a save PATCHes ONLY the task's own fields;
 * - the pickers that came in with it: an in-flow calendar with no "Open
 *   calendar" trigger, and pilot classes as full-width rows rather than a
 *   16px checkbox beside a label;
 * - the weather-notes round trip, and that the task page links to it rather
 *   than opening a dialog;
 * - the route editor as a real route, with its unsaved-changes guard, and
 *   its actions in the page's bar (issue #863): Save live only while the
 *   draft differs, the rest under ⋯, Reorder as a mode of the bar, and the
 *   map at full size on a page of its own, showing the same map; on a phone
 *   the map floats in a window (components/FloatingWindow.tsx);
 * - the route editor's own pages (#812) — a turnpoint, Quick entry, Load
 *   from XContest, Add waypoint, each a sheet or a dialog until then — over
 *   one draft of the route that survives going between them, Back and a
 *   reload;
 * - start and goal settings on the SSS / last-turnpoint pages (as well as
 *   the page disclosures);
 * - non-admin fallback, and that a made-up editor segment is a dead URL;
 * - the whole journey with no horizontal overflow, which is the point of the
 *   restructure.
 *
 * Runs against its own comp with a dedicated fixture admin (named through
 * e2eCompName so the pre-run sweep can catch strays), so nothing here touches
 * the seeded sample comp other specs read.
 *
 * In the `mobile` project too (e2e/fixtures/mobile.ts), for the reason the
 * comp settings spec gives: these pages were built mobile-first, so a
 * desktop-only pass would exercise them at the one width they were not
 * designed for.
 */
import { test, expect, PHONE_ONLY, type Locator, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { installMapbox } from "./fixtures/mapbox";
import { e2eCompName } from "./fixtures/stack";
import { coordsFields, fillCoords, pasteInto } from "./fixtures/coords";

const ADMIN_USER = {
  name: "Task Settings Fixture",
  email: "task-settings@test.local",
};
const VISITOR_USER = {
  name: "Task Settings Visitor",
  email: "task-settings-visitor@test.local",
};
const COMP_NAME = e2eCompName("Task Settings Pages");
const TASK_NAME = "Day 1 Ridge Run";

let compId: string;
let taskId: string;

function baseUrl(): string {
  return process.env.DEV_FRONTEND_PORT
    ? `http://localhost:${process.env.DEV_FRONTEND_PORT}`
    : "http://localhost:3000";
}

async function devLogin(page: Page, user: { name: string; email: string }) {
  const login = await page.request.post("/api/auth/dev-login", { data: user });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login
    .headers()
    ["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (token) {
    await page.context().addCookies([
      {
        name: "better-auth.session_token",
        value: token[1],
        domain: "localhost",
        path: "/",
      },
    ]);
  }
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: baseUrl() });
  const login = await api.post("/api/auth/dev-login", { data: ADMIN_USER });
  expect(login.ok(), await login.text()).toBe(true);

  const created = await api.post("/api/comp", {
    data: {
      name: COMP_NAME,
      category: "hg",
      // Two classes, so the CheckList has something to be a list OF.
      pilot_classes: ["open", "sport"],
      // Public, so the visitor test reaches the admin-only notice rather than
      // a hidden comp's 404.
      test: false,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  compId = ((await created.json()) as { comp_id: string }).comp_id;

  const task = await api.post(`/api/comp/${compId}/task`, {
    data: {
      name: TASK_NAME,
      task_date: new Date().toISOString().slice(0, 10),
      pilot_classes: ["open", "sport"],
    },
  });
  expect(task.ok(), await task.text()).toBe(true);
  taskId = ((await task.json()) as { task_id: string }).task_id;
  await api.dispose();
});

test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: baseUrl() });
  await api.post("/api/auth/dev-login", { data: ADMIN_USER });
  if (compId) await api.delete(`/api/comp/${compId}`);
  await api.dispose();
});

test("a visitor is sent to the task, and a made-up editor 404s", async ({
  page,
}) => {
  // Before any admin test reshapes the task: a signed-in non-admin reaching
  // the URL is sent to the task page, where the task is to read.
  await devLogin(page, VISITOR_USER);
  await page.goto(`/comp/${compId}/task/${taskId}/settings`);
  await expect(page.getByText("That page is for the competition’s organisers.")).toBeVisible({ timeout: 20_000 });
  await expect(page).not.toHaveURL(/\/settings/);
  // The route editor's pages send them the same way.
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  await expect(page).not.toHaveURL(/\/route/, { timeout: 20_000 });

  // Settings is flat — it has no sub-pages — so anything below it is a dead
  // URL, not an empty page.
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/task/${taskId}/settings/nonsense`);
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible();
});

test("the settings page is one flat form, and saving PATCHes only the task", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/task/${taskId}/settings`);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true })
  ).toBeVisible();

  const main = page.getByRole("main");

  // FLAT, not an index: the fields are on this page, not behind group rows.
  await expect(page.getByLabel("Name")).toHaveValue(TASK_NAME);

  // The date's calendar is ON THE PAGE, not behind a trigger — the settings-
  // page picker (#638). The lazy picker chunk has to arrive first, hence the
  // generous timeout.
  await expect(main.getByRole("gridcell").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Open calendar" })).toHaveCount(0);

  // Pilot classes are full-width rows (CheckList), so each is a real checkbox
  // in a group and the whole ROW is the target. Measure the row, not the
  // input: RAC hides the real checkbox under a styled span and wraps both in
  // the label that is the row (rac gotcha #13), so the input's own box is
  // 13px and says nothing about what a thumb can hit.
  const sport = page.getByRole("checkbox", { name: "sport" });
  await expect(sport).toBeChecked();
  const sportRow = page.locator("label").filter({ hasText: /^sport$/ });
  const sportBox = await sportRow.boundingBox();
  expect(sportBox, "the sport class row has a bounding box").not.toBeNull();
  expect(sportBox!.height).toBeGreaterThanOrEqual(44);

  // The destructive action is a row at the foot of the page — it is an
  // action, not a setting — and Save is in the bar, live only once
  // something has changed (issue #863).
  await expect(page.getByRole("button", { name: "Delete task" })).toBeVisible();
  const save = page.getByRole("button", { name: "Save" }).first();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();

  // And NOTHING here links to the sibling editors. They are reached from the
  // sections of the task page they edit; listing them again would duplicate
  // those entry points and frame content as settings.
  await expect(main.getByRole("link", { name: /^Route/ })).toHaveCount(0);
  await expect(main.getByRole("link", { name: /^Weather notes/ })).toHaveCount(0);

  // Change one thing and save. Click the ROW, for the same reason.
  await sportRow.click();
  await expect(sport).not.toBeChecked();
  await expect(save).toBeEnabled();

  const [patch] = await Promise.all([
    page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/task/${taskId}`)
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  // ONLY the task's own fields travel. The server diffs per field for its
  // audit sentences and score bumps, so a page sending anything else would
  // quietly widen every save.
  const body = patch.postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual([
    "name",
    "pilot_classes",
    "practice",
    "stop_announcement_time",
    "submissions_closed",
    "task_date",
  ]);
  expect(body.pilot_classes).toEqual(["open"]);

  // A successful save lands back on the task, which is what the admin was
  // looking at.
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();
});

test("a stop time typed at full speed keeps every key", async ({ page }) => {
  // The stop time is the page's first change here, which is the case that
  // broke: the moment the time was first complete, focus jumped from the
  // minute to the task date's calendar (RAC hands a DatePicker's calendar
  // `autoFocus`, meant for the dropdown), and the next key was lost — "1530"
  // saved 15:03. Nothing is saved; leaving the page discards the edit.
  await devLogin(page, ADMIN_USER);
  // A task of its own, on a day well in the past: the calendar opens on that
  // month, which is the case that lost the key (a task dated today did not).
  const created = await page.request.post(`/api/comp/${compId}/task`, {
    data: { name: "Stop Time Typing", task_date: "2020-12-12", pilot_classes: ["open"] },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const stopTaskId = ((await created.json()) as { task_id: string }).task_id;
  await page.goto(`/comp/${compId}/task/${stopTaskId}/settings`);
  await expect(page.getByRole("button", { name: "Delete task" })).toBeVisible({
    timeout: 20_000,
  });
  const stop = page.getByRole("group", { name: /^Task stop/ });
  const hour = stop.getByRole("spinbutton", { name: /^hour/i });
  const minute = stop.getByRole("spinbutton", { name: /^minute/i });
  await expect(hour).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();

  await hour.click();
  await page.keyboard.type("1530");
  await expect(hour).toHaveText("15");
  await expect(minute).toHaveText("30");
  // Focus stayed in the stop field, not on a day of the calendar.
  await expect(page.getByRole("gridcell").locator(":focus")).toHaveCount(0);

  const removed = await page.request.delete(`/api/comp/${compId}/task/${stopTaskId}`);
  expect(removed.ok(), await removed.text()).toBe(true);
});

test("weather notes are their own page, which the task page links to", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/task/${taskId}`);

  // "Add notes" is a row of the task page's ⋯ menu (issue #863), and a link
  // to the notes' own page: the Weather section itself is for reading.
  await expect(organiserRow(page, /^(Add|Edit) notes$/)).toHaveCount(1, { timeout: 20_000 });
  await barAction(page, /^(Add|Edit) notes$/);

  await expect(
    page.getByRole("heading", { name: "Weather notes", exact: true })
  ).toBeVisible();
  await expect(page).toHaveURL(/\/weather$/);

  // Save is in the bar, and live only once the notes have changed.
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();
  const notes = "Inversion broke about 12:30.";
  await page.getByLabel("What did the day do?").fill(notes);

  const [patch] = await Promise.all([
    page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/task/${taskId}`)
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  // Notes are not a scoring input; the save carries nothing else with it.
  expect(Object.keys(patch.postDataJSON() as Record<string, unknown>)).toEqual([
    "weather_notes",
  ]);

  // Saving returns to the task page, where the notes are read.
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();
  await expect(page.getByText(notes)).toBeVisible();
});

test("Clone task adds the next day's task, without the day's notes, and opens it", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  const original = (await (
    await page.request.get(`/api/comp/${compId}/task/${taskId}`)
  ).json()) as { task_date: string };
  await page.goto(`/comp/${compId}/task/${taskId}`);

  // An organiser's row of ⋯, beside the task's other tools.
  await expect(organiserRow(page, /^(Add|Edit) notes$/)).toHaveCount(1, { timeout: 20_000 });
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith(`/task/${taskId}/clone`)
    ),
    barAction(page, "Clone task"),
  ]);
  expect(response.status()).toBe(201);
  const made = (await response.json()) as { task_id: string; name: string; task_date: string };

  // "Day 1 Ridge Run" → "Day 2 Ridge Run", one day later.
  expect(made.name).toBe("Day 2 Ridge Run");
  const next = new Date(`${original.task_date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  expect(made.task_date).toBe(next.toISOString().slice(0, 10));

  // The clone opens, and the weather notes stayed with the day they are about.
  await expect(page.getByRole("heading", { name: made.name })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/task/[^/?#]*${made.task_id}`));
  await expect(page.getByText("Inversion broke about 12:30.")).toHaveCount(0);

  // Pushed, not replaced: Back is the task it was cloned from.
  await page.goBack();
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();

  const removed = await page.request.delete(`/api/comp/${compId}/task/${made.task_id}`);
  expect(removed.ok()).toBe(true);
});

test("the route editor is a route, and guards unsaved work", async ({ page }) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/task/${taskId}`);

  // "Edit route" is a row of the task page's ⋯ menu (issue #863): a link to
  // the editor's own URL. The Route section itself has no button.
  await expect(organiserRow(page, /^(Create|Edit) route$/)).toHaveCount(1, { timeout: 20_000 });
  await barAction(page, /^(Create|Edit) route$/);
  await expect(page).toHaveURL(/\/route$/);
  await expect(
    page.getByRole("heading", { name: "Route", exact: true })
  ).toBeVisible();
  // Not a dialog: nothing here traps focus or dims the page behind it.
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The Start panel is a Disclosure, collapsed by default — the defaults suit
  // most competitions and the header badge reads the live config back, so
  // this expand is the product's design, not a workaround.
  await page.getByRole("button", { name: /^Start Speed Section \(SSS\)/ }).click();

  // Start type is a list in flow (#638): both options are readable at once,
  // which is the point when each carries its own explanation. A radio, not a
  // combobox — ChoiceList keeps RAC's RadioGroup semantics underneath.
  await expect(page.getByRole("radio", { name: /^Race to goal/ })).toBeVisible();

  // Dirty the editor, then try to leave by a link: the task, in the title's
  // menu. (Not the bar's Back: the task page opened this one, so Back is the
  // browser's Back, which keeps the draft and asks nothing.) Click the option's
  // TEXT, not the radio: ChoiceList paints the row with spans over a hidden
  // input, so the input's own box is covered (rac gotcha #13, the same reason
  // comp-settings-pages.spec.ts clicks labels).
  await page
    .getByText("Elapsed time — timed from each pilot's crossing")
    .click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Route: go to another page" }).click();
  await page.getByRole("menuitem", { name: TASK_NAME, exact: true }).click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Discard route changes?")).toBeVisible();
  await dialog.getByRole("button", { name: /Discard/ }).click();
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();
});

test("the whole journey fits a phone: no horizontal overflow", { tag: PHONE_ONLY }, async ({
  page,
}) => {
  // The viewport comes from the `mobile` project (issue #643), which also
  // brings touch, a mobile user agent and `(pointer: coarse)`. The other tests
  // in this file run in both projects, so the pages are driven at a phone
  // width regardless; what is left here is the assertion that only means
  // something there.
  await devLogin(page, ADMIN_USER);

  await page.goto(`/comp/${compId}/task/${taskId}/settings`);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true })
  ).toBeVisible();
  // Wait for the lazy calendar, which is the widest thing on the page and so
  // the one most able to push it sideways.
  await expect(page.getByRole("main").getByRole("gridcell").first()).toBeVisible({
    timeout: 15_000,
  });
  await expectNoSidewaysScroll(page, "task settings");

  // The Danger-zone row is comfortably tappable.
  const deleteRow = page.getByRole("button", { name: "Delete task" });
  const rowBox = await deleteRow.boundingBox();
  expect(rowBox).not.toBeNull();
  expect(rowBox!.height).toBeGreaterThanOrEqual(44);

  // The route editor: the widest surface in the app, and the one that used to
  // be a 100dvh modal. Reached from "Edit route" in the task page's ⋯ menu,
  // which is the only way in.
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  await expect(
    page.getByRole("heading", { name: "Route", exact: true })
  ).toBeVisible();
  await expectNoSidewaysScroll(page, "the route editor");

  // Its Save is in the page's bar (issue #863), which is sticky to the top of
  // the page — sticky in the page's flow, never fixed (the overlays rule) —
  // so it is in reach however far down the page has been scrolled. Nothing
  // is stuck to the bottom of the screen any more.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const save = page.getByRole("button", { name: "Save" }).first();
  const saveBox = await save.boundingBox();
  const viewport = page.viewportSize()!;
  expect(saveBox, "the route editor's Save has a bounding box").not.toBeNull();
  expect(saveBox!.y).toBeGreaterThanOrEqual(0);
  expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(viewport.height / 2);
  expect(
    await save.evaluate((el) => getComputedStyle(el.closest("header")!).position)
  ).toBe("sticky");
  await page.evaluate(() => window.scrollTo(0, 0));

  // The map at full size (#863): the bar, then the map, on a page that does
  // not scroll at all.
  await page.goto(`/comp/${compId}/task/${taskId}/route/map`);
  await expect(page.getByRole("heading", { level: 1, name: "Route map" })).toBeVisible();
  await expectNoSidewaysScroll(page, "the route map");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight <= document.documentElement.clientHeight
    ),
    "the route map's page does not scroll"
  ).toBe(true);

  // The route editor's other pages (#812), where they were a full-screen
  // sheet and a dialog: each a page that fits the phone.
  await page.goto(`/comp/${compId}/task/${taskId}/route/xcontest`);
  await expect(
    page.getByRole("heading", { name: "Load from XContest", exact: true })
  ).toBeVisible();
  await expectNoSidewaysScroll(page, "Load from XContest");
  await page.goto(`/comp/${compId}/task/${taskId}/route/add-waypoint?at=-36.9,148.1`);
  await expect(page.getByRole("heading", { name: "Add waypoint", exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page, "Add waypoint");
});

/**
 * The route without the syntax (#661), and since #812 without overlays.
 *
 * The pieces that replaced the read-only listing plus a text field: rows that
 * open a turnpoint's own PAGE (/route/:n — a full-screen sheet until #812), a
 * Reorder MODE carrying Move up / Move down (no drag — see RAC gotcha #4), and
 * Quick entry, Load from XContest and Add waypoint as pages of their own.
 * They all edit one DRAFT of the route, kept in the tab's storage
 * (comp/route-draft.ts), so going to one and back — by Done or by Back — and
 * reloading all find the route as it was left.
 *
 * URLs are compared by the ids in them: the pages rewrite themselves to the
 * canonical slug form once the names arrive.
 */
const ROUTE_WAYPOINTS = [
  { code: "ALPHA", name: "Alpha Hill", latitude: -36.5, longitude: 147.8, altitude: 900, radius: 400 },
  { code: "BRAVO", name: "Bravo Gap", latitude: -36.6, longitude: 147.9, altitude: 800, radius: 400 },
  { code: "CHARL", name: "Charlie Field", latitude: -36.7, longitude: 148.0, altitude: 700, radius: 400 },
];

/** A three-turnpoint route on the fixture task, straight through the API. */
async function seedRoute(page: Page, opts?: { withSpeedSection?: boolean }) {
  const wp = await page.request.put(`/api/comp/${compId}/waypoints`, {
    data: { waypoints: ROUTE_WAYPOINTS },
  });
  expect(wp.ok(), await wp.text()).toBe(true);

  const patch = await page.request.patch(`/api/comp/${compId}/task/${taskId}`, {
    data: {
      xctsk: {
        taskType: "CLASSIC",
        version: 1,
        turnpoints: ROUTE_WAYPOINTS.map((w, i) => ({
          ...(i === 0 ? { type: "TAKEOFF" as const } : {}),
          ...(opts?.withSpeedSection && i === 1 ? { type: "SSS" as const } : {}),
          radius: 400,
          waypoint: {
            name: w.code,
            description: w.name,
            lat: w.latitude,
            lon: w.longitude,
            altSmoothed: w.altitude,
          },
        })),
        ...(opts?.withSpeedSection
          ? {
              sss: { type: "RACE" as const, direction: "EXIT" as const },
              goal: { type: "CYLINDER" as const },
            }
          : {}),
      },
    },
  });
  expect(patch.ok(), await patch.text()).toBe(true);
}

/** Every turnpoint row's text, in route order. */
async function routeRows(page: Page): Promise<string[]> {
  const rows = page.getByRole("grid", { name: /^Turnpoints/ }).getByRole("row");
  await expect(rows.first()).toBeVisible();
  return (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
}

/**
 * The turnpoint codes, in route order: each row's first word that is not its
 * role, its Exit badge or (while reordering) its position.
 */
async function routeCodes(page: Page): Promise<string[]> {
  return (await routeRows(page)).map(
    (t) => t.split(" ").find((w) => !/^(TAKEOFF|SSS|ESS|GOAL|Exit|\d+\.)$/.test(w)) ?? ""
  );
}

/**
 * Press a row of the bar's ⋯ menu (issue #863: every action is in the bar).
 * `behind` names the row it sits behind, for the rare ones in a second menu.
 */
async function barAction(page: Page, name: string | RegExp, behind?: string) {
  // "New waypoint from the map" is a button of the bar itself, beside ⋯.
  const direct = page.locator("header").first().getByRole("button", { name, exact: true });
  const more = page.getByRole("button", { name: "More actions" });
  // Wait for the bar before asking which it has: a page that has only just
  // been opened has neither yet.
  await direct.or(more).first().waitFor();
  if (!behind && (await direct.count()) > 0) {
    await direct.first().click();
    return;
  }
  await more.click();
  if (behind) await page.getByRole("menuitem", { name: behind, exact: true }).click();
  await page.getByRole("menuitem", { name }).click();
}

/**
 * An organiser's row of the task page's ⋯ menu, as the bar leaves it in the
 * markup with the menu closed: a real link in its "Page actions" list. The
 * organiser's rows arrive once the session has resolved, so a test waits for
 * this before it opens the menu.
 */
function organiserRow(page: Page, name: RegExp) {
  return page.getByRole("navigation", { name: "Page actions" }).getByRole("link", { name });
}

/** Throw the route's draft away: "Discard changes" in ⋯, then the question. */
async function discardRouteChanges(page: Page) {
  await barAction(page, "Discard changes");
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

/**
 * Open a turnpoint's page from its row. Scrolled into view first: on a phone
 * the page's sticky bar can sit over the row a click is aimed at.
 */
async function openTurnpoint(page: Page, code: string) {
  const row = page.getByRole("row").filter({ hasText: code });
  await row.scrollIntoViewIfNeeded();
  await row.click();
}

/** The route editor's own page, whatever slug the URL has settled on. */
const ROUTE_URL = /\/route$/;

test("a turnpoint is edited on its own page, and reordered in a mode", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);
  await page.goto(`/comp/${compId}/task/${taskId}/route`);

  expect(await routeRows(page)).toHaveLength(3);

  // A row opens the turnpoint's PAGE, addressed by the draft's row id — not
  // an overlay: nothing traps focus or dims the route behind it.
  await openTurnpoint(page, "BRAVO");
  await expect(page).toHaveURL(/\/route\/2$/);
  // The turnpoint's code is the page's title.
  await expect(page.getByRole("heading", { level: 1, name: "BRAVO" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // There is no Cancel: nothing here is saved, so Done and Back both keep
  // the edits, and Delete is the only way to lose a turnpoint.
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);

  await page.getByRole("button", { name: "Set radius 2000 metres" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);
  expect(await routeRows(page)).toEqual(
    expect.arrayContaining([expect.stringContaining("r. 2 km")])
  );
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // The route is a draft in this tab's storage: a reload finds it.
  await page.reload();
  expect(await routeRows(page)).toEqual(
    expect.arrayContaining([expect.stringContaining("r. 2 km")])
  );

  // The route is dirty now, and the guard asks before a link LEAVES it — but
  // a turnpoint's page is inside the editor, so opening one asks nothing.
  await openTurnpoint(page, "CHARL");
  await expect(page).toHaveURL(/\/route\/3$/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Set radius 5000 metres" }).click();
  // Back keeps the edit as surely as Done does: it went into the draft as it
  // was made.
  await page.goBack();
  await expect(page).toHaveURL(ROUTE_URL);
  expect((await routeRows(page)).find((t) => t.includes("CHARL"))).toContain("r. 5 km");

  // Delete is on the turnpoint's page, and takes it out of the route.
  await openTurnpoint(page, "CHARL");
  await page.getByRole("button", { name: "Delete turnpoint" }).click();
  await expect(page).toHaveURL(ROUTE_URL);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO"]);
  // A link to the deleted turnpoint names nothing now, not some other row.
  await page.goto(`/comp/${compId}/task/${taskId}/route/3`);
  await expect(page.getByRole("heading", { name: "Turnpoint not found" })).toBeVisible();

  // Throwing the draft away on purpose: "Discard changes" in ⋯ asks, then
  // the saved route is back, on the same page.
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await discardRouteChanges(page);
  await expect.poll(() => routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  // With nothing changed there is nothing to save, and nothing to discard.
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeDisabled();
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Reorder turnpoints" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Discard changes" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Reorder is a MODE: at rest the rows carry no per-row chrome at all. The
  // bar names the mode, and its commit button is Done where Save was. (The
  // rows', not the page's: on a phone the map's window has "Move or hide
  // map".)
  const moveButtons = page.getByRole("grid", { name: /^Turnpoints/ }).getByRole("button", { name: /^Move / });
  await expect(moveButtons).toHaveCount(0);
  await barAction(page, "Reorder turnpoints");
  await expect(page.getByRole("heading", { level: 1, name: "Reorder" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" }).first()).toHaveCount(0);
  await page.getByRole("button", { name: "Move CHARL up" }).click();

  expect(await routeCodes(page)).toEqual(["ALPHA", "CHARL", "BRAVO"]);
  // Rows swapping places is invisible to a screen reader, so it is said.
  await expect(page.getByText("CHARL moved to 2 of 3")).toBeAttached();
  // Focus follows the turnpoint, not the position it left — otherwise a
  // second press would move whatever slid in underneath.
  await expect(page.getByRole("button", { name: "Move CHARL up" })).toBeFocused();

  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(moveButtons).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Route" })).toBeVisible();

  // A row id follows its turnpoint through the reorder: CHARL is still 3.
  await openTurnpoint(page, "CHARL");
  await expect(page).toHaveURL(/\/route\/3$/);
  await expect(page.getByRole("textbox", { name: "Code" })).toHaveValue("CHARL");
});

test("start and goal settings live on the turnpoint they belong to", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page, { withSpeedSection: true });
  await page.goto(`/comp/${compId}/task/${taskId}/route`);

  // Opening the start cylinder is how you change start type, direction and
  // gates — the page disclosure still has them, but that is not where an
  // organiser looking at the SSS row goes.
  await openTurnpoint(page, "BRAVO");
  await expect(
    page.getByRole("heading", { name: "Start Speed Section (SSS)" })
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Enter start/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Goal line/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Turnpoint", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Turnpoint (last is goal)" })).toHaveCount(0);
  await page.getByText("Enter start — cross inward").click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);
  // The Start disclosure badge reads the live config without expanding.
  await expect(page.getByText(/enter start/)).toBeVisible();

  // The last turnpoint is the goal: its page carries type and deadline.
  await openTurnpoint(page, "CHARL");
  await expect(page.getByRole("heading", { name: "Goal", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Goal line/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Enter start/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Turnpoint (last is goal)" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Goal", exact: true })).toBeChecked();
  await page.getByText("Goal line — perpendicular to the last leg").click();
  // A reload of the turnpoint's page keeps what was chosen on it.
  await page.reload();
  await expect(page.getByRole("radio", { name: /^Goal line/ })).toBeChecked();
  // And Done after the reload still lands on the route.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);

  await page.getByRole("button", { name: /^Goal$/ }).click();
  await expect(page.getByRole("radio", { name: /^Goal line/ })).toBeChecked();
});

/**
 * How far a number field's text runs past its own box, in px — 0 when every
 * character shows. Measured on the input rather than asserted from classes:
 * the box a NumberField leaves its digits depends on the width the call site
 * gives it LESS the steppers, which are 28 px with a mouse and 44 px on a
 * touch screen, so a class check passes on exactly the device that fails.
 */
async function hiddenDigits(field: Locator): Promise<number> {
  return field.evaluate((el: HTMLInputElement) => el.scrollWidth - el.clientWidth);
}

test("a turnpoint's numbers show every digit on a phone", { tag: PHONE_ONLY }, async ({
  page,
}) => {
  // Issue #803: with 44 px steppers inside a fixed w-36, a 4 km radius read
  // "4,00" — and nothing showed a digit was missing. 320 px is the reflow
  // floor (docs/interaction-guide.md 3.3), set here inside the
  // `mobile` project so the touch-sized steppers come with it.
  await page.setViewportSize({ width: 320, height: 812 });
  await devLogin(page, ADMIN_USER);
  await seedRoute(page, { withSpeedSection: true });
  await page.goto(`/comp/${compId}/task/${taskId}/route`);

  // BRAVO is the start, so its page carries the gate generator too.
  await openTurnpoint(page, "BRAVO");
  await expect(
    page.getByRole("heading", { name: "Start Speed Section (SSS)" })
  ).toBeVisible();

  // The widest radius the field takes, which its own comment promises reads
  // "50,000".
  const radius = page.getByLabel(/^Custom radius of /);
  await radius.fill("50000");
  await radius.blur();
  await expect(radius).toHaveValue("50,000");
  expect(await hiddenDigits(radius), "the radius field hides digits").toBeLessThanOrEqual(0);

  // The start-gate generator's two fields: the widest each accepts.
  for (const [name, widest] of [
    ["Number of gates", "100"],
    ["Gate interval (minutes)", "720"],
  ] as const) {
    const field = page.getByLabel(name, { exact: true });
    await field.fill(widest);
    await field.blur();
    await expect(field).toHaveValue(widest);
    expect(await hiddenDigits(field), `${name} hides digits`).toBeLessThanOrEqual(0);
  }

  await expectNoSidewaysScroll(page, "the start turnpoint's page");
});

test("a turnpoint's coordinates are two fields, and a pasted pair fills both", async ({
  page,
}) => {
  // Latitude and Longitude, so one half is edited without placing a cursor
  // inside "-36.550979, 147.890395" — while a pair copied from Google Maps
  // still goes in whole, into either field.
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  await openTurnpoint(page, "BRAVO");
  const { lat, lon } = coordsFields(page);
  await expect(lat).toHaveValue("-36.600000");
  await expect(lon).toHaveValue("147.900000");

  // Pasted into the LONGITUDE: both halves, every digit as copied.
  await pasteInto(lon, "-36.550979, 147.890395");
  await expect(lat).toHaveValue("-36.550979");
  await expect(lon).toHaveValue("147.890395");

  // Google Maps now copies a point in parentheses: still both halves.
  await pasteInto(lat, "(-36.551234,147.891234)");
  await expect(lat).toHaveValue("-36.551234");
  await expect(lon).toHaveValue("147.891234");

  // One half on its own, and the other is untouched.
  await lon.fill("147.95");
  await expect(lat).toHaveValue("-36.551234");

  // A pair TYPED into one field stays there while it is typed — splitting
  // at "-36.7, 148" would send the rest of 148.05 into the latitude — and
  // is split when the field is left.
  await lat.fill("");
  await lat.pressSequentially("-36.7, 148.05");
  await expect(lat).toHaveValue("-36.7, 148.05");
  await lat.blur();
  await expect(lat).toHaveValue("-36.7");
  await expect(lon).toHaveValue("148.05");

  // A malformed half is flagged under that half as it is typed.
  await lon.fill("200");
  await expect(page.getByText("Enter a longitude between -180 and 180.")).toBeVisible();
  await lon.fill("148.05");
  await expect(page.getByText("Enter a longitude between -180 and 180.")).toHaveCount(0);

  // Done keeps it: the route shows the point where the pair put it.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);
  await openTurnpoint(page, "BRAVO");
  await expect(coordsFields(page).lat).toHaveValue("-36.7");
  await expect(coordsFields(page).lon).toHaveValue("148.05");
});

test("adding a turnpoint infers Takeoff, Start, then Goal after a Goal", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page, { withSpeedSection: true });
  await page.goto(`/comp/${compId}/task/${taskId}/route`);

  // Seeded last (CHARL) is untyped in the file, so the UI loads it as Goal.
  // Add turnpoint opens a page for the new one, under a row id of its own.
  await page.getByRole("button", { name: "Add turnpoint" }).click();
  await expect(page).toHaveURL(/\/route\/4$/);
  // Its title until it has a code of its own.
  await expect(page.getByRole("heading", { level: 1, name: "New turnpoint" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Goal", exact: true })).toBeChecked();
  await page.getByRole("textbox", { name: "Code" }).fill("DELTA");
  await fillCoords(page, "-36.8, 148.1");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);

  // The new last is Goal; the previous Goal is an ordinary Turnpoint.
  await openTurnpoint(page, "CHARL");
  await expect(page.getByRole("radio", { name: "Turnpoint", exact: true })).toBeChecked();
  await expect(page.getByRole("heading", { name: "Goal", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();

  await openTurnpoint(page, "DELTA");
  await expect(page.getByRole("radio", { name: "Goal", exact: true })).toBeChecked();
  await expect(page.getByRole("heading", { name: "Goal", exact: true })).toBeVisible();
  // Coordinates that do not read as coordinates are refused under their
  // field, and Done stays on the page.
  await coordsFields(page).lat.fill("nowhere");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Enter a latitude between -90 and 90.")).toBeVisible();
  await expect(page).toHaveURL(/\/route\/4$/);
  await fillCoords(page, "-36.8, 148.1");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);

  await barAction(page, "Clear turnpoints");
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear" }).click();
  await page.getByRole("button", { name: "Add turnpoint" }).click();
  await expect(page.getByRole("radio", { name: "Takeoff" })).toBeChecked();
  await expect(page.getByRole("heading", { name: "Goal", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Code" }).fill("ONE");
  await fillCoords(page, "-36.5, 147.8");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);

  await page.getByRole("button", { name: "Add turnpoint" }).click();
  await expect(
    page.getByRole("radio", { name: "Start Speed Section (SSS)", exact: true })
  ).toBeChecked();
  await expect(page.getByRole("heading", { name: "Goal", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Start Speed Section (SSS)" })).toBeVisible();

  // An Add left empty adds nothing: Back from it, and the route is as it was.
  await page.goBack();
  await expect(page).toHaveURL(ROUTE_URL);
  expect(await routeCodes(page)).toEqual(["ONE"]);
});

test("Quick entry rebuilds the route without losing what the line can't say", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  expect(await routeRows(page)).toHaveLength(3);

  // Set a radius the ALPHA waypoint record does not carry, so a rebuild from
  // the waypoints would visibly lose it.
  await openTurnpoint(page, "ALPHA");
  await page.getByRole("button", { name: "Set radius 3000 metres" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(ROUTE_URL);

  // Quick entry is a page of its own now, not a sheet over the route.
  await barAction(page, "Quick entry");
  await expect(page).toHaveURL(/\/route\/quick$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const line = page.getByRole("textbox", { name: "Enter task" });
  // It opens showing the route in the draft — it edits a route as well as
  // entering one.
  await expect(line).toHaveValue(/ALPHA/);
  await expect(line).toHaveValue(/CHARL/);

  // Done is at the foot of the page as well as in the bar, while the line
  // names a turnpoint, and not drawn there while it names none.
  const footDone = page.locator("[data-foot-commit]").getByRole("button", { name: "Done" });
  await expect(footDone).toBeVisible();
  await line.fill("");
  await expect(footDone).toHaveCount(0);

  await line.fill("ALPHA, BRAVO");
  // Done puts the line into the draft, and only Save on the route writes
  // anything to the server. From the foot: the bar's is the same button.
  await footDone.click();
  await expect(page).toHaveURL(ROUTE_URL);

  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO"]);
  const rows = await routeRows(page);
  // Reconciled, not rebuilt: the hand-set radius rode through the apply even
  // though the grammar has no way to have said it.
  expect(rows[0]).toContain("r. 3 km");

  // Leaving with the text changed asks first — the press is the commit.
  await barAction(page, "Quick entry");
  await page.getByRole("textbox", { name: "Enter task" }).fill("ALPHA");
  await page.getByRole("button", { name: "Cancel" }).click();
  const discard = page.getByRole("alertdialog");
  await expect(discard.getByText("Discard this text?")).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).click();
  // Gone, rather than closing: on its way out the dialog's own buttons fall
  // back to their default words, one of which is "Cancel".
  await expect(discard).toHaveCount(0);
  await expect(page).toHaveURL(/\/route\/quick$/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(ROUTE_URL);
  // The route is untouched by a line that was not used.
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO"]);

  // And Back is the browser's: it leaves without using the line, too.
  await barAction(page, "Quick entry");
  await page.getByRole("textbox", { name: "Enter task" }).fill("BRAVO");
  await page.goBack();
  await expect(page).toHaveURL(ROUTE_URL);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO"]);
});

test("Load from XContest is a page, and refuses a code under its field", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);

  // XContest is not ours to call from a test: answer for it. An unknown code
  // is a 404 there.
  const xcontest = "https://tools.xcontest.org/api/xctsk/load/**";
  const cors = { "Access-Control-Allow-Origin": "*" };
  await page.route(xcontest, (route) =>
    route.request().url().endsWith("/NOPE")
      ? route.fulfill({ status: 404, headers: cors, body: "" })
      : route.fulfill({
          status: 200,
          headers: { ...cors, "Content-Type": "application/json" },
          body: JSON.stringify({
            taskType: "CLASSIC",
            version: 1,
            turnpoints: [
              { type: "TAKEOFF", radius: 400, waypoint: { name: "XC1", lat: -36.1, lon: 147.1, altSmoothed: 500 } },
              { radius: 1000, waypoint: { name: "XC2", lat: -36.2, lon: 147.2, altSmoothed: 600 } },
            ],
          }),
        })
  );

  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  // Import and export are behind one row of ⋯.
  await barAction(page, "Load from XContest", "Import or export");
  await expect(page).toHaveURL(/\/route\/xcontest$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const code = page.getByRole("textbox", { name: "Task code" });
  // Load is at the foot as well as in the bar once a code is typed, and not
  // drawn there before.
  const footLoad = page.locator("[data-foot-commit]").getByRole("button", { name: "Load" });
  await expect(footLoad).toHaveCount(0);
  await code.fill("NOPE");
  await expect(footLoad).toBeVisible();
  // The bar's is first in the page.
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  // Under the field it is about, which keeps what was typed.
  await expect(page.getByText('Task code "NOPE" not found')).toBeVisible();
  await expect(code).toHaveValue("NOPE");
  await expect(code).toHaveAttribute("aria-invalid", "true");

  await code.fill("ABC123");
  await page.getByRole("button", { name: "Load", exact: true }).first().click();
  // The route already has turnpoints, so it asks before replacing them.
  await page.getByRole("alertdialog").getByRole("button", { name: "Replace" }).click();
  // Straight back to the route: no dialog holds a history entry to wait for
  // (#817), so the page goes while the question is still fading out.
  await expect(page).toHaveURL(ROUTE_URL);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await routeCodes(page)).toEqual(["XC1", "XC2"]);

  // Back to the route leaves the editor's draft where it was; "Discard
  // changes" there throws it away so the next test starts from the seeded
  // route.
  await discardRouteChanges(page);
  await expect.poll(() => routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);
});

/**
 * On a phone the route's map is a picture in its place under the list, and
 * floats while that place is off the screen (components/FloatingWindow.tsx;
 * guide 2.8): a live block there was panned by a finger that meant to scroll
 * the page. What is this page's: placing a point needs a LIVE map, so "New
 * waypoint from the map" makes the map in the page live, and brings a
 * window up large, put away or not; and the place search in the window does
 * not put the window away, as a field of the page does while a keyboard is
 * up. None of it touches the draft.
 */
test("on a phone the route's map is in the page until the list pushes it off, and placing a waypoint makes it live", { tag: PHONE_ONLY }, async ({
  page,
  context,
}) => {
  // The place search is disabled until the map is ready, and a map is ready
  // only when its style has loaded: on a runner with no route to Mapbox it
  // never is. So this test gives the map its recorded answers.
  await installMapbox(context);
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);

  // Three turnpoints leave the map's place under the list on the screen:
  // the map is there, as a picture, which takes no input.
  const section = page.locator("section[aria-label='Map']");
  await expect(section).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-floating]")).toHaveCount(0);
  await expect(section.locator(".mapboxgl-map")).toHaveCount(1, { timeout: 20_000 });
  const inert = () =>
    section.evaluate((el) => !!el.querySelector(".mapboxgl-map")?.closest("[inert]"));
  expect(await inert(), "the map in the page is a picture").toBe(true);
  await expect(section.getByRole("combobox", { name: "Search for a place" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Map at full size" })).toHaveCount(0);
  await expectNoSidewaysScroll(page, "the route editor with its map in the page");

  // The next tap places a point, so the map must take a tap: in the page,
  // it is live while armed.
  await barAction(page, "New waypoint from the map");
  await expect(section.getByText("Tap the map to place a new waypoint")).toBeVisible();
  expect(await inert(), "armed, the map in the page is live").toBe(false);
  await section.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await inert()).toBe(true);

  // The Start section pushes the map's place below the screen: the map
  // floats, small, at the foot, near where it went.
  await page.getByRole("button", { name: /^Start Speed Section \(SSS\)/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const map = page.getByRole("region", { name: "Route map" });
  await expect(map).toHaveAttribute("data-floating", "small", { timeout: 20_000 });
  await expect(map).toHaveAttribute("data-corner", "bottom-centre");
  await expectNoSidewaysScroll(page, "the route editor with its map floating");
  // Small, it is a picture, which takes no input: no place search on it.
  await expect(map.getByRole("combobox", { name: "Search for a place" })).toHaveCount(0);

  // The next tap places a point, so the map must take a tap.
  await barAction(page, "New waypoint from the map");
  await expect(map).toHaveAttribute("data-floating", "large");
  await expect(map.getByText("Tap the map to place a new waypoint")).toBeVisible();
  // Under the map, in the window's last row, where nothing sits on the
  // size buttons. The window grows by an animation; a box read during it is
  // scaled.
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-floating="large"]');
    return el != null && el.getAnimations().length === 0;
  });
  const cancel = map.getByRole("button", { name: "Cancel", exact: true });
  const button = (await cancel.boundingBox())!;
  expect(button.width, "Cancel is a finger wide").toBeGreaterThanOrEqual(44);
  expect(button.height, "Cancel is a finger tall").toBeGreaterThanOrEqual(44);
  const win = (await map.boundingBox())!;
  expect(win.y + win.height - (button.y + button.height), "Cancel is in the last row").toBeLessThan(8);
  await cancel.click();
  await expect(page.getByText("Tap the map to place a new waypoint")).toHaveCount(0);
  await expect(map).toHaveAttribute("data-floating", "large");

  // The place search is in the large window. A keyboard puts the window
  // away, but not a field inside it: that would take the field away too.
  const search = map.getByRole("combobox", { name: "Search for a place" });
  await search.click();
  await expect(search).toBeFocused();
  await expect(map).toHaveAttribute("data-floating", "large");
  // A field of the page does put it away, and it comes back afterwards.
  const gates = page.getByRole("main").getByRole("textbox").first();
  await gates.click();
  await expect(map).toBeHidden();
  await gates.blur();
  // Back at the top of the page, where the map's place is off the screen
  // (the field may have scrolled the page to clear the window).
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(map).toHaveAttribute("data-floating", "large");

  // Put away, "New waypoint from the map" brings it back large too.
  await page.getByRole("button", { name: "Move or hide map" }).click();
  // As a finger does: Playwright's click scrolls the row into view first,
  // minding the page's scroll padding, which is the window.
  await page.getByRole("menuitem", { name: "Hide" }).dispatchEvent("click");
  await expect(map).toBeHidden();
  await expect(page.getByRole("button", { name: "Show map" })).toBeVisible();
  await barAction(page, "New waypoint from the map");
  await expect(map).toHaveAttribute("data-floating", "large");
  await expect(map.getByText("Tap the map to place a new waypoint")).toBeVisible();
  await map.getByRole("button", { name: "Cancel", exact: true }).click();

  // Through all of that, the route is as it was, and nothing was saved.
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);
  await expect(page.getByText("This is the saved route.")).toBeVisible();
});

/**
 * The map at full size is a page (guide 2.1; issue #863, decision 12), and
 * the SAME map: the route and it are one component, so the router keeps the
 * map's element, with its view and whether it is armed to place a point.
 * What it shows is the route's draft, so there is nothing to finish there:
 * Back is the way out, Save stays on the route, and the draft goes there and
 * back and is saved from the route after the trip.
 */
test("Expand map opens the route's map page with the SAME map, and the draft goes with it", async ({
  page,
  isMobile,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);

  // A draft to carry: the start type, from the Start disclosure.
  await page.getByRole("button", { name: /^Start Speed Section \(SSS\)/ }).click();
  await page.getByText("Elapsed time — timed from each pilot's crossing").click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const map = page.getByRole("region", { name: "Route map" });
  const expand = page.getByRole("link", { name: "Expand map" });
  if (isMobile) {
    // The way to the full-size page is on the large window. The Start
    // section has pushed the map's place below the screen, so the map is in
    // the window at the top of the page.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(map).toHaveAttribute("data-floating", "small", { timeout: 20_000 });
    await expect(expand).toBeHidden();
    await page.getByRole("button", { name: "Enlarge map" }).click();
    await expect(map).toHaveAttribute("data-floating", "large");
  } else {
    // On a wide screen there is no window: the map is a block under the
    // list, with the same "larger" in its corner.
    await expect(page.locator("[data-floating]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Map at full size" })).toHaveCount(0);
    // Mapbox waits until the block nears the screen.
    await expand.scrollIntoViewIfNeeded();
  }
  await expect(expand).toBeVisible({ timeout: 20_000 });
  // Mark the map's element: the page that opens must show THIS map.
  const mark = () =>
    page.evaluate(() => {
      const c = document.querySelector(".mapboxgl-canvas") as (HTMLElement & { __mark?: string }) | null;
      if (!c) return null;
      c.__mark ??= String(Math.random());
      return c.__mark;
    });
  await expect.poll(mark, { timeout: 30_000 }).not.toBeNull();
  const before = await mark();

  // Armed on the route, the full-size page opens armed: it is the same map.
  await barAction(page, "New waypoint from the map");
  await expect(page.getByText("Tap the map to place a new waypoint")).toBeVisible();
  await expand.click();
  await expect(page).toHaveURL(/\/route\/map$/);
  await expect(page.getByRole("heading", { level: 1, name: "Route map" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(map).toBeVisible();
  expect(await mark(), "the same map element").toBe(before);
  await expect(page.getByText("Tap the map to place a new waypoint")).toBeVisible();
  await expect(
    page.getByText("3 turnpoints. Tap a waypoint to add it to the route. Unsaved: Save is on Route.")
  ).toBeVisible();
  // Nothing to finish here: no Done, and Save is on the route.
  await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save" }).first()).toHaveCount(0);

  // The page is the bar and the map, edge to edge: it does not scroll.
  const box = (await map.boundingBox())!;
  expect(box.width, "the map is as wide as the screen").toBe(page.viewportSize()!.width);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight
    ),
    "the map page does not scroll"
  ).toBeLessThanOrEqual(1);
  await expectNoSidewaysScroll(page, "the route map");

  // Its own Cancel, and the bar's row, disarm it; the bar's row arms it.
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Tap the map to place a new waypoint")).toHaveCount(0);
  await barAction(page, "New waypoint from the map");
  await expect(page.getByText("Tap the map to place a new waypoint")).toBeVisible();
  await barAction(page, "Stop placing a waypoint");
  await expect(page.getByText("Tap the map to place a new waypoint")).toHaveCount(0);

  // "Smaller", in the map's top right corner, goes back to the route: the
  // same map again, and the draft.
  const shrink = page.getByRole("button", { name: "Shrink map" });
  const at = (await shrink.boundingBox())!;
  expect(box.x + box.width - (at.x + at.width), "against the right edge").toBeLessThan(12);
  expect(at.y - box.y, "against the top of the map").toBeLessThan(12);
  await shrink.click();
  await expect(page).toHaveURL(ROUTE_URL);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await mark(), "still the same map element").toBe(before);
  // On a phone it comes back to its place under the list, or to the large
  // window it left from if that place is off the screen: the way to the
  // full-size page is in its corner either way.
  if (isMobile) await expect(expand).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // A reload stands on the full-size page, inside the editor: nothing asks,
  // and the bar's Back returns to the route, draft and all.
  await expand.click();
  await expect(page).toHaveURL(/\/route\/map$/);
  // The bar has named the page behind it (lib/leave.ts), which is what a
  // reload remembers.
  const backToRoute = page.getByRole("link", { name: "Back to Route" });
  await expect(backToRoute).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Route map" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(map).toBeVisible();
  await backToRoute.click();
  await expect(page).toHaveURL(ROUTE_URL);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL"]);
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Save in the route's bar still works after the trip, and sends the draft.
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();
  const task = await page.request.get(`/api/comp/${compId}/task/${taskId}`);
  expect(
    ((await task.json()) as { xctsk: { sss?: { type?: string } } }).xctsk.sss?.type
  ).toMatch(/ELAPSED/);
});

test("a waypoint added from the route's map is a page, and is saved with the route", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await seedRoute(page);

  // What a tap on the map with "Add from map" armed opens: the tap rides in
  // the URL, so this is the page as the tap leaves it (and as a reload finds
  // it). Reached without the route underneath, its way out is the route.
  await page.goto(`/comp/${compId}/task/${taskId}/route/add-waypoint?at=-36.9,148.2`);
  await expect(page.getByRole("heading", { name: "Add waypoint", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(coordsFields(page).lat).toHaveValue("-36.9");
  await expect(coordsFields(page).lon).toHaveValue("148.2");
  await page.getByRole("textbox", { name: "Code" }).fill("ECHO");
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(page).toHaveURL(ROUTE_URL);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL", "ECHO"]);
  await expect(
    page.getByText("1 new waypoint, saved to the competition with the route.")
  ).toBeVisible();

  // Nothing reached the competition yet.
  const before = await page.request.get(`/api/comp/${compId}/waypoints`);
  expect(
    ((await before.json()) as { waypoints: { code: string }[] }).waypoints.map((w) => w.code)
  ).not.toContain("ECHO");

  // Save writes the waypoint, then the route, and goes back to the task.
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByRole("heading", { name: TASK_NAME })).toBeVisible();
  const after = await page.request.get(`/api/comp/${compId}/waypoints`);
  expect(
    ((await after.json()) as { waypoints: { code: string }[] }).waypoints.map((w) => w.code)
  ).toContain("ECHO");
  const task = await page.request.get(`/api/comp/${compId}/task/${taskId}`);
  expect(
    ((await task.json()) as { xctsk: { turnpoints: { waypoint: { name: string } }[] } }).xctsk
      .turnpoints.map((t) => t.waypoint.name)
  ).toEqual(["ALPHA", "BRAVO", "CHARL", "ECHO"]);

  // Saved, the draft is gone: the route opens clean.
  await page.goto(`/comp/${compId}/task/${taskId}/route`);
  expect(await routeCodes(page)).toEqual(["ALPHA", "BRAVO", "CHARL", "ECHO"]);
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

test("the date field's parts are targets a finger can hit", { tag: PHONE_ONLY }, async ({
  page,
}) => {
  // Issue #860: a day, month or year was the width of its digits (20 to 24 px)
  // and 24 px tall, and the calendar's month arrows were 28 px.
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/task/${taskId}/settings`);
  await expect(page.getByRole("button", { name: "Delete task" })).toBeVisible({ timeout: 20_000 });

  // The date picker is loaded after the page (rac/date-picker.tsx is lazy),
  // so wait for it: a count taken as soon as the page is up finds nothing.
  const segments = page.getByRole("spinbutton");
  await expect(segments.first()).toBeVisible();
  await expect.poll(() => segments.count()).toBeGreaterThanOrEqual(3);
  for (const segment of await segments.all()) {
    const box = (await segment.boundingBox())!;
    const name = await segment.getAttribute("aria-label");
    expect(box.width, `${name} is 44 px wide or more`).toBeGreaterThanOrEqual(43.5);
    expect(box.height, `${name} is 44 px tall or more`).toBeGreaterThanOrEqual(43.5);
  }
  for (const name of ["Previous", "Next"]) {
    const arrow = page.getByRole("button", { name, exact: true }).first();
    await expect(arrow).toBeVisible();
    const box = (await arrow.boundingBox())!;
    expect(box.width, `${name} is 44 px wide`).toBeGreaterThanOrEqual(43.5);
    expect(box.height, `${name} is 44 px tall`).toBeGreaterThanOrEqual(43.5);
  }
  await expectNoSidewaysScroll(page, "task settings");
});
