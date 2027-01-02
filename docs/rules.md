# Standing rules, in full

`CLAUDE.md` states each of these rules in a line or two. This is the long
form: what each rule covers, the code that owns it, and why it exists. Read
the section for the area you are working in before you change it. When a
rule changes, change it here and in `CLAUDE.md` in the same PR.

The writing rules (Australian English, never respelling code) are in
`CLAUDE.md` alone.

## Correctness and transparency

- **Decisions MUST be explainable.** Return explanations for scoring decisions
  and support unit testing. The explainers live in
  `web/engine/src/score-explanation*.ts` and surface on the **report card**
  (`/comp/:id/task/:id/pilot/:id`, `src/react/pages/PilotScoreDetail.tsx`). See
  the report-card rules below.
- **A pilot's registration is never guessed**
  ([docs/track-submission.md](track-submission.md) has the flow and the
  reasons). If a competition holds any UNCLAIMED `comp_pilot` row, a
  signed-in upload asks which one the pilot is (`findEntry()` in
  `roster-entry.ts` → `409 identity_ambiguous`; the form settles it beforehand
  via `POST /api/comp/:comp_id/registration/resolve`). Guessing used to make a
  silent second roster row whenever the organiser mistyped an email, and the
  phantom counted in launch validity (S7F §10.1).
  - **Names may propose, never dispose.** `nameAffinity()` orders the picker so
    the pilot's own entry is first. Nothing branches on it, and the decision to
    ask involves no names at all. `pilot-linker.ts` and `pilot-resolver.ts`
    still refuse to auto-link on a name, and must keep refusing.
  - **A link to an account is confirmed, or it is not**
    ([docs/track-submission.md](track-submission.md#whose-account-is-it)).
    `comp_pilot.link_basis` says which: the email the organiser entered, an
    organiser's Confirm, or the pilot registering themselves. An ID or a choice
    from the list links and does not confirm. Whatever sets `pilot_id` sets
    `link_basis` in the same statement; `linkEntry()` in
    `web/workers/shared/src/entry-links.ts` is the way to, outside the roster
    routes. An unlink by an organiser stands (`comp_pilot_unlinked`): every
    query that proposes entries to an account carries `notUnlinkedSql()`.
    A save from the roster routes changes the link only when what the
    organiser entered does, through `linkStatements()` (`routes/pilot.ts`): the
    link may have changed since the page was loaded.
  - **Two entries become one only when an organiser merges them**
    ([docs/track-submission.md](track-submission.md#one-pilot-two-entries)).
    `competition-api/src/pilot-merge.ts` says what becomes of every table that
    refers to an entry, and `test/pilot-merge.test.ts` fails on a new one. A
    page may point at two entries that look alike; it never joins them or
    chooses between their results.
  - **What a pilot may change is `entry-rights.ts`**
    (`authorizeStatusMutation()`, `enteredByOthers()`). Another pilot may file
    a track for them and nothing else, because a track is the one thing they
    are emailed about and can undo.
  - **An account's email address is the account's.** The roster shows it to an
    organiser only where they entered the same address on the entry
    (`knownEmail()` in `routes/pilot.ts`, and the comp export).
  - **A logger may propose, never dispose** either. The form names "the pilot
    this logger last flew for" (`igcLoggerId()`, `task_track.logger_id`,
    `findLoggerPilots()`) and waits: nothing is filed under anyone until a
    person has seen the name and pressed Submit. There is no table of loggers;
    a track filed under a different pilot IS the correction.
  - **Every submission emails the registered pilot** (`track-notice-email.ts`),
    as the submit form promises ("when we have their address", #802). A route
    that skipped it would make the copy a lie. The one exception is a file
    already on file as this pilot's track for this task: it answers
    `duplicate: true` and writes nothing (no audit line, no score bump, no
    email), so a re-send on a weak connection is safe.
  - **Only a submission that got NO ANSWER is kept to send later**
    (`src/outbox.ts`): a dropped request, a timeout or a 5xx. A 4xx is the
    server's answer and is shown, never queued. The page says "saved, not
    sent" for as long as that is true. The service worker keeps `/submit`,
    the open-competitions list and the page's hashed build files, and nothing
    else; a kept answer is marked `X-GlideComp-Kept`, and the form says how
    old its task list is and guesses no task from it.
- **A track is filed on the day it was flown, and nobody is exempt**
  ([docs/track-submission.md](track-submission.md#a-track-is-filed-on-the-day-it-was-flown)
  has the refusals, every door, and why). One rule,
  `trackPlacementRefusal()` in `competition-api/src/track-day.ts`, is asked by
  every route that writes a track's task; `test/track-day-doors.test.ts`
  fails when another file writes one, so a new route adds itself there on
  purpose. There is no bypass and no override flag to add: organisers pass a
  closed task and a task whose day has not come, never this. The day is the
  engine's `judgeTrackDay()`, the function the scorer uses. Never write a
  second date comparison: the upload and the scorer must not disagree.
- **A replaced track is kept, and can be put back**
  ([docs/track-submission.md](track-submission.md#a-replaced-track-is-kept-for-30-days)).
  The email that tells a pilot their track was replaced carries a link to put
  it back. So every upload writes an R2 key of its own (`newTrackKey()`); a
  statement that changes a `task_track` row's file goes in one batch with
  `keepCurrentTrack()` (`competition-api/src/track-versions.ts`), or swaps the
  two rows as `restoreTrackVersion()` does; and only the hourly
  `purgeReplacedTracks()` deletes a kept file, 30 days on (`KEPT_DAYS`). What
  may replace what is `replacementRefusal()` in `track-upload.ts`. Its answer
  is about one file, so the write that follows matches that file name
  (`AND igc_filename = ?`) and asks again when the row has changed. A route
  that deletes tracks does it through `deleteWithTrackFiles()`
  (`track-files.ts`), which takes the files too.
- **A team is one name, spelt the roster's way.** Teams are scored by their
  exact name (`aggregateTeams()` in `src/scores-views.ts`, and the results
  record), so "Alpha Gliders" and "alpha  gliders" published two teams with
  two totals. Every write of `team_name` goes through `TeamSpellings`
  (`competition-api/src/team-name.ts`), which stores a name that differs only
  in case, spacing or accents under the spelling the roster already uses — so
  a CSV import, an API key or an assistant cannot split a team either. The
  pilot page's Team field (`comp/TeamField.tsx`) offers the roster's teams
  and makes a new team a deliberate choice.
  - **A near miss is offered, never applied.** "Alpha Gilders" may be a
    different team, so it gets "Did you mean Alpha Gliders?" in the editor and
    is stored exactly as given everywhere else: names may propose, never
    dispose, as with pilot registrations above.
- **Every mutation that could affect a competition's scores MUST be
  audit-logged.** Use `audit()` in `web/workers/competition-api/src/audit.ts`
  from every mutating route handler (comp / task / pilot / track / penalty /
  xctsk / settings). The description must be a specific human-readable sentence —
  include the subject name and, where available, old and new values via
  `describeChange()`. The audit log is publicly visible for non-test comps and is
  the competition's transparency record. Adding the audit call is part of "done".
  - Deleting a competition takes no `audit()`, because its log goes with it. It
    goes through `deleteCompStatements()` (`competition-api/src/comp-deletion.ts`),
    which records who did it in the private `comp_deletion` table
    ([database.md](database.md#competition-deletions)).
- **Every mutation that changes a scoring input MUST also mark the materialized
  scores stale.** Scores are stale-first rows in D1 (`task_scores`,
  [docs/score-caching-stale-first-plan.md](score-caching-stale-first-plan.md));
  reads never compute, so a mutation that skips the bump serves silently stale
  scores forever. Call `bumpAndRevalidateScores()` from
  `web/workers/competition-api/src/score-store.ts` right AFTER the mutation's DB
  write (never before), beside `audit()`, under the same "part of done" rule.
  - Scoring inputs are: tracks/uploads, penalties, task xctsk/date/classes, comp
    `category`/`scoring_format`/`gap_params`, pilot name/class, and pilot status
    (Did Not Fly counts in launch validity, S7F §10.1, and a status can take a
    flight out of the scores). Roster metadata like team names is read live and
    needs no bump.
  - **One bump covers every derived table.** `bumpScoreInputs()` batches an upsert
    for `task_scores` *and* `task_analysis`, so call sites stay unaware of
    the second table — anything new that derives from scoring inputs belongs in
    that same batch rather than in 28 new call sites.
  - Two standing exceptions, both because they are **not** derived from
    competition data: `task_weather` ([docs/weather.md](weather.md)) and
    `pilot_ranking` ([docs/civl-rankings.md](civl-rankings.md)). Neither
    takes an `audit()` call either.
    - The roster's own copy of a world ranking (`comp_pilot.wprs_points` and
      its source columns, migrations 0029/0030) is the other way round: it IS
      competition data an organiser entered, so it is audited — but it feeds
      launch order, never a task score, so it takes no bump.
- **Which tasks count has one owner.** A practice day (`task.practice`) is
  scored like any task, and its points never reach the competition
  ([track-submission.md](track-submission.md#a-practice-day)). A cancelled task
  (`task.cancelled`) keeps its tracks, is not scored, and never counts
  ([track-submission.md](track-submission.md#a-cancelled-task)).
  `countedTasksStatement()` in `web/workers/competition-api/src/score-store.ts`
  is the list of the tasks that count, and everything added up across tasks
  starts from it. A second query would let one total count what another leaves
  out. Every page that shows a practice day's points says they do not count
  (`comp/PracticeDay.tsx`), and every page of a cancelled task says it is not
  scored (`comp/CancelledTask.tsx`). Ask `isScoredTask()` or `unscoredReason()`
  (`comp/cancelled-words.ts`) whether a task is scored: having a route is no
  longer enough.
- **A mark on the scores is not a freeze of them.** An organiser marks a task's
  scores provisional or official (`task.scores_mark`,
  [scores-mark.md](scores-mark.md)). The scores stay live, and a page that shows
  official scores says when they have moved. `scores-mark.ts` in competition-api
  decides that by comparing the scores themselves, so a new way to move a score
  needs no call site. A change to the mark is audited and bumps nothing.
- **A failure to ask is not an answer** (issue #481). Identity and page data are
  each fetched once per page load, and every downstream decision keys off the
  result — so a *transient* failure must never be recorded as a *fact*. A dropped
  request or 5xx is not "signed out" and not "not found": those are terminal
  states nothing re-fetches, so a blip lasting milliseconds becomes a wrong page
  that stays wrong until reload. Retry, then decide.
  - The four places this lives: `getCurrentUser()` (`src/auth/client.ts`),
    `fetchWithRetry()` (`src/react/comp/types.ts`) — which every comp/task page
    load goes through, so use it rather than a bare `$get` — `resolveUser()`
    (`web/workers/competition-api/src/middleware/auth.ts`), and
    `src/react/lib/retry.ts` for the SSR/loader path, where a heavily-loaded D1
    can also produce a false 404.
  - **A 4xx is a real answer** and must NOT be retried (`/api/auth/me` answers
    429 for a rate-limited API key).
  - Coverage: `e2e/transient-api-failure.spec.ts`.
- **An assistant reaches GlideComp only through doors opened on purpose**
  ([docs/mcp.md](mcp.md)). Two rules keep an OAuth access token from
  becoming a full REST credential:
  - **mcp-api calls competition-api, never D1.** Each tool is an existing
    route called over the service binding with the caller's own token, so
    visibility, admin checks, `audit()` and the score bump all happen where
    they already do, and a hidden `test` comp stays hidden without mcp-api
    knowing the rule exists.
  - **A route an assistant may reach is added to the fence on purpose.**
    `MCP_ROUTES` in `competition-api/src/middleware/mcp-fence.ts` lists every
    route an access token may call, with the scope each needs and, for a
    write, the body fields it may send; anything else answers 403. A new tool
    means a new row there, and a new kind of change means a new scope, never a
    wider existing one.
  - **An assistant's change says so in the public log.** `audit()` adds
    "(via <client>)" whenever the request carried an OAuth grant
    (`user.via`); no call site does anything. And a route it sets must name
    every waypoint exactly — a fuzzy match may propose, never dispose, as with
    pilot names (`mcp-api/src/route-plan.ts`).
- **A hidden comp opens for its admins and for whoever holds its link —
  never for its id alone.** Comp ids are sequential in a public Sqids
  encoding, so "anyone who knows the id" is everyone. A hidden (`test`) comp's
  URLs carry its `share_key` after the id (`/comp/<slug>-vzuq_7hq2m9xk4rwd`,
  migration 0041, `competition-api/src/share-key.ts`), so the organiser's
  address bar IS the link to share and nobody hunts for a share button.
  - **Every read route gates through `hiddenFromViewer()`, every write route
    through `hiddenFromCaller()`** (`src/comp-visibility.ts`), or
    `compOpenToWriter()`, which also checks the comp exists. A link is for
    looking at a draft: registration, uploads and statuses stay admin-only
    (SEC-37/38). Discovery is unchanged — list, search, lookup, sitemap and
    MCP never name a hidden comp to a non-admin, key or no key.
  - **A read route reaches the gate through `readVisibleComp()`**, which
    reads the comp, the caller's admin flag and the route's other reads in
    ONE D1 batch. Each query is a round trip to the D1 primary in Oceania
    (about 0.25 s from the US), so a read that awaits its queries one at a
    time is slow for every reader abroad. `test/d1-round-trips.test.ts`
    holds the main read routes to one round trip each.
  - **The key goes wherever the id goes**, so build a comp URL from
    `compUrlId(comp, compId)` (`lib/slug.ts`) and let it ride; never strip it
    off a `compId` you are about to put in a link or a fetch.
  - **A keyed response is never shared-cached or indexed**: `sqidsMiddleware`
    forces `private, no-store` + `noindex` on the API, the SSR Function does
    the same for a hidden comp's pages and 302s (never 301s) into and out of
    keyed URLs, so "Reset link" cannot be undone by a browser's cache. Never
    write a key into the audit log (key holders read it) or a log line
    (`redactShareKeys()`).
  - **The platform logs DO hold keys.** Invocation logs and traces
    ([docs/observability.md](observability.md)) record each request's
    path, and the key is in the path. They stay in the Cloudflare account,
    whose members can read `comp.share_key` anyway. So never copy a URL from
    them into an issue, PR or chat unredacted, and never send them to a
    destination outside the account that does not redact keys.
- **The search index maintains itself — do NOT add a call site for it.**
  `GET /api/comp/search` answers over an FTS5 index of competitions, tasks
  (including their routes' turnpoints) and pilots
  ([docs/2026-08-01-site-search.md](2026-08-01-site-search.md)). Unlike
  `audit()` and `bumpAndRevalidateScores()`, which every handler must remember
  to call, the documents derive from columns the database watches itself:
  triggers in migration 0026 queue the changed keys and
  `web/workers/competition-api/src/search-index.ts` drains that queue from one
  middleware, the search endpoint, a cron and an admin button. A new mutating
  route needs nothing.
  - What DOES need a change: adding a column to a document (extend the trigger's
    `UPDATE OF` list, and bump `SEARCH_DOC_REV` so the nightly sweep reindexes
    what is behind), and anything that could name a competition it was not given
    the id of — visibility is `visibleCompsFilter()` in `src/comp-visibility.ts`,
    and a search must never be how someone discovers a hidden `test` comp.
  - A competition's waypoint set is deliberately not indexed: the task's frozen
    `xctsk` is what it flew.
- **A dead link is a searchable one.** Public URLs are `${slug}-${id}` segments
  (`lib/slug.ts`): the id is the identity, but the slug is a readable copy of the
  name and survives whatever happened to the id. A 404 under `/comp` does not
  merely apologise — `src/react/components/NotFound.tsx` reads the words out of
  the dead path, asks `GET /api/comp/lookup` which comps/tasks/pilots carry those
  words *now*, and offers the deepest URL that resolves, plus a search box.
  - It is rendered by the router's catch-all AND from each public comp page's own
    not-found branch, because those pages match a real route and never reach the
    catch-all — the id parses, it just doesn't resolve, which is exactly the
    repairable case.
  - **The lookup endpoint knows nothing about URLs** — no slugifying, no path
    building. Those live in `lib/slug.ts` on the client, so the two cannot drift;
    the worker route (`routes/lookup.ts`, mounted ahead of `compRoutes` so the
    static segment beats `/api/comp/:comp_id`) is a name search over three tables
    returning ids and names. Public and unauthenticated, so every dimension of its
    work is capped (term length, token count, comps drilled into, rows per kind),
    and `test` comps stay invisible to anyone who can't already see them.
  - Coverage: `e2e/not-found-suggestions.spec.ts`.

## The report card

- **(a) Every section that states a rule must name its inputs and print the
  substituted arithmetic.** The day-quality section asserted bare percentages for
  a year, which is the one figure a reader cannot check
  ([docs/2026-07-28-report-card-improvements.md](2026-07-28-report-card-improvements.md)).
  Numbers come from `ClassScore.validity_inputs` — and because the stale-first
  store keeps serving pre-change bodies, every consumer must degrade to the bare
  value rather than fail when a field is absent.
- **(b) Never re-derive GAP parameters from the comp record on a page that
  explains a scored task.** The scorer merges the TASK's `gap_params` (migration
  0021 — imported AirScore comps publish a different formula, and a different
  nominal distance, per task) over the comp's, and resolves "auto" nominal
  distance against the route. Read the published `ClassScore.gap_params`;
  `resolveCompGapParams(comp…)` is a fallback for old cached payloads only.
- **(c) The report card's charts are EMPHASIS charts, not field charts** — one
  accent dot for this pilot, muted ink for everyone else. Do not reuse the
  task-analysis `RankScatter`, which paints every dot alike and would bury the
  reader in the crowd they came to locate themselves in. The curve is sampled
  from the scorer's own functions (`score-explanation-charts.ts`), so it is the
  formula and never a fit — the task-analysis captions say "a trend fitted
  through the dots"; these must not. A pilot is plotted only when the curve
  provably explains their published points; anyone carrying a reduction it
  doesn't model (§13.2, §13.4.5) is counted out, and if that's the viewing pilot
  the chart is suppressed. Shared chart geometry lives in
  `src/react/charts/scale.ts`.
- **(d) A repaired track shows its repairs.** The "Track data cleaning" section
  draws the same three lines as `/scoring/data-cleaning` (raw GPS, raw barometer,
  the cleaned line the analysis used) via `charts/TrackCleaningChart.tsx`, off the
  tracklog the page already downloads for the map. That makes it deliberately
  **client-only**: server-side there are no fixes, the SSR'd prose and list are
  unchanged, and the exact numbers live in the list either way — which also
  doubles as the chart's controls. A channel the file doesn't carry is named in
  the legend, never drawn as a flat line at 0, and the y domain always covers the
  RAW excursion: how far off the fix was is the whole finding, so it must never be
  clipped off-frame.
- **(e) The flight charts compare this pilot with ONE other, on the scorer's
  times, and what they print adds up.** The points bar under the headline is
  in the server's HTML. The rest (`score-detail/FlightCharts.tsx`: leg by leg,
  the cross-section, the climbs, where the gap came from) is a chunk of its
  own, loaded as the reader comes near it.
  - The other pilot is the best placed one who is not this one: the winner,
    or second place on the winner's card (`pickRival()`).
  - The arithmetic is `score-detail/flight-comparison.ts`. A clock starts at
    the gate taken, or the pilot's own crossing with no gates (S7F §9.4).
    Every instant is rounded to a whole second BEFORE anything is subtracted,
    so the legs, the running gap and its three parts add up as printed, and
    end on the difference between the two published times
    (`agreesWithScores()` drops the comparison when they do not).
  - No second tracklog is downloaded. The other pilot's turnpoint times are
    their own `GET …/pilot/:id/analysis`, and both pilots' climbs are
    `GET …/analysis/climbs`, a slice of the stored task analysis. The
    cross-section alone reads a tracklog, this pilot's, which the page has
    for the map. What a climb is has one owner, `analyseAirborne()`.
  - A chart that cannot be honest is left out, with a sentence saying why:

    | Pilot | Points bar | Legs and gap | Cross-section | Climbs, gap in parts |
    |---|---|---|---|---|
    | In goal, or landed out after a turnpoint | yes | to the last turnpoint both reached | yes | the same stretch |
    | No valid start, or no turnpoint after it | yes | sentence | yes | no |
    | Early start scored for a distance only (S7F §13.3) | yes | sentence | yes | no |
    | The other pilot has no track | yes | sentence | yes | no |
    | A logger slower than 4 s, either pilot's | yes | yes | one plain line if it is this pilot's | sentence |
    | Task not analysed (over the track limit) | yes | yes | yes | sentence |
    | Open distance | no: nothing is on offer | no | yes | no |
    | Manual flight | yes | no | no | no |
    | Withheld track | no | no | no | no |

  - The picked leg is page state, in the address (`?leg=5`), read through
    `score-detail/use-selected-leg.ts`. The map draws it from the leg's
    `fromMs`/`toMs` (`emphasisOf()` in `score-detail/flight-map.ts`); it does
    not keep a leg of its own.
  - The map on the report card is the pre-rendered one
    ([comp-map.md](comp-map.md#one-pilots-flight)). Do not load Mapbox there:
    it is on the map's own page.
- **(f) The result is the first thing on the page** (owner's decision,
  25 December 2026). Put nothing above the headline ("Made goal in …"). The
  bar names the pilot, the task and the competition, so the page does not
  repeat them. The date, class, rank, time zone, official standing, compute
  time, rules edition and the notice for older competitions (`ScoreFacts`)
  close the section "This task in the competition". "See this flight" comes
  just before that section, and the terms are last. The page is long, so
  "See this flight" is in the bar's ⋯ too. The buttons at the foot follow
  the terms.
- Sections carry a `docHref` into `/scoring/gap`, so a reader who doesn't know
  GAP always has a way out of the page.

## Frontend

- **How the interface behaves is in ONE document:
  [docs/interaction-guide.md](interaction-guide.md). Read it before you
  design or change anything a person sees or touches.** It sets the order of
  authority: the web platform first, then WCAG 2.2 AA and the WAI-ARIA
  Authoring Practices, then the Apple Human Interface Guidelines, then our own
  divergences from the HIG. It holds every rule about pages and Back, the
  page bar, forms, lists, touch targets, units, charts and accessibility, and
  names the component or test that owns each one.
  - **Do not write an interaction rule here, or in any other doc.** A new
    rule, or an owner's decision about behaviour, goes in the guide in the
    same PR. A feature's doc cites a pattern; it does not state it again.
    Three places held these rules until 2026-11-21, and they drifted apart.
  - **A pattern needs one owner in code, or a test.** A rule that every page
    must remember is forgotten: until #901 the bar's back was a real Back
    only where a link had marked its history entry, and about half the links
    had not. When you add a pattern, add its row to the guide's Part 6.
  - **Meeting the guide is part of "done"**, its accessibility part (WCAG 2.2
    AA across the SPA, static pages, analysis map and 3D replay) included.
    Put its checklist (Part 7) in any PR that touches UI.
  - The rules below are about how the frontend is BUILT. How it behaves is
    the guide's.
- **One component kit — react-aria-components, in `src/react/rac/`.** Every page,
  dialog and piece of shared chrome uses it. Read
  [docs/2026-07-18-rac-adoption-guide.md](2026-07-18-rac-adoption-guide.md)
  before touching kit code — it carries the conventions and more than 25 hard-won
  gotchas. The shadcn/Base UI kit is **gone** (migration finished 2026-07-27,
  [#483](https://github.com/pokle/glidecomp/issues/483)); `src/react/one-kit.test.ts`
  fails the build if it comes back, and there is no `components.json`, so
  `bunx shadcn add` is not the way to get a missing component — add it to `rac/`
  instead (a static styled element is fine: see `rac/badge.tsx`, `rac/alert.tsx`).
  - Thin wrappers over non-RAC third-party widgets live in `src/react/vendor/` —
    today the `input-otp` sign-in field and the `sonner` toaster.
  - **A pattern the guide names has ONE component, and a page uses it rather
    than writing it again**: the page bar (`rac/page-bar.tsx`), the
    buttons a page ends in (`foot` on `Page`, `rac/page-foot.tsx`), leaving a
    page (`useLeave()` in `lib/leave.ts`), a list row's body (`RowContent` in
    `rac/grid-list.tsx`), a list of readings (`rac/reading-list.tsx`), a wait
    (`rac/progress.tsx`), a draft (`lib/draft-store.ts`,
    [docs/drafts.md](drafts.md)), a typed altitude (`AltitudeField` in
    `comp/fields.tsx`), a page that is a form (`FormPage` in
    `rac/form-page.tsx`), a form page's commit (`commit` on the kit `Form`,
    drawn in the bar by `BarCommit` and at the foot by `FootCommit`; a
    `FormPage` draws both), a form's destructive action (`DangerCard` in
    `rac/form.tsx`; `danger` on `FormPage`). There is no
    sheet component and no grid library; `src/react/no-overlays.test.ts`
    fails if the sheets come back, and
    `src/react/interaction-guide.test.ts` fails on a grid library. That
    second test also holds the words on a commit button, what each ⋯ icon
    means, the trail, a row's body, the buttons a page draws for itself and
    the pages with no buttons at the foot: when it fails, the list it
    carries is the record to change on purpose.
  - **Every form submits through the kit form, `rac/form.tsx`** (`Form`, on
    a page). What the reader sees when a save is refused is the guide's
    (5.6); how to build on it is here. The server's half is
    `{ error, field }` on every refusal: `validated()` does it for schema
    failures, and a route that knows which input it is refusing says so
    (`fieldNames` maps it onto the form's field `name`s). A one-control
    action that is not a form is `useAction` + `ActionErrorBanner`
    (`comp/TaskScoresAdmin.tsx` is the worked example); an action INSIDE a
    form that is not its submit is `useFormAction`. A refusal the page
    decides itself is `refusal()`, never a hand-built `Response`; the submit
    stays busy until `onSuccess` has settled. `e2e/forms.spec.ts` holds the
    rules on a phone and a desktop against a bench built only in development
    and in the e2e suite's `e2e`-mode build (`/__kit/form`), so a form built
    on the kit tests only its own fields.
  - The analysis page is vanilla TS and shares tokens via `src/analysis.css`,
    which defines its small set of vanilla component classes (`.btn*`, `.input`,
    `.alert*`, `.tabs`, `.command`) — extend those there rather than adding a UI
    library. The 3D
    replay styles itself (`replay.css` + inline theme).
  - **Neither page puts a string into the DOM as HTML.** Markup is
    `html\`…\`` + `renderInto()` from `src/render-html.ts` (lit-html), with
    values interpolated plainly — no `escapeHtml()`, no `innerHTML`, no
    `unsafeHTML`. `src/html-sinks.test.ts` fails on any string sink anywhere in
    `src/`, and both pages carry Trusted Types (report-only for now; see
    `src/trusted-types.ts`). Three stored XSS in seven weeks (SEC-22/41/47)
    came from the escape-at-every-site pattern this replaced (security review
    A4).
- **Use Tailwind utilities** — avoid custom CSS where Tailwind has an equivalent.
- **A zero altitude is never "missing", in any UI**
  ([docs/waypoint-altitudes.md](waypoint-altitudes.md) owns every altitude
  rule and its reason). An altitude is KNOWN, any number including 0, or
  ABSENT (`WaypointFileRecord.altitude` undefined); an empty field is the only
  "missing" signal, and a wrong 0 is for `Check altitudes` to report, never
  something to overwrite unasked.
  - Only OziExplorer's `.wpt` states elevation in feet (`-777` = unknown).
    `web/engine/tests/waypoint-files.test.ts` checks every format agrees.
  - `Check altitudes` is the only altitude action on the waypoints page. It
    reports nothing until pressed and changes nothing on its own.
  - Never read a Terrain-RGB pixel through a canvas: premultiplied alpha
    corrupts it (a coastal waypoint read 13273 m).
    `analysis/terrain-elevation.ts` decodes the PNG itself. A test fixture
    standing in for a terrain tile must be RGBA, or it cannot catch this.
- **Content pages: the rule is SEO, not a JS ban.** Every word and image a
  visitor or crawler needs must be in the prerendered HTML, and the page must stay
  useful with JS off. Interaction that genuinely helps someone understand
  GlideComp is worth adding on top — the homepage already carries hand-written
  vanilla enhancement (reveal-on-scroll, the FAQ accordion, and the chart tabs in
  "For pilots", a plain ARIA tablist over a native scroll-snap track with all six
  panels in the prerendered DOM). Write such things in vanilla JS/CSS against the
  existing tokens rather than pulling the RAC kit (or any framework) into these
  pages.
  - Content that changes between deploys goes into the HTML as it is served,
    never by a script. The home page's list of competitions is the one case
    ([docs/ssr.md](ssr.md#the-home-pages-competitions)). It is public and
    cached, so it never names a hidden competition, not even to its admins.
- **The analysis page opens for ONE anonymous URL shape, and no other**
  (issue #666). The public report card links a single pilot's track into
  `/analysis` as `?compId=…&taskId=…&pilotId=…`, and that deep link reads only
  published competition data the report card had already fetched anonymously
  to draw its own map — so it loads with no session. `isPublicCompLink()` in
  `src/analysis/public-deep-link.ts` is the entire gate, and it is a whitelist
  of that one shape rather than a blocklist, so a param it has never heard of
  cannot quietly widen it. Everything else still redirects to `/u/me/`: the
  bare page, the personal library (`storedTrack`, `storedTask`, `u`), the
  bundled samples (`track`, `task`, `sampleComp`) and the share target.
  - The relaxation is **client-side only**. No worker route moved from
    `requireAuth` to `optionalAuth` and no endpoint was added; a patch here
    that touches `web/workers/` has gone too far. The account library stays
    gated by `storage.isAvailable()` on the client and `requireAuth` on the
    server, which is the boundary that actually holds.
  - A hidden `test` comp stays hidden: all four routes the deep link uses 404
    for anyone who is neither an admin nor holding its share link (a keyed
    `compId` opens it, exactly as on the comp pages), and the viewer must say
    not-found while naming nothing — the breadcrumbs are built only once the
    task really resolved.
  - Anything that would RELOAD into a URL the gate refuses (the sample
    loaders) is marked `data-requires-account` in the markup and hidden for an
    anonymous reader, rather than left to bounce them out of the page.
  - Coverage: the "signed out" block in `e2e/report-card.spec.ts`.
- **The paper copy of the scores is the results record, not the page**
  ([docs/results-record.md](results-record.md)). `/comp/:id/scores.pdf`
  is a PDF laid out in code (`src/results-record/`), public like the CSV, with
  the exact data attached as CSV and JSON (and served alone as `scores.zip`,
  because macOS Preview cannot open attachments). Do not add print styling to the
  scores page or the comp page's `#scores` summary. Printing the page was a
  cat-and-mouse game with every CSS change, and it is no longer a goal.
  - The attachments have **no fixed format**: field names follow the API on
    the day the file was made. Do not promise a schema.
  - A record is never partial. A task that fails to load fails the export
    (`503`) after retries, rather than leaving a day out.
- **SSR-safety.** When you touch anything the server-rendered comp pages
  import ([docs/ssr.md](ssr.md) has the reasons, and how to check a page in
  Safari):
  - No `window`/`document`/`localStorage` at **module scope**: it runs in
    workerd. Guard with `typeof window`.
  - Dates and times only through `formatTaskDate`, `formatDate`
    (`lib/format.ts`) and `formatInstant` (`lib/time.ts`). Safari and workerd
    print different words for the same `en-GB` options, so `Intl` may supply
    numbers, never words or punctuation
    ([the rules](ssr.md#text-the-server-and-the-browser-must-agree-on)).
  - Nothing read from `localStorage` or `sessionStorage` shows before
    `useMounted()` is true. The server renders a signed-in organiser's view,
    so "only an admin sees it" does not keep it out of the HTML (#1069).
  - Keep the `entry-server`/`entry-client` React trees identical (the toaster
    lives in its own root).
  - Heavy browser-only libraries (mapbox, three) stay behind `lazy()`, out of
    the SSR entry bundle.
  - New server-side data extends the route's loader in `src/react/loaders.ts`
    and is seeded via `initial-data`.
  - Dev serves the SPA shell with no SSR, so verifying is part of "done":
    `bun run test:e2e:ssr`, or `curl` the built output under
    `wrangler pages dev`.

## Engine

- **A scoring change writes a note; it never bumps a number**
  ([docs/scoring-version.md](scoring-version.md) has how the generation is
  derived, and why). The engine generation every scoring cache is keyed by
  is a content hash over the import closure of `SCORING_ROOTS`, generated by
  `bun run engine:fingerprint`. There is no version to bump.
  - A behaviour change owes a note in `web/engine/scoring-changes/`, one file
    per change, `NNN-slug.md`. Say whether points move and, if they do, by how
    much and for whom (measure over the archive where you can); if nothing
    observable changes, say that, because every competition still
    recomputes. CI enforces it (`web/scripts/check-scoring-change-note.ts`).
  - The notes are published, linked from `/scoring` and `/scoring/gap`: a
    pilot whose points moved is entitled to read why.
  - Code that must never drag the report card or a file format into the
    closure stays outside it on purpose (`format-distance.ts`,
    `waypoint-files.ts`). New code that CAN affect a score but no root
    imports goes in `SCORING_ROOTS`, as `track-quality.ts`, `manual-flight.ts`
    and `official-penalties.ts` did.
- **`parseIGC` fixes are non-decreasing in time — rely on it, don't re-derive
  it.** Every time-window loop (altitude cleaning, track quality, event
  detection, any dt-based rate) may assume it, and only the parser can
  establish it: a B record carries HHMMSS and no date. Duplicate seconds are
  KEPT (legitimate above 1 Hz); strictly backwards fixes are DROPPED — never
  clamped or coalesced, which would invent a timestamp the logger never wrote —
  and counted in `IGCFile.timeOrder`. One midnight crossing per file is the
  cap, and only a VALIDATED time field may advance the day offset. See
  `scoring-changes/050-monotonic-fix-timestamps.md`.
- **A detector window is measured in seconds, never in fixes**
  ([docs/2026-10-20-logger-interval-evidence.md](2026-10-20-logger-interval-evidence.md)).
  One pilot in eight logs slower than 1 Hz, and a window of N fixes is N
  seconds for some pilots and 10N for others: the task analysis then ranks
  the logger, not the pilot. `detectThermals` counted fixes until 2026-10, and
  that moved a 5–10 s logger by 30–55 percentile points on seven metrics.
  Where a coarse log really cannot show a detail (a circle's shape needs about
  8 fixes per circle), the metric leaves the pilot out through
  `coarseLoggerGate()` and says why, never a value the instrument decided.
  Re-tune those limits only via `web/scripts/audit-fix-interval.ts`.
- **Never implement inline geo math** (distance, bearing, etc.) — always use
  `web/engine/src/geo.ts`, which provides WGS84 ellipsoid formulas
  (`ellipsoidDistance` — the Vincenty inverse that S7F 2026 §7.1.5 requires,
  with Andoyer-Lambert only as its non-convergence fallback — and Vincenty
  direct for destination), a spherical bearing and a bounding box.
- **Single source of truth for map visuals/interactions**:
  [docs/mapbox-interactions-spec.md](mapbox-interactions-spec.md) — the map
  provider must match this spec.
- **Track quality** ([docs/track-quality.md](track-quality.md)): three HARD
  checks withhold a track from scoring and task analysis; three SOFT checks only
  annotate. The wrong-day check has no tolerance: a track counts for the day
  it took off, and the upload routes refuse any other. A withheld pilot is **never** deleted from the scores — they are
  seated last at 0 with reasons. Every verdict is organiser-overridable (FAI S7A
  §4.4.6). Re-tune thresholds only via `audit-track-quality.ts` over both the
  bundled comps and the archive.
- **Comp analysis and task analysis are two different things, and are named
  apart.** Both are built from the same set of about 25 behavioural metrics (climbing,
  gliding, decision-making, gaggle, race craft, day profile) ranked by Spearman
  ρ against GAP rank, in `web/engine/src/analysis/`. Both are public and SSR'd.
  Neither is called "field analysis": that name covered both and told a reader
  nothing. Where the distinction does not matter, say "analysis".
  - **TASK analysis** is ONE task's field read against itself:
    `/comp/:id/task/:id/analysis` (+ `/<section>`), `pages/TaskAnalysis.tsx`.
    It hangs off the TASK — in the URL, in the breadcrumbs, and in the IA — and
    it is the only one of the two that is STORED (`task_analysis`).
  - **COMP analysis** is the same separation question asked across every task of
    a competition: `/comp/:id/analysis`, `pages/CompAnalysis.tsx`. It hangs off
    the COMP, and is a pure aggregation over the stored task analyses —
    `aggregateComp()`, materializing nothing.
  - A row of the comp analysis ranking opens that behaviour's own page,
    `/comp/:id/analysis/behaviour/:metric` (`pages/CompAnalysisBehaviour.tsx`):
    each task's figure, linked to that task's chart. Public, SSR'd through the
    comp analysis loader, always `noindex`.
  - Shared UI is `src/react/analysis/`; the CLI prints a task analysis with
    `bun run score-task -- --analysis` (and every task of a comp with
    `--comp <slug>`).
    See [docs/2026-07-18-field-analysis-plan.md](2026-07-18-field-analysis-plan.md).
  - The task analysis is a child of the TASK, in the URL and in the
    breadcrumbs alike — that is where a reader comes from. The comp analysis
    collects the task analyses and is a sibling link on each one, not their
    parent. Its old URL, `/comp/:id/analysis/task/:id`, 301s in the SSR
    Function (it was public and indexable) and redirects in the SPA.
  - The task analysis is a **contents list of boxes**, one per section, and
    each section is its own page
    (`/analysis/strategies|metrics|weather|thermals|furthest|style|method`, listed in
    `src/react/analysis/sections.ts` — the SSR route pattern is built from
    that list; the pilot-similarity sheet gets a box too but predates them and
    keeps its own route; a row of its results opens two pilots compared,
    `/analysis/similar/pair`, client-only like its parent; `furthest` is on
    an open-distance report only, and a row of it opens one pilot against
    the furthest flight, `/analysis/furthest/pilot`, client-only too). A box carries
    its name and one line of this-task fact,
    never an explanation: it is there to be chosen between, and what needs
    explaining is on the other side of it. One report behind all of them:
    `use-task-report.ts` fetches it and `TaskAnalysisFrame` wears the trail, the
    class select and the freshness poll, so no page can disagree with another
    about which class it is showing. **Presentation order is fixed**, and the
    boxes sit in three named groups (`TASK_ANALYSIS_GROUPS` in `sections.ts`):
    *Behaviours* (Winning strategies, How each pilot flew), then *The day*
    (Weather, Thermals), then *Pilots compared* (Against the furthest flight,
    Similar pilots, Flying style), then the method note under no heading. The
    behaviours lead because which of them went with better ranks *is* the
    finding, and each pilot's readings are the evidence for it. The bar's
    title menu lists the pages in the same order.
  - Printing a whole task analysis in one go is **not** a goal (dropped
    2026-08-29): each page prints as itself. Per-component print mirrors (the
    heatmap's caption) stay; the page-level ones went with the one-page report.
  - Some metrics emit charting series (`ReportSeries`, a discriminated union)
    alongside their tables. The day family's series are composed by
    `charts/day-profile/DayProfilePanel.tsx` onto ONE shared comp-zone time axis
    rather than per-metric; tables stay the accessible exact reading, and a new
    series kind must be **ignored, not crash**, in older UIs.
  - **Across years, claim a constant instrument — never comparable scores**
    ([#602](https://github.com/pokle/glidecomp/issues/602)). Every task, 2019
    or 2026, is rescored under the current S7F edition, so the analysis
    measures every year with ONE ruler. It does not make the races
    comparable: pilots flew to the incentives of their own edition (leading
    weight, time exponent, leading off entirely), and one ruler cannot undo
    that. Wherever a page, doc or PR describes analysis over more than one
    year — a cross-comp profile, a skill trajectory, an archive-wide
    finding — say "one constant measuring instrument across years", not
    "scores comparable across years". Formula-independent metrics (climb,
    glide, gaggle) carry the claim best; anything built on GAP points or
    rank carries the edition caveat with it.
  - Storage is stale-first (`task_analysis`, migration 0019) with two
    departures from scores: revalidation is **lazy** (triggered by a read — it's
    expensive and few people read it) and the cold path **never computes
    synchronously** (returns `pending`, schedules, UI polls).
  - Visibility is `hiddenFromViewer()` through `readVisibleComp()`, as on
    every read route: anyone may read a normal comp's analysis; a hidden
    `test` comp 404s for anyone who is neither an admin nor holding its share
    link.
- **Weather** ([docs/weather.md](weather.md)) — provider-neutral interface
  over outside meteorological sources, so a call site names no provider. A
  prediction can never be read as a record; every chart prints its source, and
  weather notes are the organiser's account beside the model's.
