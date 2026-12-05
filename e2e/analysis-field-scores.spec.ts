/**
 * The analysis page's whole-field view shows a competition task's PUBLISHED
 * scores (web/frontend/src/analysis/field-scores.ts). It does not score the
 * field in the browser: until 2026-12 it did, and that run could disagree
 * with the scores page (a task's own GAP parameters, classes, penalties,
 * manual flights, withheld tracks).
 *
 * What this spec pins:
 * - on a GAP task and on an open-distance task, every pilot's rank and total
 *   in the table are the score endpoint's, and a pilot scored without a track
 *   here keeps their row and has no tick for the map;
 * - a score fetch that fails after its retries says so, ranks nobody, and
 *   "Try again" fetches the scores; a local score never stands in for it;
 * - a task the server says has no scores says that;
 * - nothing on the page changes scoring settings any more: the "what-if"
 *   dialog, its row in ⋯ and its button over the table are gone.
 *
 * Mutation-free: it reads the seeded sample comps (seeded here if the store
 * is cold), as analysis-bar.spec.ts does. Desktop only: the table is the same
 * markup at every width, and analysis-bar.spec.ts holds the phone layout.
 */
import { execSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures/test";
import { FRONTEND_URL, SUPER_ADMIN } from "./fixtures/stack";
import { installMapbox } from "./fixtures/mapbox";
import { SAMPLE_COMP_NAME } from "../web/workers/competition-api/src/sample";

interface ScoreEntry {
  comp_pilot_id: string;
  pilot_name: string;
  rank: number;
  total_score: number;
}
interface ScoreBody {
  scoring_format: "gap" | "open_distance";
  class_scores: Array<{ pilot_class: string; pilots: ScoreEntry[] }>;
}
interface Fixture {
  compId: string;
  taskId: string;
  scores: ScoreBody;
  /** The pilots who have a track on the task. */
  withTrack: Set<string>;
}

const OPEN_DISTANCE_COMP = "Big Chip";

let gap: Fixture;
let openDistance: Fixture;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  // The open-distance sample is a hidden comp: only an admin's list names it.
  const api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await api.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();

  const list = async () => {
    const res = await api.get("/api/comp");
    return res.ok() ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps : [];
  };
  const fixture = async (compName: string, slug: string, pickTask: (names: string[]) => number): Promise<Fixture> => {
    let comp = (await list()).find((c) => c.name === compName);
    if (!comp) {
      execSync(`bun run seed ${slug}`, { stdio: "inherit", timeout: 240_000 });
      comp = (await list()).find((c) => c.name === compName);
    }
    expect(comp, `the seeded comp "${compName}"`).toBeDefined();
    const compId = comp!.comp_id;
    const detail = (await (await api.get(`/api/comp/${compId}`)).json()) as {
      tasks: Array<{ task_id: string; name: string }>;
    };
    const taskId = detail.tasks[pickTask(detail.tasks.map((t) => t.name))].task_id;
    const scoreRes = await api.get(`/api/comp/${compId}/task/${taskId}/score`);
    expect(scoreRes.ok(), `the score endpoint answered ${scoreRes.status()}`).toBeTruthy();
    const { tracks } = (await (await api.get(`/api/comp/${compId}/task/${taskId}/igc`)).json()) as {
      tracks: Array<{ comp_pilot_id: string }>;
    };
    return {
      compId,
      taskId,
      scores: (await scoreRes.json()) as ScoreBody,
      withTrack: new Set(tracks.map((t) => t.comp_pilot_id)),
    };
  };

  // The floater class's first task: a small field, and most of its published
  // pilots have no track, so the trackless row is exercised too.
  gap = await fixture(SAMPLE_COMP_NAME, "corryong-cup-2026", (names) =>
    Math.max(0, names.findIndex((n) => /floater/i.test(n))),
  );
  openDistance = await fixture(OPEN_DISTANCE_COMP, "big-chip", () => 0);
  await api.dispose();
});

const table = (page: Page) => page.locator("#comp-score-panel-content");

async function openField(page: Page, f: Fixture): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok(), `dev-login failed: ${login.status()}`).toBeTruthy();
  await page.goto(`/analysis?compId=${f.compId}&taskId=${f.taskId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All tracks", { timeout: 60_000 });
  const sidebar = page.locator("#waypoint-sidebar");
  if ((await sidebar.getAttribute("aria-hidden")) !== "false") {
    await page.locator("#analysis-toggle").click();
  }
  await expect(sidebar).toHaveAttribute("aria-hidden", "false");
}

/** A printed figure as a number: "1,000.0" and "108.19 km" alike. */
const figure = (text: string | null): number => parseFloat((text ?? "").replace(/,/g, ""));

async function expectPublishedRows(page: Page, f: Fixture): Promise<void> {
  const entries = f.scores.class_scores.flatMap((c) => c.pilots);
  expect(entries.length, "the task has published results").toBeGreaterThan(0);
  await expect(table(page).locator("tr[data-pilot-id]")).toHaveCount(entries.length, { timeout: 90_000 });

  for (const entry of entries) {
    const row = table(page).locator(`tr[data-pilot-id="${entry.comp_pilot_id}"]`);
    const cells = row.locator("td");
    await expect(cells.nth(1), `${entry.pilot_name}'s rank`).toHaveText(String(entry.rank));
    await expect(cells.nth(2)).toContainText(entry.pilot_name);
    const shown = figure(await cells.nth(f.scores.scoring_format === "gap" ? -1 : 3).textContent());
    if (f.scores.scoring_format === "gap") {
      expect(shown, `${entry.pilot_name}'s total`).toBe(Math.round(entry.total_score * 10) / 10);
    } else {
      // Open distance scores metres; the table prints the reader's unit (km).
      expect(Math.abs(shown - entry.total_score / 1000), `${entry.pilot_name}'s distance`).toBeLessThan(0.02);
    }
    // A tick shows a track on the map. No track here, no tick.
    await expect(row.locator(".comp-pilot-cb")).toHaveCount(f.withTrack.has(entry.comp_pilot_id) ? 1 : 0);
  }
}

test("a GAP task's field shows the ranks and totals of its published scores", async ({ page, context }) => {
  await installMapbox(context);
  await openField(page, gap);
  await expectPublishedRows(page, gap);
  expect(
    gap.scores.class_scores.flatMap((c) => c.pilots).some((p) => !gap.withTrack.has(p.comp_pilot_id)),
    "the fixture task has a pilot scored without a track",
  ).toBe(true);

  // A pilot's name is the way to the page that explains their score.
  const first = gap.scores.class_scores[0].pilots[0];
  await expect(
    table(page).locator(`tr[data-pilot-id="${first.comp_pilot_id}"] a`),
  ).toHaveAttribute("href", new RegExp(`/task/[^/]*${gap.taskId}/pilot/[^/]*${first.comp_pilot_id}$`));

  // Nothing re-scores the task: the what-if dialog and both ways into it are gone.
  await expect(page.locator("#competition-settings-dialog")).toHaveCount(0);
  await expect(page.locator("#menu-competition-settings")).toHaveCount(0);
  await expect(table(page).getByRole("button", { name: /scoring config/i })).toHaveCount(0);
});

test("an open-distance task's field shows the ranks and distances of its published scores", async ({ page, context }) => {
  await installMapbox(context);
  await openField(page, openDistance);
  expect(openDistance.scores.scoring_format).toBe("open_distance");
  await expectPublishedRows(page, openDistance);
});

test("a score fetch that fails says so, ranks nobody, and can be tried again", async ({ page, context }) => {
  await installMapbox(context);
  let asked = 0;
  await page.route("**/api/comp/*/task/*/score", async (route) => {
    asked++;
    await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
  });
  await openField(page, gap);

  const alert = table(page).getByRole("alert");
  await expect(alert).toContainText("The published scores could not be loaded.", { timeout: 90_000 });
  expect(asked, "a 5xx is asked again before it is believed").toBe(3);
  // Every pilot with a track is listed, and none has a rank or a total.
  await expect(table(page).locator(".comp-pilot-cb")).toHaveCount(gap.withTrack.size);
  await expect(table(page).locator("tr[data-pilot-id]")).toHaveCount(0);
  for (const rank of await table(page).locator("tbody tr td:nth-child(2)").allTextContents()) {
    expect(rank.trim()).toBe("—No published result"); // the dash, and its text for a screen reader
  }

  await page.unroute("**/api/comp/*/task/*/score");
  await alert.getByRole("button", { name: "Try again" }).click();
  await expectPublishedRows(page, gap);
  await expect(table(page).getByRole("alert")).toHaveCount(0);
});

test("a task the server says has no scores says that", async ({ page, context }) => {
  await installMapbox(context);
  let asked = 0;
  await page.route("**/api/comp/*/task/*/score", async (route) => {
    asked++;
    await route.fulfill({ status: 422, contentType: "application/json", body: '{"error":"Task has no route"}' });
  });
  await openField(page, gap);

  await expect(table(page).getByRole("status")).toHaveText("This task has no published scores.", {
    timeout: 90_000,
  });
  expect(asked, "a 4xx is an answer, and is not asked again").toBe(1);
  await expect(table(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(table(page).locator("tr[data-pilot-id]")).toHaveCount(0);
});
