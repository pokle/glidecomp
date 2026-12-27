# Waypoint altitudes

What a waypoint's altitude means, what unit each file format states it in, and
how the waypoints editor finds a wrong one.

## Zero is not missing

A waypoint altitude has exactly two states: **known** (any number, including 0)
and **absent** (the file said nothing). `WaypointFileRecord.altitude` is
therefore optional, and 0 never stands in for "unknown" anywhere: not in the
parsers, not in the waypoints editor, not in the route editor.

When the two were collapsed into `0`, a waypoint genuinely at sea level could
not be left alone (the fill-blanks action kept offering to fill it, and filling
it wrote 0 again), a file with no elevation column looked the same as a file
full of beaches, and two editors disagreed about whether a `0` was a value or a
blank.

- **Parsers** leave `altitude` undefined when the field is absent, blank,
  unparseable, or the format's own "unknown" sentinel. They return `0` only
  when the file really says zero.
- **Exporters** use each format's way of saying nothing where one exists:
  OziExplorer's `-777`, an empty `elev` column in SeeYou `.cup` and in our CSV,
  an omitted `<ele>` in GPX. The formats whose elevation is *positional* (FS
  `$FormatGEO` and `$FormatUTM`, where the long name follows the number, and
  KML, where it is the third value of a coordinate triple) cannot express it,
  so they write `0`; so does the packed `z` string in an XCTrack waypoint QR.
- **The editor** shows an empty altitude field for absent and `0` for zero, and
  says so: "Leave it empty if the altitude is unknown. Zero means sea level."
  A list row prints "no altitude" rather than a `0` it does not have.
- **A zero that is wrong** (a `0` under a 1500 m launch) is a *wrong
  altitude*, not a missing one. Nothing silently overwrites it; "Check
  altitudes" reports it as a 1500 m disagreement.

## Units, per format

Every `WaypointFileRecord.altitude` is metres. Most formats state metres too,
but not all:

| Format | Elevation field | Unit |
|---|---|---|
| OziExplorer `.wpt` | field 14 (0-indexed) | **feet**, `-777` = unknown |
| CompeGPS / Garmin PCX5 `.wpt` | first number after the coordinates | metres |
| SeeYou `.cup` | `elev` column | metres, or feet with an explicit `ft` suffix |
| FS `$FormatGEO` / `$FormatUTM` | the column before the long name | metres |
| GPX | `<ele>` | metres |
| KML | third value of `<coordinates>` | metres |
| CSV (ours) | `altitude` / `elev` | metres |

Reading OziExplorer's field 14 as metres inflated every imported altitude by
3.28. The bundled HG Worlds 2026 set proves the unit, because the organiser
published the same points in four formats
(`web/samples/reference/hg-worlds-2026/waypoints/`):

| Waypoint | FS `$FormatGEO` | CompeGPS | OziExplorer |
|---|---|---|---|
| `A01` BORDANO LANDING | 225 | 225.000000 | 738 (= 224.9 m) |
| `A06` ENEMONZO LANDING | 373 | — | 1224 (= 373.1 m) |
| `A11` SAURIS LANDING | 1392 | 1392.000000 | 4567 (= 1392.0 m) |

`LIENZ LANDING` reads 2234 in the OziExplorer file, which is 681 m; Lienz sits
at about 673 m. The cross-format agreement test in
`web/engine/tests/waypoint-files.test.ts` holds this down: the same point must
decode to the same altitude, as it must to the same coordinates, whichever
file the organiser uploads.

The two bundled sample comps (Corryong, Unungra) are the CompeGPS/PCX5 dialect
and state metres, so no seeded comp's altitudes changed.

## Finding a wrong altitude: "Check altitudes"

`/comp/:id/waypoints` has **one** altitude action: `Check altitudes`. It reads
the terrain under every waypoint and opens a review. It changes nothing on its
own, and it reports nothing until it is pressed.

It replaced "Fill altitudes from map", which answered blanks without asking,
and a status line that said whether any blanks were left. The check does the
fill's job better because it shows what it would write before writing it, and
the status line answered a question nobody had asked yet. One way to do a
thing.

The review is **two pages** (`pages/CompAltitudeReviewPage.tsx`, content in
`comp/AltitudeReview.tsx`): the list of what the check found at
`/comp/:id/waypoints/altitudes`, and one waypoint of it at `/altitudes/:n`.
They are pages under the overlays rule
([interaction guide 2.1](interaction-guide.md#21-a-screen-is-a-page), #811).

### What the review shows

**A list view**, narrowed to the rows with something to decide. Each row states
both altitudes, labelled, and their difference:

```
Point_Addis_Hill
file 6660 m  →  map 80 m      +6580 m
Not your file: an old terrain-read fault
                              [ Use 80 m ]
```

Both numbers are on the row so that a disagreement is never reported with one
of its halves off screen, as it was when the grid put them in columns apart.

A trailing button takes the map's value without leaving the list. Tapping the
row body opens **that waypoint's page**: the two altitudes side by side, a
sentence saying which of them to doubt, the accept, and the altitude and the
coordinates editable in place. There is deliberately **no map** on it: editing
the coordinates as text is what a pasted correction needs.

Inside a waypoint, **the bar's Back returns to the review's LIST**, and it is
the only way out (#863: no Done where Back does the same thing). Going back IS
"leave it as it is", so no button says so. The review's list has Back alone
too; its two actions are ⋯ rows: "Use the map's altitude for all N", and
showing all the waypoints or only the ones to look at. The browser's Back walks
the same way, one page per press: the waypoint, the review, the waypoints. Back
from the review leaves it open in the draft for Forward to find; the next Check
altitudes replaces it.

While a waypoint's page is open it shows the reading the waypoint had when the
page opened, however the coordinates change. A reading belongs to where the
waypoint WAS (`readingFor()` in `comp/waypoints-draft.ts` drops it once the
coordinates differ from the ones it was read at), and applied per keystroke
that took the comparison away mid-paste: "From the map" fell to "—" and the
accept button unmounted on the first character typed. Back on the list, the
moved waypoint reads "no map reading".

Accepting is an ordinary unsaved edit to the waypoints draft: Save on the
waypoints page commits it, and "Discard changes" in its ⋯ undoes it.

A difference of exactly zero prints **nothing**. The absence of a finding is
not a finding, and "0 m" beside a row the reader has just fixed is noise.

The thresholds and the arithmetic live in
`web/frontend/src/react/comp/altitude-check.ts`:

- **Under 50 m is not a finding.** The DEM is a ~10 m grid
  (`web/frontend/src/analysis/elevation.ts`) and published files are routinely
  rounded to 10 m (the Corryong set encodes the altitude in the code itself:
  `4C-080` is 800 m). Listing every row that differs would list every row, so
  agreeing rows are *counted in the banner and left out of the list*: "12 to
  look at", not "145 differ".
- **Past 300 m, doubt the coordinates first.** 300 m of terrain error inside
  one DEM pixel needs a cliff; 300 m between two valleys needs only a typo.
  Those rows are marked with a visible `!` and the banner says so.
- **A whole file can be wrong the same way.** `detectAltitudePattern()` looks
  for a constant *ratio* (a set of feet read as metres) or a constant *offset*
  (a datum or pressure reference) across the set, and offers the one bulk fix
  before the reader starts working down the list. Near-sea-level rows are
  excluded from that test, where a ratio of two altitudes means nothing.

### The list holds still — membership AND order

The rows the check picked out, and **the order they are in**, are a snapshot
taken when the check runs. With only the membership frozen, accepting a row
sent it to the bottom of the list the instant its disagreement became zero,
because the sort is by the size of the disagreement: the row under the reader's
thumb moved. An e2e assertion caught it. So a row never moves while a reader
works down the list. Its Δ goes to 0 where it sits, and the counts in the
header do the counting.

The snapshot lives in the waypoints draft (`AltitudeReviewSnapshot`,
`comp/waypoints-draft.ts`), not in the review page's memory, because the review
is two pages: going into one waypoint and back, or reloading, must find the
same list in the same order. `waypoint-altitude-review.spec.ts` reloads it to
make sure.

### The editor: a list of pages, over one draft

`comp/WaypointList.tsx` is a row per waypoint: code, name, coordinates,
altitude and radius on two lines, a chevron saying there is more behind it,
and a pin that flies the page's map. Tapping the row opens that waypoint's
page, `/comp/:id/waypoints/:n` (`pages/CompWaypointPage.tsx`): every field of
that one waypoint, the radius chips, and Remove. Add waypoint
(`/waypoints/new`) and the map at full size (`/waypoints/map`) are pages too
(#811).

All of them edit the waypoint FILE, saved as a set
(`PUT /api/comp/:id/waypoints`, one audit entry per save), so the file is a
**draft** in this tab's storage (`comp/waypoints-draft.ts`,
`comp/use-waypoints-editor.ts`). Each page writes every change straight back,
so Done, Back and a reload all keep an edit. Nothing is saved until Save in the
list's bar, and "Discard changes" in its ⋯ throws the draft away. Why the draft
is the whole file and not a save per waypoint, why a waypoint's page is
addressed by the draft's row id and not its code, and when leaving asks, are
in [drafts.md](drafts.md#how-the-waypoints-editor-uses-it), "How the
waypoints editor uses it".

There is no "show on the map" button on a waypoint's page: the row it opened
from has a pin that does exactly that.

The list replaced a Tabulator grid on 2026-09-19, because GlideComp is used
from a hill with a phone
([interaction guide 5.1](interaction-guide.md#51-mobile-first-and-one-layout-at-every-width)).
The grid is **gone**, not hidden behind a breakpoint.

An anonymous visitor gets the same list: `WaypointList` with no `onOpen` is the
read-only mode, with no chevron because nothing opens. It replaced a
six-column RAC `Table` that scrolled sideways, and cost that table's sortable
columns, which can come back as a sort control over the list.

**The locate pin is the row's whole left-hand strip**, and read-only the whole
ROW flies the map
([interaction guide 3.9](interaction-guide.md#39-targets), which also says
why the e2e measures the rendered box). In the editor the row opens the
waypoint's page, so the pin is a separate action with its own target, 48x44 px
and flush to the card's edge; RAC does not fire a row's action when a
focusable child of it is pressed. Read-only, the pin stays because it names
the action ("Show BEACH on the map") for a reader who cannot see the map move.

The editor is the waypoint FILE edited in place, so it is metric throughout
and its rows and fields say so. A read-only row is an altitude PRINTED to a
reader, so it honours the unit preference like every other altitude in the app
(#662; [interaction guide 5.9](interaction-guide.md#59-units)).

### Back is the browser's

The editor's screens are pages because the work is in a stored draft. As
sheets over the list, each needed a pushed history entry so that Back could
close it, and that machinery broke three ways (StrictMode, a popstate reaching
every listener, our own pop looking like the reader's) and gave CI its flaky
e2e tests. Now Back walks out of a waypoint, the review or the map one page per
press. Done leaves as
[interaction guide 2.3](interaction-guide.md#23-leaving-a-page) says: opened
from the list it is a real Back, so the list returns at the scroll it was left
at (`lib/scroll-restoration.ts`); opened from a bookmark or a reload it
replaces the page with the list.

Number fields commit on blur rather than per keystroke, which is RAC's
behaviour. Tapping Done blurs first, and `comp-waypoints.spec.ts` asserts that
path (type an altitude, tap Done, expect the value on the row) because losing
it would be silent.

### The saved order is the file's order

The draft's `rows` are the only copy of the set, and they keep the file's
order. This used to be a live hazard: Tabulator's `getData()` returned rows in
*display* order, so a header sort rewrote the stored waypoint set in that order
the next time any cell was edited.

### What it does not reach

A task **copies** a waypoint's values when it is built
(`draftFromRecord` in `web/frontend/src/react/comp/turnpoint-draft.ts`), and a
scored task is frozen against its own `xctsk`. So correcting the competition's
waypoint database does **not** change any task already built, and the review
says so. This matters for one scored quantity: the goal waypoint's altitude
feeds the §13.4.6 stopped-task altitude bonus (`resolveGoalAltitude` in
`web/engine/src/gap-stopped.ts`). A task built with a wrong goal altitude has
to be corrected in the route editor, which keeps its own "Fill altitudes from
the map" for blanks.

## Reading the terrain: why there is a PNG decoder

`web/frontend/src/analysis/terrain-elevation.ts` fetches Mapbox Terrain-RGB
tiles at a fixed z13 and **decodes the PNG itself**
(`web/base-map/src/terrain-png.ts`): inflate plus unfilter, no canvas. A canvas gives the wrong answer here.

One reader asks for coarser tiles: the report card's cross-section draws the
ground under a whole flight, and passes `FLIGHT_GRID` (z10, about 120 m a
pixel). An 80 km task is a few tiles there and some thirty at z13. A ridge top
reads tens of metres low, so the chart says "about", and a height read that way
is never written into a file.

A Terrain-RGB pixel is a 24-bit *number* spread over three bytes
(`height = -10000 + (R*65536 + G*256 + B) * 0.1`), and the tiles are **RGBA**:
Mapbox marks no-data, including the sea beyond a coastline, with partial alpha.
A canvas stores premultiplied 8-bit RGBA, so drawing such a pixel and reading
it back does not round-trip: the payload is multiplied by alpha going in and
divided by it coming out, and only the nearest byte survives.
`premultiplyAlpha: 'none'` does not help, because the loss is in the canvas,
not in the decoder.

The red byte carries **6553.6 m per step**, so one step of that error is
kilometres. Measured, for a real 166 m coastal hill:

| alpha | read back off a canvas |
|---|---|
| 255 | 166 m |
| 200 | 192 m |
| 128 | 6720 m |
| 100 | -6413 m |
| 0 | -10000 m |

This is how `Big_Hill`, a Great Ocean Road waypoint a few metres from the
water, was read as **13273 m** and offered for writing into the waypoint file.

### Cleaning up what the bug already saved

The fault was in a *read*, but "Fill altitudes from map" and any accepted map
altitude **wrote** its results into waypoint files, and fixing the decoder does
not retract them. On the Great Ocean Road comp, `Point_Addis_Hill` still held
6660 m over terrain that now reads 80 m; 80 m read through the old canvas path
at partial alpha comes out at 6659.2 m, which is where the stored value came
from.

Such an altitude is recognisable rather than merely wrong, so the review says
which of the two numbers is at fault instead of leaving the organiser to guess.
`looksLikeCorruptedTerrainRead()` in `altitude-check.ts` asks whether the
disagreement is a whole number of red-byte steps (6553.6 m) to within 60 m, the
residual being the difference between the single pixel the old code read and
the 3x3 median read now. Nothing a person types is out by 6554 m to within
60 m, and a file in feet is out by a *factor*, not a step, so the two patterns
do not collide. Where it fires, the banner says the number is not theirs and
that taking the map's altitude corrects it, and the row's Δ tooltip stops
blaming the coordinates.

Two further guards, because a wrong elevation must never be presentable as a
right one:

- **A plausibility range** (`isPlausibleElevation`): -500 m to 9000 m, which
  covers the Dead Sea shore and Everest. Anything outside is not an elevation,
  so the point reads as "could not be read from the map" rather than as a
  number. It is a backstop, not the fix: 6720 m is also an ordinary Himalayan
  summit, so no range check could have rejected that one.
- **A 3x3 median** (`sampleElevation`), counting only plausible pixels. One bad
  pixel then cannot become the answer, and a waypoint on a cliff edge (where a
  ~10 m grid is least stable, and where coastal waypoints all sit) is read from
  its own ground rather than from whichever side of the escarpment the nearest
  pixel landed on. The neighbourhood is clamped to the tile rather than
  fetching a second tile for two more samples.

With no canvas in the path, the decoder is unit-testable: the tests decode the
four real Mapbox tiles the e2e suite records and check their elevation ranges
against an independent (plain `node:zlib`) decode of the same files.

The e2e fixture `flatTerrainRgbPng` writes **RGBA**, with a settable alpha, for
the same reason. It used to write colour type 2 with no alpha, which is why the
suite stayed green while the real site read 13273 m; the waypoints spec now
drives the review through a partially transparent tile.

## Coverage

- `web/engine/tests/waypoint-files.test.ts` — the OziExplorer feet conversion,
  `-777`, the cross-format altitude agreement, and "a missing elevation reads
  as undefined, never 0" per format.
- `web/engine/tests/waypoint-export.test.ts` — feet on the way out, and an
  unknown altitude round-tripping as unknown rather than as sea level.
- `web/frontend/src/react/comp/altitude-check.test.ts` — the verdicts,
  thresholds, sort order and both patterns.
- `web/frontend/src/analysis/elevation.test.ts` — the PNG decode (including a
  partially transparent pixel at every alpha, the case a canvas destroys), the
  plausibility range and its limit, the 3x3 median against a corrupt pixel and
  a cliff edge, and the four real recorded Mapbox tiles.
- `web/frontend/src/react/comp/waypoints-draft.test.ts` — the draft: row ids
  that keep meaning one waypoint, a stored draft against a saved set that
  moved, the review's snapshot holding still, and a reading dropped once its
  waypoint moves.
- `e2e/comp-waypoints.spec.ts` — the list and the editor's pages (one
  waypoint, Add waypoint, the map), the draft across pages and reloads, and
  leaving. `e2e/waypoint-altitude-review.spec.ts` — the review's two pages,
  over a flat synthetic DEM (`stubTerrainElevations` in
  `e2e/fixtures/mapbox.ts`) so the disagreements are arithmetic the test chose,
  and at alpha 128 so the coastal no-data case is exercised end to end. Both
  run in **both** Playwright projects (they are in `MOBILE_SPEC_FILES`), assert
  that the pages never scroll sideways, and cover Back from each page.
