# Build-speed log

One entry per run of the monthly build-speed check
(`.claude/commands/build-speed-check.md`), newest first. Each entry records
what the Deploy workflow took, where the time went, what was changed and what
was raised with the owner, so the next run starts from here.

Numbers come from `bun web/scripts/ci-timings.ts`: medians of green
first-attempt runs of `.github/workflows/deploy.yml`.

## 2026-12-08 (first entry, run by hand)

**Weekly medians** (whole run, every branch):

| Week of | Runs | Median | p90 |
|---|---|---|---|
| 9 Nov | 52 | 5.1 min | 7.9 |
| 16 Nov | 72 | 8.7 | 10.1 |
| 23 Nov | 42 | 9.2 | 10.9 |
| 30 Nov | 142 | 12.0 | 14.7 |
| 7 Dec | 46 | 12.9 | 15.2 |

**Jobs** (median over 25 runs a week; the week of 7 December):

| Job | 9 Nov | 7 Dec |
|---|---|---|
| E2E (maps-and-analysis) | 299s | 814s |
| E2E (organiser-tasks) | 237s | 329s |
| E2E (public-and-pilot) | 211s | 293s |
| E2E (organiser-pilots) | 217s | 278s |
| Test | 207s | 232s |
| E2E (organiser-comp) | 186s | 217s |
| E2E (SSR) | 138s | 158s |
| Deploy | 74s | 98s |

maps-and-analysis finished last in every sampled run from 16 November. Its
test step went from 254s (60 tests) to 714s (173 tests): thirteen specs were
added to it, each marked "measure on its first CI run" and none measured.
Tests that drive the Mapbox map or the 3D scene cost about 10s each, against
about 1s for a chart test, because every Playwright round trip waits behind
the page's drawing.

Two smaller costs in every job: restoring the bun cache took 25–37s, because
the cache had grown to 1.2 GB (932 MB on 15 November); and in the Test job
the three vitest suites took about 3m20s together on one runner
(competition-api 194s, auth-api 112s, frontend 107s).

**Changed:**

- maps-and-analysis became three shards: `analysis-map`, `analysis-pages`,
  `replay-and-charts` (`e2e/fixtures/shards.ts`, the matrix in
  `deploy.yml`). Every spec's number in `shards.ts` is now a measured median.
- `analysis-bar.spec.ts` loads its page once for four checks, and
  `replay-bar.spec.ts` once for three (they are steps of one test now). Both
  measure a menu's rows in one `evaluate` (`expectRowTargets`).
- Every job's setup is one composite action, `.github/actions/setup`, and the
  bun cache key starts with the month, so the cache restarts each month.
- The vitest suites run as two jobs of their own (`Test (competition-api)`,
  `Test (auth-api, frontend)`); the `Test` job keeps the bun tests and the
  typechecks. Deploy waits on all three.
- `web/scripts/ci-timings.ts` prints this report, and this routine runs it on
  the 15th of each month.

**This PR's own run** (48033723711, one sample): 6m14s, against the 12.9
minute median. Test took 35s (was 3m52s), the shared setup 7–9s (was 25–37s
for the cache alone), and Deploy started at 2m48s. analysis-map was the long
pole at 6m13s: every spec in it ran about 1.3× its median, so a slow runner,
and it finished 1m31s after the next job. trusted-types (58s on that run) moved
to analysis-pages, which had finished 1m51s earlier.

**Raised with the owner:** the required status checks on `master` named
`E2E Tests (maps-and-analysis)`, which no longer runs. They need
`E2E Tests (analysis-map)`, `E2E Tests (analysis-pages)`,
`E2E Tests (replay-and-charts)`, `Test (competition-api)` and
`Test (auth-api, frontend)` instead.

**Not tried:** pausing the map's and the scene's drawing under e2e. It needs a
hook in product code that exists only for tests, so measure the specs as they
are now first.

**Lessons:**

- A shard comment that says "measure on its first CI run" is never followed up
  by itself. Measure it in this routine, every month.
- After the setup moved into a composite action, the API's step list shows one
  step, "Set up Node, Bun and dependencies", for all of it. The bun cache's
  size and restore time are in the job log instead (`Cache Size: ~N MB`), and
  the script reads the size from there.
