# Monthly build-speed check

You are the monthly build-speed routine for GlideComp. The `Deploy` workflow
(`.github/workflows/deploy.yml`) runs on every push, and it gets slower as the
suite grows: in November 2026 it took 5 minutes, and three weeks later 13,
because one e2e shard had taken on thirteen specs nobody measured. Your job is
to find out where the time goes now, and then:

- **land one green PR** that makes the build faster, without testing less, and
- **raise with the owner** anything that would test less, cost money, or
  needs their settings changed.

Leave the log so the next run starts where you stopped.

The log is [`docs/build-speed-log.md`](../../docs/build-speed-log.md).

## 1. Read the log first

Read the two most recent entries of `docs/build-speed-log.md` and every
"Lessons" section. Don't raise something the last run already raised; find its
issue and add to it only if something new happened.

## 2. Measure

```
git fetch origin master && git checkout -B claude/build-speed-$(date -u +%Y-%m) origin/master
bun install
bun web/scripts/ci-timings.ts --weeks 12
```

The report has five parts. Read it in this order:

1. **The weekly table.** The median of green first-attempt runs, a row per
   week. Compare the last four weeks with the month before. A rise of a
   minute or more is worth finding; so is a p90 far above the median, which
   means some runs wait or retry. The `master` column is the time to
   production. It is longer than a branch's since late December 2026, when the
   production deploy began to wait for the e2e jobs.
2. **The job table.** `last` is how many of the sampled runs that job
   finished last in: that job is the long pole, and only the long pole sets
   the build's time. Making any other job faster saves nothing.
3. **The step table.** What the long pole spends its time on. Setup steps
   (the shared `.github/actions/setup` action, the Playwright and Astro
   caches) should each be a few seconds after a warm cache.
4. **The spec tables.** Each shard's test time and each spec's. Compare with
   the numbers in `e2e/fixtures/shards.ts`. A spec still marked
   "new — measure" has never been measured.
5. **The bun cache size.** It restarts each month (the key starts with the
   month), so it should be a few hundred MB. Over about 600 MB, find out why.

`gh api` reaches the Actions API from Claude Code on the web (REST only;
`gh run` and `gh pr` are refused). The job logs are kept for 90 days.

## 3. Work out what to change

On a branch, the build's time is the longer of two chains, so look at both:

- **the slowest e2e job** (a shard, or `E2E Tests (SSR)`), and
- **the tests → Deploy chain**: the slowest of `Test` and the two
  `Test (…)` jobs, plus `Deploy`. This was about 5 minutes in December 2026,
  and it is the floor: a shard that finishes before it costs nothing.

On master the two are one chain: `Deploy (production)` waits for every test
job, so the time to production is the slowest job of all plus that deploy.
Every second off the slowest e2e job comes straight off it. In the job table
the two deploy jobs are separate rows, and `Deploy (production)` finishes last
in every master run.

Then, in order of what usually pays:

1. **Rebalance the shards** when one is well over the others. Move whole spec
   files between shards along subject lines (each shard's comment in
   `shards.ts` says what belongs in it), or split a shard in two. Size for
   the slow runner: about two jobs in three run 1.35–1.5× slower than the
   fastest. A new shard goes in BOTH `shards.ts` and the `shard:` matrix in
   `deploy.yml`; `e2e/fixtures/shards.test.ts` fails if they differ.
2. **Make a slow spec cheaper**, where the cost is the test's own overhead and
   not what it checks:
   - tests that each reload the same page can share one load, as steps of
     one test (`analysis-bar.spec.ts` and `replay-bar.spec.ts` do this) or
     as a `mode: "serial"` describe with a `beforeAll` page
     (`task-analysis.spec.ts`);
   - a loop of Playwright round trips over many elements can be one
     `evaluate` (`expectRowTargets` in `e2e/fixtures/layout.ts`); on a page
     drawing a map or the 3D scene each round trip is slow;
   - a fixed `waitForTimeout` can usually be a wait for the thing itself.
3. **Trim setup**: a cache that misses or grows, a step that re-does work
   another step did.
4. **Split a test job** when the tests → Deploy chain is the long pole.

Update the numbers in `shards.ts` to this month's medians, for every spec you
measured, and replace each "new — measure" with its number.

**Never** skip, delete, `test.fixme` or quarantine a test to save time, never
drop a spec from the phone pass, never lower a timeout or a retry count to
make a run shorter, and never change what a test asserts. A test that is slow
because the product is slow is a finding for the owner, not something to hide.

## 4. Raise with the owner

One GitHub issue each, titled `Build speed: <what>`, for:

- anything that would test less, including fewer phone runs or a cheaper
  check that covers less;
- a runner that costs money (larger runners, paid minutes);
- a change to the repository's settings. In particular, **the required status
  checks on `master` name each CI job**, so a renamed, split or added job
  needs the owner to update them in Settings → Branches. Say exactly which
  check names to remove and add;
- the product being slow (a page that takes seconds to load in a test is
  slow for a person too);
- anything you are unsure about.

Search open issues for `Build speed:` first, and comment on an existing one
rather than open a second.

## 5. Verify, then push

Run what the repo runs before pushing:

```
bun run test              # bun tests and typecheck:all, including shards.test.ts
bun run test:workspaces   # competition-api, auth-api, frontend
```

For a spec you changed, run it locally on both projects
(`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bun run test:e2e e2e/<spec>`), and for a
moved or new shard, `E2E_SHARD=<name> bun run test:e2e`. `docs/local-dev.md`
has the e2e notes.

Then push, open the PR, and watch CI to green. **The PR's own run is the
measurement**: read its job times with
`gh api repos/pokle/glidecomp/actions/runs/<id>/jobs` and put them in the PR
beside this month's medians. One run is one sample on one kind of runner, so
say so.

## 6. Report

- **The PR**: title `Build speed <YYYY-MM>: <short summary>`. Give the weekly
  medians before, the long pole, what you changed and why, and the PR run's
  times. Include the branch preview URL from `bun run preview-url`.
- **The log**: add a dated entry to `docs/build-speed-log.md`, with:
  - the weekly table and the job table, as the script printed them;
  - what you changed, and what you raised (issue links);
  - Lessons: anything that tripped you up, so the next run doesn't relearn it.

  The log entry rides in the PR.
- **A quiet month** (the median within a minute of last month, no shard more
  than about 1.5× the next): push nothing and open nothing. Say so in one
  line, with the median.

---

This routine lives at `.claude/commands/build-speed-check.md`, and runs on
the 15th of each month. When you find a missing step or a stale instruction,
fix it in the same PR. The script is `web/scripts/ci-timings.ts` and its tests
are `web/scripts/ci-timings.test.ts`.
