# Page load and API efficiency review (10 December 2026)

This review asks three questions about every page and the API calls it makes:

1. Which pages make more API calls than they need?
2. Which responses carry more data than the page uses?
3. What else makes a page slow to arrive, or slow to respond once it has?

It is a point-in-time snapshot. It builds on
[performance-investigation-2026-07.md](performance-investigation-2026-07.md)
and [2026-09-26-workers-performance-review.md](2026-09-26-workers-performance-review.md).

**Done since September:** the hot-path indexes (migration 0034), the signed
session cookie that competition-api and the SSR Function verify locally, the
per-isolate `createAuth()`, and forwarding only the auth cookies.

**Still open from September:** batched reads, the light comp header for the
SSR loaders, edge caching, folding `whoami` into `/me`, the cap on background
re-scoring, and Smart Placement and `minify` for auth-api. This review measures
them again and adds what the browser does.

## Method

- **Read every page and every fetch it makes.** That covers the public comp
  pages, the analysis pages (React, the vanilla `/analysis` page and the 3D
  replay), the organiser pages and the API workers.
- **Timed the production API with `curl`** from a Cloudflare US data centre
  (`colo=CMH`, Columbus). The data was Corryong Cup 2026 (`voqc`), task 1 Open
  (`bqlf`, 32 pilots).
- **Loaded the production pages in headless Chromium**, once at desktop size
  and once as a phone (390 px wide, CPU slowed 4×, 150 ms added latency).
  Recorded every request, its size, and the main-thread long tasks.
- **Built the frontend with source maps** and attributed each chunk's bytes to
  the modules in it.

**Caveat:** every timing here is from the US. The D1 primary is in Oceania
(July review), so a visitor in Australia waits much less per query. That was
not measured from here.

## The answer in brief

- **Anonymous visitors to the public pages already make few calls.** The
  server renders the page with its data, and the browser then makes 1 or 2
  API calls (the activity feed, the weather). Removing calls there gains
  little.
- **Where the time goes is the server.** Each API call waits for 2 to 9
  database queries, run one after another. From the US each query costs about
  a quarter of a second, so `GET /api/comp/:id` takes 2.0 s, and the comp page
  HTML takes 2.5–3.5 s to start arriving.
- **Calls are wasted in four places.** Client-side navigation refetches
  everything, because there is no shared cache. Organiser pages re-download
  the roster or the waypoint set on every move to a child page and back.
  Signed-in page loads chain two lookups after `/me`. And several components
  fetch data they never use; one of those is a broken feature.
- **One response is much too big.** The task analysis is 483 KB of JSON.
  367 KB of that is 3D thermal shapes that only the Thermals section draws, and
  every analysis page embeds the whole report in its HTML.
- **The JavaScript is heavier than the data.** Every page loads a 1.4 MB entry
  chunk plus 0.26 MB of engine code (527 KB over the wire). Every Mapbox map
  also loads threebox, a 0.9 MB 3D library, whether or not it draws in 3D.

## Recommended order

| # | Change | Effort | What it saves |
|---|---|---|---|
| 1 | One visibility query plus a `db.batch()` for every read route ([§2.1](#21-sequential-queries)) | M | `GET /api/comp/:id` from 8 sequential queries to 2. Every page waits on this call. Done in #994. |
| 2 | Serve the thermal shapes separately from the task analysis, and embed only what each page draws ([§4.1](#41-the-task-analysis)) | S–M | About 75% of the analysis download, on every analysis page except Thermals. Partly done in #995: `?class=` is not done. |
| 3 | Stop the wasted requests ([§5](#5-wasted-requests)) | S each | 2 to 9 requests on the pages concerned, and one bug fixed. Partly done in #996: the `ScoreFreshness` row is left. |
| 4 | Load threebox only when a 3D view is turned on ([§6.2](#62-threebox-on-every-map)) | S | 241 KB gzipped (913 KB raw) on every page with a map. Done in #993. |
| 5 | Make the tracklog download cacheable, gzip it once, and fetch it when it is needed ([§4.2](#42-the-report-card)) | S | 89 KB on every repeat visit to a report card. Partly done in #993: the tracklog is still fetched on load, because the report card's map is drawn on load at both widths and needs it. |
| 6 | Edge-cache anonymous reads with `caches.default` ([§3.1](#31-nothing-is-cached-at-the-edge)) | M | Repeat anonymous views skip D1 and the SSR render |
| 7 | A shared client cache, seeded from the SSR data and from save responses ([§3.3](#33-no-cache-between-pages)) | M–L | Most of the re-downloads on client navigation and on organiser pages |
| 8 | Make a 304 cheap: compare the ETag before reading the blob ([§2.3](#23-a-304-costs-as-much-as-a-200)) | S | Every score and analysis poll |
| 9 | D1 read replication for anonymous GETs ([§2.2](#22-smart-placement-is-not-placing-the-worker)) | S–M, measure | Long-haul query latency for readers outside Oceania |
| 10 | Split the entry chunk by route ([§6.1](#61-the-entry-chunk)) | M–L | Up to about 300 KB raw of page code a reader does not need |

Items 1 to 5 and 8 are local changes with no behaviour to decide. Items 6, 7
and 9 change how fresh data can be, so they need the rules in
[§3](#3-caching) agreed first. Item 10 touches hydration and needs the most
care.

---

## 1. Measurements

### 1.1 API responses

Time to first byte, including about 0.1 s of connection setup. Raw is the
uncompressed body; wire is what was sent with `Accept-Encoding: br, gzip`.

| Endpoint | Raw | Wire | TTFB from US | Cache headers |
|---|---|---|---|---|
| `GET /api/comp/open` (400, no database) | — | — | 0.10–0.29 s | — |
| `GET /api/comp` | 7.9 KB | 1.2 KB | 0.72 s | none |
| `GET /api/comp/voqc` | 6.5 KB | 1.2 KB | 1.95–2.53 s | none |
| `GET …/scores` | 31 KB | 4.2 KB | 1.64 s | ETag, `max-age=0` |
| `GET …/task/bqlf` | 1.6 KB | 0.7 KB | 1.53 s | none |
| `GET …/task/bqlf/score` | 24 KB | 2.7 KB | 1.01 s | ETag, `max-age=0` |
| `GET …/pilot/eqdr/analysis` | 13 KB | 2.8 KB | 1.83 s | none |
| `GET …/task/bqlf/analysis` | 482 KB | 99 KB | 1.28 s | ETag, `max-age=0` |
| `GET …/analysis` (comp) | 38 KB | 7.3 KB | 2.94 s | ETag, `max-age=0` |
| `GET …/waypoints` | 1.8 KB | 0.5 KB | 0.68 s | none |
| `GET …/igc/eqdr/download` | 353 KB | 89 KB | 0.82 s | none; gzipped twice ([§4.2](#42-the-report-card)) |
| `GET …/task/bqlf/3dvis` | 3.1 MB | 3.1 MB | 5.49 s | ETag, `max-age=300` |

- **Every response that touches D1 starts at about 0.7 s.** The one route that
  answered without D1 took 0.1 s. Dividing the difference by the number of
  sequential queries gives about 0.23–0.29 s a query.
- **The 3dvis bundle is already compressed** inside its own frame. Gzip
  saves 0.5% on it, so sending it uncompressed is correct.

### 1.2 Pages

Headless Chromium and `curl`, production, anonymous. TTFB is the HTML's, as
the range over several loads.

| Page | HTML TTFB | Requests | Scripts (wire) | API calls after load | Phone long tasks |
|---|---|---|---|---|---|
| Comp `/comp/corryong-cup-2026-voqc` | 2.5–3.5 s | 13 | 8 / 527 KB | 1: `audit?limit=25` | 345 ms |
| Task | 1.9–2.4 s | 13 | 8 / 527 KB | 1: `weather` | 755 ms |
| Report card | 4.4–4.7 s | 47–57 | 17 / 1,298 KB | 2: IGC (87 KB), comp `/scores` (4 KB) | 6.4 s ¹ |
| Task analysis contents | 2.0–2.3 s | 13 | 8 / 527 KB | 1: `weather` | 439 ms |
| Task analysis, Thermals | 2.2–2.3 s | 13 | 8 / 527 KB | 1: `weather` | 1,435 ms |

¹ A CPU profile puts most of this in the map: 3.1 s in native code (WebGL,
which headless Chromium renders in software) and 1.0 s in `mapbox-gl.js`.
The app's own code was 0.2 s. A real phone has a GPU, so treat the figure as
"the map dominates", not as a phone measurement.

The task analysis pages carry the report in the HTML:

| Page | HTML (raw) | Of which `__SSR_DATA__` |
|---|---|---|
| `/analysis` | 519 KB | 490 KB |
| `/analysis/weather` | 546 KB | 490 KB |
| `/analysis/strategies` | 747 KB | 490 KB |

### 1.3 JavaScript

From `vite build --sourcemap`, which reproduced the production entry chunk
to within 41 bytes.

| Chunk | Raw | Gzipped | Loaded on | Largest contents |
|---|---|---|---|---|
| `app` (entry) | 1,384 KB | 421 KB | every SPA page | react-aria 280 KB, react-dom 208 KB, `src/react/comp` 161 KB, `src/react/analysis` 152 KB, react-aria-components 101 KB, `src/react/rac` 61 KB |
| `config` | 264 KB | 83 KB | every SPA page (modulepreload) | engine `analysis/` 76 KB, `sections/` 48 KB, then scoring, track quality, xctsk parser |
| `mapbox-gl` | 1,893 KB | 522 KB | pages with a map | — |
| `mapbox-provider` | 913 KB | 241 KB | pages with a map | threebox-plugin 732 KB (92%) |
| `replay` | 621 KB | 159 KB | `/replay` | three 400 KB |

react-aria's localised strings for about 30 languages account for roughly
86 KB raw of the entry chunk.

---

## 2. Server time

### 2.1 Sequential queries

> **Status (2026-12-10):** done in #994. Each read route now sends the comp
> row, the caller's admin flag and its other reads in one `db.batch()`
> (`readVisibleComp()` in `src/comp-visibility.ts`), so the comp GET went
> from 7–8 round trips to 1, the task GET from 4 to 1, the task score from 3
> to 1, `/scores` from 4 to 1, the pilot analysis from 6 to 1 (2 for a
> stopped task), the task and comp analysis from 3 and 4 to 1, and the
> roster, waypoints, area features, audit and 3dvis check from 2–3 to 1. The
> tracklog download routes were left out on purpose, and the 3dvis cache-key
> reads after its check are unchanged. The production latency gain is
> unconfirmed until after deploy.

Every read route awaits its queries one at a time. None uses `db.batch()` for
reads.

| Route | Sequential D1 queries |
|---|---|
| `GET /api/comp/:id` (`routes/comp.ts:716-809`) | 7 anonymous, 8 signed in, 9 for an admin of a hidden comp |
| `GET …/task/:id` (`routes/task.ts:300-327`) | 4 |
| `GET …/task/:id/score` (`routes/score.ts:179-213`) | 3 |
| `GET …/scores` (`routes/score.ts:269-320`) | 4 |
| `GET …/pilot/:p/analysis` (`routes/score.ts:442-472`) | 6–7, plus an R2 read and a compute when the memo misses |
| `GET …/task/:id/analysis` | 3 |
| `GET …/analysis` (comp) | 4 |
| 3dvis, diagram-tracks | 2, then 3 in parallel |
| IGC download, waypoints, area features, audit | 2 each |

`GET /api/comp/:id` runs: comp → `hiddenFromViewer` → `isCompAdmin` → admins
→ tasks → task classes → pilot count → waypoint count → area-feature count.
Only the first depends on nothing. Everything after the visibility check can
go in one `db.batch()`, and the visibility check and the admin check can be
one query:

```sql
SELECT c.*, EXISTS(SELECT 1 FROM comp_admin ca
                   WHERE ca.comp_id = c.comp_id AND ca.user_id = ?) AS is_admin
FROM comp c WHERE c.comp_id = ?
```

That makes the comp GET 2 round trips, the task GET 1 or 2, and the score
routes 1 or 2. From the US that is an estimated 0.6 s for the comp GET instead
of 2.0 s.

`loadVisibleComp()` already exists in `routes/waypoints.ts:37`, and only the
waypoints and area-features routes use it. The September review counted 34
copies of the visibility check; one shared helper that also returns the admin
flag fixes the copies and the latency together.

The same handler also reads every task's full `xctsk` and parses each one
three times (`speedSectionTypeWarnings`, `hasLineGoal`, `taskRouteSummary`,
`comp.ts:830-845`). Parse once per task.

### 2.2 Smart Placement is not placing the worker

`competition-api` has `[placement] mode = "smart"`. Every response from the
US came back with `cf-placement: local-CMH`: the worker ran in Columbus and
sent each query across the Pacific. Smart Placement decides per region from
live traffic, and the US traffic may be too thin for it to act.

**D1 read replication** puts read-only copies of the database in several
regions, and the Sessions API (`env.DB.withSession()`) routes reads to the
nearest one. Nothing in the code uses it today. Of the 14 comps `GET /api/comp`
lists, three are in Europe or South America (time zones Europe/Bucharest,
Europe/Helsinki, America/Argentina/Salta), so readers outside Oceania are real.

- Anonymous GETs can use `withSession("first-unconstrained")`. Scores and
  analysis are stale-first already, so a replica a few seconds behind changes
  nothing they promise.
- Writes, and an organiser's reads after a write, must carry the session
  bookmark, so the organiser always sees their own save.
- Measure before and after from the US and from Europe. If Smart Placement
  starts placing the worker, replication matters less.

### 2.3 A 304 costs as much as a 200

| Request | TTFB |
|---|---|
| `GET …/scores` | 1.64 s |
| The same, with a matching `If-None-Match` (304) | 1.36 s |

The ETag is compared after the work:

- `/scores` reads every task's score row with `SELECT ts.*` and
  `JSON.parse`s each body before it compares the ETag
  (`score.ts:325-398`).
- `readTaskScoreRow` and the task-analysis read use `SELECT *`, so the
  stored body (`response_json`, `report_gz`) comes out of D1 even for a 304
  (`score-store.ts:75-78`, `task-analysis-store.ts:120-123`).
- The comp analysis reads every task's analysis and score blobs before its
  ETag check.
- 3dvis recomputes its cache key on every request by re-reading the `xctsk`
  and every track's quality payload (`visualization.ts:47-98`). The
  `task_scores.state_key` the stale-first store already keeps would do.

When `If-None-Match` is present, select only the version columns first, and
read the body only if they differ. Every `ScoreFreshness` poll and every
anonymous revisit gets cheaper.

---

## 3. Caching

### 3.1 Nothing is cached at the edge

A Worker's response is stored in Cloudflare's cache only if the Worker puts it
there with `caches.default`. Only `/api/civl-rankings.csv` does
(`routes/civl-rankings.ts:76-79`). Every anonymous view and every crawl runs
the full chain of queries, and the SSR Function renders the page again.

Copy the civl-rankings pattern to the anonymous reads: comp, task, `/scores`,
task score, both analyses, waypoints, weather, `/api/comp`, and the SSR HTML.
The rules it has to keep are already in CLAUDE.md:

- Skip the cache for any request carrying a session cookie, a bearer token or
  an API key, and for any keyed (share-link) URL. Never put a hidden comp's
  response in a shared cache.
- The cache is per data centre and cannot be purged globally, so lifetimes
  must be short during a live comp. `publicMaxAgeSeconds` already sets
  age-based lifetimes for scores and analysis; reuse it.

### 3.2 Browser caching

- **The tracklog download has no `Cache-Control` and no `ETag`**
  (`routes/igc.ts:694-702`). A report card downloads it again on every visit,
  and the `/analysis` link from the report card downloads it once more. Send
  R2's `httpEtag` and `public, max-age=0, must-revalidate` (`private` for a
  signed-in reader), and answer `If-None-Match` before reading the R2 body.

  > **Status (2026-12-10):** done in #993. The download carries the R2
  > object's ETag and answers a matching `If-None-Match` with 304 without
  > reading the body; anonymous readers get `public, max-age=0,
  > must-revalidate`, signed-in readers and hidden comps `private, no-store`.
  > On a local production build a repeat report-card visit fetched the
  > tracklog in 351 bytes (a 304) instead of 107,764.

- **`GET /api/comp/:id`, the task GET, the pilot analysis, waypoints, area
  features and the audit log** have no `ETag`. Waypoints and area features
  already return `updated_at`, which would serve as one.
- **Signed-in readers get `private, no-store`** on scores and analysis
  (`score-store.ts:400-402`), so every remount downloads the whole body again,
  including the 483 KB task analysis. `private, no-cache` with the existing
  ETags would make those 304s. **This is a decision for the owner:** with
  `no-cache` an admin's browser keeps a hidden comp's scores on disk, where
  `no-store` keeps nothing.
- **The SSR HTML has no `ETag`.** Its `must-revalidate` therefore always
  re-renders. Edge caching (§3.1) is the better fix here.

### 3.3 No cache between pages

There is no client data cache. Each page fetches in its own effect through
`useSeededResource` (`lib/use-seeded-resource.ts:104-147`), and the SSR seed
is dropped on the first change of pathname (`lib/initial-data.tsx:42-46`).
Every client navigation refetches whatever the next page needs, even what the
previous page just had.

| Flow | Requests |
|---|---|
| Comp page → Scores | comp and `/scores` again |
| Report card → Pilots in this task → another pilot | comp, task and task score at each step, plus the IGC and `/scores` |
| Pilots → one pilot → Save → Back | 7, including 3 full rosters and 3 comp GETs |
| Route → turnpoint → Back | 9, including 3 full waypoint sets, 3 task GETs and 3 comp GETs |
| Task analysis contents → a section → Back | analysis, task, comp and weather at each step (a section-to-section move keeps the page and refetches nothing) |
| Thermals section → thermal map | all four again |

**Proposed:** a small cache keyed by API path, filled from SSR data, from
successful GETs and from the bodies that saves already return; revalidated in
the background with the ETags (§3.2). `useSeededResource` turns up in 47
places, and `use-task-page.ts`, `use-roster-admin-page.tsx`,
`use-waypoints-editor.ts` and `use-task-report.ts` are the other shared
loaders, so the cache goes in at a handful of hooks, not at every page.

- It must keep "a failure to ask is not an answer" (#481): store only real
  answers, never a dropped request or a 5xx.
- Save responses already carry what a cache needs: the pilot PATCH returns
  the pilot, bulk roster POSTs return the roster, the task PATCH returns the
  task (`routes/task.ts:515-528`), and the comp PATCH returns the comp fields
  and admins (`routes/comp.ts:1048-1053`).
- A library (TanStack Query) would do this too. A small store fits the
  existing hooks with no new dependency; either works.

A narrower first step for the task analysis: hold `useTaskAnalysis` in a
layout route with an `<Outlet>`, so every `/analysis/*` page shares one copy.

---

## 4. Payload size

### 4.1 The task analysis

`GET …/task/bqlf/analysis` is 483 KB (99 KB on the wire):

| Part | Size | Share | Read by |
|---|---|---|---|
| `report.thermals.shapes` | 367 KB | 76% | the Thermals section, the thermal map, the 3D replay |
| `report.metrics` | 110 KB | 23% | the contents page and most sections |
| `totals`, `pilots`, `pilot_key_by_track_file`, `basis` | 7 KB | 1% | `totals` and `pilot_key_by_track_file` are read only by the server's `aggregateComp`; the frontend never reads them |

- **Serve the thermal shapes from their own route** (or `?part=thermals`) and
  leave them out of the main body. The handler already parses the stored
  report (`analysis.ts:169-175`), so slicing it costs nothing extra.
- **Embed in `__SSR_DATA__` only what the page draws.** Today the contents
  page, every section and the metric chart all carry the full 490 KB.
- **Add `?class=`** for multi-class comps; every page currently receives every
  class.
- **The 3D replay** downloads the whole analysis for the shapes of one class
  (`replay/main.ts:90-118`).
- **`TaskDebrief`** fetches the whole comp analysis to read one task of one
  class, and fetches it again when the class changes (`TaskDebrief.tsx:35-63`).
- **On every 200 the server gunzips, parses and re-serialises** the stored
  report (`task-analysis-store.ts:153-171`). Once the slices exist, store each
  as the exact wire body and send it with `Content-Encoding: gzip`.

> **Status (2026-12-10):** partly done in #995. The thermal shapes are
> served from `…/analysis/thermals` and embedded only in the Thermals
> section's HTML; on the bundled Corryong Cup 2026 Task 1 the main route went
> from 479 KB (99.6 KB gzipped) to 109 KB (24.9 KB), and the contents page's
> HTML from 516 KB to 146 KB. Not done: `?class=`, `TaskDebrief`, and storing
> each slice as the exact wire body.

### 4.2 The report card

After hydration the report card always fetches:

- **The tracklog** (`PilotScoreDetail.tsx:365-386`), whether or not the map or
  the cleaning chart is on screen. It has no cache headers (§3.2). It is also
  **gzipped twice** in production: the R2 object is stored gzipped and served
  with `Content-Encoding: gzip`, and the runtime gzips that again. Measured:
  the outer layer turns 90,164 bytes into 89,163. The client un-gzips the
  inner layer itself (`analysis/storage.ts:169-180`). Send the stored bytes
  with `encodeBody: "manual"` and decode once.

  > **Status (2026-12-10):** partly done in #993. The tracklog is sent with
  > one gzip layer (107,365 bytes that gunzipped twice became 109,563 that
  > gunzip once, measured locally), the page removes up to two layers by
  > looking at the bytes, and the response is cacheable (§3.2). It is still
  > fetched on load, not when the map comes into view: on the production
  > build the map is drawn on page load at 1280 and 390 px, so the map needs
  > the tracklog straight away.

- **The whole comp's `/scores`** (`TaskInCompScores.tsx:80`), every pilot ×
  every task, to show one pilot's standing in one paragraph. A
  `comp_standing` field for the pilot on the pilot analysis, or a
  `?pilot=` filter, would do.
- **Before either**, the SSR loader made four API calls for the page (comp,
  task, task score, pilot analysis), each with its own visibility check, about
  21 D1 queries in all.

### 4.3 `GET /api/comp/:id` for a name

Nearly every page fetches the comp, and most use only its name, time zone,
`is_admin`, `test` and `scoring_format`. It is the slowest read (§2.1) and
carries every task's route summary and the admins list. The SSR loaders for
the task page, the report card and both analysis pages could take a light
header instead, as September recommended, or one composite endpoint per page
shape (`GET /api/comp/:c/task/:t/page`) with one visibility check and one
batch.

### 4.4 Organiser pages download whole sets to change one item

| Page | Downloads | To |
|---|---|---|
| CompPilot, ManualFlight, TaskPilot | the full roster (about 25 fields a pilot) | edit or show one pilot |
| Every route-editor page | the full waypoint set (up to 5,000) | edit the route |
| Route save with a new waypoint | GET the full set, then PUT the full set (`RouteEditor.tsx:432-469`) | add one waypoint |
| TaskPilotPenalty | every track in the task (`TaskPilotPenaltyPage.tsx:84-108`) | find one |
| Hazard | the whole area-features GeoJSON | edit one hazard |

The client cache (§3.3) removes most of the repeats. An append endpoint for
waypoints removes the round trip on route save.

---

## 5. Wasted requests

> **Status (2026-12-10):** 14 of the 15 rows done in #996. The task page
> asks `GET …/my-track` for the reader's own registration and track, so
> "Your track is in" shows for the first time. `is_super_admin` is on `/me`
> and the SSR user, and `/api/admin/whoami` is gone, so the `/api/admin/*`
> worker route is no longer needed on every page load; #996 proposes it
> rather than adding it. Left: `ScoreFreshness`. Using the body it already
> has needs each of its nine pages to take a fresh body in place of a
> reload, two of them the task analysis pages being changed for item 2, and
> doing some pages only would give the same notice two behaviours.

Each of these is a small, local fix.

| Where | What happens | Fix |
|---|---|---|
| Task page, any signed-in non-admin (`TaskScoresPublic.tsx:164-203`) | Fetches the full roster and the task's full track list to show "Your track for this task is in". It matches on `linked_email`, which the public roster sets to null (`routes/pilot.ts:190-200`, SEC-15), so it never matches and the line never appears. **Two requests wasted on every visit, and the feature is broken.** | A user-scoped answer: a small "my track" route, or a field in the SSR data. Done in #996. |
| Task page, organiser (`TaskDetail.tsx:563-586`) | `TaskScoresPublic` and `useTaskPilots` each fetch the score, roster and track list. About 11 requests, three of them twice. `useTaskPilots` also ignores the seeded score | One shared fetch, lifted to the page. Done in #996. |
| TaskPilot page (`task-pilots.tsx:102-177`) | 7 GETs on mount; every action then refetches 5 (roster, statuses, tracks, manual flights, score) | Refetch only what the action changed; `ScoreFreshness` already follows the re-score. Done in #996. |
| Task settings, Save (`TaskSettingsPage.tsx:64-69`) | Bumps `refresh` and calls `leave()`. The page refetches comp and task, then unmounts | Drop the `setRefresh`. Done in #996. |
| Waypoint, new waypoint, altitude review, cold load (`use-waypoints-editor.ts:218`) | The effect depends on `user?.id`. It fires while the session is unknown and again when `/me` answers: comp and waypoints twice | Wait for the session to be known, or refetch only when it changes from one user to another. Done in #996. |
| Every signed-in full page load (`lib/user.tsx:93`, `preferences-sync.ts:126`) | `GET /api/admin/whoami` and `GET /api/auth/preferences`, both chained after `/me`. `/api/admin/*` also has no worker route, so it goes through a Pages Function first | Put `is_super_admin` in `/me` and the SSR user; give preferences an ETag. Done in #996. |
| Comp page, Activity (`ActivitySection.tsx:54-79`) | Fetches 25 audit entries; the collapsed view shows 3 | `limit=3`, or fetch on expand. Done in #996. |
| Pilots page (`CompPilotsPage.tsx:46-58`) | Comp first, then the roster, although the roster needs only the URL's id | Fetch both at once. Done in #996. |
| Copy pilots (`CompPilotsCopyPage.tsx:93-99`) | Fetches the roster and never uses it; copy sources wait for it | Drop the roster fetch. Done in #996. |
| CIVL fill (`RosterActions.tsx:480-485`) | Two lookups in series, each sending names the server already holds | One server call over `comp_pilot`. Done in #996. |
| `/comp?q=` (`Competitions.tsx:85-105`) | Fetches the comp list that the search hides | Skip it while a query is showing. Done in #996. |
| `ScoreFreshness` (`ScoreFreshness.tsx:61-73, 210`) | On the 200 that says the re-score landed, discards the body; "Reload" then reloads the whole page | Use the body it already has |
| Vanilla `/analysis` deep link (`analysis/main.ts`) | 5 steps in series: `/me` → map `load` → the Corryong **sample** waypoints CSV → comp, task, track list → IGC. The comp, task and IGC depend only on the URL | Start them at module load; skip the sample CSV for comp links. Done in #996. |
| Whole-field `/analysis` | One IGC request per pilot, all at once, uncached | Cap concurrency; cache headers (§3.2); in time a batched bundle as 3dvis already is. Done in #996. |
| Dashboard (`Dashboard.tsx:326`) | `/api/user/tasks` sends no route (`user-files.ts:187-202`), so every saved task shows "0 turnpoints". The query still reads `xctsk_json` | Return a `turnpoint_count`. Done in #996. |

---

## 6. JavaScript

### 6.1 The entry chunk

Every SPA page loads the 1,384 KB entry chunk and modulepreloads the 264 KB
`config` chunk: 527 KB over the wire before the page can respond to input.

- **Every server-rendered page is a static import** (`routes.tsx:40-57`), so
  the comp page carries the report card, the task analysis, the comp analysis
  and the waypoints page, and their engine code. `src/react/comp` (161 KB) and
  `src/react/analysis` (152 KB) are mostly that.
- **The reason is sound:** a lazy boundary that the client has not loaded
  when it hydrates throws away the server's markup. The usual way round it is
  to load the matched page's chunk in `entry-client.tsx` *before*
  `hydrateRoot`, and render that page from the loaded module, so nothing
  suspends during hydration. That is a larger change, and `test:e2e:ssr` must
  hold it.
- **react-aria's locale strings** (about 86 KB raw) can be cut to English with
  `@react-aria/optimize-locales-plugin`. The site's own copy is English only.
  Today a visitor whose browser is set to another language hears the kit's
  screen-reader strings in that language and everything else in English;
  after the change they hear English throughout.

### 6.2 threebox on every map

`analysis/mapbox-provider.ts:10` imports `threebox-plugin` statically, and
`mapbox-provider.ts:1584-1590` creates a Threebox instance on every map's
`load`. threebox draws the 3D track lines on the analysis page. The report
card, the task route map and the waypoints map draw nothing with it, yet each
loads it: 732 KB raw, about 240 KB gzipped, which bundles its own copy of
three.js. Import it when a 3D layer is first turned on.

> **Status (2026-12-10):** done in #993. threebox is imported the first time
> a map draws in 3D; the `mapbox-provider` chunk went from 912.8 KB raw
> (244.5 KB gzipped) to 66.6 KB (20.2 KB), and threebox is its own 846.4 KB
> (225.1 KB) chunk that the report card, route and waypoints maps no longer
> request.

The report card's map also always adds the terrain DEM and sky
(`mapbox-provider.ts:1507-1516`). Whether a flat map would do there is a
product decision.

---

## 7. What already works

- Server rendering: an anonymous reader of a public page gets the data in the
  HTML and makes 1 or 2 calls afterwards.
- Stale-first scores and analysis: reads never compute, and polls send
  `If-None-Match`.
- `ScoreFreshness` and `usePollWhile` back off, stop after 2 minutes and
  pause while the tab is hidden.
- Search and place search debounce and abort the previous request.
- The waypoints page keeps its local copy after a save instead of
  refetching.
- `/diagram-tracks` is thinned, cached and has an ETag.
- `/api/auth/me` is asked once per page load, and not at all on a server-
  rendered page.
- The 3dvis bundle has an ETag, `max-age=300` and a 304 path that skips KV.

## 8. Not verified

- **The auth hop may come back after 5 minutes of in-app navigation.** When
  competition-api calls `/me` because the cache cookie has expired, it does
  not pass auth-api's refreshed `Set-Cookie` to the browser
  (`middleware/auth.ts:135-156`). Only a server-rendered page or the
  browser's own `/me` renews it. If that is right, every API call after the
  cookie expires takes the hop until the next full page load.
- **The audit log query** orders by `audit_id`, but the index is
  `(comp_id, timestamp DESC)` (migration 0005). It may sort every audit row of
  the comp for each page. Not checked with `EXPLAIN QUERY PLAN`.
- **Terrain tiles for "Check altitudes"**: one z13 `@2x` tile per distinct
  tile under the points, de-duplicated within one call only. The number and
  size of tiles for a spread-out set was not measured.
- **Background re-scoring has no concurrency cap** (`score-store.ts:225-234`;
  September §8, still open). Not a page-speed issue in normal running, but
  after an engine deploy the first `/scores` read re-scores every task of the
  comp at once.
- **A real phone's cost for the report card map.** Headless Chromium renders
  WebGL in software.
- **Latency from Australia.**

## Reproducing the measurements

- **API timings and sizes:** for each path,
  `curl -s -o /dev/null -H 'Accept-Encoding: br, gzip' -w '%{http_code} %{size_download} %{time_starttransfer}' https://glidecomp.com<path>`,
  then the same with `--compressed | wc -c` for the raw size. `curl -s
  https://glidecomp.com/cdn-cgi/trace` names the data centre.
- **Double gzip:** download the IGC route without `--compressed` and run
  `gzip.decompress` twice; both succeed.
- **Pages:** Playwright against production; record `requestfinished` sizes,
  the navigation timing entry and a `longtask` PerformanceObserver; for the
  phone pass, `Emulation.setCPUThrottlingRate` 4 and
  `Network.emulateNetworkConditions` latency 150.
- **Bundle contents:** `bunx vite build --sourcemap --outDir <tmp>` in
  `web/frontend`, then sum each mapping segment's generated length by source
  file.
