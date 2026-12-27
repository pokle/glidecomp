/**
 * Putting a replaced track back.
 *
 *  - The page the email about a replaced track links to (`/restore-track#key`,
 *    pages/RestoreTrackPage.tsx), for the pilot, with no sign-in. A local
 *    stack sends no email, so there is no key to open it with: the two calls
 *    it makes are answered here. The API behind them, from the upload through
 *    the email to the swap, is competition-api's test/track-restore.test.ts.
 *  - The organiser's rows on the pilot's page for the task
 *    (pages/TaskPilotPage.tsx), against the real API.
 */
import { gzipSync } from "node:zlib";
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

const KEY = "k".repeat(43);
const LINK = `${FRONTEND_URL}/restore-track#${KEY}`;

const flight = (takeoff: string) => ({
  flight_date: "2026-01-05",
  takeoff_at: `2026-01-05T${takeoff}:00Z`,
  landing_at: "2026-01-05T06:30:00Z",
  duration_seconds: 9000,
  fix_count: 4200,
  track_length_m: 81_234,
  max_altitude_m: 2310,
  header_pilot_name: null,
  header_glider_type: null,
});

/** What the look-up answers: a track filed without signing in, and Jane's before it. */
const PAGE = {
  pilot_name: "Jane Smith",
  comp_pilot_id: "jane",
  comp: { comp_id: "comp", name: "Corryong Cup", timezone: "Australia/Melbourne" },
  task: { task_id: "task", name: "Task 3", task_date: "2026-01-05" },
  on_file: {
    uploaded_at: "2026-01-05T09:00:00.000Z",
    uploaded_by_name: "anonymous submission",
    flight_summary: flight("01:15"),
    flight_read: true,
  },
  earlier: [
    {
      version_id: "vone",
      uploaded_at: "2026-01-05T07:04:00.000Z",
      uploaded_by_name: "Jane Smith",
      replaced_at: "2026-01-05T09:00:00.000Z",
      kept_until: "2026-02-04T09:00:00.000Z",
      flight_summary: flight("04:00"),
      flight_read: true,
    },
  ],
  closed: null,
};

/** Answer the look-up, and record each key that reached the API and how. */
async function answerLookUp(page: Page, status: number, body: unknown): Promise<string[]> {
  const keys: string[] = [];
  await page.route("**/api/comp/restore-track/look", async (route) => {
    keys.push((route.request().postDataJSON() as { key: string }).key);
    await route.fulfill({ status, json: body });
  });
  return keys;
}

test.describe("the link in the email", () => {
  test("shows both tracks, and restores the one the pilot chooses", async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    const keys = await answerLookUp(page, 200, PAGE);
    const restored: unknown[] = [];
    await page.route("**/api/comp/restore-track", async (route) => {
      restored.push(route.request().postDataJSON());
      await route.fulfill({ json: { success: true } });
    });

    await page.goto(LINK);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1, name: "Restore your track" })).toBeVisible();
    await expect(main.getByText("Jane Smith, Task 3 (Mon, 5 Jan 2026), Corryong Cup.")).toBeVisible();
    // What tells the two apart: who filed each, and the flight in it.
    await expect(main.getByText(/^Submitted without signing in, 5 Jan 2026, 20:00/)).toBeVisible();
    await expect(main.getByText(/^Submitted by Jane Smith, 5 Jan 2026, 18:04/)).toBeVisible();
    await expect(main.getByText("12:15", { exact: true })).toBeVisible();
    await expect(main.getByText("15:00", { exact: true })).toBeVisible();
    await expect(main.getByText(/Kept until 4 Feb 2026\.$/)).toBeVisible();
    await expectNoSidewaysScroll(page);

    // Looking is not restoring: mail scanners look.
    expect(restored).toEqual([]);
    expect(keys[0]).toBe(KEY);

    // The page is its link: a reload shows it again.
    await page.reload();
    const button = main.getByRole("button", { name: /^Restore this track/ });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    expect(box.height).toBeGreaterThanOrEqual(coarse ? 44 : 24);

    await button.focus();
    await page.keyboard.press("Enter");
    await expect(main.getByText("Track restored for Jane Smith")).toBeVisible();
    expect(restored).toEqual([{ key: KEY, version_id: "vone" }]);
    // Nothing is left to press twice, and the receipt has the focus.
    await expect(button).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.textContent)).toContain(
      "Track restored for Jane Smith"
    );
    const foot = page.getByRole("navigation", { name: "Next steps" });
    await expect(foot.getByRole("link", { name: "See the score card" })).toHaveAttribute(
      "href",
      /\/comp\/.*comp\/task\/.*task\/pilot\/.*jane$/
    );
    await expectNoSidewaysScroll(page);

    // The key is in no address that was asked for.
    expect(urls.filter((u) => new URL(u).href.split("#")[0].includes(KEY))).toEqual([]);
  });

  test("a refusal is said beside the button, and the page looks again", async ({ page }) => {
    const keys = await answerLookUp(page, 200, PAGE);
    await page.route("**/api/comp/restore-track", (route) =>
      route.fulfill({
        status: 409,
        json: {
          error: "The track on file changed while you were looking. Look again, then restore.",
          code: "track_changed",
        },
      })
    );
    await page.goto(LINK);
    await page.getByRole("button", { name: /^Restore this track/ }).click();
    await expect(page.locator("[data-action-error]")).toContainText("changed while you were looking");
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
    await expect.poll(() => keys.length).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("button", { name: /^Restore this track/ })).toBeVisible();
  });

  test("once submissions are closed it names the organiser, and offers no button", async ({ page }) => {
    await answerLookUp(page, 200, {
      ...PAGE,
      closed: {
        error: "Submissions are closed for this task.",
        code: "submissions_closed",
        organisers: [{ name: "Sam Organiser", email: "sam@test.local" }],
      },
    });
    await page.goto(LINK);
    const main = page.getByRole("main");
    await expect(main.getByText("Submissions are closed for this task.")).toBeVisible();
    await expect(main.getByRole("link", { name: "sam@test.local" })).toBeVisible();
    await expect(main.getByRole("heading", { name: "Earlier track" })).toBeVisible();
    await expect(main.getByText("restore the right one")).toHaveCount(0);
    await expect(main.getByRole("button", { name: /^Restore/ })).toHaveCount(0);
    // Nothing to choose, so the page ends in the way on.
    await expect(
      page.getByRole("navigation", { name: "Next steps" }).getByRole("link", { name: "See the score card" })
    ).toBeVisible();
  });

  test("a link that is cut short, or no longer works, says so", async ({ page }) => {
    await answerLookUp(page, 404, {
      error:
        "This link does not work. A link lasts 30 days, and ends sooner if an organiser " +
        "changes your track, status or email address. If the wrong track is on file, ask the organiser.",
      code: "link_unknown",
    });
    await page.goto(`${FRONTEND_URL}/restore-track`);
    await expect(page.getByText("This link is not complete.")).toBeVisible();
    await page.goto("about:blank");
    await page.goto(LINK);
    await expect(page.getByText("This link does not work.")).toBeVisible();
  });

  test("a dropped connection is not an answer: it offers to try again", async ({ page }) => {
    let up = false;
    await page.route("**/api/comp/restore-track/look", (route) =>
      up ? route.fulfill({ json: PAGE }) : route.abort()
    );
    await page.goto(LINK);
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible({ timeout: 20_000 });
    up = true;
    await again.click();
    await expect(page.getByRole("heading", { name: "On file now" })).toBeVisible();
  });
});

// ── The organiser ───────────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);

/** A short flight today. `n` makes the bytes, and the first fix, differ. */
function igc(n: number): Buffer {
  const [y, m, d] = today().split("-");
  const fixes = Array.from(
    { length: 6 },
    (_, i) => `B0${n}0${i}003600${i}00S14700${i}00EA0100001000`
  );
  return gzipSync(["AXCT001Test", `HFDTE${d}${m}${y.slice(2)}`, `LTRACK ${n}`, ...fixes, ""].join("\r\n"));
}

test.describe("the organiser's rows", () => {
  let admin: APIRequestContext;
  let compId: string;
  let taskId: string;
  let pilotId: string;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), "super admin dev-login").toBeTruthy();
    const created = async (path: string, data: unknown) => {
      const res = await admin.post(path, { data });
      expect(res.ok(), await res.text()).toBeTruthy();
      return (await res.json()) as Record<string, string>;
    };
    ({ comp_id: compId } = await created("/api/comp", {
      name: e2eCompName("restore track"),
      category: "hg",
      test: true,
      timezone: "UTC",
      pilot_classes: ["open"],
      default_pilot_class: "open",
    }));
    ({ task_id: taskId } = await created(`/api/comp/${compId}/task`, {
      name: "Task 1",
      task_date: today(),
      pilot_classes: ["open"],
      xctsk: {
        taskType: "CLASSIC",
        version: 1,
        earthModel: "WGS84",
        turnpoints: [
          { type: "SSS", radius: 400, waypoint: { name: "A", lat: -36, lon: 147, altSmoothed: 300 } },
          { type: "ESS", radius: 400, waypoint: { name: "B", lat: -36.2, lon: 147.2, altSmoothed: 300 } },
        ],
        sss: { type: "RACE", direction: "EXIT", timeGates: ["00:00:00Z"] },
        goal: { type: "CYLINDER" },
      },
    }));
    ({ comp_pilot_id: pilotId } = await created(`/api/comp/${compId}/pilot`, {
      registered_pilot_name: "Jane Smith",
      pilot_class: "open",
    }));
  });
  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  test("restore an earlier track, and the one it displaced after it", async ({ page }) => {
    const base = `/api/comp/${compId}/task/${taskId}/igc`;
    const onFile = async () => {
      const res = await admin.get(`${base}/${pilotId}/download`);
      return /LTRACK (\d)/.exec(await res.text())?.[1];
    };
    for (const n of [1, 2]) {
      const res = await admin.post(`${base}/${pilotId}`, { data: igc(n) });
      expect(res.ok(), await res.text()).toBeTruthy();
    }
    expect(await onFile()).toBe("2");

    const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
    if (token) {
      await page.context().addCookies([
        { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
      ]);
    }
    await page.goto(`${FRONTEND_URL}/comp/${compId}/task/${taskId}/pilot/${pilotId}/manage`);
    const rows = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: /^Restore the track submitted/ }) });
    const row = rows.getByRole("button");
    await expect(page.getByRole("heading", { name: "Earlier tracks" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Kept until");
    await expectNoSidewaysScroll(page);

    await row.click();
    await expect(page.getByText("Earlier track restored for Jane Smith")).toBeVisible();
    await expect.poll(onFile).toBe("1");
    // The one it displaced is in its place, so it can be undone the same way.
    await expect(rows).toHaveCount(1);
    await expect(row).toBeEnabled();
    await row.click();
    await expect.poll(onFile).toBe("2");
  });
});
