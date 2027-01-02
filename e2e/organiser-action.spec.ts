/**
 * The bar's main button for an organiser (interaction guide 5.4): the next
 * thing to set up, where a pilot has "Submit your track". Which one, in which
 * state, is unit-tested in src/react/comp/organiser-action.test.ts. This
 * walks one new competition through its states and holds what only a browser
 * shows: the button is there and goes where it says, it is not in ⋯ as well,
 * the title keeps some room beside it on a phone, and focus is not lost when
 * a button goes.
 *
 * A fresh competition for each test, deleted afterwards (see the
 * state-hygiene notes in e2e/fixtures/stack.ts).
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { createScoredComp, readScore } from "./fixtures/scored-comp";
import { FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

const TODAY = new Date().toISOString().slice(0, 10);

const WAYPOINTS = [
  { code: "ELLIOT", name: "Mt Elliot", latitude: -36.185737, longitude: 147.976667, altitude: 900, radius: 400 },
  { code: "KANGCK", name: "Kangaroo Ck", latitude: -36.27, longitude: 147.9, altitude: 400, radius: 400 },
];

const ROUTE = {
  taskType: "CLASSIC",
  version: 1,
  turnpoints: WAYPOINTS.map((w, i) => ({
    ...(i === 0 ? { type: "TAKEOFF" } : {}),
    radius: 400,
    waypoint: { name: w.code, lat: w.latitude, lon: w.longitude, altSmoothed: w.altitude },
  })),
};

let admin: APIRequestContext;
let compId: string;

test.beforeEach(async ({ playwright, page }) => {
  admin = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  expect((await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN })).ok()).toBe(true);
  const res = await admin.post("/api/comp", {
    data: { name: e2eCompName("organiser action"), category: "hg", pilot_classes: ["open"], test: true },
  });
  expect(res.ok(), await res.text()).toBe(true);
  compId = ((await res.json()) as { comp_id: string }).comp_id;

  const login = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  expect(login.ok()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
});

test.afterEach(async () => {
  if (compId) await admin.delete(`/api/comp/${compId}`);
  await admin.dispose();
});

const bar = (page: Page) => page.locator("main header");

/** The bar's one filled button, by its accessible name. */
async function expectMain(page: Page, name: string, href: RegExp) {
  const link = bar(page).getByRole("link", { name, exact: true });
  await expect(link).toBeVisible({ timeout: 20_000 });
  await expect(link).toHaveAttribute("href", href);
  await expect(bar(page).locator(".bg-primary")).toHaveCount(1);
  // The title is not squeezed out by it.
  const title = await bar(page).locator("h1").evaluate((h) => h.clientWidth);
  expect(title, `the title beside "${name}"`).toBeGreaterThan(30);
  // One way to do a thing: it is not a row of ⋯ as well.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name, exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
}

async function write(method: "put" | "post" | "patch", url: string, data: unknown) {
  const res = await admin[method](url, { data });
  expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBe(true);
  return (await res.json()) as Record<string, string>;
}

test("the competition page's button is the next thing to set up", async ({ page }) => {
  test.setTimeout(90_000);
  const open = () => page.goto(`/comp/${compId}`);

  await open();
  await expectMain(page, "Add waypoints", /\/waypoints$/);
  // A new task is still the bar's +.
  await expect(bar(page).getByRole("link", { name: "New task" })).toBeVisible();

  await write("put", `/api/comp/${compId}/waypoints`, { waypoints: WAYPOINTS });
  await open();
  await expectMain(page, "Add pilots", /\/pilots$/);

  await write("post", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Olive Organised",
    pilot_class: "open",
  });
  await open();
  // In the + 's place, not beside it: once in the bar.
  await expectMain(page, "New task", /\/task\/new$/);
  await expect(bar(page).getByRole("link", { name: "New task" })).toHaveCount(1);

  const { task_id: taskId } = await write("post", `/api/comp/${compId}/task`, {
    name: "Day 1",
    task_date: TODAY,
    pilot_classes: ["open"],
  });
  await open();
  await expectMain(page, "Set route for Day 1", /\/task\/day-1-[^/]+\/route$/);

  await write("patch", `/api/comp/${compId}/task/${taskId}`, { xctsk: ROUTE });
  await open();
  await expectMain(page, "Make public", /\/settings\/access$/);

  // Putting the guide away stops its steps here too, at once.
  await page.getByRole("button", { name: "Hide guide" }).click();
  await expectMain(page, "Settings", /\/settings$/);
});

test("hiding a card from the keyboard moves focus to the page's heading", async ({ page }) => {
  // Closed, with a route and the setup not finished: both cards are up.
  await write("post", `/api/comp/${compId}/task`, {
    name: "Day 1",
    task_date: "2026-01-10",
    pilot_classes: ["open"],
    xctsk: ROUTE,
  });
  await write("patch", `/api/comp/${compId}`, { close_date: "2026-02-01" });
  await page.goto(`/comp/${compId}`);
  const heading = bar(page).getByRole("heading", { level: 1 });

  const cards = [
    { title: "Set up your competition", button: "Hide guide", key: "Enter" },
    { title: "Keep a record of the results", button: "Hide", key: "Space" },
  ];
  for (const { title, button, key } of cards) {
    const card = page.getByRole("region", { name: title });
    const hide = card.getByRole("button", { name: button, exact: true });
    await expect(hide).toBeVisible({ timeout: 20_000 });
    await hide.focus();
    await page.keyboard.press(key);
    await expect(card).toHaveCount(0);
    await expect(heading).toBeFocused();
  }
});

test("the task page's button is the route, then the task's settings", async ({ page }) => {
  // A practice day, which need not have a route, asks for one all the same.
  const { task_id: taskId } = await write("post", `/api/comp/${compId}/task`, {
    name: "Practice",
    task_date: TODAY,
    pilot_classes: ["open"],
    practice: true,
  });
  await page.goto(`/comp/${compId}/task/${taskId}`);
  await expectMain(page, "Set route", /\/route$/);
  const foot = page.getByRole("navigation", { name: "Next steps" });
  await expect(foot.getByRole("link")).toHaveText(["Set route", "Submit your track", "Scores"]);
  // Submitting for a pilot is still here: in ⋯, and at the foot.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Submit your track" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Task settings" })).toBeVisible();
  await page.keyboard.press("Escape");

  await bar(page).getByRole("link", { name: "Set route" }).click();
  await expect(page).toHaveURL(/\/route$/);

  await write("patch", `/api/comp/${compId}/task/${taskId}`, { xctsk: ROUTE });
  await page.goto(`/comp/${compId}/task/${taskId}`);
  await expectMain(page, "Task settings", /\/task\/[^/]+\/settings$/);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit route" })).toBeVisible();
});

test("the task page does not show an organiser Submit while it finds out who they are", async ({
  page,
}) => {
  const { task_id: taskId } = await write("post", `/api/comp/${compId}/task`, {
    name: "Slow",
    task_date: TODAY,
    pilot_classes: ["open"],
  });
  // The task answers and the competition, which says who is reading, waits.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/api/comp/${compId}`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/comp/${compId}/task/${taskId}`);
  await expect(bar(page).getByRole("heading", { level: 1 })).toHaveText("Slow");
  await expect(bar(page).locator(".bg-primary")).toHaveCount(0);
  answer();
  await expect(bar(page).getByRole("link", { name: "Set route" })).toBeVisible();
});

test("an empty roster's button lists the ways to add pilots", async ({ page }) => {
  await page.goto(`/comp/${compId}/pilots`);
  const button = bar(page).getByRole("button", { name: "Add pilots" });
  await button.click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Import CSV…",
    "Copy from another competition…",
    "Add pilot",
  ]);
  await page.keyboard.press("Escape");
  // Nowhere else in the bar: not as a +, and not in ⋯.
  await expect(bar(page).getByRole("link", { name: "Add pilot", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Fill from CIVL…" })).toBeVisible();
  for (const name of ["Import CSV…", "Copy from another competition…", "Add pilot"]) {
    await expect(page.getByRole("menuitem", { name, exact: true })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await button.click();
  await page.getByRole("menuitem", { name: "Import CSV…" }).click();
  await expect(page).toHaveURL(/\/pilots\/import$/);

  await write("post", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Olive Organised",
    pilot_class: "open",
  });
  await page.goto(`/comp/${compId}/pilots`);
  await expect(bar(page).getByRole("link", { name: "Add pilot", exact: true })).toBeVisible();
  await expect(button).toHaveCount(0);
});

test("with no waypoints the button is Upload, and Save once there is something to save", async ({
  page,
}) => {
  await page.goto(`/comp/${compId}/waypoints`);
  const upload = bar(page).getByRole("button", { name: "Upload file" });
  const save = bar(page).getByRole("button", { name: "Save", exact: true });
  await expect(upload).toBeVisible({ timeout: 20_000 });
  await expect(save).toHaveCount(0);

  const chooser = page.waitForEvent("filechooser");
  await upload.click();
  await (await chooser).setFiles({
    name: "two.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Latitude,Longitude,Description,Altitude\n" +
        WAYPOINTS.map((w) => `${w.code},${w.latitude},${w.longitude},${w.name},${w.altitude}`).join("\n")
    ),
  });
  await expect(save).toBeEnabled();
  await expect(upload).toHaveCount(0);
  // The button that was pressed has gone; the keyboard is not left nowhere.
  await expect(bar(page).getByRole("heading", { level: 1 })).toBeFocused();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Upload file" }).waitFor();
  await page.keyboard.press("Escape");

  await save.click();
  await expect(page.getByText("Saved 2 waypoints")).toBeVisible();
  await expect(save).toBeDisabled();
});

test("a score card's button opens the pilot's page until the competition closes, and then the record is kept", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const scored = await createScoredComp(admin, "organiser action scored");
  try {
    await readScore(admin, scored);
    const pilot = [...scored.pilotIds.values()][0]!;
    const card = `/comp/${scored.compId}/task/${scored.taskId}/pilot/${pilot}`;
    await page.goto(card);
    const manage = bar(page).getByRole("link", { name: "Manage pilot" });
    await expect(manage).toHaveText("Manage");

    // A pilot has no such button.
    const visitor = await browser.newContext({ baseURL: FRONTEND_URL });
    const theirs = await visitor.newPage();
    await theirs.goto(card);
    await expect(theirs.getByRole("navigation", { name: "Next steps" })).toBeVisible();
    await expect(theirs.getByRole("link", { name: "Manage pilot" })).toHaveCount(0);
    await visitor.close();

    await manage.click();
    await expect(page).toHaveURL(/\/pilot\/[^/]+\/manage$/);

    await write("patch", `/api/comp/${scored.compId}`, { close_date: "2026-02-01" });
    await page.goto(card);
    await expect(page.getByRole("navigation", { name: "Next steps" })).toBeVisible();
    await expect(manage).toHaveCount(0);

    // With the setup done, the record is what is left.
    await write("put", `/api/comp/${scored.compId}/waypoints`, { waypoints: WAYPOINTS });
    await page.goto(`/comp/${scored.compId}`);
    await expectMain(page, "Download the results record (PDF)", /\/scores\.pdf$/);
    const download = page.waitForEvent("download");
    await bar(page).getByRole("link", { name: "Download the results record (PDF)" }).click();
    await (await download).cancel();
    // It stays for this visit, with the card's step checked, and is over on
    // the next.
    await expect(bar(page).getByRole("link", { name: "Download the results record (PDF)" })).toBeVisible();
    await expect(page.getByText("2 of 2 steps")).toBeVisible();
    await page.goto(`/comp/${scored.compId}`);
    await expectMain(page, "Settings", /\/settings$/);
  } finally {
    await admin.delete(`/api/comp/${scored.compId}`);
  }
});
