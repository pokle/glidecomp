/**
 * The submit form asks for the file first, because the file answers most of
 * the rest (docs/track-submission.md, "The file answers first"):
 *
 *  - its fixes say which day it was flown, so the form chooses the task,
 *    shows it under that day, and only questions a task a person named;
 *  - its A record says which logger wrote it, so on day two the form names
 *    the pilot that logger flew for, and nothing has to be typed;
 *  - every file, one or several, is a card of its own, with the file's
 *    flight, its task and its pilot, and nothing about a file is anywhere
 *    else on the page;
 *  - the same file sent twice is answered once.
 *
 * Until a file is chosen, the file is the only card on the page.
 *
 * Signed out, like track-submission.spec.ts, but for the organiser's test:
 * the pilot this is for has just landed and has no account. Each test has its
 * own pilot and its own logger, so no test's tracks decide another's
 * proposal, and none spends another's six submissions a day.
 */
import {
  test,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "./fixtures/test";
import { gzipSync } from "node:zlib";
import { E2E_ORGANISER, FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

/**
 * The form's Submit: "Submit" with no file, "Submit 1 track" with one. With
 * a file it is drawn twice, in the bar and at the foot of the form; `.first()`
 * is the bar's.
 */
const SUBMIT = /^Submit(?: \d+ tracks?)?$/;

const utcDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const TODAY = utcDay(0);
const YESTERDAY = utcDay(-1);

/** "Sat, 5 Dec 2026", as the form says a day (`formatTaskDate`). */
function saidDay(isoDay: string): string {
  const [y, m, d] = isoDay.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()];
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${weekday}, ${d} ${month} ${y}`;
}

/**
 * A tracklog with real fixes: an hour's flight on `day`, written by `logger`.
 *
 * Flown from 12:00 UTC, so it is the same calendar day in every zone a
 * competition could be in, and the task dates above (UTC days) agree with it
 * wherever the suite runs. Made-up device IDs, in the shape XCTrack writes.
 */
function flightIgc(day: string, logger: string): string {
  const [y, m, d] = day.split("-");
  const lines = [`AXCT${logger}`, `HFDTE${d}${m}${y.slice(2)}`, "HFPLTPILOTINCHARGE:E2E Pilot"];
  const two = (n: number) => String(n).padStart(2, "0");
  for (let i = 0; i < 360; i++) {
    const t = 12 * 3600 + i * 10;
    const clock = `${two(Math.floor(t / 3600))}${two(Math.floor(t / 60) % 60)}${two(t % 60)}`;
    // About 33 km/h due north, and a climb off the hill: a flight, not a walk.
    const minutes = Math.round((10 + i * 0.05) * 1000);
    const lat = `36${String(minutes).padStart(5, "0")}S`;
    const alt = String(1000 + Math.min(i, 120) * 8).padStart(5, "0");
    lines.push(`B${clock}${lat}14710000EA${alt}${alt}`);
  }
  return lines.join("\r\n") + "\r\n";
}

const asFile = (name: string, igc: string) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(igc),
});

/**
 * A made-up logger ID for one test, and a new one for each attempt at it. A
 * test that types who the pilot is must meet a logger nobody has flown, or
 * the form names the pilot itself and there is no field to type in: so the
 * track a failed first attempt stored must not be found by the retry.
 */
const LOGGER_OF = {
  task: 1,
  link: 2,
  known: 3,
  several: 4,
  clash: 5,
  twice: 6,
  old: 7,
  steps: 8,
  lent: 9,
  fresh: 0,
} as const;
const loggerFor = (which: keyof typeof LOGGER_OF, retry: number) =>
  `0a1b2c3d-${LOGGER_OF[which]}${retry}00-4a6b-8c9d-00000000000${LOGGER_OF[which]}`;

interface Fixture {
  compId: string;
  compName: string;
  todayTask: string;
  yesterdayTask: string;
}

const PILOTS = ["Task", "Link", "Known", "Several", "Twice", "Alpha", "Bravo", "Unsent"] as const;
const emailOf = (who: (typeof PILOTS)[number]) => `file-first-${who.toLowerCase()}@test.local`;
const civlOf = (who: (typeof PILOTS)[number]) => `e2e-ff-${who.toLowerCase()}`;
const nameOf = (who: (typeof PILOTS)[number]) => `${who} Filefirst`;

async function createFixture(admin: APIRequestContext): Promise<Fixture> {
  const organiserSignIn = await admin.post("/api/auth/dev-login", { data: E2E_ORGANISER });
  expect(organiserSignIn.ok(), "organiser dev-login").toBeTruthy();
  const superSignIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(superSignIn.ok(), "super admin re-login").toBeTruthy();

  const compName = e2eCompName("file-first");
  // Public: every submission here is anonymous, and a hidden comp 404s.
  const compRes = await admin.post("/api/comp", {
    data: { name: compName, category: "hg", pilot_classes: ["open"], test: false },
  });
  expect(compRes.ok()).toBeTruthy();
  const { comp_id: compId } = (await compRes.json()) as { comp_id: string };
  const adminsRes = await admin.patch(`/api/comp/${compId}`, {
    data: { admin_emails: [E2E_ORGANISER.email] },
  });
  expect(adminsRes.ok(), "set organiser as sole admin").toBeTruthy();

  const task = async (name: string, date: string) => {
    const res = await admin.post(`/api/comp/${compId}/task`, {
      data: { name, task_date: date, pilot_classes: ["open"] },
    });
    expect(res.ok(), `create ${name}`).toBeTruthy();
    return ((await res.json()) as { task_id: string }).task_id;
  };
  const yesterdayTask = await task("Yesterday's Task", YESTERDAY);
  const todayTask = await task("Today's Task", TODAY);

  for (const who of PILOTS) {
    const res = await admin.post(`/api/comp/${compId}/pilot`, {
      data: {
        registered_pilot_name: nameOf(who),
        pilot_class: "open",
        registered_pilot_civl_id: civlOf(who),
        registered_pilot_email: emailOf(who),
      },
    });
    expect(res.ok(), `register ${who}`).toBeTruthy();
  }
  return { compId, compName, todayTask, yesterdayTask };
}

/** Sign the page in. Cookie plumbing as in track-submission.spec.ts. */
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

const fileInput = (page: Page) => page.locator('input[type="file"]').first();
/**
 * A file's task once its day has named it: a line on its card, the task's
 * name and date. Not a control: the day decides, and there is nothing to
 * open.
 */
const taskRow = (scope: Page | Locator, task: string, isoDay: string) =>
  scope.getByText(`${task} · ${saidDay(isoDay)}`);
const submit = (page: Page) => page.getByRole("button", { name: SUBMIT }).first();

test.describe("the submit form asks for the file first", () => {
  let admin: APIRequestContext;
  let fixture: Fixture;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();
    fixture = await createFixture(admin);
  });

  test.afterAll(async () => {
    if (fixture?.compId) {
      const gone = await admin.delete(`/api/comp/${fixture.compId}`);
      expect(gone.ok(), "delete the fixture competition").toBeTruthy();
    }
    await admin.dispose();
  });

  test("the file is the only card until one is chosen, then the file's card", async ({
    page,
  }, testInfo) => {
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    const cards = page.getByRole("heading", { level: 2 });
    // Nothing to read, and nothing to answer, but the file: one card, and
    // in it one button.
    await expect(cards).toHaveText(["Submit your track log"]);
    const first = cards.first().locator("xpath=..");
    await expect(first).toHaveText(/^Submit your track log\s*Choose IGC file…$/);
    await expect(page.getByRole("textbox", { name: "Email address" })).toHaveCount(0);
    await expect(submit(page)).toBeDisabled();

    await fileInput(page).setInputFiles(
      asFile("today.igc", flightIgc(TODAY, loggerFor("steps", testInfo.retry)))
    );
    // One file is a card of its own, as each of several is, and everything
    // about the file is on it: who its pilot is, too. No card comes after.
    await expect(cards).toHaveText(["Submit your track log", "today.igc"]);
    const card = page.getByTestId("file-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("heading", { name: "Pilot for today.igc" })).toBeVisible();
    await expect(card.getByRole("textbox", { name: "Email address" })).toBeVisible();
    // The button now adds, and the competition is said beside it.
    await expect(page.getByRole("button", { name: "Add another file…" })).toBeVisible();
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
    await expect(submit(page)).toBeEnabled();

    // Taking the file away takes the page back to the one question.
    await page.getByRole("button", { name: "Remove today.igc" }).click();
    await expect(cards).toHaveText(["Submit your track log"]);
    await expect(submit(page)).toBeDisabled();
  });

  test("until Submit is pressed, the page says nothing has gone", async ({
    page,
  }, testInfo) => {
    // A pilot read the form, with their file's card on it, as done, and
    // never pressed Submit (December 2026).
    const logger = loggerFor("unsent", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await expect(page.getByRole("button", { name: "Submit", exact: true })).toBeDisabled();
    // Nothing chosen: nothing to lose, and nothing to say about it.
    await expect(page.getByTestId("not-sent-yet")).toHaveCount(0);

    await fileInput(page).setInputFiles(asFile("today.igc", flightIgc(TODAY, logger)));
    const card = page.getByTestId("file-card");
    // On the file's card, and under the last card, beside a Submit that says
    // what it sends: the same button as the bar's, where the eye already is.
    await expect(card.getByTestId("file-not-sent")).toHaveText("Not sent");
    const footer = page.getByTestId("not-sent-yet");
    await expect(footer).toContainText(
      "Not sent yet. Press Submit to send this track to the organiser."
    );
    await expect(page.getByRole("button", { name: "Submit 1 track" })).toHaveCount(2);
    await expect(footer.getByRole("button", { name: "Submit 1 track" })).toBeVisible();

    // Two files: the count follows.
    await fileInput(page).setInputFiles(asFile("again.igc", flightIgc(YESTERDAY, logger)));
    await expect(page.getByRole("button", { name: "Submit 2 tracks" })).toHaveCount(2);
    await expect(footer).toContainText("Press Submit to send these tracks to the organiser.");

    // A filled Submit is always in view: the foot's while it is on the
    // screen, the bar's while it is a scroll away. Nothing sticks to the
    // bottom. The kit owns the rule, and forms.spec.ts holds the rest of it.
    const filled = /(^|\s)bg-primary(\s|$)/;
    const barSubmit = page.getByRole("button", { name: "Submit 2 tracks" }).first();
    const footSubmit = footer.getByRole("button", { name: "Submit 2 tracks" });
    await page.setViewportSize({ width: 390, height: 600 });
    await footSubmit.scrollIntoViewIfNeeded();
    await expect(barSubmit).not.toHaveClass(filled);
    await expect(footSubmit).toHaveClass(filled);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(footSubmit).not.toBeInViewport();
    await expect(barSubmit).toHaveClass(filled);
    await page.getByRole("button", { name: "Remove again.igc" }).click();
    await expect(page.getByRole("button", { name: "Submit 1 track" })).toHaveCount(2);

    // Leaving by a link asks first. Stay keeps the file where it was.
    await page.getByRole("button", { name: "Main menu" }).click();
    await page.getByRole("menuitem", { name: "Competitions" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Your track has not been sent");
    await expect(dialog).toContainText("If you leave now, it will not reach the organiser.");
    await dialog.getByRole("button", { name: "Stay" }).click();
    await expect(page).toHaveURL(/\/submit\b/);
    await expect(card).toHaveCount(1);

    // The foot's Submit sends it, and then nothing is left to ask about.
    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Unsent"));
    await footer.getByRole("button", { name: "Submit 1 track" }).click();
    await expect(page.getByText(`Track submitted for ${nameOf("Unsent")}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("not-sent-yet")).toHaveCount(0);
    await page.getByRole("button", { name: "Main menu" }).click();
    await page.getByRole("menuitem", { name: "Competitions" }).click();
    await expect(page).toHaveURL(/\/comp\b/);
  });

  test("the file's date chooses the task, on the file's card", async ({ page }, testInfo) => {
    const logger = loggerFor("task", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles(asFile("yesterday.igc", flightIgc(YESTERDAY, logger)));

    // What the browser read in the file, on the file's card.
    const card = page.getByTestId("file-card");
    await expect(card.getByText(`Flown ${saidDay(YESTERDAY)}`)).toBeVisible();
    await expect(card.getByText("Pilot named in the file:")).toContainText("E2E Pilot");

    // The file's day names the task, and the server takes it on no other:
    // the task is a line to read, with its date. Nothing opens, and there is
    // no list.
    await expect(
      card.getByText(`Yesterday's Task (open) · ${saidDay(YESTERDAY)}`)
    ).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "Task for yesterday.igc" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: /^Task for yesterday\.igc/ })).toHaveCount(0);

    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Task"));
    await submit(page).click();

    await expect(page.getByText(`Track submitted for ${nameOf("Task")}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(new RegExp(`Yesterday's Task, ${fixture.compName}`))).toBeVisible();
  });

  test("a link's task gives way to the task of the file's day", async ({ page }, testInfo) => {
    const logger = loggerFor("link", testInfo.retry);
    await page.goto(
      `${FRONTEND_URL}/submit?comp=${fixture.compId}&task=${fixture.todayTask}`
    );
    await fileInput(page).setInputFiles(asFile("yesterday.igc", flightIgc(YESTERDAY, logger)));

    // The link named today's task. The file was flown yesterday, and the
    // server refuses it on any other day, so yesterday's task it is. Nothing
    // offers a switch, because there is nothing to switch to.
    const card = page.getByTestId("file-card");
    await expect(
      card.getByText(`Yesterday's Task (open) · ${saidDay(YESTERDAY)}`)
    ).toBeVisible();
    await expect(card.getByText(/Today's Task/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Switch to/ })).toHaveCount(0);
  });

  test("a file from a day with no open task has no task, and says so", async ({
    page,
  }, testInfo) => {
    const logger = loggerFor("old", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles(asFile("old.igc", flightIgc("2026-01-01", logger)));

    await expect(
      page.getByText(
        `This track was flown on Thu, 1 Jan 2026. ${fixture.compName} has no task open for that day.`
      )
    ).toBeVisible({ timeout: 15_000 });
    // Nothing to choose between: no list, and no task guessed.
    await expect(page.getByRole("radio", { name: /Task/ })).toHaveCount(0);
  });

  test("on day two the logger names the pilot, and nothing is typed", async ({
    page,
  }, testInfo) => {
    const logger = loggerFor("known", testInfo.retry);
    // Day one, by the pilot's CIVL ID: the logger has now flown for them.
    const dayOne = await admin.post(
      `/api/comp/${fixture.compId}/task/${fixture.yesterdayTask}/igc/open-submit`,
      {
        headers: {
          "x-pilot-ident-kind": "civl_id",
          "x-pilot-ident": civlOf("Known"),
          "content-type": "application/octet-stream",
        },
        data: gzipSync(Buffer.from(flightIgc(YESTERDAY, logger))),
      }
    );
    expect(dayOne.ok(), "day one's submission").toBeTruthy();

    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles(asFile("today.igc", flightIgc(TODAY, logger)));

    const proposal = page.getByTestId("logger-proposal");
    await expect(proposal).toContainText(`${nameOf("Known")} (open)`, { timeout: 15_000 });
    await expect(proposal).toContainText(
      `The logger that recorded this file last flew for ${nameOf("Known")}.`
    );
    // On the file's card, under its Pilot, in place of the fields that ask
    // who the track is for.
    await expect(page.getByTestId("file-card").getByTestId("logger-proposal")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Email address" })).toHaveCount(0);
    // And the pilot is still told what a submission does.
    await expect(
      page.getByText("Submissions are logged publicly and emailed to the registered pilot when we have their address.")
    ).toBeVisible();

    await submit(page).click();
    await expect(page.getByText(`Track submitted for ${nameOf("Known")}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(new RegExp(`Today's Task, ${fixture.compName}`))).toBeVisible();

    // The public record says how the pilot was named.
    const audit = await admin.get(`/api/comp/${fixture.compId}/audit`);
    expect(audit.ok()).toBeTruthy();
    expect(JSON.stringify(await audit.json())).toContain("matched on logger");
  });

  test("Not this pilot? puts back the fields that ask", async ({ page }, testInfo) => {
    // The same logger as the test above, which has flown for "Known" by now.
    // Run alone it has flown for nobody, so make sure of it here: the same
    // file again changes nothing.
    const logger = loggerFor("known", testInfo.retry);
    const dayOne = await admin.post(
      `/api/comp/${fixture.compId}/task/${fixture.yesterdayTask}/igc/open-submit`,
      {
        headers: {
          "x-pilot-ident-kind": "civl_id",
          "x-pilot-ident": civlOf("Known"),
          "content-type": "application/octet-stream",
        },
        data: gzipSync(Buffer.from(flightIgc(YESTERDAY, logger))),
      }
    );
    expect(dayOne.ok(), "day one's submission").toBeTruthy();

    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles(asFile("today.igc", flightIgc(TODAY, logger)));
    await page.getByRole("button", { name: `Not ${nameOf("Known")}?` }).click();

    await expect(page.getByTestId("logger-proposal")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Email address" })).toBeVisible();
  });

  test("several files are each set against the task of their own day", async ({
    page,
  }, testInfo) => {
    const logger = loggerFor("several", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles([
      asFile("day-one.igc", flightIgc(YESTERDAY, logger)),
      asFile("day-two.igc", flightIgc(TODAY, logger)),
    ]);

    // One competition, said once, with the way to add more files.
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add another file…" })).toBeVisible();

    // Each file is a card of its own: its flight, and its task from its own
    // date. Nothing about a file is anywhere else on the page.
    const cards = page.getByTestId("file-card");
    await expect(cards).toHaveCount(2);
    const dayOne = cards.filter({ has: page.getByRole("heading", { name: "day-one.igc" }) });
    await expect(dayOne.getByText(`Flown ${saidDay(YESTERDAY)}`)).toBeVisible();
    await expect(taskRow(dayOne, "Yesterday's Task (open)", YESTERDAY)).toBeVisible();
    await expect(dayOne.getByRole("button", { name: "Remove day-one.igc" })).toBeVisible();
    await expect(dayOne.getByRole("button", { name: /^Task for day-one\.igc/ })).toHaveCount(0);
    const dayTwo = cards.filter({ has: page.getByRole("heading", { name: "day-two.igc" }) });
    await expect(taskRow(dayTwo, "Today's Task (open)", TODAY)).toBeVisible();

    // One pilot flew them all, so who is asked once: on the first file's
    // card, and the second points at it. No card comes after the files, and
    // neither has a roster to choose from.
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      "Submit your track log",
      "day-one.igc",
      "day-two.igc",
    ]);
    await expect(cards.getByRole("button", { name: /^Pilot for / })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Email address" })).toHaveCount(1);
    await expect(dayTwo.getByText("The same pilot as day-one.igc.")).toBeVisible();

    await dayOne.getByRole("textbox", { name: "Email address" }).fill(emailOf("Several"));
    await submit(page).click();

    await expect(page.getByRole("heading", { name: "2 files submitted" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Track submitted for ${nameOf("Several")}`)).toHaveCount(2);
    // These tasks have no route, so nothing is scored: each track leads to its
    // flight. The link is on its own track, so the foot has neither.
    await expect(page.getByRole("link", { name: "Climbs and glides" })).toHaveCount(2);
    const foot = page.getByRole("navigation", { name: "Next steps" });
    await expect(foot.getByRole("listitem")).toHaveText(["Submit another track"]);
    await expect(page.getByText(new RegExp(`Yesterday's Task, ${fixture.compName}`))).toBeVisible();
    await expect(page.getByText(new RegExp(`Today's Task, ${fixture.compName}`))).toBeVisible();
  });

  test("an organiser sends a day's files at once, each to its own pilot", async ({
    page,
    request,
  }, testInfo) => {
    const known = loggerFor("lent", testInfo.retry);
    const unknown = loggerFor("fresh", testInfo.retry);
    // Yesterday Alpha submitted from this logger, so today it names Alpha.
    const dayOne = await request.post(
      `/api/comp/${fixture.compId}/task/${fixture.yesterdayTask}/igc/open-submit`,
      {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Encoding": "gzip",
          "x-pilot-ident-kind": "email",
          "x-pilot-ident": emailOf("Alpha"),
        },
        data: gzipSync(Buffer.from(flightIgc(YESTERDAY, known))),
      }
    );
    expect(dayOne.ok(), "Alpha's day one").toBeTruthy();

    await signIn(page, E2E_ORGANISER);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    // One press of the file button, two pilots' files.
    await fileInput(page).setInputFiles([
      asFile("alpha.igc", flightIgc(TODAY, known)),
      asFile("bravo.igc", flightIgc(TODAY, unknown)),
    ]);

    const cards = page.getByTestId("file-card");
    await expect(cards).toHaveCount(2);
    const alpha = cards.filter({ has: page.getByRole("heading", { name: "alpha.igc" }) });
    const bravo = cards.filter({ has: page.getByRole("heading", { name: "bravo.igc" }) });

    // Both files are for one task, which is no clash: they are two pilots'.
    await expect(taskRow(alpha, "Today's Task (open)", TODAY)).toBeVisible();
    await expect(taskRow(bravo, "Today's Task (open)", TODAY)).toBeVisible();

    // A file whose logger is known arrives with its pilot, and says why.
    const alphaPilot = alpha.getByRole("button", { name: "Pilot for alpha.igc" });
    await expect(alphaPilot).toContainText(`${nameOf("Alpha")} (open)`, { timeout: 15_000 });
    await expect(alpha.getByText("Chosen from the file's logger.")).toBeVisible();

    // A file nothing is known about is a question, never the organiser.
    const bravoPilot = bravo.getByRole("button", { name: "Pilot for bravo.igc" });
    await expect(bravoPilot).toContainText("Choose a pilot");

    // Unanswered, nothing is sent. The file's own card says what it wants,
    // where it is answered, and focus is taken there: no banner to read
    // first and then go looking.
    await submit(page).click();
    await expect(bravo.getByRole("alert")).toHaveText("Choose a pilot.");
    await expect(bravoPilot).toBeFocused();
    await expect(alpha.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("We could not accept that track")).toHaveCount(0);

    await bravoPilot.click();
    await bravo.getByRole("option", { name: `${nameOf("Bravo")} (open)` }).click();
    await expect(bravoPilot).toContainText(`${nameOf("Bravo")} (open)`);
    // Answered, so the card stops asking.
    await expect(bravo.getByRole("alert")).toHaveCount(0);

    // Every file has its pilot on its card, and no card comes after them.
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      "Submit your track log",
      "alpha.igc",
      "bravo.igc",
    ]);
    await expect(
      page.getByText("Submissions are logged publicly and emailed to the registered pilot when we have their address.")
    ).toBeVisible();

    await submit(page).click();
    await expect(page.getByRole("heading", { name: "2 files submitted" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Track submitted for ${nameOf("Alpha")}`)).toBeVisible();
    await expect(page.getByText(`Track submitted for ${nameOf("Bravo")}`)).toBeVisible();
  });

  test("two files for one task are stopped before either is sent", async ({
    page,
  }, testInfo) => {
    // Nothing is stored here, so this logger never comes to name a pilot.
    const logger = loggerFor("clash", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await fileInput(page).setInputFiles([
      asFile("first-half.igc", flightIgc(TODAY, logger)),
      // Another file of the same day: one more fix makes it another file.
      asFile(
        "second-half.igc",
        flightIgc(TODAY, logger) + "B1300003628000S14710000EA0196001960\r\n"
      ),
    ]);
    await expect(page.getByRole("button", { name: "Remove second-half.igc" })).toBeVisible();
    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Several"));
    await submit(page).click();

    const banner = page.getByRole("alert").filter({ hasText: "We could not accept that track" });
    await expect(banner).toContainText(
      "Two of your files are set for the same task, and only one track can stand for it."
    );
    await expect(banner).toBeInViewport();
    // Nothing went, so both files are still there to settle.
    await expect(page.getByRole("button", { name: "Remove first-half.igc" })).toBeVisible();
  });

  test("the same file sent twice is answered once", async ({ page }, testInfo) => {
    const igc = flightIgc(TODAY, loggerFor("twice", testInfo.retry));
    for (const title of [
      `Track submitted for ${nameOf("Twice")}`,
      `Track already submitted for ${nameOf("Twice")}`,
    ]) {
      await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
      await fileInput(page).setInputFiles(asFile("today.igc", igc));
      // The second time round the logger names the pilot; the first, we do.
      const email = page.getByRole("textbox", { name: "Email address" });
      const proposal = page.getByTestId("logger-proposal");
      await expect(email.or(proposal)).toBeVisible({ timeout: 15_000 });
      if (title.includes("already")) await expect(proposal).toBeVisible({ timeout: 15_000 });
      else await email.fill(emailOf("Twice"));
      await submit(page).click();
      await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
    }
    await expect(
      page.getByText("This exact file was already on file, so nothing has changed.")
    ).toBeVisible();

    // One track, one line in the public record: the re-send wrote nothing.
    const tracks = await admin.get(`/api/comp/${fixture.compId}/task/${fixture.todayTask}/igc`);
    const { tracks: list } = (await tracks.json()) as { tracks: { pilot_name: string }[] };
    expect(list.filter((t) => t.pilot_name === nameOf("Twice"))).toHaveLength(1);
  });
});

// Big K 2026: the organiser's own email was on a pilot's roster entry, so
// their account was linked to it. The picker said "Myself (E2E Organiser)" and
// the line under it "Filing as" the pilot, which read both ways.
test.describe("the submitter's own entry is named as it is filed", () => {
  let admin: APIRequestContext;
  let compId = "";

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
    expect((await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN })).ok()).toBeTruthy();
  });

  test.afterAll(async () => {
    if (compId) expect((await admin.delete(`/api/comp/${compId}`)).ok()).toBeTruthy();
    await admin.dispose();
  });

  test("an organiser linked to a pilot's entry is told so", async ({ page }, testInfo) => {
    await signIn(page, E2E_ORGANISER);
    // A pilot profile, so a roster entry carrying this email links to it.
    const profile = await page.request.patch("/api/comp/pilot", {
      data: { name: E2E_ORGANISER.name },
    });
    expect(profile.ok(), await profile.text()).toBeTruthy();

    const comp = await admin.post("/api/comp", {
      data: { name: e2eCompName("own-entry"), category: "hg", pilot_classes: ["open"], test: false },
    });
    expect(comp.ok()).toBeTruthy();
    compId = ((await comp.json()) as { comp_id: string }).comp_id;
    const admins = await admin.patch(`/api/comp/${compId}`, {
      data: { admin_emails: [E2E_ORGANISER.email] },
    });
    expect(admins.ok()).toBeTruthy();
    const task = await admin.post(`/api/comp/${compId}/task`, {
      data: { name: "Today's Task", task_date: TODAY, pilot_classes: ["open"] },
    });
    expect(task.ok()).toBeTruthy();
    // The organiser's email, typed on another pilot's row.
    for (const [name, email] of [
      ["Rohan Ownentry", E2E_ORGANISER.email],
      ["Other Ownentry", "own-entry-other@test.local"],
    ]) {
      const res = await admin.post(`/api/comp/${compId}/pilot`, {
        data: { registered_pilot_name: name, pilot_class: "open", registered_pilot_email: email },
      });
      expect(res.ok(), `register ${name}`).toBeTruthy();
    }

    await page.goto(`${FRONTEND_URL}/submit?comp=${compId}`);
    await fileInput(page).setInputFiles(
      asFile("today.igc", flightIgc(TODAY, `0a1b2c3d-e${testInfo.retry}00-4a6b-8c9d-00000000000e`))
    );
    const card = page.getByTestId("file-card");
    const pilot = card.getByRole("button", { name: "Pilot for today.igc" });
    // Named by the entry it is filed under, never by the account.
    await expect(pilot).toContainText("Rohan Ownentry (open) — your entry", { timeout: 15_000 });
    await expect(pilot).not.toContainText("Myself");
    await expect(
      card.getByText(
        `This entry is linked to your account (${E2E_ORGANISER.name}). If it isn't you, ask the organiser to unlink it.`
      )
    ).toBeVisible();

    // And it is listed once, not again under its own name.
    await pilot.click();
    await expect(page.getByRole("option", { name: "Other Ownentry (open)" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Rohan Ownentry (open)", exact: true })).toHaveCount(0);
  });

  // The everyday case the two organiser tests above stand beside: a pilot with
  // an account, no organiser, whose account is linked to their own entry.
  // They are asked nothing about who they are — not even with an unclaimed
  // entry on the roster, which is what makes the server ask a pilot who is
  // NOT linked yet — and the track is filed under their entry, as their own.
  test("a pilot linked to their own entry is asked nothing, and the track is theirs", async ({
    page,
  }, testInfo) => {
    // A stable identity, not a per-run one (issue #477): dev-login signs up
    // or in, so the account is made on the first run and reused after that.
    const PILOT = { name: "Linda Ownentry", email: "own-entry-pilot@test.local" };
    await signIn(page, PILOT);
    // A pilot profile, so a roster entry carrying this email links to it.
    const profile = await page.request.patch("/api/comp/pilot", { data: { name: PILOT.name } });
    expect(profile.ok(), await profile.text()).toBeTruthy();

    const compName = e2eCompName("own-pilot");
    const comp = await admin.post("/api/comp", {
      data: { name: compName, category: "hg", pilot_classes: ["open"], test: false },
    });
    expect(comp.ok()).toBeTruthy();
    const pilotComp = ((await comp.json()) as { comp_id: string }).comp_id;
    try {
      const admins = await admin.patch(`/api/comp/${pilotComp}`, {
        data: { admin_emails: [E2E_ORGANISER.email] },
      });
      expect(admins.ok()).toBeTruthy();
      const task = await admin.post(`/api/comp/${pilotComp}/task`, {
        data: { name: "Today's Task", task_date: TODAY, pilot_classes: ["open"] },
      });
      expect(task.ok()).toBeTruthy();
      const taskId = ((await task.json()) as { task_id: string }).task_id;
      for (const [name, email] of [
        [PILOT.name, PILOT.email],
        // Unclaimed: no account has this address.
        ["Unclaimed Ownpilot", "own-pilot-unclaimed@test.local"],
      ]) {
        const res = await admin.post(`/api/comp/${pilotComp}/pilot`, {
          data: { registered_pilot_name: name, pilot_class: "open", registered_pilot_email: email },
        });
        expect(res.ok(), `register ${name}`).toBeTruthy();
      }

      await page.goto(`${FRONTEND_URL}/submit?comp=${pilotComp}`);
      await fileInput(page).setInputFiles(
        asFile("today.igc", flightIgc(TODAY, `0a1b2c3d-d${testInfo.retry}00-4a6b-8c9d-00000000000d`))
      );
      const card = page.getByTestId("file-card");
      await expect(taskRow(card, "Today's Task (open)", TODAY)).toBeVisible({ timeout: 15_000 });

      // The pilot is named by their entry, as a line to read: a pilot who is
      // not an organiser has no roster to choose from.
      await expect(card.getByRole("heading", { name: "Pilot for today.igc" })).toBeVisible();
      await expect(card.getByText(`${PILOT.name} (open) — your entry`, { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect(card.getByRole("button", { name: "Pilot for today.igc" })).toHaveCount(0);
      // Nothing is asked: no identifier, no "which of these is you?", and no
      // warning, because the entry carries the account's own name.
      await expect(page.getByRole("textbox", { name: "Email address" })).toHaveCount(0);
      await expect(card.getByText("Which of these is you?")).toHaveCount(0);
      await expect(card.getByText(/This entry is linked to your account/)).toHaveCount(0);

      await submit(page).click();
      await expect(page.getByText(`Track submitted for ${PILOT.name}`)).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText(new RegExp(`Today's Task, ${compName}`))).toBeVisible();

      // Filed under their entry, as their own upload, not on anyone's behalf.
      const tracks = await admin.get(`/api/comp/${pilotComp}/task/${taskId}/igc`);
      expect(tracks.ok()).toBeTruthy();
      const { tracks: list } = (await tracks.json()) as {
        tracks: { pilot_name: string; uploaded_by_name: string | null; uploaded_on_behalf: boolean; active: boolean }[];
      };
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        pilot_name: PILOT.name,
        uploaded_by_name: PILOT.name,
        uploaded_on_behalf: false,
        active: true,
      });

      // And the roster still holds them once: no second entry was made.
      const roster = await admin.get(`/api/comp/${pilotComp}/pilot`);
      const { pilots } = (await roster.json()) as { pilots: { name: string }[] };
      expect(pilots.map((p) => p.name).sort()).toEqual([PILOT.name, "Unclaimed Ownpilot"].sort());
    } finally {
      expect((await admin.delete(`/api/comp/${pilotComp}`)).ok()).toBeTruthy();
    }
  });

  test("an organiser asked which entry is theirs is told it is not for other pilots", async ({
    page,
  }, testInfo) => {
    // The other way an organiser ends up on a pilot's entry: "Myself", then
    // that pilot picked from "Which of these is you?".
    await signIn(page, E2E_ORGANISER);
    const comp = await admin.post("/api/comp", {
      data: { name: e2eCompName("not-for-others"), category: "hg", pilot_classes: ["open"], test: false },
    });
    expect(comp.ok()).toBeTruthy();
    const otherComp = ((await comp.json()) as { comp_id: string }).comp_id;
    try {
      const admins = await admin.patch(`/api/comp/${otherComp}`, {
        data: { admin_emails: [E2E_ORGANISER.email] },
      });
      expect(admins.ok()).toBeTruthy();
      const task = await admin.post(`/api/comp/${otherComp}/task`, {
        data: { name: "Today's Task", task_date: TODAY, pilot_classes: ["open"] },
      });
      expect(task.ok()).toBeTruthy();
      const pilot = await admin.post(`/api/comp/${otherComp}/pilot`, {
        data: {
          registered_pilot_name: "Unclaimed Ownentry",
          pilot_class: "open",
          registered_pilot_email: "own-entry-unclaimed@test.local",
        },
      });
      expect(pilot.ok()).toBeTruthy();

      await page.goto(`${FRONTEND_URL}/submit?comp=${otherComp}`);
      await fileInput(page).setInputFiles(
        asFile("today.igc", flightIgc(TODAY, `0a1b2c3d-f${testInfo.retry}00-4a6b-8c9d-00000000000f`))
      );
      const card = page.getByTestId("file-card");
      await expect(card.getByText("Which of these is you?")).toBeVisible({ timeout: 15_000 });
      await expect(
        card.getByText(
          "Filing for someone else? Choose them under Pilot instead. Picking their entry here links it to your account."
        )
      ).toBeVisible();
    } finally {
      expect((await admin.delete(`/api/comp/${otherComp}`)).ok()).toBeTruthy();
    }
  });
});
