# Database

## D1 Database

GlideComp uses a single Cloudflare D1 (SQLite) database shared by the `auth-api` and `competition-api` workers — auth tables, competition data, user files, and materialized scores all live here.

- **Database name:** `taskscore-auth`
- **Database ID:** `aa8b644f-368e-493a-8b49-1af0d756aff4`
- **Migrations:** `web/db/migrations/` — the schema source of truth, shared by `auth-api` and `competition-api` (both wrangler.tomls point at this directory). Apply locally with `bun run db:migrate`.

## Running Wrangler

Use the repo's pinned wrangler via `bunx wrangler`. Pass `--config` so the D1/R2
bindings resolve, and target local or remote explicitly. **Without `--remote`,
wrangler touches only the local dev database.**

```bash
# Remote (production):
bunx wrangler d1 execute taskscore-auth \
  --config web/workers/competition-api/wrangler.toml --remote \
  --file=web/db/migrations/0001_auth_init.sql

# Local dev state (what `bun run dev` uses) lives at web/.wrangler/state:
bunx wrangler d1 execute taskscore-auth \
  --config web/workers/competition-api/wrangler.toml \
  --local --persist-to web/.wrangler/state --command "SELECT 1;"
```

**Reading rows on `--remote`: use `--command`, not `--file`.** On `--remote`,
`--file` returns only an execution *summary* (`Rows read`,
`Total queries executed`, …), not the SELECT result set, and prints progress
lines (`├ Checking if file needs uploading`, spinner frames) to stdout before
the JSON. `--command "<sql>"` returns the rows as clean JSON in both modes.
Keep `--file` for schema/DDL or large batched writes you don't read back, as
`web/scripts/seed-sample-comp.ts` does.

## Sample competitions

`bun run seed` loads the bundled sample competitions into D1 + R2; pass slugs
to seed only those (`bun run seed corryong-cup-2026`). Which comps are bundled,
their pilot classes (open + floater), the hidden fixtures and the seed's rules
are in [sample-data.md](sample-data.md#what-is-bundled).

- **Idempotent:** each comp is identified by name (its manifest's `comp_name`,
  else `SAMPLE_COMP_NAME`) and rebuilt under the **same `comp_id`**, so a
  messed-with sample is fixed back up. R2 objects are re-uploaded only where
  the track's content changed (`task_track.igc_sha256`, migration 0032), which
  keeps a `--remote` re-seed after a schema change cheap.
- **Local:** `bun run seed` writes to `web/.wrangler/state` (start the dev
  servers with `bun run dev` to view it).
- **Production:** `bun run seed --remote` (needs wrangler auth + the same
  `CLOUDFLARE_API_TOKEN` D1/R2 permissions as migrations). Re-run after
  deploying schema changes that affect the sample.

## Account Deletion

`POST /api/auth/delete-account` first lists and deletes every R2 object under `u/{userId}/`, so per-user track payloads don't outlive the account, then deletes the `user` row from D1. CASCADE foreign keys clean up `session`, `account`, `user_preferences`, `user_track`, `user_task`, and `user_annotation` rows. The frontend also clears `localStorage` and deletes any leftover `glidecomp` IndexedDB database.

`comp_deletion` keeps the person's name but not the link to the account (`ON DELETE SET NULL`), until the 12 months below are up.

### Future storage checklist

When adding new user data storage, update the delete-account endpoint in `web/workers/auth-api/src/index.ts` to clean up:

- **R2 buckets:** Delete all objects under the user's prefix. `u/{userId}/...` is wired up (covers user IGC tracks); add new prefixes here if you introduce more user-owned blobs.
- **New D1 tables:** Add `ON DELETE CASCADE` FK constraints to `userId`, or delete manually before the user row.
- **External services:** Revoke tokens or delete data before the user row is removed.

## Competition deletions

Deleting a competition erases its `audit_log` with it. `comp_deletion` keeps one
row that says which competition went, when, how many tasks, pilots and tracks it
had, and who deleted it.

- **A trigger writes the row**, so a competition deleted with direct SQL is
  recorded too. The delete route adds the person in the same batch
  (`competition-api/src/comp-deletion.ts`). `in_app = 0` means something other
  than that route deleted it.
- **Nothing is recorded before 7 January 2027 (UTC)**, when the privacy policy
  that describes the record takes effect. The date is in the trigger.
- **The name goes within 12 months**, cleared nightly by `data-retention.ts`.
  The rest of the row stays.
- **It is private.** No route reads it, and it names hidden competitions, so
  don't copy a row into an issue or a PR.
- **A migration that rebuilds `comp` must create the trigger again**: dropping
  the table drops it.

It does not cover deletions before that date, somebody editing the table itself,
or a database restored to an earlier time.

To read it:

```bash
bunx wrangler d1 execute taskscore-auth \
  --config web/workers/competition-api/wrangler.toml --remote \
  --command "SELECT * FROM comp_deletion ORDER BY deletion_id DESC LIMIT 20"
```

## CI Deployment (GitHub Actions)

CI applies D1 migrations with `wrangler d1 migrations apply taskscore-auth --remote`, using a Cloudflare **Account API Token** in the `CLOUDFLARE_API_TOKEN` GitHub secret.

The token needs **Account / D1 / Edit**, alongside Workers Scripts Edit and Cloudflare Pages Edit; keep all three when it is rotated or recreated. Without D1 Edit, migration commands fail with error code 7403 ("account not valid or not authorized"). Worker deploys use the same token without D1 permissions, so a missing D1 Edit goes unnoticed until a migration runs.

## Tables

![Every table in the D1 database and the links between them. People and sign-in sit on the left, competitions and tasks on the right, and pilot is the only link between a person's account and a competition roster.](database-erd.svg)

The map shows every table and how they link, with no fields. Tables that
belong together sit together, and a table between two groups belongs to both.
It is generated, and CI keeps it current:

- **The links come from the migrations.** `web/scripts/database-erd.ts` runs
  every file in `web/db/migrations/` into an in-memory SQLite database and
  reads the foreign keys back. A new foreign key draws itself, and a dropped
  table disappears.
- **The places come from a person.** Where each table sits, its group, and
  the links that have no foreign key (trigger-fed tables, values copied
  rather than joined) are in
  [`database-erd.layout.json`](database-erd.layout.json).
- **A migration that adds a table must place it.** `web/scripts/database-erd.test.ts`
  fails while a table has no place, a place names a table that is gone, two
  tables overlap, or the committed SVG differs from a fresh run. To fix it,
  add the table to the layout beside the tables it belongs with, then run
  `bun run docs:erd` and commit both files.

Grouped by what owns them. Migration numbers are given where a table arrived
after the initial schema.

| Group | Tables |
|-------|--------|
| Auth (Better Auth) | `user`, `session`, `account`, `verification`, `apikey` (0002), `rateLimit` (0017 — the D1-backed request limiter; in-memory counters reset with every workerd isolate), `jwks` (0034), and the OAuth provider behind the MCP endpoint (0040): `oauthClient`, `oauthResource`, `oauthClientResource`, `oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthClientAssertion`. See [mcp.md](mcp.md) |
| Competition | `pilot`, `comp`, `comp_admin`, `comp_pilot`, `comp_pilot_unlinked` (0047), `comp_waypoints` (0015), `comp_area_features` (0043), `task`, `task_class`, `task_track`, `task_track_version` (0046), `task_manual_flight` (0014), `task_pilot_status` (0006), `audit_log` (0005), `comp_deletion` (0045) |
| Derived, stale-first | `task_scores` (0012), `track_analysis` (0012), `task_analysis` (0019, renamed 0033), `task_weather` (0023) |
| Derived, trigger-fed | `comp_map` + `comp_map_dirty` + `task_reach` (0048): each competition's map picture, the queue of those to paint, and how far each task's flights went. See [comp-map.md](comp-map.md) |
| Derived, trigger-fed | `search_doc` + `search_fts` + `search_dirty` (0026) — the site search index. The only derived store that maintains itself: SQL triggers queue the changed keys, so no route handler calls it. See [2026-08-01-site-search.md](2026-08-01-site-search.md) |
| Rankings | `pilot_ranking` (0025) — the FAI/CIVL monthly world ranking; deliberately standalone, no FK to `pilot`/`comp_pilot`. A roster COPIES a pilot's WPRS score out of it onto `comp_pilot.wprs_points` + `civl_ranking_slug`/`_date` (0029, 0030) rather than joining, so a competition's launch order does not move when CIVL publishes. See [civl-rankings.md](civl-rankings.md) |
| User files | `user_preferences` (0007), `user_track`, `user_task`, `user_annotation` (0008) |

## Schema History

`web/db/migrations/` is the source of truth: every applied change is a
numbered file there, and `wrangler d1 migrations apply` tracks what has run.
This list maps only the notable ones.

| Migration | What it did |
|-----------|-------------|
| `0001_auth_init` / `0001_comp_init` | The initial auth and competition schemas (applied to remote D1 on 2026-03-14) |
| `0002_apikey` | Better Auth API keys (`glc_` prefixed) |
| `0003_drop_flight_data` | Removed the per-track preprocessed `flight_data` column — scoring reads the IGC files instead |
| `0005_pilot_management_and_audit` | Pilot pre-registration fields + the public `audit_log` |
| `0009_comp_scoring_format` | `gap` vs `open_distance` per comp |
| `0012_task_scores` | Stale-first materialized scores + per-track analyses ([plan](score-caching-stale-first-plan.md)) |
| `0014_manual_flights` | Manual flight reports for track-less pilots (supersede, never delete) |
| `0015_comp_waypoints` | The comp's region waypoint file |
| `0017_rate_limit` | Persistent rate-limit buckets, for the email-OTP sign-in limits |
| `0018_task_stop` | Stopped tasks (`stop_announcement_time`, FAI S7F §13.4) |
| `0019_task_field_analysis` | Stale-first store for the behavioural-metric reports |
| `0021_task_gap_params` | Per-task GAP parameters, merged over the comp's (imported AirScore comps publish a different formula per task) |
| `0022_comp_series_scoring` | FTV series scoring (`series_scoring`, `ftv_factor`) |
| `0023_task_weather` | Cached task weather, invalidated by query key rather than `inputs_rev` |
| `0024_track_quality_override` | The organiser's per-track override of a track-quality verdict (S7A §4.4.6) |
| `0025_pilot_ranking` | CIVL world rankings import |
| `0026_search_index` | FTS5 site search over comps, tasks (with their routes) and pilots, kept current by triggers |
| `0029_comp_pilot_civl_ranking_source` | Which CIVL list and month a roster's ranking was copied from — NULL for an organiser's own number |
| `0030_comp_pilot_wprs_points` | Roster keeps the WPRS **score**, not the rank: a rank is a position within one list's pool and the pools differ 1000-fold. Converts stored ranks back to their points; drops `civl_ranking` |
| `0031_task_official_results` | The officially published results beside GlideComp's rescored ones (#603): per-pilot rank/total plus links to AirScore's own comp and task scores pages, written by the importer. Display-only — audited, but never a scoring input, so no score bump |
| `0032_task_track_igc_sha256` | Content identity for tracklogs (SHA-256 of the raw IGC text), so a re-seed only re-uploads tracks whose content changed. NULL never skips; the upload path restamps the hash on every replacement |
| `0033_rename_task_analysis` | `task_field_analysis` → `task_analysis`, because "field analysis" named both the comp and the task report; only the TASK analysis is stored. A pure `ALTER TABLE … RENAME TO`: no row rewritten, no cached report discarded |
| `0034_hot_path_indexes` | Indexes for the hot reads that scanned whole tables: `task(comp_id, task_date)`, `comp_pilot(comp_id)`, the unclaimed-email lookup the pilot bootstrap runs on every sign-in, `comp_admin(user_id)`, `comp(test, creation_date)`, and Better Auth's `session`/`account` by `userId`. Pure additions. See [2026-09-26-workers-performance-review.md](2026-09-26-workers-performance-review.md) §3.2 |
| `0035_decode_parser_entities` | Decodes the HTML entities the IGC/XCTask parsers used to write into names (scoring change 053): `task_track.igc_pilot_name`, `user_track.pilot`/`glider`/`display_name` (only when derived from the pilot), `user_task.display_name`. The exact inverse of the old encoder; its tag stripping cannot be undone. Display-only columns, so no score bump or audit entry. Stored routes (`task.xctsk`) are deliberately left alone |
| `0036_api_key_expiry` | Gives every API key with no expiry one 90 days after the migration runs (SEC-57); new keys get `API_KEY_LIFETIME_DAYS` from auth-api. Written in Better Auth's own ISO format, which the plugin compares as strings. Not competition data, so no score bump or audit entry |
| `0037_comp_organiser_notes` | Adds `comp.organiser_notes`, the organiser's standing notes to the whole competition (the comp-level sibling of `task.weather_notes`), edited in comp Settings → General and shown on the comp page. Edited through `PATCH /api/comp/:comp_id`; audit-logged with an excerpt, never a score bump — no score reads it |
| `0038_push_notifications` / `0039_drop_push_notifications` | Added `push_token` (one row per device) and `comp_notify` (competitions an account follows) for the native app's notifications (mobile plan stage 9), then dropped both with the app. Not competition data: no audit entry, no score bump |
| `0041_comp_share_key` | Adds `comp.share_key`, the secret half of a hidden competition's link (`/comp/<slug>-<id>_<key>`): a hidden comp opens for its admins and whoever holds the key, because the comp id is sequential in a public encoding. Neither backfilled nor filled by a trigger, because SQLite's `random()` is not documented as cryptographically secure: every key is minted in the Worker from `crypto.getRandomValues`, on create, by `ensureShareKey()` the first time a keyless hidden comp is opened by its admin or hidden, and on reset. A NULL key opens nothing. Reset with `POST /api/comp/:comp_id/share-key`, audit-logged without the key. Not a scoring input, so no score bump. See `competition-api/src/share-key.ts` |
| `0042_task_track_logger_id` | Adds `task_track.logger_id`, the recording device from each file's A record (`igcLoggerId()`), as `MFR:serial`; NULL is not read yet, `''` names no device. The only mapping from loggers to pilots: a query over the newest active tracks, no second table. The upload path writes it; the hourly cron backfills NULL rows from R2 (`scanLoggerIds()`), because SQL cannot read R2. Proposes a pilot, never decides one: not a scoring input, so no score bump, and the backfill writes no audit entry. Two partial indexes: one for the lookup, one that is empty once the backfill has finished. See `competition-api/src/track-logger.ts` and [track-submission.md](track-submission.md#which-logger-is-this) |
| `0043_comp_area_features` | The comp's hazards and areas of interest: one row for each comp, holding a GeoJSON `FeatureCollection` (`features`) and where it came from (`source`, a Google My Maps map id or a file name, with the layers that were chosen). A copy made at import, not a live link: an organiser imports again to refresh it. Audited, but not a scoring input, so no score bump; not in the search index. See [area-features.md](area-features.md) |
| `0044_task_track_penalty_percent` | Adds `task_track.penalty_percent`: a percentage penalty (positive) or bonus (negative) on the pilot's task score, in percent, beside `penalty_points` (FAI S7F §13.5, issue #265). The percentage is applied first, then the points, then the score is rounded to 0.1 and floored at 0. Defaults to 0, which scores exactly as before. A scoring input: the penalty route audit-logs a change and bumps the task's scores, and a non-zero value joins the score state key |
| `0045_comp_deletion` | Adds `comp_deletion`, a private record of each deleted competition, and the trigger on `comp` that writes it from 7 January 2027. See [Competition deletions](#competition-deletions) |
| `0046_task_track_version` | Adds `task_track_version`: the tracks that were replaced, kept 30 days so the pilot (from the link in the email) and the organisers can put one back. Each row names an IGC file in R2 that no other row names: from this migration every upload writes a new key. The hourly job deletes file and row. The key in the emailed link is stored as its SHA-256 only. Also adds `task_track.replace_needs_sign_in`, set when a pilot restores from that link. Neither is a scoring input; restoring a track is, and bumps the task. See `competition-api/src/track-versions.ts` and [track-submission.md](track-submission.md#a-replaced-track-is-kept-for-30-days) |
| `0047_comp_pilot_link_basis` | Adds `comp_pilot.link_basis`, what says that the linked account is this pilot's: `email`, `organiser` or `self`; NULL is a link nothing has confirmed. Backfilled from the two facts on record: the two addresses being the same, and the public log's line for a pilot who registered themselves (kept since 3 August 2026). Adds `comp_pilot_unlinked`, the accounts an organiser unlinked from an entry, which nothing links to it again. Replaces the sign-in's index over unclaimed entries with one over every entry's address, without regard to capitals. Not scoring inputs. See `web/workers/shared/src/entry-links.ts` and [track-submission.md](track-submission.md#whose-account-is-it) |
| `0048_comp_map` | Adds `comp_map`, `task_reach` and `comp_map_dirty`, and the triggers on `comp_waypoints` and `task` that queue a competition's map picture. Queues every existing competition. See [comp-map.md](comp-map.md) |
| `0049_comp_team_best_count` | Adds `comp.team_best_count`: how many of a team's pilots count on each task. NULL, every existing competition, counts them all (FAI S7A §5.2.4.2) |
| `0050_comp_admin_position` | Adds `comp_admin.position`, the order the organiser typed the admins in. Existing rows all start at 0 and ties break by user id, so an existing list keeps its order until its Access settings are next saved. Not a scoring input. See `competition-api/src/comp-admins.ts` |
| `0051_task_practice` | Adds `task.practice`: a task that is scored like any other and never counts towards its competition. 0 on every existing task. Audited, not bumped: it changes none of the task's own points, and the competition's totals are added up on every read. See [track-submission.md](track-submission.md#a-practice-day) |
| `0052_task_cancelled` | Adds `task.cancelled`: a task that was called off. It keeps its route and its tracks, is not scored or analysed, and does not count towards its competition or its FTV discard. 0 on every existing task. A scoring input: a change is audited and bumps the task's scores. See [track-submission.md](track-submission.md#a-cancelled-task) |
| `0053_task_scores_mark` | Adds `task.scores_mark`, JSON: whether the organiser has marked the task's scores provisional or official, when, when complaints close, and a digest of the official scores. NULL, every existing task, is no mark. Audited, not bumped: it moves no score. See [scores-mark.md](scores-mark.md) |
