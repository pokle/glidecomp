# Local development — dev servers, e2e, and the isolated preview

How the local stack is wired, and the failure modes that waste the most time.
Current-state reference.

## The Workers all run in ONE `wrangler dev` session

`bun run dev:workers` → `web/scripts/dev-workers.sh`, fronted by
`web/workers/dev-router` — a dev-only fourth Worker that owns the single exposed
port (**8790**) and dispatches `/api/*` to its siblings over the same service
bindings the Pages Functions use.

They are not separate processes on separate ports any more. auth-api and
competition-api share one D1 SQLite file, and two Miniflare processes writing it
raced into `D1_ERROR: internal error` — which could kill `wrangler dev` outright
and cascade a whole CI run (issue #477). Multi-config `wrangler dev -c … -c …`
exposes only the primary's port, which is the entire reason the router exists.

Vite proxies all of `/api` to it. Nothing addresses `:8788`/`:8789`/`:8787` any
more, so **a routing change belongs in three places at once**: `functions/api/`,
`dev-router/src/index.ts` (pinned by its unit test), and `API_PROXY_PREFIXES` in
`web/frontend/src/dev-routing.ts` — the one table both the Vite dev server and
the e2e suite's server for the built output read.

## A production competition on your machine

To troubleshoot a real competition, copy it in: on the competitions list,
choose ⋯ → **Import from another instance…** (`/dev/import-comp`), paste the address of one of its
pages, and allow the copy on the source's consent page. You must be one of its
organisers there. The copy keeps the competition's id and replaces a local
competition that has it. See [comp-transfer.md](comp-transfer.md).

## Local state and Miniflare 5

wrangler runs the Workers locally on Miniflare. From wrangler 4.117.0 that is
Miniflare **5**, still a beta on npm in November 2026. The project moved to it
on 2026-11-22 (wrangler 4.116.0 → 4.166.0).

**After you pull that change, reset your local state once:**

```bash
bun run kill-state   # stops dev, deletes web/.wrangler/state, re-applies migrations
bun run seed
```

This deletes every local account, comp and track. A state that wrangler 4.116.0
wrote did open and seed under 4.166.0 in testing. But the fresh state is the one
the e2e suite and CI were run against, so start from it.

What changed for local dev:

- **`bun run seed` runs its own Miniflare.** It loads the copy that wrangler
  bundles and points it at the files `wrangler dev` reads. Miniflare 5 removed
  the old flat constructor options, including `d1Persist` and `r2Persist`. The
  seed now passes its options through Miniflare's `convertV4MiniflareOptions()`
  and persists through one `resourcePersistencePath` (`web/.wrangler/state/v3`).
  An early Miniflare 5 alpha dropped the removed options without a word. The
  seed then wrote to an empty in-memory D1 and failed with
  `D1_ERROR: no such table: comp`. That error held wrangler at 4.116.0 from
  August to November 2026. If it comes back, check the seed's Miniflare
  options before you suspect the files on disk.
- **The Node floor is 22.12.0** for wrangler and Miniflare. `.node-version` is
  far above it.
- **The vitest suites use `@cloudflare/vitest-plugin`.** It replaced
  `@cloudflare/vitest-pool-workers` (last release 0.23.0), and it is the
  first release of the integration that runs on vitest 5.
- **The local test endpoints moved** to `/cdn-cgi/local/*`, for example
  `/cdn-cgi/local/scheduled`. `wrangler dev` still rewrites the old
  `/cdn-cgi/handler/*` paths, and nothing in this repository calls either.

## `astro dev` must stay in the foreground

Astro 7's `astro dev` **daemonises itself when it detects it is being run by a
coding agent** (`am-i-vibing`, via `isRunByAgent()`): it forks a background
server, prints a JSON blob with a pid, and exits 0. That is fine for a human
typing `astro dev`, and fatal for us — `bun run dev` runs it under
`concurrently`, and Playwright's `webServer` waits on the same process, so an
immediate exit 0 reads as "the dev server died" and every e2e run fails before
a single test executes.

There is no `--foreground` flag. `--ignore-lock` is the escape hatch that
suppresses the auto-background (`wantsBackground = flags.background ||
agentDetected && !ignoreLock`), so the frontend's `dev` script passes it. It
also skips Astro's own single-server lock file, which we do not want anyway:
`concurrently` owns the process lifetime here, and the port collision that lock
guards against is covered by the worktree rules below.

Symptom if it ever regresses: `Dev server failed to start within 30s`, or
`astro dev … exited with code 1` with no other diagnostic, because in
background mode the real error goes to a log file — read it with
`astro dev logs`.

## The test suites

`bun run test:all` = `test` (the engine/airscore/dev-router/scripts `bun test`
sweep, then `typecheck:all`) followed by `test:workspaces`, which runs the three
vitest suites — competition-api, auth-api, frontend — **concurrently** in one
`bun run --filter` invocation.

They share no state: both Worker pools are `@cloudflare/vitest-plugin` (the
package that was `@cloudflare/vitest-pool-workers` until its 1.0) with
in-memory storage and no `persist`, so the #477 two-Miniflare-processes-on-one-
SQLite-file hazard does not apply (that is a `wrangler dev` problem, not a vitest
one). A failing suite still fails the whole invocation, so the gate is unchanged.
Interleaved output is the cost; each line is prefixed with its package name, and
`test:comp` / `test:auth` / `test:frontend` still run one suite on its own.

CI does not run `test:all`. The `Test` job runs `bun run test`, and two
`Test (…)` jobs run the vitest suites on runners of their own: `test:comp`,
and `test:auth-and-frontend`. On one runner the three suites took about 3m20s
together in December 2026, because they compete for its four CPUs, and the
deploy waits for all of it.

There are **two** Playwright suites, and they need separate commands because
they need different servers:

| Command | Serves the frontend with | Covers |
|---|---|---|
| `bun run test:e2e` | a PRODUCTION build, with the dev server's routing and no SSR (`web/scripts/e2e-frontend.sh`) | everything except `e2e/ssr.spec.ts` |
| `bun run test:e2e:ssr` | `wrangler pages dev` over the BUILT output, SSR Function included | `e2e/ssr.spec.ts` only — server-rendered HTML, canonical redirects, the sitemap, clean hydration |

CI runs both, as the parallel `E2E Tests (…)` and `E2E Tests (SSR)` jobs in
`.github/workflows/deploy.yml`. Run both locally before a PR that touches
anything the server-rendered comp pages import — `test:e2e` never
server-renders, so it alone cannot fail when SSR breaks.

### Why `test:e2e` drives a build, not the dev server

Every test opens a fresh browser context, so every page load is a cold one. On
the Vite dev server that was about 330 unbundled modules per load: a signed-in
`/comp/:id/waypoints` took 1529 ms to be ready, against 647 ms from the build
(986 ms against 466 ms to the load event), and the organiser tests made 180
page loads a run. `web/scripts/e2e-frontend.sh` builds (`vite build --mode e2e`
and `astro build` side by side, ~5 s warm, ~20 s with Astro's image cache cold)
and hands `dist/` to `web/scripts/e2e-serve-dist.ts`, which:

- routes exactly as the dev server does — both read
  `web/frontend/src/dev-routing.ts` — so the SPA shell answers every app route
  and a spec's `page.route()` stub still sees the page's first request;
- serves the CSV and results-record downloads through the same handlers as the
  Pages Function;
- reads every API answer in full before replying, so a request the browser
  cancels mid-flight no longer severs wrangler's connection (the crash
  `dev-workers.sh` restarts it from).

The `e2e` mode is the production build plus one route: the kit form's bench at
`/__kit/form`, which `e2e/forms.spec.ts` drives. A deploy builds in the default
`production` mode, which has no bench.

To iterate on a spec with HMR instead of a rebuild per run:

```bash
E2E_FRONTEND=dev bun run test:e2e e2e/comp-pilots.spec.ts
```

Outside CI an existing server on the port is reused whichever kind it is, so a
`bun run dev` left running means `test:e2e` drives the dev server.

## The e2e suite is sharded in CI

`test:e2e` runs the whole suite locally, as it always has. In CI it is split
across seven runners, because the suite runs `workers: 1` (shared mutable
fixtures — see the note in `playwright.config.ts`) and its wall clock is
therefore the SUM of every test. That reached ~9m of test execution and made
the E2E job the entire build's critical path: every other job, deploy included,
was finished by minute five while E2E ran to eleven. Three shards fixed that in
August; by November the organiser one had tripled and was the long pole on
every run (a median of 10m40s over 15 runs), so it became three — and the
suite moved onto a production build (above). The first green run of both
(41430947899):

| | Before (15-run median) | After |
|---|---|---|
| organiser tests | 10m40s, one shard | 1m31s / 1m51s / 2m32s, three shards |
| maps-and-analysis | 4m33s | 3m33s |
| public-and-pilot | 4m12s | 2m14s |
| whole run | 11m32s | 5m16s |

The long pole was then `test` → `deploy`, not e2e. It did not stay that way:
thirteen specs joined maps-and-analysis in the following three weeks, none of
them measured, and the whole run's median went from 5.1 to 12.9 minutes with
that shard last every time. In December it became three shards
(`analysis-map`, `analysis-pages`, `replay-and-charts`), and the two page-bar
specs there stopped reloading their page for every test. The monthly
build-speed check (`/build-speed-check`, run on the 15th) now watches for this
drift; `bun web/scripts/ci-timings.ts` prints the numbers it reads.

The groups are in **`e2e/fixtures/shards.ts`**, balanced by measured duration
and named by subject:

| Shard | Roughly |
|---|---|
| `analysis-map` | the analysis page's map and its scores panel |
| `analysis-pages` | the analysis page's bar, the report card, the task analysis pages with a map or diagram, Trusted Types |
| `replay-and-charts` | the 3D replay, and the charts that explain a score |
| `organiser-comp` | the comp's pages and settings, starting a comp, sharing, the results record |
| `organiser-pilots` | the pilots list and pilot pages, the CIVL fill, scoring mutations, the kit form |
| `organiser-tasks` | the waypoints page and the task's own pages (settings, route, weather) |
| `public-and-pilot` | track submission, sign-in, content pages, search, the API doc |

Run one locally the way CI does:

```bash
E2E_SHARD=organiser-tasks bun run test:e2e
```

An unrecognised name fails immediately rather than falling back to the full
suite — a typo that quietly ran everything five times would stay green.

GitHub's runners are not all one speed: the same 146 tests took 7.2m on some
runs and 10.2–10.6m on others, and about two jobs in three get the slow kind.
Size a shard for the slow one.

**They are explicit lists, not `--shard=i/N`.** Playwright balances shards by
test *count*, and this suite's durations are nowhere near uniform:
`static-pages` is 19 tests in 13.4s, `analysis-map` is 7 tests in 72.8s. A naive
4-way split put the three heaviest specs on one runner (292s) and left another
finishing in 69s.

**Adding a spec means adding it to a shard.** `e2e/fixtures/shards.test.ts`
fails the build if a spec is in no shard or in two, and checks the CI matrix
names the same shards this file defines — otherwise a new spec, or a new shard
nobody wired into the matrix, silently stops running while CI stays green. It
is a `bun test`, so it runs in the `test` job without the stack.

Rebalance when a shard becomes the long pole on its own. There is little point
going below the `test` → `deploy` chain, the floor for the whole build: Test's
job has a median of 3m38s and Deploy's 1m26s on a branch (about 2m on master).

## The `mobile` project — a phone, structurally

`test:e2e` has **two Playwright projects**, and every spec runs in `chromium`
at a desktop viewport. A short list of specs also runs in `mobile`, under a
Pixel 7 device descriptor:

```bash
bunx playwright test --project=mobile
```

The list lives in `e2e/fixtures/mobile.ts` — competition settings, comp/scores,
track submission — and `e2e/fixtures/mobile.test.ts` fails the unit run if a
name in it stops matching a real spec. Playwright treats a `testMatch` glob
that hits nothing as a project with fewer tests rather than an error, so
without that guard a rename takes a page out of phone coverage in silence.

**A device descriptor is not a resize.** `page.setViewportSize()` changes the
width and nothing else — the browser keeps a desktop user agent, keeps no
touch, and keeps resolving `(pointer: coarse)` to false, so none of the
phone-only CSS the app ships (the `pointer-coarse:` touch targets,
`env(safe-area-inset-*)`) is exercised, and `@media (hover: hover)` affordances
stay on screen. The project sets all of it at once and cannot be forgotten by
the next spec. That is the difference issue #643 was after, and it found a real
one on the first run: react-aria omits `aria-sort` on Android (TalkBack does
not support it) and puts the direction in `aria-describedby` instead, which no
desktop-UA test could ever have seen.

Two things to know when adding to it:

- **It is a Pixel 7, not 320px.** 320 is the floor the interaction guide
  commits to (`docs/interaction-guide.md` 3.3), not a device anyone
  holds. Tests whose subject IS the floor set 320 themselves *inside* the
  project, so they get the narrow viewport and the touch/UA emulation both.
- **The descriptor must be chromium.** `web/scripts/ensure-playwright-browsers.sh`
  installs chromium alone, so an iPhone descriptor (webkit) would send the run
  looking for a browser nothing here has.

A test that only means something on a phone carries the `PHONE_ONLY` tag
(`test("…", { tag: PHONE_ONLY }, …)`, from `e2e/fixtures/test.ts`), and the
desktop project never schedules it. It used to call `phoneOnly(isMobile)` as its
first line instead, which skipped correctly but only after the file's
`beforeEach` had signed in and loaded a page for nothing — about a second per
skip, eight skips a run. `DESKTOP_ONLY` is the reverse, for a behaviour a phone
deliberately lacks (a coarse pointer gets "Open in app" where a mouse gets a
download menu). Neither is for a test that fails on one device: everything else
in a listed spec runs in both projects, because the second pass is the whole
point.

## E2E on a fresh clone

- Playwright's Chromium installs itself. `test:e2e` and `test:e2e:ssr` run
  `web/scripts/ensure-playwright-browsers.sh` first, which downloads the build
  the PINNED Playwright asks for if it is absent (~300 MB, about a minute) and
  is otherwise a silent ~1s no-op. CI installs and caches its own, so the check
  costs nothing there.
  - CI installs the browser **without** `--with-deps`: `ubuntu-latest` already
    ships what headless Chromium needs, and the apt half could never be cached
    (it writes to `/usr/lib` and `/usr/share`), so it re-ran every job — 11–26s
    each, three shards a run. If a GitHub runner-image change ever removes a
    library, this fails loudly, with Chromium refusing to launch, rather than
    quietly: the suite does no visual diffing, so there is no screenshot a
    missing font could shift past a threshold unnoticed.
  - Playwright ties the browser revision to the library version, so a machine
    that already has *a* Chromium usually still lacks *this* one — in November
    2026 the web containers pre-baked revision 1243 while 1.64.1 wants 1248
    (Chrome for Testing 156). Without the script that surfaces as
    `Executable doesn't exist at .../chromium_headless_shell-1248/...` two
    minutes into the run, once the dev servers have finished booting.
  - Set `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD` to opt out (for an image that
    supplies browsers out-of-band). `0` and `false` mean *don't* skip, matching
    playwright-core's own `getAsBooleanFromENV()`. Calling `bunx playwright test`
    directly skips the check, the same way it skips `bun install`.
  - **Don't take a container's own briefing about the browsers on faith — check
    it.** The Claude Code web containers describe themselves as having
    `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` set, with an instruction never to run
    `playwright install` and to point `executablePath` at
    `/opt/pw-browsers/chromium` instead. Only the variable is real, and only
    sometimes: an August 2026 session found just `PLAYWRIGHT_BROWSERS_PATH`
    set, but a November 2026 session had `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
    too. When it is set, the script above steps aside as told, and the run
    fails two minutes in with the `Executable doesn't exist` error. The rest
    of the briefing held in neither session: `/opt/pw-browsers` was writable
    and the CDN was reachable through the proxy, so the pinned build installs
    beside the image's. Run
    `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bun run test:e2e` and the script
    fetches it, or install it once with
    `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium`.
    Believing the briefing costs real work — `docs/dependency-review-log.md`
    has four cycles that treated the stale build as unfixable and worked
    around it by hand. `env | grep PLAYWRIGHT` and `ls /opt/pw-browsers/`
    settle it in a second. Pointing
    `executablePath` at whatever the image happens to ship is the one option to
    refuse outright: it makes local runs green against a browser CI never tests.
- The auth worker needs `web/workers/auth-api/.dev.vars` (gitignored). Without it
  `BETTER_AUTH_URL` defaults to production, `isLocalDev()` is false, and
  `/api/auth/dev-login` 404s — every test fails at sign-in. The `test:e2e` script
  copies `.dev.vars.example` into place if the file is missing.
- If dev servers are already running from a previous session, `bun run kill-dev`
  clears them.

## Mapbox in the e2e suite

`e2e/fixtures/mapbox.ts` stands between the browser and Mapbox for every spec
that loads a map (`e2e/analysis-map.spec.ts` today). It solves two separate
problems, and they are worth keeping apart.

**The browser may have no route to Mapbox at all.** In a sandboxed container —
Claude Code's web containers are the case that forced this — Chromium's egress
is closed: every external HTTPS request dies with `net::ERR_CONNECTION_RESET`
after ~13s, whatever the destination. A bare IP fails identically, so it is
neither DNS nor TLS nor anything Mapbox-specific, and pointing Chromium at the
agent proxy does not help. Playwright's **Node** side can reach the network and
`route.fetch()` runs there, so the handler fetches Node-side and fulfils into
the browser. That is free on a normal runner, so it is unconditional.

Know the shape of this failure, because it is silent and total. With no route to
Mapbox the page still *looks* alive: `.mapboxgl-canvas` mounts, the zoom and
compass controls render, the Mapbox logo appears, and **nothing is logged**. The
style request simply never returns. `expect(canvas).toBeVisible()` passes against
a blank map for ever. The two things that do give it away are the scale bar — a
map that never moved sits at world zoom and reads in thousands of kilometres —
and the attribution, which Mapbox writes only once the style is parsed. Assert
one of those, never the canvas alone.

**A map starting up holds the page's main thread.** Without a GPU, which is CI
and any container, Chromium draws WebGL in software, and a page that starts a
Mapbox map does nothing else until the map has started. On the waypoints page
in December 2026, single tasks of 1.5 to 3.4 s were measured on a production
build and up to 6.3 s on the dev server. With WebGL switched off in the page
there were none over 0.3 s. A fetch the server answered in 30 ms does not
resolve until the task ends, so a list can appear seconds after its data
arrived.

- The first check after opening or returning to a page with a map needs more
  than the default 5 s. `MAP_STARTING` in `e2e/comp-hazards.spec.ts` is 20 s.
- In a failure this shows as a call log with one or two polls in five seconds,
  where Playwright would normally poll many times.
- To see it, log `longtask` entries from a `PerformanceObserver` in an init
  script. How long the same start-up takes with a GPU has not been measured.

**Live tiles are not deterministic.** A full analysis page pulls 7–27 MB over
100–350 requests, and the tile set is a function of the camera: one zoom-in
click asked for 48 tiles nobody had seen before. So the APIs are split by what
their URL is keyed by:

| Handling | APIs | Why |
|---|---|---|
| Recorded | `/styles/v1` (style JSON + iconsets), `/fonts/v1`, `/search/geocode/v6` , `/v4/mapbox.terrain-rgb` | Keyed by something the test controls. `analysis/elevation.ts` pins zoom 13 and derives the tile from lat/lon alone, so camera, viewport and window size cannot shift it. |
| Synthesised | `/v4/<vector tilesets>` (empty tile), `/raster/v1` (flat Terrain-RGB PNG), `/3dtiles/v1` | Keyed by the camera. No recording survives a pan, a zoom or a different viewport. |
| Dropped | `events.mapbox.com`, `/map-sessions` | Telemetry and billing. |

Stubbing the basemap costs less than it sounds, because everything worth
asserting on — track geometry, turnpoint circles, glide labels, hover and click
picking, layer toggles — is drawn by *us*, in GeoJSON layers on top. Those need
the style to load so the map fires `load` and accepts layers; they do not need
the imagery underneath. The result is a suite that runs offline in ~2.3 MB of
recordings instead of 27 MB of tiles, and that can pan and zoom freely.

The one real exception is `queryTerrainElevation()` (`mapbox-provider.ts:190`,
`:433`, `:1592`), which reads actual DEM pixels and reads 0 m everywhere against
the flat stub. A test that depends on it wants `MAPBOX_LIVE=1`, or should assert
through `analysis/elevation.ts`, whose tiles *are* recorded.

```bash
bunx playwright test e2e/analysis-map.spec.ts              # offline, default
MAPBOX_RECORD=1 VITE_MAPBOX_TOKEN=… bunx playwright test … # refresh recordings
MAPBOX_LIVE=1 VITE_MAPBOX_TOKEN=… bunx playwright test …   # live, incl. the smoke test
```

**The suite needs a token to exist, but not a real one.** `playwright.config.ts`
gives the frontend server a fake `VITE_MAPBOX_TOKEN` when the environment has
none, so the map specs run for anyone with no credentials — and CI has none.
Without any token mapbox-gl refuses to construct a `Map` at all (no canvas, no
controls, no scale bar), `PLACE_SEARCH_AVAILABLE` is false so the geocoder
combobox never renders, and `analysis/elevation.ts` throws "Mapbox access token
is not configured". None of those name the missing variable, which is how a
suite green on a developer's machine — where the real token is usually
exported — went red on the runner. A real token still wins when present, which
is what `MAPBOX_RECORD=1` and `MAPBOX_LIVE=1` need.

A recording that is missing **fails the test** rather than quietly reaching the
network (which, in a sandboxed container, would hang for 13s and then fail for
the wrong reason). The handler prints `[mapbox] no recording for …` the moment
it happens, because a missing recording normally breaks a product assertion
first — the geocoder renders "Search is unavailable right now." and the test
fails on *that*, describing the symptom and never the cause.

Re-record when the custom Studio style `poklet/cmkceyuoc00ha01svg6lb767k`
changes, when a spec asks the geocoder something new, or when a waypoint moves
to a different terrain tile. `e2e/fixtures/mapbox-recordings.test.ts` guards the
split — it fails if a camera-keyed family ever lands on the recorded side, or if
the directory outgrows its 4 MB budget.

## Before you trust an e2e failure (issue #477)

**A long list of unrelated failures usually means the stack died, not that twelve
things broke.** `e2e/reporters/stack-health.ts` probes the Workers and the dev
server after any failure and, if they've stopped answering, says so — only the
FIRST failure can be real, the rest ran against a dead port. In an older report
the same thing shows up as an `error-context.md` snapshot of the app **signed
out** where an admin control was expected: dev-login failing, not a UI
regression.

**The Workers now come back by themselves, so the usual outcome is one flaky
test rather than a lost run.** `wrangler dev` exits on its own when a client
connection is severed mid-request: its ProxyWorker reports
`Error: Network connection lost.` and its ProxyController treats any ProxyWorker
error as fatal (still true in wrangler 4.118.0). That cost roughly one CI run in
eight — a random test failed, then every test after it. Three things now cover
it, and reading a failure means knowing which one spoke:

- `web/scripts/dev-workers.sh` supervises wrangler and restarts it. It announces
  every restart with a `dev-workers:` banner, and refuses to restart in the three
  cases where restarting would only hide the real message: a session that never
  bound the port at all, ports something else still holds, and more than
  `DEV_WORKERS_MAX_RESTARTS` (10) deaths.
- Every test, and every `beforeAll` and `afterAll` hook, waits for `/__ready`
  before it starts (`e2e/fixtures/test.ts` — this is why specs import
  `test`/`expect` from there and **not** from `@playwright/test`). Anything
  scheduled into the restart gap waits it out instead of asserting against a
  closed port. The wait has a timeout of its own, so it never comes out of the
  test's or the hook's budget.
  - The hooks are covered on purpose. A plain auto fixture reaches only tests:
    Playwright runs a file's `beforeAll` before any test-scoped fixture, and
    29 specs have one, most of which sign in and build a competition over the
    API. CI run
    43686074965 lost a shard to that gap. Wrangler died inside
    `task-scores-admin.spec.ts`'s `beforeAll`, and the retry's `beforeAll` ran
    into the restart a second later and failed too. The fixture now uses
    `auto: "all-hooks-included"`, the mode Playwright's own trace recording
    uses. That mode is missing from Playwright's public types, so
    `e2e/stack-wait.spec.ts` fails if an upgrade stops honouring it.
  - A worker-scoped fixture would not do. With `workers: 1` the worker is
    reused from file to file, so it waits before the first file's hooks only,
    and again only after a failure replaces the worker.
  - What stays exposed is a crash in the MIDDLE of a test or hook. That attempt
    fails, because a request that was already lost cannot succeed, and the
    retry gets the live stack. A test that polls an API in a loop can call
    `waitForStack()` itself, as `explain-affordance.spec.ts` does.
- The reporter interrupts the run only if the stack **stays** down. If it
  recovers, the reporter prints what happened and lets `retries: 1` re-run the
  one casualty against the live stack.

So a `dev-workers:` banner or a `[stack]` line in an otherwise green run is not
noise: it means the workaround fired, and it stays printed on purpose.

**To check the recovery yourself,** send SIGTERM to the
`wrangler-dist/cli.js dev` process (not to `dev-workers.sh`) while a spec runs,
with `--retries=1`. Wrangler shuts down as it does after its own fatal error,
the supervisor prints its banner, and the run should end with a flaky test, not
a failed one. Killed between two files, it should not fail at all: the next
file's `beforeAll` prints a `[stack]` line and waits.

**What severs the connection is not known yet, and it is not a closing page.**
The e2e frontend server (`web/scripts/e2e-serve-dist.ts`) reads each proxied
request and its answer in full, so a browser that gives up on a request never
cuts it off at wrangler's end. In CI run 43686074965, the request that got
`Error: Network connection lost.` back was a track upload whose client was
still waiting for the answer. Both crashes in that run fell inside
`createScoredComp`'s burst of uploads (`e2e/fixtures/scored-comp.ts`), and
each upload starts a recompute of the task's scores in the background. That
burst is a lead, not a finding. It did not reproduce locally, even under CPU
load, and that run kept no request log to check it against. The next crash
will name its request (below).

**Reading a crash: the session log.** wrangler prints a line for each request
on stdout, and Playwright's `webServer` throws a server's stdout away. So
`web/scripts/dev-workers.sh` also copies everything wrangler prints, and its
own banners, into `web/.wrangler/dev-workers.log` (`DEV_WORKERS_LOG`
overrides). Each line carries a UTC time to the millisecond, with the colour
codes taken out. The file is emptied when the supervisor starts and kept across
restarts.

- wrangler writes a request's line only once it has **answered**
  (`[wrangler:info] POST /api/… 201 Created (431ms)`), so the request a crash
  cuts off would never appear. The dev-router therefore also writes a line as
  each request **arrives** (`[dev-router] → POST /api/…`). A request that
  arrived and has no wrangler line before the `dev-workers: wrangler dev died`
  banner was in flight when wrangler died.
- `bash web/scripts/wrangler-crashes.sh` prints the 60 lines before each death
  (pass a number for more), or one line saying there was none. CI runs it after
  every e2e run, green ones included, because a crash that recovers is the
  usual case. A run with a crash also gets a "wrangler dev died" warning on its
  summary. The whole file is in the job's uploaded Playwright report.
- There is no file when the supervisor's output is a terminal. Copying the
  output would make wrangler's stdout a pipe, and wrangler offers its hotkeys,
  `q` among them, only to a terminal. You can read a terminal yourself.
  `bun run dev` and every e2e run do keep the file.
- wrangler's own debug log (`~/.config/.wrangler/logs`, one file per wrangler
  command) is a different file, and it names no requests. It holds every
  message at every level, debug included, whatever `WRANGLER_LOG` says, so a
  file runs to hundreds of kilobytes. `bash web/scripts/wrangler-debug-logs.sh`
  prints each file's `error` blocks and its last few messages, debug left out
  (pass a number for more), which is what CI prints when an e2e job fails
  (#569). Do not set
  `WRANGLER_LOG=warn` to quieten a run: it does not shrink that file, and it
  drops the `[wrangler:info]` request lines the session log above is built
  from.

**Every failing spec passing in isolation** is the tell for shared-state trouble.
The e2e suite writes to the *persistent* local D1 (`web/.wrangler/state`), so
anything a spec creates and doesn't delete is still there next run. The rules:

- A spec that creates a comp names it with a prefix from `e2e/fixtures/stack.ts`
  (`E2E …`) and deletes it in an `afterEach`, asserting the delete succeeded.
- A spec that needs an account uses a **stable** `…@test.local` identity
  (dev-login signs up-or-in, so it's created once and reused) rather than minting
  a per-run one, and empties whatever that account accumulates.
- `e2e/global-setup.ts` sweeps E2E-prefixed comps left behind by a killed run — a
  net, not a bin. `bun run kill-state` (then `bun run seed`) remains the hard
  reset.

`playwright.config.ts` is pinned to `workers: 1` for **test isolation**, not for
the D1 race (which is fixed): the specs share the seeded sample comp and the
super-admin account. Give them their own fixtures before raising it.

## Two worktrees at once (the green-but-meaningless run)

`reuseExistingServer` is on outside CI, so a `bun run test:e2e` in worktree B
**silently reuses worktree A's dev server on :3000** and asserts every
expectation against the wrong code. Nothing warns you: the run is green, and it
means nothing. This is not hypothetical — it cost an afternoon, and the tell
was a checkbox that "did not render" because the tree under test never had it.

Give the second worktree its own ports:

```bash
DEV_FRONTEND_PORT=3100 DEV_API_PORT=8890 DEV_API_ORIGIN=http://localhost:8890   DEV_INSPECTOR_PORT=9330 bun run test:e2e
```

- `DEV_FRONTEND_PORT` — Vite (`web/frontend/vite.config.ts`) and the e2e
  suite's server for the build (`web/scripts/e2e-serve-dist.ts`).
- `DEV_API_PORT` — the one wrangler session (`web/scripts/dev-workers.sh`).
  `DEV_API_ORIGIN` must agree, because it is what the specs talk to directly.
- `DEV_INSPECTOR_PORT` — wrangler's devtools port. Without it the collision is
  reported as `Address already in use (127.0.0.1:9232)`, which names neither
  port you set.
- **Also edit `web/workers/auth-api/.dev.vars`**: `BETTER_AUTH_URL` is the
  trusted origin, so on a different frontend port every signed-in test fails
  with `INVALID_ORIGIN`. The file is gitignored; put it back afterwards.

`test:e2e:ssr` serves on :3100 by default (`SSR_PORT` overrides) and honours
`DEV_API_PORT` too.

**Quick check that a port is yours:** hit a route only your branch has. A 404
means you are about to test somebody else's tree.

## Isolated preview (`bun run preview:container`)

`bun run preview` binds the host's :3000 (pages dev), :8790 (the dev-router
fronting all three Workers) and a workerd inspector, coordinates them through
wrangler's localhost-only dev registry, and keeps D1 + R2 in
`web/.wrangler/state` — so a second copy collides on all three counts. The state
collision is the durable reason for the container, not the port count.

`preview:container` runs the whole stack inside one Apple `container(1)` VM
(`Containerfile` + `web/scripts/container-preview{,-entry}.sh`, macOS 26+ / Apple
silicon). The stock ports stay inside the VM, only `PORT` (default **3200**) is
published, and D1 + R2 live on a per-`PORT` named volume — so `PORT=3201` is a
wholly independent instance.

**One published port is enough because the browser never talks to anything
else:** `/api/*` and the SSR `/comp` pages are same-origin Pages Functions that
reach the Workers over service bindings, in-process. The lone exception is
AirScore import — `src/analysis/airscore-client.ts` calls same-origin
`/api/airscore` (it hardcoded `http://localhost:8787` until #477), and there is
still no `functions/api/airscore/` proxy, so that path 404s in the container
exactly as it does in prod. Adding the proxy fixes both at once.

### Four load-bearing details, each learned the hard way

- **Base image is `node:<version>-slim` + bun, not `oven/bun`.** wrangler is a Node CLI
  and refuses the Bun runtime; on a bun-only image auth-api dies at startup with
  the un-Googleable `Unexpected server response: 101`. The tag is the exact
  version in `.node-version`, which CI's `setup-node` steps read too: astro
  refuses to start below its own Node floor, so the image and CI move together.
- **Source is bind-mounted read-only at `/src` and rsync'd to `/app`**, never
  `COPY`d — so an edit needs a container restart, not an image rebuild.
  `node_modules` must come from the image: the host's is macOS-arm64. The rsync
  excludes `node_modules/` (arch), `.wrangler/` (that path is the mounted D1/R2
  volume) and `dist*/`. The image is **rebuilt automatically** when the dependency
  inputs drift — the script hashes exactly what the Containerfile's deps layer
  COPYs (`bun.lock`, workspace manifests, `patches/`) and compares against a
  stamp at `web/.wrangler/container-preview-<image>.deps`; `REBUILD=1` forces it.
  Content hash, not mtime, so a branch switch or a touched source file doesn't
  trigger one. This is a **speed** optimisation only: the entrypoint's
  `bun install --frozen-lockfile` reconciles `node_modules` to the staged
  lockfile, so a missed rebuild costs a slower start and never wrong dependencies.
- **`.dockerignore` patterns must be `**/`-prefixed.** A bare `node_modules`
  matches only the repo root, which left ~490 MB of nested
  `dist`/`node_modules`/`.wrangler` in the context and stalled the build for 20
  minutes.
- **Default port is 3200, and the script refuses an occupied port.** A native
  `bun run dev` binds Vite to `[::1]:3000` while a published container port binds
  `127.0.0.1:3000`; macOS treats those as different sockets, so both bind and
  `localhost` silently serves whichever the resolver picked — you debug the wrong
  process. `vite build` also needs `--memory` ≥ ~4G or it is OOM-killed (exit
  137).

## Testing on a phone (dev tunnel)

`TUNNEL=1 bun run dev` plus a named Cloudflare Tunnel serves the local Vite
server at `https://<word>-dev.glidecomp.com` with HMR intact. The hostname is
behind Cloudflare Access, and `cloudflared` checks the Access token on every
request, so only the owner reaches it.

The `TUNNEL` env var gates two settings in `web/frontend/vite.config.ts` —
`allowedHosts: ['.trycloudflare.com', '.glidecomp.com']` and
`hmr.clientPort: 443` — which are **deliberately not unconditional**, because
`clientPort: 443` breaks HMR on plain localhost. Only Vite needs exposing;
`/api/*` and Astro are proxied server-side.

The commands, the Access set-up and the checks to run before sharing the URL
are in `.claude/skills/dev-tunnel/SKILL.md`.

## Branch preview deploys

Every branch gets a Cloudflare Pages branch-alias URL that always tracks the
branch's latest commit.

Get it from `bun run preview-url` — optionally `bun run preview-url -- --check`
to confirm the alias is live, or pass a branch name. **Never derive it by hand.**
The slug is the branch name lowercased, non-alphanumerics replaced with `-`,
truncated to 28 chars — and the truncation usually lands mid-token, leaving a
final character that reads like a typo you should trim but isn't
(`claude/glidecomp-issue-454-0midgz` → `claude-glidecomp-issue-454-0`, trailing
`0` and all). Getting it wrong publishes a 404 in a PR body, which is why it's a
script: `web/scripts/preview-url.sh` prints the URL alone on stdout, so
`PREVIEW=$(bun run --silent preview-url)` works.
