/**
 * The 3D replay's point popup (replay/point-popup.ts): a right-click on the
 * ground gives that point's coordinates, and an organiser gets "Add waypoint
 * to <the comp>" for the task's own competition, pre-filled and marked
 * `from=map` so Add goes on to the waypoints list
 * (analysis/map-add-waypoint.ts, docs/mapbox-interactions-spec.md).
 *
 * The abstract backdrop, the replay's default: no map underneath, so the
 * point comes from its grid through the bundle's projection, with no
 * elevation. Desktop only: a right-click is the desktop's gesture, and the
 * phone's long press is the 2D maps' own, covered in analysis-map.spec.ts.
 * Mutation-free: nothing is followed past the popup.
 */
import { execSync } from "node:child_process";
import { test, expect, DESKTOP_ONLY } from "./fixtures/test";
import { COORDS } from "./fixtures/long-press";
import { FRONTEND_URL } from "./fixtures/stack";
import { signInAsSuperAdmin } from "./fixtures/waypoints";
import { SAMPLE_COMP_NAME } from "../web/workers/competition-api/src/sample";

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

test("a right-click on the ground gives its coordinates, and the comp's Add waypoint", { tag: DESKTOP_ONLY }, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await signInAsSuperAdmin(page);
  await page.goto(`/replay?comp=${compId}&task=${taskId}`);
  // The legend fills once the scene is built and the frame loop runs.
  await expect(page.locator("#legend li").first()).toBeVisible({ timeout: 60_000 });

  const viewer = page.locator("#viewer");
  const box = (await viewer.boundingBox())!;
  // Below the middle: the camera looks down on the task, so this is ground.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6, { button: "right" });

  const popup = page.locator(".replay-point-popup");
  const text = popup.locator(".coord-copy-text");
  await expect(text).toHaveText(COORDS);
  // Corryong, not 0, 0: the grid really is turned back into WGS84.
  const [lat, lon] = (await text.textContent())!.split(", ").map(Number);
  expect(lat).toBeGreaterThan(-37.5);
  expect(lat).toBeLessThan(-35);
  expect(lon).toBeGreaterThan(146.5);
  expect(lon).toBeLessThan(149);
  await expect(popup.getByRole("link", { name: "Open in Google Maps (new tab)" })).toBeVisible();

  // The replay is the task's, and the super admin manages its comp.
  const add = popup.getByRole("link", { name: `Add waypoint to ${SAMPLE_COMP_NAME}`, exact: true });
  await expect(add).toBeVisible({ timeout: 15_000 });
  const href = new URL((await add.getAttribute("href"))!, FRONTEND_URL);
  expect(href.pathname).toMatch(new RegExp(`-${compId}/waypoints/new$`));
  expect(href.searchParams.get("at")).toBe(`${lat.toFixed(6)}, ${lon.toFixed(6)}`);
  expect(href.searchParams.get("from")).toBe("map");

  // Escape puts it away, and the right-click was not a pick: nobody followed.
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(page.locator("#callout")).toBeHidden();
  expect(errors, "page errors in the replay").toEqual([]);
});
