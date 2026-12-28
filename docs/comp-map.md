# The pre-rendered map

A picture of the ground a competition is flown over, painted once on the
server, with live routes, tracks, pins and names drawn over it as SVG and
HTML. It is in the page's HTML and needs no map library. The interactive
Mapbox map stays where a reader has to pan, zoom or place a point.

On it now:

- **Where the days went**, on the competition page
  (`src/react/comp/WhereTheDaysWent.tsx`).
- **Where each pilot landed**, beside one task's scores: the By task view of
  the scores page (`src/react/comp/ScoresSection.tsx`, `LandingMap.tsx`).
- **How the winner flew it**, on the home page: Task 1 of Corryong Cup 2026,
  with the winner's track picked out (`src/home-map.ts`). See [On the home page](#on-the-home-page).

## The parts

| Part | Where |
|---|---|
| Where a picture lies on the earth, and which part of it to show | `web/base-map/src/frame.ts`, `ground.ts` |
| Painting it from open data | `web/base-map/src/picture.ts`, `tiles.ts` |
| When it is painted, where it is kept, how it is served | `competition-api/src/comp-map.ts`, `routes/comp-map.ts`, migration `0048` |
| Placing things on it, with no React | `web/frontend/src/comp-map/layout.ts`, `comp-map.css` |
| The React component | `src/react/components/TerrainMap.tsx` |
| A task's route on it | `src/react/comp/RouteLines.tsx` |
| Which pins join, and which one a tap is for | `web/frontend/src/comp-map/pins.ts` |

`@glidecomp/base-map` is also what the results record's PDF maps are drawn
from ([results-record.md](results-record.md)), which is why it is a package.

## The picture

- **Open data only.** Mapbox's terms forbid storing what its tiles show. The
  relief is computed from the AWS Terrain Tiles. Water, rivers, roads and
  towns come from OpenStreetMap, through the extract in the
  `glidecomp-basemap` bucket. The extract covers Australia and New Zealand;
  elsewhere a picture is relief only.
- **Two sizes, WebP**: up to 1600 px on the long side, and half that. For
  Corryong they are 53 KB and 22 KB. AVIF was 12% smaller, but its encoder is
  3.5 MB of wasm against 345 KB and is far slower, and a Worker's size and
  CPU time are limited.
- **No letters are in it.** Town names travel beside it as data, so the page
  sets them in its own type, at a size a phone can read, clear of its pins.
- **One picture for both themes.** Dark dims it with a CSS filter. It is not
  inverted: that would light the hills from below.
- **It is on a local east/north plane**, not Web Mercator. `project()` in
  `frame.ts` is the only projection, for the painter and for the page.
- **The frame** is the routes with their cylinders, and however far the
  flights went (`task_reach`), with a margin. A competition with no route yet
  shows its waypoints. Open distance shows both.

## When it is painted

Nobody waits for a picture. Painting reads 40 to 80 tiles and takes seconds.

- Triggers put a competition in `comp_map_dirty` when its waypoints or a
  route change. The migration queued every competition there was.
- The queue is worked off after the response to the change, after the
  response to a reader who opens a competition that is waiting, and hourly
  (`MAPS_PER_CRON` at a time). A failure is tried again, later each time.
- `task_reach` is written when a task's tracks are first drawn, and again
  when they are not the ones it was measured from: one was replaced, or an
  earlier one was put back. If the flights went off the picture, it is painted
  again, wider.
- A picture that still shows all of the ground is kept, so moving a turnpoint
  a little paints nothing.
- **A change to how a picture looks bumps `MAP_PICTURE_REV`.** The nightly
  sweep then queues them all, and deletes files no competition uses.

**With no picture, a page draws the same routes and tracks on plain ground.**
That is also what happens when a route goes off the picture it has.

## Serving it

`GET /api/comp/:id` carries `map` (`{ picture, frame, towns }`, or null), and
for each task `has_tracks` and `reach`. The file is
`GET /api/comp/:id/map/<picture>-small.webp` or `-large.webp`.

`<picture>` is a hash of what decides how it looks. It names no competition,
and what it names never changes, so a public competition's picture is cached
for good. **A hidden competition's picture is gated as the competition is**
(`readVisibleComp`): it needs the share key, and is `private, no-store`.

## Using it

```tsx
const fit = fitMap(comp.map, bounds);         // bounds: groundOf(tasks)
<TerrainMap fit={fit} compUrlId={urlId} label="…" className="aspect-[5/4]"
  lines={<RouteLines frame={fit.frame} route={task.xctsk} />}
  names={placeNames(fit, routeNames(fit.frame, task.xctsk))}
/>
```

- Everything is in frame units. `project(frame, lat, lon)` gives them.
  `linePath()` makes a path; `placeStyle()` places an HTML mark, as a
  percentage of the ground.
- The box is a CSS size container and the ground is placed in container units
  (`comp-map.css`). So the map fits any box without being measured, and the
  server's HTML is already right. Do not add a `ResizeObserver`. (The landing
  pins have one, only to know which of them would touch.)
- `placeNames()` leaves out a name with no room. It is deterministic, for
  hydration: it places for a phone.
- `compUrlId` is `compUrlId(comp, id)`, so a hidden competition's key goes
  with the picture's address.
- **It takes no drag.** A finger on it scrolls the page. Marks passed as
  `children` may take a tap.
- **A static Astro page can use it too.** `layout.ts` and `comp-map.css` have
  no React: write `.map-box`, `.map-plane` (with `mapStyle()`),
  `.map-picture` and `.map-lines` as `TerrainMap.tsx` does.
- **The credit is required** (`© OpenStreetMap and others`). It links to
  `/about#map-data`, which names every source.

## The task colours

`--map-1` to `--map-10`, in light and dark. A task's colour is its place in
the competition's list of tasks, so it stays when another task is picked. So
does the ground: the map is fitted to every task, whichever one is shown.
Each is 3:1 on the ground. No ten colours can all be told apart by everybody,
so colour is never the only way: the chips under the map name each colour, and
show any task alone. An eleventh task starts the colours again.

## Tracks

`diagram-tracks?detail=overview` gives a task's flights thinned to 1/300 of
their reach, without the drives before and after (`flightSpan()` in the
engine) and without names. Corryong Cup 2026, 150 flights over six tasks, is
94 KB compressed. The browser asks three tasks at a time, once the map is
near the screen. It always asks the server whether what the browser holds is
still right (`cache: "no-cache"`), so a track that was replaced is not drawn
beside the scores of the one that replaced it.

## Where each pilot landed

- **A landing** is the end of the flight in the overview tracks, or the
  landing in the pilot's manual flight report. The reports are asked for only
  when a scored pilot has no track. A pilot with neither is named under the
  map, and nothing is guessed from the distance.
- **A pin carries the pilot's place in the scores.** Pilots in goal are one
  flag, "12 in goal". Pilots whose pins would touch are one pin, named by the
  best placed: "3 +2". Pressing either lists the pilots. On a wider map the
  pins come apart.
- **One class at a time**, because each class has its own first place.
- **The list and the map are one choice**, `?pilot=`. The place at the left of
  a row is the button; the rest of the row still opens the report card. The
  chosen pilot's pin stands alone on top, with their track.
- **It floats on a phone**, as the report card's map does
  ([interaction-guide.md](interaction-guide.md) 2.8). Small, it has a dot for
  each pilot and one pin, the chosen one.
- The pins answer `click` and not the kit's press. A phone's browser gives a
  tap that just misses a button to that button; the kit then sees a finger
  that was outside it, and drops the tap.

## Local development

The local stack paints nothing, and tests never go out to the network. To see
pictures, name a [Protomaps daily build](https://maps.protomaps.com/builds)
in `web/workers/competition-api/.dev.vars`, and restart:

```bash
COMP_MAP_PMTILES=https://build.protomaps.com/<YYYYMMDD>.pmtiles
```

Then open a competition, and reload it some seconds later.

## On the home page

The band shows the first task with tracks of one competition,
`HOME_MAP_COMP_ID` in `src/home-map.ts`: its route, every track, and the
winner's track picked out. The competition is fixed by id and never found by
name, because anybody can give a competition the same name. To show another,
change the id.

- **One task, never several.** The page's headline is "Same air. Same task."
  Tracks of different days on one map say neither, and there is nothing here
  to choose a task with (owner's decision, December 2026).
- **The winner is who the scores say**, `rank` 1 from the task's scores. A task
  of several classes has several winners, so it is passed over. The map says
  "Winner" and never the pilot's name: the home page names no pilot (owner's
  decision, December 2026).
- **Start and Goal are the only places on the route with a name.** A visitor
  has not flown the task, and the turnpoints' codes hide the tracks.
- **It is in the HTML.** `functions/index.ts` puts it in as it sends the page
  ([ssr.md](ssr.md#the-home-pages-map)). It works with JavaScript off and
  loads no map library.
- **The tracks are an image**, `/home-tracks.svg` (`functions/home-tracks.svg.ts`),
  laid over the picture. In the HTML everything under the map would wait for
  them. An image is fetched when the reader comes near, like the picture. There
  is one for each theme, because an image cannot read the page's colours:
  `TRACK_COLOURS` repeats three from `comp-map.css`, and a test holds the two
  together. It is kept for ten minutes.
- **The address of the image names the picture** it lies on (`?map=`). When a
  new picture is painted the old address answers 404, so tracks are never laid
  on ground they were not drawn for. It names the winner too (`?winner=`), so
  the line picked out is the pilot the words name.
- **The band is left out** when the picture is not painted, the competition is
  hidden or gone, there are no scores, or the answer takes more than three seconds.
- Local ids are different, so the local servers find the seeded competition by
  name (`localHomeMapComp()`), and `wrangler pages dev` takes
  `--binding HOME_MAP_COMP_ID=<id>`. The local stack paints no pictures, so
  there is no band until one is painted.
