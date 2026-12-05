/**
 * The submit form asks for the file first, because the file answers most of
 * the rest (docs/track-submission.md, "The file answers first"):
 *
 *  - its fixes say which day it was flown, so the form chooses the task and
 *    says why, and only questions a task a person named;
 *  - its A record says which logger wrote it, so on day two the form names
 *    the pilot that logger flew for, and nothing has to be typed;
 *  - several files are several days, each set against the task of its own;
 *  - the same file sent twice is answered once.
 *
 * Signed out throughout, like track-submission.spec.ts: the pilot this is for
 * has just landed and has no account. Each test has its own pilot and its own
 * logger, so no test's tracks decide another's proposal, and none spends
 * another's six submissions a day.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { gzipSync } from "node:zlib";
import { E2E_ORGANISER, FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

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
const LOGGER_OF = { task: 1, link: 2, known: 3, several: 4, clash: 5, twice: 6, old: 7 } as const;
const loggerFor = (which: keyof typeof LOGGER_OF, retry: number) =>
  `0a1b2c3d-${LOGGER_OF[which]}${retry}00-4a6b-8c9d-00000000000${LOGGER_OF[which]}`;

interface Fixture {
  compId: string;
  compName: string;
  todayTask: string;
  yesterdayTask: string;
}

const PILOTS = ["Task", "Link", "Known", "Several", "Twice"] as const;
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

const fileInput = (page: Page) => page.locator('input[type="file"]').first();
const submit = (page: Page) => page.getByRole("button", { name: "Submit", exact: true });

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

  test("the steps are the file, then the task, then who", async ({ page }) => {
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    const steps = page.getByRole("heading", { level: 2 });
    await expect(steps).toHaveText([
      /^1\.\s*Your IGC file$/,
      /^2\.\s*Which task did you fly\?$/,
      /^3\.\s*Who is the track for\?$/,
    ]);
    await expect(page.getByText("Choose more than one file to submit several days at once.")).toBeVisible();
  });

  test("the file's date chooses the task, and the form says why", async ({ page }, testInfo) => {
    const logger = loggerFor("task", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    // Before a file, the form's own guess: today's task, in an open list.
    await expect(page.getByRole("radio", { name: /Today's Task/ })).toBeChecked({ timeout: 15_000 });

    await fileInput(page).setInputFiles(asFile("yesterday.igc", flightIgc(YESTERDAY, logger)));

    // What the browser read in the file, beside the file.
    await expect(page.getByText(`Flown ${saidDay(YESTERDAY)}`)).toBeVisible();
    await expect(page.getByText("Pilot named in the file:")).toContainText("E2E Pilot");

    // The guess gave way to the file: one line, the reason, and a way out.
    await expect(
      page.getByText(new RegExp(`^Yesterday's Task.*${fixture.compName}`))
    ).toBeVisible();
    await expect(
      page.getByText(`Chosen from your file, which was flown on ${saidDay(YESTERDAY)}.`)
    ).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "Which task did you fly?" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change", exact: true })).toBeVisible();

    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Task"));
    await submit(page).click();

    await expect(page.getByText(`Track submitted for ${nameOf("Task")}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(new RegExp(`Yesterday's Task, ${fixture.compName}`))).toBeVisible();
  });

  test("a linked task stands, and the file's disagreement is offered", async ({
    page,
  }, testInfo) => {
    const logger = loggerFor("link", testInfo.retry);
    await page.goto(
      `${FRONTEND_URL}/submit?comp=${fixture.compId}&task=${fixture.todayTask}`
    );
    await expect(page.getByText(new RegExp(`^Today's Task.*${fixture.compName}`))).toBeVisible({
      timeout: 15_000,
    });

    await fileInput(page).setInputFiles(asFile("yesterday.igc", flightIgc(YESTERDAY, logger)));

    // The link named the task, so it is still the task. The file is only
    // said to disagree, and the switch is one press away.
    const caution = page.getByText(
      `Your file was flown on ${saidDay(YESTERDAY)}. That is the day of Yesterday's Task (open), not of the task chosen here.`
    );
    await expect(caution).toBeVisible();
    await expect(page.getByText(new RegExp(`^Today's Task.*${fixture.compName}`))).toBeVisible();

    // The class is said with the name, as the list says it: the task's own
    // name does not carry it.
    await page.getByRole("button", { name: "Switch to Yesterday's Task (open)" }).click();
    await expect(
      page.getByText(new RegExp(`^Yesterday's Task.*${fixture.compName}`))
    ).toBeVisible();
    // The pilot chose it, and the file agrees: nothing left to say.
    await expect(caution).toHaveCount(0);
  });

  test("a file from a day nobody flew keeps the guess, and says so", async ({
    page,
  }, testInfo) => {
    const logger = loggerFor("old", testInfo.retry);
    await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}`);
    await expect(page.getByRole("radio", { name: /Today's Task/ })).toBeChecked({ timeout: 15_000 });

    await fileInput(page).setInputFiles(asFile("old.igc", flightIgc("2026-01-01", logger)));

    await expect(
      page.getByText(
        "Your file was flown on Thu, 1 Jan 2026. No task that is open for tracks was flown that day. Check you chose the right file."
      )
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: /Today's Task/ })).toBeChecked();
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
      `The logger that recorded this file last flew for ${nameOf("Known")}. Submitting confirms that this is ${nameOf("Known")}'s track.`
    );
    // In place of the fields that ask who the track is for.
    await expect(page.getByRole("textbox", { name: "Email address" })).toHaveCount(0);
    // And the pilot is still told what a submission does.
    await expect(
      page.getByText("Submissions are logged publicly and emailed to the registered pilot.")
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

    // Each file on its own row, with its own Remove.
    await expect(page.getByRole("button", { name: "Remove day-one.igc" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove day-two.igc" })).toBeVisible();

    // One competition, and each file's task from its own date.
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
    await expect(page.getByText(`Yesterday's Task (open) · ${saidDay(YESTERDAY)}`)).toBeVisible();
    await expect(page.getByText(`Today's Task (open) · ${saidDay(TODAY)}`)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Change the task for day-one.igc" })
    ).toBeVisible();

    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Several"));
    await submit(page).click();

    await expect(page.getByRole("heading", { name: "2 files submitted" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Track submitted for ${nameOf("Several")}`)).toHaveCount(2);
    await expect(page.getByRole("link", { name: "View provisional score card" })).toHaveCount(2);
    await expect(page.getByText(new RegExp(`Yesterday's Task, ${fixture.compName}`))).toBeVisible();
    await expect(page.getByText(new RegExp(`Today's Task, ${fixture.compName}`))).toBeVisible();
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
