# The open-distance task diagram

An open-distance task has one turnpoint, the take-off. The route diagram
(`TaskDiagram`) can only draw a ring and a name for it. So the task page of an
open-distance task draws the country round the launch instead:
`web/frontend/src/react/comp/OpenDistanceDiagram.tsx`, laid out by
`open-distance-diagram-layout.ts`.

## What it draws

- **Rings** at round distances from the edge of the take-off cylinder. Scored
  distance starts at that edge, so each ring is a line of equal score. The
  rings are counted in the reader's distance unit.
- **The comp's waypoints.** On these comps the waypoints are landmarks: towns,
  lakes, hills. Each one in the frame gets a cross. A name is added where
  there is room, and the names are spread over the view. A waypoint is shown
  by its name, not its code.
- **The wind**, as the corner arrow the route diagram uses.
- **The flights**, once the task has scores: a line for each pilot from the
  cylinder's edge to the furthest point, with the furthest flight named.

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

- Every flight is in the frame, whichever way it went.
- A waypoint past the frame is not drawn.
- The sector still decides `data-view` and the side the launch name goes on.

Every waypoint that falls inside the frame is drawn, in every view.

## Where the data comes from

- **Waypoints**: `GET /api/comp/:id/waypoints`. The task loader asks for them
  for an open-distance comp only (`loadTaskDetail` in `loaders.ts`), so the
  diagram is in the server's HTML.
- **Flights**: `furthest_point` on each pilot of the task score. The scorer
  keeps it with the distance (`scoreOpenDistanceTask` in
  `competition-api/src/scoring/task-score.ts`). For a manual flight it is the
  landing point.
  - A score stored before the field existed does not have it. The diagram
    then draws no flights. The next re-score of the task adds them.
- **Wind**: the task weather the page already loads.

The diagram is complete without any of the three. A failed request costs the
landmarks or the flights, and nothing else.

## Names and size

Names are painted at 13px at every width (interaction guide 3.13). A phone
draws the same drawing narrower, so fewer names fit. Every waypoint keeps its
cross. A name with no room is left out. It is never made smaller.

## Not changed

- The task-list glyph on the comp page still draws the take-off ring.
- The results record (`scores.pdf`) still draws the route diagram.

## Tests

- `open-distance-diagram-layout.test.ts`: the framing rule, the rings, the
  lettering.
- `OpenDistanceDiagram.test.ts`: the server render.
- `e2e/open-distance-diagram.spec.ts`: the page's data reaches the drawing,
  and the names are readable on a phone and a desktop.
