/**
 * The kit form's rules (src/react/rac/form.tsx), on a phone and on a desktop.
 *
 * Every form used to handle a failed save by hand, two ways, and both lost
 * the reader: a toast that faded, or an error at the top of a sheet scrolled
 * past it. On an iPhone, Done spun, stopped, and nothing near the field said
 * why. The kit owns that now, and this spec is what holds it — so a form
 * built on the kit only has to test its own fields.
 *
 * It drives the development-only bench at /__kit/form
 * (pages/KitFormFixture.tsx), a form PAGE laid out as every form page is
 * since the page bar (#863): Cancel and Save in the bar, which sticks, the
 * form's own error first in the column under it, then Name, ten notes and
 * Email, so the field the server refuses is off screen when the reader
 * presses Save. Save is there a second time under Email, at the foot of the
 * form (`FootCommit`). Playwright plays the server: every save goes to
 * `/__kit/form-submit`, answered here.
 */
import { test, expect, type Locator, type Page, type Route } from "./fixtures/test";

/** The bench page's form. */
const form = (page: Page) =>
  page.locator("form").filter({ has: page.getByRole("heading", { name: "Test form", level: 1 }) });
const field = (page: Page, name: string) => form(page).getByRole("textbox", { name });
/** Save is drawn twice. The bar's is first in the page. */
const save = (page: Page) => form(page).getByRole("button", { name: "Save" }).first();
const footSave = (page: Page) =>
  form(page).locator("[data-foot-commit]").getByRole("button", { name: "Save" });
/** A filled button, as the kit draws one (rac/button.tsx). */
const FILLED = /(^|\s)bg-primary(\s|$)/;

/** Count the saves, and answer each one with `answer`. */
async function server(page: Page, answer: (route: Route) => Promise<void>): Promise<() => number> {
  let saves = 0;
  await page.route("**/__kit/form-submit", async (route) => {
    saves++;
    await answer(route);
  });
  return () => saves;
}

const refuse = (status: number, body: object) => (route: Route) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function openForm(page: Page): Promise<void> {
  await page.goto("/__kit/form");
  await expect(page.getByRole("heading", { name: "Test form", level: 1 })).toBeVisible();
}

/**
 * On screen, and not under anything — the page bar included, which sticks to
 * the top, so anything that slid beneath it is as good as hidden. The topmost element at
 * the target's centre must be the target or inside it.
 */
async function expectInView(page: Page, target: Locator, what: string): Promise<void> {
  await expect(target, `${what} is on screen`).toBeInViewport();
  const uncovered = await target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !!top && (el === top || el.contains(top));
  });
  expect(uncovered, `${what} is not under anything`).toBe(true);
}

test("a problem the form finds itself is shown under its field, focused, and nothing is sent", async ({
  page,
}) => {
  const saves = await server(page, refuse(500, {}));
  await openForm(page);
  // Down at the bottom, far from Name. Save is in the bar, which sticks.
  await field(page, "Email").scrollIntoViewIfNeeded();

  await save(page).click();
  const name = field(page, "Name");
  await expect(form(page)).toContainText("Enter a name.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  await expectInView(page, name, "the Name field");
  expect(saves()).toBe(0);

  // Typing into it clears the error and keeps what was typed.
  await name.pressSequentially("Ana");
  await expect(name).toHaveValue("Ana");
  await expect(form(page)).not.toContainText("Enter a name.");
});

test("a refusal about a field lands under that field, focused, and clears when it is edited", async ({
  page,
}) => {
  await server(
    page,
    refuse(409, { error: "Ana is already registered with this email.", field: "contact_email" })
  );
  await openForm(page);
  await field(page, "Email").fill("ana@example.com");
  await field(page, "Name").fill("Ana");
  // Back at the top, far from Email.
  await field(page, "Name").scrollIntoViewIfNeeded();

  await save(page).click();
  const email = field(page, "Email");
  await expect(form(page)).toContainText("Ana is already registered with this email.");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toBeFocused();
  await expectInView(page, email, "the Email field");
  // Still open, and nothing typed is lost.
  await expect(field(page, "Name")).toHaveValue("Ana");

  await email.fill("someone@example.com");
  await expect(form(page)).not.toContainText("already registered");
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
  // And the edit itself survived clearing the error. It once did not: the
  // field re-rendered with its old value and swallowed what was typed.
  await expect(email).toHaveValue("someone@example.com");
});

test("a refusal straight after Back still brings its field into view", async ({ page }) => {
  // Back holds the page at the offset it was left at, and for a second puts
  // right any scroll the reader did not start (lib/scroll-restoration.ts).
  // A press on Save is the reader's. It was not counted as one: react-aria
  // keeps the press from reaching the window, so the hold undid the scroll
  // to the refused field, which stayed off screen with the focus in it.
  await server(
    page,
    refuse(409, { error: "Ana is already registered with this email.", field: "contact_email" })
  );
  await openForm(page);
  // Away by the bar's trail link, to a page of this app, and Back. The link
  // is in the bar's hidden nav (docs/interaction-guide.md 2.6), so it is
  // followed, not pressed.
  await page.locator('a[href="/comp"]').first().dispatchEvent("click");
  await expect(page.getByRole("heading", { level: 1, name: "Competitions" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Test form", level: 1 })).toBeVisible();

  // At once, inside that second. Filling a field is not a press or a key.
  await field(page, "Name").fill("Ana");
  await save(page).click();
  const email = field(page, "Email");
  await expect(form(page)).toContainText("Ana is already registered with this email.");
  await expect(email).toBeFocused();
  await expectInView(page, email, "the Email field");
});

test("a refusal about nothing in particular is shown at the top of the column, focused and on screen", async ({
  page,
}) => {
  await server(page, refuse(409, { error: "The competition is closed." }));
  await openForm(page);
  await field(page, "Name").fill("Ana");
  await field(page, "Email").scrollIntoViewIfNeeded();

  await save(page).click();
  const alert = form(page).getByRole("alert").filter({ hasText: "The competition is closed." });
  await expectInView(page, alert, "the error");
  await expect(alert).toBeFocused();

  // Scrolled away and back, it is still there: an error, not a toast.
  await field(page, "Email").scrollIntoViewIfNeeded();
  await alert.scrollIntoViewIfNeeded();
  await expectInView(page, alert, "the error, scrolled back to");
});

test("a refusal naming a field the form does not have goes to the form's own error", async ({
  page,
}) => {
  await server(page, refuse(400, { error: "That is not allowed.", field: "nothing_here" }));
  await openForm(page);
  await field(page, "Name").fill("Ana");
  await save(page).click();
  await expectInView(page, form(page).getByRole("alert").filter({ hasText: "That is not allowed." }), "the error");
});

test("a dropped connection says so, and keeps everything typed", async ({ page }) => {
  await server(page, (route) => route.abort("internetdisconnected"));
  await openForm(page);
  await field(page, "Name").fill("Ana");
  await field(page, "Email").fill("ana@example.com");

  await save(page).click();
  await expectInView(
    page,
    form(page).getByRole("alert").filter({
      hasText: "Could not reach GlideComp. Check your connection, then try again.",
    }),
    "the error"
  );
  await expect(field(page, "Name")).toHaveValue("Ana");
  await expect(field(page, "Email")).toHaveValue("ana@example.com");
});

test("one submit at a time, and the button says it is busy", async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const saves = await server(page, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await openForm(page);
  await field(page, "Name").fill("Ana");

  await save(page).click();
  await expect(save(page)).toHaveAttribute("data-pending", "true");
  // A second press, and Enter in a field, while the first is in flight.
  await save(page).click({ force: true });
  await field(page, "Name").press("Enter");
  release();

  await expect(page.getByText("Saved the test form")).toBeVisible({ timeout: 20_000 });
  await expect(save(page)).not.toHaveAttribute("data-pending", "true");
  expect(saves()).toBe(1);
});

test("busy until the save has been acted on, not only answered", async ({ page }) => {
  // Create API key reads the answer and then reloads the list: a second press
  // in that gap made a second key, because the button was live again the
  // moment the first response arrived.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/__kit/form-after", async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  const saves = await server(page, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
  );
  await openForm(page);
  await field(page, "Name").fill("Ana");

  await save(page).click();
  await expect.poll(saves).toBe(1);
  await expect(save(page)).toHaveAttribute("data-pending", "true");
  await save(page).click({ force: true });
  await field(page, "Name").press("Enter");
  release();

  await expect(page.getByText("Saved the test form")).toBeVisible({ timeout: 20_000 });
  await expect(save(page)).not.toHaveAttribute("data-pending", "true");
  expect(saves()).toBe(1);
});

test("an action inside the form is refused in the form's banner, focused and on screen", async ({
  page,
}) => {
  // The pilot page's Remove sits at the foot and its refusal in the banner at
  // the top: on a phone, a refusal that only appeared there was never seen.
  await page.route("**/__kit/form-action", (route) =>
    refuse(409, { error: "That one cannot be removed." })(route)
  );
  await openForm(page);
  const remove = form(page).getByRole("button", { name: "Remove" });
  await remove.scrollIntoViewIfNeeded();
  await remove.click();
  // Asked first: the dialog gives focus back to Remove as it closes, which
  // must not take it off the refusal.
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();

  const banner = form(page).getByRole("alert").filter({ hasText: "That one cannot be removed." });
  await expect(banner).toBeFocused();
  await expectInView(page, banner, "the refusal");
  await expect(page.getByText("Removed the test")).toHaveCount(0);
});

test("Save is in the bar and at the foot of the form, and one of them is always filled and in view", async ({
  page,
}) => {
  // A pilot never pressed Submit track's Submit, which was only in the bar
  // (December 2026). The foot's is where a reader who has worked down the
  // form is looking; the bar's is the one that is always on the screen.
  await openForm(page);
  await expect(form(page).getByRole("button", { name: "Save" })).toHaveCount(2);

  // At the top the foot is a long scroll away: the bar's is the filled one.
  await expect(footSave(page)).not.toBeInViewport();
  await expect(save(page)).toHaveClass(FILLED);
  const width = (await save(page).boundingBox())!.width;

  // With the foot's on the screen, the bar's steps back. The foot's is
  // filled wherever it is.
  const footInView = async () => {
    await footSave(page).scrollIntoViewIfNeeded();
    await expect(save(page)).not.toHaveClass(FILLED);
  };
  await footInView();
  await expect(footSave(page)).toHaveClass(FILLED);
  // The bar's keeps its width, so the title beside it does not move.
  expect((await save(page).boundingBox())!.width).toBe(width);

  // A sliver of the foot's at the edge of the screen is not a button in
  // view: the bar's is filled again before the foot's has gone.
  await footSave(page).evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - (window.innerHeight - 12));
  });
  await expect(footSave(page)).toBeInViewport();
  await expect(save(page)).toHaveClass(FILLED);

  // The on-screen keyboard covers the foot of the screen and tells the page
  // nothing but a shorter visual viewport. While it is up the bar's is
  // filled, whether or not the foot's is under it.
  await footInView();
  const keyboard = (up: boolean) =>
    page.evaluate((up) => {
      const viewport = window.visualViewport!;
      if (up) Object.defineProperty(viewport, "height", { configurable: true, get: () => 300 });
      else delete (viewport as { height?: number }).height;
      viewport.dispatchEvent(new Event("resize"));
    }, up);
  await keyboard(true);
  await expect(save(page)).toHaveClass(FILLED);
  await keyboard(false);
  await expect(save(page)).not.toHaveClass(FILLED);
});

test("the foot's Save is the form's submit: one save, and both buttons busy", async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const saves = await server(page, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await openForm(page);
  await field(page, "Name").fill("Ana");

  await footSave(page).scrollIntoViewIfNeeded();
  await footSave(page).click();
  await expect(footSave(page)).toHaveAttribute("data-pending", "true");
  await expect(save(page)).toHaveAttribute("data-pending", "true");
  // The other Save, while the first press is in flight.
  await save(page).click({ force: true });
  release();

  await expect(page.getByText("Saved the test form")).toBeVisible({ timeout: 20_000 });
  expect(saves()).toBe(1);
});

test("Remove is last on the page, in a card of its own, apart from the foot's Save", async ({
  page,
}) => {
  // With Save at the foot of the form as well, a Remove under a rule was a
  // thumb's width from it.
  await openForm(page);
  const card = form(page).locator("[data-danger-card]");
  await expect(card.getByRole("button", { name: "Remove" })).toBeVisible();
  // Nothing of the form comes after it.
  const after = await card.evaluate((el) => {
    let n = 0;
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) n++;
    return n;
  });
  expect(after).toBe(0);
  // Under Save, with most of a button's height between the two. Polled: the
  // foot's Save eases up into place.
  await expect
    .poll(async () => {
      const save = (await footSave(page).boundingBox())!;
      const danger = (await card.boundingBox())!;
      return danger.y - (save.y + save.height);
    })
    .toBeGreaterThanOrEqual(32);
  // A red outline: the border is the destructive colour, not the card's own.
  const colours = await card.evaluate((el) => {
    const probe = document.createElement("div");
    probe.className = "border border-border";
    el.parentElement!.append(probe);
    const plain = getComputedStyle(probe).borderTopColor;
    probe.remove();
    return { card: getComputedStyle(el).borderTopColor, plain };
  });
  expect(colours.card).not.toBe(colours.plain);
});
