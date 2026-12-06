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
 * - the waypoints page then lists them above the waypoints, the one filter
 *   searches both lists, and ⋯ offers the KML to download;
 * - a signed-out reader of a public competition sees the same list, and no
 *   way to change it;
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
  const load = page.getByRole("button", { name: "Load", exact: true });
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

  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(page.getByText("Imported 3 features")).toBeVisible();

  // On the waypoints page, above the waypoints.
  await expect(page.getByRole("heading", { name: "Hazards and areas of interest" })).toBeVisible();
  await expect(hazardRows(page)).toHaveCount(3);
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
  await expect(hazardRows(reader)).toHaveCount(3);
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
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(listUrl, { timeout: 20_000 });
  await expect(hazardRows(page)).toHaveCount(4);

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
