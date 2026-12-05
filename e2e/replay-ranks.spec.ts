/**
 * The 3D replay's ranks and results are the task's published scores
 * (web/frontend/src/replay/published-scores.ts), never a scoring pass of the
 * replay's own.
 *
 * What this spec pins:
 * - the legend's rank chips and results are the score endpoint's, for a task
 *   named in the URL and for the sample, which names its task in a response
 *   header;
 * - the replay loads cleanly when the scores arrive AFTER the tracks. The
 *   first version awaited the scores once the viewer's frame loop was already
 *   running, so a frame ran against variables the page had not declared yet
 *   ("Cannot access … before initialization"). It only showed where the
 *   scores were slower than the bundle, which is a cold CI stack and never a
 *   warm laptop. Hence the delay each test puts on the score response.
 *
 * Mutation-free: it reads the seeded sample comp (seeded here if the store is
 * cold), as replay-bar.spec.ts does.
 */
import { execSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL } from "./fixtures/stack";
import { SAMPLE_COMP_NAME } from "../web/workers/competition-api/src/sample";

interface PublishedPilot {
  rank: number;
  pilot_name: string;
  total_score: number;
}

let compId: string;
let taskId: string;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const list = async () => {
    const res = await api.get("/api/comp");
    return res.ok() ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps : [];
  };
  let comp = (await list()).find((c) => c.name === SAMPLE_COMP_NAME);
  if (!comp) {
    execSync("bun run seed corryong-cup-2026", { stdio: "inherit", timeout: 240_000 });
    comp = (await list()).find((c) => c.name === SAMPLE_COMP_NAME);
  }
  expect(comp, "the seeded sample comp").toBeDefined();
  compId = comp!.comp_id;
  const detail = (await (await api.get(`/api/comp/${compId}`)).json()) as {
    tasks: Array<{ task_id: string }>;
  };
  taskId = detail.tasks[0].task_id;
  await api.dispose();
});

/** A task's published pilots, best first. */
async function publishedPilots(page: Page, comp: string, task: string): Promise<PublishedPilot[]> {
  const res = await page.request.get(`/api/comp/${comp}/task/${task}/score`);
  const scores = (await res.json()) as { class_scores: Array<{ pilots: PublishedPilot[] }> };
  return scores.class_scores.flatMap((c) => c.pilots).sort((a, b) => a.rank - b.rank);
}

/** Hold every score response back until well after the tracks have loaded. */
async function delayScores(page: Page): Promise<void> {
  await page.route("**/api/comp/*/task/*/score", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
}

/** The legend's rows as `[rank chip, name, result]`. */
async function legendRows(page: Page): Promise<string[][]> {
  return page.locator("#legend li").evaluateAll((rows) =>
    rows.map((li) => [
      li.querySelector(".swatch")?.textContent?.trim() ?? "",
      li.querySelector(".name")?.textContent?.trim() ?? "",
      li.querySelector(".result")?.textContent?.trim() ?? "",
    ]),
  );
}

async function expectPublishedRanks(page: Page, published: PublishedPilot[]): Promise<void> {
  await expect(page.locator("#legend li").first()).toBeVisible({ timeout: 60_000 });
  const rows = await legendRows(page);
  // The winner leads the legend, with the published points.
  expect(published.length, "the task has published scores").toBeGreaterThan(3);
  const winner = published[0];
  expect(rows[0]).toEqual(["1", winner.pilot_name, String(Math.round(winner.total_score))]);
  // The original fault: every pilot wore the same rank.
  const ranks = new Set(rows.map((r) => r[0]).filter(Boolean));
  expect(ranks.size, "pilots must not all share one rank").toBeGreaterThan(3);
  // Every chip is a published rank for that pilot's name.
  for (const [rank, name] of rows.filter((r) => r[0])) {
    expect(
      published.some((p) => p.pilot_name === name && String(p.rank) === rank),
      `${name} is published at rank ${rank}`,
    ).toBe(true);
  }
}

test.describe("the 3D replay's ranks", () => {
  test.beforeEach(() => test.setTimeout(180_000));

  test("a task's replay shows the published ranks when the scores arrive after the tracks", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await delayScores(page);

    await page.goto(`/replay?comp=${compId}&task=${taskId}`);
    await expectPublishedRanks(page, await publishedPilots(page, compId, taskId));
    // A few frames, so a frame that ran too early has had its chance to throw.
    await page.waitForTimeout(500);
    expect(errors, "page errors while the replay loaded").toEqual([]);
  });

  test("the sample replay finds its task and shows the published ranks", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await delayScores(page);

    const bundle = page.waitForResponse((res) => res.url().endsWith("/api/comp/sample-3dvis"));
    await page.goto("/replay");
    // The sample's URL holds no ids: the bundle's response names its task.
    const [sampleComp, sampleTask] = ((await bundle).headers()["x-replay-task"] ?? "").split("/");
    expect(sampleComp, "the sample names its competition").toBe(compId);
    expect(sampleTask, "the sample names its task").toBeTruthy();
    await expectPublishedRanks(page, await publishedPilots(page, sampleComp, sampleTask));
    await page.waitForTimeout(500);
    expect(errors, "page errors while the replay loaded").toEqual([]);
  });
});
