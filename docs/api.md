# GlideComp API

GlideComp exposes an HTTP API over `https://glidecomp.com`. You can create an
API key on your [Settings page](https://glidecomp.com/settings) and use it to
read competition data and submit tracks programmatically.

> ## ⚠️ These APIs primarily drive the GlideComp UI
>
> **This API exists to power the GlideComp web app, not as a stable public
> contract.** Endpoints, request shapes, and response fields **may change at any
> time, without notice or versioning,** whenever GlideComp changes. There is no
> deprecation policy. Do not build anything you can't afford to fix when it
> breaks — pin your integrations to nothing and expect to update them.
>
> This document lists **every** endpoint — `web/scripts/api-doc-coverage.test.ts`
> fails the build if a route exists that is not named here, or if a row here
> names a route that no longer exists. The endpoints with a worked `curl`
> example are additionally *executed* against a live stack by
> `e2e/api-doc.spec.ts`. Completeness and the examples are therefore both
> checked; the prose around them is not, so if something here disagrees with
> reality, the running app is the source of truth.
>
> Endpoints marked **admin** need a key belonging to an administrator of that
> competition. Endpoints marked **internal** are not reachable from the internet
> at all.

## Authentication

Most **read** endpoints for public competitions need no authentication at all.
**Writes** (uploading tracks, editing competitions) and a few personal read
endpoints require an API key.

Create a key under **Settings → API keys**. Keys look like `glc_XXXXXXXX…` and
are shown **once** at creation time — copy it immediately. Pass it in the
`x-api-key` header on every request:

```bash
curl -H "x-api-key: $API_KEY" https://glidecomp.com/api/comp
```

Verify a key works by calling the identity endpoint — it returns your user, or
`{"user":null}` if the key is missing or invalid:

```bash
curl -H "x-api-key: $API_KEY" https://glidecomp.com/api/auth/me
```

Keys expire **90 days** after they are made; Settings shows each key's expiry
date. An expired key answers like a bad one (`{"user":null}` from `/me`, `401`
elsewhere), so create a new key before then. A key's lifetime cannot be chosen
or extended.

A key inherits the permissions of the account that created it. If your account
administers a competition, its key can perform admin actions on that comp.

A key cannot manage the account itself: it cannot create, list or revoke API
keys, change the account's name or username, or delete the account. Those
answer `403 {"code":"BROWSER_SESSION_REQUIRED"}` to any request carrying
`x-api-key`. Sign in to GlideComp in a browser to do them.

### Object IDs

`comp_id`, `task_id`, and `comp_pilot_id` in URLs are short opaque strings of
lowercase letters (e.g. `abcde`), **not** raw numbers. Take them from a
list/detail response and pass them back verbatim. An unrecognisable ID returns
`400 {"error":"Invalid comp_id"}`.

### Running the examples

Every example below is a real command. Set these four shell variables once and
you can paste any of them straight into a terminal or a script:

```bash
export API_KEY=glc_XXXXXXXX...          # Settings -> API keys
export COMP_ID=abcde                    # from: GET /api/comp
export TASK_ID=fghij                    # from: GET /api/comp/$COMP_ID
export PILOT_ID=klmno                   # from: GET /api/comp/$COMP_ID/task/$TASK_ID/igc
```

A URL containing a variable is double-quoted so the shell expands it — keep the
quotes if you copy the line. Reference tables use the route's own parameter
names instead (`/api/comp/:comp_id`), because those name the *route*, where a
variable names *your* value.

### Hidden competitions

A hidden (`"test": true`) competition answers `404` to anyone who neither
administers it nor holds its link. The link is the comp's id with its
`share_key` after an underscore — `vzuq_7hq2m9xk4rwd` — and that form works
anywhere a `:comp_id` does, for every `GET`: `GET /api/comp/vzuq_7hq2m9xk4rwd/scores`
reads a hidden comp's scores with no API key at all.

`GET /api/comp/:comp_id` returns `share_key` to whoever may read the comp (its
admins, or a caller whose id already carried it), and `null` for a public comp.
The key opens a hidden comp for reading only: every write still needs an admin.
A response to a request whose id carried a key is `Cache-Control: private,
no-store` and `X-Robots-Tag: noindex`.

## Rate limiting

API keys are rate limited to **60 requests per 60 seconds, per key**. This is
sized for interactive UI traffic and light scripting, not bulk crawling.

When you exceed the limit you get:

```
HTTP/1.1 429 Too Many Requests
Retry-After: 30
```

Honour the `Retry-After` header (seconds) and back off — do not blind-retry.
For batch work, add a small delay between calls (roughly 1 request/second keeps
you comfortably under the limit) and cache responses where you can. Score
endpoints return an `ETag`; send it back as `If-None-Match` to get a cheap
`304 Not Modified` instead of re-fetching an unchanged body (see below).

## Competitions and tasks

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp` | Public comps from the last 24 months, newest first |
| `POST` | `/api/comp` | Create a competition; you become its administrator. It starts hidden (`"test": true`) unless you send `"test": false` |
| `GET` | `/api/comp/:comp_id` | One comp, with its tasks, pilot count and admins. `map` is the ground its maps are drawn on, or `null` until a picture has been painted |
| `GET` | `/api/comp/:comp_id/map/:file` | The competition's map picture, WebP: `<picture>-large.webp` or `<picture>-small.webp`, where `<picture>` is `map.picture` of the competition |
| `PATCH` | `/api/comp/:comp_id` | Edit name, category, dates, classes, scoring format, GAP params — **admin**. A save that sends `pilot_classes` also takes every class that is not in the list off the competition's tasks, logs each task and rescores it. A task whose only classes are dropped ones keeps them. `add_classes_to_tasks` names classes of the competition to add to the tasks that exist: each task that scores every other class the competition had takes them, is logged and is rescored, and a task that scores only some stays as it is |
| `DELETE` | `/api/comp/:comp_id` | Delete the comp and everything under it — **admin** |
| `POST` | `/api/comp/:comp_id/share-key` | Reset a hidden comp's link: a new `share_key`, and every link shared before stops working — **admin** |
| `POST` | `/api/comp/:comp_id/clone` | Start a new hidden comp from this one: its settings, and its waypoints (with its hazards and areas of interest), pilots and other admins unless `waypoints`, `pilots` or `admins` is `false`. Never its tasks — **admin** |
| `POST` | `/api/comp/:comp_id/task` | Add a task — **admin** |
| `GET` | `/api/comp/:comp_id/task/:task_id` | Task metadata and its `xctsk` definition |
| `PATCH` | `/api/comp/:comp_id/task/:task_id` | Edit the task's date, classes, route, `practice` (scored, but its points do not count towards the competition) or `cancelled` (not scored; its tracks are kept, and its score and analysis answer 422), or mark its scores with `scores_mark`: `{"status": "provisional", "complaints_close_at": …}`, `{"status": "official"}` or null — **admin**. Each class must be one of the competition's, or one the task already carries |
| `DELETE` | `/api/comp/:comp_id/task/:task_id` | Delete the task — **admin** |
| `POST` | `/api/comp/:comp_id/task/:task_id/clone` | Add a copy of the task — its route, classes and scoring parameters — under the next free number in its name, dated that many days later ("Day 1" on 20 Jan → "Day 2" on 21 Jan) — **admin** |
| `GET` | `/api/comp/:comp_id/task/:task_id/route-sources` | Other tasks' saved routes to copy into this one, nearest first; `?q=` narrows by comp or task name — **admin** |
| `GET` | `/api/comp/:comp_id/audit` | The comp's transparency log: every change, who made it, when |

Every mutation above is audit-logged and, where it can move a score, marks the
affected scores stale — see [the audit rules](../CLAUDE.md). Deleting a
competition is the exception: its log goes with it. From 7 January 2027 GlideComp
keeps a [private record](database.md#competition-deletions) of the deletion.

All examples below work anonymously for public (non-test) competitions.

### List competitions

```bash
curl https://glidecomp.com/api/comp
```

Returns public competitions from the last 24 months, newest first. If you send a
key, competitions you administer are merged in with `"is_admin": true`.
`category` is `"hg"` (hang gliding) or `"pg"` (paragliding).

```json
{
  "comps": [
    {
      "comp_id": "compa",
      "name": "Corryong Cup 2026",
      "category": "pg",
      "scoring_format": "gap",
      "first_task_date": "2026-01-04",
      "last_task_date": "2026-01-10",
      "pilot_classes": ["open", "floater"],
      "..." : "..."
    }
  ]
}
```

### Get one competition

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID"
```

Returns the competition plus its list of tasks (`tasks[]`, each with `task_id`,
`name`, `task_date`, `has_xctsk`, `turnout`, …), pilot count, and admin list.
`turnout` counts the pilots in the task's classes: `pilots` in all, and how many
`flew`, did not fly (`dnf`) or were `absent`. It is `null` when there are none.

### Get a task

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID"
```

Returns task metadata and `xctsk` — the full XCTrack task definition (turnpoints,
start, goal), or `null` if none is set yet.

## Scores and analysis

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp/:comp_id/scores` | Aggregate results across every task, by pilot class |
| `GET` | `/api/comp/:comp_id/task/:task_id/score` | One task's scored results. `scores_mark` is the organiser's mark (`status` `provisional` or `official`, `marked_at`, `complaints_close_at`) with `changed_classes`, the classes whose places or points have changed since the scores were made official; null with no mark |
| `GET` | `/api/comp/:comp_id/task/:task_id/pilot/:comp_pilot_id/analysis` | One pilot's **report card**: every scoring decision, explained |
| `POST` | `/api/comp/:comp_id/rescore` | Force a full recompute — **admin**, and expensive |
| `GET` | `/api/comp/:comp_id/analysis` | **Comp analysis** — behaviours across every task |
| `GET` | `/api/comp/:comp_id/task/:task_id/analysis` | **Task analysis** — behaviours within one task's field, without the thermal shapes |
| `GET` | `/api/comp/:comp_id/task/:task_id/analysis/thermals` | The task analysis's thermal shapes, for each class |
| `GET` | `/api/comp/:comp_id/task/:task_id/analysis/climbs` | Every pilot's climbs after the start, for each class: `null` on an open-distance task |
| `POST` | `/api/comp/:comp_id/task/:task_id/analysis/refresh` | Recompute one task analysis — **admin** |
| `GET` | `/api/comp/:comp_id/task/:task_id/3dvis` | Packed 3D track data for the replay viewer |
| `GET` | `/api/comp/:comp_id/task/:task_id/diagram-tracks` | Every pilot's track, thinned to a thousandth of the field's reach (at most 250 m), for an open-distance task's diagram, the scores page's map and mcp-api's `get_task_tracks`. `?detail=overview` answers with the flights alone, thinned to a three hundredth and without names, for the competition page's map |
| `GET` | `/api/comp/sample-3dvis` | The bundled sample pack, for trying the replay without a comp |

Scores are **stale-first**: a read never computes, it serves the last result
with a `stale` flag and schedules a recompute. Poll with the `ETag` rather than
blocking. You never need `/rescore` for an ordinary edit — every mutation marks
what it affects stale by itself.

The task analysis's thermal shapes are most of its size, so they have their
own route, and the climbs, which only the report card draws, have another.
All three read the same stored report and answer with the same `stale` and
`pending` flags. Until 2026-12 the shapes were part of the task
analysis body, under `report.thermals.shapes`; that array is now empty, and
`report.thermals.shapeCount` says how many the thermals route holds.

Both analyses were served under `/field-analysis` until the two were named
apart. The old paths still answer, with a `308` to the new one — the method,
body and query string all survive the hop, so an integrator on the old URL
needs no change beyond following redirects (every HTTP client does by default).

| Method | Path | |
|---|---|---|
| `ALL` | `/api/comp/:comp_id/field-analysis` | Superseded — `308` to `/api/comp/:comp_id/analysis` |
| `ALL` | `/api/comp/:comp_id/task/:task_id/field-analysis` | Superseded — `308` to `…/task/:task_id/analysis` |
| `ALL` | `/api/comp/:comp_id/task/:task_id/field-analysis/refresh` | Superseded — `308` to `…/analysis/refresh` |

### Competition scores

Aggregate results across all tasks, grouped by pilot class:

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/scores"
```

This can take several seconds to compute if it isn't cached.

### Task scores

Scored results for a single task:

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/score"
```

Both score endpoints return their per-class results as **`class_scores`**, an
array of `{ pilot_class, pilots }`. The shape is the same on both, so one
reader handles either.

> **Changed 2026-08.** This array used to be called `standings` on the
> competition endpoint and `classes` on the task endpoint — the same data under
> two names. Both are now `class_scores`, and the old names are gone. (The
> competition response also has a `tasks[].classes`, which is unrelated: it is
> the list of class *names* a task was scored for.)

Both score endpoints return `computed_at` and a `stale` flag, and carry an
`ETag`. The task endpoint also names the `engine_generation` that computed the
body — twelve hex digits, the head of the scoring engine's source fingerprint
([scoring-version.md](scoring-version.md)), so a saved copy can say which
generation of the rules produced it. Use it to poll cheaply while a re-score is in flight:

```bash
curl -H 'If-None-Match: "abc123"' \
  "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/score"
# -> 304 Not Modified while unchanged; 200 with the new body once it updates
```

A task with no task definition yet returns `422`.

### Task analysis

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/analysis"
```

Per-pilot behavioural metrics across one task's whole field (climbing, gliding,
decision-making, gaggle, race craft, day profile), ranked by their Spearman
correlation against GAP rank. Expensive to compute, so a cold report returns
`pending` and is scheduled — poll until it lands.

### Comp analysis

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/analysis"
```

The same metrics aggregated across every task of the competition, which is what
tells a metric that holds across days from one that just suited one day's
weather. A pure aggregation over the stored task analyses: tasks with no report
yet are scheduled and reported as `pending` rather than computed inline.

## Tracks, flights and pilot status

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp/:comp_id/task/:task_id/igc` | Every track submitted for the task |
| `GET` | `/api/comp/:comp_id/task/:task_id/my-track` | Whether **you** are on the roster, and when your active track for the task was uploaded. Signed in; about the caller only |
| `POST` | `/api/comp/:comp_id/task/:task_id/igc` | Upload **your own** track (gzipped IGC) |
| `POST` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id` | Upload on behalf of a pilot — **admin**, or open upload |
| `GET` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/download` | Download the stored track as raw IGC |
| `GET` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/kml` | The same track as a KML file, for Google Earth, with its climbs and glides, the task's cylinders, and the comp's waypoints and hazards |
| `PATCH` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id` | Set a penalty or bonus (points and/or a percentage, S7F §13.5) or its reason — **admin** |
| `PATCH` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/quality-override` | Overrule a track-quality verdict (FAI S7A §4.4.6) — **admin** |
| `DELETE` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id` | Delete the track, its file, its penalty and the earlier tracks it replaced — **admin** |
| `POST` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/restore` | Restore a withdrawn track, or with `{ version_id }` one that was replaced in the last 30 days (`earlier_tracks` in the list of tracks, for an admin) — **admin** |
| `POST` | `/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/move` | Move the track to the task of the day it was flown (`{ to_task_id }`) — **admin** |
| `POST` | `/api/comp/:comp_id/task/:task_id/igc/open-submit` | Anonymous submission, when the organiser has opened it. Names the pilot by an ID or address on the roster, or by the file's own logger once that logger has flown for them |
| `POST` | `/api/comp/restore-track/look` | The track on file and the ones it replaced, for the key in the link emailed to the pilot (`{ key }`). No sign-in |
| `POST` | `/api/comp/restore-track` | Put one of them back (`{ key, version_id }`). No sign-in |
| `GET` | `/api/comp/:comp_id/task/:task_id/manual-flight` | Manual (track-less) flight reports for the task |
| `GET` | `/api/comp/:comp_id/task/:task_id/manual-flight/:comp_pilot_id/history` | Every version of one pilot's report — nothing is deleted |
| `PUT` | `/api/comp/:comp_id/task/:task_id/manual-flight/:comp_pilot_id` | Record a manual flight — **admin**, or the pilot |
| `DELETE` | `/api/comp/:comp_id/task/:task_id/manual-flight/:comp_pilot_id` | Supersede it — **admin**, or the pilot |
| `POST` | `/api/comp/:comp_id/task/:task_id/manual-flight/:comp_pilot_id/restore/:manual_flight_id` | Reinstate an earlier version — **admin** |
| `GET` | `/api/comp/:comp_id/task/:task_id/pilot-status` | Who is absent, DNF or landed. Only DNF counts in launch validity |
| `PUT` | `/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id` | Set a pilot's status — **admin**, or the pilot |
| `PATCH` | `/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id` | Amend it — **admin**, or the pilot |
| `DELETE` | `/api/comp/:comp_id/task/:task_id/pilot-status/:comp_pilot_id` | Clear it — **admin**, or the pilot |

A manual flight and a pilot's status take the same two callers: an admin of
the competition, and the pilot the row is about, signed in to the account
linked to that registration. The pilot is refused once the task or the
competition has closed. Where the account is not confirmed to be theirs, they
are also refused, with `403 link_not_confirmed`, when somebody else has entered
a result or there is a track. Every change is
in the competition's public activity log.

### List tracks on a task

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/igc"
```

Returns one entry per submitted track (`comp_pilot_id`, `pilot_name`,
`pilot_class`, `uploaded_at`, `file_size`, any penalty, …).

## Pilots and registration

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp/:comp_id/pilot` | The comp roster |
| `POST` | `/api/comp/:comp_id/pilot` | Register one pilot — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/bulk` | Register many at once — **admin** |
| `GET` | `/api/comp/:comp_id/pilot/civl-rankings` | What the CIVL world ranking lists say about the stored roster: IDs by name, then scores by ID with those IDs filled in. Reads only — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/civl-rankings` | What the CIVL world ranking lists say about the rows sent in the body, by index into them. Reads only — **admin** |
| `GET` | `/api/comp/:comp_id/pilot/copy-sources` | Your other comps that have pilots, to copy a roster from — **admin** |
| `GET` | `/api/comp/:comp_id/pilot/copy` | What copying another comp's roster in would do (`?from=` its id); writes nothing — **admin** of both |
| `POST` | `/api/comp/:comp_id/pilot/copy` | Copy another comp's pilots in (`from_comp_id`). Adds only; a pilot already here is left out — **admin** of both |
| `PATCH` | `/api/comp/:comp_id/pilot/:comp_pilot_id` | Edit a roster entry — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/:comp_pilot_id/confirm-link` | Confirm that the GlideComp account linked to a roster entry is this pilot's (`{ linked_account }`, as the roster gives it) — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/:comp_pilot_id/unlink` | Unlink the GlideComp account from a roster entry (`{ linked_account }`), keeping the entry, its tracks and scores. It cannot link itself again — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/:comp_pilot_id/link` | Link the account that has the email address on the entry, after an unlink — **admin**. `409` when the entry is linked, no account has the address, or the account has another entry here |
| `GET` | `/api/comp/:comp_id/pilot/:comp_pilot_id/merge` | What merging this roster entry with another (`?with=` its id) would do: both entries, and what each has on each task. Writes nothing — **admin** |
| `POST` | `/api/comp/:comp_id/pilot/:comp_pilot_id/merge` | Merge another entry for the same pilot into this one, and remove it — **admin**. See [Merging two entries](#merging-two-entries) |
| `DELETE` | `/api/comp/:comp_id/pilot/:comp_pilot_id` | Remove a pilot — **admin** |
| `POST` | `/api/comp/:comp_id/registration/resolve` | Say which unclaimed roster entry you are, before uploading |
| `POST` | `/api/comp/:comp_id/logger/resolve` | Which pilot of this comp each logger last flew for (`logger_ids`, at most 25). Public and read-only: an answer is a proposal for a person to confirm — see [track-submission.md](track-submission.md#which-logger-is-this) |

A pilot's registration is **never guessed**. If a comp holds unclaimed roster
entries, an upload answers `409 identity_ambiguous` and you settle it with
`/registration/resolve` rather than having a second, empty entry created for you.

### Registered pilots

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/pilot"
```

Returns pilots registered in the comp. Personal contact fields (email, phone)
are redacted unless your key belongs to an admin of that competition. Each
pilot carries `track_count`, the number of tracks they have uploaded — the
tracks that removing them would delete.

For an admin, `link_state` says how sure the link to a GlideComp account is:
`confirmed`, `self` (the pilot registered themselves), `unconfirmed` (matched
by an ID, or chosen by whoever uploaded), `unlinked` (no link, and an admin
unlinked the account that has the address on the entry), or otherwise `null`.
`linked_email` is the account's address only where an admin entered the same
address on the entry.

### Merging two entries

For a pilot who is on the roster twice. `GET …/merge?with=` answers the plan:
`entries` (the two, in the order asked for), `tasks` (what each has, in the
same order, as `records`), `refusal` (why they cannot be merged, or `null`) and
`state`.

`POST …/merge` goes to the entry to **keep**:

```json
{
  "remove": "wxyz",
  "state": "<state from the plan>",
  "results": { "<task_id>": "<comp_pilot_id whose result counts>" }
}
```

`results` needs an answer for each task with `"clash": true`; without one the
reply is `400 choose_result`. It is `409 entries_changed` when either entry has
changed since the plan, and nothing is merged. The other refusals are
`different_accounts`, `account_unlinked` and `both_in_official_results`. What
moves, and what becomes of a result that is not chosen, is in
[track-submission.md](track-submission.md#one-pilot-two-entries).

### Editing the roster

`PATCH /pilot/:comp_pilot_id` changes only the fields you send. Send a field
as `null` to clear it.

`POST /pilot/bulk` takes `pilots` (rows to add or update; a row with a
`comp_pilot_id` updates that pilot) and `remove` (the `comp_pilot_id`s to
delete). Nothing else is deleted, so a pilot who registered while you were
editing stays on the roster. Leave `remove` out and the older contract
applies: `pilots` is the whole roster, and every pilot it does not mention is
deleted. Prefer `remove`, even when it is empty.

```json
{
  "pilots": [
    { "registered_pilot_name": "Jo Ridge", "pilot_class": "open" },
    { "comp_pilot_id": "k3Xa", "registered_pilot_name": "Sam Thermal", "pilot_class": "sport" }
  ],
  "remove": ["p9Qw"]
}
```

Editing a roster entry never undoes a pilot's own link to their GlideComp
account (open registration, or choosing their entry when they uploaded), or one
an admin confirmed. The exception is an email that a different account has:
the entry moves to that account. An ID that a different account has moves the
link only where the ID it replaces had made it.

## Waypoints and weather

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp/:comp_id/waypoints` | The comp's region waypoints |
| `PUT` | `/api/comp/:comp_id/waypoints` | Replace the waypoint file — **admin** |
| `GET` | `/api/comp/:comp_id/waypoints/:format` | The same set, converted |
| `GET` | `/api/comp/:comp_id/task/:task_id/waypoints/:format` | Just the waypoints one task uses |
| `GET` | `/api/comp/:comp_id/area-features` | The comp's hazards and areas of interest, as GeoJSON |
| `PUT` | `/api/comp/:comp_id/area-features` | Replace them; an empty set removes them — **admin** |
| `GET` | `/api/comp/:comp_id/area-features/:format` | The same set as a file (`kml`, `geojson`) |
| `GET` | `/api/comp/:comp_id/area-features/google-map` | A Google My Maps map's KML, by its `mid`, for the import page — **admin** |
| `PATCH` | `/api/comp/:comp_id/area-features/:feature_id` | Change one feature's `name` and `description` — **admin** |
| `POST` | `/api/comp/:comp_id/area-features/remove` | Remove the features with these `ids`: one, or a whole layer — **admin** |
| `GET` | `/api/comp/:comp_id/task/:task_id/weather` | Modelled weather for the route and date |
| `POST` | `/api/comp/:comp_id/task/:task_id/weather/refresh` | Re-fetch from the provider — **admin** |

Weather is a **prediction, never a record**: every answer names its provider and
says whether it is a forecast or a reanalysis.

### Task weather

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/weather"
```

The modelled weather for the task's route and date — winds, thermal top, and
whatever else the source carries — each answer stamped with the provider and
whether it is a record or a forecast. Answers are cached; a task nobody has
opened yet returns a `pending` marker rather than blocking on the provider, so
poll if you get one.

### Competition waypoints

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/waypoints"
```

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/waypoints/gpx"
```

The comp's region waypoints. The `:format` segment is one of `seeyou-cup`,
`gpx`, `compegps`, `ozi`, `fs-geo`, `fs-utm`, `kml`, `csv` — anything else is
`404`. Add `…/task/$TASK_ID/waypoints/:format` for just the waypoints one task
uses (that one also accepts `xctsk`).

### Hazards and areas of interest

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/area-features"
```

```bash
curl "https://glidecomp.com/api/comp/$COMP_ID/area-features/kml"
```

What the organisers have marked in the flying area: powerlines, paddocks not
to land in, places of interest. The first answer is
`{ features, source, updated_at }`, where `features` is a GeoJSON
`FeatureCollection` of points, lines and areas, each with a `name` and, where
its author gave them, a `description`, a `layer` and a `colour`. A comp with
none answers an empty collection. The `:format` segment is `kml` or
`geojson`. See [area-features.md](area-features.md).

## Discovery

| Method | Path | |
|---|---|---|
| `GET` | `/api/comp/search` | Full-text search over comps, tasks, turnpoints and pilots |
| `GET` | `/api/comp/lookup` | Name search returning ids — repairs a dead `/comp` URL |
| `GET` | `/api/comp/open-now` | Comps currently accepting track submissions |

Neither can reveal a hidden `test` comp to someone who could not already see it.

```bash
curl https://glidecomp.com/api/comp/search?q=corryong
```

```bash
curl https://glidecomp.com/api/comp/open-now
```

### Finding a comp, task or pilot by name

```bash
curl https://glidecomp.com/api/comp/lookup?comp_q=corryong
```

A capped name search over comps, tasks and pilots, returning ids and names.
It's what the "did you mean…" repair on a dead `/comp` URL runs on. Accepts
`comp_q`, `task_q` and `pilot_q`.

## Your account

| Method | Path | |
|---|---|---|
| `GET` | `/api/auth/me` | Who this key belongs to; `{"user":null}` if it is bad |
| `POST` | `/api/auth/set-name` | Change your display name. **Browser only:** `403` with a key |
| `POST` | `/api/auth/set-username` | Claim or change your public `/u/<username>`. **Browser only:** `403` with a key |
| `POST` | `/api/auth/delete-account` | Delete your account. **Browser only:** `403` with a key |
| `GET` | `/api/auth/preferences` | Units, timezone and display preferences |
| `PUT` | `/api/auth/preferences` | Update them |
| `GET` | `/api/auth/token` | **Always 404.** Better Auth's bearer-JWT endpoint, deliberately not served |
| `GET` | `/api/auth/connected-assistants` | The MCP clients (Claude, ChatGPT, …) you have let act as you, with the scopes you consented to. **Browser only:** `403` with a key or an access token |
| `DELETE` | `/api/auth/connected-assistants/:clientId` | Disconnect one: its consent goes and its refresh tokens are revoked, so its next request fails. **Browser only** |
| `POST` | `/api/auth/email-otp/send-verification-otp` | Email a sign-in code (`{"email", "type": "sign-in"}`). Limited per address as well as per client: past the limit it still answers `{"success":true}`, but no code is sent |
| `POST` | `/api/auth/sign-in/email-otp` | Exchange a code for a session (`{"email", "otp"}`). Ten wrong codes for one address in an hour, from anywhere, and that address gets `429` until the hour is up |
| `POST` | `/api/auth/oauth2/register` | Register an MCP client (RFC 7591, no sign-in needed). Bodies over 8 KiB and a `client_name` over 100 characters are refused (`400`), each client address may register 10 an hour, and while 1,000 clients registered in the last day still await anyone's consent, registration answers `429` |
| `POST` | `/api/auth/sign-in/social` | Start Google sign-in (`{"provider": "google", "callbackURL"}`). A callback URL that is not a web address or a path is a `400` |
| `ALL` | `/api/auth/*` | The rest of what Better Auth serves here, and nothing more: Google's callback (`/callback/:id`), the session (`/get-session`, `/sign-out`), API-key management (`/api-key/create`, `/api-key/list`, `/api-key/delete`; browser only, `403` with a key), the OAuth 2.1 provider MCP clients sign in through (`/oauth2/authorize`, `/oauth2/consent` and `/oauth2/continue`, browser only; `/oauth2/token`, `/oauth2/revoke`, `/oauth2/userinfo`, `/oauth2/public-client`, `/.well-known/openid-configuration` — see [the MCP plan](2026-10-24-mcp-oauth-plan.md)) and `/api/auth/jwks` (the public keys that verify the session cookie cache — see [auth.md](auth.md#cross-worker-auth-verification)). Any other path under `/api/auth/` is a 404 |
| `GET` | `/api/comp/pilot` | Your pilot profile (CIVL id, wing, nationality) |
| `PATCH` | `/api/comp/pilot` | Update it. Changing `name` renames the account too, so with a key that is a `403`; the other fields are fine |
| `GET` | `/api/comp/pilot/flights` | Every comp flight of yours, across competitions |

```bash
curl -H "x-api-key: $API_KEY" https://glidecomp.com/api/comp/pilot
```

## Personal track library

Your own tracks and tasks, outside any competition — what the analysis page
reads. All of it needs a key; the `/api/u/` routes are the public read side of
whatever you have chosen to share under your username.

| Method | Path | |
|---|---|---|
| `GET` | `/api/user/tracks` | List your stored tracks |
| `POST` | `/api/user/tracks` | Upload one |
| `GET` | `/api/user/tracks/:track_id` | Fetch one back |
| `DELETE` | `/api/user/tracks/:track_id` | Delete it |
| `GET` | `/api/user/tracks/:track_id/annotations` | Your drawn annotations on that track |
| `PUT` | `/api/user/tracks/:track_id/annotations/:stroke_id` | Add or replace one stroke |
| `DELETE` | `/api/user/tracks/:track_id/annotations/:stroke_id` | Delete one stroke |
| `DELETE` | `/api/user/tracks/:track_id/annotations` | Clear them all |
| `GET` | `/api/user/tasks` | List your stored tasks |
| `POST` | `/api/user/tasks` | Store one |
| `GET` | `/api/user/tasks/:task_code` | Fetch one back |
| `DELETE` | `/api/user/tasks/:task_code` | Delete it |
| `GET` | `/api/u/:username/track/:track_id` | Public: someone's shared track |
| `GET` | `/api/u/:username/track/:track_id/annotations` | Public: its annotations |
| `GET` | `/api/u/:username/task/:task_code` | Public: someone's shared task |

```bash
curl -H "x-api-key: $API_KEY" https://glidecomp.com/api/user/tracks
```

## Site endpoints

Served by Pages Functions rather than the API workers, so they sit at the site
root and not under `/api/`. They are meant to be opened in a browser or read by
a crawler, and they are a contract all the same.

| Method | Path | |
|---|---|---|
| `GET` | `/sitemap.xml` | Every public comp, its scores and its comp analysis |
| `GET` | `/civl-rankings.csv` | The CIVL monthly world ranking, as CSV |
| `GET` | `/home-tracks.svg` | The tracks on the home page's map, as an image. `?map=` is the picture they lie on, `?winner=` the `comp_pilot_id` whose track is picked out, and `?scheme=` is `light` or `dark` |
| `GET` | `/comp/:comp_id/scores.csv` | The scores page's downloadable twin |
| `GET` | `/comp/:comp_id/scores.pdf` | The results record: every class, team and task in one PDF, with the data attached as CSV and JSON |
| `GET` | `/comp/:comp_id/scores.zip` | The results record's attached data on its own, as a ZIP |
| `GET` | `/comp/:comp_id/waypoints.pdf` | The waypoints map: the comp's waypoints on one page to print, with a QR to the `.cup` file — see [waypoints-map.md](waypoints-map.md) |
| `GET` | `/api/civl-rankings.csv` | The same ranking data, under `/api/` |
| `POST` | `/mcp` | The MCP endpoint (Streamable HTTP) an organiser's own assistant reads GlideComp through. Needs an OAuth access token from the provider under `/api/auth/oauth2/*`, never an API key; a request without one gets `401` and a challenge pointing at the metadata below — see [mcp.md](mcp.md) |
| `GET` | `/mcp/server-card` | The MCP Server Card (SEP-2127): the endpoint's name, description and URL, and the protocol versions it speaks, so a client can find `/mcp` from the domain alone. Public, CORS-open, cached for an hour with an `ETag` |
| `GET` | `/.well-known/ai-catalog.json` | The site's AI Catalog (AI Catalog spec v0.9 RC, which MCP's server-card discovery names; `specVersion` stays "1.0" to match MCP's discovery doc): lists the server card above. Every content page links it as `rel="ai-catalog"`. A static file |
| `GET` | `/.well-known/ard.json` | The same listing for Agentic Resource Discovery (ARD v1.0), whose clients read both this path and `ai-catalog.json`; adds the `displayName`, description and representative queries ARD asks for. Carries the same `specVersion` and is served as the same type, `application/ai-catalog+json`. Every content page links it as `rel="ard"`. A static file |
| `GET` | `/llms.txt` | A plain-text guide to the site for language models, naming the MCP endpoint first. A static file |
| `GET` | `/.well-known/oauth-protected-resource/mcp` | RFC 9728 metadata for the MCP endpoint: its resource identifier and authorisation server |
| `GET` | `/.well-known/oauth-authorization-server/api/auth` | RFC 8414 metadata for that authorisation server (also at `/.well-known/oauth-authorization-server`, for clients that only look there) |
| `GET` | `/.well-known/openid-configuration/api/auth` | The same, as OpenID discovery |

### CIVL world rankings

```bash
curl https://glidecomp.com/civl-rankings.csv?slug=hang-gliding-class-1-xc
```

The FAI/CIVL monthly world ranking as imported by GlideComp, as CSV: latest
month only, all ten disciplines unless you narrow it with `?slug=`. Every row is
a copy of a public CIVL list. The site-root URL is the one to open in a browser;
`/api/civl-rankings.csv` serves the same bytes for a script already pointed at
the API:

```bash
curl https://glidecomp.com/api/civl-rankings.csv?slug=hang-gliding-class-1-xc
```

`/sitemap.xml`, `/comp/:comp_id/scores.csv`, `scores.pdf` and `scores.zip` have no worked example here
because Pages Functions do not run under `bun run dev`, which is the stack
`e2e/api-doc.spec.ts` executes these commands against — an example it could not
run would be an example nothing checks.

## Writing: submitting a track

Uploading a track requires a key. The request body is a **gzip-compressed IGC
file** sent as raw bytes: at most 1 MiB compressed, and at most 2 MiB once
decompressed. Uploads are rejected after a competition's close date.

Pilots can also submit without a key at all, from the website's `/submit` page —
see [track-submission.md](track-submission.md).

Upload **your own** track for a task:

```bash
gzip -c flight.igc | \
  curl -X POST \
    -H "x-api-key: $API_KEY" \
    --data-binary @- \
    "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/igc"
```

On success you get `201 Created` (or `200` if it replaced an existing track for
you) with the stored track's details. Submitting a track auto-registers you as a
pilot in that competition.

To upload **on behalf of a specific pilot**, append their `comp_pilot_id`:

```bash
gzip -c flight.igc | \
  curl -X POST \
    -H "x-api-key: $API_KEY" \
    --data-binary @- \
    "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/igc/$PILOT_ID"
```

This is allowed only if your key belongs to a comp admin, or to a registered
pilot when the comp has open track upload enabled — otherwise `403`. A pilot
may do it until the end of the second day after the task.

You can download any track back out (raw IGC) from a public comp:

```bash
curl -OJ "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/igc/$PILOT_ID/download"
```

Or as a KML file, which Google Earth opens. In folders, it holds:

- the flight at its altitude, cut into climbs and glides, each with its numbers
  (climb rate, height, L/D, speed) and the time it started;
- the same track on the ground, with the flight's own numbers;
- the task's turnpoint cylinders, on the ground;
- the comp's waypoints;
- the comp's hazards and areas of interest, in the layers they were drawn in.

Its numbers are metric and its times are in the comp's timezone. Only the
start of each climb and glide has a time, not every position.

```bash
curl -OJ "https://glidecomp.com/api/comp/$COMP_ID/task/$TASK_ID/igc/$PILOT_ID/kml"
```

## Administration, internal and development-only

Listed for completeness. None of these is part of what an API key is for: the
`/api/admin/` routes need a GlideComp **super-admin** (not a comp admin), the
`/internal/` routes are service-binding-only and are not routable from the
internet at all, and the development ones return `404` anywhere but a local dev
stack.

| Method | Path | |
|---|---|---|
| `GET` | `/api/admin/users` | The user list |
| `GET` | `/api/admin/cache/stats` | Cache occupancy |
| `DELETE` | `/api/admin/cache` | Drop cached scores and analyses |
| `POST` | `/api/admin/search/reindex` | Drain the search-index queue by hand |
| `POST` | `/api/admin/logger-ids/scan` | Run one pass of the logger-ID backfill now, and report how many tracks are still unread |
| `POST` | `/api/browser-errors` | **Browser.** Errors from visitors' browsers, sent by every page (the browser-errors worker). Public, rate-limited, from our own pages only. Logged with share keys and URL queries masked, never stored. Answers `204`, or `400`/`403`/`413`/`429` — see [observability.md](observability.md) |
| `POST` | `/api/reports` | **Browser.** The reports a browser writes itself: CSP and Permissions-Policy violations and crashes, from the Reporting API or CSP's `report-uri` (the browser-errors worker). Public, rate-limited; only reports about our own pages are logged — see [observability.md](observability.md) |
| `POST` | `/api/csp-report` | **Browser.** The old address of `/api/reports`, still used by tabs opened before the change, and read the same way |
| `GET` | `/api/comp/:comp_id/export` | **Organisers.** Every stored row of one competition, for another GlideComp instance to copy ([comp-transfer.md](comp-transfer.md)). An OAuth grant needs `comp:export`. No fixed format: rows follow the database on the day |
| `GET` | `/api/comp/:comp_id/export/tracks/:task_id` | **Organisers.** One task's tracklog files as one stream, for the same copy |
| `GET` | `/internal/cache/stats` | **Internal.** Worker-to-worker cache stats |
| `POST` | `/internal/cache/clear` | **Internal.** Worker-to-worker cache clear |
| `GET` | `/api/airscore` | AirScore import worker: service description |
| `GET` | `/api/airscore/task` | Fetch a task from an AirScore instance |
| `GET` | `/api/airscore/track` | Fetch a track from an AirScore instance |
| `POST` | `/api/auth/dev-login` | **Dev only.** Sign in without OAuth |
| `GET` | `/api/auth/dev-last-otp` | **Dev only.** Read back the last email OTP |

## Errors

Errors are JSON with an `error` message and a matching HTTP status:

| Status | Meaning |
|--------|---------|
| `400`  | Bad request — e.g. an unrecognisable object ID |
| `401`  | Not authenticated — missing or invalid API key on a protected endpoint |
| `403`  | Authenticated, but not allowed to do this |
| `404`  | Not found (also returned for test comps you can't see) |
| `422`  | Understood but unprocessable — e.g. scoring a task with no definition |
| `429`  | Rate limited — see `Retry-After` |
| `503`  | We couldn't check your credentials — the request was never authorized either way, so retrying is safe |

```json
{ "error": "Not authenticated" }
```
