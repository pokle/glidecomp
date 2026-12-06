# The open-distance task diagram

An open-distance task has one turnpoint, the take-off. The route diagram
(`TaskDiagram`) can only draw a ring and a name for it. So the task page of an
open-distance task draws the country round the launch instead:
`web/frontend/src/react/comp/OpenDistanceDiagram.tsx`, laid out by
`open-distance-diagram-layout.ts`.

## What it draws

- **Rings** at round distances from the edge of the take-off cylinder. Scored
  distance starts at that edge, so each ring is a line of equal score. The
  rings are counted in the reader's distance unit. Where each ring's distance
  is lettered is under [Ring distances](#ring-distances).
- **The comp's waypoints.** On these comps the waypoints are landmarks: towns,
  lakes, hills. Each one in the frame gets a cross. A name is added where
  there is room, and the names are spread over the view. A waypoint is shown
  by its name, not its code.
- **The wind**, as the corner arrow the route diagram uses.
- **The flights**, once the task has scores: a line for each pilot from the
  cylinder's edge to the furthest point, with the furthest flight named.
- **The tracklogs**, once the browser has them: each pilot's track in place
  of their straight line. See [Tracklogs](#tracklogs).

## The three views

Before the task has scores, the view is fitted to the launch and to the
waypoints in the chosen sector. The rings run out to the furthest of those
waypoints.

| The page has | The sector | `data-view` |
|---|---|---|
| no wind, no flights | the full circle | `full` |
| a wind | 45° either side of downwind | `downwind` |
| flights and no wind | 45° either side of where the field went | `field` |

If no waypoint lies in the sector and there are no flights, the view is the
full circle.

Once the task has scores, the view is fitted to the flights and not to the
waypoints. It zooms in until the first ring past the furthest flight is at the
edge of the frame. That ring is the margin, and it is the last ring drawn. So
the furthest that a pilot flew is about the furthest thing in the view.

The rings are a scale, so there are at most 12 of them (`maxRings`). The step
is the finest that leaves room to letter each ring and reaches the margin in
12 rings or fewer. So when the field went a long way, the step is coarser
(every 25 km, not every 10 km), and the rings never stop short of the
furthest flight.

- Every flight is in the frame, whichever way it went.
- A waypoint past the frame is not drawn.
- The sector still decides `data-view` and the side the launch name goes on.

Every waypoint that falls inside the frame is drawn, in every view.

## Ring distances

Before the task has flights, the distances are lettered along one bearing,
like the figures on a ruler: the bearing that shows the most of them, and
level if it can be.

Once it has flights, each ring's distance is lettered beside the field
(`open-distance-ring-labels.ts`). A reader finds how far a flight got by
following a ring from the flight's end to its distance. A distance on a
bearing clear of the flights could be nearly a quarter of the way round the
diagram, which is a long way to follow a dashed line. So:

- Each distance sits where its ring leaves the field: just outside the
  outermost flight that crosses the ring.
- All the distances go on one side of the field, so they read down that side
  like a ruler laid along it. The side is the one that letters the most rings,
  then the one that keeps them nearest the field.
- A distance that would have to go a long way round on that side, past a name
  already lettered, goes on the other side if it is much nearer there.
- A ring that no flight reaches has its distance on the field's own line.
- A ring with no room for its distance on either side is not lettered.

The furthest flight's name and the launch name are lettered first, then the
distances, then the waypoint names.

## Tracklogs

The server's HTML draws each flight as a straight line. After the page has
hydrated, the browser fetches every pilot's tracklog and draws it in place of
the straight line (`use-open-distance-tracks.ts`).

- **Thinned on the server.** `GET /api/comp/:id/task/:id/diagram-tracks`
  (competition-api `routes/visualization.ts`) reads the task's 3D replay
  bundle, the one the replay and the results record read, and cuts it down
  with the engine's `diagramTracks()` (`track-traces.ts`):
  - every track is thinned so that no dropped fix lies further from the
    line kept than **a thousandth of the furthest any track went** from the
    take-off, and **never more than 250 m** (`diagramTrackResolution()`);
  - the points kept are written in metres east and north of the take-off,
    on a grid a fifth of that, as whole grid steps, each from the point
    before.

  The answer is `{ grid_m, tolerance_m, tracks: [{ id, name, steps }] }`.
  Big Chip's two fields reach about 90 km and 143 km, so they are thinned
  to 90 m and 143 m: the answers are 29 KB and 26 KB, about 11 KB and 10 KB
  gzipped, where the bundles are 366 KB and 567 KB.
- **Why a thousandth, capped at 250 m.** A screen draws the diagram a few
  hundred points across, so a thousandth of the reach is under half a point
  at any width. On the 50 to 150 km fields of an open-distance comp that is
  100 to 150 m, and on anything longer it is the 250 m cap, where a track
  still keeps its shape and loses nearly every fix. On a field that went
  only a few kilometres, a fixed 250 m would have drawn each track as a few
  straight strokes; a thousandth keeps it as fine as the drawing.
- **Assistants read it too**, through mcp-api's `get_task_tracks`
  ([mcp.md](mcp.md)), as latitude and longitude.
- **The same answers as the bundle.** The same pilots under the same public
  ids, the same `404` when the task has no track to draw, and the same gate:
  a hidden comp answers `404` to anyone who is neither its admin nor holding
  its share link. The comp id is built with `compUrlId()`, so the share key
  goes with it. The KV key and the ETag derive from the bundle's key, so a
  new track, a changed route or a changed verdict is a new answer, and an
  unchanged one is a `304`.
- **Never on the server's HTML.** The tracks are decoration over figures
  the page already shows, so the server's drawing is complete without them.
- **Placed, then thinned again.** The layout places each track on the frame
  the flights' end points chose and thins it to half a diagram unit
  (`traceTolerance`). The frame, the rings and the landmarks are the same
  with or without the tracks.
- **One path per pilot.** Every track is drawn in `--muted-foreground` at
  full strength, one screen pixel wide at every width (`non-scaling-stroke`).
  The straight line of a flight with no track is drawn the same way, so it
  too meets 3:1 in both themes (6.1:1 light, 6.4:1 dark). Until 2026-12 it
  was the foreground at 45%, 2.8:1 on the light panel.
  The furthest flight's track is drawn in the foreground colour, two pixels
  wide, on top. Each flight keeps its dot. Weight and order tell the furthest
  flight from the field, and its name is lettered beside its dot, so colour
  is not the only cue.
- **A flight with no tracklog** (a manual flight) keeps its straight line.
- **The ring distances go beside the tracks**: the tracks are the field that
  `placeRingLabels()` letters beside, with the straight line of any flight
  that has no track.
- **A failure keeps the straight lines.** A dropped request or a `5xx` is
  retried (`fetchWithRetry`), then given up. A `404` is the route's answer
  that the task has no track to draw.
- **Not interactive.** No track is chosen or named by pointing at it (owner,
  2026-12-06). The diagram names the furthest flight, and the scores table
  under it holds every pilot's figures.

## Where the data comes from

- **Waypoints**: `GET /api/comp/:id/waypoints`. The task loader asks for them
  for an open-distance comp only (`loadTaskDetail` in `loaders.ts`), so the
  diagram is in the server's HTML. `openDistanceWaypoints()` in the layout
  module turns them into landmarks.
- **Flights**: `furthest_point` on each pilot of the task score. The scorer
  keeps it with the distance (`scoreOpenDistanceTask` in
  `competition-api/src/scoring/task-score.ts`). For a manual flight it is the
  landing point.
  - A score stored before the field existed does not have it. The diagram
    then draws no flights. The next re-score of the task adds them.
  - `openDistanceFlights()` in the layout module collects them, all classes
    together.
- **Wind**: the task weather the page already loads.
- **Tracklogs**: `diagram-tracks`, thinned from the task's 3D replay
  bundle, in the browser only. See [Tracklogs](#tracklogs).

The diagram is complete without any of the three. A failed request costs the
landmarks or the flights, and nothing else.

## Names and size

Names are painted at 13px at every width (interaction guide 3.13). A phone
draws the same drawing narrower, so fewer names fit. Every waypoint keeps its
cross. A name with no room is left out. It is never made smaller.

## In the results record

The results record (`scores.pdf`, [results-record.md](results-record.md))
draws a map for each task of an open-distance comp. It takes the place of the
route diagram and the route's QR code, which show only the take-off cylinder.
The drawing is `web/frontend/src/results-record/open-distance-diagram-pdf.ts`.
It starts from this diagram: the same layout and the same inputs
(`openDistanceWaypoints()` and `openDistanceFlights()`), so the frame, the
rings, the landmarks and the launch are the task page's. On paper the map is
the record of where each pilot went, so it is different in these ways:

- **Every pilot's tracklog, always.** The page draws them too, once the
  browser has them ([Tracklogs](#tracklogs)); the record reads the whole
  bundle before it draws (engine `track-traces.ts`), because paper needs
  more than 250 m.
  Each track is thinned to what shows at print size, and the field is drawn
  in a light grey that suits paper. A pilot with no tracklog (a manual
  flight, scored from the landing point the pilot reported) keeps the
  straight line from the cylinder's edge, because that is all there is. A
  pilot who never left the cylinder has a track but no dot and no name.
- **Every pilot's name and distance** ("Ada Farflight · 84.3 km"), not the
  furthest flight's alone (`src/results-record/flight-labels.ts`). A name goes
  beside its dot where no other dot is near enough to be mistaken for its own,
  else at the nearest clear place with a leader to the dot, else in a column
  at the edge of the map with a leader. A leader is darker and finer than a
  track, so it can be told from one. A landmark or ring name that would sit
  under a pilot's name, or across a leader, is left out.
- **The ring distances go beside the tracks**, by the same rule as on the
  page ([Ring distances](#ring-distances)), with the tracklogs as the field.
  The record places them itself (`ringFiguresWithFlights: "caller"`), after
  every pilot's name. A distance goes round the names and does not sit across
  a leader. A leader is not part of the field, so a distance does not follow
  a long leader out to the edge of the map.
- **Up to 18 rings**, not 12, because the map is the width of the page.
- **The map is white, with a hairline edge**, not the page's tinted panel,
  because it is printed. Each name sits on a white box. Where the record has
  a base map, relief, water, major roads and towns are drawn under it, and a
  waypoint's name gives way to a town's
  ([results-record.md](results-record.md#the-base-map)).
- **The cylinder is an outline**, because the tracks start inside it.
- **No wind.** The record shows no modelled weather anywhere, and a request
  for it can start a fetch from an outside provider. When a task has flights,
  the view is fitted to the flights with or without a wind.
- **The map is the width of the page**, under the task's summary, and names
  print at 7 pt.
- **Distances are in kilometres**, as in the rest of the record.
- **A failed request fails the export.** The record never leaves out a piece
  (issue #481). `loadResultsRecord` asks for the waypoints and for each task's
  tracklogs with retries, and a failure after the retries is a `503`, as for a
  task's scores. A task with no track to draw answers `404` from `3dvis`, which
  is an answer: its map draws each flight's scored line.

## Not changed

- The task-list glyph on the comp page still draws the take-off ring.

## Tests

- `open-distance-diagram-layout.test.ts`: the framing rule, the rings, the
  lettering, each ring's distance beside the field once there are flights,
  and the tracklogs: projected onto the same frame, thinned, the furthest
  last, with the ring distances beside them and not across them.
- `OpenDistanceDiagram.test.ts`: the server render.
- `results-record/open-distance-diagram-pdf.test.ts`: the record draws the
  map for an open-distance task, with each pilot's tracklog where there is one
  and a name and distance for every flight, and the route diagram and QR for a
  race.
- `results-record/flight-labels.test.ts`: where names go, that none overlaps
  another, and that a leader can be followed.
- `open-distance-ring-labels.test.ts`: each ring's distance is on its ring,
  close beside the field and all on one side, and keeps clear of the names
  and leaders.
- `engine/tests/track-traces.test.ts`: reading the 3D replay bundle back
  into degrees, the thinning, the resolution rule, and the page's encoding
  and its inverse into latitude and longitude.
- `competition-api/test/diagram-tracks.test.ts`: the route answers with the
  bundle's pilots, thinned; is kept in KV with an ETag; answers `404` with
  no track; and gates a hidden comp.
- `results-record/serve.test.ts`: the record's loader asks for the waypoints
  for an open-distance comp only, and the tracklogs for its PDF only; a `404`
  for the tracklogs is no tracks, and any other failure fails the export.
- `competition-api/test/track-quality.test.ts`: a task whose only track is
  withheld answers `3dvis` with a `404`, not a server error.
- `e2e/open-distance-diagram.spec.ts`: the page's data reaches the drawing,
  and the names are readable on a phone and a desktop. On Big Chip, every
  pilot's tracklog replaces the straight lines, with the share key on the
  request; a manual flight's `404` and a failing bundle keep the straight
  lines.
- `e2e/ssr.spec.ts` ("the open-distance diagram's tracklogs"): the server's
  HTML has straight lines and no track, and the browser swaps the tracks in
  with no hydration mismatch.
