/**
 * The buttons a page ends in (docs/interaction-guide.md 5.4;
 * web/frontend/src/react/rac/page-foot.tsx, and PageFoot.astro on the content
 * pages): which buttons each page has, for whom, and how they are laid out.
 *
 * What this spec pins, at a desktop width and on a phone (it is in
 * MOBILE_SPEC_FILES, e2e/fixtures/mobile.ts):
 * - the labels on each page, in order, for a signed-out reader and for an
 *   organiser. An organiser's button must never be offered to a visitor;
 * - every button is 44 px or more tall. On a phone each is the full width of
 *   the row, one under the other; on a desktop they share a line;
 * - the row is in the page's flow, after everything else in <main>, and
 *   nothing scrolls sideways at 320 px;
 * - the bar's ⋯ opens on the same actions, in the same order, each with the
 *   same destination. On a long page that saves the scroll to the end.
 *
 * Read-only against the seeded sample comp (seeded here if the store is
 * cold), except a competition of the test's own for the organiser's pages.
 */
import { execSync } from "node:child_process";
import { test, expect, DESKTOP_ONLY, PHONE_ONLY, type APIRequestContext, type Page } from "./fixtures/test";
import { e2eCompName, FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { SAMPLE_COMP_NAME } from "../web/workers/competition-api/src/sample";

const TARGET = 43.5;

let api: APIRequestContext;
let sample: {
  comp: string;
  task: string;
  taskName: string;
  first: { id: string; name: string };
  second: { id: string; name: string };
  last: { id: string; name: string };
};
let own: { comp: string };

const foot = (page: Page) => page.getByRole("navigation", { name: "Next steps" });

/** The foot's labels, in order, once it is drawn. */
async function labels(page: Page): Promise<string[]> {
  await expect(foot(page)).toBeVisible();
  return (await foot(page).getByRole("listitem").allInnerTexts()).map((t) => t.trim());
}

async function signIn(page: Page) {
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token[1], domain: "localhost", path: "/" },
    ]);
  }
}

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const list = async () => {
    const res = await api.get("/api/comp");
    return res.ok()
      ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps
      : [];
  };
  let comp = (await list()).find((c) => c.name === SAMPLE_COMP_NAME);
  if (!comp) {
    execSync("bun run seed corryong-cup-2026", { stdio: "inherit", timeout: 240_000 });
    comp = (await list()).find((c) => c.name === SAMPLE_COMP_NAME);
  }
  expect(comp, "the seeded sample comp").toBeDefined();
  const scores = (await (await api.get(`/api/comp/${comp!.comp_id}/scores`)).json()) as {
    tasks: Array<{ task_id: string; task_name: string }>;
    class_scores: Array<{
      pilots: Array<{ comp_pilot_id: string; pilot_name: string; tasks: Array<{ task_id: string }> }>;
    }>;
  };
  const pilots = scores.class_scores[0]!.pilots.map((p) => ({ ...p, id: p.comp_pilot_id, name: p.pilot_name }));
  const task = scores.tasks.find((t) => t.task_id === pilots[0]!.tasks[0]!.task_id)!;
  sample = {
    comp: comp!.comp_id,
    task: task.task_id,
    taskName: task.task_name,
    first: pilots[0]!,
    second: pilots[1]!,
    last: pilots.at(-1)!,
  };
  // The analysis pages have nothing to go on to until it has been computed.
  for (let i = 0; i < 90; i++) {
    const res = await api.get(`/api/comp/${sample.comp}/analysis`);
    if (res.ok() && ((await res.json()) as { pending_task_count: number }).pending_task_count === 0) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  const login = await api.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), await login.text()).toBe(true);
  const created = await api.post("/api/comp", {
    data: { name: e2eCompName("Page foot"), category: "hg", pilot_classes: ["open"] },
  });
  expect(created.ok(), await created.text()).toBe(true);
  own = { comp: ((await created.json()) as { comp_id: string }).comp_id };
});

test.afterAll(async () => {
  if (own) await api.delete(`/api/comp/${own.comp}`);
  await api.dispose();
});

test("a signed-out reader's pages end in what comes next", async ({ page }) => {
  test.setTimeout(120_000);
  const comp = `/comp/${sample.comp}`;
  const task = `${comp}/task/${sample.task}`;
  const expected: Array<[string, Array<string | RegExp>]> = [
    ["/comp", ["Submit your track", "Start a new competition", "How scoring works"]],
    // This competition is closed, so none of its pages offers to take a track.
    [comp, ["Waypoints", "Comp analysis", "Download the results record (PDF)"]],
    [`${comp}/scores`, ["Comp analysis", "Results record (PDF)"]],
    [task, ["QR code", "Task file (.xctsk)", "Scores"]],
    [`${task}/pilot/${sample.first.id}`, ["3D replay", "Climbs and glides", /^Next pilot: /, "Route and scores"]],
    [`${comp}/scores/${sample.first.id}`, [`Next pilot: ${sample.second.name}`, "Scores", "Comp analysis"]],
    // Nobody comes after the last pilot, and then the scores lead.
    [`${comp}/scores/${sample.last.id}`, ["Scores", "Comp analysis"]],
    [`${comp}/waypoints`, ["QR code", "Area map (PDF)", "Scores"]],
    [`${comp}/analysis`, [/^Task analysis: /, "Scores"]],
    [`${task}/analysis`, ["Route and scores", "Comp analysis"]],
    [`${task}/analysis/strategies`, ["Next: How each pilot flew", "Route and scores", "Comp analysis"]],
    // The last section goes on to nothing.
    [`${task}/analysis/method`, ["Route and scores", "Comp analysis"]],
    [`${task}/analysis/similar`, [/^Next: /, "Route and scores", "Comp analysis"]],
    [`${task}/qr`, ["Task file (.xctsk)", "Route and scores"]],
    ["/comp/no-such-comp-zzzz", ["Browse competitions", "Submit your track", "Home page"]],
  ];
  for (const [path, want] of expected) {
    await page.goto(path);
    await expect(foot(page), path).toBeVisible();
    const got = await labels(page);
    expect(got, path).toHaveLength(want.length);
    want.forEach((w, i) =>
      typeof w === "string" ? expect(got[i], path).toBe(w) : expect(got[i], path).toMatch(w)
    );
  }
});

test("⋯ has what is at the foot, without the scroll to it", async ({ page }) => {
  test.setTimeout(120_000);
  const comp = `/comp/${sample.comp}`;
  const task = `${comp}/task/${sample.task}`;
  for (const path of [
    comp,
    `${comp}/scores`,
    `${comp}/scores/${sample.first.id}`,
    task,
    `${task}/pilot/${sample.first.id}`,
    `${task}/analysis/strategies`,
    `${task}/qr`,
  ]) {
    await page.goto(path);
    await expect(foot(page), path).toBeVisible();
    const buttons = await foot(page)
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute("href")]));
    expect(buttons.length, path).toBeGreaterThan(0);

    await page.getByRole("button", { name: "More actions" }).click();
    const rows = page.getByRole("menuitem");
    await expect(rows.first(), path).toBeVisible();
    const menu = await rows.evaluateAll((links) =>
      links.map((a) => [a.textContent, a.getAttribute("href")])
    );
    // Once each, though a page may have the row for itself as well (the task's
    // QR code).
    expect(new Set(menu.map(([label]) => label)).size, path).toBe(menu.length);
    expect(menu.slice(0, buttons.length), path).toEqual(buttons);
    // The links are in the markup once: the hidden list leaves these out.
    const hidden = page.getByRole("navigation", { name: "Page actions" });
    for (const [label] of buttons) {
      await expect(hidden.getByRole("link", { name: label!, exact: true }), path).toHaveCount(0);
    }
    await expectNoSidewaysScroll(page);
    await page.keyboard.press("Escape");
  }
});

test("a behaviour's chart goes on to the next in the ranking", async ({ page }) => {
  const { classes } = (await (
    await api.get(`/api/comp/${sample.comp}/task/${sample.task}/analysis`)
  ).json()) as {
    classes: Array<{ report: { metrics: Array<{ id: string; outcome?: boolean; correlation: unknown }> } }>;
  };
  const metric = classes[0]!.report.metrics.find((m) => m.correlation && !m.outcome)!;
  const slug = metric.id.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  await page.goto(`/comp/${sample.comp}/task/${sample.task}/analysis/metrics/${slug}`);
  // Walks on until the last, which goes up instead. No chart comes twice.
  const heading = page.getByRole("heading", { level: 1 });
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    const names = await labels(page);
    seen.push(await heading.innerText());
    const next = names[0]!.match(/^Next: (.*)$/)?.[1];
    if (!next) break;
    expect(names.slice(1)).toEqual(["Route and scores", "Comp analysis"]);
    await foot(page).getByRole("link", { name: `Next: ${next}` }).click();
    await expect(heading).toHaveText(next);
  }
  expect(seen.length).toBeGreaterThan(1);
  expect(new Set(seen).size).toBe(seen.length);
});

test("an organiser's pages offer the organiser's next step", async ({ page }) => {
  await signIn(page);
  await page.goto(`/comp/${own.comp}/pilots`);
  expect(await labels(page)).toEqual(["Add pilot", "Import CSV…", "New task"]);
  await foot(page).getByRole("button", { name: "Import CSV…" }).click();
  await expect(page).toHaveURL(/\/pilots\/import$/);
  // A form ends in its commit button, and has no foot beside it.
  await expect(foot(page)).toHaveCount(0);

  // A set with no waypoints has no map to print.
  await page.goto(`/comp/${own.comp}/waypoints`);
  expect(await labels(page)).toEqual(["New task"]);
  await page.goto(`/comp/${sample.comp}/waypoints`);
  expect(await labels(page)).toEqual(["New task", "Area map (PDF)"]);

  await page.goto("/u/me");
  await expect(foot(page)).toBeVisible();
  expect(await labels(page)).toEqual(["Submit your track", "Add .igc track log", "Browse competitions"]);
  await page.getByRole("tab", { name: /^Tasks/ }).click();
  expect(await labels(page)).toEqual(["Submit your track", "Add .xctsk task", "Browse competitions"]);

  await page.goto(`/comp/${sample.comp}/task/${sample.task}/pilot/${sample.first.id}/manage`);
  const manage = await labels(page);
  expect(manage[0]).toMatch(/^Next pilot: /);
  expect(manage[1]).toBe("Score card");
});

test("the waypoints page's foot shows the QR code and takes the reader to it", async ({ page }) => {
  await page.goto(`/comp/${sample.comp}/waypoints`);
  const button = foot(page).getByRole("button", { name: "QR code" });
  // Pressed twice: from the foot it is always "show me", never "hide".
  for (let i = 0; i < 2; i++) {
    await button.click();
    const code = page.getByRole("group", { name: "QR code" });
    await expect(code).toBeFocused();
    await expect(code).toBeInViewport();
  }
});

const CONTENT: Array<[string, string[]]> = [
  ["/about", ["Browse competitions", "How scoring works", "Submit your track"]],
  ["/assistant", ["Manage connected assistants", "Browse competitions"]],
  ["/legal", ["Browse competitions", "About GlideComp"]],
  ["/scoring", ["See a scored competition", "Browse competitions"]],
  ["/scoring/gap", ["See a scored competition", "How track data cleaning works", "How open distance scoring works"]],
  ["/scoring/open-distance", ["Browse competitions", "How GAP scoring works", "How track data cleaning works"]],
  ["/scoring/data-cleaning", ["How track validity checks work", "How GAP scoring works"]],
  ["/scoring/track-validity", ["How track data cleaning works", "How GAP scoring works", "Submit your track"]],
  ["/organisers", ["Set up the competition", "Start a new competition"]],
  ["/organisers/set-up", ["Next: Set a task", "Put something right"]],
  ["/organisers/tasks", ["Next: Score the day", "Put something right"]],
  ["/organisers/scoring", ["Put something right", "Set a task", "Finish, and start the next one"]],
  ["/organisers/fix", ["Organiser guide", "How scoring works"]],
  ["/organisers/finish", ["Start a new competition", "Organiser guide"]],
  ["/nothing-here", ["Browse competitions", "Submit your track", "Home page"]],
];

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("the content pages' buttons are plain links", async ({ page }) => {
    for (const [path, want] of CONTENT) {
      await page.goto(path);
      expect(await labels(page), path).toEqual(want);
      await expect(foot(page).getByRole("link"), path).toHaveCount(want.length);
    }
  });
});

/** Each button's box, and the row's. */
async function boxes(page: Page) {
  await expect(foot(page)).toBeVisible();
  return foot(page).evaluate((nav) => {
    const list = nav.querySelector("ul")!.getBoundingClientRect();
    return {
      width: list.width,
      stuck: ["fixed", "sticky"].includes(getComputedStyle(nav).position),
      // Nothing in <main> is under it.
      last: [...document.querySelectorAll("main *")].every(
        (el) =>
          nav.contains(el) ||
          el.contains(nav) ||
          el.getBoundingClientRect().height === 0 ||
          el.closest(".sr-only") !== null ||
          ["fixed", "absolute"].includes(getComputedStyle(el).position) ||
          el.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top + 1
      ),
      buttons: [...nav.querySelectorAll("a, button")].map((b) => {
        const r = b.getBoundingClientRect();
        return { top: r.top, width: r.width, height: r.height };
      }),
    };
  });
}

/** One page of the app and one content page: the two that draw the row. */
const BOTH = () => [`/comp/${sample.comp}/scores/${sample.first.id}`, "/scoring/gap"];

test("on a phone each button is the width of the page, at 320 px too", { tag: PHONE_ONLY }, async ({ page }) => {
  for (const path of BOTH()) {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto(path);
      const row = await boxes(page);
      expect(row.stuck, path).toBe(false);
      expect(row.last, path).toBe(true);
      for (const b of row.buttons) {
        expect(b.height, path).toBeGreaterThanOrEqual(TARGET);
        expect(Math.abs(b.width - row.width), path).toBeLessThanOrEqual(1);
      }
      expect(new Set(row.buttons.map((b) => b.top)).size, path).toBe(row.buttons.length);
      await expectNoSidewaysScroll(page, `${path} at ${width}px`);
    }
  }
});

test("on a desktop the buttons share a line", { tag: DESKTOP_ONLY }, async ({ page }) => {
  await page.goto(BOTH()[0]!);
  const row = await boxes(page);
  expect(row.stuck).toBe(false);
  expect(row.last).toBe(true);
  expect(new Set(row.buttons.map((b) => b.top)).size).toBe(1);
  for (const b of row.buttons) expect(b.height).toBeGreaterThanOrEqual(TARGET);
});
