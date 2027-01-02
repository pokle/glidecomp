/**
 * Submit track on the TASK page is a link to the /submit page, not a dialog
 * (#820, the overlays rule in docs/interaction-guide.md).
 *
 * What this holds, on a phone and on a desktop:
 *  - the task page's "Submit your track" — the bar's labelled button, after
 *    ⋯ (it was the first row of ⋯ from #863 until 2026-11-28) — goes to
 *    `/submit?comp=…&task=…`, and that page names the task;
 *  - a reload keeps the form on the same task, because the task is in the URL
 *    and not handed over in memory;
 *  - the browser's Back returns to the task page;
 *  - a hidden competition's share key rides in `?comp=`, so its organiser
 *    lands on a form that still resolves the comp, with the on-behalf picker
 *    the dialog used to offer them.
 *
 * Fresh competitions, created as the super admin and deleted afterwards (see
 * the state-hygiene notes in e2e/fixtures/stack.ts).
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { gzipSync } from "node:zlib";
import { E2E_ORGANISER, FRONTEND_URL, SUPER_ADMIN, e2eCompName } from "./fixtures/stack";

const BASE_URL = FRONTEND_URL;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function devLogin(page: Page): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
  if (!res.ok()) throw new Error(`Dev login failed: ${res.status()}`);
  const token = res.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
}

interface Fixture {
  compId: string;
  compName: string;
  taskId: string;
}

/** A competition with one task flying today and one registered pilot. */
async function createComp(
  admin: APIRequestContext,
  label: string,
  hidden: boolean
): Promise<Fixture> {
  const compName = e2eCompName(label);
  const compRes = await admin.post("/api/comp", {
    data: { name: compName, category: "hg", pilot_classes: ["open"], test: hidden },
  });
  expect(compRes.ok(), await compRes.text()).toBeTruthy();
  const { comp_id: compId } = (await compRes.json()) as { comp_id: string };

  // A real organiser, so the super admin is not the comp's only admin.
  const adminsRes = await admin.patch(`/api/comp/${compId}`, {
    data: { admin_emails: [E2E_ORGANISER.email] },
  });
  expect(adminsRes.ok(), "set organiser").toBeTruthy();

  const taskRes = await admin.post(`/api/comp/${compId}/task`, {
    data: { name: "Linked Task", task_date: today(), pilot_classes: ["open"] },
  });
  expect(taskRes.ok(), await taskRes.text()).toBeTruthy();
  const { task_id: taskId } = (await taskRes.json()) as { task_id: string };

  const pilotRes = await admin.post(`/api/comp/${compId}/pilot`, {
    data: {
      registered_pilot_name: "Linda Link",
      pilot_class: "open",
      registered_pilot_civl_id: "e2e-8201",
    },
  });
  expect(pilotRes.ok(), await pilotRes.text()).toBeTruthy();

  return { compId, compName, taskId };
}

let admin: APIRequestContext;
let open: Fixture;
let hidden: Fixture;
let shareKey: string;

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext({ baseURL: BASE_URL });
  // Mint the organiser account (dev-login upserts), then take the super-admin
  // session back for the setup.
  expect((await admin.post("/api/auth/dev-login", { data: E2E_ORGANISER })).ok()).toBeTruthy();
  expect((await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN })).ok()).toBeTruthy();
  open = await createComp(admin, "submit link", false);
  hidden = await createComp(admin, "submit link hidden", true);
  const res = await admin.get(`/api/comp/${hidden.compId}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  const { share_key } = (await res.json()) as { share_key: string | null };
  expect(share_key).toMatch(/^[a-z0-9]{12}$/);
  shareKey = share_key!;
});

test.afterAll(async () => {
  for (const f of [open, hidden]) {
    if (f?.compId) await admin.delete(`/api/comp/${f.compId}`);
  }
  await admin.dispose();
});

/**
 * The task step, collapsed to the one line that names the linked task (and
 * its class, which the task's title does not).
 */
/** "Submit your track": the bar's labelled button, a real link. */
function submitLink(page: Page) {
  return page.locator("header").getByRole("link", { name: "Submit your track" });
}

/** Press it. It is on screen without opening anything, and says "Submit". */
async function pressSubmit(page: Page) {
  const button = submitLink(page);
  await expect(button).toBeVisible();
  // No track yet, so there are no flights to offer.
  await expect(page.getByRole("navigation", { name: "See the flights" })).toHaveCount(0);
  await expect(button).toHaveText("Submit");
  // No longer a row of ⋯ as well: one way to do a thing. (A row that opens
  // a page is a link in the bar's "Page actions" list; a task with no route
  // has no ⋯ for a visitor at all.)
  await expect(
    page.getByRole("navigation", { name: "Page actions" }).getByRole("link", {
      name: "Submit your track",
    })
  ).toHaveCount(0);
  await button.click();
}

/** A tracklog with a date and no fixes: it names no task, so the link's stands. */
const PLAIN_IGC = "AXCT001Test\r\nHFDTE010126\r\n";

/**
 * Choose a file, and see the task the link named on that file's card. The
 * form shows nothing but the file until one is chosen
 * (docs/track-submission.md, "The file answers first").
 */
async function chooseFileAndSeeLinkedTask(page: Page, f: Fixture) {
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "linked.igc",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(PLAIN_IGC),
  });
  const card = page.getByTestId("file-card");
  // The task the pilot was looking at, named — not a list to pick it from.
  await expect(card.getByText(/^Linked Task \(open\)/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("radiogroup", { name: "Task for linked.igc" })).toHaveCount(0);
  await expect(page.getByText(`Competition: ${f.compName}`)).toBeVisible();
}

test("Submit track on the task page is a page of its own: URL, reload and Back", async ({
  page,
}) => {
  const taskUrl = `${BASE_URL}/comp/${open.compId}/task/${open.taskId}`;
  await page.goto(taskUrl);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linked Task", {
    timeout: 20_000,
  });
  // One way to submit from this page: the bar's button, a link to the
  // /submit page with this task chosen.
  // Mount-gated on a server-rendered page, so this waits for hydration.
  const link = submitLink(page);
  await expect(link).toHaveCount(1, { timeout: 20_000 });
  const want = `/submit?comp=${open.compId}&task=${open.taskId}`;
  await expect(link).toHaveAttribute("href", want);
  // The page itself is for information: the action row's button and the
  // Scores section's are gone, and so is the dialog the old one opened.
  await expect(page.getByRole("link", { name: "Submit track", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Submit track", exact: true })).toHaveCount(0);

  await pressSubmit(page);
  await expect(page).toHaveURL(`${BASE_URL}${want}`);
  await expect(page.getByRole("heading", { level: 1, name: "Submit your track" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await chooseFileAndSeeLinkedTask(page, open);

  // A reload lands on the same form: the task is in the URL.
  await page.reload();
  await expect(page).toHaveURL(`${BASE_URL}${want}`);
  await chooseFileAndSeeLinkedTask(page, open);

  // Back is the browser's, and returns to the task page.
  await page.goBack();
  // The same task by its ids: the page may still have been on its bare-id URL
  // when it was opened, and only later replaced it with the canonical slug one.
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toMatch(new RegExp(`^/comp/(?:[^/]*-)?${open.compId}/task/(?:[^/]*-)?${open.taskId}/?$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linked Task", {
    timeout: 20_000,
  });
});

test("a hidden competition's share key survives the trip to /submit", async ({ page }) => {
  await devLogin(page);
  await page.goto(`${BASE_URL}/comp/${hidden.compId}/task/${hidden.taskId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linked Task", {
    timeout: 20_000,
  });

  // An organiser's button in the bar is the route; submitting is at the foot
  // and in ⋯.
  const link = page
    .getByRole("navigation", { name: "Next steps" })
    .getByRole("link", { name: "Submit your track" });
  await expect(link).toHaveCount(1, { timeout: 20_000 });
  const keyed = `${hidden.compId}_${shareKey}`;
  await expect(link).toHaveAttribute("href", `/submit?comp=${keyed}&task=${hidden.taskId}`);
  await expect(submitLink(page)).toHaveCount(0);

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Submit your track" }).click();
  await expect(page).toHaveURL(new RegExp(`/submit\\?comp=${keyed}&task=${hidden.taskId}$`));
  // The keyed id resolves the comp: the task is named, not "Selected task".
  await chooseFileAndSeeLinkedTask(page, hidden);
  await expect(page.getByText("Selected task")).toHaveCount(0);
  // The organiser can still submit for a pilot, as the dialog let them: the
  // page works that out for itself, because nobody hands it over any more.
  // The pilot is asked on the file's own card.
  const pilot = page.getByRole("button", { name: "Pilot for linked.igc" });
  await expect(pilot).toBeVisible({ timeout: 20_000 });
  await pilot.click();
  await expect(page.getByText("Linda Link (open)")).toBeVisible({ timeout: 20_000 });

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linked Task", {
    timeout: 20_000,
  });
});

/**
 * The line above the scores that tells a signed-in pilot whether their track
 * for this task is in (GET …/my-track). It never appeared before 2026-12-10:
 * it matched the reader against a roster field the public roster sends as
 * null.
 */
test("the task page tells a signed-in pilot whether their track is in", async ({ page }) => {
  const pilot = { name: "Mira Mytrack", email: "e2e-mytrack@test.local" };
  const login = await page.request.post("/api/auth/dev-login", { data: pilot });
  expect(login.ok(), `dev login: ${login.status()}`).toBeTruthy();
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/)?.[1];
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token, domain: "localhost", path: "/" },
    ]);
  }
  const line = page.getByRole("status").filter({ hasText: /Your track is in|No track from you yet/ });

  // Not on the roster: no line, because there is nothing to say.
  const asked = page.waitForResponse((r) => r.url().includes("/my-track"));
  await page.goto(`${BASE_URL}/comp/${open.compId}/task/${open.taskId}`);
  expect((await asked).status()).toBe(200);
  await expect(line).toHaveCount(0);

  // The pilot sends their own track for this task, flown today.
  const day = today();
  const ddmmyy = `${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(2, 4)}`;
  const fixes = ["010000", "010010", "010020", "010030"].map(
    (t, i) => `B${t}0000000N0000${i}000EA0100001000`
  );
  const igc = gzipSync(["AXCT001Test", `HFDTE${ddmmyy}`, ...fixes, ""].join("\r\n"));
  const upload = await page.request.post(
    `/api/comp/${open.compId}/task/${open.taskId}/igc`,
    { headers: { "x-comp-pilot": "new-pilot" }, data: igc }
  );
  expect(upload.ok(), await upload.text()).toBeTruthy();

  await page.reload();
  await expect(line).toHaveText(/^Your track is in\. Uploaded /, { timeout: 20_000 });

  // Another task of the same competition: registered now, and no track yet.
  const other = await admin.post(`/api/comp/${open.compId}/task`, {
    data: { name: "Second Task", task_date: day, pilot_classes: ["open"] },
  });
  expect(other.ok(), await other.text()).toBeTruthy();
  const { task_id: otherTask } = (await other.json()) as { task_id: string };
  await page.goto(`${BASE_URL}/comp/${open.compId}/task/${otherTask}`);
  await expect(line).toHaveText("No track from you yet. Submit your track", { timeout: 20_000 });
  await expect(line.getByRole("link", { name: "Submit your track" })).toHaveAttribute(
    "href",
    `/submit?comp=${open.compId}&task=${otherTask}`
  );
  await admin.delete(`/api/comp/${open.compId}/task/${otherTask}`);
});
