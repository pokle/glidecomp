/**
 * A track that gets no answer is kept, and sent later
 * (docs/track-submission.md, "When there is no signal"; src/outbox.ts).
 *
 * The pilot this is for has landed somewhere with one bar of signal. What must
 * hold:
 *
 *  - Submit that gets no answer says "Saved, not sent yet", never a receipt
 *    and never a bare error, and the track is still there after a reload;
 *  - it goes by itself when the connection is back, on whichever page is open;
 *  - a kept track the server then refuses is not thrown away: it stays with
 *    the reason, and opens in the form with its file;
 *  - the form itself opens with no connection, from the copy the service
 *    worker kept on an earlier visit (public/sw.js, src/submit-shell.ts).
 *
 * Signed out throughout. "No answer" is made two ways: the upload request
 * aborted on the wire, and the browser itself offline. Each test has its own
 * pilot and its own logger.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { E2E_ORGANISER, FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

/**
 * The form's Submit: "Submit" with no file, "Submit 1 track" with one. With
 * a file it is drawn twice, in the bar and at the foot of the form; `.first()`
 * is the bar's.
 */
const SUBMIT = /^Submit(?: \d+ tracks?)?$/;

const TODAY = new Date().toISOString().slice(0, 10);

/**
 * A tracklog with real fixes: an hour's flight today, written by `logger`.
 * Flown from 12:00 UTC, so it is the same calendar day in every zone. Made-up
 * device IDs, in the shape XCTrack writes.
 */
function flightIgc(logger: string): string {
  const [y, m, d] = TODAY.split("-");
  const lines = [`AXCT${logger}`, `HFDTE${d}${m}${y.slice(2)}`, "HFPLTPILOTINCHARGE:E2E Pilot"];
  const two = (n: number) => String(n).padStart(2, "0");
  for (let i = 0; i < 360; i++) {
    const t = 12 * 3600 + i * 10;
    const clock = `${two(Math.floor(t / 3600))}${two(Math.floor(t / 60) % 60)}${two(t % 60)}`;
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

/** A made-up logger for one test, and a new one for each attempt at it. */
const LOGGER_OF = { kept: 1, online: 2, elsewhere: 3, refused: 4, shell: 5 } as const;
const loggerFor = (which: keyof typeof LOGGER_OF, retry: number) =>
  `0b2c3d4e-${LOGGER_OF[which]}${retry}00-4a6b-8c9d-00000000000${LOGGER_OF[which]}`;

const PILOTS = ["Kept", "Online", "Elsewhere", "Shell"] as const;
const emailOf = (who: (typeof PILOTS)[number]) => `outbox-${who.toLowerCase()}@test.local`;
const nameOf = (who: (typeof PILOTS)[number]) => `${who} Outbox`;

interface Fixture {
  compId: string;
  compName: string;
  taskId: string;
}

async function createFixture(admin: APIRequestContext): Promise<Fixture> {
  const organiserSignIn = await admin.post("/api/auth/dev-login", { data: E2E_ORGANISER });
  expect(organiserSignIn.ok(), "organiser dev-login").toBeTruthy();
  const superSignIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(superSignIn.ok(), "super admin re-login").toBeTruthy();

  const compName = e2eCompName("outbox");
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

  const taskRes = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Signal Task", task_date: TODAY, pilot_classes: ["open"] },
  });
  expect(taskRes.ok(), "create the task").toBeTruthy();
  const { task_id: taskId } = (await taskRes.json()) as { task_id: string };

  for (const who of PILOTS) {
    const res = await admin.post(`/api/comp/${compId}/pilot`, {
      data: {
        registered_pilot_name: nameOf(who),
        pilot_class: "open",
        registered_pilot_email: emailOf(who),
      },
    });
    expect(res.ok(), `register ${who}`).toBeTruthy();
  }
  return { compId, compName, taskId };
}

const UPLOADS = "**/api/comp/*/task/*/igc/open-submit";
const fileInput = (page: Page) => page.locator('input[type="file"]').first();
const submit = (page: Page) => page.getByRole("button", { name: SUBMIT }).first();
const outbox = (page: Page) => page.getByTestId("outbox");
/** The paths the service worker has kept for `/submit` to open offline. */
const shellPaths = (page: Page) =>
  page.evaluate(async () =>
    (await (await caches.open("submit-shell")).keys()).map((r) => new URL(r.url).pathname)
  );
const keptCount = (page: Page) =>
  page.evaluate(async () => (await (await caches.open("submit-outbox")).keys()).length);

/**
 * Press Send now, unless the app has already sent the track itself: it tries
 * again a few seconds after a track is kept, and on a slow machine that can
 * come before the press. Either way the track has been sent once.
 */
async function sendNowIfStillWaiting(page: Page) {
  await outbox(page)
    .getByRole("button", { name: "Send now" })
    .click({ timeout: 5_000 })
    .catch(() => {});
}

/** The form, with a file chosen and the pilot named, one press from sent. */
async function readyToSubmit(page: Page, fixture: Fixture, fileName: string, logger: string, email: string) {
  await page.goto(`${FRONTEND_URL}/submit?comp=${fixture.compId}&task=${fixture.taskId}`);
  await fileInput(page).setInputFiles(asFile(fileName, flightIgc(logger)));
  await expect(page.getByText("Pilot named in the file:")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
}

test.describe("a track that gets no answer is kept and sent later", () => {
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

  test("no answer says saved, not sent; the track survives a reload and is sent by hand", async ({
    page,
  }, testInfo) => {
    const fileName = `kept-${testInfo.retry}.igc`;
    let dropped = 0;
    await page.route(UPLOADS, (route) => {
      dropped++;
      return route.abort("internetdisconnected");
    });
    await readyToSubmit(page, fixture, fileName, loggerFor("kept", testInfo.retry), emailOf("Kept"));
    await submit(page).click();

    // Not a receipt, and not a bare error: what happened, and what happens next.
    const panel = outbox(page);
    const saved = panel.getByRole("alert");
    await expect(saved).toContainText("Saved, not sent yet", { timeout: 15_000 });
    await expect(saved).toContainText("It has not reached the organiser.");
    await expect(page.getByText(/^Track (submitted|replaced)/)).toHaveCount(0);
    const row = panel.getByTestId("outbox-item");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(fileName);
    await expect(row).toContainText(`Signal Task, ${fixture.compName}`);
    await expect(row.getByRole("status")).toHaveText("Saved on this device. Waiting for a connection.");
    // One quick second try before the pilot is told.
    expect(dropped).toBe(2);
    // The form's other way out is still there.
    await expect(page.getByRole("button", { name: "Submit another track" })).toBeVisible();

    // A reload does not lose it. The app tries it once on opening.
    await page.reload();
    await expect(outbox(page).getByTestId("outbox-item")).toContainText(fileName, { timeout: 15_000 });
    await expect(outbox(page).getByRole("alert")).toHaveCount(0);
    await expect.poll(() => dropped, { timeout: 15_000 }).toBe(3);

    // Still nobody there: said beside the button, in the kit's own words.
    await outbox(page).getByRole("button", { name: "Send now" }).click();
    await expect(outbox(page).getByRole("alert")).toContainText("Could not reach GlideComp", {
      timeout: 15_000,
    });
    await expect(outbox(page).getByTestId("outbox-item")).toHaveCount(1);

    // The connection is back, and the pilot sends it.
    await page.unroute(UPLOADS);
    await sendNowIfStillWaiting(page);
    const went = page.getByTestId("sent-so-far");
    await expect(went).toContainText("1 file submitted", { timeout: 15_000 });
    await expect(went).toContainText(`Signal Task · ${nameOf("Kept")}`);
    await expect(went.getByRole("link", { name: "View score card" })).toBeVisible();
    await expect(outbox(page)).toHaveCount(0);
    expect(await keptCount(page)).toBe(0);
  });

  test("offline, the track is kept at once, and goes by itself when the connection returns", async ({
    page,
    context,
  }, testInfo) => {
    const fileName = `online-${testInfo.retry}.igc`;
    await readyToSubmit(page, fixture, fileName, loggerFor("online", testInfo.retry), emailOf("Online"));

    await context.setOffline(true);
    await submit(page).click();
    await expect(outbox(page).getByRole("alert")).toContainText("Saved, not sent yet", {
      timeout: 15_000,
    });
    await expect(outbox(page).getByTestId("outbox-item")).toContainText(fileName);

    // Nothing is pressed: the browser says it is online again, and the app sends.
    await context.setOffline(false);
    await expect(page.getByText(`Track submitted for ${nameOf("Online")}`)).toBeVisible({
      timeout: 20_000,
    });
    await expect(outbox(page)).toHaveCount(0);
    // The task has no route, so the way on is the flight, not a score card.
    await expect(page.getByRole("link", { name: "Climbs and glides" })).toBeVisible();
  });

  test("a kept track is sent from whichever page is open, and says so", async ({ page }, testInfo) => {
    const fileName = `elsewhere-${testInfo.retry}.igc`;
    await page.route(UPLOADS, (route) => route.abort("internetdisconnected"));
    await readyToSubmit(page, fixture, fileName, loggerFor("elsewhere", testInfo.retry), emailOf("Elsewhere"));
    await submit(page).click();
    await expect(outbox(page).getByRole("alert")).toContainText("Saved, not sent yet", {
      timeout: 15_000,
    });

    // The pilot walks back to the car and later opens the competition's page.
    await page.unroute(UPLOADS);
    await page.goto(`${FRONTEND_URL}/comp/${fixture.compId}`);
    await expect(page.getByText("Your saved track for Signal Task has been sent.")).toBeVisible({
      timeout: 20_000,
    });
    expect(await keptCount(page)).toBe(0);

    // And it is the pilot's track: the organiser's list has it.
    const tracks = await admin.get(`/api/comp/${fixture.compId}/audit`);
    expect(tracks.ok()).toBeTruthy();
    expect(JSON.stringify(await tracks.json())).toContain(nameOf("Elsewhere"));
  });

  test("a kept track the server refuses stays with the reason, and opens in the form", async ({
    page,
  }, testInfo) => {
    const fileName = `refused-${testInfo.retry}.igc`;
    await page.route(UPLOADS, (route) => route.abort("internetdisconnected"));
    // Nobody on the roster has this address.
    await readyToSubmit(
      page,
      fixture,
      fileName,
      loggerFor("refused", testInfo.retry),
      "outbox-nobody@nowhere.test"
    );
    await submit(page).click();
    await expect(outbox(page).getByRole("alert")).toContainText("Saved, not sent yet", {
      timeout: 15_000,
    });

    await page.unroute(UPLOADS);
    await sendNowIfStillWaiting(page);

    // The server's answer, kept on the row. No receipt, and nothing is lost.
    const row = outbox(page).getByTestId("outbox-item");
    await expect(row.getByRole("status")).toHaveText(/^Not accepted: .+/, { timeout: 15_000 });
    await expect(row.getByRole("button", { name: "Send now" })).toHaveCount(0);
    await expect(page.getByText(/^Track (submitted|replaced)/)).toHaveCount(0);
    expect(await keptCount(page)).toBe(1);

    // Back in the form, on a card of its own: its file, its task, and the
    // reason on the card.
    await row.getByRole("button", { name: "Open it in the form" }).click();
    const card = page.getByTestId("file-card");
    await expect(card.getByRole("heading", { name: fileName, exact: true })).toBeVisible();
    // It is in the form now, and in the form only.
    await expect(outbox(page)).toHaveCount(0);
    expect(await keptCount(page)).toBe(0);
    await expect(card.getByRole("alert")).toHaveText(/^Not accepted: .+/);
    await expect(card.getByText(/^Signal Task/)).toBeVisible();
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();
  });
  test("with no connection the form still opens, reads the file and keeps the track", async ({
    page,
    context,
  }, testInfo) => {
    const fileName = `shell-${testInfo.retry}.igc`;
    const url = `${FRONTEND_URL}/submit?comp=${fixture.compId}&task=${fixture.taskId}`;

    // A visit with a connection. The page tells the service worker what it
    // runs on, and the worker keeps it: the page, the open competitions, the
    // build files, and with them the reader for a chosen file.
    await page.goto(url);
    await expect
      .poll(() => shellPaths(page), { timeout: 30_000 })
      .toEqual(expect.arrayContaining(["/submit", "/api/comp/open-now"]));
    const kept = await shellPaths(page);
    expect(kept.some((path) => /^\/assets\/.+\.js$/.test(path))).toBe(true);
    expect(kept.some((path) => /^\/assets\/.+\.css$/.test(path))).toBe(true);
    expect(kept.some((path) => path.includes("submit-preflight"))).toBe(true);
    // Only the build's own hashed files, and the two things named above.
    expect(
      kept.filter((path) => !path.startsWith("/assets/")).sort()
    ).toEqual(["/api/comp/open-now", "/submit"]);

    // The signal goes, and the pilot opens the page again. The browser's own
    // HTTP cache is emptied first, so that what opens the page is the copy the
    // service worker kept and nothing else: a build file would otherwise come
    // back from the HTTP cache, and the competitions from a copy under a
    // minute old, and neither would prove anything.
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.clearBrowserCache");
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Submit your track log", {
      timeout: 15_000,
    });

    // The file is read on the device: the reader came from the kept copy.
    await fileInput(page).setInputFiles(
      asFile(fileName, flightIgc(loggerFor("shell", testInfo.retry)))
    );
    await expect(page.getByText("Pilot named in the file:")).toContainText("E2E Pilot", {
      timeout: 15_000,
    });
    // The tasks are the kept copy, and say so. The linked task is still named.
    await expect(page.getByTestId("tasks-kept")).toContainText(
      "We could not reach GlideComp. These are the tasks as they were on",
      { timeout: 15_000 }
    );
    await expect(page.getByTestId("file-card").getByText(/^Signal Task/)).toBeVisible();
    await expect(page.getByText(`Competition: ${fixture.compName}`)).toBeVisible();

    await page.getByRole("textbox", { name: "Email address" }).fill(emailOf("Shell"));
    await submit(page).click();
    await expect(outbox(page).getByRole("alert")).toContainText("Saved, not sent yet", {
      timeout: 15_000,
    });

    // Back in signal, with the page still open: the track goes. With the
    // HTTP cache emptied over CDP the browser never said it was offline, so
    // no "online" event comes now either — as on a phone with one unusable
    // bar. What sends it is the app trying again a few seconds on.
    await context.setOffline(false);
    await expect(page.getByText(`Track submitted for ${nameOf("Shell")}`)).toBeVisible({
      timeout: 20_000,
    });
    await expect(outbox(page)).toHaveCount(0);
  });
});
