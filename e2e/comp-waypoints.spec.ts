/**
 * Comp waypoints (/comp/:id/waypoints) and the editor's pages under it. Runs
 * in BOTH Playwright projects (see e2e/fixtures/mobile.ts):
 *
 * - Admins get a LIST of waypoints at every width. The Tabulator grid this
 *   replaced on 2026-09-19 is gone rather than hidden behind a breakpoint (the
 *   mobile-first rule in docs/interaction-guide.md), so the tests assert `.tabulator` is
 *   absent and that the page never scrolls sideways.
 * - A row opens that waypoint's PAGE (/waypoints/:n), where it opened a
 *   full-screen sheet until #811. Add waypoint (/waypoints/new) and the map
 *   at full size (/waypoints/map) are pages too. Each is left by the
 *   browser's Back or the bar's, and a waypoint's Done returns to the list.
 * - On a phone the map FLOATS over the list in a window
 *   (docs/interaction-guide.md 2.8), as the report card's does;
 *   report-card.spec.ts holds the window's own behaviour, and this file what
 *   is this page's. The full-size page shows the SAME map, and the draft goes
 *   there and back.
 * - Every action is in the page's bar (issue #863): Save is its commit
 *   button, and the rest are rows of ⋯ ("More actions").
 * - What they edit is a DRAFT of the whole file in sessionStorage (#811,
 *   docs/drafts.md), so an edit survives going between the pages and a
 *   reload; Save on the list sends it, and "Discard changes" throws it away.
 * - Leaving the editor by a link with unsaved edits asks first; going
 *   between its own pages does not; Back keeps the draft for later.
 * - Anonymous visitors get the same list, read-only, and are sent to it from
 *   the editor's pages.
 * - The device rows of ⋯ (the download formats behind one row, the QR, the
 *   code/name swap), and the area map to print (waypoints.pdf).
 * - One save round-trip against the real API, restored afterwards from the
 *   captured original so the seeded comp is left exactly as found.
 *
 * The altitude review has a spec of its own: waypoint-altitude-review.spec.ts.
 *
 * Every test is mutation-free (trackMutations) except the save round-trips,
 * which restore via the API in a finally block. Each test has a fresh browser
 * context, so a fresh sessionStorage: no draft leaks from one to the next.
 *
 * RAC testing gotchas honoured here (rac-adoption-guide):
 * - Never wait on "networkidle" (freshness pollers elsewhere; DOM waits only).
 * - RAC checkboxes can't be *clicked* by role — the real input is visually
 *   hidden. Click the label text, assert by role (gotcha #13).
 * - `getByRole` matches an accessible name as a SUBSTRING: "Waypoints" also
 *   matches "Edit waypoints", so exact names are passed `exact: true`.
 */
import { test, expect, DESKTOP_ONLY, PHONE_ONLY, type Page, type Locator } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { installMapbox } from "./fixtures/mapbox";
import { COORDS, canvasPoint, longPress } from "./fixtures/long-press";
import { FRONTEND_URL } from "./fixtures/stack";
import { coordsFields, fillCoords } from "./fixtures/coords";
import {
  COMP_NAME,
  barAction,
  barActionLabels,
  editorRows,
  firstWaypointRow,
  h1,
  onEditorList,
  seededWaypoints,
  signInAsSuperAdmin,
  trackMutations,
  waypointRow,
  waypointUrl,
  type Waypoint,
} from "./fixtures/waypoints";

let compId: string;
let waypoints: Waypoint[];

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  ({ compId, waypoints } = await seededWaypoints(api));
  await api.dispose();
});

test.beforeEach(async ({ page }) => {
  await signInAsSuperAdmin(page);
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(h1(page, "Waypoints")).toBeVisible();
  await onEditorList(page, waypoints.length);
});

/**
 * A target a thumb can actually hit.
 *
 * 44 px is the figure both platform guidelines use, and comfortably clears
 * WCAG 2.5.8's 24 px minimum. Measured on the RENDERED box rather than
 * asserted about classes: the locate pin's strip overrides a variant's sizing,
 * and tailwind-merge does NOT resolve `size-*` against `h-*`/`w-*` — so a
 * `size` prop added in good faith later would leave two competing rules and a
 * 28 px target, with every class-level assertion still passing.
 */
async function expectBigEnoughToTap(target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box, "the target must be rendered to be measured").not.toBeNull();
  expect(box!.width, "tap target width").toBeGreaterThanOrEqual(44);
  expect(box!.height, "tap target height").toBeGreaterThanOrEqual(44);
}

/**
 * The first device row of an organiser's ⋯ (a visitor's is a button of the
 * bar, "Download waypoints"). It says "Download" on every device; what its
 * format rows do depends on the pointer: a coarse pointer gets hosted links
 * to open in a flight app, a fine one gets client-side downloads
 * (WaypointDeviceExport).
 */
const DEVICE_FILES = /^Download$/;

const saveButton = (page: Page) => page.getByRole("button", { name: "Save", exact: true });

/** Open a row's page: its own URL, its code as the heading, no dialog. */
async function openWaypoint(page: Page, row: Locator, code: string): Promise<void> {
  await row.click();
  await expect(page).toHaveURL(waypointUrl);
  await expect(h1(page, code)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Open a row's page, set a field, and press Done. */
async function editWaypoint(
  page: Page,
  row: Locator,
  code: string,
  field: "Code" | "Name" | "Latitude" | "Longitude" | "Altitude (m)" | "Radius (m)",
  value: string
) {
  await openWaypoint(page, row, code);
  await page.getByRole("textbox", { name: field, exact: true }).fill(value);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await onEditorList(page, waypoints.length);
}

/**
 * Re-enter the waypoints page through the comp page's title menu, and answer
 * with the comp page's URL — so there is a real in-app page underneath, which
 * is what a reader has.
 */
async function reachWaypointsFromCompPage(page: Page): Promise<string> {
  await page.getByRole("link", { name: `Back to ${COMP_NAME}` }).click();
  await expect(h1(page, COMP_NAME)).toBeVisible();
  const compUrl = page.url();
  await page.getByRole("button", { name: `${COMP_NAME}: go to another page` }).click();
  await page.getByRole("menuitem", { name: "Waypoints", exact: true }).click();
  await onEditorList(page, waypoints.length);
  return compUrl;
}

test("the editor lists waypoints, edits one on its own page, and blocks bad coords", async ({
  page,
}) => {
  const mutated = trackMutations(page);
  const code = waypoints[0].code;

  // The editor is a LIST at every width — no Tabulator, and nothing scrolls
  // sideways. An admin's list is named apart from a visitor's, which is the
  // same component with nothing behind its rows.
  await expect(page.locator(".tabulator")).toHaveCount(0);
  await expect(page.getByRole("grid", { name: "Waypoints", exact: true })).toHaveCount(0);
  const firstRow = await firstWaypointRow(page);
  await expect(firstRow).toContainText(code);
  // Everything a waypoint has is ON its row, the altitude included.
  await expect(firstRow).toContainText(
    waypoints[0].altitude === undefined ? "no altitude" : `${waypoints[0].altitude} m`
  );
  await expectNoSidewaysScroll(page);

  // The locate pin is the row's whole left-hand strip. In the editor the row
  // itself opens the waypoint, so the pin is a genuinely separate action and
  // needs a target of its own — and pressing it must NOT open the page.
  const pin = firstRow.getByRole("button", { name: /Show .* on the map/ });
  await expectBigEnoughToTap(pin);
  const listHref = page.url();
  await pin.click();
  await expect(page).toHaveURL(listHref);

  // React state drives the count line and the pristine Save button.
  await expect(page.getByText(`${waypoints.length} waypoints`)).toBeVisible();
  await expect(saveButton(page)).toBeDisabled();
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  // A row opens one waypoint — a page, with every field it has.
  await openWaypoint(page, firstRow, code);
  for (const label of ["Code", "Name", "Latitude", "Longitude", "Altitude (m)", "Radius (m)"]) {
    await expect(page.getByRole("textbox", { name: label, exact: true })).toBeVisible();
  }
  await expectNoSidewaysScroll(page);
  // No second way to look at the same point: the row's pin does that.
  await expect(page.getByRole("button", { name: "Show on the map" })).toHaveCount(0);

  // Done returns to the list, and the edit is there, unsaved.
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("E2E Waypoint");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("E2E Waypoint");
  await expect(saveButton(page)).toBeEnabled();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // A radius chip is a one-tap answer to the field beside it.
  await openWaypoint(page, await firstWaypointRow(page), code);
  await page.getByRole("button", { name: "5 km" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await onEditorList(page, waypoints.length);
  // formatCylinderRadius's own spelling.
  await expect(await firstWaypointRow(page)).toContainText("5km");

  // A number field commits on the way out even without an explicit blur.
  await editWaypoint(page, await firstWaypointRow(page), code, "Altitude (m)", "321");
  await expect(await firstWaypointRow(page)).toContainText("321 m");

  // Done will not leave with coordinates that do not parse: it is a kit form,
  // so the reason is under the half it is about, and that half has focus.
  await openWaypoint(page, await firstWaypointRow(page), code);
  const coords = coordsFields(page).lat;
  await coords.fill("not coordinates");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Enter a latitude between -90 and 90.")).toBeVisible();
  await expect(coords).toBeFocused();
  await expect(page).toHaveURL(waypointUrl);

  // Back still leaves — it is the browser's — and the list flags the row…
  await page.goBack();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("invalid");
  await expect(page.getByText("1 need valid coordinates")).toBeVisible();

  // …and Save refuses (client-side) instead of PUTting bad data, saying why
  // under the bar rather than in a toast.
  await saveButton(page).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Every waypoint needs valid coordinates before saving" })
  ).toBeVisible();

  expect(mutated()).toBe(false);
});

/**
 * A waypoint is a page: Back and Done both return to the list, and the list
 * comes back where it was scrolled to (lib/scroll-restoration.ts). Restoration
 * runs before late content lands, so the scroll is compared with a tolerance.
 *
 * The list is scrolled by script once only, before anything is compared. A
 * second `scrollIntoView` after Back made the result depend on timing: inside
 * the restorer's first second (FOREIGN_GRACE_MS) it was undone, as a scroll
 * nobody asked for, and after that it stood. It also went somewhere else. The
 * phone's floating map, which was not up the first time, adds scroll padding,
 * and the middle of what is left is 136px further up.
 */
test("Back and Done leave a waypoint's page for the list, at its scroll", async ({
  page,
  isMobile,
}) => {
  const mutated = trackMutations(page);
  // Short on a desktop, so the list scrolls there too. (A phone's screen is
  // shorter than the list already.)
  if (!isMobile) {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 600 });
  }

  // The last row, scrolled to the MIDDLE of the screen, clear of the bar and
  // of the map's window at the foot.
  const index = waypoints.length - 1;
  const lastCode = waypoints[index].code;
  const last = editorRows(page).nth(index);
  await last.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(last).toContainText(lastCode);
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled, "the list must scroll for this test to mean anything").toBeGreaterThan(0);

  const expectScrollRestored = async () => {
    await onEditorList(page, waypoints.length);
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 10_000 })
      .toBeGreaterThan(scrolled - 120);
  };

  // Back.
  await openWaypoint(page, last, lastCode);
  await page.goBack();
  await expectScrollRestored();

  // Done. The row is where it was pressed the first time, so press it there.
  await openWaypoint(page, last, lastCode);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expectScrollRestored();

  // Done went BACK rather than forward to a second copy of the list: one more
  // Back leaves the editor.
  const listHref = page.url();
  await page.goBack();
  await expect(page).not.toHaveURL(listHref);

  expect(mutated()).toBe(false);
});

test("the draft survives a reload, on the waypoint's page and on the list", async ({ page }) => {
  const mutated = trackMutations(page);
  const code = waypoints[0].code;

  // Every change goes straight into the draft: no Done needed.
  await openWaypoint(page, await firstWaypointRow(page), code);
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("E2E Reloaded");
  await page.reload();
  await expect(h1(page, code)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(
    "E2E Reloaded"
  );

  // Opened directly, Done has no list behind it to go Back to: it goes to
  // the list instead — which has the edit, unsaved.
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("E2E Reloaded");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  await page.reload();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("E2E Reloaded");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Discard changes is how the draft goes on purpose — asked first — and,
  // as the route editor's Cancel does, it leaves for the competition.
  await barAction(page, "Discard changes");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/comp/[^/]*${compId}$`));
  // Coming back finds the saved set: the draft really is gone.
  await page.goto(`/comp/${compId}/waypoints`);
  await onEditorList(page, waypoints.length);
  await expect(page.getByText("Unsaved changes")).toBeHidden();
  await expect(await firstWaypointRow(page)).not.toContainText("E2E Reloaded");
  await expect(saveButton(page)).toBeDisabled();
  // Nothing to discard, so ⋯ does not offer to.
  expect(await barActionLabels(page)).not.toContain("Discard changes");

  expect(mutated()).toBe(false);
});

test("remove a waypoint, and add one on a page of its own (nothing saved)", async ({ page }) => {
  const mutated = trackMutations(page);
  const firstCode = waypoints[0].code;

  // Remove is on the waypoint's page, where every other field of it lives.
  await openWaypoint(page, await firstWaypointRow(page), firstCode);
  await page.getByRole("button", { name: "Remove this waypoint" }).click();
  await onEditorList(page, waypoints.length - 1);
  await expect(page.getByText(`${waypoints.length - 1} waypoints`)).toBeVisible();
  await expect(await firstWaypointRow(page)).not.toContainText(firstCode);

  // Add waypoint is a page — no dialog — on the kit form, with Cancel and
  // Add in its bar.
  await barAction(page, "Add waypoint");
  await expect(page).toHaveURL(/\/waypoints\/new$/);
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByRole("textbox", { name: "Code" }).fill("E2E1");

  // Coordinates are the one thing it cannot do without: Add is not live
  // until there are some, and ones that do not parse are refused under the
  // field, which takes focus.
  // The bar's Add is first in the page; the foot's is drawn under the last
  // field only once Add is live.
  const add = page.getByRole("button", { name: "Add", exact: true }).first();
  const footAdd = page.locator("[data-foot-commit]").getByRole("button", { name: "Add" });
  await expect(add).toBeDisabled();
  await expect(footAdd).toHaveCount(0);
  const coords = coordsFields(page);
  await coords.lat.fill("not a latitude");
  await expect(footAdd).toBeVisible();
  await add.click();
  await expect(page.getByText("Enter a latitude between -90 and 90.")).toBeVisible();
  await expect(page.getByText("Enter a longitude between -180 and 180.")).toBeVisible();
  await expect(coords.lat).toBeFocused();

  await fillCoords(page, "-36.5, 148.2");
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await onEditorList(page, waypoints.length);
  await expect(page.getByText(`${waypoints.length} waypoints`)).toBeVisible();
  await expect(waypointRow(page, "E2E1")).toBeVisible();

  // Back from Add waypoint adds nothing, and nor does Cancel.
  await barAction(page, "Add waypoint");
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("textbox", { name: "Code" }).fill("E2E2");
  await fillCoords(page, "-36.6, 148.3");
  await page.goBack();
  await onEditorList(page, waypoints.length);
  await expect(waypointRow(page, "E2E2")).toHaveCount(0);

  await barAction(page, "Add waypoint");
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("textbox", { name: "Code" }).fill("E2E3");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await onEditorList(page, waypoints.length);
  await expect(waypointRow(page, "E2E3")).toHaveCount(0);

  expect(mutated()).toBe(false);
});

test("Add waypoint takes a map tap from its URL, and survives a reload", async ({ page }) => {
  const mutated = trackMutations(page);
  // A tap on either map arrives like this: the point, and what the map said
  // about it, in the URL.
  const pick = encodeURIComponent(JSON.stringify({ elevation: 812, placeName: "E2E Hill" }));
  await page.goto(`/comp/${compId}/waypoints/new?at=-36.5,148.2&pick=${pick}`);
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  const coords = coordsFields(page);
  await expect(coords.lat).toHaveValue("-36.5");
  await expect(coords.lon).toHaveValue("148.2");
  await expect(page.getByRole("textbox", { name: /^Name/ })).toHaveValue("E2E Hill");
  await expect(page.getByText(/Filled coordinates, elevation and name from the map/)).toBeVisible();

  await page.reload();
  await expect(coords.lat).toHaveValue("-36.5", { timeout: 20_000 });
  await expect(coords.lon).toHaveValue("148.2");

  // Opened directly, Add has no list behind it to go Back to: it goes there.
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await onEditorList(page, waypoints.length + 1);
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  expect(mutated()).toBe(false);
});

test("save round-trip persists an edit, restore leaves the comp as found", async ({ page }) => {
  // Capture the original set so the finally block can put it back verbatim.
  const origRes = await page.request.get(`/api/comp/${compId}/waypoints`);
  expect(origRes.ok()).toBe(true);
  const original = (await origRes.json()) as { waypoints: Waypoint[] };

  try {
    await editWaypoint(page, await firstWaypointRow(page), waypoints[0].code, "Name", "E2E Renamed");

    const putDone = page.waitForResponse(
      (r) => r.url().includes("/waypoints") && r.request().method() === "PUT"
    );
    await saveButton(page).click();
    expect((await putDone).ok()).toBe(true);
    // The saved values are the new baseline: clean page, disabled button.
    await expect(saveButton(page)).toBeDisabled();
    await expect(page.getByText("Unsaved changes")).toBeHidden();

    // A reload proves it persisted (the editor rebuilds from the API, with no
    // draft left behind).
    await page.reload();
    await onEditorList(page, waypoints.length);
    await expect(await firstWaypointRow(page)).toContainText("E2E Renamed");
    await expect(page.getByText("Unsaved changes")).toBeHidden();
  } finally {
    const restore = await page.request.put(`/api/comp/${compId}/waypoints`, {
      data: { waypoints: original.waypoints },
    });
    expect(restore.ok()).toBe(true);
  }
});

test("device export: the QR section carries the swap toggle", async ({ page }) => {
  // Runs in BOTH projects. The pointer decides what the first device row
  // does, but the QR half is the same everywhere.
  const mutated = trackMutations(page);

  await expect(page.getByRole("checkbox", { name: /Swap code & name/ })).toHaveCount(0);
  await barAction(page, "QR code");
  await expect(page.getByText(/Scan with XCTrack, Flyskyhy/)).toBeVisible();
  // The QR is on the page, and the page still does not scroll sideways.
  await expectNoSidewaysScroll(page);

  const swap = page.getByRole("checkbox", { name: /Swap code & name/ });
  await expect(swap).not.toBeChecked();
  await page.getByText(/Swap code & name/).click();
  await expect(swap).toBeChecked();

  await barAction(page, "Hide QR");
  await expect(page.getByText(/Scan with XCTrack, Flyskyhy/)).toHaveCount(0);
  await expect(swap).toHaveCount(0);

  expect(mutated()).toBe(false);
});

test("device export: Download → Use in SkySight shows the steps on the page", async ({ page }) => {
  // Runs in BOTH projects: SkySight takes the .cup as a file the pilot
  // uploads, on a phone as on a desktop.
  const mutated = trackMutations(page);
  const steps = page.getByRole("region", { name: "Use in SkySight" });
  await expect(steps).toHaveCount(0);

  await barAction(page, "Download");
  await page.getByRole("menuitem", { name: "Use in SkySight", exact: true }).click();
  await expect(steps).toBeVisible();
  await expect(steps.getByRole("link", { name: "Open SkySight" })).toHaveAttribute(
    "href",
    "https://skysight.io/"
  );
  // The .cup itself: a link to the hosted file on a coarse pointer, a
  // client-side download on a fine one.
  const cup = steps.getByRole("button", { name: "SeeYou (.cup)" }).or(
    steps.getByRole("link", { name: "SeeYou (.cup)" })
  );
  await expect(cup).toBeVisible();
  if ((await steps.getByRole("link", { name: "SeeYou (.cup)" }).count()) > 0) {
    await expect(cup).toHaveAttribute("href", `/api/comp/${compId}/waypoints/seeyou-cup`);
  } else {
    const [download] = await Promise.all([page.waitForEvent("download"), cup.click()]);
    expect(download.suggestedFilename()).toMatch(/-waypoints\.cup$/);
  }
  await expectNoSidewaysScroll(page);

  // One panel at a time: the QR replaces the steps.
  await barAction(page, "QR code");
  await expect(steps).toHaveCount(0);
  await expect(page.getByText(/Scan with XCTrack, Flyskyhy/)).toBeVisible();
  await barAction(page, "Hide QR");

  await barAction(page, "Download");
  await page.getByRole("menuitem", { name: "Use in SkySight", exact: true }).click();
  await expect(steps).toBeVisible();
  await barAction(page, "Download");
  await page.getByRole("menuitem", { name: "Hide SkySight steps", exact: true }).click();
  await expect(steps).toHaveCount(0);

  expect(mutated()).toBe(false);
});

/** Choose a row of the floating map's menu as a finger does. Playwright's
 * click scrolls the row into view first, minding the page's scroll padding,
 * which is the window: under a window at the top it would scroll the page,
 * and the map back into its place. */
async function pickWindowMenu(page: Page, name: string) {
  await page.getByRole("menuitem", { name }).dispatchEvent("click");
}

/**
 * On a phone the map starts in its place above the list, as a picture, and
 * floats once the list has scrolled it away (FloatingWindow.tsx; guide 2.8).
 * What is this page's: placing a point needs a LIVE map, so Add from map
 * makes the map in the page live, and brings a window up large; a row's pin
 * is a question put to the map, so it brings a window that was put away
 * back, clear of the row; and the place search in the window does not put
 * the window away, as the bar's filter does while a keyboard is up. None of
 * it touches the draft.
 */
test("on a phone the map starts in the page and floats once scrolled past; Add from map makes it live, and a row's pin brings it back", { tag: PHONE_ONLY }, async ({
  page,
  context,
}) => {
  // The place search is disabled until the map is ready, and a map is ready
  // only when its style has loaded: on a runner with no route to Mapbox it
  // never is. So this test gives the map its recorded answers, and loads the
  // page again so the map asks for them.
  await installMapbox(context);
  await page.reload();
  const mutated = trackMutations(page);
  await editWaypoint(page, await firstWaypointRow(page), waypoints[0].code, "Name", "E2E Window");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const map = page.getByRole("region", { name: "Waypoint map" });
  // In its place, above the list: a picture, which takes no input, so no
  // place search on it and no touch of the map's.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(map).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-floating]")).toHaveCount(0);
  await expect(map.locator(".mapboxgl-map")).toHaveCount(1, { timeout: 20_000 });
  await expect(map.getByRole("combobox", { name: "Search for a place" })).toHaveCount(0);
  const inert = () => map.evaluate((el) => !!el.querySelector(".mapboxgl-map")?.closest("[inert]"));
  expect(await inert(), "the map in the page is a picture").toBe(true);
  // The pinned pane's fold, and its Maximise, went with the pane.
  await expect(page.getByRole("button", { name: "Hide map", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Maximise map" })).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // Add from map, with the map in the page: it is live while armed, and
  // says so under itself.
  await barAction(page, "Add from map");
  await expect(map.getByText("Tap the map to place…")).toBeVisible();
  expect(await inert(), "armed, the map in the page is live").toBe(false);
  await map.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("Tap the map to place…")).toHaveCount(0);
  expect(await inert()).toBe(true);

  // Scrolled past, it floats: small, at the top, near where it went.
  await page.evaluate(() => window.scrollTo(0, 1200));
  await expect(map).toHaveAttribute("data-floating", "small");
  await expect(map).toHaveAttribute("data-corner", "top-centre");
  // Small, it is a picture, which takes no input: no place search on it.
  await expect(map.getByRole("combobox", { name: "Search for a place" })).toHaveCount(0);
  // The rest is read with the window at the foot, carried there by the
  // keyboard. At the top, the page's scroll padding is the window, and
  // Playwright's clicks (the bar's ⋯ included) would scroll the page to
  // clear it, and the map back into its place. A finger does not.
  await page.getByRole("button", { name: "Move or hide map" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(map).toHaveAttribute("data-corner", "bottom-centre");

  // Add from map: the next tap places a point, so the map must take a tap.
  await barAction(page, "Add from map");
  await expect(map).toHaveAttribute("data-floating", "large");
  await expect(map.getByText("Tap the map to place…")).toBeVisible();
  const stop = map.getByRole("button", { name: "Stop", exact: true });
  // The window grows by an animation; a box read during it is scaled.
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-floating="large"]');
    return el != null && el.getAnimations().length === 0;
  });
  await expectBigEnoughToTap(stop);
  await stop.click();
  await expect(page.getByText("Tap the map to place…")).toHaveCount(0);
  await expect(map).toHaveAttribute("data-floating", "large");

  // The place search is in the large window. A keyboard puts the window
  // away, but not a field inside it: that would take the field away too.
  const search = map.getByRole("combobox", { name: "Search for a place" });
  await search.click();
  await expect(search).toBeFocused();
  await expect(map).toHaveAttribute("data-floating", "large");
  await expect(search).toBeVisible();
  // The bar's filter does put it away, and it comes back afterwards.
  const filter = page.getByRole("searchbox", { name: "Filter waypoints" });
  await filter.click();
  await expect(map).toBeHidden();
  await filter.blur();
  await expect(map).toHaveAttribute("data-floating", "large");

  // Put away, Add from map brings it back large too.
  await page.getByRole("button", { name: "Move or hide map" }).click();
  await pickWindowMenu(page, "Hide");
  await expect(map).toBeHidden();
  await expect(page.getByRole("button", { name: "Show map" })).toBeVisible();
  await barAction(page, "Add from map");
  await expect(map).toHaveAttribute("data-floating", "large");
  await map.getByRole("button", { name: "Stop", exact: true }).click();

  // A row's pin asks the map a question: a window that was put away comes
  // back, small, on the half of the screen away from the row.
  await page.getByRole("button", { name: "Move or hide map" }).click();
  await pickWindowMenu(page, "Hide");
  await expect(map).toBeHidden();
  // A row in the lower half of the screen, so the window has to come back
  // at the top.
  const row = editorRows(page).nth(8);
  await row.evaluate((el) => {
    window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - window.innerHeight * 0.65);
  });
  const before = (await row.boundingBox())!;
  expect(before.y, "the row is in the lower half").toBeGreaterThan(page.viewportSize()!.height / 2);
  await row.getByRole("button", { name: /Show .* on the map/ }).click();
  await expect(map).toHaveAttribute("data-floating", "small");
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-floating]");
    return el != null && el.getAnimations().length === 0;
  });
  const w = (await map.boundingBox())!;
  const r = (await row.boundingBox())!;
  expect(w.y + w.height, "the window is above the row that was pressed").toBeLessThan(r.y);

  // Through all of that, the draft is as it was.
  await expect(await firstWaypointRow(page)).toContainText("E2E Window");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  expect(mutated()).toBe(false);
});

/**
 * The map can be called back into the page while it is still on its way out
 * to the window: a Playwright click does it, scrolling the page to clear the
 * window, and so does a finger that flicks down and straight back up. The
 * move out was left running, and its transform went on applying to the map
 * back in the page: about twice the column's width, which a phone zoomed the
 * whole page out to fit, and stayed zoomed out ("device export" above failed
 * on it by 80 to 281 px, depending on how far the move had got).
 *
 * Every animation runs at a tenth of its speed here, so the map is always
 * still moving when it is called back.
 */
test("on a phone the map can come back into the page while it is still floating away, and the page does not widen", { tag: PHONE_ONLY }, async ({ page }) => {
  const mutated = trackMutations(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });

  const floating = page.locator("[data-floating]");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(floating).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 1200));
  await expect(floating).toHaveCount(1);
  expect(
    await floating.evaluate((el) => el.getAnimations().length),
    "the window is still on its way out"
  ).toBeGreaterThan(0);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(floating).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  expect(mutated()).toBe(false);
});

test("nothing sticks to the bottom, and Enter in the filter is not Save", async ({ page }) => {
  const mutated = trackMutations(page);
  await editWaypoint(page, await firstWaypointRow(page), waypoints[0].code, "Name", "E2E Filter");
  await expect(saveButton(page)).toBeEnabled();

  // The filter is the bar's second layer, so it is inside the bar's form.
  const filter = page.getByRole("searchbox", { name: "Filter waypoints" });
  await filter.fill("E2E Filter");
  await expect(page.getByText(`1 of ${waypoints.length} match`)).toBeVisible();
  await filter.press("Enter");
  await expect(page.getByText(`1 of ${waypoints.length} match`)).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Save is in the bar at the top, not in a bar at the foot of the screen.
  const save = (await saveButton(page).boundingBox())!;
  expect(save.y, "Save is in the page bar").toBeLessThan(80);
  const stuck = await page.evaluate(() =>
    [...document.querySelectorAll("main *")].filter((el) => {
      const style = getComputedStyle(el);
      return (
        (style.position === "sticky" || style.position === "fixed") &&
        style.bottom === "0px" &&
        style.top === "auto" &&
        el.getBoundingClientRect().height > 0
      );
    }).length
  );
  expect(stuck, "nothing is stuck to the bottom of the screen").toBe(0);

  expect(mutated()).toBe(false);
});

// DESKTOP_ONLY: a coarse pointer gets hosted links instead of client-side
// downloads (WaypointDeviceExport).
test("device export: the Download row lists every format", { tag: DESKTOP_ONLY }, async ({ page }) => {
  const mutated = trackMutations(page);
  await barAction(page, "Download");
  // The formats are a second menu, behind the row.
  const formats = page
    .getByRole("menu")
    .filter({ has: page.getByRole("menuitem", { name: "SeeYou (.cup)" }) });
  await expect(formats).toBeVisible();
  // The swap row, all 8 engine export formats (WAYPOINT_EXPORT_FORMATS), then
  // the SkySight steps.
  await expect(formats.getByRole("menuitem")).toHaveCount(10);
  await expect(formats.getByRole("menuitem").last()).toHaveText("Use in SkySight");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(mutated()).toBe(false);
});

// DESKTOP_ONLY: fine pointer only, for the same reason as the test above.
test("device export: the formats menu carries its own swap row", { tag: DESKTOP_ONLY }, async ({
  page,
}) => {
  const mutated = trackMutations(page);
  await expect(page.getByRole("checkbox", { name: /Swap code & name/ })).toHaveCount(0);

  await barAction(page, "Download");
  await page.getByRole("menuitem", { name: "Swap code & name: off" }).click();
  // The row says what it is set to the next time the menu is opened.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await barAction(page, "Download");
  await expect(page.getByRole("menuitem", { name: "Swap code & name: on" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "SeeYou (.cup)" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // One piece of state behind both: the QR section opens already swapped.
  await barAction(page, "QR code");
  await expect(page.getByRole("checkbox", { name: /Swap code & name/ })).toBeChecked();

  expect(mutated()).toBe(false);
});

test("leaving the editor by a link asks; going between its pages does not", async ({ page }) => {
  const mutated = trackMutations(page);
  const code = waypoints[0].code;
  await editWaypoint(page, await firstWaypointRow(page), code, "Name", "E2E Unsaved");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Into a waypoint's page and back out by the bar's Back: the editor's own
  // pages, so nothing asks.
  await openWaypoint(page, await firstWaypointRow(page), code);
  await page.getByRole("link", { name: "Back to Waypoints" }).click();
  await onEditorList(page, waypoints.length);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(await firstWaypointRow(page)).toContainText("E2E Unsaved");

  // Out of the editor: asked. Keep editing stays, with the edit. The trail's
  // links are in the markup but visually hidden (the title's menu is the way
  // to them), so the link is clicked where it is rather than aimed at.
  const competitions = page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Competitions", exact: true });
  await competitions.evaluate((a: HTMLElement) => a.click());
  const dialog = page.getByRole("alertdialog");
  await expect(
    dialog.getByText("This page has unsaved changes. Leaving will discard them.")
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/waypoints$/);
  await expect(await firstWaypointRow(page)).toContainText("E2E Unsaved");

  // Discard: the navigation proceeds, and the draft really is gone — the
  // waypoints come back as saved.
  await competitions.evaluate((a: HTMLElement) => a.click());
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(/\/comp$/);
  await page.goto(`/comp/${compId}/waypoints`);
  await onEditorList(page, waypoints.length);
  await expect(page.getByText("Unsaved changes")).toBeHidden();
  await expect(await firstWaypointRow(page)).not.toContainText("E2E Unsaved");

  expect(mutated()).toBe(false);
});

/**
 * Back is the browser's, and means "not now": it leaves the editor without a
 * question, and the draft is there when the reader comes back. (Until #811 a
 * history entry held by the page asked on Back instead; the overlays rule in
 * docs/interaction-guide.md retired that machinery, and with the draft in storage there is
 * nothing for Back to lose.)
 */
test("Back leaves the editor without asking, and the draft waits for Forward", async ({
  page,
}) => {
  const mutated = trackMutations(page);
  const compUrl = await reachWaypointsFromCompPage(page);
  await editWaypoint(page, await firstWaypointRow(page), waypoints[0].code, "Name", "E2E Later");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(compUrl);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await page.goForward();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("E2E Later");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  expect(mutated()).toBe(false);
});

/**
 * The map at full size is a page (guide 2.1), and the SAME map: the list and
 * it are one component, so the router keeps the map's element, with its view
 * and whether it is armed to place a point. The draft goes there and back.
 */
test("Expand map opens the map's own page with the SAME map, and the draft goes with it", async ({
  page,
}) => {
  const mutated = trackMutations(page);
  await editWaypoint(page, await firstWaypointRow(page), waypoints[0].code, "Name", "E2E Full");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const map = page.getByRole("region", { name: "Waypoint map" });
  const expand = page.getByRole("link", { name: "Expand map" });
  // Side by side the map is a column of the page, and on a phone it starts
  // in its place above the list: no window and no fold either way, and the
  // same "larger" in its corner.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("[data-floating]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide map", exact: true })).toHaveCount(0);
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

  // Armed on the list, the full-size page opens armed: in the URL, so coming
  // back from Add waypoint finds it armed.
  await barAction(page, "Add from map");
  await expect(page.getByText("Tap the map to place…")).toBeVisible();
  await expand.click();
  await expect(page).toHaveURL(/\/waypoints\/map\?add=1$/);
  await expect(h1(page, "Waypoint map")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(map).toBeVisible();
  expect(await mark(), "the same map element").toBe(before);
  await expect(page.getByText("Tap the map to place…")).toBeVisible();
  await expect(page.getByText(`${waypoints.length} waypoints · nothing is saved`)).toBeVisible();

  // The page is the bar and the map, edge to edge: it does not scroll, and
  // there is no Done — the bar's Back does that.
  const box = (await map.boundingBox())!;
  expect(box.width, "the map is as wide as the screen").toBe(page.viewportSize()!.width);
  await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight
    ),
    "the map page does not scroll"
  ).toBeLessThanOrEqual(1);
  await expectNoSidewaysScroll(page);

  // Its own Stop, and the bar's row, disarm it; the bar's row arms it again.
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("Tap the map to place…")).toHaveCount(0);
  await expect(page).toHaveURL(/\/waypoints\/map$/);
  await barAction(page, "Add from map");
  await expect(page).toHaveURL(/\/waypoints\/map\?add=1$/);
  await barAction(page, "Stop adding from map");
  await expect(page).toHaveURL(/\/waypoints\/map$/);

  // "Smaller", in the map's top right corner, goes back to the list: the
  // same map again, and the draft. The arming stayed on the page it went to.
  const shrink = page.getByRole("button", { name: "Shrink map" });
  const at = (await shrink.boundingBox())!;
  expect(box.x + box.width - (at.x + at.width), "against the right edge").toBeLessThan(12);
  expect(at.y - box.y, "against the top of the map").toBeLessThan(12);
  await shrink.click();
  await onEditorList(page, waypoints.length);
  expect(await mark(), "still the same map element").toBe(before);
  // Back in its place in the page, on a phone too.
  await expect(page.locator("[data-floating]")).toHaveCount(0);
  await expect(page.getByText("Tap the map to place…")).toHaveCount(0);
  await expect(await firstWaypointRow(page)).toContainText("E2E Full");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // A reload stands on the full-size page, and Back returns, draft and all.
  await expand.click();
  await expect(page).toHaveURL(/\/waypoints\/map$/);
  await page.reload();
  await expect(h1(page, "Waypoint map")).toBeVisible({ timeout: 20_000 });
  await expect(map).toBeVisible();
  await page.goBack();
  await onEditorList(page, waypoints.length);
  await expect(await firstWaypointRow(page)).toContainText("E2E Full");

  // And so does the bar's Back.
  await expand.click();
  await expect(page).toHaveURL(/\/waypoints\/map$/);
  await page.getByRole("link", { name: "Back to Waypoints" }).click();
  await onEditorList(page, waypoints.length);

  expect(mutated()).toBe(false);
});

test("an organiser keeps Save in the bar and Download in ⋯", async ({ page }) => {
  await expect(saveButton(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download waypoints" })).toHaveCount(0);
  expect(await barActionLabels(page)).toContain("Download");
});

test("the device rows follow the SAVED set, not the editor's rows", async ({ page }) => {
  // A file parsed into the editor is not yet on the server, so the device
  // rows — whose links are hosted endpoints — must not offer it.
  const deviceRows = async () =>
    (await barActionLabels(page)).filter(
      (l) => DEVICE_FILES.test(l) || l === "QR code" || l === "Area map (PDF)"
    );
  const origRes = await page.request.get(`/api/comp/${compId}/waypoints`);
  expect(origRes.ok()).toBe(true);
  const original = (await origRes.json()) as { waypoints: Waypoint[] };

  try {
    const emptied = await page.request.put(`/api/comp/${compId}/waypoints`, {
      data: { waypoints: [] },
    });
    expect(emptied.ok()).toBe(true);
    await page.reload();
    await onEditorList(page, 0);

    expect(await deviceRows()).toEqual([]);

    // Adding a waypoint in the editor does NOT bring them back — only a save does.
    await barAction(page, "Add waypoint");
    await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("textbox", { name: "Code" }).fill("E2E2");
    await fillCoords(page, "-36.5, 148.2");
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    await onEditorList(page, 1);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    expect(await deviceRows()).toEqual([]);

    await saveButton(page).click();
    // Not `toBeDisabled()` alone: the kit's Save is busy, and so disabled,
    // while the save is still in flight, before the saved set moves. The
    // toast is the save landing; the menu is read after it.
    await expect(page.getByText("Saved 1 waypoint", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(saveButton(page)).toBeDisabled();
    await expect.poll(deviceRows).toHaveLength(3);
  } finally {
    const restore = await page.request.put(`/api/comp/${compId}/waypoints`, {
      data: { waypoints: original.waypoints },
    });
    expect(restore.ok()).toBe(true);
  }
});

test("waypoints that fail to load are said to, not shown as none, and offer no Save", async ({
  page,
}) => {
  // A failure to ask is not an answer (#481): an empty editor here offered a
  // Save that would have replaced the real set with nothing.
  await page.route("**/api/comp/*/waypoints", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 503, contentType: "text/plain", body: "unavailable" })
      : route.fallback()
  );
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(page.getByText("Could not load the waypoints. Reload the page to try again.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(saveButton(page)).toHaveCount(0);
  await expect(page.getByText("No waypoints")).toHaveCount(0);
});

test("the map's own page gives a point's coordinates: a long press on a phone, a right-click on a desktop", async ({
  page,
  context,
  isMobile,
}) => {
  await installMapbox(context);
  await page.goto(`/comp/${compId}/waypoints/map`);
  await expect(h1(page, "Waypoint map")).toBeVisible({ timeout: 20_000 });
  const map = page.getByRole("region", { name: "Waypoint map" });
  const canvas = map.locator(".mapboxgl-canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const popup = map.locator(".mapboxgl-popup");

  // The map answers once its style is in; until then a press finds nothing
  // listening, so press until it does.
  await expect(async () => {
    const at = await canvasPoint(canvas, 0.5, 0.45);
    if (isMobile) await longPress(page, at, 900);
    else await page.mouse.click(at.x, at.y, { button: "right" });
    await expect(popup.locator(".coord-copy-text")).toHaveText(COORDS, { timeout: 2_000 });
  }).toPass({ timeout: 40_000 });

  // Lifting the finger is not a tap: it neither closes the popup nor picks
  // the waypoint under it (which would open that waypoint's page).
  await page.waitForTimeout(400);
  await expect(popup).toBeVisible();
  await expect(page).toHaveURL(/\/waypoints\/map$/);
  await expect(popup.getByRole("button", { name: /^Copy coordinates/ })).toBeVisible();
  await expect(popup.getByRole("link", { name: "Open in Google Maps (new tab)" })).toBeVisible();
  await expect(popup.getByRole("link", { name: "Open in Apple Maps (new tab)" })).toBeVisible();

  // An organiser can add the point to this comp's waypoints. Inside the
  // editor, Add goes back the way it came (no `from=map`), as Add from map does.
  const point = (await popup.locator(".coord-copy-text").textContent())!;
  const add = popup.getByRole("link", { name: `Add waypoint to ${COMP_NAME}`, exact: true });
  await expect(add).toBeVisible({ timeout: 15_000 });
  // Dispatched, not clicked: the map fits itself to the waypoints once they
  // load, which can carry a point pressed before then out of the view.
  await add.dispatchEvent("click");
  await expect(page).toHaveURL(/\/waypoints\/new\?/);
  expect(new URL(page.url()).searchParams.get("from")).toBeNull();
  await expect(h1(page, "Add waypoint")).toBeVisible();
  const [lat, lon] = point.split(", ");
  const coords = coordsFields(page);
  await expect(coords.lat).toHaveValue(lat);
  await expect(coords.lon).toHaveValue(lon);
});

test("a point from a map outside the editor: choose the comp, and Add lands on the list, unsaved", async ({
  page,
}) => {
  // Where the point popup on a personal track sends an organiser who manages
  // more than one competition (analysis/map-add-waypoint.ts).
  const at = "-36.181000, 147.969000";
  const pick = JSON.stringify({ elevation: 712, placeName: "Popup Point" });
  await page.goto(`/add-waypoint?at=${encodeURIComponent(at)}&pick=${encodeURIComponent(pick)}`);
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Popup Point").first()).toBeVisible();

  // The super admin manages every comp, this one among them.
  const row = page.locator(`a[href*="-${compId}/waypoints/new?"]`).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();

  // The comp's Add waypoint page, filled from what the map said.
  await expect(page).toHaveURL(/\/waypoints\/new\?.*from=map/);
  await expect(h1(page, "Add waypoint")).toBeVisible({ timeout: 20_000 });
  const coords = coordsFields(page);
  await expect(coords.lat).toHaveValue("-36.181000");
  await expect(coords.lon).toHaveValue("147.969000");
  await expect(page.getByRole("textbox", { name: /^Name/ })).toHaveValue("Popup Point");

  // Add goes on to the list, where Save is, rather than back to the map.
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await onEditorList(page, waypoints.length + 1);
  await expect(page.getByText(/^Added .*\. Save to keep it\.$/)).toBeVisible();
  await expect(saveButton(page)).toBeEnabled();
  // Nothing is sent: the server still has the set as it was.
  const saved = await page.request.get(`/api/comp/${compId}/waypoints`);
  expect(((await saved.json()) as { waypoints: unknown[] }).waypoints).toHaveLength(waypoints.length);
});

test("anonymous visitors get the same list, read-only, and no editor pages", async ({
  page,
  isMobile,
}) => {
  await page.context().clearCookies();
  await page.reload();
  await expect(h1(page, "Waypoints")).toBeVisible();

  // The SAME list an admin gets, named apart and with nothing behind a row.
  const list = page.getByRole("grid", { name: "Waypoints", exact: true });
  await expect(list).toBeVisible({ timeout: 15_000 });
  const row = list.getByRole("row").filter({ hasText: waypoints[0].code }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(`${waypoints[0].altitude} m`);
  const pin = row.getByRole("button", { name: /Show .* on the map/ });
  await expect(pin).toBeVisible();
  await expectBigEnoughToTap(pin);

  // The whole row flies the map; nothing opens and nothing navigates.
  const here = page.url();
  await expect(row).toHaveCSS("cursor", "pointer");
  await row.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(here);

  await expectNoSidewaysScroll(page);

  // No admin chrome, no Tabulator: ⋯ holds what is at the foot of the page
  // and nothing else; and there is no Save.
  expect(await barActionLabels(page)).toEqual(["QR code", "Area map (PDF)", "Scores"]);
  // Where an organiser has Save, a visitor has Download, over the formats.
  const download = page.getByRole("button", { name: "Download waypoints", exact: true });
  await expectBigEnoughToTap(download);
  await download.click();
  const cup = page.getByRole("menuitem", { name: "SeeYou (.cup)", exact: true });
  await expect(cup).toBeVisible();
  if (isMobile) {
    await expect(cup).toHaveAttribute("href", `/api/comp/${compId}/waypoints/seeyou-cup`);
    await page.keyboard.press("Escape");
  } else {
    const [file] = await Promise.all([page.waitForEvent("download"), cup.click()]);
    expect(file.suggestedFilename()).toMatch(/-waypoints\.cup$/);
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
  // The map to print is public like the waypoints (results-record/waypoints-map.ts).
  const pdf = await page.request.get(`/comp/${compId}/waypoints.pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toMatch(/^attachment; filename=".+-waypoints-\d{4}-\d{2}-\d{2}\.pdf"$/);
  await expect(page.getByRole("link", { name: "Add waypoint" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  // The map at full size is everyone's, read-only for a visitor. Its way
  // there is in the corner of the map in the page, at every width.
  await expect(page.getByRole("region", { name: "Waypoint map" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Expand map" })).toBeVisible();
  await expect(page.locator(".tabulator")).toHaveCount(0);
  // The filter is in the bar for a visitor too.
  await expect(page.getByRole("searchbox", { name: "Filter waypoints" })).toBeVisible();

  // The editor's pages are the organisers': a visitor is sent to the list.
  for (const sub of ["1", "new", "altitudes"]) {
    await page.goto(`/comp/${compId}/waypoints/${sub}`);
    await expect(page).toHaveURL(/\/waypoints$/, { timeout: 20_000 });
    await expect(page.getByRole("grid", { name: "Waypoints", exact: true })).toBeVisible();
  }

  // The map's own page is not one of those: a visitor reads it, with no way
  // to add a point, and its "smaller" goes to the list.
  await page.goto(`/comp/${compId}/waypoints/map`);
  await expect(page.getByRole("heading", { level: 1, name: "Waypoint map" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("region", { name: "Waypoint map" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add from map" })).toHaveCount(0);
  await page.getByRole("button", { name: "Shrink map" }).click();
  await expect(page).toHaveURL(/\/waypoints$/);
});
