# The waypoints map (`waypoints.pdf`)

One page that a pilot prints before the competition, to get to know the
area. `GET /comp/:comp_id/waypoints.pdf`, offered as **Area map (PDF)** in
the ⋯ menu of the waypoints page (`/comp/:id/waypoints`).

Code: `web/frontend/src/results-record/waypoints-map.ts`. Tests beside it.

## What is on the page

The comp's waypoints on a map that fills the whole page. The map is the
results record's base map (relief, water, rivers, canals, major roads and
towns; [results-record.md](results-record.md#the-base-map)). Three panels
sit over the map:

- **Top left: the title panel.**
  - The competition's name.
  - One line: the number of waypoints and the day the map was made
    ("as published on 6 Dec 2026"). Waypoints change, so a printed copy
    says how old it is.
  - The comp's notes, if it has any. This is `organiser_notes`, the field
    labelled "Notes for every pilot" in Settings → General, the same notes
    that the competition's page shows. Line breaks are kept. Past 24 lines,
    the panel prints "…".
  - How to submit a tracklog. The owner gave this wording (2026-12-06):
    *"Submit your tracklog at glidecomp.com after landing every task. This
    also lets everyone know you're safe."* It is `SUBMIT_LINE`. Do not
    change it without the owner.
- **Bottom right: a QR code** that downloads the waypoints as a SeeYou
  `.cup` file, from `/api/comp/:id/waypoints/seeyou-cup` (owner decision,
  2026-12-06: XCTrack, Flyskyhy, SeeYou Navigator and most flight apps open
  `.cup`). On screen, the QR is also a link.
- **Bottom left: the map's sources.** The base map's credit line, then each
  source's full notice (`mapSourceNotices()`). There is no panel when there
  is no base map.

## How the page is laid out

- **A4, portrait or landscape.** The code tries both, and keeps the one that
  draws the waypoints larger in the room the panels leave.
- **No waypoint is under a panel.** The waypoints are fitted into the room
  under the title panel, or beside it (whichever is larger), above the
  bottom panels. The map itself still runs to every edge of the page.
- **A small spread still shows an area.** The map is at least 8 km across,
  so one waypoint gets a map round it.
- **The same projection as the base map.** The map is drawn on the local
  east/north plane (`localEastNorth`) round the middle of the waypoints, not
  in Web Mercator. Each waypoint goes through the same `MapFrame` as the
  base map, so each cross sits on its place.

## Names

- **Towns come first.** A town's name takes precedence over a waypoint's
  name when they clash.
- **A waypoint within 1.5 km of a named town is that town.** Its cross is
  drawn, and the town's name names it.
- **A waypoint is known by its name.** The code is the fallback, as on the
  open-distance map. A name longer than 24 characters is cut with "…".
- Names are placed so they spread over the map: each next one is the
  waypoint furthest from the names already placed. A name that has no room
  is left out. The cross is always drawn.

## Hazards and areas of interest

The competition's hazards and areas of interest
([area-features.md](area-features.md)) are drawn on the map. Code:
`area-features-pdf.ts`.

- **Each vertex goes through the same projection as a waypoint**, so a
  powerline sits on the hill that it crosses.
- **An area** is an outline with a light wash of its colour. **A line** is
  1.4 pt on a white casing. **A point** is a dot with a white ring.
- **They are named before the waypoints are.** There are few of them, and a
  pilot was not going to learn of them another way. A hazard's name is in the
  regular face and a waypoint's is in bold. A hazard beside a town keeps its
  own name (a waypoint there takes the town's).
- **The title panel gets one more line** when the comp has a set: "In colour:
  hazards and areas of interest." It is `AREA_FEATURES_LINE`.
- **A feature wholly off the page is left out.** The page is fitted to the
  waypoints, not to the hazards. A long line that leaves the page is named at
  a vertex that is on it.
- **A layer the reader hid is left out.** The waypoints page's link to the
  PDF carries `?hide=<layer>` for each layer the reader hid there, and
  `serveWaypointsMap()` takes those layers off (`forThisReader()`). With
  every layer hidden, the title panel has no colour line.

## Print

- Every ink is a flat grey or black, and the base map's colours are pale.
  The page reads the same off a greyscale printer.
- The hazards and areas of interest are the exception (owner decision,
  2026-12-06): they are in the colours their author drew them in. They still read in greyscale, because
  each has an outline or a casing and a name. On a screen or a colour
  printer, the colour is what the organiser meant by it.
- Each cross is drawn over a slightly wider white cross, so that it stays
  clear on the relief.
- The panels sit 20 pt in from the edge of the page, clear of the margin
  that most printers cannot print.

## Who can get it

Everyone who can see the comp's waypoints. The comp and its waypoints are
fetched with the visitor's own cookie, so:

- A hidden (`test`) comp is a `404` for anyone who is not an admin and has
  no share link.
- For a reader who has the share link, the QR's URL carries the same share
  key (`compUrlId()`), so the QR does not download "not found".
- The response is `private, no-store` and `noindex`. A log line names the
  comp only through `redactShareKeys()`.
- The tile requests carry a tile address and nothing else, and a kept map
  is stored under a hash that names nothing.

## When something fails

- The comp or its waypoints fail to load (after retries): `503`. A map
  without the waypoints would be wrong, not smaller.
- The hazards and areas of interest fail to load (after retries): `503`
  also. A map that left the powerlines off would say that there are none.
- The comp has no waypoints: `404`. The ⋯ row shows only when the saved set
  has waypoints.
- The base map fails: the failure is logged and the map is white under the
  waypoints, as in the results record.
- **The headers go first; the file follows when it is built**, as for the
  results record ([results-record.md](results-record.md#how-it-is-built)).
  The comp and its waypoints are loaded before the answer, so the `404` and
  `503` above still hold. A build that fails after the `200` has gone
  breaks the stream, so the browser marks the download failed instead of
  keeping part of a file.

## Where the time goes

Measured on 2026-12-06 with Big K 2026 (66 waypoints, an A4 landscape page):

- **Reading tiles is most of it.** The page is 1684 × 1190 hillshade
  pixels, which takes 117 terrain tiles and about 12 vector tiles, each one
  R2 read. A Worker holds at most six connections at a time, so the reads
  go in about 22 rounds. Production took 12 to 16 s with warm tiles, and
  30 s when the terrain had to come from AWS first (requests made from
  Chicago).
- **The computing is under a second.** It was about 1.6 s in a development
  container, and is now about 0.65 s: the hillshade finds each row's and column's
  place in the tiles once instead of per pixel, and the runtime inflates
  the tiles (`DecompressionStream`). The output is unchanged, pixel for
  pixel.
- **The fonts and the base map's source load side by side**, not one after
  the other.
- **A finished base map is kept in R2** (`maps/`,
  [results-record.md](results-record.md#the-bucket)). The first download of
  a comp's map still reads every tile. The next one, by anyone, reads the
  kept map: one read of about 0.6 MB instead of about 130. Notes that change
  the title panel's height move the map on the page, so they make a new map.

The number of tiles follows from the terrain zoom: the coarsest whose pixels
are no larger than the hillshade's (half a point). One zoom coarser needs a
quarter of the tiles (35 for Big K), but softens the relief in hilly country.
That is a choice for the owner, not made here.

## Serving

The Pages Function (`functions/comp/[[path]].ts`) and the Vite dev mirror
(`resultsRecordDev` in `vite.config.ts`) both call `serveWaypointsMap()`,
so dev and production serve the same bytes. In dev, set
`RESULTS_RECORD_BASE_MAP_PMTILES` to get a base map, as for the results
record.
