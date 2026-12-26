/**
 * The organiser guide's links into the app (`/organise/…`,
 * src/react/pages/OrganiserPlacePage.tsx): the guide is prerendered and does
 * not know which competition the reader means, so the app asks, and asks for
 * the task where the page belongs to one.
 *
 * What this pins: a signed-out reader is asked to sign in and comes back to
 * the same address; a question with one answer is not asked, and Back is then
 * the guide; today's task is first; and each step is a page Back returns to.
 *
 * Its own organiser, who manages only the competitions made here.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { e2eCompName, FRONTEND_URL } from "./fixtures/stack";

const ORGANISER = { name: "Guide Organiser", email: "organiser-places@test.local" };
const NEWCOMER = { name: "Guide Newcomer", email: "organiser-places-none@test.local" };

let api: APIRequestContext;
const made: string[] = [];

const today = () => new Date().toISOString().slice(0, 10);

async function makeComp(name: string): Promise<string> {
  const res = await api.post("/api/comp", {
    data: { name: e2eCompName(name), category: "hg", pilot_classes: ["open"], test: true },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { comp_id } = (await res.json()) as { comp_id: string };
  made.push(comp_id);
  // The day is the competition's own, so the test's "today" must be too.
  const zone = await api.patch(`/api/comp/${comp_id}`, { data: { timezone: "UTC" } });
  expect(zone.ok(), await zone.text()).toBe(true);
  return comp_id;
}

async function makeTask(compId: string, name: string, task_date: string): Promise<void> {
  const res = await api.post(`/api/comp/${compId}/task`, {
    data: { name, task_date, pilot_classes: ["open"] },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function signIn(page: Page, user: { name: string; email: string }): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: user });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

const h1 = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

test.beforeEach(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await api.post("/api/auth/dev-login", { data: ORGANISER });
  expect(login.ok(), await login.text()).toBe(true);
});

test.afterEach(async () => {
  for (const id of made.splice(0)) await api.delete(`/api/comp/${id}`);
  await api.dispose();
});

test("a signed-out reader signs in and comes back to the same link", async ({ page }) => {
  await page.goto("/organisers/set-up");
  await page.getByRole("link", { name: "competition → Settings → Access" }).first().click();
  await expect(page).toHaveURL(/\/organise\/settings\/access$/);
  await expect(h1(page, "Choose a competition")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("main")).toContainText(
    "To open competition → Settings → Access, choose the competition."
  );
  await page.getByRole("button", { name: "Sign in to choose a competition" }).click();
  await expect(page).toHaveURL(/\/signin\?/);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/organise/settings/access");
});

test("with one competition and one task there is nothing to ask, and Back is the guide", async ({
  page,
}) => {
  const comp = await makeComp("Guide One");
  await signIn(page, ORGANISER);

  await page.goto("/organisers/set-up");
  await page.getByRole("link", { name: "competition → Settings → Access" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/comp/[^/]*${comp}[^/]*/settings/access$`), {
    timeout: 20_000,
  });
  await expect(h1(page, "Access")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/organisers\/set-up$/);

  // A page of a task, where the competition has none yet: the way to make one.
  await page.goto("/organise/task/route");
  await expect(page.getByRole("main")).toContainText("has no tasks yet.", { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "New task" })).toHaveAttribute(
    "href",
    new RegExp(`${comp}.*/task/new$`)
  );

  await makeTask(comp, "Only task", today());
  await page.goto("/organisers/tasks");
  await page.getByRole("link", { name: "task → Edit route" }).first().click();
  await expect(page).toHaveURL(/\/task\/only-task-[a-z]+\/route$/, { timeout: 20_000 });
  await expect(h1(page, "Route")).toBeVisible();
});

test("asks for the competition, then the task with today's first, and Back undoes each", async ({
  page,
}) => {
  const first = await makeComp("Guide First");
  const second = await makeComp("Guide Second");
  await makeTask(second, "Task before", "2026-01-05");
  await makeTask(second, "Task now", today());
  await makeTask(second, "Task after", "2099-01-05");
  await signIn(page, ORGANISER);

  await page.goto("/organise/task/pilots");
  await expect(h1(page, "Choose a competition")).toBeVisible({ timeout: 20_000 });
  const main = page.getByRole("main");
  // By their links: the bar's hidden trail has list items of its own.
  await expect(main.locator('a[href*="?comp="]')).toHaveCount(2, { timeout: 20_000 });
  await expect(main).toContainText("choose the competition, then the task.");
  await expectNoSidewaysScroll(page);
  await main.locator(`a[href*="comp=${second}"]`).click();

  await expect(h1(page, "Choose a task")).toBeVisible();
  const rows = main.locator('a[href$="#manage-pilots"]');
  await expect(rows).toHaveCount(3, { timeout: 20_000 });
  await expect(rows.nth(0)).toContainText("Task now");
  await expect(rows.nth(0)).toContainText("Today");
  await expect(rows.nth(1)).toContainText("Task after");
  await expect(rows.nth(2)).toContainText("Task before");
  await expect(main.getByText("Today")).toHaveCount(1);
  await expectNoSidewaysScroll(page);

  // The section the link is about, not the top of a long page.
  await rows.nth(0).click();
  await expect(page).toHaveURL(/\/task\/task-now-[a-z]+#manage-pilots$/);
  await expect(
    page.getByRole("heading", { name: "Manage pilots & tracks", exact: true })
  ).toBeInViewport({ timeout: 20_000 });

  await page.goBack();
  await expect(h1(page, "Choose a task")).toBeVisible();
  await page.goBack();
  await expect(h1(page, "Choose a competition")).toBeVisible();

  // The other competition has a page of its own to open, with no task asked.
  await page.goto("/organise/pilots");
  await main.locator(`a[href*="${first}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${first}[^/]*/pilots$`), { timeout: 20_000 });
});

test("says so to a reader who manages none, and an unknown address is a dead link", async ({
  page,
}) => {
  await signIn(page, NEWCOMER);
  await page.goto("/organise/pilots");
  await expect(page.getByRole("main")).toContainText("You do not manage any competitions.", {
    timeout: 20_000,
  });
  await expect(page.getByRole("main").getByRole("link", { name: "Start one" })).toHaveAttribute(
    "href",
    "/comp/new"
  );
  await page.goto("/organise/nonsense");
  await expect(h1(page, "Page not found")).toBeVisible({ timeout: 20_000 });
});
