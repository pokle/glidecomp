# The results record (`/comp/:id/scores.pdf`)

A competition's scores as one PDF, for an organiser (or anyone) to keep. It is
the paper copy of a competition, and it replaces printing the scores page,
which is no longer a print target. Its data also comes on its own as a ZIP
(`/comp/:id/scores.zip`).

## Why it exists

GlideComp re-scores every competition whenever the scoring engine changes
([scoring-version.md](scoring-version.md)). The scores online are always the
current engine's reading of the competition. They are never a frozen copy. An
organiser who needs the scores as they stood keeps this file. That covers their
own archive, a protest, or a report to a federation.

**Nothing is stored on our side.** The file is the record. Every page says when
it was made, and the cover names the scoring engine generation and the rules
edition. An organiser can download a new record at any time, every day if they
want to. Each file has the date in its name, so a new download does not
overwrite an old one.

Printing the scores page did not work as a record: each change to the site
could break the printed page, and nobody checked; and the page's tabs (one per
class, Top 3, Teams, Scores by task) had to be printed one at a time. A
document laid out in code cannot change when the site's CSS changes.

## Who can get it

**Everyone who can see the scores page** (owner decision, 2026-10-31). The
files say nothing the page does not, and the items sit inside the page's
**Download** menu, so they add no clutter.

- The scores page's **Download** menu offers "Results record (PDF)" and
  "Results data (ZIP)" to every reader.
- The comp page's **wrap-up card** prompts the comp's admins after the close
  date (see below). It stays admin-only: it is the scorer's to-do, not a link.

A hidden `test` comp is still a `404` for anyone who cannot see it. The data
is fetched with the visitor's own cookie, so the comp lookup decides that, as
it does on the page.

## What is in it

A4 landscape. Landscape is needed because a standings table gets one column per
task. The record contains, in this order:

1. **Cover.** What the competition is, when this file was made, when the
   scores were computed, the scoring engine generation and rules edition, the
   series method (total or FTV), a contents list with page numbers, and the
   list of attached files.
2. **Standings**, one section per class. Task columns are labelled `T1`, `T2`
   and so on, in the competition's task order, with a legend. FTV marks are
   text so that text extraction keeps them: `[812.4]` is a discarded task and
   `812.4*` is a task that counted in part. If there are more tasks than fit
   across the page, the table splits into bands.
3. **Teams**, if the competition has any.
4. **One section per task:**
   - the route: task type, gates, launch window, deadline, optimised distance,
     the task page's own route diagram (`task-diagram-pdf.ts`, drawn from the
     same `buildTaskDiagram` layout and `md` preset, but white with a hairline
     edge, not the page's tinted pane, because it is printed), a scannable QR
     code, and the turnpoint table with optimised legs
   - the QR is the same XCTrack `XCTSK:` payload as the task page's "QR code":
     the whole task, with its start, gates, goal and deadline. Some apps load
     only the turnpoints and radii from it, so the caption says to check the
     start and goal, which are in the summary above it. Scan it to reuse a
     past route. A route too long for one QR (`XCTSK_QR_MAX_BYTES`) gets none,
     as on the task page
   - **an open-distance comp's tasks are different.** The route is one
     take-off cylinder, so the route diagram shows only a ring and a name,
     and the QR loads only that cylinder. Neither tells the reader anything.
     So the section draws a map instead, the width of the page
     (`open-distance-diagram-pdf.ts`; see
     [open-distance-diagram.md](open-distance-diagram.md#in-the-results-record)):
     the task page's open-distance diagram (the comp's waypoints and rings of
     equal score), every pilot's tracklog, and every pilot's name and
     distance. Each ring's distance is lettered beside the field, so a reader
     can follow the ring from a pilot's dot to it. There is no QR. The summary
     above the map gives the task type, the launch window and a stop, and no
     start, goal or optimised distance. The attached `.xctsk` still has the
     take-off.
   - the organiser's weather notes
   - for each class: the validity arithmetic with its inputs, the available
     points, the GAP parameters, the full results table, and a **Notes** list
     that names every penalty, withheld track and early start with its reason

Bookmarks follow the same sections. Pilot scores link to their report cards.
The links are clickable in a viewer and plain text on paper.

## The attachments

The printed tables are rounded for reading. Reading numbers back out of a PDF's
text is not reliable: columns interleave, rows split across pages, and long
names wrap. So the PDF also carries the exact data as **attached files**:

| File | Holds |
|---|---|
| `scores.csv` | The scores page's CSV (`src/scores-csv.ts`), unchanged |
| `task-results.csv` | Every pilot on every task with every score component, at 3 decimal places. `practice` is `yes` for a practice day, whose points are in no total |
| `task-validity.csv` | One row per task and class: validity, its inputs, the available points, the engine generation |
| `audit-log.csv` | The public change log (up to 10,000 entries) |
| `competition.json` | Data that is not a table: competition settings, and the resolved GAP parameters, leading clock and stopped-task outcome for each task and class |
| `route-NN-<task>.xctsk` | Each task's route as an XCTrack task file |
| `README.txt` | What each file holds |

Tabular data is CSV because every spreadsheet can open it. Everything else is
JSON, or a format the sport already reads.

**Not every viewer can reach them.** Adobe Acrobat Reader and Firefox list a
PDF's attachments; macOS Preview and Chrome do not. So the same files are
also served on their own as a ZIP, `/comp/:id/scores.zip` ("Results data
(ZIP)" in the Download menu), in one folder named like the PDF. The cover
says both of these things, because "open your viewer's attachments panel"
sent a Preview user looking for a panel that does not exist.

**A practice day is in the record and in no total.** It has its own pages,
marked "Practice day" and "These points do not count towards the
competition.", because the record says what happened. The cover gives the
number of them. The overall and team tables leave them out, as the scores page
does ([track-submission.md](track-submission.md#a-practice-day)).

**A cancelled task is in the record with no scores.** Its page is marked
"Cancelled" and says it is not scored and does not count. The cover gives the
number of them, and `competition.json` has `cancelled` on each task
([track-submission.md](track-submission.md#a-cancelled-task)).

**A provisional or official mark is above the task's results**, with the time
of issue and the time complaints close. Where official scores have changed
since, a notice says so. `competition.json` has the mark as `scores_mark`
([scores-mark.md](scores-mark.md)).

**The tracks are not in it.** CIVL asks for each task's IGC files, in a ZIP,
with its results (FAI Sporting Code Common Section 7 §7.3.9). An organiser
saves them one task at a time: "Tracks (ZIP)" in the task page's ⋯ menu
(`comp/tracks-zip.ts`, `comp/use-tracks-zip.ts`). The browser makes that file,
because a full field's tracks are more than a Worker can hold. It has the
tracks the scores came from, each named for its pilot: a track set aside by a
status or a manual flight, or withheld for its data quality, is left out. If
one track cannot be downloaded, no file is saved.

**There is no fixed format** (owner decision, 2026-10-31). Field names follow
the API on the day the file was made, and they can change between exports. The
README says this. A schema that we promise to keep forever is the storage cost
that the record exists to avoid.

## The wrap-up card

After the close date, the comp page shows its admins a card with the same
layout as the setup guide (`comp/CompWrapUp.tsx`). The card has two steps:
"Submissions closed" (already done) and "Download the results record". The
close date means the end of that day in the competition's time zone.

Each browser remembers the download for each competition in localStorage.
Another admin, or another device, still sees the prompt. This is intentional:
a second copy does no harm, and a record that nobody kept is the failure this
card prevents. After the download, the card stays (with the step checked) for
the rest of the visit, so the link does not disappear from under the reader's
focus. It is gone on the next visit. **Hide** dismisses the card for good.

## The base map

Under each task's map (the open-distance map, and the route diagram of a race
task) the record can draw a light base map, so a reader of the paper copy can
find their way round it. It is drawn when the Pages Function has the
`BASE_MAP` bucket bound, as production does; unbound (as in local dev, unless
the URL below is set), the maps are white.

**What it draws** (`web/base-map`, and `src/results-record/base-map.ts` for
the PDF):

- **Relief**: a hillshade, lit from the north-west, at 2 px a point. Flat
  ground prints as paper.
- **Water, rivers and canals**, **major roads** (motorway, trunk, primary,
  secondary), and **towns** (cities, towns and villages): PDF vectors.
- **A credit** in small print under each map, and every source's full notice
  on the cover under "Map sources". A regional terrain notice is listed only
  when a task flew within reach of that region (`mapSourceNotices()`).

**What gives way to what.** Pilots' names first, then ring distances, then
towns, then waypoint names. A waypoint's name gives way to a town's when the
two clash, and on an open-distance map also when the waypoint is within
1.5 km of a named town: it is that town (owner decision, 2026-12-06). On a
route diagram a turnpoint's name gives way only on a real clash, because the
turnpoint table beside it names every turnpoint.

**Not Mapbox.** Mapbox's Product Terms count a PDF as printed media and allow
none without bought print rights (§1.7), and forbid storing what its APIs
return (§1.9). The base map is open data:

| Layer | Source | Where it is read from |
|---|---|---|
| Relief | Terrain Tiles, AWS Open Data registry (terrarium PNG) | `terrain/{z}/{x}/{y}.png` in the bucket, a read-through cache |
| Water, roads, towns | OpenStreetMap, as a Protomaps PMTiles extract | `osm/<build>-z12.pmtiles` in the bucket, named by `osm/current.json` |

**Nothing is pasted as a Web Mercator picture.** Both sources are tiled in Web
Mercator; the maps are drawn on a local east/north plane. Each hillshade pixel
is computed at its place on that plane, and each vector point goes through the
same projection as a waypoint's cross, so they line up at any field size.

**The requests carry a tile address and nothing else**: no comp id, no task,
no share key, hidden comps included. A kept map (`maps/`, below) is stored
under a hash, which names nothing either.

### The bucket

`glidecomp-basemap`, bound to the Pages project as `BASE_MAP`
(`wrangler.toml`). It is separate from the `glidecomp` bucket so the Pages
Function never holds a binding to the tracks.

- `osm/`: the OpenStreetMap extract for Australia and New Zealand, to zoom 12
  (345 MB). The monthly workflow `.github/workflows/base-map.yml` copies a
  Protomaps build, uploads it under its own name, and only then rewrites
  `osm/current.json`, so a record being made reads a whole file. The previous
  extract is kept; older ones are deleted. A comp flown outside the region
  gets relief but no water, roads or towns.
- `terrain/`: a read-through cache. A tile is fetched from the AWS registry
  on a miss and written back, and a 30-day lifecycle rule deletes it. Tasks
  flown from the same site share tiles, and a record reads each tile from the
  bucket once.
- `comp-maps/`: the pictures behind the pre-rendered map
  ([comp-map.md](comp-map.md)). No lifecycle rule: competition-api deletes
  the ones no competition uses.
- `maps/`: finished base maps, one object per map (`r2MapStore`). A
  page-wide map is about 130 tile reads, and a Worker reads six at a time, so
  the first time a map is made it takes seconds. It is then kept, and the
  same map again is one read. A 30-day lifecycle rule deletes each one.
  - **The key is a hash of everything that decides the map** (`baseMapKey`):
    the frame (where the map is on the earth and on the page), the hillshade
    options, the zoom limits, the extract's name and `BASE_MAP_REV`. A new
    extract, a moved waypoint or longer notes on the waypoints map make a new
    key. The key names no comp, task or share key.
  - **A change to what a map is made of bumps `BASE_MAP_REV`** in
    `web/base-map/src/tiles.ts`, or old maps are served until they expire. A test in
    `base-map.test.ts` holds a fingerprint of a map made from fixed tiles and
    fails when the output moves.
  - Only a whole map is kept: a tile that fails fails the map. A
    store that fails, or an object that does not decode, is a miss, and the
    map is made from its tiles.

Setting it up, once:

```bash
npx wrangler r2 bucket create glidecomp-basemap
npx wrangler r2 bucket lifecycle add glidecomp-basemap terrain-30-days terrain/ --expire-days 30
npx wrangler r2 bucket lifecycle add glidecomp-basemap maps-30-days maps/ --expire-days 30
```

The `maps/` rule was added with the store (2026-12-06). Until it is set, kept
maps are not deleted; they still work.

Then run the **Base map** workflow once. (Done 2026-12-06; the binding is on
in `wrangler.toml`.) The workflow writes with the S3 keys of an R2 API token
that has Object Read & Write on this bucket alone, kept in the Actions secrets
as `R2_BASEMAP_ACCESS_KEY_ID` and `R2_BASEMAP_SECRET_ACCESS_KEY`. Without them,
or when they do not reach the bucket, its first step fails and says so.

In development, the Vite mirror reads the OSM layers straight from a PMTiles
URL and the terrain uncached:
`RESULTS_RECORD_BASE_MAP_PMTILES=https://build.protomaps.com/<YYYYMMDD>.pmtiles bun run dev`.

**It is under the waypoints map too** (`waypoints.pdf`,
[waypoints-map.md](waypoints-map.md)), with the same rules: towns before
waypoint names, and the same credit and notices.

**When it fails.** For now the base map is decoration: a failure is logged and
the map is drawn white. The map's own data still fails the export.

## How it is built

```
src/results-record/serve.ts           the handler: load, respond, build the PDF or ZIP into the body
src/results-record/build.ts           what goes on which page
src/results-record/pdf-writer.ts      pages, wrapped text, tables, links, bookmarks, QR (pdf-lib)
src/results-record/task-diagram-pdf.ts  the task page's route diagram, drawn with pdf-lib
src/results-record/open-distance-diagram-pdf.ts  an open-distance task's map, drawn with pdf-lib
web/base-map                          the base map: tiles, relief, water, roads, towns
src/results-record/base-map.ts        the base map drawn into a PDF, under both
engine src/track-traces.ts            every pilot's tracklog for that map, from the 3D replay bundle
src/results-record/flight-labels.ts   where each pilot's name goes on that map
src/results-record/attachments.ts     the CSV / JSON / .xctsk files
src/results-record/zip.ts             the same files as a ZIP (fflate)
src/react/loaders.ts               loadResultsRecord()
```

- **One handler, two callers.** In production, `functions/comp/[[path]].ts`
  calls it beside `scores.csv`. In dev, a Vite middleware (`resultsRecordDev`
  in `vite.config.ts`) loads it through `ssrLoadModule`, because the config
  bundle cannot load the engine's raw TypeScript.
- **Nothing is partial.** The loader sends every request through
  `fetchWithRetry`. If a task's scores still fail after the retries, the whole
  export fails with a `503`. It does not produce a record that silently lacks a
  day (issue #481). The same goes for an open-distance task's tracklogs, which
  only the PDF asks for: a `404` is an answer (the task has no track to draw),
  and anything else that is still failing after the retries fails the export.
- **The headers go first; the file follows when it is built.** A large comp's
  PDF takes 10 to 15 seconds to build (Big K 2026, with a base map under every
  task map). The browser shows nothing until a response arrives, so the
  handler does not wait for the file:
  1. It loads the data before it answers. A comp that is not there is still a
     `404`, and a load that fails is still a `503` with its message.
  2. Then it returns the `200` with the download headers at once. The body is
     a stream, and the file is built when the runtime reads it. The browser's
     download indicator appears immediately.
  3. If the build fails after that, the stream is errored, so the browser
     marks the download failed. It is never closed normally with part of a
     file.

  The ZIP takes the same path, for consistency, though it is quick. The dev
  mirror sends the headers, then writes the stream as it arrives.
- **The engine generation comes from the stored row.** The task score
  endpoint's `engine_generation` is read from the stored `task_scores` row, so
  a stale body names the engine that computed it.

### Fonts

The record embeds **Noto Sans** (OFL-1.1), cut down to Latin, Greek, Cyrillic,
Vietnamese and common symbols, at about 200 KB per weight
(`web/frontend/public/fonts/results-record/`). The Function reads the font files
through the `ASSETS` binding, so they are not part of the Function bundle. To
rebuild them, run `web/scripts/subset-results-record-fonts.py`.

- **The PDF base-14 fonts cannot print "Łukasz" or "Beneš".** A record that
  misspells a pilot's name is a wrong record.
- **A character the font cannot draw prints as `?`.** For example, CJK names
  print as `?`. The attached CSVs keep every name exactly.
- **The fonts are embedded whole, not subset by pdf-lib.** pdf-lib's fontkit
  subsetter draws the wrong glyphs for Noto Sans: the text extracts correctly
  but renders as gibberish. That is why the files are cut down ahead of time
  instead.
- **Text is encoded one glyph per code point.** It does not go through
  pdf-lib's per-string layout (`glyphTable` in `pdf-writer.ts`). Measuring with
  per-string layout cost 6.7 s of CPU for a 120-pilot, 14-task test
  competition; it now takes about 1.5 s, mostly `save()`. None of the embedded
  scripts needs shaping, and measuring and drawing now use the same numbers.
- **Ligatures are removed from the fonts.** Extracted text is the letters as
  typed.

## Known gaps

- **The PDF is not tagged** (no PDF/UA structure), because pdf-lib cannot write
  tags. A screen reader reads it as plain text. The attached CSVs are the
  accessible exact copy, in the same way the site's tables back up its charts.
- **The Top 3 view is not included.** It is a cut of the standings, which come
  first in the record.
