/**
 * Every pilot against the furthest flight of an open-distance task
 * (analysis v38).
 *
 * The engine measures it and stores it with the report
 * (field-benchmark.test.ts, analysis.test.ts), and the words are unit-tested
 * (benchmark-view.test.ts). What only a browser can check:
 *
 * - the contents page has the box, and it opens the section;
 * - the section lists every pilot, and a row opens that pilot's own page in
 *   one step;
 * - that page is a real page: its URL names the pilot, a reload shows it
 *   again, and Back returns to the list;
 * - the furthest pilot's own page says it is the furthest flight;
 * - a name nobody answers to says so, with the way back;
 * - on a phone the rows are finger-sized, nothing is under 11 px, and the
 *   table does not push the page sideways at 320 px, or at 200% zoom.
 *
 * READ-ONLY against the seeded "Big Chip" sample (seeded here if the store is
 * cold), which is a hidden comp, so every page is opened as an admin. Runs on
 * the desktop and the phone projects.
 *
 * Never wait on "networkidle": an analysis page keeps a freshness poll in
 * flight by design.
 */
import { execSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { PHONE_ONLY } from "./fixtures/mobile";

const COMP_NAME = "Big Chip";
const SECTION = "Against the furthest flight";

let compId: string;
let taskId: string;
/** The furthest pilot and one compared pilot, by name, from the stored report. */
let furthestName: string;
let comparedName: string;
let pilotCount: number;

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
    tasks: Array<{ task_id: string }>;
  };
  taskId = detail.tasks[0].task_id;

  // A cold report is computed in the background and the first read answers
  // `pending`. A report stored before v38 is served stale, with no
  // benchmark, while it recomputes. Wait both out here.
  type Body = {
    pending: boolean;
    error: string | null;
    classes: Array<{
      report: {
        pilots: Array<{ trackFile: string; pilotName: string }>;
        benchmark?: { trackFile: string; rows: Array<{ trackFile: string; reason?: string }> };
      };
    }>;
  };
  let body: Body | undefined;
  await expect
    .poll(
      async () => {
        const res = await api.get(`/api/comp/${compId}/task/${taskId}/analysis`);
        if (!res.ok()) return `status ${res.status()}`;
        body = (await res.json()) as Body;
        if (body.error) return `error: ${body.error}`;
        if (body.pending || body.classes.length === 0) return "pending";
        return body.classes[0].report.benchmark ? "ready" : "no benchmark yet";
      },
      { timeout: 180_000, intervals: [1_000] },
    )
    .toBe("ready");
  const report = body!.classes[0].report;
  const nameOf = (trackFile: string) => report.pilots.find((p) => p.trackFile === trackFile)!.pilotName;
  furthestName = nameOf(report.benchmark!.trackFile);
  comparedName = nameOf(report.benchmark!.rows.find((r) => !r.reason)!.trackFile);
  pilotCount = report.benchmark!.rows.length + 1;
  await api.dispose();
});

async function open(page: Page, path: string): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

const analysisPath = () => `/comp/${compId}/task/${taskId}/analysis`;
const pilotPath = (name: string) =>
  `${analysisPath()}/furthest/pilot?pilot=${encodeURIComponent(name)}`;
const rows = (page: Page) => page.getByRole("list", { name: "Each pilot against the furthest flight" });

/** The page is no wider than its window: nothing pushes it sideways. */
async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${what}: the page scrolls sideways`).toBeLessThanOrEqual(client);
}

/** The smallest rendered font size of the text in `main`, in CSS px. */
async function smallestText(page: Page): Promise<number> {
  return page.locator("main").evaluate((main) => {
    let min = Infinity;
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (!el || !node.textContent?.trim()) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      // Screen-reader-only text is 1 px square and is not read by eye.
      if (rect.width <= 1 || rect.height <= 1) continue;
      min = Math.min(min, parseFloat(style.fontSize));
    }
    return min;
  });
}

test("the contents page has the box, and it opens the section", async ({ page }) => {
  await open(page, analysisPath());
  const box = page.getByRole("link", { name: new RegExp(SECTION) });
  await expect(box).toBeVisible({ timeout: 60_000 });
  // The box says who the yardstick is and how far they went.
  await expect(box).toContainText(furthestName);
  await expect(box).toContainText(/\d+\.\d\skm/);

  await box.click();
  await expect(page).toHaveURL(/\/analysis\/furthest(\?|$)/);
  await expect(page.getByRole("heading", { level: 1, name: SECTION })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).toContainText(`${furthestName} flew furthest:`);
});

test("the section lists every pilot, and a row opens that pilot's page in one step", async ({ page }) => {
  await open(page, `${analysisPath()}/furthest`);
  const list = rows(page);
  await expect(list).toBeVisible({ timeout: 60_000 });
  await expect(list.getByRole("listitem")).toHaveCount(pilotCount);
  await expect(list.getByRole("listitem").filter({ hasText: furthestName })).toContainText(
    "The furthest flight",
  );
  const row = list.getByRole("link", { name: new RegExp(comparedName) });
  await expect(row).toContainText(/\d+\.\d\skm in common · (\d+h \d+m|\d+ min) (slower|faster)|in common · within a minute/);

  await row.click();
  await expect(page).toHaveURL(/\/analysis\/furthest\/pilot\?/);
  expect(new URL(page.url()).searchParams.get("pilot")).toBe(comparedName);
  await expect(page.getByRole("heading", { level: 1, name: comparedName })).toBeVisible({
    timeout: 60_000,
  });

  // The two flights side by side, over the distance both flew.
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  await expect(table.getByRole("columnheader", { name: comparedName })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: furthestName })).toBeVisible();
  for (const figure of [
    "Time taken",
    "Thermals taken",
    "Time climbing",
    "Time gliding",
    "Time searching",
    "Mean climb rate",
    "Mean glide speed",
    "Lowest point",
  ]) {
    await expect(table.getByRole("rowheader", { name: figure })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: /^Over the \d+\.\d\skm both flew$/ })).toBeVisible();
  // Then what the furthest flight did after it, and how each figure is worked out.
  await expect(page.getByRole("heading", { name: "After that" })).toBeVisible();
  await expect(page.locator("main")).toContainText(`${furthestName} flew on for another`);
  await expect(page.getByRole("heading", { name: "How each figure is worked out" })).toBeVisible();

  // A real page: a reload shows the same comparison, and Back is the list.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: comparedName })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("table")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/analysis\/furthest(\?|$)/);
  await expect(rows(page)).toBeVisible({ timeout: 60_000 });
});

test("the furthest pilot's own page says so, and a name nobody answers to says that", async ({ page }) => {
  await open(page, pilotPath(furthestName));
  await expect(page.getByRole("heading", { level: 1, name: furthestName })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator("main")).toContainText(
    "Every other pilot of this task is compared with this flight.",
  );
  await expect(page.getByRole("heading", { name: "After that" })).toHaveCount(0);
  // The trail's last crumb is the section, so the bar's back goes to the list.
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: SECTION }),
  ).toHaveAttribute("href", /\/analysis\/furthest\?/);

  await open(page, pilotPath("Nobody At All"));
  await expect(page.locator("main")).toContainText(
    "There is no pilot named Nobody At All in this analysis. Choose a pilot to see their flight beside the furthest one.",
    { timeout: 60_000 },
  );
  // The card's own link to the list (the bar's Back and the trail name it too).
  await expect(page.locator('main a[data-slot="button"]', { hasText: SECTION })).toHaveAttribute(
    "href",
    /\/analysis\/furthest$/,
  );
});

test("both pages hold at 320 px and at 200% zoom, with nothing under 11 px", async ({ page }) => {
  // 320 CSS px is the floor (WCAG 1.4.10). 200% zoom of a 1280 px window is
  // a 640 px one, which is how a browser's zoom reaches the page.
  for (const width of [320, 640]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, `${analysisPath()}/furthest`);
    await expect(rows(page)).toBeVisible({ timeout: 60_000 });
    await expectNoSidewaysScroll(page, `the list at ${width} px`);
    expect(await smallestText(page), `the list at ${width} px`).toBeGreaterThanOrEqual(11);

    await open(page, pilotPath(comparedName));
    await expect(page.getByRole("table")).toBeVisible({ timeout: 60_000 });
    await expectNoSidewaysScroll(page, `the comparison at ${width} px`);
    expect(await smallestText(page), `the comparison at ${width} px`).toBeGreaterThanOrEqual(11);
    // Every cell of the table is on the screen's width: none is clipped.
    const box = await page.getByRole("table").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }
});

test("a row is a finger-sized target", { tag: PHONE_ONLY }, async ({ page }) => {
  await open(page, `${analysisPath()}/furthest`);
  const list = rows(page);
  await expect(list).toBeVisible({ timeout: 60_000 });
  // The page draws the list more than once as it settles, so a row read one
  // at a time can be gone before it is measured, and `count()` does not
  // wait: on master's own CI run this test failed its first try and passed
  // on the retry. Measure every row in ONE read of the page, and try again
  // until the list holds still.
  await expect(list.getByRole("listitem")).toHaveCount(pilotCount);
  await expect(async () => {
    const boxes = await list.getByRole("link").evaluateAll((links) =>
      links.map((link) => {
        const rect = link.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })
    );
    expect(boxes.length).toBeGreaterThan(1);
    boxes.forEach((box, i) => {
      expect(box.height, `row ${i}`).toBeGreaterThanOrEqual(44);
      expect(box.width, `row ${i}`).toBeGreaterThanOrEqual(44);
    });
  }).toPass({ timeout: 15_000 });
});
