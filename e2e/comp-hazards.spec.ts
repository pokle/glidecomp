/**
 * A competition's hazards and areas of interest (docs/area-features.md):
 * the import page (/comp/:id/waypoints/hazards) and what the waypoints page
 * then shows every reader.
 *
 * What this spec pins:
 * - "Import hazards" is a row of the waypoints page's ⋯ menu and opens a
 *   PAGE, with Load in its bar, live once a link is typed;
 * - a link that is not a Google My Maps map is refused under the link
 *   field, with what was typed kept;
 * - a KML file goes to the second step, where each layer is a tick box that
 *   says what is in it; Import brings only the ticked layers and returns to
 *   the waypoints page;
 * - the waypoints page then lists them under the waypoints (it is their
 *   page), the one filter searches both lists, and ⋯ offers the KML to
 *   download;
 * - any reader hides a layer, or all of them, for themselves: in the URL,
 *   and on the PDF the page links to;
 * - an organiser opens a hazard's page from its row, edits its words, and
 *   removes it or its whole layer; anyone else is sent back to the list;
 * - a signed-out reader of a public competition sees the same list, and no
 *   way to change it;
 * - the lists stay on screen while a hidden competition's address gains its
 *   share key;
 * - "Remove hazards" asks first, then takes them all away.
 *
 * The Google door itself (the server fetching a map by its id, and what it
 * refuses) is competition-api's area-features.test.ts: the e2e stack has no
 * Google to fetch from. The parser, the size limits and the KMZ reader are
 * the engine's area-features.test.ts.
 *
 * What the map draws is not asserted here: it is Mapbox's canvas, and the
 * layers are the provider's (docs/mapbox-interactions-spec.md). These tests
 * are about the lists, which are also the map's exact reading.
 *
 * In the `mobile` project too (e2e/fixtures/mobile.ts): the list has to hold
 * at a phone's width, and a hazard is as likely to be looked up on the hill.
 */
import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import { expectNoSidewaysScroll } from "./fixtures/layout";
import { e2eCompName, FRONTEND_URL } from "./fixtures/stack";
import { barActionLabels } from "./fixtures/waypoints";

const ORGANISER = { name: "E2E Hazards", email: "e2e-hazards@test.local" };

const WAYPOINTS = [
  { code: "ELLIOT", name: "Mt Elliot", latitude: -36.186, longitude: 147.976, altitude: 1100, radius: 400 },
  { code: "CORRYG", name: "Corryong", latitude: -36.197, longitude: 147.902, altitude: 290, radius: 400 },
];

/** A map as Google My Maps writes one: a folder per layer. */
const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Corryong hazards</name>
    <Style id="red-normal"><LineStyle><color>ff0000ff</color><width>4</width></LineStyle></Style>
    <StyleMap id="red"><Pair><key>normal</key><styleUrl>#red-normal</styleUrl></Pair></StyleMap>
    <Folder>
      <name>Hazards</name>
      <Placemark>
        <name>Elliot powerline</name>
        <description><![CDATA[Runs down the front face to the plains.]]></description>
        <styleUrl>#red</styleUrl>
        <LineString><coordinates>147.976,-36.186,0 147.95,-36.19,0 147.93,-36.195,0</coordinates></LineString>
      </Placemark>
      <Placemark>
        <name>No landing: bull paddock</name>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>
          147.90,-36.20,0 147.91,-36.20,0 147.91,-36.21,0 147.90,-36.21,0 147.90,-36.20,0
        </coordinates></LinearRing></outerBoundaryIs></Polygon>
      </Placemark>
    </Folder>
    <Folder>
      <name>Places</name>
      <Placemark>
        <name>Courthouse Hotel</name>
        <Point><coordinates>147.902,-36.197,0</coordinates></Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>Shire boundary</name>
      <Placemark>
        <name>Towong Shire</name>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>
          147.5,-36.0,0 148.3,-36.0,0 148.3,-36.5,0 147.5,-36.5,0 147.5,-36.0,0
        </coordinates></LinearRing></outerBoundaryIs></Polygon>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

let api: APIRequestContext;
/** Every comp this spec made, so afterAll can delete them. */
const made: string[] = [];

async function createComp(name: string): Promise<string> {
  const res = await api.post("/api/comp", {
    data: { name, category: "hg", pilot_classes: ["open"] },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const id = ((await res.json()) as { comp_id: string }).comp_id;
  made.push(id);
  expect((await api.put(`/api/comp/${id}/waypoints`, { data: { waypoints: WAYPOINTS } })).ok()).toBe(true);
  return id;
}

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: FRONTEND_URL });
  const login = await api.post("/api/auth/dev-login", { data: ORGANISER });
  expect(login.ok(), await login.text()).toBe(true);
});

test.afterAll(async () => {
  for (const id of made) await api.delete(`/api/comp/${id}`);
  await api.dispose();
});

async function signIn(page: Page): Promise<void> {
  const login = await page.request.post("/api/auth/dev-login", { data: ORGANISER });
  expect(login.ok(), await login.text()).toBe(true);
  const token = login.headers()["set-cookie"]?.match(/better-auth\.session_token=([^;]+)/);
  if (token) {
    await page.context().addCookies([
      { name: "better-auth.session_token", value: token[1], domain: "localhost", path: "/" },
    ]);
  }
}

const h1 = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const hazardRows = (page: Page) =>
  page.getByRole("grid", { name: "Hazards and areas of interest" }).getByRole("row");
const listUrl = /\/comp\/[^/]+\/waypoints$/;
/**
 * How long the page may take to answer after the waypoints page is opened or
 * come back to. The page starts its map each time, and the map's start-up
 * holds the page's main thread. With a GPU that is short. Under software
 * WebGL, which is what CI and a container have, single tasks of 1.5 to 3.4 s
 * were measured on a production build and up to 6.3 s on the dev server
 * (December 2026); with WebGL off there were none over 0.3 s. The default 5 s
 * was inside that, and the first check after each return failed about one
 * run in three on the dev server.
 */
const MAP_STARTING = { timeout: 20_000 };
const importUrl = /\/comp\/[^/]+\/waypoints\/hazards$/;

/**
 * Open the import page from the waypoints page's ⋯ menu. The row is a link,
 * and the bar also carries every link row as a screen-reader-only link, so
 * this goes through the menu a person uses rather than `barAction`, which
 * would find that hidden twin.
 */
async function openImport(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Import hazards", exact: true }).click();
  await expect(page).toHaveURL(importUrl);
  await expect(h1(page, "Import hazards")).toBeVisible({ timeout: 20_000 });
}

/** Choose the KML on the import page's first step. */
async function chooseKml(page: Page): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file" }).click();
  await (await chooser).setFiles({
    name: "corryong-hazards.kml",
    mimeType: "application/vnd.google-earth.kml+xml",
    buffer: Buffer.from(KML),
  });
}

test("an organiser imports the layers pilots need, and every reader then sees them", async ({
  page,
  browser,
}, testInfo) => {
  const compId = await createComp(e2eCompName(`Hazards ${testInfo.project.name}`));
  await signIn(page);
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(h1(page, "Waypoints")).toBeVisible({ timeout: 20_000 });
  // Nothing imported: no section, and nothing to download.
  await expect(page.getByRole("heading", { name: "Hazards and areas of interest" })).toHaveCount(0);
  expect(await barActionLabels(page)).not.toContain("Hazards (KML)");

  await openImport(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Load is live once there is a link, and a link to anything else is
  // refused under the field with what was typed kept.
  const load = page.getByRole("button", { name: "Load", exact: true }).first();
  const link = page.getByRole("textbox", { name: "Google My Maps link" });
  await expect(load).toBeDisabled();
  await link.fill("https://example.com/maps/d/viewer?mid=1EL6-UKKBs79GKtzDuCr");
  await load.click();
  await expect(page.getByText(/That is not a link to a Google My Maps map/)).toBeVisible();
  await expect(link).toHaveValue("https://example.com/maps/d/viewer?mid=1EL6-UKKBs79GKtzDuCr");
  await expect(link).toHaveAttribute("aria-invalid", "true");

  // A file goes to the layers. Each says what is in it.
  await chooseKml(page);
  const layers = page.getByRole("group", { name: "Layers" });
  await expect(layers).toBeVisible();
  await expect(page).toHaveURL(importUrl);
  await expect(layers.getByRole("checkbox")).toHaveCount(3);
  await expect(layers.getByText("1 line, 1 area")).toBeVisible();
  await expect(layers.getByText("1 point")).toBeVisible();
  await expect(page.getByText("4 features to import.")).toBeVisible();
  await expectNoSidewaysScroll(page);

  // The shire's outline is not something a pilot needs on this page.
  await layers.getByText("Shire boundary").click();
  await expect(layers.getByRole("checkbox", { name: /Shire boundary/ })).not.toBeChecked();
  await expect(page.getByText("3 features to import.")).toBeVisible();

  await page.getByRole("button", { name: "Import", exact: true }).first().click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(page.getByText("Imported 3 features")).toBeVisible(MAP_STARTING);

  // On the waypoints page, under the waypoints: it is their page.
  await expect(page.getByRole("heading", { name: "Hazards and areas of interest" })).toBeVisible();
  await expect(hazardRows(page)).toHaveCount(3);
  const waypointsFirst = await page.evaluate(() => {
    const grids = [...document.querySelectorAll('[role="grid"]')].map((g) => g.getAttribute("aria-label"));
    return grids.indexOf("Edit waypoints") < grids.indexOf("Hazards and areas of interest");
  });
  expect(waypointsFirst).toBe(true);
  await expect(hazardRows(page).filter({ hasText: "Elliot powerline" })).toContainText(
    "Runs down the front face to the plains."
  );
  await expect(hazardRows(page).filter({ hasText: "Courthouse Hotel" })).toContainText("Places");
  await expect(page.getByText("Towong Shire")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // The one filter searches both lists.
  const filter = page.getByRole("searchbox", { name: "Filter waypoints" });
  await filter.fill("powerline");
  await expect(hazardRows(page)).toHaveCount(1);
  await expect(page.getByText("1 of 5 match")).toBeVisible();
  await filter.fill("elliot");
  await expect(hazardRows(page)).toHaveCount(1);
  await expect(page.getByText("2 of 5 match")).toBeVisible();
  await filter.fill("");
  await expect(hazardRows(page)).toHaveCount(3);

  // The KML to take away is the three features, in their layers.
  expect(await barActionLabels(page)).toContain("Hazards (KML)");
  const kml = await api.get(`/api/comp/${compId}/area-features/kml`);
  expect(kml.ok()).toBe(true);
  const text = await kml.text();
  expect(text).toContain("Elliot powerline");
  expect(text).toContain("<name>Places</name>");
  expect(text).not.toContain("Towong Shire");

  // The public audit log says what happened, in a sentence.
  const audit = await api.get(`/api/comp/${compId}/audit`);
  expect(JSON.stringify(await audit.json())).toContain(
    'Added hazards and areas of interest (3 features) from the file \\"corryong-hazards.kml\\"'
  );

  // A signed-out reader of the public competition sees the same list and
  // no way to change it.
  expect((await api.patch(`/api/comp/${compId}`, { data: { test: false } })).ok()).toBe(true);
  const anon = await browser.newContext({ ...testInfo.project.use, storageState: undefined });
  const reader = await anon.newPage();
  await reader.goto(`/comp/${compId}/waypoints`);
  await expect(h1(reader, "Waypoints")).toBeVisible({ timeout: 20_000 });
  await expect(hazardRows(reader)).toHaveCount(3, MAP_STARTING);
  expect(await barActionLabels(reader)).not.toContain("Import hazards");
  expect(await barActionLabels(reader)).toContain("Hazards (KML)");
  // The import page sends them back to the list they may read.
  await reader.goto(`/comp/${compId}/waypoints/hazards`);
  await expect(reader).toHaveURL(listUrl, { timeout: 20_000 });
  await anon.close();
});

test("Remove hazards asks first, then takes them all away", async ({ page }, testInfo) => {
  const compId = await createComp(e2eCompName(`Hazards Remove ${testInfo.project.name}`));
  await signIn(page);
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(h1(page, "Waypoints")).toBeVisible({ timeout: 20_000 });
  await openImport(page);
  await chooseKml(page);
  await expect(page.getByRole("group", { name: "Layers" })).toBeVisible();
  await page.getByRole("button", { name: "Import", exact: true }).first().click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(hazardRows(page)).toHaveCount(4, MAP_STARTING);

  // Back on the import page, it says what is there now.
  await openImport(page);
  await expect(page.getByRole("group", { name: "Imported now" })).toContainText(
    "4 features from corryong-hazards.kml"
  );
  await page.getByRole("button", { name: "Remove hazards" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Remove hazards?");
  // Cancel keeps them.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(importUrl);

  await page.getByRole("button", { name: "Remove hazards" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Hazards and areas of interest" })).toHaveCount(0);
  const stored = (await (await api.get(`/api/comp/${compId}/area-features`)).json()) as {
    features: { features: unknown[] };
  };
  expect(stored.features.features).toEqual([]);
});

// ── Hiding, editing and removing ────────────────────────────────────────────

const feature = (name: string, layer: string, geometry: unknown, description?: string) => ({
  type: "Feature",
  geometry,
  properties: { name, layer, ...(description ? { description } : {}) },
});
/** The KML above, as the server stores it: four features in three layers. */
const SET = {
  features: {
    type: "FeatureCollection",
    features: [
      feature(
        "Elliot powerline",
        "Hazards",
        { type: "LineString", coordinates: [[147.976, -36.186], [147.95, -36.19], [147.93, -36.195]] },
        "Runs down the front face to the plains."
      ),
      feature("No landing: bull paddock", "Hazards", {
        type: "Polygon",
        coordinates: [[[147.9, -36.2], [147.91, -36.2], [147.91, -36.21], [147.9, -36.21], [147.9, -36.2]]],
      }),
      feature("Courthouse Hotel", "Places", { type: "Point", coordinates: [147.902, -36.197] }),
      feature("Towong Shire", "Shire boundary", {
        type: "Polygon",
        coordinates: [[[147.5, -36.0], [148.3, -36.0], [148.3, -36.5], [147.5, -36.5], [147.5, -36.0]]],
      }),
    ],
  },
  source: { kind: "file", name: "corryong-hazards.kml", layers: ["Hazards", "Places", "Shire boundary"] },
};

async function compWithHazards(name: string, opts: { public?: boolean } = {}): Promise<string> {
  const compId = await createComp(name);
  const put = await api.put(`/api/comp/${compId}/area-features`, { data: SET });
  expect(put.ok(), await put.text()).toBe(true);
  if (opts.public) expect((await api.patch(`/api/comp/${compId}`, { data: { test: false } })).ok()).toBe(true);
  return compId;
}

/** Choose a row of the waypoints page's ⋯ menu. */
async function menu(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("any reader hides a layer, or all of them, and the printed map leaves them off too", async ({
  browser,
}, testInfo) => {
  const compId = await compWithHazards(e2eCompName(`Hazards Hide ${testInfo.project.name}`), { public: true });
  const anon = await browser.newContext({ ...testInfo.project.use, storageState: undefined });
  const page = await anon.newPage();
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(h1(page, "Waypoints")).toBeVisible({ timeout: 20_000 });
  await expect(hazardRows(page)).toHaveCount(4, MAP_STARTING);

  // One layer, for this reader only: the list, and the link to the PDF.
  const layers = page.getByRole("group", { name: "Layers" });
  await expect(layers.getByRole("checkbox")).toHaveCount(3);
  await layers.getByText("Shire boundary").click();
  await expect(hazardRows(page)).toHaveCount(3);
  await expect(page.getByText("Towong Shire")).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]hide=Shire\+boundary/);
  const pdf = page.locator('a[href*="waypoints.pdf"]').first();
  await expect(pdf).toHaveAttribute("href", /\/waypoints\.pdf\?hide=Shire\+boundary$/);
  // A view, so a reload shows the same one.
  await page.reload();
  await expect(hazardRows(page)).toHaveCount(3, MAP_STARTING);

  // Every layer at once, from ⋯, and back.
  await menu(page, "Hide hazards");
  // The list's one row is then its empty message (RAC draws it as a row).
  await expect(hazardRows(page)).toHaveText(["Every layer is hidden. Tick one above to show it."]);
  await expect(layers.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await menu(page, "Show hazards");
  await expect(hazardRows(page)).toHaveCount(4);
  await expect(page).not.toHaveURL(/hide=/);

  // The competition did not change: a fresh reader sees all four.
  const stored = (await (await api.get(`/api/comp/${compId}/area-features`)).json()) as {
    features: { features: unknown[] };
  };
  expect(stored.features.features).toHaveLength(4);
  // And a reader has no page to change a hazard on.
  await page.goto(`/comp/${compId}/waypoints/hazards/f1`);
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await anon.close();
});

test("the lists stay on screen while a hidden competition's address gains its share key", async ({
  page,
}, testInfo) => {
  // An organiser who opens a hidden competition by its bare id is moved onto
  // the keyed address, and the page asks again under it. The page used to go
  // back to "Loading…" for that. The lists left the screen for about 150 ms,
  // and a press that began on a row ended on whatever had slid under it: the
  // next test's first click was lost that way about one run in four.
  const compId = await compWithHazards(e2eCompName(`Hazards Key ${testInfo.project.name}`));
  await signIn(page);
  // Count each time a list leaves the document.
  await page.addInitScript(() => {
    const counter = window as unknown as { listsRemoved: number };
    counter.listsRemoved = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('[role="grid"]') || node.querySelector('[role="grid"]')) counter.listsRemoved += 1;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  // The second ask: the waypoints again, under the keyed id.
  const keyed = new RegExp(`/api/comp/${compId}_[^/]+/waypoints$`);
  const askedAgain = page.waitForResponse((res) => keyed.test(new URL(res.url()).pathname), {
    timeout: 20_000,
  });

  await page.goto(`/comp/${compId}/waypoints`);
  await expect(hazardRows(page)).toHaveCount(4, MAP_STARTING);
  await expect(page).toHaveURL(new RegExp(`-${compId}_[^/]+/waypoints$`), MAP_STARTING);
  await (await askedAgain).finished();

  await expect(hazardRows(page)).toHaveCount(4);
  expect(
    await page.evaluate(() => (window as unknown as { listsRemoved: number }).listsRemoved),
    "times a list left the screen"
  ).toBe(0);
});

test("an organiser edits a hazard's words, removes one, then a whole layer", async ({ page }, testInfo) => {
  const compId = await compWithHazards(e2eCompName(`Hazards Edit ${testInfo.project.name}`));
  await signIn(page);
  await page.goto(`/comp/${compId}/waypoints`);
  await expect(h1(page, "Waypoints")).toBeVisible({ timeout: 20_000 });

  // A row opens the hazard's page; its pin is the way to the map.
  await expect(
    hazardRows(page).filter({ hasText: "Elliot powerline" }).getByRole("button", { name: "Show Elliot powerline on the map" })
  ).toBeVisible();
  await hazardRows(page).filter({ hasText: "Elliot powerline" }).getByText("Elliot powerline").click();
  await expect(page).toHaveURL(/\/waypoints\/hazards\/f1$/, MAP_STARTING);
  await expect(h1(page, "Elliot powerline")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // Save is live once something changed.
  const save = page.getByRole("button", { name: "Save", exact: true }).first();
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: "Name" }).fill("Elliot 66 kV line");
  await page.getByRole("textbox", { name: "Description" }).fill("Pylons up the front face. Stay well clear.");
  await save.click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(hazardRows(page).filter({ hasText: "Elliot 66 kV line" })).toContainText(
    "Stay well clear.",
    MAP_STARTING
  );

  // One hazard. A layer of one has no layer button: the hazard is the layer.
  await hazardRows(page).filter({ hasText: "Courthouse Hotel" }).getByText("Courthouse Hotel").click();
  await expect(h1(page, "Courthouse Hotel")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Remove the layer/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove this hazard" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Remove Courthouse Hotel?");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(hazardRows(page)).toHaveCount(3, MAP_STARTING);

  // A whole layer.
  await hazardRows(page).filter({ hasText: "No landing: bull paddock" }).getByText("No landing: bull paddock").click();
  await expect(h1(page, "No landing: bull paddock")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Remove the layer “Hazards” (2 features)" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove layer", exact: true }).click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(hazardRows(page)).toHaveCount(1, MAP_STARTING);
  await expect(hazardRows(page)).toContainText("Towong Shire");

  // Every change is in the public log, in a sentence.
  const log = JSON.stringify(await (await api.get(`/api/comp/${compId}/audit`)).json());
  expect(log).toContain('Edited \\"Elliot powerline\\" in the hazards and areas of interest: changed the name');
  expect(log).toContain('Removed \\"Courthouse Hotel\\" (layer \\"Places\\") from the hazards and areas of interest');
  expect(log).toContain('Removed the layer \\"Hazards\\" (2 features) from the hazards and areas of interest');
});
