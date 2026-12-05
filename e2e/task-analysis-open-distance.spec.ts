/**
 * Task analysis of an open-distance task (analysis v33, and v35's metrics
 * of its own).
 *
 * Until 2026-12 the server refused it and the comp and task pages hid the
 * links. An open-distance task is one take-off cylinder, so its report
 * measures each pilot from their last departure from that cylinder to their
 * furthest point, and has a shape of its own. The engine and the worker hold
 * the numbers (field-open-distance.test.ts, analysis.test.ts). What only a
 * browser can check is that the pages a race report renders through still
 * hold together for this one:
 *
 * - the comp page and the task page link to the analyses;
 * - the basis states how far the field went, and no goal share;
 * - the race-craft family is not on the page at all, as a heading or as an
 *   empty table, or in the glossary;
 * - "How this was measured" says which part of the flight is measured;
 * - the comp analysis collects the tasks, says how they are measured, and
 *   shows its totals as distances;
 * - the format's own family (v35) is on the page with its ring race, and the
 *   score's two parts are named as that and not as a sanity check;
 * - no page says "after the start", "speed section" or "leg" (v36): the
 *   wording is the report's own, and nothing explains a race.
 *
 * READ-ONLY against the seeded "Big Chip" sample (seeded here if the store is
 * cold), which is a hidden comp, so every page is opened as an admin. Desktop
 * only: nothing here is layout.
 *
 * Never wait on "networkidle": an analysis page keeps a freshness poll in
 * flight by design.
 */
import { execSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";

const COMP_NAME = "Big Chip";

let compId: string;
let taskId: string;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await api.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();

  const find = async () => {
    const res = await api.get("/api/comp");
    const comps = res.ok()
      ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps
      : [];
    return comps.find((c) => c.name === COMP_NAME);
  };
  let comp = await find();
  if (!comp) {
    execSync("bun run seed big-chip", { stdio: "inherit", timeout: 240_000 });
    comp = await find();
  }
  expect(comp, `the seeded comp "${COMP_NAME}"`).toBeDefined();
  compId = comp!.comp_id;
  const detail = (await (await api.get(`/api/comp/${compId}`)).json()) as {
    scoring_format: string;
    tasks: Array<{ task_id: string }>;
  };
  expect(detail.scoring_format).toBe("open_distance");
  taskId = detail.tasks[0].task_id;

  // A cold report is computed in the background and the first read answers
  // `pending`. Wait it out here, so no test below races the compute.
  await expect
    .poll(
      async () => {
        const res = await api.get(`/api/comp/${compId}/task/${taskId}/analysis`);
        if (!res.ok()) return `status ${res.status()}`;
        const body = (await res.json()) as { pending: boolean; error: string | null; classes: unknown[] };
        if (body.error) return `error: ${body.error}`;
        return body.pending || body.classes.length === 0 ? "pending" : "ready";
      },
      { timeout: 120_000, intervals: [1_000] },
    )
    .toBe("ready");
  await api.dispose();
});

async function open(page: Page, path: string): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

const analysisPath = () => `/comp/${compId}/task/${taskId}/analysis`;

test("the comp page and the task page link to the analyses", async ({ page }) => {
  await open(page, `/comp/${compId}`);
  await expect(
    page.getByRole("navigation", { name: "This competition" }).getByRole("link", { name: "Comp analysis" }),
  ).toBeVisible({ timeout: 30_000 });

  await open(page, `/comp/${compId}/task/${taskId}`);
  const link = page.getByRole("link", { name: "Task analysis" }).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await expect(link).toHaveAttribute("href", /\/analysis$/);
});

test("the basis states how far the field went, and no goal share", async ({ page }) => {
  await open(page, analysisPath());
  const basis = page.getByLabel("Analysis basis");
  await expect(basis).toBeVisible({ timeout: 60_000 });
  await expect(basis).toContainText(/\d+\.\d\skm furthest \(median \d+\.\d\skm\)/);
  await expect(basis).not.toContainText("made goal");
  // No refusal, and no leftover from the days it was one.
  await expect(page.getByText("No analysis for this task")).toHaveCount(0);
});

test("race craft is not on the page: no heading, no table, no glossary entry", async ({ page }) => {
  await open(page, analysisPath());
  const box = page.getByRole("link", { name: /How each pilot flew/ });
  await expect(box).toBeVisible({ timeout: 60_000 });
  const count = Number((await box.innerText()).match(/(\d+) behaviours/)?.[1]);
  expect(count).toBeGreaterThan(0);

  await open(page, `${analysisPath()}/metrics`);
  // Each family is a disclosure whose heading carries its name and a badge.
  await expect(page.getByRole("heading", { name: /^Gliding/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("heading", { name: /^Race craft/ })).toHaveCount(0);

  // The glossary on the method page describes the behaviours of this report
  // and no others: a race-craft entry there would explain a row nobody has.
  await open(page, `${analysisPath()}/method`);
  await expect(page.getByRole("heading", { name: "What each behaviour measures" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Glide speed between climbs").first()).toBeVisible();
  await expect(page.getByText("Race time behind the leader at ESS")).toHaveCount(0);
  await expect(page.getByText("Race craft", { exact: true })).toHaveCount(0);
});

test("the method page says what is measured on an open-distance task", async ({ page }) => {
  await open(page, `${analysisPath()}/method`);
  const heading = page.getByRole("heading", { name: "How an open-distance task is measured" });
  await expect(heading).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).toContainText(
    "from the last time they left the take-off cylinder to the furthest point of their flight",
  );
  await expect(page.locator("main")).toContainText(
    "A pilot who took off outside the cylinder is measured from take-off.",
  );
  // A race's outcome rows are a sanity check that must follow the ranks.
  // This report's are the two parts of the score, and the note says so.
  await expect(page.getByText("Outcome checks")).toHaveCount(0);
  await expect(page.locator("main")).toContainText("The score taken apart");
  await expect(page.locator("main")).toContainText(
    "Distance is speed made good multiplied by time on task",
  );
});

test("the format's own family is on the page, with the ring race as chart and table", async ({ page }) => {
  await open(page, `${analysisPath()}/metrics`);
  await expect(page.getByRole("heading", { name: /^Distance craft/ })).toBeVisible({
    timeout: 60_000,
  });
  // A family opens by itself when it holds one of the top behaviours, so
  // open it only if it is shut.
  const family = page.locator("#family-distance");
  const trigger = family.locator('button[slot="trigger"]').first();
  if ((await trigger.getAttribute("aria-expanded")) === "false") await trigger.click();

  // The ring race and the band waterfall are charts, each with the same
  // reading as a table under it.
  const chart = (name: string) =>
    family.locator(`figure[data-chart="${name}"]`).filter({ visible: true }).first();
  for (const name of ["horserace", "waterfall"]) {
    await expect(chart(name)).toBeVisible();
    // The rings are lettered as distances, in the reader's unit, and the
    // axis says what they are distances from.
    await expect(chart(name)).toContainText("distance from the take-off cylinder");
    await expect(chart(name).locator("svg text", { hasText: /^\d+(\.\d)?\skm$/ }).first()).toBeVisible();
  }
  await expect(
    family.getByText("Ring race — minutes behind the fastest pilot at each distance").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    family.getByText("Band waterfall — band time vs the task winner").filter({ visible: true }).first(),
  ).toBeVisible();

  // The glossary names the new behaviours, and low saves as a rate.
  await open(page, `${analysisPath()}/method`);
  await expect(page.getByRole("heading", { name: "What each behaviour measures" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Speed made good over the scored distance").first()).toBeVisible();
  await expect(page.getByText("Straight-line distance as a share of the path flown").first()).toBeVisible();
  await expect(page.getByText("Distance craft", { exact: true }).first()).toBeVisible();
});

test("the ranking sets the score's two parts apart, under their own heading", async ({ page }) => {
  await open(page, `${analysisPath()}/strategies`);
  await expect(page.getByRole("heading", { name: "The score taken apart" })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("heading", { name: "Outcome checks" })).toHaveCount(0);
  await expect(page.locator("main")).toContainText("Time on task");
});

test("the comp analysis collects the open-distance tasks", async ({ page }) => {
  await open(page, `/comp/${compId}/analysis`);
  await expect(
    page.getByRole("heading", { name: /Which behaviours went with better ranks, across tasks/ }),
  ).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("heading", { name: "Outcome checks" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The score taken apart" })).toBeVisible();

  // The note is worded for a whole competition.
  await expect(
    page.getByRole("heading", { name: "How an open-distance competition is measured" }),
  ).toBeVisible();

  // The totals behind the figures are distances, and are shown as such.
  const scores = page.getByLabel("Competition scores used for the analysis");
  await expect(scores).toBeVisible();
  await expect(scores.getByRole("columnheader", { name: "Distance" })).toBeVisible();
  await expect(scores.getByRole("columnheader", { name: "Points" })).toHaveCount(0);
  await expect(scores.getByRole("row").nth(1)).toContainText(/\d+\.\d\skm/);
});

// The explanations were written for a race. Since v36 an open-distance
// report carries its own wording, so no page of it names a start, a speed
// section, a leg or a GAP rank. The pages are read whole, shut disclosures
// and print-only notes included: a phrase in either is still on the page.
test("no page of the report or of the comp analysis is worded for a race", async ({ page }) => {
  test.setTimeout(180_000);
  const raceWords = /after the start|race time|speed[- ]section|GAP rank|\blegs?\b|down the course/i;
  const pages: Array<[string, RegExp | string]> = [
    [`${analysisPath()}/strategies`, "The score taken apart"],
    [`${analysisPath()}/metrics`, /Distance craft/],
    [`${analysisPath()}/method`, "What each behaviour measures"],
    [`${analysisPath()}/weather`, /wind/i],
    [`${analysisPath()}/style`, /./],
    [`${analysisPath()}/thermals`, /./],
    [`/comp/${compId}/analysis`, "How an open-distance competition is measured"],
  ];
  for (const [path, ready] of pages) {
    await open(page, path);
    const main = page.locator("main");
    await expect(main, path).toContainText(ready, { timeout: 60_000 });
    await expect(page.getByText("Analysis computed").first(), path).toBeVisible({ timeout: 60_000 });
    const text = (await main.evaluate((el) => el.textContent)) ?? "";
    const hit = text.match(raceWords);
    const around = hit ? text.slice(Math.max(0, hit.index! - 80), hit.index! + 80) : "";
    expect(around, `${path} says "${hit?.[0]}"`).toBe("");
  }

  // The approved wording is what the pages show.
  await open(page, `${analysisPath()}/strategies`);
  await expect(
    page.getByText("Share of flying time spent hunting for the next climb").first(),
  ).toBeVisible({ timeout: 60_000 });
  await open(page, `${analysisPath()}/method`);
  await expect(page.locator("main")).toContainText("The day’s wind, hour by hour", {
    timeout: 60_000,
  });
  await expect(page.locator("main")).not.toContainText("it means that part of the flight");
});
