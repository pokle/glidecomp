/**
 * The pilots page (/comp/:id/pilots): a list of pilots, each opening a page
 * of its own (/comp/:id/pilots/:pilotId, or /pilots/new), under the page's
 * bar (its +, its ⋯, and the search box that sticks with it) — at every width. It replaced a fourteen-column Tabulator
 * grid in a dialog, which on a phone showed about one and a half columns at a
 * time.
 *
 * Runs in BOTH Playwright projects (fixtures/mobile.ts): the phone is the
 * width the page was designed for, and the desktop must not grow a second
 * shape. What it holds:
 *
 *   - the search finds a pilot by any field, words in any order, accents
 *     ignored; and + carries the searched-for name into a new pilot;
 *   - a pilot is saved the moment its Save is pressed, in the bar (Add, on a
 *     new one; nothing waits for a list-level Save); Back is the browser's
 *     Back, and returns the list
 *     searched, sorted and scrolled as it was left;
 *   - Remove asks before it removes;
 *   - an import shows what it will add, update and remove before it does any
 *     of it, and an exported roster comes back as the same pilots (the
 *     import page's own URL, Back and reload are roster-pages.spec.ts's);
 *   - the page never scrolls sideways, its targets are thumb-sized, and the
 *     search bar stays in reach without covering a focused row.
 *
 * Each test builds its own comp through the API (named through e2eCompName so
 * a killed run is swept) and the suite deletes them afterwards.
 */
import { test, expect, type APIRequestContext, type Locator, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { e2eCompName } from "./fixtures/stack";

const TEST_USER = {
  name: "E2E Pilots Organiser",
  email: "e2e-comp-pilots@test.local",
};

/** The dev server, honouring the worktree port override (fixtures/stack.ts). */
function baseUrl(): string {
  return process.env.DEV_FRONTEND_PORT
    ? `http://localhost:${process.env.DEV_FRONTEND_PORT}`
    : "http://localhost:3000";
}

/** Enough pilots that the list scrolls on any screen. */
const FILLERS = Array.from({ length: 30 }, (_, i) => ({
  registered_pilot_name: `Filler Pilot ${String(i + 1).padStart(2, "0")}`,
  pilot_class: "open",
}));

const ROSTER = [
  {
    registered_pilot_name: "Tom Smith",
    registered_pilot_civl_id: "12345",
    registered_pilot_glider: "Moyes Litespeed RX",
    pilot_class: "open",
  },
  { registered_pilot_name: "Ana Müller", pilot_class: "sport" },
  {
    registered_pilot_name: "Jo Ridge",
    registered_pilot_email: "jo@example.com",
    pilot_class: "open",
    team_name: "Alpha",
  },
  ...FILLERS,
];

const created: string[] = [];
let api: APIRequestContext;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: baseUrl() });
  const login = await api.post("/api/auth/dev-login", { data: TEST_USER });
  expect(login.ok(), await login.text()).toBe(true);
});

test.afterAll(async () => {
  for (const id of created) await api.delete(`/api/comp/${id}`);
  await api.dispose();
});

/** A comp of our own, holding `roster`. */
async function makeComp(roster: object[] = ROSTER): Promise<string> {
  const res = await api.post("/api/comp", {
    data: { name: e2eCompName("Pilots page"), category: "hg", pilot_classes: ["open", "sport"] },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const compId = ((await res.json()) as { comp_id: string }).comp_id;
  created.push(compId);
  const bulk = await api.post(`/api/comp/${compId}/pilot/bulk`, {
    data: { pilots: roster, remove: [] },
  });
  expect(bulk.ok(), await bulk.text()).toBe(true);
  return compId;
}

interface Pilot {
  comp_pilot_id: string;
  name: string;
  team_name: string | null;
  driver_contact: string | null;
  pilot_class: string;
  linked?: boolean;
  email?: string | null;
}

async function rosterOf(compId: string): Promise<Pilot[]> {
  const res = await api.get(`/api/comp/${compId}/pilot`);
  return ((await res.json()) as { pilots: Pilot[] }).pilots;
}

async function signIn(page: Page): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: TEST_USER });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token[1], domain: "localhost", path: "/" },
    ]);
  }
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

const list = (page: Page) => page.getByRole("grid", { name: "Pilots" });
const rows = (page: Page) => list(page).getByRole("row");
const search = (page: Page) => page.getByRole("searchbox", { name: "Find a pilot" });

/** A pilot's own page, once its heading says whose it is. */
async function editorFor(page: Page, heading: string): Promise<Locator> {
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({
    timeout: 20_000,
  });
  return page.getByRole("main");
}

/**
 * A field in the middle of the screen, as a person taps one. React Aria
 * closes a combo box's list whenever the page scrolls, and a Playwright click
 * on an option below the fold scrolls the page to reach it.
 */
async function centre(field: Locator): Promise<void> {
  await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
}

/**
 * Tap a combo box and wait for its list to SHOW. On a touch device React Aria
 * holds the list invisible until the on-screen keyboard has opened (600 ms at
 * most); headless Chromium never opens one, so a click in that window lands
 * on an invisible option.
 */
async function openList(page: Page, field: Locator): Promise<void> {
  await centre(field);
  await field.click();
  await expect(page.locator('[data-trigger="ComboBox"]')).toHaveCSS("opacity", "1");
}

/**
 * Import a CSV from the ⋯ menu: the import page, its Choose file, then the
 * review of that file, on the same page.
 */
async function importFile(page: Page, name: string, csv: string | Buffer): Promise<Locator> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Import CSV…" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Import CSV" })).toBeVisible({
    timeout: 20_000,
  });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file" }).click();
  await (await chooser).setFiles({
    name,
    mimeType: "text/csv",
    buffer: typeof csv === "string" ? Buffer.from(csv) : csv,
  });
  await expect(page.getByRole("heading", { level: 1, name: `Import ${name}` })).toBeVisible();
  return page.getByRole("main");
}

/** Back on the list, after a Save, a Remove or a Back. */
async function backOnList(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/pilots(\?|$)/, { timeout: 20_000 });
  await expect(list(page)).toBeVisible();
}

async function openPage(page: Page, compId: string): Promise<void> {
  await page.goto(`/comp/${compId}/pilots`);
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}

/** The visible names, top to bottom. */
async function names(page: Page): Promise<string[]> {
  const texts = await rows(page).locator("p.font-medium").allInnerTexts();
  return texts.map((t) => t.trim());
}

/** A target a thumb can hit, measured on the rendered box (44px). */
async function expectThumbSized(page: Page, name: string, box: { width: number; height: number } | null) {
  expect(box, `${name} must be on screen`).not.toBeNull();
  expect(box!.height, `${name} height`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${name} width`).toBeGreaterThanOrEqual(44);
}

test("search finds a pilot by any field, in any order, accents ignored", async ({ page }) => {
  const compId = await makeComp();
  await openPage(page, compId);

  await search(page).fill("smi tom");
  await expect.poll(() => names(page)).toEqual(["Tom Smith"]);
  await expect(page.getByRole("status").filter({ hasText: "of" })).toHaveText(
    `1 of ${ROSTER.length} pilots`
  );

  await search(page).fill("muller");
  await expect.poll(() => names(page)).toEqual(["Ana Müller"]);

  // A CIVL number off a licence, a glider, a class.
  await search(page).fill("12345");
  await expect.poll(() => names(page)).toEqual(["Tom Smith"]);
  await search(page).fill("litespeed");
  await expect.poll(() => names(page)).toEqual(["Tom Smith"]);
  await search(page).fill("sport");
  await expect.poll(() => names(page)).toEqual(["Ana Müller"]);

  await search(page).fill("");
  await expect.poll(async () => (await names(page)).length).toBe(ROSTER.length);
});

test("+ after a search that finds nobody adds a pilot with that name", async ({ page }) => {
  const compId = await makeComp();
  await openPage(page, compId);

  await search(page).fill("Zara New");
  await expect(list(page)).toContainText('No pilot matches "Zara New".');

  await page.locator("main header").getByRole("link", { name: "Add a pilot named Zara New" }).click();
  await expect(page).toHaveURL(/\/pilots\/new\?name=Zara/);
  const sheet = await editorFor(page, "New pilot");
  await expect(sheet.getByRole("textbox", { name: "Name" })).toHaveValue("Zara New");
  // The option's TEXT, not the radio: the kit hides the input under its
  // label (rac gotcha #13, as task-settings-pages.spec.ts does).
  await sheet.getByText("sport", { exact: true }).click();
  await expect(sheet.getByRole("radio", { name: "sport" })).toBeChecked();
  // A new pilot is added with Add, in the bar: live, because the name the
  // search handed over is already in it.
  await sheet.getByRole("button", { name: "Add", exact: true }).first().click();
  await backOnList(page);

  // Saved on Add: there is no list-level Save to press. The list is back
  // where it was left, searching for the name it was given.
  await expect(search(page)).toHaveValue("Zara New");
  await expect.poll(() => names(page)).toEqual(["Zara New"]);
  // And the page's count follows the list, rather than keeping the number
  // the page loaded with.
  await expect(page.getByRole("status").filter({ hasText: "of" })).toHaveText(
    `1 of ${ROSTER.length + 1} pilots`
  );
  const saved = (await rosterOf(compId)).find((p) => p.name === "Zara New");
  expect(saved?.pilot_class).toBe("sport");
});

test("a pilot is saved on Save, and Back is the browser's Back", async ({ page }) => {
  const compId = await makeComp();
  await openPage(page, compId);
  await search(page).fill("jo ridge");
  await rows(page).first().click();

  // The pilot has a page and an address of its own.
  await expect(page).toHaveURL(/\/pilots\/jo-ridge-[a-z]+$/);
  let sheet = await editorFor(page, "Jo Ridge");
  await sheet.getByRole("textbox", { name: "Driver" }).fill("Sam 0400 111 222");
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  const saved = () => rosterOf(compId).then((r) => r.find((p) => p.name === "Jo Ridge"));
  expect((await saved())?.driver_contact).toBe("Sam 0400 111 222");
  // Save went BACK to the list, so the list is as it was left.
  await expect(search(page)).toHaveValue("jo ridge");

  // Back leaves without saving and without asking, as on any page — and
  // Forward comes back to the pilot.
  await rows(page).first().click();
  sheet = await editorFor(page, "Jo Ridge");
  await sheet.getByRole("textbox", { name: "Driver" }).fill("Kim 0400 999 999");
  await page.goBack();
  await backOnList(page);
  expect((await saved())?.driver_contact).toBe("Sam 0400 111 222");
  await page.goForward();
  await editorFor(page, "Jo Ridge");

  // A link away with unsaved edits does ask: "Pilots" in the title's menu.
  await page.getByRole("main").getByRole("textbox", { name: "Driver" }).fill("Lee");
  await page.getByRole("button", { name: "Jo Ridge: go to another page" }).click();
  await page.getByRole("menuitem", { name: "Pilots", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Discard changes?");
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("main").getByRole("textbox", { name: "Driver" })).toHaveValue("Lee");

  // And the page stands on its own: reloaded, it is still Jo Ridge's.
  await page.reload();
  await editorFor(page, "Jo Ridge");
});

test("the Team field offers the roster's teams, and a new team is a deliberate choice", async ({
  page,
}) => {
  // Teams are scored by their exact name, so a typo published a second team.
  const compId = await makeComp([
    { registered_pilot_name: "Ada", pilot_class: "open", team_name: "Alpha Gliders" },
    { registered_pilot_name: "Bo", pilot_class: "open", team_name: "Alpha Gliders" },
    { registered_pilot_name: "Cy", pilot_class: "open", team_name: "Bravo" },
    { registered_pilot_name: "Di", pilot_class: "open" },
    { registered_pilot_name: "Ed", pilot_class: "open" },
    { registered_pilot_name: "Fay", pilot_class: "open" },
  ]);
  await openPage(page, compId);
  const teamOf = async (name: string) =>
    (await rosterOf(compId)).find((p) => p.name === name)?.team_name;
  const open = async (name: string) => {
    await search(page).fill(name);
    await rows(page).first().click();
    return editorFor(page, name);
  };
  // A tap on a field already in view, as a person makes one. React Aria
  // closes an open list whenever its field's container scrolls, and a
  // Playwright click that scrolls the field into view does so a frame AFTER
  // the focus that opened it.
  const tapTeam = async (sheet: Locator) => {
    const team = sheet.getByRole("combobox", { name: "Team" });
    await openList(page, team);
    return team;
  };

  // The teams there are, with their pilots: pick one.
  let sheet = await open("Di");
  let team = await tapTeam(sheet);
  await expect(page.getByRole("option", { name: "Alpha Gliders (2)" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Bravo (1)" })).toBeVisible();
  await page.getByRole("option", { name: "Alpha Gliders (2)" }).click();
  await expect(team).toHaveValue("Alpha Gliders");
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  expect(await teamOf("Di")).toBe("Alpha Gliders");

  // A slip is caught: Save will not make a new team of it unasked, and
  // "Did you mean" puts it right.
  sheet = await open("Ed");
  team = await tapTeam(sheet);
  await team.fill("Alpha Gilders");
  await expect(page.getByRole("option", { name: "Did you mean Alpha Gliders?" })).toBeVisible();
  await expect(page.getByRole("option", { name: "New team: Alpha Gilders" })).toBeVisible();
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await expect(sheet).toContainText("Choose a team from the list, or New team: Alpha Gilders.");
  await expect(team).toBeFocused();
  // Centring the field closed the list its focus opened; a tap brings it
  // back without retyping.
  await openList(page, team);
  await page.getByRole("option", { name: "Did you mean Alpha Gliders?" }).click();
  await expect(team).toHaveValue("Alpha Gliders");
  await expect(sheet).not.toContainText("Choose a team from the list");
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  expect(await teamOf("Ed")).toBe("Alpha Gliders");

  // A new team takes one deliberate tap; the same name in other capitals
  // needs none, and lands under the roster's spelling.
  sheet = await open("Fay");
  team = await tapTeam(sheet);
  await team.fill("Thermal Hunters");
  await page.getByRole("option", { name: "New team: Thermal Hunters" }).click();
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  expect(await teamOf("Fay")).toBe("Thermal Hunters");

  sheet = await open("Cy");
  team = await tapTeam(sheet);
  await team.fill("alpha  GLIDERS");
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  expect(await teamOf("Cy")).toBe("Alpha Gliders");
});

test("Sort: Team files the pilots under their teams, the teamless last", async ({ page }) => {
  const sortTo = async (option: string) => {
    await page.getByRole("button", { name: /Sort/ }).click();
    await page.getByRole("option", { name: option }).click();
  };
  const headings = () => list(page).getByRole("rowheader").allInnerTexts();

  // A roster with no teams is not offered a sort that would file everyone
  // under "No team".
  const teamless = await makeComp([
    { registered_pilot_name: "Ann", pilot_class: "open" },
    { registered_pilot_name: "Ben", pilot_class: "open" },
  ]);
  await openPage(page, teamless);
  await page.getByRole("button", { name: /Sort/ }).click();
  await expect(page.getByRole("option", { name: "Name" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Team" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const compId = await makeComp([
    { registered_pilot_name: "Zoe", pilot_class: "open", team_name: "Bravo" },
    { registered_pilot_name: "Ada", pilot_class: "open" },
    { registered_pilot_name: "Cy", pilot_class: "open", team_name: "Alpha Gliders" },
    { registered_pilot_name: "Bo", pilot_class: "open", team_name: "Alpha Gliders" },
  ]);
  await openPage(page, compId);
  await sortTo("Team");

  // Teams in name order, pilots by name inside each, and every heading names
  // the group a screen reader announces.
  await expect.poll(headings).toEqual(["Alpha Gliders · 2 pilots", "Bravo · 1 pilot", "No team · 1 pilot"]);
  await expect.poll(() => names(page)).toEqual(["Bo", "Cy", "Zoe", "Ada"]);
  await expect(
    list(page).getByRole("rowgroup", { name: "Alpha Gliders · 2 pilots" }).getByRole("row")
  ).toHaveText([/Alpha Gliders/, /^Bo/, /^Cy/]);

  // A search narrows the rows and drops an empty team; a heading still says
  // how big its team is.
  await search(page).fill("cy");
  await expect.poll(headings).toEqual(["Alpha Gliders · 2 pilots"]);
  await expect.poll(() => names(page)).toEqual(["Cy"]);
  await search(page).fill("");

  // The rows are the same rows: one opens its page, and a pilot who joins a
  // team moves under it — with the list still sorted by team on the way back.
  await rows(page).filter({ hasText: "Ada" }).click();
  const sheet = await editorFor(page, "Ada");
  const team = sheet.getByRole("combobox", { name: "Team" });
  await openList(page, team);
  await page.getByRole("option", { name: "Bravo (1)" }).click();
  await sheet.getByRole("button", { name: "Save" }).first().click();
  await backOnList(page);
  await expect.poll(headings).toEqual(["Alpha Gliders · 2 pilots", "Bravo · 2 pilots"]);
  await expect.poll(() => names(page)).toEqual(["Bo", "Cy", "Ada", "Zoe"]);
});

test("Back from a pilot returns the list scrolled, searched and sorted as it was left", async ({
  page,
}) => {
  // The list's state is the URL's (and the scroll is the router's), so the
  // browser's own Back restores it — nothing hands it across in memory.
  const compId = await makeComp();
  await openPage(page, compId);
  await page.getByRole("button", { name: /Sort/ }).click();
  await page.getByRole("option", { name: "WPRS points" }).click();
  await search(page).fill("filler");
  await expect(page).toHaveURL(/q=filler/);
  await expect(page).toHaveURL(/sort=wprs_points/);
  // The address bar changes the moment the sort or the search lands, but the
  // list re-renders after it: React Router renders a navigation as a
  // transition. Measure the list the reader will come back to, not the one it
  // is replacing — 33 rows scrolled to the bottom clamp short once they
  // become 30, and Back then rightly restores the shorter offset.
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("WPRS points");
  await expect(rows(page)).toHaveCount(30);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(100);

  await rows(page).last().click();
  await editorFor(page, "Filler Pilot 30");
  await page.goBack();
  await backOnList(page);
  await expect(search(page)).toHaveValue("filler");
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("WPRS points");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled - 5);
});

test("a refusal lands under the field it is about, focused and in view", async ({ page }) => {
  // The bug, found on an iPhone: an email that already belonged to someone on
  // the roster was refused, the refusal went to the top of a body scrolled
  // past it, and Done (as Save was called, and where it was) looked broken. The test organiser is a pilot too, on
  // this roster by their email.
  const profile = await api.patch("/api/comp/pilot", { data: { name: TEST_USER.name } });
  expect(profile.ok(), await profile.text()).toBe(true);
  const compId = await makeComp([
    { registered_pilot_name: "Org Self", registered_pilot_email: TEST_USER.email, pilot_class: "open" },
    ...FILLERS.slice(0, 3),
  ]);
  await openPage(page, compId);

  await page.locator("main header").getByRole("link", { name: "Add pilot" }).click();
  const sheet = await editorFor(page, "New pilot");
  // Nothing to add yet: Add is not live until the pilot has a name.
  await expect(sheet.getByRole("button", { name: "Add", exact: true }).first()).toBeDisabled();
  await sheet.getByRole("textbox", { name: "Name" }).fill("Moosh");
  await sheet.getByText("open", { exact: true }).click();
  const email = sheet.getByRole("textbox", { name: "Email" });
  await email.fill(TEST_USER.email);
  // Scrolled down past the email, the way the organiser was.
  await sheet.getByRole("textbox", { name: "FAI ID" }).scrollIntoViewIfNeeded();
  await sheet.getByRole("button", { name: "Add", exact: true }).first().click();

  await expect(sheet).toContainText("Org Self is already registered with this email.");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toBeFocused();
  await expect(email).toBeInViewport();

  // Editing the field clears its error, and the corrected pilot saves.
  await email.fill("moosh@example.com");
  await expect(email).toHaveValue("moosh@example.com");
  await expect(sheet).not.toContainText("already registered");
  await sheet.getByRole("button", { name: "Add", exact: true }).first().click();
  await backOnList(page);
  expect((await rosterOf(compId)).some((p) => p.name === "Moosh")).toBe(true);
});

test("a pilot with an account says which on their row and their page", async ({ page }) => {
  const profile = await api.patch("/api/comp/pilot", { data: { name: TEST_USER.name } });
  expect(profile.ok(), await profile.text()).toBe(true);
  const me = await api.get("/api/auth/me");
  const { user } = (await me.json()) as { user: { username: string } };
  const compId = await makeComp([
    { registered_pilot_name: "Org Self", registered_pilot_email: TEST_USER.email, pilot_class: "open" },
    { registered_pilot_name: "Ana Müller", pilot_class: "sport" },
  ]);
  await openPage(page, compId);

  // The row names the address the organiser entered. A pilot with no account,
  // and no email, says so.
  const self = rows(page).filter({ hasText: "Org Self" });
  await expect(self).toContainText(TEST_USER.email);
  await expect(self).not.toContainText(`@${user.username}`);
  await expect(rows(page).filter({ hasText: "Ana Müller" })).toContainText("no email");

  // Their page names the account: its name, its username and that address.
  await self.click();
  const sheet = await editorFor(page, "Org Self");
  await expect(sheet).toContainText(
    `Linked to the GlideComp account ${TEST_USER.name} · @${user.username} · ${TEST_USER.email}`
  );
  await expect(sheet).toContainText("The address of their account. It links them to this entry.");
  await expect(sheet.getByRole("button", { name: "Confirm account" })).toHaveCount(0);

  // A pilot with no account keeps the field's own explanation.
  await page.goBack();
  await backOnList(page);
  await rows(page).filter({ hasText: "Ana Müller" }).click();
  const other = await editorFor(page, "Ana Müller");
  await expect(other).toContainText("The address they sign in with");
  await expect(other).not.toContainText("Linked to");
});

test("an organiser confirms an account that an ID matched", async ({ page }) => {
  const civlId = `7${Date.now() % 1_000_000}`;
  const profile = await api.patch("/api/comp/pilot", {
    data: { name: TEST_USER.name, civl_id: civlId },
  });
  expect(profile.ok(), await profile.text()).toBe(true);
  try {
    const compId = await makeComp([
      { registered_pilot_name: "Ida Matched", registered_pilot_civl_id: civlId, pilot_class: "open" },
    ]);
    await openPage(page, compId);
    const row = rows(page).filter({ hasText: "Ida Matched" });
    await expect(row).toContainText("not confirmed");
    await expect(row).not.toContainText(TEST_USER.email);

    await row.click();
    const sheet = await editorFor(page, "Ida Matched");
    const line = sheet.getByText("Linked to the GlideComp account");
    await expect(line).toHaveText(/, not confirmed$/);
    await expect(sheet).toContainText("Confirm it if the account is Ida Matched’s.");
    const confirm = sheet.getByRole("button", { name: "Confirm account" });
    // Two buttons of the kit's small size, side by side at any width.
    for (const button of [confirm, sheet.getByRole("button", { name: "Unlink account" })]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    }

    // Refused, it says why in the form's banner and changes nothing.
    await page.route("**/confirm-link", (route) =>
      route.fulfill({ status: 409, json: { error: "This entry is linked to a different account now." } })
    );
    await confirm.click();
    await expect(sheet.getByRole("alert")).toContainText("linked to a different account now");
    await expect(line).toHaveText(/, not confirmed$/);
    await page.unroute("**/confirm-link");

    await confirm.click();
    await expect(page.getByText("Confirmed Ida Matched’s account")).toBeVisible();
    await expect(line).not.toContainText("not confirmed");
    await expect(confirm).toHaveCount(0);
    // The button is gone, so focus is on the line that changed.
    await expect(line).toBeFocused();
    await expect(sheet.getByRole("button", { name: "Unlink account" })).toBeVisible();

    await page.goBack();
    await backOnList(page);
    await expect(row).not.toContainText("not confirmed");
    const log = await api.get(`/api/comp/${compId}/audit`);
    expect(await log.text()).toMatch(/Confirmed the GlideComp account linked to \\?"Ida Matched/);
  } finally {
    await api.patch("/api/comp/pilot", { data: { civl_id: null } });
  }
});

test("an organiser unlinks an account from a pilot's entry", async ({ page }) => {
  // Big K 2026: an organiser's account was on a pilot's entry, and nothing in
  // the app could take it off. Linked here by the email, the way a test can.
  const profile = await api.patch("/api/comp/pilot", { data: { name: TEST_USER.name } });
  expect(profile.ok(), await profile.text()).toBe(true);
  const me = await api.get("/api/auth/me");
  const { user } = (await me.json()) as { user: { username: string } };
  const compId = await makeComp([
    { registered_pilot_name: "Rohan Claimed", registered_pilot_email: TEST_USER.email, pilot_class: "open" },
    { registered_pilot_name: "Ana Müller", pilot_class: "sport" },
  ]);
  await openPage(page, compId);
  await rows(page).filter({ hasText: "Rohan Claimed" }).click();
  const sheet = await editorFor(page, "Rohan Claimed");
  await expect(sheet).toContainText(
    `Linked to the GlideComp account ${TEST_USER.name} · @${user.username}`
  );

  // It asks first, and says what stays and how to bring the account back.
  await sheet.getByRole("button", { name: "Unlink account" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(`Unlink Rohan Claimed from @${user.username}?`);
  await expect(ask).toContainText(
    `Their tracks and scores stay as they are. Tracks submitted as “Myself” from @${user.username} will no longer go to Rohan Claimed. The account stays unlinked until you press Link account.`
  );
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect((await rosterOf(compId)).find((p) => p.name === "Rohan Claimed")?.linked).toBe(true);

  await sheet.getByRole("button", { name: "Unlink account" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unlink" }).click();
  await expect(page.getByText(`Unlinked Rohan Claimed from @${user.username}`)).toBeVisible();
  // The page says so at once: no account, no button, and the field's own
  // explanation back. Focus is on the line that says so.
  await expect(sheet).not.toContainText("Linked to the GlideComp account");
  await expect(sheet.getByText("Not linked to a GlideComp account")).toBeFocused();
  await expect(sheet.getByRole("button", { name: "Unlink account" })).toHaveCount(0);
  await expect(sheet).toContainText("The address they sign in with");

  const after = (await rosterOf(compId)).find((p) => p.name === "Rohan Claimed");
  expect(after?.linked).toBe(false);
  expect(after?.email).toBe(TEST_USER.email); // the entry itself is untouched
  const log = async () => (await api.get(`/api/comp/${compId}/audit`)).text();
  expect(await log()).toMatch(/Unlinked \\?"Rohan Claimed\\?" from GlideComp account/);

  // Pressed by mistake: the address is on the entry already, so there is
  // nothing to enter again, and a button brings the account back. The page
  // says the same when it is opened again.
  await page.reload();
  await expect(sheet).toContainText("It stays unlinked until you press Link account.");
  const link = sheet.getByRole("button", { name: "Link account", exact: true });
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  // It links the account whose address is stored, so not while the field says
  // another.
  const email = sheet.getByRole("textbox", { name: "Email" });
  await email.fill("somebody@else.test");
  await expect(link).toHaveCount(0);
  await email.fill(TEST_USER.email);
  await link.click();
  await expect(page.getByText(`Linked Rohan Claimed to @${user.username}`)).toBeVisible();
  await expect(sheet.getByText("Linked to the GlideComp account")).toBeFocused();
  await expect(link).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Unlink account" })).toBeVisible();
  expect((await rosterOf(compId)).find((p) => p.name === "Rohan Claimed")?.linked).toBe(true);
  expect(await log()).toMatch(/Linked \\?"Rohan Claimed\\?" to existing GlideComp account/);
});

test("Add test pilots: a refusal shows under the bar, never in a toast", async ({ page }) => {
  // A menu item has no field for a refusal to go under, so it goes in the
  // kit's one fixed place beside what was pressed (#808): the ⋯ menu hangs
  // off the bar, so first on the page under it.
  const compId = await makeComp(ROSTER.slice(0, 3));
  await openPage(page, compId);
  await page.route("**/pilot/bulk", (route) => route.abort("internetdisconnected"));
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Add test pilots" }).click();

  const refusal = page.getByRole("main").getByRole("alert");
  await expect(refusal).toHaveText(
    "Could not reach GlideComp. Check your connection, then try again."
  );
  await expect(refusal).toBeFocused();
  await expect(refusal).toBeInViewport();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  expect(await rosterOf(compId)).toHaveLength(3);

  // The next press clears it, and this time the pilots are added.
  await page.unroute("**/pilot/bulk");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Add test pilots" }).click();
  await expect(rows(page).filter({ hasText: "Test Dummy 1" })).toHaveCount(1, {
    timeout: 20_000,
  });
  await expect(refusal).toHaveCount(0);
  expect(await rosterOf(compId)).toHaveLength(6);
});

test("Remove asks before it removes", async ({ page }) => {
  const compId = await makeComp();
  await openPage(page, compId);
  await search(page).fill("ana");
  await rows(page).first().click();

  const sheet = await editorFor(page, "Ana Müller");
  // Remove is in a card of its own, the last thing on the page.
  await sheet
    .locator("[data-danger-card]")
    .getByRole("button", { name: "Remove this pilot" })
    .click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Remove Ana Müller?");
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect((await rosterOf(compId)).some((p) => p.name === "Ana Müller")).toBe(true);

  // Back with the question still open is the browser's Back: the page goes,
  // the question goes with it (it is the app-wide confirm, so it would
  // otherwise float over the list), and nothing is removed. The dialog holds
  // no history entry of its own, so one press is one page (#817).
  await sheet.getByRole("button", { name: "Remove this pilot" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Remove Ana Müller?");
  await page.goBack();
  await backOnList(page);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect((await rosterOf(compId)).some((p) => p.name === "Ana Müller")).toBe(true);
  await page.goForward();
  await editorFor(page, "Ana Müller");

  // A confirmed Remove goes Back to the list at once. It used to have to
  // wait for the closing dialog to give its history entry back, or the two
  // raced and the reader was left on the pilot's page.
  await sheet.getByRole("button", { name: "Remove this pilot" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await backOnList(page);
  await expect(list(page)).toContainText('No pilot matches "ana".');
  expect((await rosterOf(compId)).some((p) => p.name === "Ana Müller")).toBe(false);
  // Exactly one step back, and nothing pushed on the way: Forward is the
  // removed pilot's page.
  await page.goForward();
  await expect(page).toHaveURL(/\/pilots\/ana-[a-z]+/);
});

test("an import says what it will add, update and remove before it does any of it", async ({
  page,
}) => {
  const compId = await makeComp(ROSTER.slice(0, 3));
  await openPage(page, compId);
  const csv = ["name,class,civl_id", "Tom Smith,sport,12345", "Dee New,open,"].join("\n");

  // Tom matched by his CIVL ID and moved to Sport; a new pilot; Ana and Jo
  // are not in the file, so the file would remove them.
  let review = await importFile(page, "roster.csv", csv);
  await expect(review).toContainText("1 updated · 1 new · 2 removed");
  await expect(review).toContainText("Ana Müller");
  await expect(review).toContainText("Jo Ridge");

  // Cancel writes nothing.
  await review.getByRole("button", { name: "Cancel" }).click();
  await backOnList(page);
  expect((await rosterOf(compId)).map((p) => p.name).sort()).toEqual(
    ["Ana Müller", "Jo Ridge", "Tom Smith"]
  );

  // Apply writes exactly what the review said, and returns to the list.
  review = await importFile(page, "roster.csv", csv);
  await review.getByRole("button", { name: "Import", exact: true }).first().click();
  await backOnList(page);
  await expect.poll(() => names(page)).toEqual(["Dee New", "Tom Smith"]);
  const after = await rosterOf(compId);
  expect(after.map((p) => p.name).sort()).toEqual(["Dee New", "Tom Smith"]);
  expect(after.find((p) => p.name === "Tom Smith")?.pilot_class).toBe("sport");
});

test("an exported roster re-imports as the same pilots", async ({ page }) => {
  // Ana has no ID and no email — the kind of pilot open registration makes —
  // so only the export's glidecomp_id column can bring her back as herself.
  const compId = await makeComp(ROSTER.slice(0, 3));
  await openPage(page, compId);

  await page.getByRole("button", { name: "More actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  const csv = await (await (await download).createReadStream()).toArray();

  const review = await importFile(page, "exported.csv", Buffer.concat(csv));
  await expect(review).toContainText("0 updated · 0 new · 0 removed");
  // Nothing to apply: Import is in the bar, and not live, and is not drawn
  // at the foot of the review at all.
  await expect(review.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await expect(review.locator("[data-foot-commit]")).toHaveCount(0);
});

test("the page never scrolls sideways, its targets are thumb-sized, and the search bar stays in reach", async ({
  page,
}) => {
  const compId = await makeComp();
  await openPage(page, compId);
  await expectNoSidewaysScroll(page);

  await expectThumbSized(page, "the + button", await page.locator("main header").getByRole("link", { name: "Add pilot" }).boundingBox());
  const searchBox = await page.getByRole("group").filter({ has: search(page) }).first().boundingBox();
  expect(searchBox!.height, "the search box height").toBeGreaterThanOrEqual(44);
  await expectThumbSized(page, "a pilot row", await rows(page).first().boundingBox());

  // Scrolled to the end of the list, search and + are still on screen, at the
  // top: the bar is sticky in the page's flow, never fixed to the screen.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const plus = await page.locator("main header").getByRole("link", { name: "Add pilot" }).boundingBox();
  expect(plus!.y, "the + stays on screen").toBeGreaterThanOrEqual(0);
  expect(plus!.y, "the + stays near the top").toBeLessThan(200);
  // ... with the search box under it, in the bar's second layer.
  const scrolledSearch = await page.getByRole("group").filter({ has: search(page) }).first().boundingBox();
  expect(scrolledSearch!.y, "the search box sticks under the bar's controls").toBeGreaterThanOrEqual(
    plus!.y + plus!.height
  );
  expect(scrolledSearch!.y, "the search box stays near the top").toBeLessThan(200);
  expect(
    await page.locator("main header").getByRole("link", { name: "Add pilot" }).evaluate((el) => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        if (getComputedStyle(n).position === "fixed") return true;
      }
      return false;
    }),
    "nothing on this page is fixed to the screen"
  ).toBe(false);

  // A row reached from the keyboard is never left under the bar (WCAG
  // 2.4.11): walk focus back up the list from the bottom, a row at a time,
  // so each step scrolls the page just far enough to show the row, which is
  // where the bar would cover it.
  await rows(page).last().focus();
  const steps = (await rows(page).count()) - 1;
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press("ArrowUp");
    // Polled: React Aria scrolls the newly focused row into view a moment
    // after focus moves, and a slow CI runner measured in between.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const top = document.activeElement!.getBoundingClientRect().top;
          const bar = document.querySelector('[aria-label="Add pilot"]')!.getBoundingClientRect();
          const box = document
            .querySelector('input[type="search"]')!
            .closest('[role="group"]')!
            .getBoundingClientRect();
          return top >= bar.bottom && top >= box.bottom;
        }),
        { message: "the focused row starts below the bar and the search box that sticks with it" }
      )
      .toBe(true);
  }

  // A pilot's page does not scroll sideways either.
  await rows(page).first().click();
  const editor = await editorFor(page, (await rosterOf(compId)).map((p) => p.name).sort((a, b) => a.localeCompare(b))[0]);
  await expectNoSidewaysScroll(page);

  // Its fields come in named groups, and none of them folds away.
  for (const group of ["Required", "In the air", "Contact", "CIVL", "Team", "Other IDs"]) {
    await expect(editor.getByRole("group", { name: group })).toBeAttached();
  }
  await expect(
    editor.getByRole("group", { name: "Other IDs" }).getByRole("textbox", { name: "FAI ID" })
  ).toBeAttached();
  await expect(editor.getByRole("button", { name: "Other IDs" })).toHaveCount(0);

  // Its fields stand out from the page behind them. They were transparent,
  // which on the grey page background made an input the same grey as the
  // page — hard to find on a phone in daylight.
  const [fieldBg, pageBg] = await editor
    .getByRole("textbox", { name: "Name" })
    .evaluate((el) => [
      getComputedStyle(el).backgroundColor,
      getComputedStyle(document.body).backgroundColor,
    ]);
  expect(fieldBg, "an input must not be the page's own colour").not.toBe(pageBg);
});
