# Database

## D1 Database

GlideComp uses a single Cloudflare D1 (SQLite) database shared by the `auth-api` and `competition-api` workers — auth tables, competition data, user files, and materialized scores all live here.

- **Database name:** `taskscore-auth`
- **Database ID:** `aa8b644f-368e-493a-8b49-1af0d756aff4`
- **Migrations:** `web/db/migrations/` — the schema source of truth, shared by `auth-api` and `competition-api` (both wrangler.tomls point at this directory). Apply locally with `bun run db:migrate`.

## Running Wrangler

Use the repo's pinned wrangler via `bunx wrangler`. Pass `--config` so the D1/R2
bindings resolve, and target local or remote explicitly:

```bash
# Remote (production) — pass --remote, or you only touch the local dev DB:
bunx wrangler d1 execute taskscore-auth \
  --config web/workers/competition-api/wrangler.toml --remote \
  --file=web/db/migrations/0001_auth_init.sql

# Local dev state (what `bun run dev` uses) lives at web/.wrangler/state:
bunx wrangler d1 execute taskscore-auth \
  --config web/workers/competition-api/wrangler.toml \
  --local --persist-to web/.wrangler/state --command "SELECT 1;"
```

**Important:** Always pass `--remote` to execute against the production database. Without it, wrangler operates on the local dev database only.

**Reading rows on `--remote` — use `--command`, not `--file`.** On `--remote`,
`wrangler d1 execute --file` returns only an execution *summary* (`Rows read`,
`Total queries executed`, …) instead of the SELECT result set, and prints
progress lines (`├ Checking if file needs uploading`, spinner frames) to stdout
before the JSON. `--command "<sql>"` returns the actual rows as clean JSON in
both local and remote modes. Reserve `--file` for schema/DDL or large batched
writes whose rows you don't read back. (This is why
`web/scripts/seed-sample-comp.ts` reads via `--command` and writes via `--file`.)

## Sample competitions

`bun run seed` loads the public sample competitions into D1 + R2, so every user
can view them and the 3D replay (`/replay`) can pull packed tracks from the
competition-api Worker (`GET /api/comp/sample-3dvis`). With no arguments it seeds
**every** bundled comp — each folder under `web/samples/comps/` holding a
`comp.json` (Corryong Cup 2017–2026, Unungra Cup, Big Chip, Kosciuszko Loop);
pass one or more slugs to seed just those (`bun run seed corryong-cup-2026`).
The two fabricated fixtures (Big Chip, Kosciuszko Loop) set `"hidden": true` in
their manifests and seed with the D1 `test` flag, so they stay out of the public
comp list and 404 for anonymous visitors while admins can still open them.
Each manifest lists every task with its pilot class (open + floater — see the
CLAUDE.md "Updating bundled data" notes). Refresh the source folders with
`bun web/scripts/download-airscore-comp.ts`.

- **Idempotent:** each comp is identified by name (its manifest's `comp_name`,
  else `SAMPLE_COMP_NAME`). Reruns wipe that comp's tasks / pilots / tracks (D1)
  and rebuild under the **same `comp_id`** — so a messed-with sample is fixed
  back up. R2 objects are only re-uploaded where the track's content actually
  changed (compared via `task_track.igc_sha256`, migration 0032), which is what
  keeps a `--remote` re-seed after a schema change cheap.
- **Local:** `bun run seed` writes to `web/.wrangler/state` (start the
  dev servers with `bun run dev` to view it).
- **Production:** `bun run seed --remote` (needs wrangler auth + the same
  `CLOUDFLARE_API_TOKEN` D1/R2 permissions as migrations). Re-run after deploying
  schema changes that affect the sample.

## Account Deletion

`POST /api/auth/delete-account` deletes the `user` row from D1. CASCADE foreign keys automatically clean up `session`, `account`, `user_preferences`, `user_track`, `user_task`, and `user_annotation` rows. Before deleting the user row, the handler lists+deletes every R2 object under `u/{userId}/` so per-user track payloads don't outlive the account. The frontend also clears `localStorage` and deletes any leftover `glidecomp` IndexedDB database.

### Future storage checklist

When adding new user data storage, update the delete-account endpoint in `web/workers/auth-api/src/index.ts` to clean up:

- **R2 buckets:** Delete all objects under the user's prefix. `u/{userId}/...` is wired up (covers user IGC tracks); add new prefixes here if you introduce more user-owned blobs.
- **New D1 tables:** Add `ON DELETE CASCADE` FK constraints to `userId`, or delete manually before the user row.
- **External services:** Revoke tokens or delete data before the user row is removed.

## CI Deployment (GitHub Actions)

D1 migrations are applied in CI via `wrangler d1 migrations apply taskscore-auth --remote` using a Cloudflare **Account API Token** stored in the `CLOUDFLARE_API_TOKEN` GitHub secret.

The token must have **Account / D1 / Edit** permission. Without it, migration commands fail with error code 7403 ("account not valid or not authorized"). Worker deploys use the same token but don't require D1 permissions, so this can go unnoticed until migrations are added.

If the token is rotated or recreated, ensure D1 Edit is included alongside Workers Scripts Edit and Cloudflare Pages Edit.

## Tables

![Every table in the D1 database and the links between them. People and sign-in sit on the left, competitions and tasks on the right, and pilot is the only link between a person's account and a competition roster.](database-erd.svg)

The map above shows every table and how they link, with no fields. Distance
means relatedness: tables that belong together sit together, and a table
between two groups belongs to both.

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
| Auth (Better Auth) | `user`, `session`, `account`, `verification`, `apikey` (0002), `rateLimit` (0017 — the D1-backed request limiter; in-memory counters reset with every workerd isolate) |
| Competition | `pilot`, `comp`, `comp_admin`, `comp_pilot`, `comp_waypoints` (0015), `comp_area_features` (0043), `task`, `task_class`, `task_track`, `task_manual_flight` (0014), `task_pilot_status` (0006), `audit_log` (0005) |
| Derived, stale-first | `task_scores` (0012), `track_analysis` (0012), `task_analysis` (0019, renamed 0033), `task_weather` (0023) |
| Derived, trigger-fed | `search_doc` + `search_fts` + `search_dirty` (0026) — the site search index. The only derived store that maintains itself: SQL triggers queue the changed keys, so no route handler calls it. See [2026-08-01-site-search.md](2026-08-01-site-search.md) |
| Rankings | `pilot_ranking` (0025) — the FAI/CIVL monthly world ranking; deliberately standalone, no FK to `pilot`/`comp_pilot`. A roster COPIES a pilot's WPRS score out of it onto `comp_pilot.wprs_points` + `civl_ranking_slug`/`_date` (0029, 0030) rather than joining, so a competition's launch order does not move when CIVL publishes. See [civl-rankings.md](civl-rankings.md) |
| User files | `user_preferences` (0007), `user_track`, `user_task`, `user_annotation` (0008) |

## Schema History

`web/db/migrations/` is the source of truth — every applied change is a
numbered file there, and `wrangler d1 migrations apply` tracks what has run.
Read the directory rather than a hand-kept changelog; this list is only a map
of the notable ones.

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
| `0033_rename_task_analysis` | `task_field_analysis` → `task_analysis`. "Field analysis" named both the whole-comp report and the one-task one; the two are now COMP analysis and TASK analysis, and only the task one is stored. A pure `ALTER TABLE … RENAME TO`: no row rewritten, no cached report discarded |
| `0034_hot_path_indexes` | Indexes for the hot reads that scanned whole tables: `task(comp_id, task_date)`, `comp_pilot(comp_id)`, the unclaimed-email lookup the pilot bootstrap runs on every sign-in, `comp_admin(user_id)`, `comp(test, creation_date)`, and Better Auth's `session`/`account` by `userId`. Pure additions. See [2026-09-26-workers-performance-review.md](2026-09-26-workers-performance-review.md) §3.2 |
| `0035_decode_parser_entities` | Decodes the HTML entities the IGC/XCTask parsers used to write into names (scoring change 053): `task_track.igc_pilot_name`, `user_track.pilot`/`glider`/`display_name` (only when derived from the pilot), `user_task.display_name`. The exact inverse of the old encoder; its tag stripping cannot be undone. Display-only columns, so no score bump or audit entry. Stored routes (`task.xctsk`) are deliberately left alone |
| `0036_api_key_expiry` | Gives every API key with no expiry one 90 days after the migration runs (SEC-57); new keys get `API_KEY_LIFETIME_DAYS` from auth-api. Written in Better Auth's own ISO format, which the plugin compares as strings. Not competition data, so no score bump or audit entry |
| `0037_comp_organiser_notes` | Adds `comp.organiser_notes`, the organiser's standing notes to the whole competition (the comp-level sibling of `task.weather_notes`), edited in comp Settings → General and shown on the comp page. Edited through `PATCH /api/comp/:comp_id`; audit-logged with an excerpt, never a score bump — no score reads it |
| `0038_push_notifications` | The app's notifications (mobile plan stage 9): `push_token` (one row per device, moving with the account that signs in on it) and `comp_notify` (the competitions an account follows). Both cascade with the account. Not competition data, so no audit entry and no score bump. Dropped by 0039 |
| `0039_drop_push_notifications` | Drops `push_token` and `comp_notify` with the native app that used them. Not competition data: no audit entry, no score bump |
| `0041_comp_share_key` | Adds `comp.share_key`, the secret half of a hidden competition's link (`/comp/<slug>-<id>_<key>`): a hidden comp opens for its admins and for whoever holds the key, because the comp id alone is no secret (sequential, in a public encoding). Deliberately neither backfilled nor filled by a trigger: SQLite's `random()` is not documented as cryptographically secure, so every key is minted in the Worker from `crypto.getRandomValues` — on create, by `ensureShareKey()` the first time a keyless hidden comp is opened by its admin or hidden, and on reset. A NULL key opens nothing. Reset with `POST /api/comp/:comp_id/share-key`, which is audit-logged without the key. Who can see a comp is not a scoring input, so no score bump. See `competition-api/src/share-key.ts` |
| `0042_task_track_logger_id` | Adds `task_track.logger_id`: what each file's A record says of the device that recorded it (`igcLoggerId()` in the engine), stored as `MFR:serial`. It is the whole mapping from loggers to pilots, read by a query in which the newest active track answers, so there is no second table and a track filed under another pilot corrects the answer by existing. Three states: NULL is not read yet, `''` is read and the file names no device, anything else is the ID. SQL cannot read R2, so the column is not backfilled here: the upload path writes it on every insert and replacement, and the Worker's hourly cron reads every NULL row's A record out of R2 until none is left (`scanLoggerIds()`; `POST /api/admin/logger-ids/scan` runs a pass at once). Used to propose a pilot, never to decide one, so it is not a scoring input and takes no score bump, and the backfill writes no audit entry. Two partial indexes: one for the lookup, one that is empty once the backfill has finished. See `competition-api/src/track-logger.ts` and [track-submission.md](track-submission.md#which-logger-is-this) |
| `0043_comp_area_features` | The comp's hazards and areas of interest: one row for each comp, holding a GeoJSON `FeatureCollection` (`features`) and where it came from (`source`, a Google My Maps map id or a file name, with the layers that were chosen). A copy made at import, not a live link: an organiser imports again to refresh it. Audited, but not a scoring input, so no score bump; not in the search index. See [area-features.md](area-features.md) |
| `0044_task_track_penalty_percent` | Adds `task_track.penalty_percent`: a percentage penalty (positive) or bonus (negative) on the pilot's task score, in percent, beside `penalty_points` (FAI S7F §13.5, issue #265). The percentage is applied first, then the points, then the score is rounded to 0.1 and floored at 0. Defaults to 0, which scores exactly as before. A scoring input: the penalty route audit-logs a change and bumps the task's scores, and a non-zero value joins the score state key |
