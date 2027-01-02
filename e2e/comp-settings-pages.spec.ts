/**
 * The hierarchical competition settings pages (/comp/:id/settings[/:group]) —
 * the mobile-first replacement for the old 21-control settings dialog: an
 * index of grouped rows, a focused sub-page per group, explicit Save per
 * page, and the unsaved-changes guard shared with /settings.
 *
 * What this spec pins:
 * - the index rows and their current-value summaries, and that a group save
 *   PATCHes ONLY that group's fields (the server diffs per field, so a page
 *   sending another group's values would silently widen every save);
 * - the Discard/Keep navigation guard on a dirty sub-page, reached by a link
 *   click, and the browser's own question on a reload — while Back is the
 *   browser's Back and leaves without asking (#817);
 * - the whole journey with no horizontal overflow — the point of the
 *   restructure;
 * - non-admin fallback and the unknown-group 404.
 *
 * Runs against its own comp (named through e2eCompName so the pre-run sweep
 * can catch strays) with a dedicated fixture admin, so nothing here touches
 * the seeded sample comp other specs read.
 *
 * In the `mobile` project too (e2e/fixtures/mobile.ts): these pages were built
 * mobile-first, so a desktop-only pass would exercise them at the one width
 * they were not designed for.
 */
import { test, expect, PHONE_ONLY, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { e2eCompName, SUPER_ADMIN } from "./fixtures/stack";

const ADMIN_USER = {
  name: "Comp Settings Fixture",
  email: "comp-settings@test.local",
};
const VISITOR_USER = {
  name: "Comp Settings Visitor",
  email: "comp-settings-visitor@test.local",
};
const COMP_NAME = e2eCompName("Comp Settings Pages");

let compId: string;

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
  // Public, so the visitor test reaches the admin-only notice rather than a
  // hidden comp's 404.
  const created = await api.post("/api/comp", {
    data: { name: COMP_NAME, category: "hg", pilot_classes: ["open"], test: false },
  });
  expect(created.ok(), await created.text()).toBe(true);
  compId = ((await created.json()) as { comp_id: string }).comp_id;
  await api.dispose();
});

test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: baseUrl() });
  await api.post("/api/auth/dev-login", { data: ADMIN_USER });
  if (compId) await api.delete(`/api/comp/${compId}`);
  await api.dispose();
});

test("a visitor is sent to the competition, signed in or not, and an unknown group 404s", async ({
  page,
}) => {
  // Before any admin test hides or reshapes the comp: a signed-in non-admin
  // reaching the URL is sent to the competition itself, and told why.
  await devLogin(page, VISITOR_USER);
  await page.goto(`/comp/${compId}/settings`);
  await expect(page.getByText("That page is for the competition’s organisers.")).toBeVisible({ timeout: 20_000 });
  await expect(page).not.toHaveURL(/\/settings/);
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveCount(0);

  // Signed out, the same — told to sign in if they are an organiser.
  await page.context().clearCookies();
  await page.goto(`/comp/${compId}/settings`);
  await expect(
    page.getByText("That page is for the competition’s organisers. Sign in if you are one.")
  ).toBeVisible({ timeout: 20_000 });
  await expect(page).not.toHaveURL(/\/settings/);

  // An unknown group is a dead URL, not an empty page.
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/nonsense`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("the index groups the settings; a group save PATCHes only its own fields", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings`);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

  // The four group rows, each carrying a current-value summary. Scoped to
  // main: the Shell footer also carries a "Scoring" link, and substring name
  // matching would resolve both (strict-mode violation).
  const main = page.getByRole("main");
  const general = main.getByRole("link", { name: /^General/ });
  await expect(general).toContainText(COMP_NAME);
  await expect(main.getByRole("link", { name: /^Pilot classes/ })).toContainText(
    "open"
  );
  await expect(main.getByRole("link", { name: /^Scoring/ })).toContainText("GAP");
  const access = main.getByRole("link", { name: /^Access/ });
  await expect(access).toContainText("Open registration");
  // The destructive action is a row on the index, not a hidden sub-page.
  await expect(
    page.getByRole("button", { name: "Delete competition" })
  ).toBeVisible();

  // Into a group, change one thing, save.
  await access.click();
  await expect(page.getByRole("heading", { name: "Access", exact: true })).toBeVisible();
  // Close Date's calendar is ON THE PAGE, not behind a trigger: day cells are
  // present without anything being opened, and there is no "Open calendar"
  // button at all. (The lazy picker chunk has to arrive first, hence the
  // generous timeout.)
  await expect(main.getByRole("gridcell").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Open calendar" })).toHaveCount(0);

  const box = page.getByLabel("Let pilots register themselves by submitting a track");
  await expect(box).toBeChecked();
  // Click the visible label, not the input: the kit hides the real checkbox
  // under a styled span (rac gotcha #13).
  await page
    .getByText("Let pilots register themselves by submitting a track")
    .click();
  await expect(box).not.toBeChecked();

  const [patch] = await Promise.all([
    page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes("/api/comp/")
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  // ONLY the Access group's fields travel — the server diffs per field, so a
  // page that also sent name/classes/gap_params would quietly turn every
  // Access save into a whole-comp save.
  const body = patch.postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual([
    "admin_emails",
    "close_date",
    "open_igc_upload",
    "open_registration",
    "test",
  ]);
  expect(body.open_registration).toBe(false);

  // A successful save lands back on the index, and the row's summary reads
  // the new state.
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: /^Access/ })).toContainText(
    "Admins add pilots"
  );
});

test("General edits the organiser's notes, and the comp page shows them with safe links", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/general`);
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();

  const notes = page.getByLabel("Notes for every pilot");
  await expect(notes).toHaveValue("");
  await notes.fill(
    "Briefing 9:30 at the launch shelter.\n" +
      "Tracking: https://puretrack.io/g/e2e.\n" +
      "Not a link: javascript:alert(1)"
  );

  const [patch] = await Promise.all([
    page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes("/api/comp/")
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  expect((patch.postDataJSON() as Record<string, unknown>).organiser_notes).toBe(
    "Briefing 9:30 at the launch shelter.\nTracking: https://puretrack.io/g/e2e.\nNot a link: javascript:alert(1)"
  );
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

  await page.goto(`/comp/${compId}`);
  const shown = page.getByTestId("organiser-notes");
  await expect(shown).toContainText("Briefing 9:30 at the launch shelter.");
  // The web address is a link, minus the full stop that ends its sentence,
  // opening in a new tab that cannot reach back; the script stays text.
  const links = shown.getByRole("link");
  await expect(links).toHaveCount(1);
  await expect(links).toHaveText("https://puretrack.io/g/e2e");
  await expect(links).toHaveAttribute("href", "https://puretrack.io/g/e2e");
  await expect(links).toHaveAttribute("target", "_blank");
  await expect(links).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
  await expect(shown).toContainText("Not a link: javascript:alert(1)");
});

test("Scoring sets how many of a team's pilots count, and blank counts them all", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/scoring`);
  const count = page.getByRole("textbox", { name: "Pilots counted for each team on a task" });
  await expect(count).toHaveValue("");
  await count.fill("2");
  await count.blur();
  await expectNoSidewaysScroll(page);
  const [patch] = await Promise.all([
    page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/api/comp/")),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  expect((patch.postDataJSON() as Record<string, unknown>).team_best_count).toBe(2);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

  await page.goto(`/comp/${compId}/settings/scoring`);
  await expect(count).toHaveValue("2");
  await count.fill("");
  await count.blur();
  const [cleared] = await Promise.all([
    page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/api/comp/")),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  expect((cleared.postDataJSON() as Record<string, unknown>).team_best_count).toBeNull();
});

/**
 * Save is in the bar, and live only while there is something to commit
 * (issue #863). One exception, held by comp-creation.spec.ts: on a competition
 * whose settings nobody has saved yet, an untouched Save is the review the
 * setup guide asks for, so it stays live until the first save.
 */
test("Save is live only while something has changed; Scoring's reset is under More actions", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  // Any save marks the settings reviewed. Said here, not left to an earlier
  // test: a retry starts from a new competition.
  const reviewed = await page.request.patch(`/api/comp/${compId}`, {
    data: { name: COMP_NAME },
  });
  expect(reviewed.ok(), await reviewed.text()).toBe(true);

  await page.goto(`/comp/${compId}/settings/scoring`);
  await expect(page.getByRole("heading", { name: "Scoring", exact: true })).toBeVisible();
  const save = page.getByRole("button", { name: "Save" }).first();
  await expect(save).toBeDisabled();
  // A form: Cancel is the way out, where a read page has Back.
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();

  const advanced = page.getByText("Advanced scoring settings");
  await advanced.click();
  const nominalTime = page.getByRole("textbox", { name: "Nominal time (min)" });
  const original = await nominalTime.inputValue();
  // Nothing to save yet, so the foot of the form has no Save either.
  const footSave = page.locator("[data-foot-commit]").getByRole("button", { name: "Save" });
  await expect(footSave).toHaveCount(0);
  await nominalTime.fill("77");
  await nominalTime.blur();
  await expect(save).toBeEnabled();
  // Now there is, and it is at the foot as well as in the bar.
  await expect(footSave).toBeVisible();

  // Folded away again: the reset opens Advanced, so the reader sees what it
  // changed. It is the page's one other action, so it is under ⋯.
  await advanced.click();
  await expect(nominalTime).toBeHidden();
  await expect(page.getByRole("button", { name: "Reset to defaults" })).toHaveCount(0);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Reset to defaults" }).click();
  await expect(nominalTime).toBeVisible();
  await expect(nominalTime).toHaveValue(original);
});

test("Cancel does nothing while a save is in flight", async ({ page }) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/general`);
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
  await page.getByLabel("Name").fill(`${COMP_NAME} (in flight)`);

  // Hold the save's request, so the commit stays in flight.
  let held: (() => Promise<void>) | null = null;
  const arrived = new Promise<void>((resolve) => {
    void page.route(`**/api/comp/${compId}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      held = () => route.abort();
      resolve();
    });
  });
  await page.getByRole("button", { name: "Save" }).first().click();
  await arrived;

  // Cancel neither asks nor leaves: leaving now would leave twice once the
  // save landed.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/general$/);

  // The request never gets an answer: nothing is saved, and the page says so.
  await held!();
  await expect(page.getByText(/could not reach|check your connection/i).first()).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/general$/);
});

test("leaving a dirty sub-page is guarded: Keep stays, Discard leaves", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/general`);
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();

  const name = page.getByLabel("Name");
  await name.fill(`${COMP_NAME} (edited)`);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeEnabled();

  // Cancel asks before it throws a change away. Keep editing: still here,
  // edit retained.
  await page.getByRole("button", { name: "Cancel" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Discard changes?")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
  await expect(name).toHaveValue(`${COMP_NAME} (edited)`);

  // A link out asks the same question: the title's menu is the trail now
  // (the "Breadcrumb" landmark is still in the markup, visually hidden).
  await page.getByRole("button", { name: "General settings: go to another page" }).click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(dialog.getByText("Discard changes?")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toBeHidden();
  await expect(name).toHaveValue(`${COMP_NAME} (edited)`);

  // Discard: Cancel leaves for the index, and nothing was saved.
  await page.getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard changes" })
    .click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: /^General/ })
  ).toContainText(COMP_NAME);
});

/**
 * Back is the browser's Back, on a dirty sub-page too (#817; docs/interaction-guide.md, "No
 * full-screen overlays"). The guard asks before a link (above), a reload or a
 * tab close — never on Back. It used to: it held a history entry of its own
 * while the form was dirty so that Back could be answered with a question,
 * and that imitation of navigation is what was deleted. These pages keep no
 * draft, so Back leaves the edits behind, as any web form does.
 */
test("Back on a dirty sub-page leaves without asking; a reload still asks", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  // Arrive through the index rather than by `goto`, so the press has a real
  // route to return to instead of unloading the document.
  await page.goto(`/comp/${compId}/settings`);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: /^General/ }).click();
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();

  const name = page.getByLabel("Name");
  await name.fill(`${COMP_NAME} (reload)`);
  await expect(page.getByRole("button", { name: "Save" }).first()).toBeEnabled();

  // A reload with unsaved edits asks first: the browser's own "Leave site?"
  // (beforeunload). Answered "stay", the edits are still there.
  const asked = page.waitForEvent("dialog");
  void page.reload().catch(() => {});
  const leave = await asked;
  expect(leave.type()).toBe("beforeunload");
  await leave.dismiss();
  await expect(name).toHaveValue(`${COMP_NAME} (reload)`);

  // Back does not ask. One press is one page: the index, with nothing saved.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^General/ })
  ).toContainText(COMP_NAME);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^General/ })
  ).not.toContainText("(reload)");
});

/**
 * The settings pages are the kit form (rac/form.tsx through
 * rac/form-page.tsx), and `e2e/forms.spec.ts` holds the kit's rules.
 * What is pinned here is these pages' own half: their fields carry the names
 * the server's refusals are about, so a refusal lands under its field rather
 * than in a toast that fades.
 */
test("a refused save lands under the field it is about, focused, and never as a toast", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/access`);
  const heading = page.getByRole("heading", { name: "Access", exact: true });
  await expect(heading).toBeVisible();

  // The server refuses one ADDRESS ("admin_emails.1"); it belongs under the
  // field the whole list is typed in.
  const admins = page.getByRole("textbox", { name: "Admin emails" });
  const typed = `${ADMIN_USER.email}, not-an-email`;
  await admins.fill(typed);
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().includes("/api/comp/")
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  expect(res.status()).toBe(400);

  await expect(admins).toHaveAttribute("aria-invalid", "true");
  await expect(admins).toHaveAccessibleDescription(/Invalid email address/);
  await expect(admins).toBeFocused();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  // Nothing typed is lost, and the page stays put.
  await expect(heading).toBeVisible();
  await expect(admins).toHaveValue(typed);

  // Editing the field clears its error.
  await admins.fill(ADMIN_USER.email);
  await expect(admins).not.toHaveAttribute("aria-invalid", "true");
});

test("Access: an address with no account is named, and the admins are credited in the order typed", async ({
  page,
}) => {
  // The super admin runs this one, so it also pins that they are credited.
  await devLogin(page, SUPER_ADMIN);
  // The "&" would cut the email's subject short if it were not encoded.
  const name = e2eCompName("Admin order & credit");
  const created = await page.request.post("/api/comp", {
    data: { name, category: "hg", pilot_classes: ["open"], test: false },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { comp_id: id } = (await created.json()) as { comp_id: string };

  const credit = page.locator("#admins");
  await page.goto(`/comp/${id}`);
  await expect(credit).toHaveText(`Organised by ${SUPER_ADMIN.name}`);
  await expect(credit.getByRole("link")).toHaveAttribute(
    "href",
    `mailto:${SUPER_ADMIN.email}?subject=${encodeURIComponent(name)}`
  );

  const admins = page.getByRole("textbox", { name: "Admin emails" });
  const save = page.getByRole("button", { name: "Save" }).first();
  await page.goto(`/comp/${id}/settings/access`);
  await admins.fill(`${SUPER_ADMIN.email}, nobody@test.local`);
  await save.click();
  await expect(admins).toHaveAccessibleDescription(/No GlideComp account uses nobody@test\.local\./);
  await expect(admins).toBeFocused();

  // Both ways round: one of them is always the order of the accounts' ids.
  for (const [first, second] of [
    [SUPER_ADMIN, ADMIN_USER],
    [ADMIN_USER, SUPER_ADMIN],
  ]) {
    const typed = `${first.email}, ${second.email}`;
    await page.goto(`/comp/${id}/settings/access`);
    await admins.fill(typed);
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "PATCH" && r.url().includes("/api/comp/")
      ),
      save.click(),
    ]);
    expect(res.status()).toBe(200);
    await page.goto(`/comp/${id}`);
    await expect(credit).toHaveText(`Organised by ${first.name} and ${second.name}`);
    await page.goto(`/comp/${id}/settings/access`);
    await expect(admins).toHaveValue(typed);
  }

  await page.request.delete(`/api/comp/${id}`);
});

test("Scoring: a refused GAP parameter unfolds Advanced and lands under its own field", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  await page.goto(`/comp/${compId}/settings/scoring`);
  await expect(page.getByRole("heading", { name: "Scoring", exact: true })).toBeVisible();

  // A nominal time of 0 passes the field's own bounds and is refused by the
  // server as `gap_params.nominalTime` — the page's `fieldNames` is what puts
  // that under "Nominal time (min)".
  const advanced = page.getByText("Advanced scoring settings");
  await advanced.click();
  // The textbox, not the steppers beside it, which the label names too.
  const nominalTime = page.getByRole("textbox", { name: "Nominal time (min)" });
  await nominalTime.fill("0");
  // Folded away again before Save: the field with the problem must not stay
  // hidden behind the disclosure.
  await advanced.click();
  await expect(nominalTime).toBeHidden();

  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().includes("/api/comp/")
    ),
    page.getByRole("button", { name: "Save" }).first().click(),
  ]);
  expect(res.status()).toBe(400);
  expect(((await res.json()) as { field?: string }).field).toBe("gap_params.nominalTime");

  await expect(nominalTime).toBeVisible();
  await expect(nominalTime).toHaveAttribute("aria-invalid", "true");
  await expect(nominalTime).not.toHaveAccessibleDescription("");
  await expect(nominalTime).toBeFocused();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
});

test("the whole journey fits a phone: no horizontal overflow", { tag: PHONE_ONLY }, async ({
  page,
}) => {
  // The viewport used to be set here, by hand, at 390×844. It comes from the
  // `mobile` project now (issue #643) — which also brings touch, a mobile user
  // agent and `(pointer: coarse)`, none of which a resize gives you. The other
  // three tests in this file run in BOTH projects, so the pages themselves are
  // driven at a phone width regardless; what is left here is the assertion
  // that only means something there.
  await devLogin(page, ADMIN_USER);

  // Reviewed already, whatever ran before this (see the Save test above).
  const reviewed = await page.request.patch(`/api/comp/${compId}`, {
    data: { name: COMP_NAME },
  });
  expect(reviewed.ok(), await reviewed.text()).toBe(true);

  // Comp page → its title's menu → Settings → index.
  await page.goto(`/comp/${compId}`);
  await page.getByRole("button", { name: `${COMP_NAME}: go to another page` }).click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page, "the settings index");

  // Rows are comfortably tappable (44px minimum target).
  const general = page.getByRole("main").getByRole("link", { name: /^General/ });
  const rowBox = await general.boundingBox();
  expect(rowBox).not.toBeNull();
  expect(rowBox!.height).toBeGreaterThanOrEqual(44);

  // Index → sub-page, whose bar holds Cancel, the title and Save on one row
  // → an edit → Save → back on the index.
  await general.click();
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page, "the General sub-page");
  const save = page.getByRole("button", { name: "Save" }).first();
  await expect(save).toBeDisabled();
  for (const control of [save, page.getByRole("button", { name: "Cancel" })]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByLabel("Notes for every pilot").fill("Briefing 9:30 at the launch shelter.");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page, "the settings index after saving");
});

/**
 * A class that comes off the competition comes off its tasks in the same save,
 * and the save asks first, because it changes something the form does not
 * show (docs/interaction-guide.md 5.6). Until 2026-12 the class stayed on every
 * task, still scored and still published; the task settings hid it, and their
 * next save dropped it without a word.
 *
 * A task with no other class keeps it: the task list warns, and that task's
 * settings show the class, ticked, with a line that says what it is.
 *
 * Also holds 5.7 on the way: a task flown by two classes is ONE row of the
 * competition's task list.
 *
 * Its own competition, made and deleted here: it reshapes classes and tasks,
 * which every other test in this file reads.
 */
test("removing a pilot class asks first, takes it off the tasks, and warns where it could not", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  const created = await page.request.post("/api/comp", {
    data: {
      name: e2eCompName("Dropped Class"),
      category: "hg",
      pilot_classes: ["open", "floater"],
      test: false,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const ownComp = ((await created.json()) as { comp_id: string }).comp_id;

  try {
    const newTask = async (name: string, task_date: string, pilot_classes: string[]) => {
      const res = await page.request.post(`/api/comp/${ownComp}/task`, {
        data: { name, task_date, pilot_classes },
      });
      expect(res.ok(), await res.text()).toBe(true);
      return ((await res.json()) as { task_id: string }).task_id;
    };
    const shared = await newTask("Shared Day", "2020-12-01", ["open", "floater"]);
    const floaterOnly = await newTask("Floater Day", "2020-12-02", ["floater"]);

    // One row for the task both classes fly, and its second line says it is for all.
    await page.goto(`/comp/${ownComp}`);
    const sharedRow = page.locator(`#tasks a[href$="-${shared}"]`);
    await expect(sharedRow).toHaveCount(1);
    await expect(sharedRow).toContainText("All pilot classes");

    await page.goto(`/comp/${ownComp}/settings/classes`);
    const classes = page.getByLabel("Pilot classes", { exact: true });
    await classes.fill("open");
    const save = page.getByRole("button", { name: "Save" }).first();
    await save.click();

    // It counts the task it will change, not the one it will leave alone.
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Remove floater?")).toBeVisible();
    await expect(dialog).toContainText(
      "floater is scored on 1 task. Removing it also removes it from that task. " +
        "Pilots in floater will no longer be scored on it. Their tracks are kept."
    );

    // Declined: nothing is sent, and the page keeps the change.
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(classes).toHaveValue("open");
    await expect(
      page.getByRole("heading", { name: "Pilot classes", exact: true })
    ).toBeVisible();

    await save.click();
    const [patch] = await Promise.all([
      page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/api/comp/")),
      dialog.getByRole("button", { name: "Remove" }).click(),
    ]);
    expect((patch.postDataJSON() as Record<string, unknown>).pilot_classes).toEqual(["open"]);
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

    // The shared task lost the class. The task with no other class kept it,
    // and the task list says so, with nothing the button could remove.
    await page.goto(`/comp/${ownComp}`);
    await expect(sharedRow).toHaveCount(1);
    await expect(sharedRow).not.toContainText("floater");
    await page.getByRole("button", { name: /Task warnings/ }).click();
    const warning = page
      .locator("#tasks li")
      .filter({ hasText: "scores a class this competition no longer has: floater" });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("Floater Day");
    await expect(page.getByRole("button", { name: /^Remove floater from/ })).toHaveCount(0);

    // The button under the warning is for a competition that dropped a class
    // before a save cleared it. The API can no longer make that state, so the
    // page is shown one: the shared task, still carrying floater.
    const compRoute = `**/api/comp/${ownComp}`;
    await page.route(compRoute, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const res = await route.fetch();
      const body = (await res.json()) as {
        tasks: Array<{ task_id: string; pilot_classes: string[] }>;
      };
      for (const t of body.tasks) {
        if (t.task_id === shared) t.pilot_classes = ["open", "floater"];
      }
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(`/comp/${ownComp}`);
    await page.getByRole("button", { name: /Task warnings/ }).click();
    const remove = page.getByRole("button", { name: "Remove floater from 1 task" });
    await remove.click();
    await expect(dialog.getByText("Remove floater from 1 task?")).toBeVisible();
    await expect(dialog).toContainText(
      "Pilots in floater will no longer be scored on this task. Their tracks are kept."
    );
    // It sends the classes as they stand, then reads the competition again:
    // the real one, where the task no longer carries the class.
    await page.unroute(compRoute);
    const [sent] = await Promise.all([
      page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/api/comp/")),
      dialog.getByRole("button", { name: "Remove" }).click(),
    ]);
    expect(sent.postDataJSON()).toEqual({ pilot_classes: ["open"] });
    await expect(remove).toHaveCount(0);
    await expect(warning).toBeVisible();

    // Its settings list the class, ticked, and say what it is.
    await page.goto(`/comp/${ownComp}/task/${floaterOnly}/settings`);
    await expect(page.getByRole("checkbox", { name: /^floater/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "open", exact: true })).not.toBeChecked();
    await expect(page.getByRole("main")).toContainText(
      "This competition no longer has this class. Untick it to stop scoring it on this task."
    );
  } finally {
    await page.request.delete(`/api/comp/${ownComp}`);
  }
});

/**
 * A class the competition gains is on none of the tasks that exist, and its
 * pilots have no scores there. The save asks whether to add it to them, with
 * three ways to answer: add it to the tasks, add the class alone, or Cancel.
 * A task that is only for some classes is never changed (issue #1049).
 */
test("adding a pilot class offers it to the tasks that exist, and leaves a task for some classes alone", async ({
  page,
}) => {
  await devLogin(page, ADMIN_USER);
  const created = await page.request.post("/api/comp", {
    data: {
      name: e2eCompName("Added Class"),
      category: "hg",
      pilot_classes: ["open", "sport"],
      test: false,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const ownComp = ((await created.json()) as { comp_id: string }).comp_id;

  try {
    for (const [name, task_date, pilot_classes] of [
      ["Shared Day", "2020-12-01", ["open", "sport"]],
      ["Sport Day", "2020-12-02", ["sport"]],
    ] as const) {
      const res = await page.request.post(`/api/comp/${ownComp}/task`, {
        data: { name, task_date, pilot_classes },
      });
      expect(res.ok(), await res.text()).toBe(true);
    }
    const taskClasses = async () => {
      const res = await page.request.get(`/api/comp/${ownComp}`);
      const body = (await res.json()) as {
        tasks: Array<{ name: string; pilot_classes: string[] }>;
      };
      return Object.fromEntries(body.tasks.map((t) => [t.name, [...t.pilot_classes].sort()]));
    };

    const classes = page.getByLabel("Pilot classes", { exact: true });
    const save = page.getByRole("button", { name: "Save" }).first();
    const dialog = page.getByRole("alertdialog");
    const settings = page.getByRole("heading", { name: "Settings", exact: true });

    await page.goto(`/comp/${ownComp}/settings/classes`);
    await classes.fill("open, sport, floater");
    await save.click();
    await expect(dialog.getByText("Score floater on 1 existing task too?")).toBeVisible();
    await expect(dialog).toContainText(
      "Pilots in floater have no scores on this task until you do. " +
        "1 other task is only for some classes and stays as it is. " +
        "You can change this later in each task's settings."
    );

    // Escape is Cancel: nothing is sent, and the page keeps the change.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(classes).toHaveValue("open, sport, floater");

    await save.click();
    await dialog.getByRole("button", { name: "Add to tasks" }).click();
    await expect(settings).toBeVisible();
    expect(await taskClasses()).toEqual({
      "Shared Day": ["floater", "open", "sport"],
      "Sport Day": ["sport"],
    });

    // The class alone: the competition gains it and no task changes.
    await page.goto(`/comp/${ownComp}/settings/classes`);
    await classes.fill("open, sport, floater, kingpost");
    await save.click();
    await dialog.getByRole("button", { name: "Only add class" }).click();
    await expect(settings).toBeVisible();
    expect(await taskClasses()).toEqual({
      "Shared Day": ["floater", "open", "sport"],
      "Sport Day": ["sport"],
    });

    // One class off and one on asks twice, the removal first. The second
    // question is a dialog of its own, with the focus on its own button.
    await page.goto(`/comp/${ownComp}/settings/classes`);
    await classes.fill("open, sport, floater");
    await save.click();
    // No task carries kingpost, so there is nothing to ask.
    await expect(settings).toBeVisible();
    await page.goto(`/comp/${ownComp}/settings/classes`);
    await classes.fill("open, sport, kingpost");
    await save.click();
    await expect(dialog.getByText("Remove floater?")).toBeVisible();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(dialog.getByText("Score kingpost on 1 existing task too?")).toBeVisible();
    await expect(dialog).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: "Add to tasks" })).toBeFocused();
    await dialog.getByRole("button", { name: "Add to tasks" }).click();
    await expect(settings).toBeVisible();
    expect(await taskClasses()).toEqual({
      "Shared Day": ["kingpost", "open", "sport"],
      "Sport Day": ["sport"],
    });
  } finally {
    await page.request.delete(`/api/comp/${ownComp}`);
  }
});
