/**
 * The task analysis contents page: its boxes, in their groups.
 *
 * The page is a list of boxes, one for each page of the report. They sit
 * under three headings, in an order the owner approved, and the method note
 * is last under no heading (TASK_ANALYSIS_GROUPS in analysis/sections.ts,
 * whose own unit test holds the list). What only a browser can check:
 *
 * - each group is a region a screen reader can go to, named by a real
 *   heading one level under the page's title, and a box's name is one level
 *   under that;
 * - the boxes are in the approved order on a race AND on an open-distance
 *   task. An open-distance task has the furthest flight, and a task whose
 *   field shared no thermal has no Thermals box (the seeded open-distance
 *   sample is one), so the rule for a page with nothing in it is held too;
 * - the box that was "Metric details" is "How each pilot flew", it still
 *   opens `/analysis/metrics`, and the page it opens wears the new name;
 * - the bar's title menu lists the pages in the same order;
 * - on a phone, nothing pushes the page sideways.
 *
 * READ-ONLY against two seeded samples (seeded here if the store is cold):
 * "Corryong Cup 2026" for the race, which is public, and "Big Chip" for the
 * open-distance task, which is hidden, so every page is opened as an admin.
 * Runs on the desktop and the phone projects.
 *
 * Never wait on "networkidle": an analysis page keeps a freshness poll in
 * flight by design.
 */
import { execSync } from "node:child_process";
import type { APIRequestContext } from "@playwright/test";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";

const RACE = { name: "Corryong Cup 2026", seed: "corryong-cup-2026" };
const OPEN_DISTANCE = { name: "Big Chip", seed: "big-chip" };

const GROUPS = ["Behaviours", "The day", "Pilots compared"] as const;
const METHOD = "How this was measured";
const RENAMED = "How each pilot flew";

type Kind = "race" | "openDistance";

/**
 * The boxes of each group, in order. A race has no furthest flight, and a
 * report with no shared thermal has no Thermals box.
 */
const boxes = (kind: Kind): Record<(typeof GROUPS)[number], string[]> => ({
  Behaviours: ["Winning strategies", RENAMED],
  "The day": ["Weather", ...(found[kind]!.thermals ? ["Thermals"] : [])],
  "Pilots compared": [
    ...(kind === "openDistance" ? ["Against the furthest flight"] : []),
    "Similar pilots",
    "Flying style",
  ],
});

/** Each sample's contents page, and whether its report holds a thermal. */
const found: Partial<Record<Kind, { path: string; thermals: boolean }>> = {};

/** Find a seeded comp's first task with a stored report, seeding if cold. */
async function analysisOf(
  api: APIRequestContext,
  comp: { name: string; seed: string },
): Promise<{ path: string; thermals: boolean }> {
  const find = async () => {
    const res = await api.get("/api/comp");
    const comps = res.ok()
      ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps
      : [];
    return comps.find((c) => c.name === comp.name);
  };
  let found = await find();
  if (!found) {
    execSync(`bun run seed ${comp.seed}`, { stdio: "inherit", timeout: 240_000 });
    found = await find();
  }
  expect(found, `the seeded comp "${comp.name}"`).toBeDefined();
  const compId = found!.comp_id;
  const detail = (await (await api.get(`/api/comp/${compId}`)).json()) as {
    tasks: Array<{ task_id: string }>;
  };
  const taskId = detail.tasks[0].task_id;

  // A cold report is computed in the background and the first read answers
  // `pending`. Wait it out here, so no test below races the compute.
  type Body = {
    pending: boolean;
    error: string | null;
    // The report counts its thermal shapes; the shapes are on their own route.
    classes: Array<{ report: { thermals?: { shapeCount?: number; shapes: unknown[] } } }>;
  };
  let body: Body | undefined;
  await expect
    .poll(
      async () => {
        const res = await api.get(`/api/comp/${compId}/task/${taskId}/analysis`);
        if (!res.ok()) return `status ${res.status()}`;
        body = (await res.json()) as Body;
        if (body.error) return `error: ${body.error}`;
        return body.pending || body.classes.length === 0 ? "pending" : "ready";
      },
      { timeout: 180_000, intervals: [1_000] },
    )
    .toBe("ready");
  return {
    path: `/comp/${compId}/task/${taskId}/analysis`,
    thermals: (body!.classes[0].report.thermals?.shapeCount ?? 0) > 0,
  };
}

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(600_000);
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await api.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  found.race = await analysisOf(api, RACE);
  found.openDistance = await analysisOf(api, OPEN_DISTANCE);
  await api.dispose();
  // The race sample is the one that shows every box a race can have.
  expect(found.race.thermals, `"${RACE.name}" has thermals the field shared`).toBe(true);
});

async function open(page: Page, path: string): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Task analysis" })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("region", { name: GROUPS[0] })).toBeVisible({ timeout: 60_000 });
}

for (const kind of ["race", "openDistance"] as const) {
  const what = kind === "openDistance" ? "an open-distance task" : "a race";

  test(`${what}: the boxes sit under three headings, in the approved order`, async ({ page }) => {
    await open(page, found[kind]!.path);
    const main = page.locator("main");

    // The page's own outline: the three groups, then the method note, which
    // is a peer of the groups and not one of the pilots compared.
    // Asserted with a locator, which waits: the page draws again when its
    // freshness poll answers, and a list read once can be read mid-draw.
    const outline = [...GROUPS, METHOD];
    await expect(
      main.getByRole("heading", { level: 2 }).filter({ hasText: new RegExp(`^(${outline.join("|")})$`) }),
    ).toHaveText(outline);

    // Each group is a region named by its heading, and holds its boxes in
    // order: a box is a link, and its name is a heading under the group's.
    const expected = boxes(kind);
    for (const group of GROUPS) {
      const region = page.getByRole("region", { name: group, exact: true });
      await expect(region.getByRole("heading", { level: 2, name: group, exact: true })).toBeVisible();
      await expect(region.getByRole("heading", { level: 3 })).toHaveText(expected[group]);
      await expect(region.getByRole("link")).toHaveCount(expected[group].length);
    }

    // Every box on the page, top to bottom, and nothing listed twice.
    const allBoxes = [...GROUPS.flatMap((group) => expected[group]), METHOD];
    await expect(main.locator("a h2, a h3")).toHaveText(allBoxes);

    // The method note is in no group.
    for (const group of GROUPS) {
      await expect(
        page.getByRole("region", { name: group, exact: true }).getByRole("heading", { name: METHOD }),
      ).toHaveCount(0);
    }
    await expect(main.getByRole("link", { name: new RegExp(METHOD) })).toHaveAttribute(
      "href",
      /\/analysis\/method(\?|$)/,
    );

    // Nothing pushes the page sideways, on the desktop or the phone.
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(scroll, "the page scrolls sideways").toBeLessThanOrEqual(client);
  });

  test(`${what}: "How each pilot flew" keeps its page, and the title menu keeps the order`, async ({
    page,
  }) => {
    await open(page, found[kind]!.path);
    const main = page.locator("main");
    await expect(main.getByText("Metric details")).toHaveCount(0);

    // The title's menu lists the same pages in the same order, under the
    // contents page.
    await page.getByRole("button", { name: /go to another page$/ }).click();
    const expected = boxes(kind);
    const allBoxes = [...GROUPS.flatMap((group) => expected[group]), METHOD];
    await expect(
      page.getByRole("menuitem").filter({ hasText: new RegExp(`^(${allBoxes.join("|")})$`) }),
    ).toHaveText(allBoxes);
    await page.keyboard.press("Escape");

    const box = page
      .getByRole("region", { name: "Behaviours", exact: true })
      .getByRole("link", { name: new RegExp(RENAMED) });
    await expect(box).toHaveAttribute("href", /\/analysis\/metrics(\?|$)/);
    await expect(box).toContainText(/\d+ behaviours/);
    await box.click();
    await expect(page).toHaveURL(/\/analysis\/metrics(\?|$)/);
    await expect(page.getByRole("heading", { level: 1, name: RENAMED })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator("main")).toContainText(
      "Every pilot's reading on every behaviour, family by family.",
    );
  });
}
