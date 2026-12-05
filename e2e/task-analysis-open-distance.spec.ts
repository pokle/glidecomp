/**
 * Task analysis of an open-distance task (analysis v33).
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
 * - "How this was measured" says what "after the start" means here;
 * - the comp analysis collects the tasks.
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
  const box = page.getByRole("link", { name: /Metric details/ });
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
  await expect(page.getByRole("heading", { name: "Metric glossary" })).toBeVisible({ timeout: 60_000 });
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
  // The outcome checks need a course, so the note that explains their table
  // is not printed for a report that has none.
  await expect(page.getByText("Outcome checks")).toHaveCount(0);
});

test("the comp analysis collects the open-distance tasks", async ({ page }) => {
  await open(page, `/comp/${compId}/analysis`);
  await expect(
    page.getByRole("heading", { name: /Which behaviours went with better ranks, across tasks/ }),
  ).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("heading", { name: "Outcome checks" })).toHaveCount(0);
});
