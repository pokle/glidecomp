/**
 * Submitting a track from the front door, end to end and SIGNED OUT.
 *
 * The whole point of the flow is that a pilot who has just landed does not
 * have to have an account, so every test here runs anonymously — which the
 * suite gives for free, since there is no shared storageState.
 *
 * The happy path needs a competition with a task dated TODAY and a pilot
 * carrying an identifier, neither of which the seeded sample comps have (their
 * tasks are dated to match their bundled tracklogs). So this creates its own
 * competition as the super admin, and removes it afterwards — see the
 * state-hygiene notes in e2e/fixtures/stack.ts.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { resolve, dirname } from "path";
import { readFile } from "fs/promises";
import { fileURLToPath } from "url";
import {
  E2E_ORGANISER,
  FRONTEND_URL,
  SUPER_ADMIN,
  e2eCompName,
} from "./fixtures/stack";

/**
 * The form's Submit: "Submit" with no file, "Submit 1 track" with one. With
 * a file it is drawn twice, in the bar and at the foot of the form; `.first()`
 * is the bar's.
 */
const SUBMIT = /^Submit(?: \d+ tracks?)?$/;

/**
 * A tracklog with REAL fixes, and the route it was flown on.
 *
 * It has to be a file with B records: track quality assesses fixes, so a
 * header-only stub (which several bundled samples are — corryong's are
 * airScore-generated and carry none) is silently not assessed at all, and a
 * test written against one would pass no matter what the code did.
 *
 * Flown 12 December 2020 at Unungra. Uploading it against a task of any
 * other day is the same place on the wrong day, which the server refuses.
 */
const SAMPLES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "web/samples/comps/unungra-cup-2020-open-t4"
);
const SAMPLE_IGC = resolve(SAMPLES, "ilinov_19362_121220.igc");
const SAMPLE_XCTSK = resolve(SAMPLES, "task.xctsk");

const BASE_URL = FRONTEND_URL;

/** Sign a browser page in as the super admin. Cookie plumbing as elsewhere. */
async function devLogin(page: Page): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  if (!res.ok()) throw new Error(`Dev login failed: ${res.status()}`);
  const setCookie = res.headers()["set-cookie"];
  const token = setCookie?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

/** A minimal valid gzip IGC: manufacturer record + HFDTE, as the worker tests use. */
const FAKE_IGC_GZ = Buffer.from([
  0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x73, 0x8c, 0x70,
  0x0e, 0x31, 0x30, 0x30, 0x0c, 0x49, 0x2d, 0x2e, 0xe1, 0xe5, 0xf2, 0x70, 0x73,
  0x09, 0x71, 0x35, 0x30, 0x34, 0x30, 0x34, 0x32, 0xe3, 0xe5, 0x02, 0x00, 0x19,
  0xac, 0x90, 0xbb, 0x1a, 0x00, 0x00, 0x00,
]);

/**
 * The same file uncompressed, for the browser to pick: the form gzips what the
 * pilot chooses, so it must be handed plain IGC text, not the payload above.
 * Minimal SEC-04 shape — an A record and an HFDTE.
 */
const PLAIN_IGC = "AXCT001Test\r\nHFDTE010126\r\n";

const CIVL_ID = "e2e-9931";
const PILOT_EMAIL = "jane-e2e@test.local";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function tomorrow(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}

function yesterday(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}

/** The list of tasks on a file's card, open while the task is a question. */
const taskList = (page: Page) => page.getByRole("radiogroup", { name: /^Task for / });

/**
 * Choose a task in a file's list by clicking its visible name.
 *
 * NOT `getByRole("radio").check()`. The kit hides the real input under a
 * styled span, so `check()` waits forever for it to become visible — unless
 * the radio is ALREADY selected, in which case it returns immediately without
 * clicking anything, which is how a test can appear to drive the picker while
 * doing nothing at all. RAC wraps each radio in a real <label>, so clicking
 * the name is both what a person does and what actually works.
 */
async function pickTask(page: Page, name: string): Promise<void> {
  await taskList(page).getByText(name).first().click();
}

/**
 * Choose a file. The form asks for it first, and shows nothing else until one
 * is chosen (docs/track-submission.md, "The file answers first").
 *
 * FileTrigger keeps a real (hidden) input, which is the only handle a
 * synthetic click cannot fake but setInputFiles can drive.
 *
 * The default is a tracklog with a date and no fixes, on a day no task of
 * these fixtures was flown: it names no task, so the file's task is left as
 * the form had it, for the test to drive.
 */
async function chooseFile(
  page: Page,
  file: { name: string; text: string } = { name: "forged.igc", text: PLAIN_IGC }
): Promise<void> {
  await page.locator('input[type="file"]').first().setInputFiles({
    name: file.name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(file.text),
  });
  // The file's own card appears, with who its pilot is on it: nothing about
  // a file is anywhere else on the page.
  await expect(page.getByRole("heading", { name: file.name, exact: true })).toBeVisible();
  await expect(
    page.getByTestId("file-card").getByRole("heading", { name: `Pilot for ${file.name}` })
  ).toBeVisible();
}

interface Fixture {
  compId: string;
  compName: string;
  taskId: string;
}

/**
 * A competition flying today, with one registered pilot who has a CIVL ID and
 * no linked account — the shape an organiser's spreadsheet import produces,
 * and the shape anonymous submission has to work against.
 */
async function createFixture(admin: APIRequestContext): Promise<Fixture> {
  // Mint the organiser account (dev-login upserts), then reclaim the
  // super-admin session so the rest of the setup can administer every
  // competition without being named as its organiser.
  const organiserSignIn = await admin.post("/api/auth/dev-login", {
    data: E2E_ORGANISER,
  });
  expect(organiserSignIn.ok(), "organiser dev-login").toBeTruthy();
  const superSignIn = await admin.post("/api/auth/dev-login", {
    data: SUPER_ADMIN,
  });
  expect(superSignIn.ok(), "super admin re-login").toBeTruthy();

  const compName = e2eCompName("submit");
  // Public: every submission here is anonymous, and a hidden comp 404s.
  const compRes = await admin.post("/api/comp", {
    data: { name: compName, category: "hg", pilot_classes: ["open"], test: false },
  });
  expect(compRes.ok()).toBeTruthy();
  const { comp_id: compId } = (await compRes.json()) as { comp_id: string };

  // Creating as the super admin leaves them as the sole organiser. Name one
  // who is not a super admin instead.
  const adminsRes = await admin.patch(`/api/comp/${compId}`, {
    data: { admin_emails: [E2E_ORGANISER.email] },
  });
  expect(adminsRes.ok(), "set organiser as sole admin").toBeTruthy();

  // Created oldest-first ON PURPOSE, so the picker's most-recent-first order
  // is the endpoint's doing and not the insertion order leaking through.
  const olderRes = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Yesterday's Task", task_date: yesterday(), pilot_classes: ["open"] },
  });
  expect(olderRes.ok()).toBeTruthy();

  const taskRes = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Today's Task", task_date: today(), pilot_classes: ["open"] },
  });
  expect(taskRes.ok()).toBeTruthy();
  const { task_id: taskId } = (await taskRes.json()) as { task_id: string };

  // Made ahead, as an organiser makes the week's tasks. Nobody has flown it,
  // so the picker must not offer it.
  const aheadRes = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Tomorrow's Task", task_date: tomorrow(), pilot_classes: ["open"] },
  });
  expect(aheadRes.ok()).toBeTruthy();

  const pilotRes = await admin.post(`/api/comp/${compId}/pilot`, {
    data: {
      registered_pilot_name: "Jane E2E",
      pilot_class: "open",
      registered_pilot_civl_id: CIVL_ID,
      registered_pilot_email: PILOT_EMAIL,
    },
  });
  expect(pilotRes.ok()).toBeTruthy();

  return { compId, compName, taskId };
}

test.describe("submitting a track without an account", () => {
  let admin: APIRequestContext;
  let fixture: Fixture;

  test.beforeAll(async ({ playwright }) => {
    // Dev-login as the super admin, who administers every comp. Same plumbing
    // as comp-detail.spec.ts; the context keeps the session cookie for us.
    admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();
    fixture = await createFixture(admin);
  });

  test.afterAll(async () => {
    if (fixture?.compId) {
      await admin.delete(`/api/comp/${fixture.compId}`);
    }
    await admin.dispose();
  });

  test("submitting is reachable from the nav on every page", async ({ page }) => {
    // The whole website has one bar (#863), and "Submit track" is one of the
    // places it starts from: a row of the main menu on a top-level page, and
    // under "Elsewhere" in the title's menu on a page below one.
    //
    // The content pages first. Their bar is the vanilla twin
    // (static/src/components/SiteHeader.astro): native <details> menus whose
    // rows are plain anchors in the prerendered HTML, because these pages
    // must stay useful with JS off.
    await page.goto(BASE_URL);
    const siteBar = page.locator("[data-page-bar]");
    // Explicit timeout because this is the FIRST test to hit `/`, and in dev
    // that page is compiled on demand by the Astro server — the default 5s is
    // the Astro cold start, not the assertion. It passes in 3s warm and has
    // failed at 5s cold.
    // By CSS, not by role: a closed <details> is out of the accessibility
    // tree, and "in the markup with the menu closed" is the claim.
    const inMainMenu = siteBar.locator('nav[aria-label="Main"] a[href="/submit"]');
    await expect(inMainMenu).toBeAttached({ timeout: 20_000 });
    await siteBar.locator('summary[aria-label="Main menu"]').click();
    await expect(inMainMenu).toBeVisible();
    await expect(inMainMenu).toHaveText("Submit track");

    // A content page below Home: the title's menu.
    await page.goto(`${BASE_URL}/about`);
    const inTitleMenu = siteBar.locator('nav[aria-label="Pages"] a[href="/submit"]');
    await expect(inTitleMenu).toBeAttached({ timeout: 20_000 });
    await siteBar.locator('summary[aria-label$=": go to another page"]').click();
    await expect(inTitleMenu).toBeVisible();
    await expect(inTitleMenu).toHaveText("Submit track");

    // The app. A top-level page: the main menu.
    await page.goto(`${BASE_URL}/comp`);
    await page.getByRole("button", { name: "Main menu" }).click();
    const row = page.getByRole("menuitem", { name: "Submit track", exact: true });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("href", "/submit");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);

    // A page below one: "Elsewhere" in the title's menu.
    await page.goto(`${BASE_URL}/comp/${fixture.compId}`);
    await page
      .getByRole("button", { name: `${fixture.compName}: go to another page` })
      .click();
    const elsewhere = page.getByRole("group", { name: "Elsewhere" });
    await expect(elsewhere.getByRole("menuitem", { name: "Submit track", exact: true })).toHaveAttribute(
      "href",
      "/submit"
    );
  });

  test("the home page's Submit your track is on screen on an iPhone", async ({ page }) => {
    // A competitor told to "submit at glidecomp.com" arrives on a phone, so
    // the hero's first button is Submit, and it must be fully visible
    // without scrolling in Safari's visible area on an iPhone 12–15 (390x664
    // with its toolbars showing).
    await page.setViewportSize({ width: 390, height: 664 });
    // The hero reveals with a 24px slide; measure where it comes to rest,
    // not a frame of the animation.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(BASE_URL);
    const submit = page.locator(".hero-cta").getByRole("link", { name: "Submit your track" });
    // Explicit timeout: in dev the Astro server compiles `/` on demand.
    await expect(submit).toBeVisible({ timeout: 20_000 });
    await expect(submit).toHaveAttribute("href", "/submit");
    const box = await submit.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(664);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    // The way to every competition is beside it, on the same row.
    const all = page.locator(".hero-cta").getByRole("link", { name: "All competitions" });
    await expect(all).toHaveAttribute("href", "/comp");
    const allBox = await all.boundingBox();
    expect(allBox!.y).toBe(box!.y);
    expect(allBox!.height).toBeGreaterThanOrEqual(44);
    // The latest competitions start right under the hero, and their heading
    // is on screen too.
    const comps = page.getByRole("heading", { name: "Competitions", exact: true });
    const compsBox = await comps.boundingBox();
    expect(compsBox!.y + compsBox!.height).toBeLessThanOrEqual(664);
  });

  test("a linked task names itself, and can still be changed", async ({ page }) => {
    // /submit?comp=&task= is the QR-code-on-the-hill case. It arrives as two
    // sqids, and used to render "Selected task" — which is precisely the
    // failure the form exists to prevent.
    await page.goto(
      `${BASE_URL}/submit?comp=${fixture.compId}&task=${fixture.taskId}`
    );
    await chooseFile(page);
    // Positive assertion FIRST: it is the one that waits. Asserting the
    // absence of "Selected task" up front would pass on the placeholder that
    // is legitimately on screen for the moment before the lookup lands.
    const card = page.getByTestId("file-card");
    await expect(card.getByText(/^Today's Task \(open\)/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
    await expect(page.getByText("Selected task")).toHaveCount(0);
    // A task a person named is an answer to check: one row, no list. The
    // row says what it holds, to a screen reader as well.
    await expect(taskList(page)).toHaveCount(0);
    const row = card.getByRole("button", { name: /^Task for forged\.igc/ });
    await expect(row).toHaveAccessibleName(/Today's Task \(open\)/);

    // And the row opens a list that has actually loaded. It used to sit on
    // "Finding competitions flying now…" for good, because the prefill made
    // the fetch return early.
    await row.click();
    const group = taskList(page);
    await expect(group.getByRole("radio", { name: /Today's Task/ })).toBeVisible({
      timeout: 20_000,
    });
    // The row that was pressed is gone, so focus goes to the list, at the
    // task that is chosen.
    await expect(group.getByRole("radio", { name: /Today's Task/ })).toBeFocused();
    await expect(page.getByText("Finding competitions flying now")).toHaveCount(0);
  });

  test("preselects the task flying today", async ({ page }) => {
    await page.goto(`${BASE_URL}/submit`);
    await expect(page.getByRole("heading", { name: "Submit your track", exact: true })).toBeVisible();
    // One of the places the app starts from, and a form: the main menu where
    // a form under another page has Cancel, and Submit in the bar — live only
    // once there is a file to send.
    await expect(page.getByRole("button", { name: "Main menu" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: SUBMIT }).first()).toBeDisabled();
    // Until a file is chosen, the file is the only thing asked for.
    await expect(page.getByRole("radiogroup")).toHaveCount(0);
    await chooseFile(page);
    // The file names no task, so the form's guess is a question: a list left
    // open on the file's card — and the commonest answer is already made,
    // because most pilots submit on the day.
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
    const todaysTask = page.getByRole("radio", { name: /Today's Task/ });
    await expect(todaysTask).toBeVisible();
    await expect(todaysTask).toBeChecked();
  });

  test("lists the most recent task at the top", async ({ page }) => {
    await page.goto(`${BASE_URL}/submit`);
    await chooseFile(page);
    const group = taskList(page);
    await expect(group.getByRole("radio").first()).toHaveAccessibleName(
      /Today's Task/
    );
    // Both are there — this is an order assertion, not a filter one.
    await expect(group.getByRole("radio", { name: /Yesterday's Task/ })).toBeVisible();
    // A task whose day has not come is the one filter: it takes no tracks.
    await expect(group.getByRole("radio", { name: /Tomorrow's Task/ })).toHaveCount(0);
  });

  test("choosing a task does not take the other choices away", async ({ page }) => {
    // The picker is a list you can look at, not a modal that answers once and
    // shuts. Confirming your choice against the dates either side is the whole
    // reason the dates are printed.
    await page.goto(`${BASE_URL}/submit`);
    await chooseFile(page);
    const group = taskList(page);

    await pickTask(page, "Yesterday's Task");

    // Still on screen, with no closed row standing between the pilot and it.
    await expect(group.getByRole("radio", { name: /Today's Task/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Task for / })).toHaveCount(0);

    // And changing your mind is one tap, not two.
    await pickTask(page, "Today's Task");
    await expect(group.getByRole("radio", { name: /Today's Task/ })).toBeChecked();
    await expect(
      group.getByRole("radio", { name: /Yesterday's Task/ })
    ).not.toBeChecked();
  });

  test("names the pilot class when the task title does not", async ({ page }) => {
    await page.goto(`${BASE_URL}/submit`);
    await chooseFile(page);
    // The fixture task is "Today's Task" for class "open" — the title never
    // says "open", so the picker has to.
    await expect(page.getByRole("radio", { name: /Today's Task.*open/ })).toBeVisible();
  });

  test("accepts a track and reports what it received", async ({ request }) => {
    // The upload itself goes through the API: a FileTrigger cannot be driven
    // by a synthetic click, and what matters here is the contract the page
    // renders from.
    const res = await request.post(
      `/api/comp/${fixture.compId}/task/${fixture.taskId}/igc/open-submit`,
      {
        headers: {
          "x-pilot-ident-kind": "civl_id",
          "x-pilot-ident": CIVL_ID,
          "content-type": "application/octet-stream",
        },
        data: FAKE_IGC_GZ,
      }
    );
    expect(res.status()).toBe(201);
    const body = (await res.json()) as Record<string, any>;

    // Filed against the roster pilot, and says so — the pilot has to be able
    // to check they are not about to walk away having submitted as someone else.
    expect(body.pilot_name).toBe("Jane E2E");
    expect(body.matched_on).toBe("civl_id");
    // Enough about the flight to notice a wrong file before scoring runs.
    expect(body.flight_summary).not.toBeNull();
    expect(body.flight_summary.flight_date).toBe("2026-01-01");

    // And the track is on file, publicly, against that pilot. Asserted on the
    // track list rather than the rendered task page: this fixture task has no
    // route, so there is nothing for the page to score or show — the durable
    // fact is the submission itself.
    const tracks = await request.get(
      `/api/comp/${fixture.compId}/task/${fixture.taskId}/igc`
    );
    expect(tracks.ok()).toBeTruthy();
    const { tracks: list } = (await tracks.json()) as {
      tracks: { pilot_name: string; uploaded_by_name: string; active: boolean }[];
    };
    const mine = list.find((t) => t.pilot_name === "Jane E2E");
    expect(mine, "the anonymous submission is listed").toBeTruthy();
    expect(mine!.active).toBe(true);
    // Attributed honestly: there is no account to name.
    expect(mine!.uploaded_by_name).toBe("anonymous submission");
  });

  test("a pilot can submit through the page itself, and is shown the flight", async ({
    page,
  }, testInfo) => {
    // The one test that exercises what a pilot actually does: choose a file,
    // pick the task, say who they are, press the button. Everything else in
    // this file tests a layer underneath, and a layer underneath can be
    // perfectly correct while the form is wired to nothing.
    await page.goto(`${BASE_URL}/submit`);

    // A file of its own, one more header line than the API test above sent
    // and another on a retry: the same bytes twice are answered "already
    // submitted" (docs/track-submission.md, "Sending the same file twice"),
    // and this test is about a submission that is stored.
    await chooseFile(page, {
      name: "forged.igc",
      text: `${PLAIN_IGC}HFGIDGLIDERID:PAGE-${testInfo.retry}\r\n`,
    });
    await pickTask(page, "Today's Task");

    // Email is the default kind, so this is the path with no dropdown to
    // drive — the kind selector's options are asserted separately below.
    await page.getByRole("textbox", { name: "Email address" }).fill(PILOT_EMAIL);

    await page.getByRole("button", { name: SUBMIT }).first().click();

    // The summary is the whole point of the success state: it is where a
    // pilot notices they sent the wrong file.
    await expect(page.getByText(/Track (submitted|replaced) for Jane E2E/)).toBeVisible({
      timeout: 15_000,
    });
    // The result took the form's place, at the top of the page and on screen;
    // nothing is left to submit, so the bar has no Submit.
    await expect(page.getByText(/Track (submitted|replaced) for Jane E2E/)).toBeInViewport();
    await expect(page.getByRole("button", { name: SUBMIT })).toHaveCount(0);
    await expect(page.getByText("2026-01-01")).toBeVisible(); // the file's own date
    // This task has no route, so the way on is the flight itself and not a
    // score card (practice-day.spec.ts has one of each).
    await expect(page.getByRole("link", { name: "Climbs and glides" })).toBeVisible();
    // It is the main button of the page's foot, and first.
    await expect(
      page.getByRole("navigation", { name: "Next steps" }).getByRole("listitem").first()
    ).toHaveText("Climbs and glides");
    // One destination, not two that look alike. The task page is a click on
    // from the report card for anyone who wants it.
    await expect(page.getByRole("link", { name: "Go to the task" })).toHaveCount(0);
  });

  // The form is the kit form (rac/form.tsx). A refusal one step can fix is
  // shown under that step's field, focused; a refusal no field can fix is
  // in the banner at the top of the page with who to ask. docs/track-submission.md, "Errors are
  // repairable".

  test("a wrong identifier is shown under the identifier, which is focused", async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/submit`);
    await chooseFile(page);
    await pickTask(page, "Today's Task");
    const identifier = page.getByRole("textbox", { name: "Email address" });
    await identifier.fill("nobody@nowhere.test");
    await page.getByRole("button", { name: SUBMIT }).first().click();

    // The server's sentence, under the field it is about and read out with it.
    await expect(identifier).toHaveAttribute("aria-invalid", "true", { timeout: 15_000 });
    await expect(identifier).toHaveAccessibleDescription(
      new RegExp(`No pilot with that .* is registered for ${fixture.compName}`)
    );
    await expect(identifier).toBeFocused();
    await expect(identifier).toBeInViewport();
    // Not the panel: the field IS the way to fix it.
    await expect(page.getByText("We could not accept that track")).toHaveCount(0);

    // Editing it clears the error, and keeps what was typed.
    await identifier.fill(PILOT_EMAIL);
    await expect(identifier).not.toHaveAttribute("aria-invalid", "true");
    await expect(identifier).toHaveValue(PILOT_EMAIL);
  });

  test("a pilot on nobody's roster registers where they stand, and the track goes in", async ({
    page,
  }) => {
    // The dead end this replaces: open registration only ever applied to a
    // signed-in upload, and the signed-out form said "No pilot with that
    // email address is registered" and stopped. Now the sign-in comes to the
    // pilot, and the task and the file they chose are kept through it.
    //
    // Its own comp, with nobody on the roster: the shared fixture holds an
    // unclaimed entry, and a roster like that asks "which registration are
    // you?" before it adds anyone (the test after this one).
    const compRes = await admin.post("/api/comp", {
      data: { name: e2eCompName("register"), category: "hg", pilot_classes: ["open"], test: false },
    });
    expect(compRes.ok()).toBeTruthy();
    const { comp_id: compId } = (await compRes.json()) as { comp_id: string };
    try {
      const taskRes = await admin.post(`/api/comp/${compId}/task`, {
        data: { name: "Register Task", task_date: today(), pilot_classes: ["open"] },
      });
      const { task_id: taskId } = (await taskRes.json()) as { task_id: string };

      // A first-contact address per run, as email-otp-signin.spec.ts keeps
      // them, and an address bucket of this test's own for the OTP limits.
      const stamp = String(Date.now()).slice(-8);
      const email = `register-${stamp}@test.local`;
      await page.setExtraHTTPHeaders({ "x-test-client-ip": `10.77.${stamp.slice(-4, -2)}.${stamp.slice(-2)}` });

      await page.goto(`${BASE_URL}/submit?comp=${compId}&task=${taskId}`);
      await chooseFile(page);
      await page.getByRole("textbox", { name: "Email address" }).fill(email);
      await page.getByRole("button", { name: SUBMIT }).first().click();

      // The refusal still says what happened, and the way on is under it.
      const block = page.getByTestId("register-inline");
      await expect(block).toBeVisible({ timeout: 15_000 });
      await expect(block.getByText("has open registration")).toBeVisible();
      // Nothing is asked twice: the address typed above is where the code goes.
      await expect(block.getByText(`Your code goes to ${email}`)).toBeVisible();
      await expect(block.getByRole("textbox", { name: "Email address" })).toHaveCount(0);

      await block.getByRole("textbox", { name: "Your name" }).fill("Reggie E2E");
      await block.getByRole("textbox", { name: "CIVL ID" }).fill(`reg-${stamp}`);
      await block.getByRole("button", { name: "Email me a code" }).click();
      // Said twice in the markup: once for a screen reader, once on screen.
      await expect(block.getByText(`Code sent to ${email}`).last()).toBeVisible({ timeout: 15_000 });

      const otpRes = await page.request.get(
        `/api/auth/dev-last-otp?email=${encodeURIComponent(email)}`
      );
      const { otp } = (await otpRes.json()) as { otp: string };
      await block.getByRole("textbox", { name: "6-digit code" }).pressSequentially(otp);

      // Signed in, registered and submitted, with no page load between: the
      // file chosen before any of it is the one that went.
      await expect(page.getByText("Track submitted for Reggie E2E")).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("2026-01-01")).toBeVisible();

      // The roster entry carries the ID as well as the name, and the public
      // record says both how the pilot joined and what they claimed.
      const roster = (await (await admin.get(`/api/comp/${compId}/pilot`)).json()) as {
        pilots: { name: string; civl_id: string | null; linked: boolean }[];
      };
      expect(roster.pilots).toHaveLength(1);
      expect(roster.pilots[0]).toMatchObject({
        name: "Reggie E2E",
        civl_id: `reg-${stamp}`,
        linked: true,
      });
    } finally {
      await admin.delete(`/api/comp/${compId}`);
    }
  });

  test("registering is not offered once the organiser closes registration", async ({
    page,
  }) => {
    await admin.patch(`/api/comp/${fixture.compId}`, { data: { open_registration: false } });
    try {
      await page.goto(`${BASE_URL}/submit`);
      await chooseFile(page);
      await pickTask(page, "Today's Task");
      const identifier = page.getByRole("textbox", { name: "Email address" });
      await identifier.fill("nobody@nowhere.test");
      await page.getByRole("button", { name: SUBMIT }).first().click();
      await expect(identifier).toHaveAttribute("aria-invalid", "true", { timeout: 15_000 });
      await expect(page.getByTestId("register-inline")).toHaveCount(0);
    } finally {
      await admin.patch(`/api/comp/${fixture.compId}`, { data: { open_registration: true } });
    }
  });

  test("a file that is not a tracklog is refused on its own card, which is focused", async ({
    page,
  }) => {
    await page.goto(`${BASE_URL}/submit`);
    // Named .igc, so the form sends it: the server is what refuses it.
    await chooseFile(page, { name: "holiday-photo.igc", text: "Not a tracklog at all.\r\n" });
    await pickTask(page, "Today's Task");
    await page.getByRole("textbox", { name: "Email address" }).fill(PILOT_EMAIL);
    await page.getByRole("button", { name: SUBMIT }).first().click();

    // The server's sentence, on the card of the file it is about: the file
    // is still there, with the reason, and Remove beside its name.
    const reason = page.getByTestId("file-card").getByRole("alert");
    await expect(reason).toHaveText("File does not look like an IGC track log", {
      timeout: 15_000,
    });
    await expect(reason).toBeFocused();
    await expect(reason).toBeInViewport();
    await expect(page.getByRole("button", { name: "Remove holiday-photo.igc" })).toBeVisible();
    await expect(page.getByText("We could not accept that track")).toHaveCount(0);
  });

  test("a refusal no field can fix is in the banner under the bar, with who to ask", async ({
    page,
  }) => {
    // A competition that asks pilots to sign in. The pilot cannot fix that in
    // any field: what they need is the sign-in, and the organiser's address.
    const compName = e2eCompName("sign-in-first");
    const compRes = await admin.post("/api/comp", {
      data: { name: compName, category: "hg", pilot_classes: ["open"], test: false },
    });
    expect(compRes.ok()).toBeTruthy();
    const { comp_id: compId } = (await compRes.json()) as { comp_id: string };
    try {
      expect(
        (
          await admin.patch(`/api/comp/${compId}`, {
            data: { admin_emails: [E2E_ORGANISER.email], open_igc_upload: false },
          })
        ).ok()
      ).toBeTruthy();
      const taskRes = await admin.post(`/api/comp/${compId}/task`, {
        data: { name: "Today's Task", task_date: today(), pilot_classes: ["open"] },
      });
      expect(taskRes.ok()).toBeTruthy();
      const { task_id: taskId } = (await taskRes.json()) as { task_id: string };

      await page.goto(`${BASE_URL}/submit?comp=${compId}&task=${taskId}`);
      await chooseFile(page);
      await expect(page.getByText(/^Today's Task \(open\)/)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(`Competition: ${compName}`)).toBeVisible();
      await page.getByRole("textbox", { name: "Email address" }).fill(PILOT_EMAIL);
      const submit = page.getByRole("button", { name: SUBMIT }).first();
      await submit.click();

      const pinned = page
        .getByRole("alert")
        .filter({ hasText: "We could not accept that track" });
      await expect(pinned).toContainText(`${compName} asks pilots to sign in`, {
        timeout: 15_000,
      });
      await expect(pinned).toBeFocused();
      // Under the bar Submit is in: both on screen at once.
      await expect(pinned).toBeInViewport();
      await expect(submit).toBeInViewport();
      // The help it carries: the sign-in, back to this page, and the organiser.
      await expect(pinned.getByRole("link", { name: "Sign in to submit" })).toHaveAttribute(
        "href",
        `/signin?next=${encodeURIComponent("/submit")}`
      );
      await expect(pinned).toContainText(`Organiser: ${E2E_ORGANISER.name}`);
      await expect(
        pinned.getByRole("link", { name: E2E_ORGANISER.email })
      ).toHaveAttribute("href", `mailto:${E2E_ORGANISER.email}`);
      // No field to blame: nothing is marked invalid.
      await expect(page.locator('[aria-invalid="true"], [data-invalid]')).toHaveCount(0);
    } finally {
      await admin.delete(`/api/comp/${compId}`);
    }
  });

  test("an unknown identifier names the comp and the organiser to email", async ({
    request,
  }) => {
    const res = await request.post(
      `/api/comp/${fixture.compId}/task/${fixture.taskId}/igc/open-submit`,
      {
        headers: {
          "x-pilot-ident-kind": "civl_id",
          "x-pilot-ident": "not-a-real-id",
          "content-type": "application/octet-stream",
        },
        data: FAKE_IGC_GZ,
      }
    );
    expect(res.status()).toBe(404);
    const body = (await res.json()) as Record<string, any>;
    expect(body.code).toBe("no_pilot_match");
    // The pilot cannot fix a roster; the organiser can, so the answer has to be
    // able to reach them — the same name + mailto the comp page already shows.
    expect(body.comp.name).toBe(fixture.compName);
    expect(body.organisers.length).toBeGreaterThan(0);
    expect(body.organisers[0].email).toContain("@");
  });

  test("a name is never accepted as an identifier", async ({ request }) => {
    // Two people share a name, and names are on the public roster — matching
    // on one would mean typing nothing an attacker cannot already see.
    const res = await request.post(
      `/api/comp/${fixture.compId}/task/${fixture.taskId}/igc/open-submit`,
      {
        headers: {
          "x-pilot-ident-kind": "name",
          "x-pilot-ident": "Jane%20E2E",
          "content-type": "application/octet-stream",
        },
        data: FAKE_IGC_GZ,
      }
    );
    expect(res.status()).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.code).toBe("bad_identifier");
    expect(body.accepted_kinds).not.toContain("name");
  });

  test("lists the competition as open right now", async ({ request }) => {
    const res = await request.get("/api/comp/open-now");
    expect(res.ok()).toBeTruthy();
    expect(res.headers()["cache-control"]).toBe("public, max-age=60");
    const body = (await res.json()) as {
      window: { today: string };
      comps: { comp_id: string; suggested_task_id: string }[];
    };
    expect(body.window.today).toBe(today());
    const mine = body.comps.find((c) => c.comp_id === fixture.compId);
    expect(mine, "the comp flying today is listed").toBeTruthy();
    expect(mine!.suggested_task_id).toBe(fixture.taskId);
  });

  test("the organiser can close registration from the settings pages", async ({
    page,
  }) => {
    // Worth an e2e rather than a unit test: the risk is a checkbox that
    // renders but is not wired to the save, which only a real click finds.
    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/settings/access`);
    await expect(page.getByRole("heading", { name: "Access", exact: true })).toBeVisible({
      timeout: 15_000,
    });

    const box = page.getByLabel("Let pilots register themselves by submitting a track");
    await expect(box).toBeChecked(); // on by default, as the migration sets it
    // Click the visible label, not the input: the kit hides the real checkbox
    // under a styled span, so that is both what a person clicks and the only
    // thing Playwright can reach.
    await page
      .getByText("Let pilots register themselves by submitting a track")
      .click();
    await expect(box).not.toBeChecked();
    await page.getByRole("button", { name: /^Save/ }).first().click();

    await expect
      .poll(async () => {
        const res = await page.request.get(`/api/comp/${fixture.compId}`);
        return ((await res.json()) as { open_registration: boolean }).open_registration;
      })
      .toBe(false);

    // And the roster says so, which is the whole point of surfacing it there.
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/pilots`);
    await expect(page.getByText("Registration closed")).toBeVisible();

    // Put it back so the rest of the file's expectations still hold.
    await page.request.patch(`/api/comp/${fixture.compId}`, {
      data: { open_registration: true },
    });
  });

  test("the score card waits rather than saying the pilot has no score", async ({
    page,
  }) => {
    // Straight after an upload the served score blob is the STALE pre-upload
    // one, which does not contain the new pilot. Telling somebody who has just
    // submitted that their score cannot be found reads as "your track did not
    // go in" — the worst answer available.
    //
    // That window is milliseconds wide in practice, so it cannot be produced
    // by racing the real revalidation. Intercepting the score response is the
    // only way to pin the behaviour deterministically.
    // A routed task with a real scored field — the report card refuses a
    // routeless task before it ever looks at the scores.
    const comps = (await (await admin.get("/api/comp")).json()) as {
      comps: { comp_id: string; test: boolean }[];
    };
    let target: { compId: string; taskId: string; pilotId: string } | null = null;
    for (const comp of comps.comps.filter((c) => !c.test)) {
      const detail = (await (await admin.get(`/api/comp/${comp.comp_id}`)).json()) as {
        tasks: { task_id: string; has_xctsk: boolean }[];
      };
      for (const t of detail.tasks.filter((t) => t.has_xctsk)) {
        const score = (await (
          await admin.get(`/api/comp/${comp.comp_id}/task/${t.task_id}/score`)
        ).json()) as { class_scores?: { pilots: { comp_pilot_id: string }[] }[] };
        const pilot = score.class_scores?.[0]?.pilots?.[0];
        if (pilot) {
          target = {
            compId: comp.comp_id,
            taskId: t.task_id,
            pilotId: pilot.comp_pilot_id,
          };
          break;
        }
      }
      if (target) break;
    }
    expect(target, "a seeded comp with a scored task — run `bun run seed`").toBeTruthy();

    // Serve a STALE score body that does not contain this pilot: exactly the
    // state the store is in for the moment after an upload. Intercepting is
    // the only way to hold that window open — racing the real revalidation
    // would be a flake, not a test.
    await page.route("**/api/comp/*/task/*/score*", async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, stale: true, class_scores: [] } });
    });

    await page.goto(
      `${BASE_URL}/comp/${target!.compId}/task/${target!.taskId}/pilot/${target!.pilotId}`
    );

    await expect(page.getByText(/Updating scores/)).toBeVisible({
      timeout: 15_000,
    });
    // And a way out, so nobody is stranded on a spinner.
    await expect(page.getByRole("link", { name: "Go to the task" })).toBeVisible();
    // Emphatically NOT the dead end this replaced.
    await expect(page.getByText("No score found for this pilot")).toHaveCount(0);
  });

  test.describe("the organiser's own upload, from the manage grid", () => {
    // TaskScoresAdmin has its own upload path — no dialog, no shared form, a
    // FileTrigger straight onto the per-pilot endpoint. It had no test of any
    // kind, and had drifted: an invented 5 MB check on the UNCOMPRESSED file,
    // against a server that caps 2 MB decompressed.

    // A ROUTED task, the usual one to manage (practice-day.spec.ts manages one
    // with no route) — the flow's own fixture task deliberately has none. Dated
    // yesterday so it never displaces "Today's Task" as the comp's suggestion,
    // which the picker tests above rely on.
    let gridTaskId: string;

    test.beforeAll(async () => {
      const xctsk = JSON.parse(await readFile(SAMPLE_XCTSK, "utf8")) as unknown;
      const res = await admin.post(`/api/comp/${fixture.compId}/task`, {
        data: {
          name: "Routed Task",
          task_date: yesterday(),
          pilot_classes: ["open"],
          xctsk,
        },
      });
      expect(res.ok(), "routed task for the manage grid").toBeTruthy();
      gridTaskId = ((await res.json()) as { task_id: string }).task_id;
    });

    /** Open the task page as an admin and wait for the grid to mount. */
    async function openGrid(page: Page): Promise<void> {
      await devLogin(page);
      await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${gridTaskId}`);
      // The list mounts only after the admin check resolves. The upload is
      // on the pilot's own page for this task since #860, which their row
      // opens, so sync on that page's own control.
      const row = page
        .getByRole("grid", { name: /^Manage pilots & tracks/ })
        .getByRole("row")
        .first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await row.click();
      await expect(page.getByRole("button", { name: /Upload track/ })).toBeVisible({
        timeout: 20_000,
      });
    }

    test("an oversized tracklog is refused here, with the limit and a remedy", async ({
      page,
    }) => {
      await openGrid(page);

      // 3 MB of IGC: an ordinary all-day flight at 1 Hz. It gzips to well
      // under the compressed cap, so only the decompressed cap catches it —
      // and the old 5 MB rule waved it straight through to a bare 400.
      const padding = "LPLT padding to make this a realistically long tracklog\r\n";
      const big = PLAIN_IGC + padding.repeat(Math.ceil((3 * 1024 * 1024) / padding.length));
      expect(big.length).toBeGreaterThan(3 * 1024 * 1024);

      // Nothing may reach the server: being told at the door is the point.
      let posted = 0;
      await page.route("**/api/comp/*/task/*/igc/*", async (route) => {
        posted += 1;
        await route.abort();
      });

      await page.locator('input[type="file"]').setInputFiles({
        name: "all-day.igc",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(big),
      });

      await expect(page.getByText(/over the 2 MB limit/)).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(/Trim it to the flight/)).toBeVisible();
      expect(posted, "the file must not have been sent").toBe(0);
    });

    test("a track flown on another day is refused here, and nothing is announced", async ({
      page,
    }) => {
      await openGrid(page);

      // A real tracklog with B records, flown on 12 December 2020. The
      // fixture task is dated today, and the organiser is bound by the day
      // rule like everyone else (track-day.ts): the file is refused, not
      // stored and withheld as it was until 2026-12. The pilot it belongs to
      // is not on this screen, so the refusal has to be said here.
      await page.locator('input[type="file"]').setInputFiles(SAMPLE_IGC);

      const refusal = page.getByRole("alert").filter({
        hasText: "A track can only be filed on the day it was flown.",
      });
      await expect(refusal).toBeVisible({ timeout: 30_000 });
      await expect(refusal).toContainText("This track was flown on Sat 12 Dec 2020.");
      await expect(page.getByText(/Track uploaded for Jane E2E/)).toHaveCount(0);
    });
  });

  test.describe("closing one task for submissions", () => {
    // A task-level stop, distinct from the comp's close_date. The risk worth
    // an e2e is a checkbox that renders but is not wired to the save, and a
    // page that keeps offering a button the server will refuse.

    test("the organiser closes it, and the task stops taking tracks", async ({
      page,
    }) => {
      await devLogin(page);
      await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);

      // Task settings are a routed page since #637, and "Task settings" is a
      // row of the task page's ⋯ menu (issue #863) while the task has no
      // route, as this one has none. The organiser's rows
      // arrive once the session has resolved, so wait for the row's link in
      // the markup before opening the menu.
      await expect(
        page
          .getByRole("navigation", { name: "Page actions" })
          .getByRole("link", { name: "Task settings" })
      ).toHaveCount(1, { timeout: 20_000 });
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Task settings" }).click();

      // A switch on the settings page, where it was a checkbox in the dialog:
      // it is an on/off setting rather than a form checkbox, and RAC gives it
      // role="switch" accordingly. It reads positively (#649), so closing the
      // task is turning it OFF.
      const box = page.getByRole("switch", {
        name: /^Open for track submissions/,
      });
      await expect(box).toBeChecked(); // submissions_closed default 0 = open
      // RAC hides the real input under the styled track, so the visible label
      // is both what a person taps and the only thing Playwright can.
      await page.getByText("Open for track submissions").click();
      await expect(box).not.toBeChecked();
      await page.getByRole("button", { name: /^Save/ }).first().click();

      await expect
        .poll(
          async () => {
            const res = await page.request.get(
              `/api/comp/${fixture.compId}/task/${fixture.taskId}`
            );
            return ((await res.json()) as { submissions_closed: boolean })
              .submissions_closed;
          },
          { timeout: 15_000 }
        )
        .toBe(true);

      // Saving returns to the task page, which is what the organiser was
      // looking at — and where the notice belongs: said above the fold, so a
      // pilot learns before choosing a file.
      // Exact: the same words appear inside the sentences below the badge.
      await expect(
        page.getByText("Closed for track submissions", { exact: true })
      ).toBeVisible({ timeout: 20_000 });

      // A signed-OUT visitor gets the sentence, not a button that would 403.
      const visitor = await page.context().browser()!.newContext();
      const visitorPage = await visitor.newPage();
      await visitorPage.goto(
        `${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`
      );
      await expect(
        visitorPage.getByText("This task is closed for track submissions.")
      ).toBeVisible({ timeout: 20_000 });
      // No "Submit your track" in the bar: its button is a link.
      await expect(
        visitorPage.getByRole("link", { name: "Submit your track" })
      ).toHaveCount(0);

      // And /submit stops offering it — the only user-side coverage of the
      // open-now SQL change.
      await visitorPage.goto(`${BASE_URL}/submit`);
      await chooseFile(visitorPage);
      await expect(taskList(visitorPage)).toBeVisible({ timeout: 20_000 });
      await expect(
        visitorPage.getByRole("radio", { name: /Today's Task/ })
      ).toHaveCount(0);
      await visitor.close();

      // The organiser still can — the stop is aimed at pilots, not at them.
      await expect(page.getByText("You can still upload as an organiser.")).toBeVisible();
      await expect(
        page
          .getByRole("navigation", { name: "Next steps" })
          .getByRole("link", { name: "Submit your track" })
      ).toBeVisible();

      // Put it back so the rest of the file's expectations still hold — and
      // CHECK that it went back. This task is shared with the test below,
      // which asserts the Submit button is offered; a silently failed restore
      // would surface there instead of here, as a mystery.
      const reopen = await page.request.patch(
        `/api/comp/${fixture.compId}/task/${fixture.taskId}`,
        { data: { submissions_closed: false } }
      );
      expect(reopen.ok(), "reopened the task for the tests that follow").toBeTruthy();
    });
  });

  test.describe("which registration is this?", () => {
    // A signed-in pilot whose account matches nothing on the roster used to be
    // given a SECOND entry, silently. Now they are asked.

    let strangerCompId: string;
    let strangerTaskId: string;

    test.beforeAll(async () => {
      // Its own comp: the shared fixture's roster would otherwise change
      // under the anonymous tests above.
      // Public, so a signed-in pilot who is not its admin can reach it.
      const compRes = await admin.post("/api/comp", {
        data: { name: e2eCompName("claim"), category: "hg", pilot_classes: ["open"], test: false },
      });
      const { comp_id } = (await compRes.json()) as { comp_id: string };
      strangerCompId = comp_id;

      const taskRes = await admin.post(`/api/comp/${comp_id}/task`, {
        data: { name: "Claim Task", task_date: today(), pilot_classes: ["open"] },
      });
      strangerTaskId = ((await taskRes.json()) as { task_id: string }).task_id;

      // Registered with an address that is nobody's account — the mistyped
      // email at the heart of the whole problem.
      await admin.post(`/api/comp/${comp_id}/pilot`, {
        data: {
          registered_pilot_name: "Mistyped Pilot",
          pilot_class: "open",
          registered_pilot_email: "mistyped@nowhere.invalid",
        },
      });
    });

    test.afterAll(async () => {
      if (strangerCompId) await admin.delete(`/api/comp/${strangerCompId}`);
    });

    test("asks the pilot instead of quietly making a second entry", async ({
      page,
    }) => {
      await devLogin(page);
      await page.goto(
        `${BASE_URL}/submit?comp=${strangerCompId}&task=${strangerTaskId}`
      );
      await chooseFile(page, { name: "claimed.igc", text: PLAIN_IGC });

      // The question is asked as soon as there is a file, not after they
      // press Submit.
      const group = page.getByRole("radiogroup", {
        name: "Which registration are you?",
      });
      await expect(group).toBeVisible({ timeout: 20_000 });
      await expect(
        group.getByRole("radio", { name: /Mistyped Pilot/ })
      ).toBeVisible();
      // The escape hatch is offered too, and nothing is preselected — a
      // preselected candidate is how a track gets filed against a stranger.
      await expect(
        group.getByRole("radio", { name: /None of these/ })
      ).toBeVisible();
      for (const r of await group.getByRole("radio").all()) {
        await expect(r).not.toBeChecked();
      }

      // And the promise about the audit log and the email is made UPFRONT.
      await expect(
        page.getByText(/logged publicly and emailed to the registered pilot/)
      ).toBeVisible();

      // Choosing the registration files the track against it — the roster
      // does not grow, which is the entire point.
      await page.getByText("Mistyped Pilot", { exact: true }).click();
      await page.getByRole("button", { name: SUBMIT }).first().click();

      await expect(
        page.getByText(/Track (submitted|replaced) for Mistyped Pilot/)
      ).toBeVisible({ timeout: 20_000 });

      const roster = (await (
        await admin.get(`/api/comp/${strangerCompId}/pilot`)
      ).json()) as { pilots: unknown[] };
      expect(roster.pilots, "no duplicate registration").toHaveLength(1);
    });
  });

  test("the task page offers Submit track to a signed-out visitor", async ({ page }) => {
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);
    // This used to read "Sign in to submit your track".
    //
    // The explicit timeout is not padding. This page is server-rendered and
    // the button is behind the `mounted` gate, so it is legitimately absent
    // on first paint — the assertion is waiting for hydration, not for a
    // render. On the default 5s this failed on CI at 6.2s while every
    // neighbouring assertion in this file already used 15-20s.
    //
    // A link to /submit, not a dialog (#820) — task-submit-link.spec.ts
    // follows it. It is the bar's labelled button, after ⋯.
    await expect(page.locator("header").getByRole("link", { name: "Submit your track" })).toHaveCount(1, { timeout: 20_000 });
  });
});
