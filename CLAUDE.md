# CLAUDE.md

GlideComp analyses hang gliding and paragliding competition tracklogs (IGC
files): GAP scoring with explanations, task analysis, glide and thermal
analysis. Production: https://glidecomp.com

## Architecture

A Cloudflare monorepo on the Workers Paid plan ($5/mo). Add no paid service
beyond it.

- `web/engine` — pure TypeScript analysis library: IGC/XCTask parsing, event
  detection, GAP scoring, task analysis (`src/analysis/`), track quality,
  weather. No DOM; all track analysis runs in the browser.
- `web/base-map` — paints a map from open data, for the pre-rendered map and
  the PDF exports.
- `web/frontend` — Vite app on Cloudflare Pages:
  - the SPA, `src/react/` (served from `src/app.html` via `public/_redirects`),
    on react-aria-components (`src/react/rac/`) and Tailwind (tokens in
    `src/react/globals.css`);
  - the content pages (`/`, `/about`, `/assistant`, `/legal`, `/scoring/*`,
    `/organisers/*`, the 404), prerendered by the Astro app in `web/frontend/static/`;
  - the public comp pages, server-rendered ([docs/ssr.md](docs/ssr.md));
  - the analysis page and the 3D replay, separate vanilla-TS Vite entries.
- `web/workers/*` — auth-api, competition-api, airscore-api on D1 + R2,
  reached through the Pages Functions proxies in `functions/api/`. Locally
  they run in one `wrangler dev` behind the `dev-router` Worker on :8790.
- `web/workers/mcp-api` — the `/mcp` endpoint for an organiser's own
  assistant, signed in with OAuth ([docs/mcp.md](docs/mcp.md)). It owns no data.
- `web/workers/browser-errors` — logs the errors from visitors' browsers that
  `src/browser-errors.ts` buffers and sends, and the browser's own CSP,
  Permissions-Policy and crash reports. It stores nothing
  ([docs/observability.md](docs/observability.md)).

## Build and test

- `bun run dev`, `bun run test`, `bun run typecheck:all`, `bun run test:all`.
  These run `bun install` first. A direct call (`bun test ./web/engine`,
  `bunx playwright`, `tsc`) does not: run `bun install` yourself, or the
  missing modules show up as ordinary test failures.
- Run the e2e with `bun run test:e2e` and `bun run test:e2e:ssr`, which also
  fetch the Chromium they need. Read "Before you trust an e2e failure" in
  [docs/local-dev.md](docs/local-dev.md) before you debug one.
- A new `e2e/*.spec.ts` goes in a CI shard in `e2e/fixtures/shards.ts` in the
  same commit (and in `MOBILE_SPEC_FILES`, `e2e/fixtures/mobile.ts`, if it
  should run on a phone too). A spec in no shard never runs in CI.
- In a git worktree, give the e2e its own ports, or it silently tests another
  worktree's dev server and passes:
  [docs/local-dev.md](docs/local-dev.md#two-worktrees-at-once-the-green-but-meaningless-run).
- There is no code formatter. Never run Prettier or any other; match the
  surrounding style by hand.
- Python scripts declare dependencies in a PEP 723 `# /// script` block and
  run with `uv run`. No `pip install`, no `requirements.txt`.
- The backlog is [GitHub issues](https://github.com/pokle/glidecomp/issues).
  Don't recreate `docs/TODO.md`. Dated docs (`docs/2026-*.md`) are snapshots,
  not current status.
- When you open or push to a PR, put the branch preview URL in the PR body
  and in the chat. Get it from `bun run preview-url`; never work it out
  yourself.

## Writing

- **Australian English in all prose a person reads**: UI copy, messages,
  page content, `docs/`, code comments, commit messages, PR bodies.
  organise, analyse, colour, behaviour, metre, centre, catalogue, defence,
  licence (noun) / license (verb), travelled, modelling.
- **Never respell code.** Identifiers, CSS/Tailwind classes (`items-center`),
  DOM and CSS properties (`color`), JSON/DB fields, API routes, packages and
  third-party names (`optimizer`) keep their spelling. Quoted external text
  (FAI/CIVL wording, other tools' errors) is reproduced verbatim.
- Write plain statements of fact with the `obvious-adams` skill. Write for
  the reader of each screen ([docs/language-guide.md](docs/language-guide.md)):
  pilots are in a hurry, so be terse; organisers need to know the setup is
  right, so be factual and warn when something is off. You may change
  wording without asking; list the changes in the PR.

## Rules

The long form of each rule, with the code that owns it and the reasons, is
in [docs/rules.md](docs/rules.md). Read its section before you work in that
area.

### Every mutation (competition-api)

These two are part of "done" for every mutating route handler.

- **`audit()`** (`src/audit.ts`) for every mutation that could affect a
  competition's scores. The description is a specific sentence naming the
  subject, with old and new values from `describeChange()`. The log is public.
- **`bumpAndRevalidateScores()`** (`src/score-store.ts`) right AFTER the DB
  write of any scoring input. Reads never compute, so a missed bump serves
  stale scores forever. Scoring inputs: tracks, penalties, task
  xctsk/date/classes, comp `category`/`scoring_format`/`gap_params`, pilot
  name/class/status. Team names need no bump. `task_weather` and
  `pilot_ranking` take neither call; `comp_pilot.wprs_points` is audited but
  not bumped. Anything new derived from scoring inputs joins the batch in
  `bumpScoreInputs()`, not new call sites.

### Correctness

- **Scoring decisions are explainable**: `web/engine/src/score-explanation*.ts`,
  shown on the report card.
- **A pilot's registration is never guessed. Names may propose, never
  dispose**, and so may loggers: `nameAffinity()` and `findLoggerPilots()`
  only order or suggest. `pilot-linker.ts` and `pilot-resolver.ts` must keep
  refusing to auto-link on a name. Every submission emails the registered
  pilot. See [docs/track-submission.md](docs/track-submission.md).
- **A link to an account is confirmed, or it is not** (`link_basis`). Whatever
  sets `comp_pilot.pilot_id` sets it too (`linkEntry()`,
  `web/workers/shared/src/entry-links.ts`), and what an account may change on
  its entry is `competition-api/src/entry-rights.ts`. Never show an organiser
  an account's email they did not enter.
- **A track is filed on the day it was flown.** Every write of a track's task
  asks `trackPlacementRefusal()` (`competition-api/src/track-day.ts`), which
  uses the engine's `judgeTrackDay()`. No bypass, no override flag, no second
  date comparison.
- **A replaced track is kept 30 days, and the pilot can put it back.** Every
  upload writes an R2 key of its own; a write that changes a `task_track`
  row's file goes in one batch with `keepCurrentTrack()`
  (`competition-api/src/track-versions.ts`).
- **A team is one name.** Every write of `team_name` goes through
  `TeamSpellings` (`competition-api/src/team-name.ts`). A near miss is
  offered ("Did you mean…?"), never applied.
- **Which tasks count has one owner.** A practice day is scored and never
  counts; a cancelled task keeps its tracks and is not scored. Anything added up
  across tasks starts from `countedTasksStatement()`
  (`competition-api/src/score-store.ts`), and the pages say which a task is
  (`comp/PracticeDay.tsx`, `comp/CancelledTask.tsx`).
- **A failure to ask is not an answer.** A dropped request or 5xx is never
  recorded as "signed out" or "not found": retry, then decide. Use
  `getCurrentUser()`, `fetchWithRetry()` (for every comp/task page load, not a
  bare `$get`), `resolveUser()` and `src/react/lib/retry.ts`. A 4xx is a real
  answer: never retry it.

### Visibility and access

- **A hidden (`test`) comp opens for its admins and whoever holds its link,
  never for its id alone.** The `share_key` rides in the URL after the id.
  Read routes gate through `hiddenFromViewer()` via `readVisibleComp()` (one
  D1 batch); write routes through `hiddenFromCaller()`. Build comp URLs with
  `compUrlId()` so the key goes with the id. Never put a key in the audit log
  or a log line (`redactShareKeys()`), and never copy a URL from the platform
  logs anywhere unredacted. List, search, lookup, sitemap and MCP never name a
  hidden comp to a non-admin.
- **An assistant reaches GlideComp only through doors opened on purpose.**
  mcp-api calls competition-api routes with the caller's token, never D1. A
  route an assistant may call is a row in `MCP_ROUTES`
  (`competition-api/src/middleware/mcp-fence.ts`); a new kind of change gets a
  new scope, never a wider existing one.
- **The search index maintains itself**: add no call site for it. Adding a
  column to a search document means extending its trigger's `UPDATE OF` list
  and bumping `SEARCH_DOC_REV`.
- **A dead link is a searchable one.** A 404 under `/comp` renders
  `components/NotFound.tsx`, which asks `GET /api/comp/lookup` for pages that
  carry the dead path's words now. The lookup knows nothing about URLs; those
  are built in `lib/slug.ts`.

### Frontend

- **Read [docs/interaction-guide.md](docs/interaction-guide.md) before you
  design or change anything a person sees or touches.** It owns every rule
  about behaviour and accessibility (WCAG 2.2 AA). Write a new interaction
  rule there, not here, and add a row to its Part 6 for a new pattern. Put its
  Part 7 checklist in any PR that touches UI.
- **One component kit: react-aria-components in `src/react/rac/`.** Read
  [docs/2026-07-18-rac-adoption-guide.md](docs/2026-07-18-rac-adoption-guide.md)
  before touching kit code. There is no shadcn: add a missing component to
  `rac/`. A pattern has one component (page bar, page foot, `FormPage`, `Form`,
  `RowContent`, `useLeave()`, the draft store, `AltitudeField`, `DangerCard`,
  …); use it rather than writing it again.
- **Every form submits through `rac/form.tsx`.** The server refuses with
  `{ error, field }`. A one-control action is `useAction` +
  `ActionErrorBanner`; an action inside a form is `useFormAction`.
- **No string becomes HTML**, anywhere in `src/`. The vanilla pages render
  with lit-html (`html` + `renderInto()`, `src/render-html.ts`); never
  `innerHTML`, `unsafeHTML` or `escapeHtml()`. `src/html-sinks.test.ts`
  enforces it.
- Use Tailwind utilities over custom CSS. The analysis page's few vanilla
  classes live in `src/analysis.css`.
- **SSR-safety**, for anything the server-rendered comp pages import
  ([docs/ssr.md](docs/ssr.md)):
  - no `window`/`document`/`localStorage` at module scope (guard with
    `typeof window`);
  - dates and times only through `formatTaskDate`/`formatDate`
    (`lib/format.ts`) and `formatInstant` (`lib/time.ts`): `Intl` may supply
    numbers, never words or punctuation;
  - keep the `entry-server` and `entry-client` React trees identical;
  - keep mapbox and three behind `lazy()`;
  - new server-side data goes through the route's loader in
    `src/react/loaders.ts`;
  - dev serves no SSR, so verify with `bun run test:e2e:ssr`.
- **Content pages: the rule is SEO, not a JS ban.** Every word and image is in
  the prerendered HTML and the page works with JS off. Enhance with vanilla
  JS/CSS only, never the RAC kit. The home page's list of competitions is put
  in at the edge ([docs/ssr.md](docs/ssr.md#the-home-pages-competitions)).
- **The report card** (`pages/PilotScoreDetail.tsx`) has six rules (worked
  arithmetic, published `gap_params`, emphasis charts, the track-cleaning
  chart, the flight charts, the result first): read "The report card" in
  [docs/rules.md](docs/rules.md) first.
- **The analysis page opens anonymously for one URL shape only**, the report
  card's deep link, gated by the whitelist `isPublicCompLink()`. It is
  client-side only: a change for it in `web/workers/` has gone too far.
- **The paper copy of the scores is `scores.pdf`** (`src/results-record/`).
  Add no print styling to the scores pages.
- **A zero altitude is never "missing".** 0 is a known altitude; absent is
  `undefined`. Only OziExplorer `.wpt` states feet. Never read a Terrain-RGB
  pixel through a canvas; use `analysis/terrain-elevation.ts`. See
  [docs/waypoint-altitudes.md](docs/waypoint-altitudes.md).

### Engine

- **A scoring change writes a note; it never bumps a number.** Add
  `web/engine/scoring-changes/NNN-slug.md` saying whether points move, by how
  much and for whom. CI checks for it. See
  [docs/scoring-version.md](docs/scoring-version.md).
- **Never write inline geo math.** Use `web/engine/src/geo.ts`.
- `parseIGC` fixes are non-decreasing in time. Rely on it; don't re-derive it.
- A detector window is measured in seconds, never in fixes. Where a coarse
  log can't show a detail, leave the pilot out with `coarseLoggerGate()`.
- Maps follow [docs/mapbox-interactions-spec.md](docs/mapbox-interactions-spec.md).
- Track quality ([docs/track-quality.md](docs/track-quality.md)): a withheld
  pilot is seated last at 0 with reasons, never deleted, and every verdict is
  organiser-overridable. Re-tune thresholds only via `audit-track-quality.ts`.
- **Task analysis and comp analysis are different things.** Task analysis is
  one task, stored (`task_analysis`), at `/comp/:id/task/:id/analysis`. Comp
  analysis aggregates the stored task analyses, at `/comp/:id/analysis`.
  Never call either "field analysis". Across years, say "one constant
  measuring instrument", never "comparable scores".
- Weather is provider-neutral and a prediction is never shown as a record
  ([docs/weather.md](docs/weather.md)).

## Where things live

| Topic | Doc |
|---|---|
| The rules above, in full | [docs/rules.md](docs/rules.md) |
| Local dev, e2e, tunnel, preview URLs | [docs/local-dev.md](docs/local-dev.md) |
| How the interface behaves (interaction + accessibility) | [docs/interaction-guide.md](docs/interaction-guide.md) |
| How the words are written (who reads each screen) | [docs/language-guide.md](docs/language-guide.md) |
| RAC component kit conventions | [docs/2026-07-18-rac-adoption-guide.md](docs/2026-07-18-rac-adoption-guide.md) |
| SSR'd public comp pages + `scores.csv` | [docs/ssr.md](docs/ssr.md) |
| The results record (`scores.pdf`) | [docs/results-record.md](docs/results-record.md) |
| Provisional and official scores | [docs/scores-mark.md](docs/scores-mark.md) |
| The pre-rendered map (routes and tracks with no Mapbox) | [docs/comp-map.md](docs/comp-map.md) |
| The waypoints map to print (`waypoints.pdf`) | [docs/waypoints-map.md](docs/waypoints-map.md) |
| Track submission (incl. anonymous) | [docs/track-submission.md](docs/track-submission.md) |
| Copying a comp, roster or route; cloning a task | [docs/comp-copy.md](docs/comp-copy.md) |
| A production comp in local dev (`/dev/import-comp`) | [docs/comp-transfer.md](docs/comp-transfer.md) |
| Bundled comps, seeding, synthetic fixtures | [docs/sample-data.md](docs/sample-data.md) |
| Database | [docs/database.md](docs/database.md) |
| Score caching (stale-first) | [docs/score-caching-stale-first-plan.md](docs/score-caching-stale-first-plan.md) |
| Engine generation + scoring changelog | [docs/scoring-version.md](docs/scoring-version.md) |
| Track data quality | [docs/track-quality.md](docs/track-quality.md) |
| Comp and task analysis internals | [docs/2026-07-18-field-analysis-plan.md](docs/2026-07-18-field-analysis-plan.md) |
| Thermal shapes | [docs/thermal-shapes.md](docs/thermal-shapes.md) |
| Task weather + weather notes | [docs/weather.md](docs/weather.md) |
| Site search | [docs/2026-08-01-site-search.md](docs/2026-08-01-site-search.md) |
| Waypoint altitudes | [docs/waypoint-altitudes.md](docs/waypoint-altitudes.md) |
| Hazards and areas of interest | [docs/area-features.md](docs/area-features.md) |
| The open-distance task diagram | [docs/open-distance-diagram.md](docs/open-distance-diagram.md) |
| Unsaved drafts (`lib/draft-store.ts`) | [docs/drafts.md](docs/drafts.md) |
| Map interaction spec | [docs/mapbox-interactions-spec.md](docs/mapbox-interactions-spec.md) |
| CIVL world rankings | [docs/civl-rankings.md](docs/civl-rankings.md) |
| Information architecture | [docs/2026-07-08-information-architecture-v2.md](docs/2026-07-08-information-architecture-v2.md) |
| 3D replay | [docs/3d-flight-replay-notes.md](docs/3d-flight-replay-notes.md) |
| Worker logs, traces, Issues | [docs/observability.md](docs/observability.md) |
| MCP endpoint for organisers' assistants | [docs/mcp.md](docs/mcp.md) |
| Standards register + monthly check | [docs/standards/review-log.md](docs/standards/review-log.md), `/standards-check` |
| Build speed + monthly check | [docs/build-speed-log.md](docs/build-speed-log.md), `/build-speed-check` |
