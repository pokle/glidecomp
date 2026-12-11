# Plan: stale-first score storage in D1 (compute-on-write)

**Date:** 2026-07-07
**Status:** implemented. This describes the design as built; "As built" at
the end lists where the build departed from the plan.
**Companion to:** [2026-07-06-ssr-public-pages-plan.md](./2026-07-06-ssr-public-pages-plan.md)

## Principle

**Reads never compute; writes do.** Computed scores are rows in D1, the same
database the scoring inputs live in, written when the inputs change and
served at once. Bounded staleness is an accepted cost: if a scorer adds a
penalty to one pilot, the rest of the field's scores are already correct, and
the affected row catches up seconds later. In exchange, nobody waits seconds
for a score page, and no burst of traffic stacks up duplicate computations.

The one non-negotiable that makes staleness acceptable: **every scores
surface shows when its scores were computed**, and says so plainly while a
re-score is in flight.

## Why D1, not KV

The design this replaced computed a state hash on every request
(`computeScoreStateKey`, re-reading every track row of every task), looked it
up in KV, and on a miss computed synchronously: seconds of R2 fan-out and
CPU. Any change, or an engine-version change rolling every key at once, made
the next visitor wait; concurrent misses each ran the full computation and
spent the KV free-tier write quota (1k/day); and KV, eventually consistent
with no compare-and-swap, could neither lock reliably nor guarantee a scorer
read their own re-score for up to ~60 s. D1 gives:

- **Transactional staleness**: the mutation marks the scores stale, so the
  read path computes no hash.
- **Real locks / CAS**: conditional `UPDATE`s make revalidation exactly-once
  and close the out-of-order-writer races.
- **Read-your-writes**: the scorer sees their re-score once it lands.
- **Quota headroom**: D1 free tier, 100k rows written/day and 5M read/day.
- **Fewer round trips**: one D1 query per read, against 2 D1 queries + 1 KV
  read before.

## Design

### Schema

Migration `0012_task_scores.sql`:

```sql
-- Materialized scores, one row per task. The blob is the exact
-- TaskScoreResponse the endpoint serves.
CREATE TABLE "task_scores" (
  "task_id"            INTEGER PRIMARY KEY
                       REFERENCES "task"("task_id") ON DELETE CASCADE,
  "response_json"      TEXT    NOT NULL,            -- served verbatim (+ stale flag); '' until first compute
  "state_key"          TEXT    NOT NULL,            -- computeScoreStateKey at write time; part of the ETag
  "computed_at"        TEXT    NOT NULL,            -- ISO, stamped when the compute finished
  "engine_version"     INTEGER NOT NULL DEFAULT 0,  -- SCORING_ENGINE_VERSION the blob was computed with
  "inputs_rev"         INTEGER NOT NULL DEFAULT 0,  -- bumped by every score-affecting mutation
  "computed_rev"       INTEGER NOT NULL DEFAULT -1, -- inputs_rev the blob was computed from
  "revalidating_until" TEXT    NOT NULL DEFAULT ''  -- revalidation lock lease (ISO); '' = unlocked
);

-- Per-track, field-independent analyses (were the pa:/od:/pd: KV entries).
-- Overwritten in place when the geometry or the upload changes.
CREATE TABLE "track_analysis" (
  "task_track_id" INTEGER NOT NULL
                  REFERENCES "task_track"("task_track_id") ON DELETE CASCADE,
  "variant"       TEXT    NOT NULL,  -- 'gap' | 'od' | 'pilot-detail'
  "geom_hash"     TEXT    NOT NULL,  -- hash of task geometry + engine version
  "uploaded_at"   TEXT    NOT NULL,  -- task_track.uploaded_at the payload was computed from
  "payload_json"  TEXT    NOT NULL,
  PRIMARY KEY ("task_track_id", "variant")
);
```

**Staleness is derived, not stored:** a row is stale iff
`computed_rev < inputs_rev OR engine_version != SCORING_ENGINE_VERSION`
(`isRowStale()`). Two integers instead of a flag give revalidation a real CAS
token. `computed_rev = -1` marks a placeholder created by a bump before the
first compute; it has no servable blob, so the read path treats it as cold.
Foreign-key cascades remove the rows of deleted tasks and tracks: no TTLs, no
orphans.

**No `comp_scores` table.** Comp scores are aggregation over the per-task
blobs plus team assignments: the comp endpoint reads all `task_scores` rows
for the comp in one query, aggregates in the Worker, reads teams fresh from
`comp_pilot`, and reports `computed_at` = the oldest task's `computed_at` and
`stale` = any task stale. So a team edit needs no cache handling and no
recompute.

### Read path (task endpoint; the comp endpoint is the same over N rows)

1. The comp/task existence and visibility checks (`readVisibleComp()`)
   decide before anything is served, so a hidden comp never leaks.
2. `SELECT * FROM task_scores WHERE task_id = ?`, in the same D1 batch as
   those checks:
   - **Fresh**: serve `response_json`. `X-Cache: HIT`.
   - **Stale**: serve `response_json` at once with `stale: true`, and
     schedule revalidation via `ctx.waitUntil`. `X-Cache: HIT-STALE`.
   - **No row** (or a placeholder): cold. Compute synchronously, store,
     serve. `X-Cache: MISS`. Only a task that predates this store or slipped
     past the mutation hooks gets here; the mutation path gives normal tasks
     a row before the public visits.
3. **ETag / `If-None-Match`:** the ETag is the identity of the body served,
   `bodyIdentity()` = `<state_key>@<computed_at>` (see the headers below for
   what is added to it). A match answers `304`, still scheduling
   revalidation if stale. Browsers and Googlebot send conditional requests,
   so refreshing unchanged scores costs one D1 query and transfers nothing.

### Mutation path (compute-on-write)

Every handler that changes a scoring input calls
`bumpAndRevalidateScores(c, taskIds)` (`competition-api/src/score-store.ts`)
beside `audit()`, under the same "part of done" rule
([rules.md](rules.md)). It does two things:

1. `bumpScoreInputs()`: `inputs_rev = inputs_rev + 1` for each task,
   upserting a placeholder row if absent. From that moment every reader sees
   `stale: true`. The same call bumps `task_analysis`.
2. `scheduleTaskRevalidation()`: revalidates after the response
   (`waitUntil`).

**The bump runs strictly AFTER the mutation's DB write**, never before or in
one batch with it, so a concurrent revalidation can never capture a rev that
predates data it then reads.

A pilot's status is a scoring input (statuses feed launch validity): non-absent
pilots count as present, and pilots marked Did Not Fly raise the
launch-validity denominator without raising the flying count (FAI S7F §10.1).
`computeTaskScore` reads `task_pilot_status` per class, and
`computeScoreStateKey` folds the statuses in (`score:v6`). So the status
routes bump after each PUT/DELETE; a note-only PATCH does not. Track upload
sets Landed inside a request that already bumps.

### Revalidation (the only writer of `response_json`)

`revalidateTaskScores()`, inside `ctx.waitUntil`, from a stale read or a
mutation:

1. **Take the lock:** `UPDATE task_scores SET revalidating_until =
   <now+120s> WHERE task_id = ? AND revalidating_until < <now>`
   (`REVALIDATION_LEASE_MS`). Zero rows changed means someone else holds it:
   stop.
2. Capture `rev = inputs_rev` and run `computeTaskScore`, reusing
   `track_analysis` rows, so a one-pilot penalty edit fetches no tracks from
   R2 and a new upload fetches one.
3. **Guarded write:** set `response_json`, `state_key`, `computed_at`,
   `computed_rev = rev` and clear the lock. If a further mutation bumped
   `inputs_rev` mid-compute, the newer result still lands but the row stays
   stale, and the mutation's own revalidation (or the next stale read)
   converges it. The write is let through only when it is newer than what
   the row holds (higher `computed_rev`, or a changed engine version), so a
   slow writer cannot regress a newer result. **No result computed from
   superseded inputs is ever recorded as fresh.**

A run that finds the row already fresh, or whose write is filtered because a
newer result landed first, still releases the lock; otherwise a redundant
trigger would hold the lease for the full 120 s and delay the next re-score.

### Engine changes

A deploy that changes the scoring engine needs no deploy step: each row
stores the `engine_version` its blob was computed with, so every row reads as
stale on its next visit and the recomputes spread over organic traffic
instead of stampeding. A changed engine version counts as a newer revision in
the guarded write, so mixed-version Workers during a rolling deploy converge.
How the version is derived is in [scoring-version.md](scoring-version.md).

### API shape

`TaskScoreResponse` and the comp scores response carry:

- `computed_at: string`: when the scores were computed (comp level: the
  oldest task; `null` for a comp with no scoreable tasks, and the UI then
  shows no timestamp).
- `stale: boolean`: newer inputs exist and a re-score is in flight or
  pending.

Headers: `ETag`, `X-Cache: HIT | HIT-STALE | MISS`, and
`Cache-Control: private, no-store` with a session cookie, otherwise
`public, max-age=0, must-revalidate`; the ETag makes must-revalidate cheap.

- **The ETag folds the staleness label in**
  (`"<state_key>@<computed_at>:stale"` while stale). `computed_at` makes a
  re-score a new body even when it reproduces the same `state_key`, and a
  task with an official's results adds `:official:<hash>` of them. The body
  carries `stale`, so a stale-labelled body must not share a validator with
  the fresh one. Otherwise a browser that cached it keeps
  re-serving the banner via 304s after the re-score, and a re-score that
  reproduces identical scores (a no-op bump, such as the admin mark-stale)
  never flips the client's poll to 200.
- The comp-level ETag hashes the task `state_key`s, team assignments, the
  series scoring and FTV settings, and the comp's class order, plus `:stale`
  while any task is stale.

### UI: make freshness visible

- Every scores surface (`/comp/:id/scores`, the comp hub's scores summary via
  `CompScoresSection.tsx`'s shared hook, the task page's podium
  `TaskScoresPublic.tsx`, and the admin grid `TaskScoresAdmin.tsx`) shows the
  timestamp beside the tables, through `ScoreFreshness.tsx`: e.g. "Scores
  computed 7 Jul 2026, 14:32 UTC". It is absolute, in the comp timezone, so
  SSR output is deterministic; no relative "2 min ago" on the
  server-rendered path.
- **Re-score banner (JS only).** On `stale: true` the score list shows
  *"Hold tight, scores are being re-scored…"*, polls the same endpoint, and
  once the re-score has landed shows *"Re-score finished [Reload]"*, a
  button that reloads the page. No silent data swap: rankings reordering
  under the reader is more disorienting than an explicit reload, and the
  reload works the same on SSR'd pages.
  - **Polling is conditional and cheap.** Each poll sends
    `If-None-Match: <ETag of the stale body>`: `304` with no body while the
    re-score runs, `200` once it lands. Polls never add computation (a stale
    read only *schedules* revalidation, and the lock dedupes); each costs one
    D1 row read.
  - Cadence: every ~4 s, backing off to ~15 s, giving up after ~2 minutes
    (the notice and timestamp stay; the next manual reload gets whatever is
    newest). Polling stops while the tab is hidden (`visibilitychange`) and
    resumes on return.

### KV and the admin cache routes

`track_analysis` replaced the `pa:`/`od:`/`pd:` KV entries and the D1 rows
replaced `score:`/`compscore:`. The `glidecomp_scores_cache` namespace stays
for the 3D-replay bundles (`3dvis:` keys, `visualization.ts`) and the
open-distance diagram's tracks (`diagram-tracks:`). The
admin cache routes (`routes/cache.ts`) report SQL counts (`task_scores` rows,
stale counts, `track_analysis` rows), and "clear" marks every row stale
(`inputs_rev + 1`) with an optional hard delete.

The SSR loaders call these endpoints over the service binding, so the
server-rendered pages are stale-first too.

## Invariants

1. Once a task has a `task_scores` row, `GET .../score` and `GET .../scores`
   answer from a single D1 read (tens of ms) whatever changes later.
2. A penalty edit makes the very next read return `stale: true` with the
   pre-edit scores and their `computed_at`; fresh scores follow within
   seconds with no slow request. A viewer on the page sees "Hold tight,
   scores are being re-scored…", then "Re-score finished [Reload]", and
   reloading shows the new scores.
3. N concurrent stale reads trigger exactly one recompute (lock), and a
   result computed from superseded inputs is never recorded as fresh (CAS).
4. Every scores surface (SPA and SSR HTML) shows the computed-at timestamp.
5. Scoring performs zero KV operations; D1 writes happen only on a state
   change, never per read.

## Trade-offs accepted

- **One blob per task, not normalised rows.** Cheap on quota and simple;
  per-pilot rows would be queryable (pilot history, cross-comp stats) but
  cost about a row per pilot per recompute and need reassembly. Add them when
  a feature wants them. The D1 value limit (~2 MB) leaves headroom: score
  JSONs run tens to low hundreds of KB.
- **D1 primary-region reads** instead of edge-cached KV reads. The old path
  hit D1 twice before KV, so this is strictly fewer round trips. D1 read
  replication (sessions API) exists if far-region latency ever matters.
- **Bumping is handler discipline**, like `audit()`: a forgotten bump means
  silently stale scores. The helper sits at the same call sites as `audit()`
  under the same rule. `state_key`, still computed at write time, can serve
  as a drift detector: an optional weekly cron could recompute the hash for
  recently active tasks and re-mark stale on mismatch, turning a forgotten
  bump into a bounded delay.
- **Score rows sit beside the audit log** with `computed_at` and
  `state_key`, so an append-only history table ("scores as anyone saw them
  at time T") is a cheap future option.

## As built

Implemented per this plan (migration `0012_task_scores.sql`,
`competition-api/src/score-store.ts`, `routes/score.ts`, hooks in
`igc.ts`/`task.ts`/`comp.ts`/`pilot.ts`/`pilot-status.ts`,
`ScoreFreshness.tsx`). The build departed from the plan in five places, each
described above as built: engine changes need no deploy step (the plan had a
deploy-time `inputs_rev + 1`; the build stores `engine_version`); the bump
follows the write instead of sharing the mutation's D1 batch, because the
handlers are multi-statement already, like `audit()`; `pilot-status.ts` is
hooked; revalidation releases the lock on no-op runs; and the ETag folds the
staleness label in.
