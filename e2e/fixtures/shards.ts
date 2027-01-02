/**
 * How the e2e suite is split across parallel CI jobs.
 *
 * The suite runs `workers: 1` (see playwright.config.ts for why — shared
 * mutable fixtures, not the database), so its wall clock is the SUM of every
 * test. That reached ~9m13s of test execution in one job, which made the E2E
 * job the whole build's critical path: on run 32355085390 every other job —
 * unit tests, SSR e2e, even the deploy — was finished by 09:45, and the run
 * did not end until 09:51 because E2E was still going.
 *
 * Splitting it across jobs is what fixes that, and each job gets its OWN
 * wrangler session and its own local D1 file, so the shared-fixture coupling
 * that forces `workers: 1` never arises BETWEEN shards. Inside a shard nothing
 * changes.
 *
 * It needed doing twice. The August split made three shards; by November the
 * organiser one had tripled (56 tests and 204s of wall clock on run
 * 32481474298, about 150 tests and 426–677s by run 41422433753), because the
 * mobile-first pages it covers run every test twice, desktop and phone. Its
 * test step had a median of 10m40s over 15 runs and finished last in all 15 —
 * longer than the whole unsplit suite had been. So it is now three shards
 * (organiser-comp, organiser-pilots, organiser-tasks), and the suite drives a
 * production build instead of the Vite dev server, which halved the cost of a
 * page load (web/scripts/e2e-serve-dist.ts).
 *
 * Measured on run 41430947899, the first green run of both changes, against
 * the 15-run median before them:
 *
 *   organiser tests        10m40s in one shard → 1m31s / 1m51s / 2m32s in three
 *   maps-and-analysis       4m33s → 3m33s
 *   public-and-pilot        4m12s → 2m14s
 *   the whole run          11m32s → 5m16s, with Test → Deploy now the long pole
 *
 * The same organiser specs took 292s of wall clock across their three shards,
 * against 426s in one on the fastest dev-server run (41422433753) — and that
 * 293s includes seeding the sample comp in two shards rather than one.
 *
 * It needed doing a third time in December. Thirteen specs joined
 * maps-and-analysis between mid-November and early December, each marked
 * "measure on its first CI run" and none measured, and its test step went
 * from a median of 4m14s (week of 9 November, 60 tests) to 11m54s (week of 7
 * December, 173 tests). It was the last job to finish in every sampled run
 * from 16 November on, and the whole run's median went from 5.1 to 12.9
 * minutes. It is now three shards (analysis-map, analysis-pages,
 * replay-and-charts), and analysis-bar and replay-bar load their page once
 * instead of four and three times.
 *
 * Nobody noticed for three weeks because nothing reads these numbers. The
 * monthly build-speed check (.claude/commands/build-speed-check.md,
 * `bun web/scripts/ci-timings.ts`) now does, and refreshes them.
 *
 * ── Plan for the slow runner ────────────────────────────────────────────────
 *
 * GitHub's runners are not all one speed. The same 146 tests took 7.2m on
 * three runs (41422433753, 41421051154, 41420543044) and 10.2–10.6m on three
 * others (41420589270, 41419728049, 41418101252): every spec 1.35–1.5× slower,
 * server startup 8s → 12s. About two jobs in three land on the slow kind. A
 * shard sized on a fast run will be the long pole on most runs.
 *
 * ── Why an explicit list rather than Playwright's `--shard=i/N` ─────────────
 *
 * Because `--shard` balances by test COUNT and this suite's per-test durations
 * are nowhere near uniform. `filterForShard` (playwright/lib/runner) sums
 * `group.tests.length` and cuts the sequence into equal-sized pieces, walking
 * groups in project-then-filename order. Measured against the real durations
 * from run 32355085390, `--shard=i/4` yields 292s / 90s / 69s / 103s: the
 * alphabetical run of analysis-map, explain-affordance and task-analysis —
 * the three heaviest specs in the suite — all land in shard 1. You would pay
 * for four runners and still wait for a 292s shard.
 *
 * static-pages is the clearest illustration of the mismatch: 19 tests in
 * 13.4s, against analysis-map's 7 tests in 72.8s. Test count says static-pages
 * is nearly three times the work. The clock says it is a fifth of it.
 *
 * So the groups below are balanced by MEASURED DURATION, and chosen along
 * product lines so a new spec has an obvious home. The durations are recorded
 * to make rebalancing a matter of arithmetic rather than archaeology; they are
 * a snapshot, not a contract, and nothing asserts against them.
 *
 * ── Adding a spec ───────────────────────────────────────────────────────────
 *
 * Put it in the shard it belongs to by subject. shards.test.ts fails the build
 * if a spec is in no shard or in two, so an unassigned file cannot silently
 * stop running in CI — which is the entire failure mode this file's existence
 * is guarding against, and the same one e2e/fixtures/mobile.test.ts guards for
 * the phone pass.
 *
 * Rebalance when a shard drifts far enough to become the long pole on its own.
 * `bun web/scripts/ci-timings.ts` prints each job's median and each spec's
 * duration from recent runs, which is what the numbers below come from. There
 * is no point chasing much below the `test` → `deploy` chain, which is the
 * floor for the whole build (about 5 minutes in December 2026; see the note
 * at the top of .github/workflows/deploy.yml).
 */

/**
 * The shards, subject by subject. Seconds are the median chromium+mobile
 * test time for that spec over five green runs in the week of 7 December 2026
 * (the list reporter's durations, so a `beforeAll` seed is not in them). The
 * runs mix fast and slow runners. A new spec says "new — measure" until the
 * monthly check measures it.
 */
export const E2E_SHARDS = {
  /*
   * The map, the analysis page, the 3D replay and the charts that explain a
   * score, in three shards. These are the heaviest specs per test in the
   * suite, and heavy for real reasons: they render Mapbox (from recordings) or
   * the 3D scene in software WebGL, draw charts, and wait on the analysis the
   * engine computes. While a map or the scene is drawing, every Playwright
   * round trip waits behind it, so a test here costs several seconds a page
   * load where an organiser page costs one. They were one shard until
   * December 2026, when it reached 173 tests and a median of 12 minutes.
   */

  /**
   * The analysis page's map: the map itself, the field's scores panel and the
   * lazy map.
   */
  "analysis-map": [
    "analysis-map.spec.ts", // 109.4s
    "analysis-field-scores.spec.ts", // 68.1s
    "explain-affordance.spec.ts", // 3.5s
    "lazy-map-in-view.spec.ts", // 2.0s
  ],

  /**
   * The pages a reader reaches from a score: the analysis page's bar, the
   * report card, the task analysis pages that draw a map or a diagram, and
   * Trusted Types on the analysis page and the replay. trusted-types was in
   * analysis-map until that shard's first run: a 5m44s test step on a slow
   * runner, 1m31s after the next job finished.
   * task-analysis is `mode: "serial"` with a shared `beforeAll` page, so it
   * cannot be split further.
   */
  "analysis-pages": [
    "analysis-bar.spec.ts", // 140.1s (chromium + mobile) before four tests became one; expect ~100s
    "trusted-types.spec.ts", // 42.7s
    "report-card.spec.ts", // 36.3s
    "flight-charts.spec.ts", // new — measure (chromium + mobile)
    "task-thermal-map.spec.ts", // 15.9s (chromium + mobile)
    "task-analysis-open-distance.spec.ts", // 11.6s
    "open-distance-diagram.spec.ts", // 10.5s (chromium + mobile)
    "task-analysis.spec.ts", // 9.8s
    "task-analysis-open-distance-places.spec.ts", // 0.7s
  ],

  /**
   * The 3D replay, and the charts: the task analysis's chart pages, the comp
   * analysis, the weather charts and the kit's touch targets.
   */
  "replay-and-charts": [
    "replay-bar.spec.ts", // 87.0s (chromium + mobile) before three tests became one; expect ~65s
    "analysis-charts.spec.ts", // 37.1s (chromium + mobile)
    "task-analysis-metric-chart.spec.ts", // 11.5s (chromium + mobile)
    "replay-ranks.spec.ts", // 11.1s
    "replay-point-popup.spec.ts", // new: one desktop test, about one replay load
    "task-analysis-furthest.spec.ts", // 9.0s (chromium + mobile)
    "task-weather-charts.spec.ts", // 8.9s (chromium + mobile)
    "task-analysis-contents.spec.ts", // 6.9s (chromium + mobile)
    "comp-analysis.spec.ts", // 6.5s (chromium + mobile)
    "page-foot.spec.ts", // new — measure: the buttons every page ends in (chromium + mobile)
    "kit-touch-targets.spec.ts", // 4.8s (mobile only)
  ],

  /*
   * What an organiser does, in three shards. Twelve of the twenty `mobile` specs
   * are in them, because the organiser's pages are built mobile-first (#636,
   * #637, and the waypoints and pilots lists), so most of these run twice.
   */

  /**
   * The competition itself: its pages and settings, starting one, sharing a
   * hidden one, its results record, and an assistant acting on it. A spec
   * about creating something on a comp page (a task, a test IGC) goes here.
   */
  "organiser-comp": [
    "comp-detail.spec.ts", // 28.4s (chromium + mobile)
    "comp-settings-pages.spec.ts", // 29.6s (chromium + mobile)
    "comp-map.spec.ts", // measure on its first CI run (chromium + mobile)
    "home-map.spec.ts", // measure on its first CI run (chromium + mobile)
    "scores-map.spec.ts", // measure on its first CI run (chromium + mobile)
    "comp-new.spec.ts", // 4.7s (chromium + mobile)
    "organiser-places.spec.ts", // new — measure (chromium + mobile)
    "comp-copy.spec.ts", // 15.2s (chromium + mobile)
    "task-new-page.spec.ts", // 9.8s (chromium + mobile)
    "organiser-action.spec.ts", // new — measure (chromium + mobile)
    "task-test-igc.spec.ts", // 10.3s (chromium + mobile)
    "hidden-comp-share-link.spec.ts", // 2.8s
    "results-record.spec.ts", // 2.7s
    "comp-creation.spec.ts", // 2.2s
    "mcp.spec.ts", // 2.3s
    "dev-import-comp.spec.ts", // 2.1s
    "popover-position.spec.ts", // 1.2s
  ],

  /**
   * The roster: the pilots list and each pilot's page, the CIVL rankings fill,
   * and the mutations to pilots and tracks that must move a score — plus the
   * kit form's own rules, whose worked example is the pilot page.
   */
  "organiser-pilots": [
    "comp-pilots.spec.ts", // 62.1s (chromium + mobile)
    "roster-pages.spec.ts", // 19.7s (chromium + mobile)
    "pilot-merge.spec.ts", // new — measure (chromium + mobile)
    "civl-rankings.spec.ts", // 7.4s (seeding 14,535 ranked pilots is in its beforeAll, not counted)
    "forms.spec.ts", // 20.3s (chromium + mobile)
    "page-bar.spec.ts", // 27.7s (chromium + mobile)
    "scoring-mutations.spec.ts", // 6.2s
    "task-scores-admin.spec.ts", // 5.8s (chromium + mobile)
    "task-pilot-rulings.spec.ts", // 13.1s (chromium + mobile)
    "track-restore.spec.ts", // new — measure (chromium + mobile)
    "track-move-remove.spec.ts", // new — measure (chromium + mobile)
  ],

  /**
   * Where the task flies: the waypoint file and the task's own pages (its
   * settings, the route editor, weather notes). comp-waypoints is the single
   * heaviest spec an organiser has.
   */
  "organiser-tasks": [
    "comp-waypoints.spec.ts", // 85.9s (chromium + mobile)
    "waypoint-altitude-review.spec.ts", // 21.2s (chromium + mobile)
    "comp-hazards.spec.ts", // 25.8s (chromium + mobile)
    "task-settings-pages.spec.ts", // 93.5s (chromium + mobile)
  ],

  /**
   * What everyone else sees: submitting a track, signing in, the prerendered
   * content pages, search, the repairable 404, and the public API's own
   * documentation (api-doc.spec.ts, which is about the public API surface).
   */
  "public-and-pilot": [
    "track-submission.spec.ts", // 32.1s (chromium + mobile)
    "submit-file-first.spec.ts", // 18.4s — the file chooses the task and names the pilot (chromium + mobile)
    "submit-outbox.spec.ts", // 24.1s — a track that gets no answer is kept and sent later (chromium + mobile)
    "share-target.spec.ts", // 4.1s — a track shared to the installed app (#800) (chromium + mobile)
    "task-submit-link.spec.ts", // 3.8s (chromium + mobile)
    "task-submit-link-old-task.spec.ts", // submitting from a task older than the open list (chromium + mobile)
    "task-qr-page.spec.ts", // 6.8s (chromium + mobile)
    "practice-day.spec.ts", // new — measure (chromium + mobile)
    "cancelled-task.spec.ts", // new — measure (chromium + mobile)
    "scores-mark.spec.ts", // new — measure (chromium + mobile)
    "comp-tasks-list.spec.ts", // 6.7s — Back to the comp's task list at the same scroll (chromium + mobile)
    "legal-notice.spec.ts", // 12.7s
    "settings-save-ux.spec.ts", // 7.8s
    "settings-api-keys.spec.ts", // 8.5s — creating an API key (chromium + mobile)
    "settings-profile-form.spec.ts", // 13.7s — the profile on the kit form (chromium + mobile)
    "user-files-upload.spec.ts", // 5.6s
    "email-otp-signin.spec.ts", // 6.7s
    "account-name-sync.spec.ts", // 2.6s
    "static-pages.spec.ts", // 4.7s
    "data-cleaning-charts.spec.ts", // 1.7s — the content page's charts, as painted (#860) (chromium + mobile)
    "search.spec.ts", // 4.1s
    "transient-api-failure.spec.ts", // 4.1s
    "stack-wait.spec.ts", // 0.0s — the stack wait reaches hooks, chromium only
    "not-found-suggestions.spec.ts", // 3.4s
    "last-used-sign-in.spec.ts", // 3.5s
    "api-doc.spec.ts", // 0.9s
    "non-route-links.spec.ts", // 0.5s
  ],
} as const satisfies Record<string, readonly string[]>;

export type ShardName = keyof typeof E2E_SHARDS;

/** The shard names, for the CI matrix and for error messages. */
export const SHARD_NAMES = Object.keys(E2E_SHARDS) as ShardName[];

export function isShardName(name: string): name is ShardName {
  return Object.hasOwn(E2E_SHARDS, name);
}

/**
 * Resolve the E2E_SHARD environment variable to a spec-file list.
 *
 * Unset means "the whole suite" — the local default, and what `bun run
 * test:e2e` has always done. An unrecognised value THROWS rather than falling
 * back to everything: a typo in the CI matrix that quietly ran the full suite
 * in all three jobs would triple the bill and still be green, which is exactly
 * the kind of failure nobody goes looking for.
 */
export function shardFromEnv(
  env: string | undefined = process.env.E2E_SHARD
): readonly string[] | null {
  if (!env) return null;
  if (!isShardName(env)) {
    throw new Error(
      `E2E_SHARD="${env}" is not a shard. Known shards: ${SHARD_NAMES.join(", ")}`
    );
  }
  return E2E_SHARDS[env];
}
