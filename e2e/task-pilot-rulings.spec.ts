/**
 * The two rulings an organiser makes about one pilot's track on one task
 * (issue #799), from the pilot's own page for the task
 * (`/comp/:c/task/:t/pilot/:p/manage`, pages/TaskPilotPage.tsx):
 *
 *  - a penalty with a reason, set, changed and removed on its own page
 *    (`…/pilot/:p/penalty`, pages/TaskPilotPenaltyPage.tsx), and a
 *    percentage penalty and a bonus (FAI S7F §13.5, issue #265);
 *  - the ruling on a track a data-quality check withheld (FAI S7A §4.4.6):
 *    "Score this track anyway", and "Withhold this track again" to undo it.
 *
 * Both existed in the API with no screen. Each test checks the page, the
 * score the server recomputed, the report card and the public activity log,
 * because a ruling that moved no score, or moved one silently, is the bug.
 * It runs on a phone too: a task is run from a hill.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { RULING_STRINGS as S } from "../web/frontend/src/react/comp/ruling-strings";
import {
  createScoredComp,
  openClass,
  readFreshScore,
  type ScoredComp,
  type ScoredPilot,
} from "./fixtures/scored-comp";

const BASE_URL = FRONTEND_URL;
const PILOT = "Ada Adler";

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

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext({ baseURL: BASE_URL });
  const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(signIn.ok(), "super admin dev-login").toBeTruthy();
});

test.afterAll(async () => {
  await admin.dispose();
});

test.beforeEach(async ({ page }) => {
  await devLogin(page);
});

/** The pilot's page for the task, opened from their row of the manage list. */
async function openPilotPage(page: Page, f: ScoredComp) {
  await page.goto(`${BASE_URL}/comp/${f.compId}/task/${f.taskId}`);
  const grid = page.getByRole("grid", { name: /^Manage pilots & tracks/ });
  const row = grid.getByRole("row").filter({ hasText: PILOT });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: `Status for ${PILOT}` })).toBeVisible({
    timeout: 30_000,
  });
  return main;
}

async function expectTarget(page: Page, locator: ReturnType<Page["locator"]>, name: string) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  // 44px on a coarse pointer (the phone pass); 24px is the floor elsewhere
  // (docs/interaction-guide.md 3.9). The rows are 44px everywhere.
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  expect(box!.height, `${name} height`).toBeGreaterThanOrEqual(coarse ? 44 : 24);
  expect(box!.x + box!.width, `${name} inside the screen`).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth)
  );
}

async function pilotScore(f: ScoredComp): Promise<ScoredPilot & { track_excluded?: unknown }> {
  const cls = openClass(await readFreshScore(admin, f));
  const p = cls.pilots.find((x) => x.pilot_name === PILOT);
  expect(p, `${PILOT} must keep a place in the scores`).toBeTruthy();
  return p as ScoredPilot & { track_excluded?: unknown };
}

async function auditLines(f: ScoredComp): Promise<string[]> {
  const res = await admin.get(`/api/comp/${f.compId}/audit`);
  expect(res.ok()).toBeTruthy();
  const { entries } = (await res.json()) as { entries: Array<{ description: string }> };
  return entries.map((e) => e.description);
}

test.describe("a penalty, with a reason", () => {
  test.describe.configure({ mode: "serial" });
  let fixture: ScoredComp;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    fixture = await createScoredComp(admin, "penalty page");
  });
  test.afterAll(async () => {
    if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
  });

  test("is applied, changed and removed from the pilot's page", async ({ page }) => {
    test.setTimeout(180_000);
    const before = (await pilotScore(fixture)).total_score;
    expect(before).toBeGreaterThan(20);

    // ── Apply ──
    let main = await openPilotPage(page, fixture);
    const add = main.getByRole("link", { name: new RegExp(`^${S.addPenalty}`) });
    await expect(add).toContainText(S.addPenaltyLine(false));
    await expectTarget(page, add, "Add penalty");
    await add.click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/penalty$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: S.pageTitle })).toBeVisible();
    await expectNoSidewaysScroll(page);

    const save = page.getByRole("button", { name: "Save", exact: true }).first();
    const points = page.getByRole("textbox", { name: S.pointsLabel(false) });
    const reason = page.getByRole("textbox", { name: S.reasonLabel });
    // Nothing typed, nothing to save.
    await expect(save).toBeDisabled();
    // A penalty needs its reason: said under the field, which takes focus.
    await points.fill("10");
    await save.click();
    await expect(page.getByText(S.reasonRefusal(false))).toBeVisible();
    await expect(reason).toBeFocused();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

    await reason.fill("Entered restricted airspace");
    await save.click();
    // A save leaves, back to the pilot's page, which says what it is now.
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
    main = page.getByRole("main");
    await expect(main.getByRole("link", { name: new RegExp(`^${S.changePenalty}`) })).toContainText(
      S.penaltyLine({ points: 10 }, "Entered restricted airspace", false),
      { timeout: 20_000 }
    );

    let scored = await pilotScore(fixture);
    expect(scored.penalty_points).toBe(10);
    expect(scored.penalty_reason).toBe("Entered restricted airspace");
    expect(scored.total_score).toBeCloseTo(before - 10, 1);

    // The report card prints it, reason and all.
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}/pilot/${fixture.pilotIds.get(PILOT)}`);
    await expect(page.getByText("Entered restricted airspace").first()).toBeVisible({
      timeout: 30_000,
    });

    // ── Change ──
    main = await openPilotPage(page, fixture);
    await main.getByRole("link", { name: new RegExp(`^${S.changePenalty}`) }).click();
    await expect(page.getByRole("textbox", { name: S.pointsLabel(false) })).toHaveValue("10", {
      timeout: 20_000,
    });
    await expect(page.getByRole("textbox", { name: S.reasonLabel })).toHaveValue(
      "Entered restricted airspace"
    );
    await page.getByRole("textbox", { name: S.pointsLabel(false) }).fill("15");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.changePenalty}`) })).toContainText(
      S.penaltyLine({ points: 15 }, "Entered restricted airspace", false),
      { timeout: 20_000 }
    );
    scored = await pilotScore(fixture);
    expect(scored.penalty_points).toBe(15);

    // ── Remove ──
    await page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.changePenalty}`) }).click();
    const remove = page.getByRole("button", { name: S.removePenalty });
    await expectTarget(page, remove, "Remove penalty");
    await remove.click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
    await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.addPenalty}`) })).toBeVisible({
      timeout: 20_000,
    });
    scored = await pilotScore(fixture);
    expect(scored.penalty_points).toBe(0);
    expect(scored.total_score).toBeCloseTo(before, 1);

    // Each step said in its own words in the public log.
    const lines = await auditLines(fixture);
    expect(lines).toContain(`Gave ${PILOT} a penalty of 10 pts: Entered restricted airspace`);
    expect(lines).toContain(
      `Changed ${PILOT}'s penalty from 10 to 15 pts: Entered restricted airspace`
    );
    expect(lines).toContain(`Removed ${PILOT}'s penalty of 15 pts`);
  });
});

// #265: a percentage of the score, and a bonus, through the same page. S7F
// §13.5 takes the percentage first, then the points, and a bonus is a
// negative penalty.
test.describe("a percentage penalty, and a bonus", () => {
  test.describe.configure({ mode: "serial" });
  let fixture: ScoredComp;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    fixture = await createScoredComp(admin, "percentage penalty");
  });
  test.afterAll(async () => {
    if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
  });

  test("takes a percentage off, then gives a bonus instead", async ({ page }) => {
    test.setTimeout(180_000);
    const before = (await pilotScore(fixture)).total_score;
    expect(before).toBeGreaterThan(20);
    const tenth = (x: number) => Math.round(x * 10) / 10;

    // ── A percentage penalty ──
    let main = await openPilotPage(page, fixture);
    await main.getByRole("link", { name: new RegExp(`^${S.addPenalty}`) }).click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/penalty$/, { timeout: 20_000 });
    await expectNoSidewaysScroll(page);
    const save = page.getByRole("button", { name: "Save", exact: true }).first();
    const percent = page.getByRole("textbox", { name: S.percentLabel });
    const reason = page.getByRole("textbox", { name: S.reasonLabel });
    // Penalty is the kind to begin with.
    await expect(page.getByRole("radio", { name: S.kindPenalty })).toBeChecked();
    // The row is the target; the radio inside it is a visually hidden input.
    const bonusRow = (p: Page) =>
      p.locator("label").filter({ has: p.getByRole("radio", { name: S.kindBonus }) });
    await expectTarget(page, bonusRow(page), "Bonus");

    // A reason with no amount: the page asks for one, under the percentage.
    await reason.fill("Entered restricted airspace");
    await save.click();
    await expect(page.getByText(S.amountRefusal(false))).toBeVisible();
    await expect(percent).toBeFocused();
    // Past 100% is refused before anything is sent.
    await percent.fill("150");
    await save.click();
    await expect(page.getByText(S.percentRefusal)).toBeVisible();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

    await percent.fill("10");
    await save.click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
    main = page.getByRole("main");
    await expect(main.getByRole("link", { name: new RegExp(`^${S.changePenalty}`) })).toContainText(
      S.penaltyLine({ points: 0, percent: 10 }, "Entered restricted airspace", false),
      { timeout: 20_000 }
    );

    let scored = await pilotScore(fixture);
    expect(scored.penalty_percent).toBe(10);
    expect(scored.penalty_points).toBe(0);
    expect(scored.total_score).toBeCloseTo(tenth(before * 0.9), 1);

    // The report card prints the arithmetic (report card rule (a)).
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}/pilot/${fixture.pilotIds.get(PILOT)}`);
    const base = String(Math.round(before * 10) / 10).replace(/\.0$/, "");
    await expect(page.getByText(`10% of ${base} pts =`).first()).toBeVisible({ timeout: 30_000 });

    // ── Changed to a bonus of points ──
    main = await openPilotPage(page, fixture);
    await main.getByRole("link", { name: new RegExp(`^${S.changePenalty}`) }).click();
    await expect(page.getByRole("textbox", { name: S.percentLabel })).toHaveValue("10", { timeout: 20_000 });
    await bonusRow(page).click();
    await expect(page.getByRole("radio", { name: S.kindBonus })).toBeChecked();
    await page.getByRole("textbox", { name: S.percentLabel }).fill("");
    await page.getByRole("textbox", { name: S.pointsLabel(false) }).fill("20");
    await page.getByRole("textbox", { name: S.reasonLabel }).fill("Helped a pilot in distress");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/, { timeout: 20_000 });
    await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.changeBonus}`) })).toContainText(
      S.penaltyLine({ points: -20 }, "Helped a pilot in distress", false),
      { timeout: 20_000 }
    );
    scored = await pilotScore(fixture);
    expect(scored.penalty_points).toBe(-20);
    expect(scored.penalty_percent).toBe(0);
    expect(scored.total_score).toBeCloseTo(tenth(before + 20), 1);

    // ── Removed ──
    await page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.changeBonus}`) }).click();
    await page.getByRole("button", { name: S.removeBonus }).click();
    await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${S.addPenalty}`) })).toBeVisible({
      timeout: 20_000,
    });
    scored = await pilotScore(fixture);
    expect(scored.total_score).toBeCloseTo(before, 1);

    const lines = await auditLines(fixture);
    expect(lines).toContain(`Gave ${PILOT} a penalty of 10%: Entered restricted airspace`);
    expect(lines).toContain(
      `Changed ${PILOT}'s penalty of 10% to a bonus of 20 pts: Helped a pilot in distress`
    );
    expect(lines).toContain(`Removed ${PILOT}'s bonus of 20 pts`);
  });
});

test.describe("the ruling on a withheld track", () => {
  test.describe.configure({ mode: "serial" });
  let fixture: ScoredComp;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    fixture = await createScoredComp(admin, "track ruling");
    // The tracks were flown on the task's day. Move the day under them, as an
    // organiser who mistyped a date would: every track is now from another
    // day, which the wrong-day check withholds (docs/track-quality.md).
    const res = await admin.patch(`/api/comp/${fixture.compId}/task/${fixture.taskId}`, {
      data: { task_date: "2020-12-13" },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  });
  test.afterAll(async () => {
    if (fixture?.compId) await admin.delete(`/api/comp/${fixture.compId}`);
  });

  test("scores the track anyway, and withholds it again", async ({ page }) => {
    test.setTimeout(180_000);
    expect((await pilotScore(fixture)).track_excluded, "withheld to begin with").toBeTruthy();

    const main = await openPilotPage(page, fixture);
    await expectNoSidewaysScroll(page);
    const scoreIt = main.getByRole("button", { name: new RegExp(`^${S.scoreAnyway}`) });
    // What is true now (withheld, and why), then what the press does.
    await expect(scoreIt).toContainText("Withheld from scoring: ");
    await expect(scoreIt).toContainText("Overruling the check scores it normally (FAI S7A §4.4.6).");
    await expectTarget(page, scoreIt, "Score this track anyway");
    await scoreIt.click();

    // The row turns into its undo at once, without waiting for the rescore.
    const withhold = main.getByRole("button", { name: new RegExp(`^${S.withholdAgain}`) });
    await expect(withhold).toContainText(S.overruledLine);
    await expect(withhold).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

    let scored = await pilotScore(fixture);
    expect(scored.track_excluded ?? null).toBeNull();
    expect(scored.total_score).toBeGreaterThan(0);

    // The report card says the scorekeeper overruled the check, and does not
    // call a scored track excluded.
    await page.goto(`${BASE_URL}/comp/${fixture.compId}/task/${fixture.taskId}/pilot/${fixture.pilotIds.get(PILOT)}`);
    await expect(
      page.getByRole("heading", { name: S.overruledHeading })
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Tracklog excluded from scoring" })).toHaveCount(0);

    // ── Undo ──
    const again = await openPilotPage(page, fixture);
    await again.getByRole("button", { name: new RegExp(`^${S.withholdAgain}`) }).click();
    // The row stays, offering the ruling once more, while the rescore lands.
    await expect(again.getByRole("button", { name: new RegExp(`^${S.scoreAnyway}`) })).toBeVisible({
      timeout: 20_000,
    });
    scored = await pilotScore(fixture);
    expect(scored.track_excluded).toBeTruthy();
    expect(scored.total_score).toBe(0);

    const lines = await auditLines(fixture);
    expect(lines.some((l) => l.startsWith(`Accepted ${PILOT}'s tracklog despite a failed`))).toBe(true);
    expect(lines.some((l) => l.startsWith(`Withdrew the data-quality acceptance of ${PILOT}'s`))).toBe(true);
  });
});
