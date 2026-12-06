# Hazards and areas of interest

A competition can hold a set of hazards and areas of interest: a powerline
down the front of a hill, a paddock not to land in, a pub. Pilots see them on
the waypoints page (`/comp/:id/waypoints`), in a list above the waypoints
and on the same map.

The organiser does not draw them in GlideComp. They draw them on a
[Google My Maps](https://www.google.com/mymaps) map, as clubs already do,
and GlideComp takes a copy.

## Why it is built this way

- **No format for this exists that every flight instrument reads.** OpenAir
  holds closed areas only. CUP, GPX and `.wpt` hold points only. No
  instrument loads a line (a powerline) from a file a person can make. So a
  hazard set cannot be "a file the pilot loads", as the waypoints are.
- **The people who know the hazards already keep them on a map.** The
  Corryong Cup's organisers publish a Google My Maps map of powerlines and
  paddocks. A second place to draw the same things would go out of date.
- **To tell the pilots matters more than to load an instrument** (owner
  decision, 2026-12-06). The waypoints page does that. A download for an
  instrument can come later.

## The data

One row for each competition in `comp_area_features` (migration 0043), as
the waypoints have in `comp_waypoints`:

| Column | What it holds |
|---|---|
| `features` | A GeoJSON `FeatureCollection` ([RFC 7946](https://www.rfc-editor.org/rfc/rfc7946)) of `Point`, `LineString` and `Polygon` features |
| `source` | Where the set came from: `{ kind: "google-my-maps", mid, name, layers }` or `{ kind: "file", name, layers }` |
| `updated_at` | When it was imported |

Each feature has an `id` (`f1`, `f2`, …) and these properties:

| Property | What it holds |
|---|---|
| `name` | The name its author gave it. At most 128 characters |
| `description` | Its description, as text. HTML is removed. At most 1000 characters |
| `layer` | The layer (KML `Folder`) it was in |
| `colour` | Its colour on the author's map, as `#rrggbb` |

Types and functions are in `web/engine/src/area-features.ts`. The module is
not in the scoring closure, because a hazard never changes a score.

### No feature is classified

GlideComp does not decide which feature is a hazard and which is a pub. A
feature keeps the name, the layer and the colour its author gave it, and the
page shows those. A wrong guess from a name ("Powerline Cafe") would put a
warning on a cafe, or take one off a powerline. Names may propose, never
dispose, as with pilots.

### No altitude is stored

A feature's position is its latitude and longitude. Its height is the ground
under it.

- The map has terrain (`map.setTerrain`), and each layer is drawn on the
  terrain. A powerline from the top of Mt Elliot to the plain is drawn down
  the face of the hill.
- Google My Maps writes 0 for the altitude of each vertex, so there is no
  altitude to keep.
- The height of a cable above the ground between two poles is not known, and
  is not shown.

### Size limits

| Limit | Value | Constant |
|---|---|---|
| Features in a set | 1000 | `MAX_AREA_FEATURES` |
| Vertices in a set | 20,000 | `MAX_AREA_VERTICES` |
| A KML document | 20 MB | `MAX_KML_BYTES` |
| A map fetched from Google | 8 MB | in `routes/area-features.ts` |

A club's map can hold a layer that is much larger than these limits. The
Corryong map has two layers of council boundaries with 46,000 vertices.
`prepareAreaFeatures()` handles this in two steps:

1. The organiser chooses which layers to import.
2. If the chosen layers still do not fit, it simplifies each outline of more
   than 200 vertices (Douglas-Peucker). It tries 2, 5, 10, 20, 50 and 100 m
   and uses the first tolerance that fits. An outline of 200 vertices or
   fewer is never changed, so a paddock drawn by hand stays as drawn.

The import page says when it simplified, and by how much. A set that does
not fit at 100 m is refused under the Layers field.

## Import

`/comp/:id/waypoints/hazards`, for organisers, from **Import hazards** in the
⋯ menu of the waypoints page. Page: `pages/CompHazardsImportPage.tsx`. Form:
`comp/AreaFeaturesImport.tsx`. The page has two steps on one URL.

### Step 1: where the map is

- **A Google My Maps link.** The organiser pastes the link and presses
  **Load**.
  - `googleMyMapsId()` reads the map's id (`mid`) from the link. It accepts
    `google.com` and a country's Google host, and only a `/maps/d/` path.
  - The browser cannot fetch the map (no CORS), so the server does:
    `GET /api/comp/:comp_id/area-features/google-map?mid=…`, for organisers
    only.
  - **The server never fetches a URL a person gave it.** It builds the
    address from the `mid` alone
    (`https://www.google.com/maps/d/kml?mid=…&forcekml=1`), and it does not
    follow a redirect. A private map answers with a redirect to a sign-in
    page, and the route refuses it under the link field.
- **A KML or KMZ file.** For a map made with Google Earth or another tool.
  - `readKmz()` reads a KMZ in the browser. It needs no library.
  - The file that Google My Maps itself downloads as "KMZ" does not hold the
    map. It holds a pointer (`NetworkLink`) to the map. The page follows a
    pointer to a Google My Maps map, and the source is then that map, not
    the file.

### Step 2: which layers

Each layer is a tick box that says what is in it ("8 points, 1 line,
8 areas"). **Import** sends the features of the ticked layers.

- An import replaces the whole set. There is no merge.
- When the map is the one that was imported last time, the layers that were
  chosen then are ticked. Otherwise all layers are ticked.
- `PUT /api/comp/:comp_id/area-features` runs `prepareAreaFeatures()` again.
  The server does not trust the browser's count.

### The copy is not kept up to date

GlideComp holds a copy of the map as it was at the time of the import. A
change to the Google map does not show in GlideComp until an organiser
imports again. The import page says so, and puts the last link in the field
to make the next import short.

This is deliberate. A scheduled fetch would change what pilots see with no
person to look at it, and with no line in the audit log.

**Remove hazards**, on the same page, deletes the set. It asks first.

## What a reader sees

On the waypoints page (`pages/CompWaypoints.tsx`), for every reader:

- **A list above the waypoints** (`comp/AreaFeatureList.tsx`), with a line
  that names the source. For a Google map, the name is a link to the map.
  Each row shows the feature's shape in its colour, its name, its layer and
  its description.
- **One filter for both lists.** The filter field searches the hazards'
  names, layers and descriptions (`areaFeatureMatches()`), and the count
  ("2 of 49 match") counts both.
- **The same map.** See
  [mapbox-interactions-spec.md](mapbox-interactions-spec.md#hazards-and-areas-of-interest).
  A row of the list moves the map to its feature. A tap on a feature opens
  its name and description.
- **Hazards (KML)** in the ⋯ menu downloads the set.

The page is server-rendered, and the list is in the HTML
(`loadCompWaypoints()` in `loaders.ts`).

**A set that did not load is an error, not an empty list.** "There are no
hazards here" is a statement that a pilot acts on. `useAreaFeatures()`
fetches through `fetchWithRetry` and shows an error if no answer came
(issue #481).

## The printed map

`waypoints.pdf` draws the set on the map, in colour, and names each feature.
See [waypoints-map.md](waypoints-map.md#hazards-and-areas-of-interest).

## Downloads

`GET /api/comp/:comp_id/area-features/:format`, public like the waypoints:

| Format | What it is |
|---|---|
| `kml` | One `Folder` for each layer. Google Earth, Google My Maps and most map apps open it |
| `geojson` | The set, with [simplestyle](https://github.com/mapbox/simplestyle-spec) colour properties |

There is no download for a flight instrument yet. OpenAir is the format to
add for the areas (XCTrack, Flyskyhy and XCSoar read it), and a waypoint
file for the points. No instrument reads lines from a file.

## Rules

- **Each change is in the audit log.** The route calls `audit()` with a
  sentence that names the count and the source: `Added hazards and areas of
  interest (29 features) from the Google map "…"`.
- **The set is not a scoring input.** It takes no
  `bumpAndRevalidateScores()`, as team names do not.
- **A hidden competition's set is hidden.** Each read route goes through
  `loadVisibleComp()`, and so through `hiddenFromViewer()`.
- **The set is not in the search index**, and an assistant cannot read or
  change it: no route here is in `MCP_ROUTES`.
- **The set goes where the waypoints go.** A copy of a competition takes it
  when it takes the waypoints ([comp-copy.md](comp-copy.md)), and a
  competition brought into local dev brings it
  ([comp-transfer.md](comp-transfer.md)).

## Tests

| What | Where |
|---|---|
| The KML parser, the limits, the simplifier, the KMZ reader, the exports | `web/engine/tests/area-features.test.ts` |
| The routes, the audit lines, the Google door, a hidden competition | `web/workers/competition-api/test/area-features.test.ts` |
| The printed map | `web/frontend/src/results-record/waypoints-map.test.ts` |
| The import page and the waypoints page, on a desktop and a phone | `e2e/comp-hazards.spec.ts` |
