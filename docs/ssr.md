# SSR for the public competition pages

The public comp pages (`COMP_SSR_ROUTES`, below) are server-rendered. This is the SEO strategy:
crawlers and link-preview bots must see the text, not an empty `#root`.

Current-state reference. For the original design reasoning see
[2026-07-06-ssr-public-pages-plan.md](2026-07-06-ssr-public-pages-plan.md) and
[2026-07-08-information-architecture-v2.md](2026-07-08-information-architecture-v2.md)
§6 — both dated, so treat them as snapshots.

## The routes

All owned by the Pages Function `functions/comp/[[path]].ts`, and **listed in
one place: `web/frontend/src/react/comp-routes.ts`**. Every `/comp` pattern the
Function answers is there, in the router's own syntax, with a line on why it is
answered the way it is:

- `COMP_SSR_ROUTES` — server-rendered. Each has a loader in the Function's
  `ROUTE_RUNS`, a `Record` over the routes' names, so a route without a loader
  (or a loader without a route) does not compile.
- `COMP_SHELL_ROUTES` — the plain SPA shell, `noindex`.
- `COMP_REDIRECT_ROUTES` — 301s: `LEGACY_TASK_ANALYSIS` (below), and
  `LEGACY_TASK_DIAGRAM`, the route diagram's own page of November 2026, which
  goes to the task page.

The Function builds its regexes from those tables. `comp-routes.test.ts` reads
`routes.tsx` and fails unless every `/comp` route in it is answered exactly once,
and every table entry answers a real route; `e2e/ssr.spec.ts` builds its shell
URLs from the shell table. Read the module for the current set: a hand-made
copy of the lists here drifted.

**Server-rendered**: the competitions list; a competition's hub, its scores
(`?view=`, `?class=` and `?task=` pick the view, the class and the task, and
the server renders the one they name), one pilot's scores
(`/scores/:pilot`), its waypoints, its COMP analysis and one behaviour of it
(`/analysis/behaviour/:metric`, always `noindex`, and a 404 for a behaviour no
report carries); a task's page, each pilot's report card, the TASK analysis, each of
its sections (`/analysis/:section`) and one metric's chart at full size
(`/analysis/metrics/:metric`, #815). The metric chart is always `noindex`: it
is a bigger copy of something an indexable page already shows. An unknown
metric is a 404.

A cold task-analysis report server-renders its pending notice and is noindexed
**per request**, not shell-noindexed. The section route's pattern is built from
`analysis/sections.ts`, so a section added there cannot be a 404 here; an
unknown slug falls through to the 404 shell like any other junk `/comp` URL.

**The noindex shell** (`COMP_SHELL_ROUTES`, checked *before* the SSR table)
covers the `/comp` paths that are real SPA routes but have nothing to
server-render — they must reach the shell rather than 404, and there is nothing
in them for a crawler. Being checked first is what lets `/comp/new` and
`/comp/:id/task/new` share a public page's shape: `new` never reaches a loader
as an id.

- **Public**: the task's QR code (`/task/:id/qr`, #813 — a picture for a
  camera), the pilot-similarity page (`/task/:id/analysis/similar`, derived
  client-side), the comparison of two pilots that a row of it opens
  (`/analysis/similar/pair`), one pilot against the furthest flight of an
  open-distance task (`/analysis/furthest/pilot`: a closer look at one row of
  the server-rendered `/analysis/furthest`) and one thermal's rose and map at the size of the screen
  (`/analysis/thermals/map`, #816 — the map is browser-only, and everything
  readable about the thermal is server-rendered on `/analysis/thermals`).
- **Signed-in**: starting a competition (`/comp/new`; a signed-out reader is
  offered sign-in there).
- **Admin-only**, everything else: the roster, a pilot's editor and the
  roster's import, CIVL fill and copy from another competition; the
  competition settings, and copying the competition into a new one; the waypoints
  editor's pages under the SSR'd list; creating a task; the task's settings,
  route and weather-notes editors and the route editor's pages; Create a test
  IGC; and recording a manual flight.

Most of these were dialogs or sheets over a public page until they became
pages (#636/#637 onwards), and each new page is a URL the Function must answer
(below). The route editor has a second reason never to be server-rendered: it
pulls Mapbox.

Superseded public URLs are the other case the Function answers itself, ahead
of both tables: `/comp/:id/analysis/task/:id` (and `/similar` below it) is where
the per-task report lived from July to August 2026, and it **301s** to the URL
under the task, query preserved. A redirect and not a shell entry, because that
URL was server-rendered and indexable while it stood — a crawler handed a
noindex shell would learn the page was gone rather than where it went. The SPA
carries the same redirect for in-app and back/forward navigation.

**Adding a routed page under `/comp` means adding it to `comp-routes.ts`.** The
Function's fallback for an unmatched `/comp` path is a real 404 with `noindex` —
deliberately, so junk URLs stop looking valid — so a new page that skips the
tables works in dev (where the SPA shell is served for everything) and 404s in
production. `comp-routes.test.ts` is there to fail first.

One query string is checked alongside them: `/comp?q=…` — a search on the
competitions page ([site search](2026-08-01-site-search.md)) — also gets the
noindex shell. The results come from `/api/comp/search` client-side, so there is
nothing to server-render, a search-results URL is not one a crawler should keep,
and a shell with no `__SSR_DATA__` means the client creates a fresh root instead
of hydrating markup the search is about to replace. The bare `/comp` is
unaffected.

`public/_routes.json` hands `/comp*`, `/sitemap.xml`, `/home-tracks.svg` and `/` to Functions.

**Non-goals** — auth-gated pages, the analysis page and the 3D replay stay pure
SPA.

## How a request is served

1. Run the route's loader (`src/react/loaders.ts`, one per route, parameterized
   by a `FetchFn`) over the `COMPETITION_API` service binding, **forwarding the
   visitor's Better Auth cookies** so admins still get their `test` comps. Only
   those (`authCookieHeader()`): a visitor with nothing but analytics cookies is
   anonymous, and their page stays publicly cacheable. The visitor is resolved
   alongside, from the signed `session_data` cookie with no auth hop when it
   verifies — see [auth.md](auth.md#cross-worker-auth-verification).
2. Render the *same* React components the SPA uses — shared tree in
   `src/react/routes.tsx`, rendered server-side by `entry-server.tsx`.
3. Splice the markup into the `/app` shell with per-route `<title>`, description
   and JSON-LD.
4. Embed a `<script type="application/json" id="__SSR_DATA__">` block, read
   by `src/ssr-data.ts` (a data block, so the CSP runs no inline script). The
   client hydrates from it (`entry-client.tsx` → `hydrateRoot`), and
   `src/react/lib/initial-data.tsx` seeds each page's state so the first
   render matches.

### The page bar on the server

Every page renders its own bar (`rac/page-bar.tsx`, issue #863) inside
`<main>`, and the server renders it with the page. Three things follow:

- **It must render the same on both sides.** No `window` at module scope, the
  menus closed, and the signed-in state from `useUser()`, which the SSR
  Function seeds with `initialUser`. An organiser's ⋯ rows appear on the same
  condition the page used for its buttons before.
- **A closed menu puts no links in the HTML.** The trail and the ⋯ rows are in
  menus, so the bar also renders them as real links in two visually hidden
  navs: `<nav aria-label="Breadcrumb">` (the ancestors, then the page as
  `aria-current`) and `<nav aria-label="Page actions">` (every ⋯ row that
  opens a page, unless the page has that link itself, as at its foot). The
  `BreadcrumbList` JSON-LD from `functions/comp/[[path]].ts` publishes the
  same trail; keep the two in step. `e2e/ssr.spec.ts` reads both.
- **The back control is a link** to the page above, so it works before
  hydration and with JavaScript off.

**Deliberately no `<link rel="canonical">`** — iOS Safari's share sheet copies it
instead of the address bar, and it goes stale after client-side navigation. The
`glidecomp.pages.dev` prod alias is deduped by a 301 in
`functions/_middleware.ts` instead, with the static content pages routed through
it via `_routes.json` because `_redirects` can't match hosts.

### Failure behaviour

- Upstream 404/400 → a real 404 plus `noindex`. Hidden `test` comps 404
  anonymously — unless the URL carries the comp's share key
  (`/comp/<slug>-<id>_<key>`, see `compUrlId` in `lib/slug.ts`).
- Any loader or render error → the plain SPA shell. **SSR can never make a page
  less available than the pure-client version.**

### Hidden competitions

A hidden comp's pages render for its admins and for whoever's URL carries its
share key, and are always `noindex` + `private, no-store`, even for an
anonymous visitor. The canonical path includes the key, so an admin who
arrives on a bare URL is redirected onto the keyed one (their address bar is
then the link to share), and a keyed URL for a comp that has since been
published settles on the clean one. Every redirect into or out of a keyed URL
is a **302**, never a 301: a browser keeps a 301, and would go on sending its
reader to a key that "Reset link" retired. The CSV and the results record
link back with the key, or a shared sheet's links would all be dead.

## `/comp/:id/scores.csv`

The one non-HTML URL under `/comp`, served by the same Function: the scores
page's downloadable twin, built from the same loader so the file can't disagree
with the page. Built by the pure `src/scores-csv.ts`.

- **Long form** — one row per pilot per task, ONE `score` column and a `task`
  column, so it pivots. Never a column per task.
- **Ids ship as fully-qualified URLs** — `comp_url`/`task_url`/`score_url`, built
  from `lib/slug.ts` and absolute against the SERVING request's origin, so a
  preview deploy's export links back into the preview. A bare sqid in a cell
  takes a reader nowhere. `comp_pilot_id` is the one exception, kept as the
  group-by-pilot key because a pilot has no page of their own.
- `noindex` (the page is the indexable form), and cookie-forwarded like
  everything else here.

It is a real URL rather than a client-built blob because that is what makes
Google Sheets' `IMPORTDATA` work — the "Open in Google Sheets" flow in
`src/react/comp/ScoresDownload.tsx` hands the visitor that formula, and the sheet
re-reads it after a re-score.

Dev has no Functions, so a `scoresCsvDev` middleware in `vite.config.ts` mirrors
it on :3000 using the same builder, rather than leaving the link 404ing where
nobody would notice.

## `/comp/:id/scores.pdf` and `scores.zip`

The results record: the whole competition's scores as one PDF, with the data
attached as CSV and JSON, to keep. `scores.zip` is the same data on its own,
for a PDF viewer that cannot open attachments. Public like the CSV, and
cookie-forwarded like everything here, so a hidden `test` comp stays a `404`.
Served by the same Function from `loadResultsRecord`, and mirrored in dev by
`resultsRecordDev`. Both call one handler, `src/results-record/serve.ts`.
Full account: [results-record.md](results-record.md).

## `/comp/:id/waypoints.pdf`

The waypoints map: the comp's waypoints on one page to print, to get to
know the area. Public like the waypoints, cookie-forwarded, and mirrored in
dev by the same `resultsRecordDev`. One handler,
`serveWaypointsMap()` in `src/results-record/waypoints-map.ts`. Full
account: [waypoints-map.md](waypoints-map.md).

## The home page's competitions

`/` is prerendered, except the map behind the headline and the list of six
competitions under it, which changes by the day. The built page carries a sentence between two comments
(`<!--home-comps-->` in `static/src/pages/index.astro`), and
`functions/index.ts` puts the list there as it sends the page. So the list is
in the HTML and needs no script. `src/home-comps.ts` holds the choice of six,
their words and their markup. The page's own stylesheet styles them.

- **Which six**: those being flown today (in the competition's own zone), then
  the order of `/comp`.
- **Hidden competitions are never in it**, for anyone. The list is asked for
  with no cookie, so an admin gets the public list too, and `pickHomeComps()`
  drops a `test` comp as well.
- **The page does not wait for the list.** The Function sends the headline and
  the button at once, then [the map](#the-home-pages-map), then the rest when
  the list is known. The list is kept for
  60 seconds in the edge cache (`caches.default`), so a competition that is
  hidden or deleted leaves the page within a minute.
- **No list, whole page.** After three seconds, or on an error, the sentence
  stays, with the link to every competition under it. A failure is never
  cached.
- The page has no `ETag`: the built file's would answer 304 for a list that
  has changed.

### The home page's map

Behind the headline is a map of one task
([comp-map.md](comp-map.md#on-the-home-page)). It is put in the same way,
between `<!--home-map-->` comments after the headline, by `src/home-map.ts`.
It is asked for at the same time as the list, with no cookie, and has the same
60 seconds in the edge cache. The list is under it and waits for it, so it has
a shorter deadline, one second.

The headline is a card over the map, or stands on the page by itself when
there is no map. It is sent before the Function knows which, and must not move
afterwards:

- **A map that is not in the edge cache is promised.** `.home-map-ground` goes
  in before the headline, in place of a comment, and the hero is laid out for
  a map from the first byte.
- **"No map" is an answer too**, and is kept for 60 seconds as a map is. While
  it is kept, the headline stands by itself from the start.
- **A promised map that does not come** leaves `.home-map-none` after the
  headline, and the hero is laid out again without one. This is the only case
  in which the headline moves.

The built page has only the comments, so a page without the map has no gap.
"What is GlideComp?", the heading after the competitions, is not part of the
map. It is in the built page, and is there with a map or without one.

`vite dev` and the e2e server put both in too (`fillHomePage()` in
`src/dev-routing.ts`), without the cache or the streaming.
`src/home-page-function.test.ts` and `e2e/ssr.spec.ts` check the Function,
`e2e/home-map.spec.ts` the map.

## Verifying

Dev serves the SPA shell, with no SSR. To actually exercise it:

```
bun run build && wrangler pages dev web/frontend/dist
bun run test:e2e:ssr          # asserts clean hydration
```

## Text the server and the browser must agree on

The server (workerd) renders a page. The browser renders it again to hydrate
it. If one text node differs, React throws error #418 and draws the whole page
again in the browser. The visitor sees a working page, so nothing looks wrong.

`Intl` is the usual cause. Each engine carries its own locale data, and the
data does not agree. These differences were all found in production, for the
same `en-GB` locale and the same options:

| Text | workerd, Chrome (V8) | Safari |
|---|---|---|
| Date with a time | `4 Dec 2026, 08:30` | `4 Dec 2026 at 08:30` |
| Short month | `17 Sept 2026` | `17 Sep 2026` |
| Zone name, Europe/London in winter | `GMT` | `UTC` |

The numbers agreed in every case tested (47,000 outputs, 36 zones, each day of
a year). Only the words and the punctuation differed. So the rules are:

1. **`Intl` may supply numbers. It must not supply words or punctuation.**
   Read the numeric parts with `formatToParts`, with the locale, the time zone
   and the hour cycle all given. Build the text from our own names.
   `formatInstant` (`lib/time.ts`) and `formatTaskDate` / `formatDate`
   (`lib/format.ts`) do this. The names are in `lib/date-names.ts`.
2. **A bare `YYYY-MM-DD` date needs no `Intl` at all.** `formatTaskDate` reads
   the string.
3. **Text that depends on the runtime waits for mount.** That is the viewer's
   zone, the viewer's locale (`undefined` as the locale) and a zone's
   abbreviation ("AEDT"). Pass `mounted` (`useMounted()`) as the `enriched`
   argument of `formatInstant`, `zoneLabel`, `zoneAbbrev`, `formatTimeOfDay`
   and `formatTimeRange`: the server and the first render print the numeric
   offset, and the abbreviation replaces it after mount.
4. **What the browser remembers waits for mount too.** The server knows who
   the visitor is, from their cookies, so a signed-in organiser gets the
   organiser's page in the HTML. It does not know what is in `localStorage` or
   `sessionStorage`. Show nothing that depends on either until `useMounted()`
   is true. The setup guide and the wrap-up card broke this rule until
   2027-01: the server drew the card, and a browser whose organiser had put it
   away did not ([#1069](https://github.com/pokle/glidecomp/issues/1069)).
   This is not a Safari fault. It fails in every browser, but only signed in
   and only after the card was put away, so a check that is signed out with an
   empty browser passes.

`formatTimeInZone` (HH:MM:SS, the report card and the scores' ESS times)
reads a competition with no `timezone` in UTC, never the viewer's zone.

Known exceptions, not yet fixed:

- `hhmmInZone`, `formatTimeOfDay` and `formatTimeRange` read a competition
  with no `timezone` in the viewer's zone. Such a task analysis will not
  hydrate for a viewer outside UTC.

### Checking hydration in Safari

`bun run test:e2e:ssr` asserts clean hydration in Chromium only. Chromium has
the server's engine, so it cannot see a difference between V8 and Safari. Two
checks can.

**1. Run the formatters in Safari's engine.** macOS ships JavaScriptCore's
shell, with the locale data Safari uses. Bundle the code and run it in both
engines:

```
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
bun build entry.ts --target=browser --format=esm --outfile=bundle.mjs
$JSC -m bundle.mjs > safari.txt
TZ=UTC LANG=en_US.UTF-8 node bundle.mjs > server.txt
diff server.txt safari.txt
```

`entry.ts` imports the formatters, calls each one over many dates and zones,
and prints one line per call (`print` in `jsc`, `console.log` in node).
`TZ=UTC` and `en_US` make node stand in for workerd. This check is fast and
needs no browser. It finds a difference before a competition has the date
that shows it: the "Sept" difference was live for months and no page showed
it until a competition ran in September. Do not use `bun` as the Safari side:
it has JavaScriptCore but its own locale data.

**2. Drive Safari itself.**

```
safaridriver -p 4724
node web/scripts/safari-hydration-sweep.mjs /comp/<slug>-<id>
```

The script opens each page of the competition and lists the pages that
reported a hydration error, with the text that differs. Set `ORIGIN` to test
a local build or a branch preview. Safari's WebDriver cannot read the console,
so the script looks for the page's own report (see
[observability.md](observability.md), "Errors that React recovers from in a
browser").

Safari must allow it first: Safari, Settings, Developer, "Allow remote
automation and external agents". That is a security setting, so the owner
turns it on, and turns it off afterwards. Two failures are usual:

- `You must enable 'Allow remote automation'`: the setting is off.
- `The session timed out while connecting to a Safari instance`: the setting
  is on, but Safari was open when it changed. Quit Safari and open it again.

An agent's sandboxed shell cannot hold `safaridriver` open or reach Safari.
Start `safaridriver` as a background task outside the sandbox.

### A stored page keeps its bug

HTML is `max-age=0, must-revalidate`. Hashed assets under `/assets/` stay
`immutable` for a year, because a new build gives them new names. Do not give
HTML a browser lifetime again: a deploy cannot purge a browser. Until 2026-12
a public comp page carried a browser `max-age` of up to 25 hours (Cloudflare
did not cache it, `cf-cache-status: DYNAMIC`), so a fix took up to a day to
reach a visitor who had the page stored. If a page needs caching for load,
cache it at Cloudflare only (`s-maxage` or `Cloudflare-CDN-Cache-Control`) and
purge on deploy.

When a production page shows a bug that a deploy fixed, read the build in the
page footer first. It names the commit that rendered the page.
