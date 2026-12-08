/**
 * The two invariants CLAUDE.md calls "part of done", proven from the browser
 * against the real Workers: every mutation that can move a competition's
 * scores is (a) audit-logged in words a reader can check, and (b) followed by
 * a score bump, so the materialized `task_scores` row is recomputed instead of
 * being served stale forever.
 *
 * Nothing else in the suite covers either half:
 *
 *  - comp-detail.spec.ts drives the activity log, but its fixture is a SEEDED
 *    comp whose rows were written straight into D1, so the assertion has to
 *    accept "No activity yet". A handler that forgot `audit()` passes it.
 *  - track-submission.spec.ts covers what the report card SAYS while a score
 *    is stale, by intercepting the response and forcing `stale: true`. Real
 *    revalidation never runs in it.
 *
 * So a route that dropped its `audit()` or its `bumpAndRevalidateScores()`
 * call — the two lines easiest to leave out of a new handler, and invisible
 * for as long as nobody compares the numbers — went red nowhere. That is what
 * this file is for.
 *
 * The shape of every test here is the same three steps:
 *
 *   1. read the CURRENT score and remember it (never a value captured in
 *      `beforeAll`: these tests share one task, so each must baseline against
 *      whatever the test before it left behind, or it asserts about the wrong
 *      starting point the moment the order changes);
 *   2. make the change the way a scorekeeper does — through the page;
 *   3. assert the audit sentence is on the comp's activity log IN THE BROWSER,
 *      and poll the score until it is fresh again and demonstrably recomputed.
 *
 * Penalties are the exception and are driven over the API: they are settable
 * (`PATCH …/igc/:comp_pilot_id`) and the scores render them, but no screen
 * writes one today. Their audit + bump still has to hold, and this is the only
 * place that says so.
 *
 * The fixture — a private competition with one routed, scored task — is
 * e2e/fixtures/scored-comp.ts, which explains why it cannot be a seeded comp.
 */
import { readFile } from "fs/promises";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";
import { fillCoords } from "./fixtures/coords";
import {
  createScoredComp,
  openClass,
  pilotIn,
  readFreshScore,
  readScore,
  FLYING_PILOTS,
  TASK_DATE,
  type ScoredComp,
} from "./fixtures/scored-comp";

/** The bundled comp the fixtures build from — see fixtures/scored-comp.ts. */
const SAMPLE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "web/samples/comps/unungra-cup-2020-open-t4"
);

const BASE_URL = FRONTEND_URL;

/** The fixture comp's label; its name is `e2eCompName(FIXTURE_LABEL)`. */
const FIXTURE_LABEL = "scoring mutations";

/**
 * Two pilots with no tracklog, one per test that needs one. They are separate
 * on purpose: a manual flight resolves its pilot to Landed, so recording one
 * for the pilot the status test marked Absent would quietly undo that test's
 * subject and make either test's failure read as the other's.
 */
const STATUS_PILOT = "Nina NoTrack";
const MANUAL_PILOT = "Milo Manual";

/** A landing point on the third leg — inside the route's bbox, short of goal. */
const MANUAL_LANDING = "-36.2212878474, 147.729549408";

/**
 * A pilot with an account, linked to their own entry, who sends their own
 * track through the submit form. A stable identity, not a per-run one (issue
 * #477): dev-login signs up or in, so the account is made once and reused.
 * Their file is a bundled tracklog no other spec files, so it is nobody
 * else's track for this or any other task.
 */
const UPLOAD_PILOT = { name: "Wren Uploader", email: "scores-upload-pilot@test.local" };
const UPLOAD_IGC = "wong_206676_121220.igc";
const UPLOAD_TASK = "Yesterday's Task";
/** Yesterday as a UTC day: inside the submit form's two-day window. */
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

/**
 * The stop the stopped-task test announces: 15:30 on the task's day in the
 * comp's zone (Victoria, AEDT in December, UTC+11), so 04:30 UTC. The start
 * gate opened at 02:45 UTC and every bundled pilot was still in the air at
 * 04:30, so the stop clips real flights, and the task ran well past the
 * §13.4.2 minimum of an hour.
 */
const STOP_WALL_CLOCK = { hour: "15", minute: "30" };
const STOP_ISO = `${TASK_DATE}T04:30:00.000Z`;

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Sign a browser page in — as the super admin unless told otherwise (cookie
 * plumbing as elsewhere).
 */
async function devLogin(
  page: Page,
  who: { email: string; name?: string } = SUPER_ADMIN
): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", { data: who });
  if (!res.ok()) throw new Error(`Dev login failed: ${res.status()}`);
  const token = res.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

/**
 * Assert the comp's activity log shows `sentence` — read the way anybody else
 * reads it, off the comp page.
 *
 * A fresh page load, not the live view: nothing on the hub re-fetches the log
 * when a dialog elsewhere saves, and asserting against a component's optimism
 * would prove the UI's state rather than the database's.
 *
 * The full log, not the digest. One save can write SEVERAL entries (a settings
 * save describes every knob that moved, one line each, and updates the admin
 * list besides), so the sentence under test is regularly not among the three
 * the digest shows — expanding is the difference between a real assertion and
 * one that depends on how many siblings the mutation happened to have.
 */
async function expectAuditEntry(page: Page, compId: string, sentence: RegExp) {
  await expandedActivity(page, compId, sentence);
}

/** The expanded activity log, with `sentence` already asserted present. */
async function expandedActivity(page: Page, compId: string, sentence: RegExp) {
  await page.goto(`${BASE_URL}/comp/${compId}`);
  const activity = page.locator("#activity");
  const expand = activity.getByRole("button", { name: "Show all activity" });
  await expect(expand).toBeVisible({ timeout: 20_000 });
  await expand.click();
  await expect(activity.getByText(sentence).first()).toBeVisible({ timeout: 20_000 });
  return activity;
}

// ── The spec ────────────────────────────────────────────────────────────────

test.describe("a scoring input changes: audit entry + recomputed scores", () => {
  let admin: APIRequestContext;
  let fixture: ScoredComp;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: BASE_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();
    fixture = await createScoredComp(admin, FIXTURE_LABEL, [
      STATUS_PILOT,
      MANUAL_PILOT,
    ]);

    // First read is the cold path and computes synchronously, so every test
    // starts from a materialized row rather than racing the first compute.
    const first = openClass(await readScore(admin, fixture));
    expect(
      first.pilots.length,
      "the three bundled tracklogs must all be scored — if this is 0 they were " +
        "withheld by track quality, and nothing below means anything"
    ).toBeGreaterThanOrEqual(FLYING_PILOTS.length);
  });

  test.afterAll(async () => {
    if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
    await admin.dispose();
  });

  test("comp settings: saving a GAP parameter is logged and rescores the task", async ({
    page,
  }) => {
    const before = openClass(await readFreshScore(admin, fixture));
    const winnerBefore = before.pilots[0];
    expect(winnerBefore, "a scored winner to compare against").toBeTruthy();

    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/settings/scoring`);
    await expect(page.getByRole("heading", { name: "Scoring", exact: true })).toBeVisible();

    // Nominal distance (§5.1) is the knob to prove the loop with: it is one
    // number, the class score publishes the value the scorer actually used,
    // and it drives distance validity — so a save that never reached the
    // scorer is visible twice over. (Nominal TIME is a worse subject than it
    // looks: for a long task flown slowly, time validity is already 1 and
    // stays 1 however the nominal moves, so the test would prove nothing.)
    await page.getByText("Advanced scoring settings").click();
    const nominalDistance = page.getByRole("textbox", { name: "Nominal distance (km)" });
    // Blank = auto, resolved per task against the route.
    await expect(nominalDistance).toHaveValue("");
    await nominalDistance.fill("200");
    // Commit the NumberField before saving: RAC parses on blur, so a Save
    // clicked straight out of a focused field can send the old number.
    await nominalDistance.press("Tab");
    await page.getByRole("button", { name: "Save" }).first().click();
    // A successful save navigates back up to the settings index.
    await expect(page.getByRole("main").getByRole("link", { name: /^Scoring/ })).toBeVisible({
      timeout: 20_000,
    });

    const activity = await expandedActivity(
      page,
      fixture.compId,
      /Changed nominal distance from auto \(per task\) to 200 km/
    );

    // …and ONLY that. This comp's gap_params was still null, so the save is
    // also the first one — and the log used to announce the leading and
    // arrival points it was already being scored with (issue #633). The
    // audit log is the answer a pilot gets when their points move, so a knob
    // nobody touched must not appear in it.
    await expect(
      activity.getByText(/(Enabled|Disabled) (leading \(departure\)|arrival) points/)
    ).toHaveCount(0);

    // The published parameters are the scorer's own, so this changing is proof
    // the blob was recomputed FROM the new settings — not merely re-served.
    const after = openClass(await readFreshScore(admin, fixture));
    expect(after.gap_params?.nominalDistance).toBe(200_000);
    expect(before.gap_params?.nominalDistance).not.toBe(200_000);
    // …and the formula moved with it: a nominal distance far beyond what the
    // field flew is a lower distance validity, so every score comes down.
    expect(after.task_validity.distance).toBeLessThan(before.task_validity.distance);
    const winnerAfter = pilotIn(after, winnerBefore.pilot_name);
    expect(winnerAfter!.total_score).toBeLessThan(winnerBefore.total_score);
  });

  // FAI S7F §11, issue #601: a class flying HG Class 2 scores no arrival
  // points. The list lives in the comp's gap_params, so it rides the same
  // settings save, and must be audited and rescore like any GAP knob.
  test("comp settings: marking a class as FAI Class 2 is logged and drops its arrival points", async ({
    page,
  }) => {
    const before = openClass(await readFreshScore(admin, fixture));
    expect(
      before.available_points?.arrival,
      "the field must reach ESS, or arrival is 0 already and this proves nothing"
    ).toBeGreaterThan(0);

    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/settings/scoring`);
    await expect(page.getByRole("heading", { name: "Scoring", exact: true })).toBeVisible();
    // Outside the Advanced disclosure: marking Class 2 follows the FAI rules.
    const classes = page.getByRole("group", { name: "FAI Class 2 classes" });
    // Click the ROW (rac gotcha #13: the real input is visually hidden).
    await classes.locator("label").filter({ hasText: /^open$/ }).click();
    await expect(classes.getByRole("checkbox", { name: "open" })).toBeChecked();
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByRole("main").getByRole("link", { name: /^Scoring/ })).toBeVisible({
      timeout: 20_000,
    });

    await expectAuditEntry(
      page,
      fixture.compId,
      /Marked class "open" as FAI hang-gliding Class 2 \(no arrival points, S7F §11\)/
    );
    const after = openClass(await readFreshScore(admin, fixture));
    expect(after.gap_params?.hgClass2).toBe(true);
    expect(after.available_points?.arrival).toBe(0);
    // The day is worth the same; its arrival share went to time.
    expect(after.available_points!.total).toBeCloseTo(before.available_points!.total, 0);
    expect(after.available_points!.time).toBeGreaterThan(before.available_points!.time);

    // Put it back, so the tests after this one score the usual way.
    const res = await admin.get(`/api/comp/${fixture.compId}`);
    const comp = (await res.json()) as { gap_params: Record<string, unknown> };
    const restored = await admin.patch(`/api/comp/${fixture.compId}`, {
      data: { gap_params: { ...comp.gap_params, hgClass2Classes: [] } },
    });
    expect(restored.ok(), await restored.text()).toBeTruthy();
  });

  test("pilot status: Did Not Fly is logged and changes launch validity", async ({
    page,
  }) => {
    const before = openClass(await readFreshScore(admin, fixture));
    const presentBefore = before.validity_inputs?.num_present;
    expect(presentBefore, "validity_inputs.num_present").toBeGreaterThan(0);

    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);

    // The manage grid mounts only after the admin check resolves, so sync on
    // the row control itself rather than on the page. The status control is
    // the kit's SimpleSelect — a RAC Select, not a native <select>, so it is
    // driven by opening it and picking the option (gotcha #13: `selectOption`
    // and `check()` do nothing here).
    // The status is on the pilot's own page for this task since #860: their
    // row in the manage list opens it.
    const row = page.getByRole("row").filter({ hasText: STATUS_PILOT });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    const status = page.getByRole("button", {
      name: new RegExp(`Status for ${STATUS_PILOT}`),
    });
    await expect(status).toBeVisible({ timeout: 30_000 });
    await status.click();
    await page.getByRole("option", { name: "Did Not Fly" }).click();

    await expectAuditEntry(
      page,
      fixture.compId,
      new RegExp(`Set status for ${STATUS_PILOT} to "Did Not Fly"`)
    );

    // Did Not Fly is the S7F §10.1 lever, and the ONLY status that moves this
    // number: "pilots present" is those who flew plus those present who did
    // not fly, so a DNF adds to the denominator alone and the day gets less
    // valid. (Absent deliberately counts in neither bucket — marking a pilot
    // absent changes no other pilot's points, which is why it can't be the
    // subject of this test.)
    const after = openClass(await readFreshScore(admin, fixture));
    expect(after.validity_inputs?.num_present).toBe(presentBefore! + 1);
    expect(after.task_validity.launch).toBeLessThan(before.task_validity.launch);
  });

  test("manual flight: recording one is logged and seats the pilot in the scores", async ({
    page,
  }) => {
    const before = openClass(await readFreshScore(admin, fixture));
    expect(pilotIn(before, MANUAL_PILOT), "not scored before the flight is recorded")
      .toBeUndefined();

    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}`);

    // Every routed row offers it, so scope to this pilot's row. A link since
    // #637 — recording a manual flight is a page under the pilot's own score
    // card, not a dialog over the grid.
    // On the pilot's own page for this task since #860: their row opens it.
    const row = page.getByRole("row").filter({ hasText: MANUAL_PILOT });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    const addFlight = page.getByRole("link", { name: "Add manual flight" });
    await expect(addFlight).toBeVisible({ timeout: 30_000 });
    await addFlight.click();

    await expect(
      page.getByRole("heading", { name: "Manual flight" })
    ).toBeVisible({ timeout: 20_000 });

    // Pick a turnpoint short of goal and land at it: the made-good distance
    // the form previews is computed by the same engine helpers the server
    // scores with, so a pilot seated with SOME distance is the whole claim.
    // The turnpoint list is in flow now, so the option is on the page rather
    // than in a popover — click its text, since ChoiceList paints the row
    // with spans over a hidden radio (rac gotcha #13).
    await page.getByText("4. mur041", { exact: true }).click();
    await fillCoords(page, MANUAL_LANDING, "Landing point");
    // The live preview is the engine's own made-good number: seeing a distance
    // here is what says the coordinates parsed and the geometry ran.
    await expect(page.getByText(/km made good/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).first().click();

    // Saving returns to the task page, where the grid reflects the flight.
    await expect(
      page.getByRole("heading", { name: "Manual flight" })
    ).toHaveCount(0, { timeout: 20_000 });

    await expectAuditEntry(
      page,
      fixture.compId,
      new RegExp(`Recorded manual flight for ${MANUAL_PILOT}`)
    );

    const after = openClass(await readFreshScore(admin, fixture));
    const scored = pilotIn(after, MANUAL_PILOT);
    expect(scored, "the manual flight must put the pilot in the scored field").toBeTruthy();
    expect(scored!.flown_distance).toBeGreaterThan(0);
  });

  test("penalty: an API-only mutation is logged and comes off the pilot's score", async ({
    page,
  }) => {
    // Over the API on purpose: an API key and an assistant reach the same
    // route as the pilot's penalty page (#799, e2e/task-pilot-rulings.spec.ts),
    // so its audit + bump must hold with no screen in front of it.
    const victim = FLYING_PILOTS[0].name;
    const reason = "E2E airspace infringement";
    const before = openClass(await readFreshScore(admin, fixture));
    const scoreBefore = pilotIn(before, victim);
    expect(scoreBefore, `${victim} must be scored before the penalty`).toBeTruthy();
    expect(
      scoreBefore!.total_score,
      "a penalty can only be seen coming off a score above zero"
    ).toBeGreaterThan(50);

    const res = await admin.patch(
      `/api/comp/${fixture.compId}/task/${fixture.taskId}/igc/${fixture.pilotIds.get(victim)}`,
      { data: { penalty_points: 50, penalty_reason: reason } }
    );
    expect(res.ok(), await res.text()).toBeTruthy();

    // Signed OUT on purpose: for a normal (non-`test`) comp the activity log
    // is the competition's public transparency record, so a penalty applied
    // over the API has to be readable by the pilot it was applied to.
    await expectAuditEntry(
      page,
      fixture.compId,
      new RegExp(`Gave ${victim} a penalty of 50 pts: ${reason}`)
    );

    const after = openClass(await readFreshScore(admin, fixture));
    const scoreAfter = pilotIn(after, victim);
    expect(scoreAfter!.penalty_points).toBe(50);
    expect(scoreAfter!.penalty_reason).toBe(reason);
    // The deduction reaches the total, which is the only number a pilot reads.
    expect(scoreAfter!.total_score).toBeLessThan(scoreBefore!.total_score);
  });

  test("track upload: a pilot's own submission is logged and scores on the scores page", async ({
    page,
    browser,
  }) => {
    // A task flown yesterday, on the fixture's route. Not the fixture's own
    // 2020 task: the submit form works from the competitions flying now (the
    // last two days), which is when a pilot sends a track. The bundled
    // tracklog is redated to match, and is otherwise exactly as flown — its
    // fixes carry no date, so the header alone moves it.
    const xctsk = JSON.parse(await readFile(resolve(SAMPLE_DIR, "task.xctsk"), "utf8")) as unknown;
    const taskRes = await admin.post(`/api/comp/${fixture.compId}/task`, {
      data: { name: UPLOAD_TASK, task_date: YESTERDAY, pilot_classes: ["open"], xctsk },
    });
    expect(taskRes.ok(), await taskRes.text()).toBeTruthy();
    const day = {
      compId: fixture.compId,
      taskId: ((await taskRes.json()) as { task_id: string }).task_id,
    };
    const [y, m, d] = YESTERDAY.split("-");
    const igc = (await readFile(resolve(SAMPLE_DIR, UPLOAD_IGC), "utf8")).replace(
      /^HFDTE\d{6}/m,
      `HFDTE${d}${m}${y.slice(2)}`
    );

    // Registered by the organiser with the pilot's email, so the entry links
    // to their account and the form asks them nothing about who they are.
    const reg = await admin.post(`/api/comp/${fixture.compId}/pilot`, {
      data: {
        registered_pilot_name: UPLOAD_PILOT.name,
        pilot_class: "open",
        registered_pilot_email: UPLOAD_PILOT.email,
      },
    });
    expect(reg.ok(), await reg.text()).toBeTruthy();

    await devLogin(page, UPLOAD_PILOT);
    // A pilot profile, so the roster entry carrying this email links to it.
    const profile = await page.request.patch("/api/comp/pilot", {
      data: { name: UPLOAD_PILOT.name },
    });
    expect(profile.ok(), await profile.text()).toBeTruthy();

    // The pilot's way in: the task page's Submit, which opens the submit
    // form with this task named. Mount-gated on a server-rendered page, so
    // this waits for hydration.
    await page.goto(`${BASE_URL}/comp/${day.compId}/task/${day.taskId}`);
    const submitLink = page.locator("header").getByRole("link", { name: "Submit your track" });
    await expect(submitLink).toBeVisible({ timeout: 20_000 });
    await submitLink.click();
    await expect(page).toHaveURL(/\/submit\?comp=/);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: UPLOAD_IGC,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(igc),
    });
    const card = page.getByTestId("file-card");
    await expect(card.getByText(new RegExp(`^${UPLOAD_TASK} \\(open\\)`))).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      card.getByText(`${UPLOAD_PILOT.name} (open) — your entry`, { exact: true })
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: /^Submit 1 track$/ }).first().click();
    await expect(page.getByText(`Track submitted for ${UPLOAD_PILOT.name}`)).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByText(new RegExp(`${UPLOAD_TASK}, ${e2eCompName(FIXTURE_LABEL)}`))
    ).toBeVisible();

    // The rest is read signed out, as anybody reads it: the log first…
    const anon = await browser.newPage();
    try {
      await expectAuditEntry(anon, fixture.compId, new RegExp(`Uploaded IGC for ${UPLOAD_PILOT.name}`));

      // …then the recomputed scores, with the pilot in them for real points.
      const scored = pilotIn(openClass(await readFreshScore(admin, day)), UPLOAD_PILOT.name);
      expect(scored, "the uploaded track must put the pilot in the scored field").toBeTruthy();
      expect(scored!.flown_distance).toBeGreaterThan(0);
      expect(scored!.total_score).toBeGreaterThan(0);

      // …and the scores page, where a pilot looks: their row, with the
      // published total printed as the page prints it (one decimal).
      await anon.goto(`${BASE_URL}/comp/${day.compId}/scores?task=${day.taskId}`);
      const row = anon
        .getByRole("list", { name: "Scores — open" })
        .getByRole("listitem")
        .filter({ hasText: UPLOAD_PILOT.name });
      await expect(row).toBeVisible({ timeout: 30_000 });
      const shown = (Math.round(scored!.total_score * 10) / 10).toLocaleString("en-US", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      await expect(row).toContainText(`${shown} points`);
    } finally {
      await anon.close();
    }
  });

  // FAI S7F §13.4. Last in this block on purpose: a stopped task rescores
  // every pilot, so it puts the stop back when it is done, and nothing after
  // it here reads this task.
  test("task stop: announcing one is logged and rescores the task as stopped", async ({
    page,
  }) => {
    const before = openClass(await readFreshScore(admin, fixture));
    expect(before.stopped, "not stopped yet").toBeUndefined();
    expect(before.task_validity.stopped).toBeUndefined();

    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}/settings`);
    await expect(page.getByRole("button", { name: "Delete task" })).toBeVisible({
      timeout: 20_000,
    });

    // A segmented 24-hour time field (rac/date-picker.tsx, loaded after the
    // page). Typed until it holds, because of a bug of its own: around the
    // moment the time is first complete, focus jumps to the task date's
    // calendar and a key typed then is lost (typing 15:30 quickly can give
    // 15:03). The PATCH below is what proves which time was saved; this test
    // is about what a stop does to the scores.
    const hour = page.getByRole("spinbutton", { name: /^hour/i });
    const minute = page.getByRole("spinbutton", { name: /^minute/i });
    await expect(hour).toBeVisible({ timeout: 20_000 });
    await expect(async () => {
      await hour.click();
      await page.keyboard.type(STOP_WALL_CLOCK.hour);
      await minute.click();
      await page.keyboard.type(STOP_WALL_CLOCK.minute);
      await expect(hour).toHaveText(STOP_WALL_CLOCK.hour, { timeout: 1_000 });
      await expect(minute).toHaveText(STOP_WALL_CLOCK.minute, { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });

    const [patch] = await Promise.all([
      page.waitForRequest(
        (r) => r.method() === "PATCH" && r.url().includes(`/task/${fixture.taskId}`)
      ),
      page.getByRole("button", { name: "Save" }).first().click(),
    ]);
    // The wall-clock time on the task's day, in the comp's zone, as one
    // instant: the field never asks for a date or a zone.
    const sent = (patch.postDataJSON() as { stop_announcement_time: string })
      .stop_announcement_time;
    expect(new Date(sent).toISOString()).toBe(STOP_ISO);

    // The task page says so where a pilot looks first.
    await expect(page.getByText("Task stopped", { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });

    await expectAuditEntry(
      page,
      fixture.compId,
      new RegExp(
        `Stopped the task — stop announcement time ${STOP_ISO.replace(/\./g, "\\.")} ` +
          `\\(scored per FAI S7F §13\\.4\\)`
      )
    );

    // The scorer ran the §13.4 rules: the class publishes the stop, the task
    // ran long enough to count, and the fourth validity factor is in.
    const after = openClass(await readFreshScore(admin, fixture));
    const stopped = after.stopped;
    expect(stopped, "the class score must say the task was stopped").toBeTruthy();
    expect(stopped!.requirement_met).toBe(true);
    expect(stopped!.stop_time_ms).toBeLessThanOrEqual(Date.parse(STOP_ISO));
    expect(after.task_validity.stopped).toBeGreaterThan(0);
    // Flights are scored only up to the stop, so someone who flew on past
    // it made less distance than before.
    const clipped = before.pilots.filter((p) => {
      const now = pilotIn(after, p.pilot_name);
      return now && now.flown_distance < p.flown_distance - 1;
    });
    expect(clipped.length, "the stop must cut at least one flight short").toBeGreaterThan(0);

    // The report card explains it, in the flight and in the day's quality.
    const leader = after.pilots[0];
    await page.goto(
      `${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}/pilot/${leader.comp_pilot_id}`
    );
    await expect(
      page.getByRole("heading", { name: "Day quality — points on offer" })
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Stopped-task validity/).first()).toBeVisible();
    await expect(page.getByText(/^The task was stopped/).first()).toBeVisible({
      timeout: 30_000,
    });

    // Put it back, so the task scores as flown for anything that reads it next.
    const cleared = await admin.patch(`/api/comp/${fixture.compId}/task/${fixture.taskId}`, {
      data: { stop_announcement_time: null },
    });
    expect(cleared.ok(), await cleared.text()).toBeTruthy();
  });
});

// ── The other format: an open-distance comp's settings (issue #633) ──────────

/**
 * Any sentence naming a GAP parameter. The audit log for an open-distance
 * competition must contain none of them from a settings save: the dialog does
 * not offer a single one of these knobs for this format, so an organiser who
 * was never shown them cannot have moved them.
 */
const GAP_KNOB_SENTENCE =
  /(leading \(departure\) points|arrival points|HG distance difficulty|nominal (distance|time)|minimum distance|leading-time ratio|distance origin|jump-the-gun|ESS-but-not-goal|scoring class|GAP scoring parameters)/;

test.describe("an open-distance comp's settings save", () => {
  let admin: APIRequestContext;
  let compId: string;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: BASE_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();

    const compRes = await admin.post("/api/comp", {
      data: {
        name: e2eCompName("open distance settings"),
        category: "hg",
        pilot_classes: ["open"],
        scoring_format: "open_distance",
      },
    });
    expect(compRes.ok(), await compRes.text()).toBeTruthy();
    compId = ((await compRes.json()) as { comp_id: string }).comp_id;

    // An open-distance task is a single TAKEOFF turnpoint — the format's own
    // validation rejects a full route. Borrow the scored fixture's launch so
    // the comp has a located task (and therefore a derivable timezone).
    const route = JSON.parse(
      await readFile(resolve(SAMPLE_DIR, "task.xctsk"), "utf8")
    ) as { turnpoints: Array<{ waypoint: unknown }> };
    const taskRes = await admin.post(`/api/comp/${compId}/task`, {
      data: {
        name: "Open distance day",
        task_date: TASK_DATE,
        pilot_classes: ["open"],
        xctsk: {
          taskType: "OPEN-DISTANCE",
          version: 1,
          earthModel: "WGS84",
          turnpoints: [
            { type: "TAKEOFF", radius: 400, waypoint: route.turnpoints[0].waypoint },
          ],
        },
      },
    });
    expect(taskRes.ok(), await taskRes.text()).toBeTruthy();
  });

  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  test("offers no GAP knobs, and logs no GAP changes when saved", async ({ page }) => {
    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${compId}/settings/scoring`);
    await expect(page.getByRole("heading", { name: "Scoring", exact: true })).toBeVisible();

    // The premise: this format hides the Advanced disclosure entirely, so
    // there is no way through this screen to change a GAP parameter…
    await expect(page.getByText("Advanced scoring settings")).toHaveCount(0);
    // The format picker (a RAC Select — its trigger is a button showing the
    // chosen option) confirms this really is the open-distance branch, so the
    // absence above is that branch's doing and not a page that failed to
    // render.
    await expect(
      page.getByText("Open distance — fly as far as possible").first()
    ).toBeVisible();

    // …and (unlike the old dialog, which submitted gap_params regardless —
    // issue #633) the page omits gap_params from its PATCH entirely, so the
    // save must not announce parameters of a formula this competition does
    // not score with at all.
    await page.getByRole("button", { name: "Save" }).first().click();
    // A successful save navigates back up to the settings index.
    await expect(page.getByRole("main").getByRole("link", { name: /^Scoring/ })).toBeVisible({
      timeout: 20_000,
    });

    await page.goto(`${BASE_URL}/comp/${compId}`);
    const activity = page.locator("#activity");
    const expand = activity.getByRole("button", { name: "Show all activity" });
    await expect(expand).toBeVisible({ timeout: 20_000 });
    await expand.click();
    await expect(activity.getByText(GAP_KNOB_SENTENCE)).toHaveCount(0);
  });

  test("changing the Wing logs one sentence, in the words on the screen", async ({
    page,
  }) => {
    // Wing IS on screen whatever the scoring format — it is a global
    // competition setting on the General page, not a GAP one — and it is the
    // field that reaches gap_params.scoring. So it is the one way an
    // organiser here can move a GAP parameter, and the log has to report it
    // as what they did: the wing, named the way the radio group names it,
    // once.
    await devLogin(page);
    await page.goto(`${BASE_URL}/comp/${compId}/settings/general`);
    await expect(page.getByRole("radio", { name: "Hang Gliding" })).toBeChecked();

    // Click the visible name, not the radio's role — the kit hides the real
    // input under a styled span and wraps each radio in a real <label>. See
    // the same gotcha in track-submission.spec.ts.
    await page.getByText("Paragliding", { exact: true }).click();
    await page.getByRole("button", { name: "Save" }).first().click();
    // A successful save navigates back up to the settings index.
    await expect(page.getByRole("main").getByRole("link", { name: /^General/ })).toBeVisible({
      timeout: 20_000,
    });

    const activity = await expandedActivity(
      page,
      compId,
      /Changed wing from Hang Gliding to Paragliding/
    );
    // No "Changed scoring class from HG to PG" beside it, and no other GAP
    // sentence: the wing's line is the whole record.
    await expect(activity.getByText(GAP_KNOB_SENTENCE)).toHaveCount(0);
  });
});
