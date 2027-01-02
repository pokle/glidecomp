import { test, expect, type APIRequestContext, type Page } from "./fixtures/test";
import {
  compPath,
  compScoresPath,
  compAnalysisPath,
  metricSegment,
  taskAnalysisMetricPath,
} from "../web/frontend/src/react/lib/slug";
import {
  COMP_SHELL_ROUTES,
  compRouteVariants,
  fillCompRoute,
} from "../web/frontend/src/react/comp-routes";
import { SCORES_CSV_COLUMNS } from "../web/frontend/src/scores-csv";
import { readRecord, readZip } from "../web/frontend/src/results-record/read-pdf";
import {
  CONTENT_SECURITY_POLICY,
  TRUSTED_TYPES_REPORT_ONLY_POLICY,
} from "../web/frontend/src/security-headers";
import { findInlineScripts } from "../web/frontend/src/inline-script-scan";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_COMP_NAME } from "../web/workers/competition-api/src/sample";
import { e2eCompName, SUPER_ADMIN } from "./fixtures/stack";
import { createScoredComp, FLYING_PILOTS, readFreshScore, type ScoredComp } from "./fixtures/scored-comp";
import { execSync } from "node:child_process";

/**
 * SSR verification against the REAL Pages runtime (wrangler pages dev on the
 * built dist + the SSR Function). Unlike the SPA dev server, these routes
 * server-render, so we assert on the raw HTML fetched with `request.get()`
 * (no JavaScript runs) — the defining property of SSR is that the content is
 * already in that HTML. A final block loads the pages in a real browser and
 * asserts there are no hydration mismatches.
 *
 * The sample comp's public id changes every seed, so everything is discovered
 * at runtime from GET /api/comp rather than hardcoded.
 */

interface Discovered {
  compId: string;
  compName: string;
  taskId: string;
  pilotId: string;
  pilotName: string;
  /** Every pilot class in the comp — the `?class=` cases need a real one. */
  pilotClasses: string[];
}

/**
 * Find the seeded sample comp — BY NAME, never by list position.
 *
 * These tests share one local D1 with the rest of the suite, and other public
 * comps end up in it: api-doc.spec.ts creates an "API Doc Comp <timestamp>"
 * on every run and never deletes it, and a developer may have seeded the
 * whole bundled set. Taking
 * `comps[0]` meant the entire SSR suite could fail on somebody else's fixture
 * with "Sample comp has no scored pilots" — a data-pollution artifact that
 * reads exactly like a broken SSR page.
 *
 * So: the fixture the serve script actually seeds
 * (web/scripts/ssr-e2e-serve.sh → `bun run seed corryong-cup-2026`) is tried
 * first by name, then any other public comp as a fallback, and a comp without
 * scored pilots is skipped rather than fatal. The error, if every candidate
 * fails, names what was tried and how to fix it.
 */
async function discover(request: APIRequestContext): Promise<Discovered> {
  const listRes = await request.get("/api/comp");
  expect(listRes.ok()).toBeTruthy();
  const { comps } = (await listRes.json()) as {
    comps: Array<{ comp_id: string; name: string; test: boolean; pilot_classes?: string[] }>;
  };
  const publicComps = comps.filter((c) => !c.test);
  if (publicComps.length === 0) {
    throw new Error("No public sample comp seeded — run `bun run seed corryong-cup-2026`.");
  }

  // Named fixture first; everything else only as a fallback.
  const candidates = [
    ...publicComps.filter((c) => c.name === SAMPLE_COMP_NAME),
    ...publicComps.filter((c) => c.name !== SAMPLE_COMP_NAME),
  ];

  const skipped: string[] = [];
  for (const comp of candidates) {
    const scoresRes = await request.get(`/api/comp/${comp.comp_id}/scores`);
    if (!scoresRes.ok()) {
      skipped.push(`${comp.name} (scores HTTP ${scoresRes.status()})`);
      continue;
    }
    const scores = (await scoresRes.json()) as {
      class_scores: Array<{
        pilots: Array<{ comp_pilot_id: string; pilot_name: string; tasks: Array<{ task_id: string }> }>;
      }>;
    };
    const pilot = scores.class_scores.flatMap((s) => s.pilots).find((p) => p.tasks.length > 0);
    if (!pilot) {
      skipped.push(`${comp.name} (no scored pilots)`);
      continue;
    }

    return {
      compId: comp.comp_id,
      compName: comp.name,
      taskId: pilot.tasks[0].task_id,
      pilotId: pilot.comp_pilot_id,
      pilotName: pilot.pilot_name,
      pilotClasses: comp.pilot_classes ?? [],
    };
  }

  throw new Error(
    `No public comp with scored pilots. Tried: ${skipped.join("; ")}. ` +
      `Expected "${SAMPLE_COMP_NAME}" — seed it with \`bun run seed corryong-cup-2026\`. ` +
      "If a previous `bun run test:e2e` left comps behind, reset with `bun run kill-state`."
  );
}

test.describe("SSR — content is in the server HTML (no JS)", () => {
  test("/comp lists competitions with names and links", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const res = await request.get("/comp");
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(compName);
    // Links are canonical `${slug}-${id}` (see lib/slug).
    expect(html).toContain(`href="${compPath(compId, compName)}"`);
    expect(html).toContain("<title>Competitions — GlideComp</title>");
    // No canonical by design: iOS Safari's share sheet copies the canonical
    // URL, which goes stale after client-side navigation.
    expect(html).not.toContain('rel="canonical"');
  });

  test("/ names the latest competitions, from the real Function", async ({ request }) => {
    const { compId, compName } = await discover(request);
    // A visitor's conditional request must not bring back a 304 about the
    // built file, which has no list in it.
    const res = await request.get("/", { headers: { "If-None-Match": "*" } });
    expect(res.status()).toBe(200);
    expect(res.headers()["etag"]).toBeUndefined();
    expect(res.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
    expect(res.headers()["content-security-policy"]).toBe(CONTENT_SECURITY_POLICY);
    const html = await res.text();
    const { comps } = (await (await request.get("/api/comp")).json()) as { comps: unknown[] };
    // Six at most, so the seeded comp is only sure to be named in a short list.
    if (comps.length <= 6) expect(html).toContain(`href="${compPath(compId, compName)}"`);
    expect(html).toContain('class="comp-row"');
    expect(html).toMatch(/<a class="stage-link" href="\/comp">\s*All competitions/);
    expect(html, "the page goes on after the list").toContain("</html>");
  });

  test("/comp/:id shows the scores summary and links to the scores page", async ({ request }) => {
    const { compId, compName, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(compName);
    // The top-3 summary carries the leading pilot's name; the full tables
    // (and per-pilot narrative links) live on the scores page it links to.
    expect(html).toContain(pilotName);
    expect(html).toContain(`href="${compScoresPath(compId, compName)}"`);
    expect(html).toContain(`<title>${compName} — GlideComp</title>`);
    // The pages under the competition are rows of real links on its page
    // (issue #863, decision 4): the strip of section links is gone.
    expect(html).toContain('aria-label="This competition"');
    expect(html).toContain(`href="${compPath(compId, compName)}/waypoints"`);
    expect(html).not.toContain('aria-label="Sections"');
    // One <h1>, and it is the bar's.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  test("/comp/:id draws its map in the server's HTML, and asks for the tracks only when the map is near", async ({
    page,
    request,
  }) => {
    const { compId } = await discover(request);
    const html = await (await request.get(`/comp/${compId}`)).text();
    expect(html).toContain("Where the days went");
    expect(html).toContain('class="map-plane"');

    const asked: string[] = [];
    page.on("request", (r) => {
      if (/diagram-tracks|mapbox/.test(r.url())) asked.push(r.url());
    });
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(`/comp/${compId}`);
    const map = page.locator("#map");
    await expect(map).toBeAttached();
    await page.waitForTimeout(1000);
    expect(asked).toEqual([]);
    await map.scrollIntoViewIfNeeded();
    await expect(map.getByRole("status")).toHaveText(/\d+ tracks?$/, { timeout: 30_000 });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((u) => u.includes("mapbox"))).toEqual([]);
  });

  test("/comp/:id/scores shows scores and links to pilot narrative pages", async ({ request }) => {
    const { compId, compName, taskId, pilotId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores`);
    expect(res.ok()).toBeTruthy();
    // The HTML carries the scores, so a stored copy is stored scores: it may
    // be kept, but is asked for again on every load (since 2026-12; it used to
    // live for as long as the scores had been stable, up to three months).
    expect(res.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
    const html = await res.text();
    expect(html).toContain(pilotName);
    // A standings row is a link to the pilot's own scores, canonical
    // `${slug}-${id}` at every level; their page then links each task's
    // report card (the test below).
    expect(html).toMatch(new RegExp(`/comp/[a-z0-9-]+-${compId}/scores/[a-z0-9-]+-${pilotId}"`));
    expect(html).toContain(`<title>Scores — ${compName} — GlideComp</title>`);
    // The bar's closed menus still leave real links in the markup: the way
    // back to the competition, and the downloads under ⋯ (issue #863). The
    // view tabs are the bar's second layer.
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain(`href="${compPath(compId, compName)}"`);
    expect(html).toContain('aria-label="Page actions"');
    expect(html).toContain(`href="${compScoresPath(compId, compName)}.csv"`);
    expect(html).toContain('aria-label="Score views"');
    // One <h1>, and it is the bar's.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  test("/comp/:id/scores/:pilot shows one pilot's tasks and links each report card", async ({
    request,
  }) => {
    const { compId, compName, taskId, pilotId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores/${pilotId}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(`<title>${pilotName} — Scores — ${compName} — GlideComp</title>`);
    // A row per task, and each is a link to that task's report card.
    expect(html).toMatch(
      new RegExp(`/comp/[a-z0-9-]+-${compId}/task/[a-z0-9-]+-${taskId}/pilot/[a-z0-9-]+-${pilotId}"`)
    );
    // The way back is the scores page, in the markup with JS off.
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain(`href="${compScoresPath(compId, compName)}"`);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  test("/comp/:id/scores/:pilot is a 404 for a pilot the standings do not name", async ({
    request,
  }) => {
    const { compId } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores/nobody-zzzzzz`);
    expect(res.status()).toBe(404);
  });

  test("a ?view=top3&class= link server-renders that view and class", async ({ request }) => {
    const { compId, pilotClasses } = await discover(request);
    // Not the first class: the first is the default, which proves nothing.
    const cls = pilotClasses[pilotClasses.length - 1];
    test.skip(pilotClasses.length < 2, "the sample comp has one class");
    const res = await request.get(`/comp/${compId}/scores?view=top3&class=${encodeURIComponent(cls)}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(`aria-label="Top 3 — ${cls}, Total"`);
  });

  test("/comp/:id/scores.csv serves the scores as long-form CSV", async ({ request }) => {
    const { compId, compName, taskId, pilotId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores.csv`);
    expect(res.ok()).toBeTruthy();
    expect(res.headers()["content-type"]).toContain("text/csv");
    expect(res.headers()["content-disposition"]).toContain(".csv");
    // Never indexed — the page is the indexable form of this data.
    expect(res.headers()["x-robots-tag"]).toContain("noindex");

    const [header, ...rows] = (await res.text()).trim().split("\n");
    expect(header).toBe(SCORES_CSV_COLUMNS.join(","));
    // Long form: one row per pilot per task, so the leading pilot has a row
    // naming a task rather than a column per task.
    const pilotRows = rows.filter((r) => r.includes(pilotId));
    expect(pilotRows.length).toBeGreaterThan(0);
    expect(pilotRows.some((r) => r.includes(taskId))).toBeTruthy();
    expect(rows.some((r) => r.includes(pilotName))).toBeTruthy();
    expect(rows.every((r) => r.includes(compName) || r.includes(`"${compName}"`))).toBeTruthy();

    // The link columns are absolute against THIS origin (so a preview
    // deployment's export stays inside the preview) and they resolve.
    const cells = pilotRows[0].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const scoreUrl = cells[SCORES_CSV_COLUMNS.indexOf("score_url")];
    expect(scoreUrl).toContain(`${new URL(res.url()).origin}/comp/`);
    expect((await request.get(scoreUrl)).status()).toBe(200);
  });

  test("a missing comp's scores.csv is a 404, not an empty file", async ({ request }) => {
    const res = await request.get("/comp/zzznope/scores.csv", { failOnStatusCode: false });
    expect(res.status()).toBe(404);
  });

  test("/comp/:id/scores.pdf is a public PDF, its fonts read from the static assets", async ({
    request,
  }) => {
    // The only path that exercises the Function's ASSETS font read — the dev
    // mirror reads the same files off disk instead.
    const { compId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores.pdf`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    expect(res.headers()["x-robots-tag"]).toContain("noindex");
    const { doc, attachments } = await readRecord(new Uint8Array(await res.body()));
    expect(doc.getPageCount()).toBeGreaterThan(1);
    expect(attachments.get("task-results.csv")?.text).toContain(pilotName);
  });

  test("/comp/:id/scores.zip serves the same data as a ZIP", async ({ request }) => {
    const { compId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/scores.zip`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/zip");
    const files = readZip(new Uint8Array(await res.body()));
    const results = [...files].find(([path]) => path.endsWith("/task-results.csv"))?.[1];
    expect(results).toContain(pilotName);
  });

  test("a missing comp's scores.pdf is a 404", async ({ request }) => {
    const res = await request.get("/comp/zzznope/scores.pdf", { failOnStatusCode: false });
    expect(res.status()).toBe(404);
  });

  test("task page shows the route and per-class scores", async ({ request }) => {
    const { compId, taskId } = await discover(request);
    const res = await request.get(`/comp/${compId}/task/${taskId}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain('id="__SSR_DATA__"');
    // Turnpoints table / route content renders server-side.
    expect(html.toLowerCase()).toMatch(/turnpoint|start|goal/);
    // The bar (issue #863): one <h1>, and the way back to the competition as
    // a real link. The previous/next task links are gone: the other tasks are
    // in the title's menu.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Breadcrumb"');
    // The buttons the page ends in are links in the server's HTML. The QR
    // code is one, and a row of ⋯: it is there once, not in the hidden list of
    // ⋯'s links as well.
    expect(html).toContain('aria-label="Next steps"');
    expect(
      html.match(new RegExp(`href="/comp/[a-z0-9-]+-${compId}/task/[a-z0-9-]+-${taskId}/qr"`, "g"))
    ).toHaveLength(1);
    expect(html).not.toContain('aria-label="Task navigation"');
    // The other views of a flown task are rows on the page, in the server's
    // HTML, so they do not push the route down when the browser takes over.
    expect(html).toContain('aria-label="See the flights"');
    expect(html).toContain(`href="/replay?comp=${compId}&amp;task=${taskId}"`);
  });

  // The route diagram had a page of its own for two weeks of November 2026
  // (#814). The task page draws the same route, so the URL goes there.
  test("the route diagram's old URL 301s to the task page", async ({ request }) => {
    const { compId, taskId } = await discover(request);
    const res = await request.get(`/comp/${compId}/task/${taskId}/diagram`, {
      maxRedirects: 0,
    });
    expect(res.status()).toBe(301);
    expect(new URL(res.headers()["location"]).pathname).toBe(
      `/comp/${compId}/task/${taskId}`
    );
  });

  test("waypoints page lists the comp's shared waypoints", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const wpRes = await request.get(`/api/comp/${compId}/waypoints`);
    expect(wpRes.ok()).toBeTruthy();
    const { waypoints } = (await wpRes.json()) as {
      waypoints: Array<{ code: string; name: string }>;
    };
    test.skip(waypoints.length === 0, "sample comp has no waypoints seeded");
    const res = await request.get(`/comp/${compId}/waypoints`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    // The table content is in the raw server HTML.
    expect(html).toContain(waypoints[0].code);
    expect(html).toContain(`<title>Waypoints — ${compName} — GlideComp</title>`);
    // The strip of section links went into the bar's title menu (issue #863).
    // What the server's HTML keeps is the way back: the trail, as real links.
    expect(html).not.toContain('aria-label="Sections"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain(`href="${compPath(compId, compName)}"`);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    // The map stays client-only — its Suspense fallback is what the server streams.
    expect(html).not.toContain("mapboxgl-canvas");
  });

  test("pilot narrative page shows the explanation, but not the map", async ({ request }) => {
    const { compId, taskId, pilotId, pilotName } = await discover(request);
    const res = await request.get(`/comp/${compId}/task/${taskId}/pilot/${pilotId}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(pilotName);
    // One <h1>, and it is the bar's: the pilot's name.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    // The bar's closed menus still leave real links in the markup (issue
    // #863): the trail. The link into the analysis viewer is a row on the
    // page, in the one URL shape that opens with no session (issue #666).
    // React escapes `&` in attributes.
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('aria-label="See this flight"');
    expect(html).toContain(
      `href="/analysis?compId=${compId}&amp;taskId=${taskId}&amp;pilotId=${pilotId}"`
    );
    expect(html).toContain(`href="/api/comp/${compId}/task/${taskId}/igc/${pilotId}/kml"`);
    // Some scoring-explanation prose is present in the server HTML.
    expect(html.toLowerCase()).toMatch(/scored|distance|goal|points/);
    // What was earned and lost is there too, each part leading to its working.
    expect(html).toContain('data-chart="points-split"');
    expect(html).toContain('href="#points-distance"');
    expect(html).toContain('id="points-distance"');
    // The result comes first, then its working; the next pages to open and the
    // facts of record are at the foot (docs/rules.md, "The report card").
    const order = [
      'data-chart="points-split"',
      'id="points-distance"',
      'aria-label="See this flight"',
      "This task in the competition",
      "Scores computed",
      "Terms on this page",
    ].map((mark) => html.indexOf(mark));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The flight charts are the browser's: the server holds their place.
    expect(html).toContain("data-flight-charts");
    expect(html).not.toContain('data-chart="legs"');
    // The map is client-only — no rendered mapbox canvas in the server HTML.
    expect(html).not.toContain("mapboxgl-canvas");
  });

  test("officially published results annotate the pilot page (issue #603)", async ({ request }) => {
    const { compId, taskId, pilotId } = await discover(request);
    // The annotation exists only for imported comps whose official record the
    // seed stored — true of the corryong-cup-2026 fixture this suite seeds.
    // A fallback comp without one should skip, not fail: absence of official
    // data is a data condition, not an SSR defect.
    const scoreRes = await request.get(`/api/comp/${compId}/task/${taskId}/score`);
    expect(scoreRes.ok()).toBeTruthy();
    const score = (await scoreRes.json()) as {
      official_results?: { task_url: string | null; ranks: Record<string, unknown> };
    };
    test.skip(
      !score.official_results?.ranks?.[pilotId],
      "seeded comp carries no official result for this pilot"
    );

    const res = await request.get(`/comp/${compId}/task/${taskId}/pilot/${pilotId}`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    // The foot of the page carries the published standing, linked to the source's own
    // task scores page — in the server HTML, not hydrated in later. React
    // escapes `&` in attributes, so compare against the escaped form.
    expect(html).toContain("Officially:");
    if (score.official_results?.task_url) {
      expect(html).toContain(
        `href="${score.official_results.task_url.replace(/&/g, "&amp;")}"`
      );
    }
  });
});

test.describe("SSR — isolation and fallback", () => {
  test("an invalid/missing comp returns 404 + noindex", async ({ request }) => {
    const res = await request.get("/comp/zzznope", { failOnStatusCode: false });
    expect(res.status()).toBe(404);
    const html = await res.text();
    expect(html).toContain('name="robots" content="noindex"');
  });

  test("/comp?q= is a noindex shell, not a server-rendered list", async ({ request }) => {
    // A search on the competitions page. The results come from
    // /api/comp/search client-side, so there is nothing to server-render —
    // and a search-results URL is not a page for a crawler to keep. Serving
    // the plain shell is also what keeps hydration trivial: no SSR data, so
    // the client creates a fresh root rather than matching against markup the
    // search is about to replace.
    const res = await request.get("/comp?q=kangck");
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).not.toContain('id="__SSR_DATA__"');
    // The bare URL is unaffected — still the real server-rendered list.
    const bare = await request.get("/comp");
    expect(await bare.text()).not.toContain('name="robots" content="noindex"');
  });

  // /submit is here rather than in the noindex list below: it is not under
  // /comp, so _routes.json never hands it to the SSR Function at all — it is a
  // _redirects rewrite to the plain shell, and that is the contract to pin.
  for (const path of ["/u/me", "/submit"]) {
    test(`a non-SSR SPA route (${path}) still serves the plain app shell`, async ({
      request,
    }) => {
      const res = await request.get(path);
      expect(res.ok()).toBeTruthy();
      const html = await res.text();
      expect(html).toContain('<div id="root"></div>');
      expect(html).not.toContain('id="__SSR_DATA__"');
    });
  }

  /**
   * A hard reload of an admin-only / client-only deep URL must still get a
   * usable SPA shell — the Functions fallback path, which `vite dev` never
   * exercises — and must not be indexable, since there is nothing in it for a
   * crawler. (Task analysis is no longer here — it is SSR'd; see below.)
   *
   * One URL per spelt-out form of every entry in COMP_SHELL_ROUTES
   * (web/frontend/src/react/comp-routes.ts), so a shell route added there is
   * covered here without anyone remembering to. The ids are made up on
   * purpose: none of these pages asks the API for anything on the server, so
   * even an id that resolves to nothing must get the shell — never a loader,
   * which would 404 it. That includes `/comp/new` and `/comp/:id/task/new`,
   * which share a public page's shape and must be caught before it.
   */
  const SHELL_EXAMPLE_PARAMS: Record<string, string> = { rowId: "1", group: "scoring" };
  const shellUrls = [
    ...new Set(
      COMP_SHELL_ROUTES.flatMap((r) => compRouteVariants(r.path)).map((variant) =>
        fillCompRoute(variant, (param) => SHELL_EXAMPLE_PARAMS[param] ?? "anything")
      )
    ),
  ];
  for (const path of shellUrls) {
    test(`a hard reload of ${path} serves a noindex app shell`, async ({ request }) => {
      const res = await request.get(path, { failOnStatusCode: false });
      expect(res.status()).toBe(200);
      const html = await res.text();
      expect(html).toContain('<div id="root"></div>');
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).not.toContain('id="__SSR_DATA__"');
    });
  }
});

/**
 * A hidden comp's share link (`/comp/<slug>-<id>_<key>`, lib/slug.ts
 * compUrlId). Dev serves no SSR, so this is the only suite that can see what
 * the Function does with one: render it for anyone holding the key, but never
 * index it or let a shared cache keep it, and redirect into and out of keyed
 * URLs with 302s a browser will not remember past a "Reset link".
 */
test.describe("SSR — a hidden comp's share link", () => {
  // One comp, walked from hidden to published: the order matters, and a
  // retry must start the walk again rather than land on a published comp.
  test.describe.configure({ mode: "serial" });
  const NAME = e2eCompName("SSR share link");
  let admin: APIRequestContext;
  let compId: string;
  let shareKey: string;

  test.beforeAll(async ({ playwright }) => {
    const baseURL = test.info().project.use.baseURL;
    admin = await playwright.request.newContext({ baseURL });
    const signIn = await admin.post("/api/auth/dev-login", {
      data: { name: "SSR Share Link", email: "ssr-share-link@test.local" },
    });
    expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
    // No `test`: a new comp starts hidden, and its creator is told the key.
    const res = await admin.post("/api/comp", { data: { name: NAME, category: "hg" } });
    expect(res.ok(), await res.text()).toBeTruthy();
    const body = (await res.json()) as { comp_id: string; share_key: string };
    compId = body.comp_id;
    shareKey = body.share_key;
    expect(shareKey).toMatch(/^[a-z0-9]{12}$/);
  });

  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  test("the keyed URL server-renders for a visitor, noindex and never shared-cached", async ({
    request,
  }) => {
    const res = await request.get(compPath(`${compId}_${shareKey}`, NAME), { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
    const html = await res.text();
    expect(html).toContain(NAME);
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).toContain("Not yet published.");
  });

  test("the id alone is a 404 for a visitor", async ({ request }) => {
    const res = await request.get(compPath(compId, NAME), { failOnStatusCode: false });
    expect(res.status()).toBe(404);
    expect(await res.text()).not.toContain(NAME);
  });

  test("the home page never names it, not even to its admin", async ({ request }) => {
    for (const reader of [request, admin]) {
      const html = await (await reader.get("/")).text();
      expect(html).toContain('class="comp-row"');
      expect(html).not.toContain(NAME);
      expect(html).not.toContain(shareKey);
    }
  });

  test("its admin is moved onto the keyed URL with a 302, not a 301", async () => {
    const res = await admin.get(compPath(compId, NAME), { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
    expect(new URL(res.headers()["location"]).pathname).toBe(
      compPath(`${compId}_${shareKey}`, NAME)
    );
  });

  test("the scores CSV opens signed out with the key, and is never shared-cached", async ({
    request,
  }) => {
    const res = await request.get(`${compPath(`${compId}_${shareKey}`, NAME)}/scores.csv`);
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
    expect(res.headers()["content-type"]).toContain("text/csv");
  });

  test("once published, a keyed link settles on the clean URL with a 302", async ({
    request,
  }) => {
    const publish = await admin.patch(`/api/comp/${compId}`, { data: { test: false } });
    expect(publish.ok(), await publish.text()).toBeTruthy();
    const res = await request.get(compPath(`${compId}_${shareKey}`, NAME), { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(new URL(res.headers()["location"]).pathname).toBe(compPath(compId, NAME));
  });
});

/**
 * A competition's hazards and areas of interest (docs/area-features.md) are
 * on the waypoints page for every reader, so they are in the server's HTML,
 * like the waypoints: a pilot with a poor connection at launch gets the list
 * with the first response, and a crawler gets it at all. A comp of its own,
 * so the seeded one is left as found.
 */
test.describe("SSR — hazards and areas of interest on the waypoints page", () => {
  const NAME = e2eCompName("SSR hazards");
  let admin: APIRequestContext;
  let compId: string;

  test.beforeAll(async ({ playwright }) => {
    const baseURL = test.info().project.use.baseURL;
    admin = await playwright.request.newContext({ baseURL });
    const signIn = await admin.post("/api/auth/dev-login", {
      data: { name: "SSR Hazards", email: "ssr-hazards@test.local" },
    });
    expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
    const res = await admin.post("/api/comp", { data: { name: NAME, category: "hg" } });
    expect(res.ok(), await res.text()).toBeTruthy();
    compId = ((await res.json()) as { comp_id: string }).comp_id;
    // Public, so a visitor's request renders it.
    expect((await admin.patch(`/api/comp/${compId}`, { data: { test: false } })).ok()).toBeTruthy();
    const waypoints = [
      { code: "ELLIOT", name: "Mt Elliot", latitude: -36.186, longitude: 147.976, altitude: 1100, radius: 400 },
    ];
    expect((await admin.put(`/api/comp/${compId}/waypoints`, { data: { waypoints } })).ok()).toBeTruthy();
    const put = await admin.put(`/api/comp/${compId}/area-features`, {
      data: {
        features: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              id: "f1",
              geometry: {
                type: "LineString",
                coordinates: [
                  [147.976, -36.186],
                  [147.93, -36.195],
                ],
              },
              properties: {
                name: "Elliot powerline",
                description: "Runs down the front face to the plains.",
                layer: "Power lines",
                colour: "#c2185b",
              },
            },
          ],
        },
        source: { kind: "google-my-maps", mid: "1EL6-UKKBs79GKtzDuCr", name: "Corryong hazards", layers: ["Power lines"] },
      },
    });
    expect(put.ok(), await put.text()).toBeTruthy();
  });

  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  test("the list is in the server's HTML, with the map it came from", async ({ request }) => {
    const res = await request.get(`/comp/${compId}/waypoints`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain("Hazards and areas of interest");
    expect(html).toContain("Elliot powerline");
    expect(html).toContain("Runs down the front face to the plains.");
    expect(html).toContain("https://www.google.com/maps/d/viewer?mid=1EL6-UKKBs79GKtzDuCr");
  });

  test("and the page hydrates cleanly with it", async ({ page }) => {
    const isHydrationError = (text: string) =>
      /hydrat|did not match|#418|#423|server rendered/i.test(text);
    const hydrationErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && isHydrationError(msg.text())) hydrationErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      if (isHydrationError(err.message)) hydrationErrors.push(err.message);
    });
    await page.goto(`/comp/${compId}/waypoints`);
    const rows = page.getByRole("grid", { name: "Hazards and areas of interest" }).getByRole("row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Elliot powerline");
    await page.waitForLoadState("networkidle");
    expect(hydrationErrors, hydrationErrors.join("\n")).toHaveLength(0);
  });
});

test.describe("URL canonicalisation (301 to slug-id)", () => {
  test("a bare comp id 301s to the lowercase slugged canonical", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const res = await request.get(`/comp/${compId}`, { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    const loc = new URL(res.headers()["location"]).pathname;
    expect(loc).toBe(compPath(compId, compName));
    expect(loc).toBe(loc.toLowerCase());
    expect(loc.endsWith(`-${compId}`)).toBe(true);
  });

  test("the canonical comp URL serves 200 (no redirect loop)", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const res = await request.get(compPath(compId, compName), { maxRedirects: 0 });
    expect(res.status()).toBe(200);
  });

  test("a bare task URL 301s to the fully-slugged canonical", async ({ request }) => {
    const { compId, taskId } = await discover(request);
    const res = await request.get(`/comp/${compId}/task/${taskId}`, { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    const loc = new URL(res.headers()["location"]).pathname;
    expect(loc).toMatch(new RegExp(`^/comp/[a-z0-9-]+-${compId}/task/[a-z0-9-]+-${taskId}$`));
  });

  test("a mixed-case slug 301s back to the lowercase canonical", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const canonical = compPath(compId, compName);
    test.skip(!canonical.includes("-"), "sample comp name has no slug");
    // Upper-case only the slug portion; the "/comp/" prefix and the id (after
    // the last dash) stay as-is so the route still matches and the id decodes.
    const cut = canonical.lastIndexOf("-");
    const mixed =
      "/comp/" + canonical.slice("/comp/".length, cut).toUpperCase() + canonical.slice(cut);
    const res = await request.get(mixed, { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(new URL(res.headers()["location"]).pathname).toBe(canonical);
  });

  /**
   * The per-task analysis was public and server-rendered at
   * /comp/:c/analysis/task/:t through July–August 2026 before moving under the
   * task. That URL is in the wild, so it must 301 rather than serve a shell —
   * a crawler handed a noindex shell learns only that the page is gone.
   */
  test("the superseded per-task analysis URL 301s to the one under the task", async ({
    request,
  }) => {
    const { compId, taskId } = await discover(request);
    for (const [from, to] of [
      [
        `/comp/${compId}/analysis/task/${taskId}?class=open`,
        `/comp/${compId}/task/${taskId}/analysis`,
      ],
      [
        `/comp/${compId}/analysis/task/${taskId}/similar`,
        `/comp/${compId}/task/${taskId}/analysis/similar`,
      ],
    ]) {
      const res = await request.get(from, { maxRedirects: 0 });
      expect(res.status()).toBe(301);
      const loc = new URL(res.headers()["location"]);
      expect(loc.pathname).toBe(to);
      // The query is the shareable half of these URLs (`?class=`, `?pilot=`).
      expect(loc.search).toBe(from.includes("?") ? "?class=open" : "");
    }
  });

  test("a trailing slash 301s to the canonical (no slash)", async ({ request }) => {
    const { compId, compName } = await discover(request);
    const canonical = compPath(compId, compName);
    const res = await request.get(canonical + "/", { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(new URL(res.headers()["location"]).pathname).toBe(canonical);
  });
});

/**
 * The cold task-analysis path returns `pending` and schedules a background
 * compute, so poll to give it a chance to warm. Callers must still tolerate a
 * pending result — a slow compute must never make a test flaky.
 */
async function warmTaskAnalysis(
  request: APIRequestContext,
  compId: string,
  taskId: string
): Promise<void> {
  const apiUrl = `/api/comp/${compId}/task/${taskId}/analysis`;
  for (let i = 0; i < 20; i++) {
    const r = await request.get(apiUrl);
    if (r.ok()) {
      const b = (await r.json()) as { pending: boolean };
      if (!b.pending) break;
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
}

/**
 * A metric the strategies ranking links to — a behaviour with a correlation —
 * once the task's report is warm. `null` when it never warmed (skip, rather
 * than fail on a slow machine); `undefined` when it is warm and has none.
 */
async function rankedMetric(
  request: APIRequestContext,
  compId: string,
  taskId: string
): Promise<{ id: string; label: string } | null | undefined> {
  await warmTaskAnalysis(request, compId, taskId);
  const report = (await (
    await request.get(`/api/comp/${compId}/task/${taskId}/analysis`)
  ).json()) as {
    pending: boolean;
    classes: Array<{
      report: {
        metrics: Array<{ id: string; label: string; correlation?: unknown; outcome?: boolean }>;
      };
    }>;
  };
  if (report.pending || report.classes.length === 0) return null;
  return report.classes[0].report.metrics.find((m) => m.correlation && !m.outcome);
}

test.describe("SSR — comp & task analysis (public)", () => {
  test("task analysis server-renders (warm content or a pending notice)", async ({
    request,
  }) => {
    const { compId, taskId } = await discover(request);
    await warmTaskAnalysis(request, compId, taskId);

    const res = await request.get(`/comp/${compId}/task/${taskId}/analysis`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    // The defining SSR property: the loader data is embedded in the raw HTML.
    expect(html).toContain('id="__SSR_DATA__"');
    expect(html).toContain("Task analysis —");
    // The bar is there warm or cold: one <h1>, the trail as real links, and
    // at the page's foot the buttons, as real links too.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('aria-label="Next steps"');
    expect(html).toContain("Comp analysis");
    // Branch on the actual server HTML (race-free): warm renders the summary's
    // section boxes and is indexable; cold renders the pending notice and is
    // noindex.
    if (html.includes("Winning strategies")) {
      expect(html).not.toContain('name="robots" content="noindex"');
    } else {
      expect(html.toLowerCase()).toContain("pending");
      expect(html).toContain('name="robots" content="noindex"');
    }
  });

  /**
   * Each section of the task report is its own public page, through the same
   * loader. They carry the substance the chapter page now only summarises, so
   * they are the ones that have to be server-rendered — a client-only shell
   * here would take the whole per-task analysis out of the index.
   */
  test("each section of the task report server-renders under its own title", async ({
    request,
  }) => {
    const { compId, taskId } = await discover(request);
    await warmTaskAnalysis(request, compId, taskId);

    for (const [slug, heading] of [
      ["strategies", "Winning strategies"],
      ["weather", "Weather"],
      ["thermals", "Thermals"],
      ["metrics", "How each pilot flew"],
      ["style", "Flying style"],
      ["method", "How this was measured"],
    ]) {
      const res = await request.get(`/comp/${compId}/task/${taskId}/analysis/${slug}`);
      expect(res.ok(), slug).toBeTruthy();
      const html = await res.text();
      expect(html, slug).toContain('id="__SSR_DATA__"');
      expect(html, slug).toContain(`${heading} —`);
      expect(html.match(/<h1[\s>]/g), slug).toHaveLength(1);
    }
  });

  /**
   * The thermal shapes are most of a stored report and are served from their
   * own route. Only the Thermals section draws them server-side, so only its
   * HTML carries them; every other page of the report leaves them out.
   */
  test("only the Thermals section embeds the thermal shapes", async ({ request }) => {
    const { compId, taskId } = await discover(request);
    await warmTaskAnalysis(request, compId, taskId);

    type Seed = {
      data: {
        analysis: {
          pending: boolean;
          classes: Array<{ report: { thermals?: { shapes: unknown[]; shapeCount?: number } } }>;
        };
        thermals?: { classes: Array<{ thermals: { shapes: unknown[] } | null }> } | null;
      };
    };
    const seed = async (path: string): Promise<{ html: string; seed: Seed }> => {
      const html = await (await request.get(path)).text();
      const json = html.match(/<script type="application\/json" id="__SSR_DATA__">([\s\S]*?)<\/script>/);
      expect(json, path).not.toBeNull();
      return { html, seed: JSON.parse(json![1]) as Seed };
    };
    const base = `/comp/${compId}/task/${taskId}/analysis`;

    for (const path of [base, `${base}/strategies`, `${base}/weather`]) {
      const { seed: s } = await seed(path);
      expect(s.data.thermals, path).toBeUndefined();
      for (const cls of s.data.analysis.classes) {
        expect(cls.report.thermals?.shapes ?? [], path).toEqual([]);
      }
    }

    const { html, seed: s } = await seed(`${base}/thermals`);
    test.skip(s.data.analysis.pending, "the report never warmed");
    const count = s.data.analysis.classes[0]?.report.thermals?.shapeCount ?? 0;
    expect(s.data.thermals?.classes[0]?.thermals?.shapes ?? []).toHaveLength(count);
    // Drawn on the server, not only after hydration.
    if (count > 0) expect(html).toContain('aria-label="Reconstructed thermals"');
  });

  test("an unknown section of the task report is a 404 noindex shell", async ({
    request,
  }) => {
    const { compId, taskId } = await discover(request);
    const res = await request.get(
      `/comp/${compId}/task/${taskId}/analysis/nonsense`,
      { failOnStatusCode: false }
    );
    expect(res.status()).toBe(404);
    expect(await res.text()).toContain('name="robots" content="noindex"');
  });

  /**
   * One metric's chart at full size (#815) — a page where it was an overlay.
   * Server-rendered through the section loader so a shared link opens on the
   * chart, but always noindexed: it is a bigger copy of a chart the
   * strategies page already shows. A segment no metric answers to is a real
   * 404 once the report is in; and the legacy /analysis/task/ redirect must
   * not catch it.
   */
  test("a metric's full-size chart server-renders, noindexed; an unknown one 404s", async ({
    request,
    page,
  }) => {
    const { compId, taskId } = await discover(request);
    const ranked = await rankedMetric(request, compId, taskId);
    test.skip(ranked === null, "the report never warmed");
    expect(ranked, "a warm report with no ranked metric").toBeDefined();
    const metric = ranked!;
    const url = `/comp/${compId}/task/${taskId}/analysis/metrics/${metricSegment(metric.id)}`;

    const res = await request.get(url);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain('id="__SSR_DATA__"');
    expect(html).toContain(`${metric.label} —`);
    expect(html).toContain('name="robots" content="noindex"');
    // The chart itself is in the server's HTML, not only after hydration.
    expect(html).toContain('role="group"');

    const missing = await request.get(
      `/comp/${compId}/task/${taskId}/analysis/metrics/no-such-metric`,
      { failOnStatusCode: false }
    );
    expect(missing.status()).toBe(404);
    expect(await missing.text()).toContain('name="robots" content="noindex"');

    // And it hydrates cleanly (see "hydration is clean" below for why both
    // channels are listened on).
    const isHydrationError = (text: string) =>
      /hydrat|did not match|#418|#423|server rendered/i.test(text);
    const hydrationErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && isHydrationError(msg.text())) {
        hydrationErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      if (isHydrationError(err.message)) hydrationErrors.push(err.message);
    });
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: metric.label })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(hydrationErrors, hydrationErrors.join("\n")).toHaveLength(0);
  });

  test("comp analysis server-renders with a title and SSR data", async ({
    request,
  }) => {
    const { compId, compName } = await discover(request);
    const res = await request.get(`/comp/${compId}/analysis`);
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain('id="__SSR_DATA__"');
    expect(html).toContain(`Comp analysis — ${compName}`);
    // The strip of section links is gone (issue #863): the competition's
    // other pages are in the bar's title menu, and the way back to the
    // competition is a real link in the markup.
    expect(html).not.toContain('aria-label="Sections"');
    expect(html).toContain('aria-label="Breadcrumb"');
    // One <h1>, and it is the bar's.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  test("comp analysis of an invalid comp is a 404 noindex shell", async ({ request }) => {
    const res = await request.get("/comp/zzznope/analysis", { failOnStatusCode: false });
    expect(res.status()).toBe(404);
    const html = await res.text();
    expect(html).toContain('name="robots" content="noindex"');
  });

  /**
   * The query string is part of the rendered location, not just a client-side
   * afterthought. The server used to render the pathname alone, so `?class=`
   * came back as the FIRST class no matter what the link asked for — and the
   * client, which does read the query, then hydrated a different tree.
   *
   * The COMP report, not a task's: the sample comp's classes fly different
   * tasks, so a task report only ever has the one class and `?class=` there
   * can never differ from the default. The comp aggregate carries every class
   * that has a warm task report, so this warms until a second one appears.
   *
   * Asserted on the print-only "Pilot class: X" line, which states the
   * selection as markup (the select itself carries it only as a DOM property).
   */
  test("a ?class= deep link server-renders that class, not the default", async ({
    request,
  }) => {
    test.slow(); // warms several task reports before it can assert anything
    const { compId } = await discover(request);

    // Reading the comp endpoint schedules revalidation for each cold task, so
    // polling it is also what warms it.
    let classes: string[] = [];
    for (let i = 0; i < 45; i++) {
      const r = await request.get(`/api/comp/${compId}/analysis`);
      if (r.ok()) {
        const b = (await r.json()) as {
          classes: Array<{ pilot_class: string }>;
          pending_task_count: number;
        };
        classes = b.classes.map((c) => c.pilot_class);
        // Two is all this needs; and once nothing is pending, no further
        // polling can add a class.
        if (classes.length >= 2 || b.pending_task_count === 0) break;
      }
      await new Promise((res) => setTimeout(res, 2000));
    }
    test.skip(
      classes.length < 2,
      `comp has ${classes.length} warm class(es) — nothing to switch to`
    );

    // The second class: asking for the first proves nothing, since that is
    // what the broken server rendered too.
    const wanted = classes[1];
    const res = await request.get(
      `/comp/${compId}/analysis?class=${encodeURIComponent(wanted)}`
    );
    expect(res.ok()).toBeTruthy();
    const html = await res.text();
    expect(html).toContain(`<strong>${wanted}</strong>`);
  });
});

// The image of the tracks on the home page's map (functions/home-tracks.svg.ts).
// The local stack paints no picture for it to lie on, so what can be checked
// here is that the address reaches its Function and that a miss is never kept.
test("the home page's tracks are answered by their Function", async ({ request }) => {
  const res = await request.get("/home-tracks.svg?map=00&winner=aa&scheme=light");
  expect(res.status()).toBe(404);
  expect(res.headers()["cache-control"]).toBe("no-store");
  expect(await res.text()).toBe("No such map\n");
});

test.describe("sitemap", () => {
  test("lists the static pages and each public comp's top-level surfaces", async ({
    request,
  }) => {
    const { compId } = await discover(request);
    const res = await request.get("/sitemap.xml");
    expect(res.ok()).toBeTruthy();
    expect(res.headers()["content-type"]).toContain("xml");
    const xml = await res.text();
    const origin = new URL(res.url()).origin;

    // The evergreen static content pages (the SEO-valuable ones).
    for (const path of ["/", "/about", "/scoring", "/scoring/gap", "/scoring/open-distance"]) {
      expect(xml).toContain(`<loc>${origin}${path}</loc>`);
    }
    // The comp list + this comp's hub, scores, and (GAP) comp analysis — all
    // as canonical `${slug}-${id}` URLs (the form the SSR Function 301s to).
    const { compName } = await discover(request);
    expect(xml).toContain(`<loc>${origin}/comp</loc>`);
    expect(xml).toContain(`<loc>${origin}${compPath(compId, compName)}</loc>`);
    expect(xml).toContain(`<loc>${origin}${compScoresPath(compId, compName)}</loc>`);
    expect(xml).toContain(`<loc>${origin}${compAnalysisPath(compId, compName)}</loc>`);
    // Deliberately NOT listed: per-task and per-pilot deep pages, waypoints.
    expect(xml).not.toContain("/task/");
    expect(xml).not.toContain("/pilot/");
    expect(xml).not.toContain("/waypoints");
    // Every lastmod is a bare date (YYYY-MM-DD), never a full datetime — the
    // creation_date fallback is an ISO timestamp and must be normalized.
    expect(xml).not.toMatch(/<lastmod>[^<]*T/);
    for (const m of xml.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)) {
      expect(m[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

/**
 * The hydration errors a page reports from here on. Call it before `goto`.
 *
 * Listens on BOTH channels. This harness serves a production build, where
 * hydrateRoot's default onRecoverableError hands a mismatch to
 * window.reportError: it arrives as "Minified React error #418" on
 * `pageerror` and never reaches `console` at all. Listening on `console`
 * alone passed every page with a planted mismatch (#744). `console` stays
 * for a development build, which logs the full message there.
 */
function collectHydrationErrors(page: Page): string[] {
  const isHydrationError = (text: string) =>
    /hydrat|did not match|#418|#423|server rendered/i.test(text);
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && isHydrationError(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    if (isHydrationError(err.message)) errors.push(err.message);
  });
  return errors;
}

/**
 * These assert no hydration mismatch on the real hydrated pages. NOTE the
 * corpus caveat: the seeded sample comp is Australian, and `AEST`/`AEDT`
 * resolve identically on the workerd SSR runtime and in the browser, so this
 * harness alone would NOT catch a zone whose ICU `timeZoneName: "short"`
 * abbreviation diverges between the two runtimes (e.g. Europe/Bucharest →
 * "EEST" on workerd but "GMT+3" in some browsers — the bug that motivated the
 * deferred-enrichment fix). That whole class is instead prevented structurally:
 * SSR-rendered instants render the tzdata offset alone until mounted (see
 * lib/time.ts `zoneLabel`/`buildZoneCycle` + lib/use-mounted.ts), pinned by the
 * "unenriched (SSR)" cases in lib/time.test.ts. Keep both guards.
 */
test.describe("SSR — hydration is clean (real browser)", () => {
  for (const path of [
    "/comp",
    ":compHub",
    ":scores",
    ":waypoints",
    ":task",
    ":pilot",
    ":compAnalysis",
    ":taskAnalysis",
    ":taskStrategies",
    // The weather section: two cards of charts drawn at a width measured
    // after mount, which the server cannot know.
    ":taskWeather",
    // A leaf under a section (#815): SSR'd through the section's loader, with
    // its own chart in the server's HTML.
    ":taskMetricChart",
    // WITH a query string. Not the guard for the pathname-only SSR bug — both
    // of these passed while it was live (the "?class= deep link" test above is
    // what catches that). They are here because no URL in this list carried a
    // query at all, so the whole "a query-bearing URL hydrates cleanly" case
    // was unexercised — and the next query-driven view will need it.
    ":scoresByTask",
    ":scoresTop3ByClass",
    ":pilotScores",
    ":compAnalysisByClass",
    // The submit page: not SSR'd, but it is in the Shell, so the nav and the
    // account slot hydrate around it like anywhere else.
    "/submit",
  ] as const) {
    test(`no hydration mismatch on ${path}`, async ({ page, request }) => {
      const d = await discover(request);
      // A class the comp actually has, so the query is not silently discarded
      // as unknown by both sides (which would agree, and prove nothing).
      const cls = d.pilotClasses[d.pilotClasses.length - 1];
      // The metric chart needs a real metric, so a warm report to name one.
      let metricChart = "";
      if (path === ":taskMetricChart") {
        const metric = await rankedMetric(request, d.compId, d.taskId);
        test.skip(metric === null, "the report never warmed");
        expect(metric, "a warm report with no ranked metric").toBeDefined();
        metricChart = taskAnalysisMetricPath(d.compId, null, d.taskId, null, metric!.id);
      }
      const urls: Record<typeof path, string> = {
        "/comp": "/comp",
        ":compHub": `/comp/${d.compId}`,
        ":scores": `/comp/${d.compId}/scores`,
        ":waypoints": `/comp/${d.compId}/waypoints`,
        ":task": `/comp/${d.compId}/task/${d.taskId}`,
        ":pilot": `/comp/${d.compId}/task/${d.taskId}/pilot/${d.pilotId}`,
        ":compAnalysis": `/comp/${d.compId}/analysis`,
        ":taskAnalysis": `/comp/${d.compId}/task/${d.taskId}/analysis`,
        ":taskStrategies": `/comp/${d.compId}/task/${d.taskId}/analysis/strategies`,
        ":taskWeather": `/comp/${d.compId}/task/${d.taskId}/analysis/weather`,
        ":taskMetricChart": metricChart,
        ":scoresByTask": `/comp/${d.compId}/scores?task=${d.taskId}`,
        ":scoresTop3ByClass": `/comp/${d.compId}/scores?view=top3${
          cls ? `&class=${encodeURIComponent(cls)}` : ""
        }`,
        ":pilotScores": `/comp/${d.compId}/scores/${d.pilotId}`,
        ":compAnalysisByClass": `/comp/${d.compId}/analysis${
          cls ? `?class=${encodeURIComponent(cls)}` : ""
        }`,
        "/submit": "/submit",
      };
      const url = urls[path];

      const hydrationErrors = collectHydrationErrors(page);
      await page.goto(url);
      // Give hydration a beat to run and surface any mismatch.
      await page.waitForLoadState("networkidle");
      expect(hydrationErrors, hydrationErrors.join("\n")).toHaveLength(0);
    });
  }
});

/**
 * An organiser's competition page. The server knows who the visitor is, so it
 * renders the organiser's view, but it cannot know what their browser
 * remembers: that the setup guide or the wrap-up card was put away. Every
 * page above is opened signed out, so none of them would show a mismatch here
 * (#1069). A comp of its own, hidden, closed and with a route, so both cards
 * are due.
 */
test.describe("SSR — the cards an organiser has put away", () => {
  const GUIDE = "Set up your competition";
  const WRAP_UP = "Keep a record of the results";
  let admin: APIRequestContext;
  let compId: string;

  test.beforeAll(async ({ playwright }) => {
    const baseURL = test.info().project.use.baseURL;
    admin = await playwright.request.newContext({ baseURL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
    const res = await admin.post("/api/comp", {
      data: {
        name: e2eCompName("SSR organiser cards"),
        category: "hg",
        pilot_classes: ["open"],
        close_date: "2026-01-07",
        test: true,
      },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    compId = ((await res.json()) as { comp_id: string }).comp_id;
    const turnpoint = (name: string, lat: number, lon: number) => ({
      radius: 400,
      waypoint: { name, lat, lon, altSmoothed: 400 },
    });
    const task = await admin.post(`/api/comp/${compId}/task`, {
      data: {
        name: "Day 1",
        task_date: "2026-01-05",
        pilot_classes: ["open"],
        xctsk: {
          taskType: "CLASSIC",
          version: 1,
          turnpoints: [
            { type: "TAKEOFF", ...turnpoint("ELLIOT", -36.186, 147.976) },
            turnpoint("KANGCK", -36.27, 147.9),
          ],
        },
      },
    });
    expect(task.ok(), await task.text()).toBeTruthy();
  });

  test.afterAll(async () => {
    if (compId) await admin.delete(`/api/comp/${compId}`);
    await admin.dispose();
  });

  for (const { remembered, key, shown, gone } of [
    { remembered: "nothing", key: null, shown: [GUIDE, WRAP_UP], gone: [] },
    { remembered: "the guide hidden", key: "setup-guide-hidden", shown: [WRAP_UP], gone: [GUIDE] },
    { remembered: "the wrap-up hidden", key: "wrap-up-hidden", shown: [GUIDE], gone: [WRAP_UP] },
    { remembered: "the record downloaded", key: "wrap-up-saved", shown: [GUIDE], gone: [WRAP_UP] },
  ]) {
    test(`no hydration mismatch with ${remembered}`, async ({ page }) => {
      const signIn = await page.request.post("/api/auth/dev-login", { data: SUPER_ADMIN });
      expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
      if (key) {
        await page.addInitScript((k) => localStorage.setItem(k, "1"), `glidecomp:${key}:${compId}`);
      }
      const hydrationErrors = collectHydrationErrors(page);
      const res = await page.goto(`/comp/${compId}`);
      // The server did render the organiser's view, or this proves nothing.
      expect(await res!.text()).toContain("Who is registered");
      for (const name of shown) await expect(page.getByRole("heading", { name })).toBeVisible();
      await page.waitForLoadState("networkidle");
      for (const name of gone) await expect(page.getByRole("heading", { name })).toHaveCount(0);
      expect(hydrationErrors, hydrationErrors.join("\n")).toHaveLength(0);
    });
  }
});

/**
 * The organiser's mark on a task's scores (comp/ScoresMark.tsx, #1052): in the
 * server's HTML on each page that shows them, hydrated with no mismatch over
 * its times, and in the results record's data.
 */
test.describe("SSR — provisional and official scores", () => {
  let admin: APIRequestContext;
  let comp: ScoredComp;
  const PILOT = FLYING_PILOTS[0].name;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(120_000);
    const baseURL = test.info().project.use.baseURL;
    admin = await playwright.request.newContext({ baseURL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
    comp = await createScoredComp(admin, "SSR scores mark");
    await readFreshScore(admin, comp);
  });

  test.afterAll(async () => {
    if (comp?.compId) await admin.delete(`/api/comp/${comp.compId}`);
    await admin.dispose();
  });

  async function setMark(scores_mark: unknown) {
    const res = await admin.patch(`/api/comp/${comp.compId}/task/${comp.taskId}`, { data: { scores_mark } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }

  /** Each page that shows the task's scores, with the server's HTML as text. */
  async function expectOnEveryPage(page: Page, said: RegExp[]) {
    const task = `/comp/${comp.compId}/task/${comp.taskId}`;
    for (const url of [
      task,
      `${task}/pilot/${comp.pilotIds.get(PILOT)}`,
    ]) {
      const html = (await (await page.request.get(url)).text()).split('id="__SSR_DATA__"')[0];
      const text = html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "");
      for (const words of said) expect(text, url).toMatch(words);
      const hydrationErrors = collectHydrationErrors(page);
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      expect(hydrationErrors, `${url}\n${hydrationErrors.join("\n")}`).toHaveLength(0);
    }
  }

  test("are in the HTML, and the results record has them", async ({ page }) => {
    test.setTimeout(120_000);
    await setMark({ status: "provisional", complaints_close_at: "2020-12-12T09:30:00Z" });
    await expectOnEveryPage(page, [/Provisional/, /Complaints close: 12 Dec 2020, 20:30/]);

    await setMark({ status: "official" });
    const penalty = await admin.patch(
      `/api/comp/${comp.compId}/task/${comp.taskId}/igc/${comp.pilotIds.get(PILOT)}`,
      { data: { penalty_points: 10, penalty_reason: "Airspace" } }
    );
    expect(penalty.ok(), await penalty.text()).toBeTruthy();
    await readFreshScore(admin, comp);
    await expectOnEveryPage(page, [/Official/, /The scores have changed since they were made official\./]);

    const pdf = await admin.get(`/comp/${comp.compId}/scores.pdf`);
    expect(pdf.status()).toBe(200);
    const { attachments } = await readRecord(await pdf.body());
    const json = JSON.parse(attachments.get("competition.json")!.text);
    expect(json.tasks[0].scored.scores_mark).toMatchObject({ status: "official", changed_classes: ["open"] });
  });
});

/**
 * The open-distance diagram's tracklogs (comp/use-open-distance-traces.ts):
 * the server's HTML draws each flight's straight line and no track, and the
 * browser fetches every pilot's tracklog after hydration and swaps them in,
 * with no mismatch. Against the bundled "Big Chip" open-distance fixture,
 * seeded here when the store does not have it. It is hidden, so a visitor
 * opens it through its keyed URL, and the bundle request carries the key.
 */
test.describe("SSR — the open-distance diagram's tracklogs", () => {
  let taskUrl: string;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(300_000);
    const baseURL = test.info().project.use.baseURL;
    const admin = await playwright.request.newContext({ baseURL });
    const signIn = await admin.post("/api/auth/dev-login", { data: SUPER_ADMIN });
    expect(signIn.ok(), `dev-login failed: ${signIn.status()}`).toBeTruthy();
    const find = async () => {
      const res = await admin.get("/api/comp");
      const comps = res.ok()
        ? ((await res.json()) as { comps: Array<{ comp_id: string; name: string }> }).comps
        : [];
      return comps.find((c) => c.name === "Big Chip");
    };
    let comp = await find();
    if (!comp) {
      execSync("bun run seed big-chip", { stdio: "inherit", timeout: 240_000 });
      comp = await find();
    }
    expect(comp, 'the seeded comp "Big Chip"').toBeDefined();
    const detail = (await (await admin.get(`/api/comp/${comp!.comp_id}`)).json()) as {
      share_key: string;
      tasks: Array<{ task_id: string }>;
    };
    const taskId = detail.tasks[0].task_id;
    await expect
      .poll(async () => (await admin.get(`/api/comp/${comp!.comp_id}/task/${taskId}/score`)).status(), {
        timeout: 120_000,
      })
      .toBe(200);
    taskUrl = `/comp/${comp!.comp_id}_${detail.share_key}/task/${taskId}`;
    await admin.dispose();
  });

  test("the server draws straight lines and no track", async ({ request }) => {
    const res = await request.get(taskUrl);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-tracks="0"');
    expect(html).toMatch(/data-flight="/);
    expect(html).not.toMatch(/data-track="/);
  });

  test("the browser swaps the tracklogs in after hydration, with no mismatch", async ({ page }) => {
    const isHydrationError = (text: string) =>
      /hydrat|did not match|#418|#423|server rendered/i.test(text);
    const hydrationErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && isHydrationError(msg.text())) hydrationErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      if (isHydrationError(err.message)) hydrationErrors.push(err.message);
    });
    const bundle = page.waitForResponse((res) => res.url().includes("/diagram-tracks"));
    await page.goto(taskUrl);
    expect((await bundle).status()).toBe(200);
    const diagram = page.getByRole("img", { name: /^Open distance from / });
    await expect
      .poll(async () => Number(await diagram.getAttribute("data-tracks")), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(diagram.locator("path[data-track]").first()).toBeAttached();
    expect(hydrationErrors, hydrationErrors.join("\n")).toHaveLength(0);
  });
});

/**
 * The sign-in page's "Last used" pill after a Google sign-in
 * (web/frontend/src/auth/last-sign-in.ts), against the built output. The
 * first version recorded Google when "who is signed in" was next answered;
 * production answers that from the SSR'd /comp's payload, the dev server
 * never does, and so last-used-sign-in.spec.ts passed while production never
 * once moved the pill. This runs the same flow where /comp really is SSR'd.
 */
test.describe("SSR — the sign-in page's Last used pill", () => {
  test("a Google sign-in landing on the SSR'd /comp moves the pill to Google", async ({
    page,
  }) => {
    await page.goto("/signin");
    await page.evaluate(() => localStorage.setItem("glidecomp:last-sign-in", "email"));
    await page.reload();
    const pill = (name: RegExp) =>
      page.getByRole("button", { name }).getByTestId("last-used-pill");
    await expect(pill(/Email me a sign-in code/)).toBeVisible();

    // Stand in for the OAuth round trip: a real session, then the requested
    // callbackURL, as better-auth does on success.
    await page.route("**/api/auth/sign-in/social", async (route) => {
      const { callbackURL } = route.request().postDataJSON() as { callbackURL: string };
      const res = await page.request.post("/api/auth/dev-login", {
        data: { name: "SSR Last Used", email: "ssr-last-used@test.local" },
      });
      expect(res.ok(), `dev-login failed: ${res.status()}`).toBeTruthy();
      await route.fulfill({ json: { url: callbackURL, redirect: true } });
    });
    await page.getByRole("button", { name: /Continue with Google/ }).click();
    // Parsed, not only arrived at: the URL changes when the navigation commits,
    // and the data block read below is at the end of the HTML.
    await page.waitForURL(/\/comp$/, { waitUntil: "domcontentloaded" });

    // The production shape: the destination arrived with the user already in
    // its SSR payload.
    const seeded = await page.evaluate(
      () =>
        (JSON.parse(document.getElementById("__SSR_DATA__")?.textContent ?? "null") as {
          user?: unknown;
        } | null)?.user ?? null
    );
    expect(seeded, "expected /comp to seed a signed-in user from SSR").not.toBeNull();

    await page.context().clearCookies();
    await page.goto("/signin");
    await expect(pill(/Continue with Google/)).toHaveText("Last used");
    await expect(pill(/Email me a sign-in code/)).toHaveCount(0);
  });
});

/**
 * Who the visitor is, as the SSR Function works it out
 * (functions/comp/[[path]].ts → fetchVisitor). Usually from auth-api's signed
 * `session_data` cookie, checked with the public key and with no auth hop.
 * When that cookie has expired it falls back to /api/auth/me, and the fresh
 * cookie /me issues must reach the browser on the PAGE's response, or every
 * later page (and its competition-api calls) would pay the hop again.
 */
test.describe("SSR — the visitor from the session cookie cache", () => {
  const seededUser = (page: import("@playwright/test").Page) =>
    page.evaluate(
      () =>
        (JSON.parse(document.getElementById("__SSR_DATA__")?.textContent ?? "null") as {
          user?: { email?: string } | null;
        } | null)?.user ?? null
    );

  test("an expired cache cookie is re-issued on the SSR'd page", async ({ page }) => {
    const res = await page.request.post("/api/auth/dev-login", {
      data: { name: "SSR Cache", email: "ssr-cache@test.local" },
    });
    expect(res.ok(), `dev-login failed: ${res.status()}`).toBeTruthy();

    // With the cache cookie: answered from it.
    await page.goto("/comp");
    expect(await seededUser(page)).toMatchObject({ email: "ssr-cache@test.local" });

    // Without it (as after its five minutes are up): /me decides, and the
    // page hands the browser a fresh one.
    const context = page.context();
    const withoutCache = (await context.cookies()).filter(
      (c) => !c.name.endsWith("session_data")
    );
    await context.clearCookies();
    await context.addCookies(withoutCache);

    const pageRes = await page.goto("/comp");
    expect(pageRes?.headers()["cache-control"]).toBe("private, no-store");
    expect(await seededUser(page)).toMatchObject({ email: "ssr-cache@test.local" });
    const names = (await context.cookies()).map((c) => c.name);
    expect(names.some((n) => n.endsWith("session_data"))).toBe(true);
  });

  test("a visitor with only non-auth cookies is anonymous and cacheable", async ({
    page,
  }) => {
    const url = new URL(test.info().project.use.baseURL ?? "http://localhost:3100");
    await page.context().addCookies([
      { name: "_ga", value: "GA1.1.123", domain: url.hostname, path: "/" },
    ]);
    const res = await page.goto("/comp");
    expect(res?.headers()["cache-control"]).not.toContain("private");
    expect(await seededUser(page)).toBeNull();
  });
});

/**
 * The Content-Security-Policy is ENFORCED (web/frontend/src/security-headers.ts),
 * so a violation is a broken page, not a log line. This is the one suite that
 * can see it: it serves the built dist/ through the real Pages runtime, which
 * applies public/_headers to static pages, and the SSR Function's pages get the
 * same headers from functions/_middleware.ts. The dev server behind
 * `test:e2e` sends no CSP at all.
 *
 * Two checks: the built HTML carries no inline script (fast, names the file),
 * and a real browser loading each kind of page reports no violation — which
 * also catches what a scan can't, like a new third-party host or eval().
 *
 * The analysis page and the replay also carry Trusted Types, REPORT-ONLY
 * (security review A4). A report-only violation fires the same
 * `securitypolicyviolation` event, so the same check covers it here, in the
 * production build; e2e/trusted-types.spec.ts drives both pages with it
 * enforced.
 */
test.describe("Content-Security-Policy", () => {
  const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "web", "frontend", "dist");

  function htmlFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return htmlFiles(p);
      return e.name.endsWith(".html") ? [p] : [];
    });
  }

  test("no built page carries an inline script or on*= handler", () => {
    const files = htmlFiles(DIST);
    // The static pages are built too, not just the SPA shell.
    expect(files.map((f) => f.slice(DIST.length))).toContain("/scoring/gap/index.html");
    const found = files.flatMap((f) =>
      findInlineScripts(readFileSync(f, "utf8")).map((x) => `${f.slice(DIST.length)}: ${x.snippet}`)
    );
    expect(found, found.join("\n")).toEqual([]);
  });

  const PAGES = [
    // Static pages (Astro), served with public/_headers.
    "/",
    "/about",
    "/legal",
    "/scoring",
    "/scoring/gap",
    "/scoring/open-distance",
    "/scoring/data-cleaning",
    "/scoring/track-validity",
    "/organisers",
    "/organisers/fix",
    "/no-such-page",
    // The SPA shell via a _redirects rewrite.
    "/submit",
    // The SSR Function's pages, which get the headers from the middleware.
    "/comp",
    ":compHub",
    ":scores",
    ":waypoints",
    ":task",
    ":pilot",
    ":taskAnalysis",
    ":compAnalysis",
    // The analysis page's one anonymous URL shape (issue #666), and the
    // replay — the two pages that also carry Trusted Types.
    ":analysis",
    "/replay",
  ] as const;
  const TRUSTED_TYPES_PAGES: ReadonlySet<string> = new Set([":analysis", "/replay"]);

  for (const path of PAGES) {
    test(`${path} is served the policy and violates nothing`, async ({ page, request }) => {
      let url: string = path;
      if (path.startsWith(":")) {
        const d = await discover(request);
        url = {
          ":compHub": `/comp/${d.compId}`,
          ":scores": `/comp/${d.compId}/scores`,
          ":waypoints": `/comp/${d.compId}/waypoints`,
          ":task": `/comp/${d.compId}/task/${d.taskId}`,
          ":pilot": `/comp/${d.compId}/task/${d.taskId}/pilot/${d.pilotId}`,
          ":taskAnalysis": `/comp/${d.compId}/task/${d.taskId}/analysis`,
          ":compAnalysis": `/comp/${d.compId}/analysis`,
          ":analysis": `/analysis?compId=${d.compId}&taskId=${d.taskId}&pilotId=${d.pilotId}`,
        }[path];
      }

      // Registered before any page script runs, so nothing escapes it.
      await page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { __cspViolations: string[] }).__cspViolations = seen;
        document.addEventListener("securitypolicyviolation", (e) => {
          seen.push(`${e.disposition} ${e.effectiveDirective} blocked ${e.blockedURI || "(inline)"} "${e.sample}" at ${e.sourceFile}:${e.lineNumber}`);
        });
      });

      const res = await page.goto(url);
      expect(res, url).not.toBeNull();
      expect(res!.headers()["content-security-policy"], url).toBe(CONTENT_SECURITY_POLICY);
      expect(res!.headers()["content-security-policy-report-only"], url).toBe(
        TRUSTED_TYPES_PAGES.has(path) ? TRUSTED_TYPES_REPORT_ONLY_POLICY : undefined
      );
      await page.waitForLoadState("networkidle");

      const violations = await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations
      );
      expect(violations, `${url}:\n${violations.join("\n")}`).toEqual([]);
    });
  }
});

/**
 * Every map carries a "Find my location" button (the Geolocate control in
 * src/analysis/mapbox-provider.ts). Before it enables itself it asks the
 * browser one question: is geolocation "denied"? Under
 * `Permissions-Policy: geolocation=()` Chromium answers yes without asking the
 * reader, so the button was dead in Chrome, Edge and on Android. It worked on
 * an iPhone, whose browser did not enforce the header, and that hid the fault
 * (2026-11-15; see PERMISSIONS_POLICY in web/frontend/src/security-headers.ts).
 *
 * Only this suite can see it: the dev server behind `test:e2e` sends no
 * security headers. The build here has no Mapbox token, so no map is
 * constructed and there is no button to look at. The test asks the browser the
 * button's own question, on one page for each way a page gets its headers.
 */
test.describe("Permissions-Policy", () => {
  const PAGES = [
    // The SSR Function's page with a map, which gets the headers from the middleware.
    ":waypoints",
    // The analysis page, a static file served with public/_headers.
    ":analysis",
    // The SPA shell via a _redirects rewrite. A reader who goes on from here to
    // a map by an in-app link stays in this document, under this policy.
    "/submit",
  ] as const;

  for (const path of PAGES) {
    test(`${path} may ask for the reader's location, and for nothing else`, async ({ page, request }) => {
      let url: string = path;
      if (path.startsWith(":")) {
        const d = await discover(request);
        url = {
          ":waypoints": `/comp/${d.compId}/waypoints`,
          ":analysis": `/analysis?compId=${d.compId}&taskId=${d.taskId}&pilotId=${d.pilotId}`,
        }[path as ":waypoints" | ":analysis"];
      }

      const res = await page.goto(url);
      const served = `${url} was served "Permissions-Policy: ${res?.headers()["permissions-policy"]}"`;
      const state = (name: string) =>
        page.evaluate((n) => navigator.permissions.query({ name: n as PermissionName }).then((p) => p.state), name);

      // mapbox-gl's own test: any answer but "denied" enables the button. The
      // browser still asks the reader before it gives a position.
      expect(await state("geolocation"), served).not.toBe("denied");
      // Nothing was opened beside it, and a page that lost the header
      // altogether fails here.
      expect(await state("microphone"), served).toBe("denied");
      expect(await state("camera"), served).toBe("denied");
    });
  }
});

/**
 * A tab that outlived a deploy (lib/stale-deploy.ts, AppErrorBoundary). Every
 * deploy renames the hashed chunks, so the old app asks for files that no
 * longer exist. It must reload itself onto the new deploy ONCE, and if the
 * chunk is still missing after that, apologise rather than show a blank page.
 * Against the built output, because the dev server has no hashed chunks.
 */
test.describe("SSR — a tab that outlived a deploy", () => {
  test("reloads once for a missing chunk, then apologises", async ({ page }) => {
    await page.goto("/comp");
    await expect(page.getByRole("link", { name: /Corryong Cup/ })).toBeVisible();

    // The sign-in page's chunk is gone, as after a deploy. Its import goes
    // through Vite's preload helper (it has dependencies to preload), which is
    // where `vite:preloadError` comes from.
    await page.route(/\/assets\/SignIn-[\w-]+\.js$/, (route) =>
      route.fulfill({ status: 404, body: "Not found" })
    );
    // Hold the reload back, as a slow network would, so the old page has time
    // to show whatever it does while the reload is under way.
    await page.route("**/signin", async (route) => {
      if (route.request().resourceType() === "document") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await route.continue();
    });
    let loads = 0;
    page.on("load", () => loads++);
    const thrown: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /Error:/.test(message.text())) thrown.push(message.text());
    });

    // A client-side navigation to a lazy route, as a click in the old app would.
    await page.evaluate(() => {
      history.pushState({}, "", "/signin");
      dispatchEvent(new PopStateEvent("popstate"));
    });

    await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
    // The one automatic reload happened; the loop guard stopped a second.
    expect(loads).toBe(1);
    await expect(page.getByRole("button", { name: "Reload page" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the home page" })).toHaveAttribute(
      "href",
      "/"
    );
    // Nothing failed but the chunk. Cancelling Vite's event once made the
    // import resolve to `undefined`, and `lazyNamed()` threw reading
    // `undefined.SignIn` while the reload was under way (#1019).
    expect(thrown.filter((text) => !/dynamically imported module/.test(text))).toEqual([]);
  });

  /**
   * The same failure when nothing is stale (#1058). A reader goes on to
   * another page while part of this one is still loading, and Safari drops
   * that import. Chromium keeps it, so it is dropped here by hand, once the
   * next page has been asked for. Reloading for it cancelled the way out.
   */
  test("an import dropped as the page leaves does not reload it", async ({ page, request }) => {
    const d = await discover(request);
    const reportCard = `/comp/${d.compId}/task/${d.taskId}/pilot/${d.pilotId}`;

    let leave = () => {};
    const leaving = new Promise<void>((resolve) => (leave = resolve));
    let asked = 0;
    // The report card's flight charts, which it loads as they come near.
    await page.route(/\/assets\/FlightCharts-[\w-]+\.js$/, async (route) => {
      asked++;
      await leaving;
      await route.abort("aborted");
    });
    const documents: string[] = [];
    // Hold the next page back, so this one is still here when the import fails.
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") return route.fallback();
      const { pathname } = new URL(route.request().url());
      documents.push(pathname);
      if (pathname === "/about") {
        leave();
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      // A reload cancels the navigation this answers.
      await route.continue().catch(() => {});
    });
    const uncaught: string[] = [];
    page.on("pageerror", (error) => uncaught.push(error.message));

    await page.goto(reportCard);
    await page.locator("[data-flight-charts]").scrollIntoViewIfNeeded();
    await expect.poll(() => asked).toBeGreaterThan(0);
    await page.getByRole("contentinfo").getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/about\/?$/);
    // Anything that would reload the page has happened by now.
    await page.waitForLoadState("networkidle");
    expect(documents).toEqual([reportCard, "/about"]);
    expect(uncaught).toEqual([]);
  });
});

// The dev stack serves these charts through `astro dev`. This is the build:
// Astro has prerendered the page and Tailwind has kept only the classes it
// found, so a class the generator writes (`text-[13px]`, the figure's
// `max-w-…`) that the build dropped would show here and nowhere else.
// e2e/data-cleaning-charts.spec.ts holds the full set of checks.
test.describe("the built /scoring/data-cleaning charts", () => {
  for (const width of [1280, 320]) {
    test(`labels are painted between 11px and 18px at ${width}px wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/scoring/data-cleaning");
      const painted = await page.evaluate(() =>
        [...document.querySelectorAll<SVGSVGElement>("figure[id] svg[viewBox]")].flatMap((svg) => {
          const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
          return [...svg.querySelectorAll("text")].map(
            (t) => parseFloat(getComputedStyle(t).fontSize) * scale
          );
        })
      );
      // Five figures, seven labels each at the least.
      expect(painted.length).toBeGreaterThanOrEqual(35);
      expect(Math.min(...painted)).toBeGreaterThanOrEqual(11);
      expect(Math.max(...painted)).toBeLessThanOrEqual(18);
    });
  }
});
