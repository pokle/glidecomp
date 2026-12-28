# MapBox Provider — Visual & Interaction Reference

Extracted from `web/frontend/src/analysis/mapbox-provider.ts` and `map-provider-shared.ts`.

## Map Controls

- **Panel toggle** — custom control (top-right, topmost), bar-chart SVG icon plus the text label "Analysis" (label hidden on mobile via `.mapctl-label`), 36px high, fires `onPanelToggleClick` callback
- **Navigation control** — zoom +/-, compass, pitch visualizer (top-right, below panel toggle)
- **Fullscreen control** — toggle button (top-right)
- **Geolocate control** — "fly to where I am" button (top-right, below the navigation control), on EVERY map including `appControls: false` embeds: the editors need it, because a brand-new competition has no waypoints and its map opens on the whole globe. One-shot (`trackUserLocation: false`), high accuracy, `fitBoundsOptions.maxZoom` 11 (the Mapbox default of 15 lands on the user's street, too close to lay out a task). Browser geolocation only: no Mapbox request, no billing; the button disables itself ("Location not available") without a secure context or permission. The site's `Permissions-Policy` header must allow geolocation to our own origin (`geolocation=(self)`, `PERMISSIONS_POLICY` in `web/frontend/src/security-headers.ts`): under `geolocation=()` Chrome, Edge and Chrome on Android answer "denied" without asking, and the button is disabled on every map
- **Scale bar** — max width 200px
- **Compass overlay** (`createCompass()`) — a large 160×160 `/compass.svg` image anchored bottom-right, transformed to match the map view (`rotateZ(-bearing)` plus `rotateX(pitch × 0.8)` under a 300px perspective) and draggable anywhere inside the map container (clamped to it). Analysis-page chrome only: embedded maps (score details) get `appControls: false` and rely on `NavigationControl`'s small built-in compass. Re-created after a style reload.
- **Menu button** — custom control (top-left, topmost), hamburger-icon SVG plus the visible text label "Menu" and a `<kbd>` hint (both hidden on mobile via `.mapctl-label`). The hint is platform-aware: `⌘K` on Mac/iOS, `Ctrl+K` everywhere else. The `title`/`aria-label` is always "Menu (⌘K)". Fires `onMenuButtonClick` callback
- **Style selector** — `<select>` dropdown (top-left, below menu button), font 12px, white background, text `#1e293b`. Options: Outdoors (default custom style), Satellite, Streets, Light, Dark
- **Map location** — center, zoom, pitch, bearing persisted to localStorage (debounced 5s after moveend). Restored on next load. Default pitch 45, max pitch 85

## Terrain & Atmosphere

- **3D terrain** — Mapbox DEM source, exaggeration 1.5, added on every style load
- **Sky layer** — atmosphere type, sun at `[0, 90]`, intensity 15
- **Flat maps** (`terrain: false`) — no 3D terrain and no sky, even from a style that sets its own. The Outdoors style becomes Mapbox's `outdoors-v12`, which shades relief and draws contours from vector tiles; our Studio style draws its hillshade from the elevation tiles. The report card's map is flat: it is read from straight above, where 3D shows nothing. Measured on one flight's view (12 December 2026): 347 KB and 182 ms to settle, against 2,504 KB and 737 ms with 3D terrain (#1009).

## Flight Track

The track is one LineString feature per consecutive fix pair, each carrying `normalizedAlt` (0–1): the segment's average altitude relative to the flight's min/max, which drives the per-segment styling.

- **Track line** (always altitude-colored)
  - Data-driven color from `normalizedAlt` with an `interpolate` expression
  - Colour ramp (normalizedAlt 0→1): earthy brown `#8B5A2B` → green `#43A047` → cyan `#039BE5` → sky blue `#29B6F6` → light sky `#4FC3F7`
  - Black outline behind: `#000000`, opacity 0.6
  - Both lines zoom- and altitude-adaptive width (width_mul 0.7):
    - Inner line: zoom 3 → 2–6 px, zoom 8 → 3–9 px, zoom 12 → 3–9 px (low–high altitude)
    - Outline: zoom 3 → 4–12 px, zoom 8 → 6–18 px, zoom 12 → 5–16 px (low–high altitude)
  - Higher segments render wider, which gives depth in a top-down view
  - Line join/cap: round, opacity 0.95
  - `calculateAltitudeGradient()` (shared utils, a line-progress gradient) is not used by MapBox

- **3D mode** (Threebox)
  - 2D track layers hidden; track rendered as connected 3D line segments with per-segment altitude color (same ramp as altitude mode)
  - Segment width: 3, opacity: 0.9
  - Vertical drop-lines every 1km of track distance: from track altitude to ground, color `#888888`, width 1, opacity 0.3, depth-tested (toggleable via `SHOW_DROP_LINES` constant)
  - Camera preset buttons (Side/Top/Behind/Front) created when entering 3D with a track loaded, or when a track is loaded while already in 3D; removed on `clearTrack()` (see [3D Drone Follow Camera](#3d-drone-follow-camera))

- **Interactions**
  - Click/tap on track → fires `onTrackClick` callback with nearest fix index
  - Nearest-fix algorithm: when track crosses itself, prefers the latest fix (highest index) within a tolerance, since later segments are drawn on top
  - Hover → cursor changes to pointer
  - Click targets: the `trackLayers` array — `track-line` and `track-line-outline`

- **Fit bounds** — on track load, map fits to track bounding box with 50px padding, 1s animation

- **Time scrub** (`setTrackScrub(index | null)`, used by the score-details page's scrubber)
  - Clips the 2D track rendering to `fixes[0..index]` and shows a position dot at `index`: 14px circle, GPS-blue `#3b82f6` fill, 2.5px white ring, soft shadow (a DOM marker, so it survives style reloads)
  - Altitude colours stay normalised against the FULL flight's min/max so they don't shift while scrubbing
  - `null` restores the whole track and removes the dot; no-op when no track is loaded
  - Never re-fits bounds and never pans — scrubbing only redraws the line
  - Marker moves are applied immediately; geometry rebuilds are rAF-batched (at most one per frame during a drag)
  - 2D only — 3D mode has its own drone-follow scrubber; `setTrack`/`clearTrack` reset the scrub

## Multi-Track (competition view)

When multiple tracks are loaded (competition mode), single-track layers are hidden and every visible pilot's track renders at once.

- **Track lines** (`multi-track-line` over `multi-track-outline`): one LineString per track, colored by position in the *visible* set via `getRankColor()` — bright orange `#ff8c00` for the leader interpolating to grey `#888888` for last. Outline black, opacity 0.4. Zoom-adaptive widths (line 2–4 px, outline 4–6 px).
- **Pilot name labels** (`multi-track-name-labels`): each pilot's name at their landing point (the detected landing event's fix, else the final fix), so tracks are attributable when the whole field is on screen. Text size 13, anchored left of the point with offset `[0.6, 0]`, colored to match the pilot's track color, white halo 2px. Mapbox symbol collision hides overlapping names until zoomed in.
- **Interactions**: click/tap a track → `onMultiTrackClick(trackIndex, fixIndex)` → HUD with the pilot's name; hover → pointer cursor.
- **Fit bounds** to all tracks with 50px padding, 1s animation.
- In 3D mode, tracks render as Threebox polylines with the same rank colors (no name labels).

## Task

- **Optimized route line**
  - Dashed line: `#f97316` (orange), width 2, dash pattern `[4, 4]`, opacity 0.8
  - Line join/cap: round

- **Directional arrows on route**
  - Canvas-drawn triangle icon 20x20, filled `#f97316`, opacity 0.8
  - Placed along line every 40px symbol spacing, icon size 0.55
  - Rotation alignment: map


- **Turnpoint cylinders**
  - Fill: 15% opacity, stroke: width 2, 80% opacity
  - Colors by type:
    - SSS (start): `#22c55e` (green)
    - ESS (end speed): `#eab308` (yellow)
    - TAKEOFF: `#3b82f6` (blue)
    - Other: `#a855f7` (purple)
  - Rendered as 64-point polygons via `createCirclePolygon()`

- **Exit-turnpoint arrowheads** (issue #347)
  - An inferred exit turnpoint — a cylinder the optimized route reaches
    from inside (`computeTurnpointDirections()` in the engine), crossed by
    flying OUT of it — carries three solid outward-pointing triangles on
    its ring: one anchored at the optimized route's tag bearing (where the
    route crosses the boundary), the others at ±120°
  - Geometry from `exitTurnpointArrowFeatures()` (map-provider-shared):
    apex at `radius + len` from the centre, base on the ring; `len =
    clamp(radius × 0.12, 80 m, 600 m)`
  - Fill: `#a855f7` (purple, the plain-turnpoint color), opacity 0.9
    (mapbox layer `task-exit-arrows`)
  - The declared-EXIT start is NOT decorated — an exit start is the normal
    case on race tasks and is described by the start summary text; the
    arrowheads flag the unusual cylinder only
  - Decorative reinforcement: the authoritative carrier of direction is the
    task turnpoint table (Direction column) on the task page & route editor
  - 3D globe / Threebox providers: out of scope (not drawn)

- **Goal line** (tasks with `goal.type === 'LINE'`, S7F §6.2.3.1)
  - The last turnpoint's circle is replaced by two features:
    - The goal line itself: `task-goal-line` layer, solid line in the type
      color (purple `#a855f7`), width 4, opacity 0.9, round caps — endpoints
      from the engine's `computeGoalLine()` (perpendicular to the final leg,
      the turnpoint radius to each side)
    - The control semicircle behind the line: a `task-cylinders` polygon
      (same fill/stroke as a cylinder) from `goalSemicirclePoints()`
  - Both are the NOMINAL geometry. Reaching them applies a tolerance band a
    few metres wide (§8.2 for the line, §8.1 for the semicircle), which is
    not drawn — exactly as a cylinder's own band is not drawn. A goal
    credited by the band therefore marks the crossing a few metres outside
    the drawn shape, and the report card names the band as the reason
  - Cylinder goals are unaffected

- **Turnpoint dots**
  - Circle radius: 6px
  - Fill color: same type-based scheme as cylinders
  - Stroke: 2px white

- **Turnpoint labels**
  - Text size: 20, offset `[0, 1.5]`, anchor: top
  - Color: `#1e293b` (dark slate), halo: white, 2px width
  - Content: `"NAME, R Xkm, A Ym, ROLE"` (with non-breaking spaces)
  - **R is always metric** (`formatCylinderRadius`) — the FAI states a cylinder
    radius in metres, and every editor sets it in metres, so it is the task's
    own number rather than a length to convert. **A follows the reader's
    altitude unit**, like every other altitude the app prints.
  - Font: `'Atkinson Hyperlegible Next', sans-serif` (map-wide `localFontFamily`)

- **Segment distance labels**
  - Positioned at midpoint of each leg
  - Text size: 16, rotated to follow leg bearing (normalized so never upside-down)
  - Color: `#f97316` (orange), halo: `#eeeeee`, 2px width
  - Content: `"Leg N (X.Xkm)"`

- **Interactions**
  - Click/tap on turnpoint dot → fires `onTurnpointClick` callback with turnpoint index
  - Hover on turnpoint dot → cursor changes to pointer
  - `panToTurnpoint()` → flyTo turnpoint center, keeps current zoom, 1s animation

- **Fit bounds** — if no track loaded, map fits to task turnpoint bounds with 50px padding, 1s animation

## Pickable Waypoint Markers (task route editor)

Loaded from a competition waypoint file (`.wpt` / `.cup` / `.csv`) so the route editor can show turnpoints on the map and let the user pick them. Set via `setWaypoints(waypoints)` / cleared via `clearWaypoints()`; each `MapWaypoint` carries `{ id, code, name, lat, lon }` — `code` is the short label (e.g. `"A01"`), `name` the long descriptive one (e.g. `"BORDANO LANDING"`). Re-applied on style reload (Mapbox `restoreData()`).

- **Marker dots** (`waypoints` layer): circle radius 5, fill slate `#64748b` opacity 0.9, 1.5px white stroke — deliberately secondary to the type-coloured turnpoint dots (radius 6) so a loaded database reads as "available to pick", not "part of the route".
- **Marker labels** (`waypoint-labels` layer): the waypoint **code** (`text-field: ['get', 'code']` — the short form, so a dense database stays readable; the long name is hover/table material), text size 11, offset `[0, 1.1]`, top anchor, colour `#475569`, white halo 1.5px. Shown only at **zoom ≥ 10** so a whole regional database doesn't clutter when zoomed out.
- **Picking (select mode = `view`)**: a map tap picks the **nearest** loaded waypoint, measured in screen space, within **44 px** (a finger width: requiring an exact aim at the small marker made picking impossible on touch) and fires `onWaypointClick(waypoint)`. A tap with no waypoint within 44 px does nothing, so it cannot drop a point by accident.
- **Placing a new point (`add-waypoint` mode)**: crosshair cursor. A tap reports its ground coordinates via `onMapClick(lat, lon, details?)`, and the editor opens a dialog to name the point, set an altitude and adjust the coordinates before adding. `details` (`MapPickDetails`) is best-effort pre-fill: `elevation` (metres AMSL from the terrain DEM, queried `{ exaggerated: false }`; omitted, never 0, when the DEM tile isn't loaded) and `placeName` (the nearest named `Point`-geometry label rendered within **56 px** of the tap). On classic styles those labels are the streets-v8 source layers `natural_label` / `poi_label` / `place_label` / `airport_label`; on Mapbox-Standard-based styles they are featureset results with no source. App-added layers, which always carry a source id, are excluded. Only labels the current style renders at the current zoom can answer.
- **Snap to peak (`add-waypoint` mode)**: when the nearest label in that same 56 px search is a **peak** (`natural-point`/`landform`: classic `natural_label` points with `class: 'landform'`, or Standard featuresets with `group: 'natural-point'`; towns and POIs give names but never snap), `details.peak` carries `{ name, lat, lon, distanceM, elevation?, withinTapPx }`: the summit's own Point geometry, the ground distance tap→summit (engine `andoyerDistance`), the surveyed `elevation_m` where the style has it else the terrain DEM re-read *at the summit*, and whether the label sat within the **44 px** auto-snap tolerance (`PEAK_AUTO_SNAP_RADIUS_PX`, the picking finger width). The dialog **auto-snaps** (adopts the summit coordinates and elevation, revertible via a "Use tapped point" link) only when *both* guards pass: `withinTapPx` **and** ground distance ≤ **300 m** (`AUTO_SNAP_MAX_DISTANCE_M`, route-editor's `peakSnapMode`). The metre cap stops the multi-km snaps 44 px allows when zoomed out; the pixel guard stops snapping a deliberate 200 m-off tap when zoomed in. A peak inside the 56 px search that fails the auto rule becomes an opt-in **offer** ("Snap to <peak> summit (650 m away)") under the Coordinates field. The coordinates field stays a plain editable input: the snap only sets its initial value, typing or a later table edit always wins, and nothing commits until Add.
- **Locate from the table**: each waypoint row in the editor has a map-pin button that calls `panTo(lat, lon, minZoom)`: it centres the point and zooms in to at least `minZoom` (13), never further out than the current level. A repeat click on the same row re-centres (a bumped key); it is a no-op while the row's coordinates are invalid.
- **Fit on load**: `fitToWaypoints()` fits the view to the whole set (40 px padding, `maxZoom` 12 so a single point doesn't zoom to the max). The editor calls it whenever a file is loaded.
- **Place search** (`RouteMap`'s `placeSearch` prop, `comp/PlaceSearchField.tsx`): a RAC ComboBox in a row **above** the map, not floating over it, because both top corners already carry controls and a popover in normal flow can't be clipped by the container's `overflow-hidden`. On the waypoints page and in the route editor the row is **below** the map (`searchBelow`), because there the map's top right corner carries the floating window's size buttons and its top edge the window's grabber (`components/FloatingWindow.tsx`). It is not shown on the small window, nor in the map's place in the page on a phone: both are pictures of the map and take no input. Picking a town or region flies the view there: `fitToBounds(bounds)` when the geocoder gave the feature an extent (40 px padding, `maxZoom` 12), else `panTo(lat, lon, 10)`. It serves a competition with no waypoints yet, whose map opens on the whole globe. Off by default and passed only on editing surfaces (the route editor; the waypoints page for admins), because each search is a billed Geocoding request; see `react/lib/geocode.ts` for the API choice, the 300 ms debounce, and the temporary-tier rule that keeps a result on the camera and out of any record.

## Hazards and Areas of Interest

A competition's own set of points, lines and areas, drawn by its organisers
on a Google My Maps map and copied in ([area-features.md](area-features.md)).
Set via `setAreaFeatures(collection)` / cleared via `clearAreaFeatures()`; the
collection is GeoJSON, and each feature carries `{ name, description?, layer?,
colour? }`. Re-applied on style reload (`restoreData()`). `RouteMap` passes
the set on the waypoints page.

- **Colour**: each feature's own (`colour`, `#rrggbb`), because the colour is
  its author's meaning (red for "do not land"). Amber `#b45309` where the
  author gave none. Nothing is classified from a name.
- **Areas** (`area-fill`, `area-outline`): fill opacity 0.22, outline 2px.
- **Lines** (`area-line-casing`, `area-line`): 3.5px in the feature's colour
  on a 6px white casing (opacity 0.9), round joins and caps, so a powerline
  holds on any imagery.
- **Points** (`area-points`): circle radius 6, 2px white stroke. One pixel
  larger than a waypoint's dot, and coloured, so the two are not confused.
- **Names** (`area-labels`): one label for each feature, at its anchor (the
  point; a line's middle vertex; an area's centre), from a second source of
  points so that a line's name is not repeated along it. Text size 12, colour
  `#1e293b`, white halo 1.8px, offset `[0, 0.9]`, shown at **zoom ≥ 11**.
- **Draped on the terrain**: these are ordinary layers on a map with terrain,
  so a line down a hill is drawn down the hill. No altitude is stored or
  drawn: the ground under a feature is its height.
- **Tap (select mode = `view`)**: a tap within **10 px** of a feature opens a
  popup with its name, its layer (when that is not also its name) and its
  description, as text. Where features overlap, the top one answers: a point
  over a line over an area. The tap is taken before waypoint picking, so a
  hazard that covers a waypoint answers first; a tap that hits no feature
  falls through to the waypoints as before.
- **Locate from the list**: a row of the hazards list fits the view to that
  feature's bounds (40 px padding, `maxZoom` 15), not `panTo`: a line 3 km
  long must come into view whole. For an organiser the row opens the
  feature's page, and its pin does this.
- **Hidden layers**: a layer the reader hid on the waypoints page (`?hide=`)
  is not drawn. The page passes the provider only the layers that are shown.
- **Fit on load**: the view is fitted to the waypoints. Only a competition
  with no waypoints is fitted to its hazards.

## Open Distance Line

Shown for open-distance tasks (single TAKEOFF turnpoint): one line per visible pilot from the point they exit the take-off cylinder to the furthest fix they reached — the geometry of the scored distance.

- **Line** (`open-distance-line` layer): `#f97316` (orange), width 2, dash `[4, 4]`, opacity 0.8 — same style as the task route line
- **Distance label** (`open-distance-labels` layer): the scored distance (e.g. `"42.3 km"`), placed along the line (`symbol-placement: line-center`, offset `[0, -0.8]`), text size 16, color `#f97316`, halo `#eeeeee` 2px
- Pilots who never leave the take-off cylinder score 0 and have no line
- Set via `setOpenDistanceLines(lines)` / cleared via `clearOpenDistanceLines()`; re-applied on style reload
- With multiple pilots selected, one line + label is drawn per selected pilot (Mapbox symbol collision hides overlapping labels)

## Best-Progress Route (landed-out distance to goal)

A landed-out pilot's routed remaining distance, drawn on the full-size map of a report card (`ScoreDetailMap`) so the "measured along the task, X km short of goal" wording is visible rather than implied by a lone pin. The polyline runs from the pilot's best-progress point, through each un-reached turnpoint's optimal tag point, to goal.

- Set via `setBestProgressRoute(route)` / cleared via `clearBestProgressRoute()`; `BestProgressRoute` carries `coords` (ordered `{ lat, lon }` vertices) and `distanceToGoal` (metres). Fewer than two vertices renders nothing. Re-applied on style reload
- **Line** (`best-progress-route-line` layer): solid amber `#f59e0b`, width 2.5, opacity 0.9, round join/cap — solid and amber so it reads as distinct from the dashed orange task line it runs alongside
- **Label** (`best-progress-route-label` layer): `"X.X km short of goal"`, placed along the line (`symbol-placement: line-center`, offset `[0, -0.8]`), text size 15, colour `#b45309`, white halo 2px

## The Pre-Rendered Map's Colours

The full-size map of a report card (`ScoreDetailMap`) opens from the
pre-rendered map ([comp-map.md](comp-map.md)). It draws the task and the flight
in that map's colours and weights, so that going from one to the other changes
little (`preRenderedColours`, a provider option; owner's decision, December
2026). The other maps keep the colours in this document.

- **The colours** are `MAP_COLOURS` (`src/comp-map/colours.ts`), which a test
  holds to `comp-map.css`. They go by the ground and not by the app's theme:
  the light ones on Outdoors, Streets and Light, the dark ones on Satellite and
  Dark. The values below are the light ones.
- **Route**: cylinders, dashed line, arrows, dots, names and leg distances in
  ink `#1d1d1f`, whatever the type of turnpoint. Cylinders have a 1.25px
  outline at 0.7 and a 0.05 fill.
- **Track**: blue `#005bbf`, 2.25px, and 4.5px in a climb, on a 5px halo. It
  has no colours by height.
- **Best-progress route and open-distance line**: red `#d33e25`, dotted, on a
  5px halo.
- **Event markers**: a 9px dot in ink, in an element of 24px to press.
- **The moment chosen**: the track's blue.
- The colours are given as a layer is added. Changing the paint of
  `track-line` afterwards made Mapbox fail when the reader changed the style.

## Event Markers

- Shown only for key event types: takeoff, landing, start_reaching, turnpoint_reaching, ess_reaching, goal_reaching, max_altitude
- Circle: 20x20px, 50% border-radius
- Fill: event-type color (see below), border: 2px solid white, box-shadow: `0 2px 4px rgba(0,0,0,0.3)`, cursor: pointer
- Click → popup with event description (bold) + time, offset 25px, and the event's coordinates with a Copy button and maps links ([Copying a point's coordinates](#copying-a-points-coordinates))

### Event Colors
| Event | Color |
|---|---|
| takeoff | `#22c55e` (green) |
| landing | `#ef4444` (red) |
| thermal_entry / thermal_exit | `#f97316` (orange) |
| glide_start / glide_end | `#3b82f6` (blue) |
| turnpoint_entry / turnpoint_exit | `#a855f7` (purple) |
| start_crossing | `#22c55e` (green) |
| goal_crossing | `#eab308` (yellow) |
| start_reaching | `#16a34a` (green-700) |
| turnpoint_reaching | `#7c3aed` (violet) |
| ess_reaching | `#dc2626` (red-600) |
| goal_reaching | `#ca8a04` (yellow-700) |
| max_altitude | `#06b6d4` (cyan) |
| min_altitude | `#64748b` (slate) |
| max_climb | `#22c55e` (green) |
| max_sink | `#ef4444` (red) |
| circle_complete | `#8b5cf6` (violet-500) |
| default | `#64748b` (slate) |

## Event Highlight (panToEvent)

- **Segment highlight line**: `#00ffff` (cyan), width 6, opacity 0.9

- **Endpoint markers** (for events with a segment)
  - Start marker: 14x14px circle, transparent fill, 3px border in event color, box-shadow `0 2px 6px rgba(0,0,0,0.4)`
  - End marker: 14x14px circle, filled event color, 3px white border, same shadow
  - One of the two throbs (the start marker for entry events like `thermal_entry`/`glide_start`; otherwise the end marker)

- **Point marker** (for events without a segment)
  - 16x16px circle, filled event color, 3px white border, same shadow
  - Always throbs

- **Throb animation**: `@keyframes throb` — pulsing box-shadow, 0.5s ease-in-out, repeats 4 times

- **Glide event extras** (glide_start / glide_end)
  - Chevron markers along segment, one per **display distance unit** (not a fixed 1 km): the spacing is `getSegmentLengthMeters(config.getUnits().distance)`, so 1000 m under `km`, 1609.344 m under `mi`, 1852 m under `nmi`
    - SVG 20x12: single `<path>` chevron, stroke `#3b82f6`, stroke-width 3, rounded caps/joins, rotated to bearing
  - Speed labels between chevrons
    - Font: `'Atkinson Hyperlegible Next', sans-serif`, 20px, weight 600
    - Colour `#333` (dark grey; only the chevrons are `#3b82f6`). The speed overlay's fastest label is the one exception ([Speed Overlay](#speed-overlay-track-metrics))
    - White glow outline: `GLIDE_LABEL_TEXT_SHADOW` in `map-provider-shared.ts`, four *stacked blurred* shadows (not a 4-direction 1px offset outline): three at `0 0 4px rgba(255,255,255,0.9)` plus one at `0 0 6px rgba(255,255,255,0.9)`
    - Content: speed (formatted), glide ratio (`↘N:1`), altitude change, required glide ratio to next turnpoint (`↘N:1 to NAME`)
    - Line-height: 1.3, centered, no-wrap
    - Zoom-dependent visibility (`GLIDE_LABEL_*_MIN_ZOOM` in `map-provider-shared.ts`):
      - Below zoom 10 (`GLIDE_LABEL_SPARSE_MIN_ZOOM`): hidden entirely
      - Zoom 10–11: sparse — only every 3rd label is drawn (`isSparseHidden`); the fastest glide is exempt and always shown
      - Zoom 11–13 (`GLIDE_LABEL_SPEED_MIN_ZOOM`): every label, speed + altitude change only
      - Zoom 13+ (`GLIDE_LABEL_DETAILS_MIN_ZOOM`): speed + glide ratio + altitude change + required GR (if applicable)
  - Glide legend `?` button appears (bottom of map container)
  - **Screen-space collision detection** — a label that overlaps a higher-priority label on screen is hidden:
    - Priority: fastest glide first, then by original index (earlier in flight = higher priority)
    - Label bounding boxes are zoom-dependent, on the same `GLIDE_LABEL_DETAILS_MIN_ZOOM` threshold as the text: 160×30px compact (zoom <13), 180×65px detail (zoom ≥13), with 10px horizontal / 6px vertical padding
    - Paired chevron markers are also hidden when their label is hidden
    - Recalculated on every viewport change (zoom, pan, rotate)

- **Pan** — `flyTo` event location, maintains current zoom, 1s duration (skippable via `skipPan` option)

## Track Point HUD (showTrackPointHUD)

Displayed when user clicks on a non-glide track point. Combines a map marker with a data overlay.

- **Crosshair marker** — SVG placed at the clicked fix position, white with drop-shadow, pointer-events disabled
  - SVG 24x24: circle (r=4, stroke 1.5) + 4 crosshair lines (stroke 2, round caps)

- **HUD overlay** — positioned in the map container, created lazily on first use
  - Minimizable via toggle button (`−`/`+`)
  - Three collapsible `<details>` groups:
    1. **Point** — altitude + time (e.g., `1234m at 14:32:05`), then the fix's coordinates with a Copy button and maps links ([Copying a point's coordinates](#copying-a-points-coordinates))
    2. **1 km avg** — speed + altitude change (e.g., `45km/h  −120m`), optional required glide ratio line (`↘28:1 to TP3`)
    3. **Last Thermal** — max altitude + time from most recent climbing circles, wind arrow + speed if wind data available

- **Data computation** (`buildTrackPointHUDData`)
  - Uses `calculatePointMetrics()` with a **fixed 1000 m** averaging window
    whatever the display units, unlike the glide chevrons, whose spacing
    follows the distance unit. Only the group's heading converts: it reads
    `${formatRadius(1000).withUnit} avg`, so the same window is titled
    "1km avg", "0.6mi avg" or "0.5NM avg"
  - **Terrain elevation querying**: `map.queryTerrainElevation()` for target turnpoint altitude, falling back to waypoint `altSmoothed`
  - Resolves next turnpoint via `buildNextTurnpointContext()` using cached turnpoint sequence and optimized path
  - **Last thermal data** (`findLastThermalData`): finds up to 3 most recent climbing circles before the fix, averages wind (circular mean for direction), tracks max altitude

- **Wind estimation** (`estimateWindFromNearbyCircles`)
  - Prefers ground-speed wind from circle_complete events
  - Falls back to drift wind
  - Circular mean averaging for direction

## Copying a point's coordinates

Three places show a point as `lat, lon` with a **Copy** button beside it and, under it, links that open the point in **Google Maps** and **Apple Maps**: the analysis page's track-point HUD (Point group), its event markers' popups, and the point popup below. All three are one row, `createCoordinateCopyRow()` in `analysis/coordinate-copy.ts`, styled in `react/globals.css` so the analysis page and the app's own pages share it.

- **Format**: decimal degrees, latitude first, six places (`-36.185667, 147.974867`): the route editor's own `formatCoords()`, so a copied point pastes straight into a waypoint's Coordinates field, Google Maps or Apple Maps.
- **Copy** writes to the clipboard (`navigator.clipboard`, with a selection + `execCommand('copy')` fallback). The button reads "Copied" for 1.5 s, and a polite live region announces the result. If both ways fail, the coordinates are left selected to copy by hand. The text is always selectable, also inside the HUD, which otherwise turns selection off for its drag.
- **The maps links** open in a new tab (`target="_blank"`, `rel="noopener noreferrer"`), so the map here keeps its place, and their accessible names say so: "Open in Google Maps (new tab)". Google Maps gets the documented Maps URLs search, `https://www.google.com/maps/search/?api=1&query=<lat>,<lon>`; Apple Maps gets `https://maps.apple.com/?ll=<lat>,<lon>&q=<lat>,<lon>`. On a phone each opens its own app where it is installed. Both are always offered: guessing the reader's platform would hide the one they wanted.
- A tap on Copy or a link stops there: it never reaches the map as a tap.

### Point popup (long press / right-click)

**On every map in the app, and in the 3D replay.** `attachPointCoordinates()` in `analysis/point-coordinates.ts` adds it. The shared provider attaches it to every map it draws (the analysis page, the route and waypoints maps, the report card's map), unless a caller passes `pointCoordinates: false`. The thermal rose's backdrop (`ThermalRoseMap.tsx`), which is raw mapbox-gl, attaches it too. A map that takes no input takes none of this: the waypoints map in its place on a phone, or floating small, is `inert`.

- **Touch**: one finger held for **500 ms** (`LONG_PRESS_MS`) without travelling more than **10 px** (`LONG_PRESS_SLOP_PX`). Travel past that, a second finger or an early lift cancels it (`LongPressTracker`). The point is the ground the finger first landed on.
  - **A press survives a small pan.** A real finger wobbles a few pixels and Mapbox starts panning after 3, so the press is measured by the finger's own travel and never cancelled by the camera moving (cancelling on `movestart` failed every press that drifted more than 3 px).
  - The finger is followed through the DOM's `touchstart`/`touchmove`/`touchend` on the canvas container (passive listeners), not Mapbox's touch events, which stop once its pan has started.
  - The e2e fixture (`e2e/fixtures/long-press.ts`) presses like an iPhone: it dispatches the touch events in the page with a wobble, and sends no `contextmenu`. Chrome's own emulated touch is perfectly still within its slop and turns a long touch into a `contextmenu`, which hid the bug.
- **Mouse**: a right-click. A right-drag rotates the map and also ends in a `contextmenu`, so the popup opens only if the pointer moved 4 px or less since the right button went down. The browser's own context menu is suppressed on the map.
- **On the provider's maps, only in `view` interaction mode, and only while annotation drawing is off**, so it never competes with placing a waypoint or drawing a stroke.
- **Content**: `Ground <altitude>` (bold). A map with terrain reads it from the DEM tile it has loaded, `queryTerrainElevation(…, { exaggerated: false })`; a flat map fetches the point's zoom-13 Terrain-RGB tile (`analysis/elevation.ts`) and the line arrives a moment later. When neither answers, the line is left out, never shown as 0. Below it, the coordinates row, then, for an organiser, the Add waypoint links (below). Popup offset 6 px, `maxWidth: 'none'` so the row stays on one line. Opening a new one closes the last one.
- **Add waypoint, for an organiser** (`analysis/map-add-waypoint.ts`). Under the coordinates, a rule apart, the popup offers to add the point to a competition's waypoints. It asks `GET /api/comp?admin=1` the first time a popup opens on the page (not on load: most readers never open one), keeps a good answer for two minutes, and never keeps a failed one. It offers:
  - On a map in a competition the reader manages (the report card, the route and waypoints maps, the thermal maps, a comp task on the analysis page, a task's 3D replay): **Add waypoint to *<that comp>***, and **Add to another competition** when they manage more than one.
  - On any other map (a personal track, the samples, a comp they do not manage): **Add waypoint to *<it>*** when they manage exactly one, else **Add waypoint to a competition**, which opens `/add-waypoint`, a page listing the comps they manage, most recent first, with a search field when there is more than one.
  - Nothing for a reader who manages none or is signed out. The links appear when the answer arrives, and the popup places itself again so they are not cut off.
  - Every link ends on the comp's Add waypoint page, `/comp/:id/waypoints/new?at=…&pick=…`, pre-filled exactly as Add from map pre-fills it: the ground elevation (the links wait for it), the nearest place name and a peak close by (`analysis/map-labels.ts`, the same lookup). A hidden comp's link carries its share key. Nothing is saved from the popup.
  - Outside the comp's waypoints editor the link also says `from=map`, and **Add** then goes on to the waypoints list, where Save is, in place of the Add waypoint page. Cancel still goes back to the map. Inside the editor, Add goes back the way it came.
  - Inside the app the links are followed by the router (`react/lib/use-map-add-waypoint.ts` passes it, with the comp in the URL), so Cancel comes back to the map as it was left. On the analysis page and the 3D replay a link is a link.
- **The lift is not a tap.** When the long-pressing finger lifts, browsers may send a `click`, which Mapbox reads as a tap: it would close the popup just opened, pick a track fix, or open the waypoint under the finger. A click on the map surface within **600 ms of the lift** is swallowed, in the capture phase on the map container. The map surface is anything inside the canvas container, so Threebox's `labelCanvas` over the canvas counts. The window opens at the lift, not when the press fired, because a finger can stay down for as long as it likes. Android also sends its own `contextmenu` during the hold: whichever of the two comes first opens the popup, and the other is ignored.
- `-webkit-touch-callout` and text selection are off on `.mapboxgl-canvas` (`react/globals.css`), so iOS answers the long press with the popup and not with its own callout.
- **The 3D replay has the same popup** (`replay/point-popup.ts`), on both backdrops, because it is not one Mapbox map: each backend answers where the ground is under a screen point (`Backend.groundAt`). The terrain backdrop unprojects onto the DEM and shows the ground elevation; the abstract backdrop meets its grid (the plane y = 0) and turns the point back into WGS84 through the bundle's own projection origin, and has no elevation line. The gestures, the slop and the swallowed lift are the 2D map's. The panel does not follow the camera: pressing the scene again, Escape or its ✕ closes it.
- Coverage: `analysis/coordinate-copy.test.ts`; `analysis/map-add-waypoint.test.ts` (what the popup offers, the link read back by the Add waypoint page); the coordinate tests in `e2e/analysis-map.spec.ts` (right-click, Copy and the maps links, the event popup, the HUD, a touch long press); and the waypoints map's own page in `e2e/comp-waypoints.spec.ts` (a long press on a phone, a right-click on a desktop).

## Speed Overlay (Track Metrics)

The "Show Track Metrics" command palette option shows glide chevrons and speed labels for **all** glide segments at once (event highlight shows one glide at a time).

- **Fastest segment** — highlighted with a red overlay line (`speed-fastest-segment` layer, `#ef4444`, width 6, opacity 0.9)
- **All glide labels** — the event highlight's chevron and speed label styling and screen-space collision detection
- **The fastest marker is the odd one out**: chevron stroke AND label colour both `FASTEST_COLOR` `#ef4444`, a `" (fastest)"` suffix on its speed text, `z-index: 1` so it stacks above neighbouring labels, and `data-fastest="true"`, which exempts it from the zoom 10–11 sparse-hiding rule and gives it top priority in the collision sort. Every other marker uses `NORMAL_COLOR` `#3b82f6` for the chevron and `#333` for the label text, as the event-highlight glide labels do

## Visibility Toggles

- **Task visibility** — toggles 9 task layers (cylinder fill/stroke, exit arrows, goal line, points, labels, segment labels, line, line arrows)
- **Track visibility** — toggles all track layers (`track-line`, `track-line-outline`, `highlight-segment`) + 3D objects + event markers and the time-scrub position dot (markers hidden via `display: none`); clears highlights when hiding

## Layer Ordering (bottom to top)

1. `task-line` — dashed route line
2. `task-line-arrows` — directional arrows on route
3. `task-cylinders-fill` — turnpoint cylinder fills
4. `task-cylinders-stroke` — turnpoint cylinder strokes
5. `task-exit-arrows` — outward arrowheads on exit-turnpoint rings
6. `task-goal-line` — goal line (LINE goals only)
7. `track-line-outline` — black track shadow
8. `track-line` — altitude-colored track
9. `multi-track-outline` — black shadow behind every pilot's track (competition view)
10. `multi-track-line` — rank-colored per-pilot tracks (competition view)
11. `highlight-segment` — cyan highlight for selected events
12. `speed-fastest-segment` — red overlay for fastest speed segment
13. `task-points` — turnpoint dots
14. `task-labels` — turnpoint name labels
15. `area-fill` — hazard and area-of-interest fills
16. `area-outline` — their outlines
17. `area-line-casing` — white casing under each hazard line
18. `area-line` — hazard lines (a powerline)
19. `area-points` — hazard and area-of-interest points
20. `area-labels` — their names (zoom ≥ 11)
21. `waypoints` — pickable waypoint marker dots (route editor)
22. `waypoint-labels` — pickable waypoint code labels (route editor, zoom ≥ 10)
23. `task-segment-labels` — leg distance labels
24. `open-distance-line` — dashed scored open-distance line per pilot
25. `open-distance-labels` — distance label along each open-distance line
26. `best-progress-route-line` — solid amber routed line from the best-progress point to goal
27. `best-progress-route-label` — remaining-distance label along that line
28. `multi-track-name-labels` — pilot name at each track's landing point
29. `annotation-strokes-layer` — committed annotation strokes
30. `annotation-live-layer` — in-progress annotation stroke preview
31. `threebox-layer` — 3D custom rendering layer (Threebox)

## 3D Drone Follow Camera

Active in 3D track mode; the camera follows the flight.

- **Camera behaviour** — fixed-altitude 3D perspective (75° pitch) tracking the glider position, with momentum-based smooth animation (lerped each frame)
- **Camera presets** — four dynamic angles that track flight direction:
  - "side" (default): 90° perpendicular to flight path
  - "behind": follow directly behind the glider
  - "front": look from ahead toward the glider
  - "top": orthographic overhead view
- **Altitude scrubber** — SVG-based interactive timeline overlay at the bottom of the 3D view:
  - Filled area graph with gradient coloring (altitude-based color ramp)
  - Y-axis: nicely-rounded altitude labels with grid ticks
  - X-axis: time labels snapped to round minute intervals (5, 10, 15, 30, 60 min steps)
  - Vertical orange indicator line showing current position
- **Scrubbing interaction** — click/drag horizontally on the scrubber to move along the flight:
  - Updates HUD with current fix info (altitude, speed, bearing)
  - Updates glider marker position on the 3D map
  - Re-targets camera with smooth momentum-based animation
  - Camera preset bearing stays aligned with flight direction

## 3D Multi-Track Scrubber (competition view)

`createMultiTrackScrubber()` replaces the single-track altitude scrubber when
`setMultiTrack()` runs **while 3D mode is already on** (`is3DMode && tb`). It is
the field-wide drone-follow scrubber: who was where at the same point in their
own race. Entering 3D later does not build it; the tracks must be (re-)set in 3D.

- **Overlay** — full-width strip pinned to the bottom of the map container, height
  **15%**, background `rgba(0,0,0,0.65)`, `z-index: 10`, crosshair cursor,
  `touch-action: none`. A 40px y-axis gutter on the left and a 16px x-axis strip at
  the bottom frame the chart area. The track-point HUD is pushed up to
  `calc(15% + 40px)` so the two don't overlap
- **Every pilot on one chart** — a single SVG (`viewBox="0 0 1000 100"`,
  `preserveAspectRatio="none"`) carries one `<path>` per loaded track: the pilot's
  whole altitude profile, stroke-width 1.5 with `vector-effect: non-scaling-stroke`,
  opacity 0.85, coloured by position in the *visible* set via `getRankColor()` (the
  2D multi-track ramp). Altitudes are normalised against the **global** min/max
  across all tracks, so the profiles are directly comparable
- **Aligned by the start, not by the clock** — each track's x origin is that pilot's
  **SSS crossing time** (`turnpointResult.sssReaching`, matched to the track by
  pilot name), else the pilot's first fix. The x extent is the longest of those
  elapsed durations, so everyone's race begins at x = 0 and a late starter is not
  pushed off to the right
- **Position indicator** — a 2px full-height bar, `#ff8c00` (the leader's rank
  colour), `pointer-events: none`
- **Scrubbing** — `pointerdown` on the chart area captures the pointer and scrubs;
  `pointermove` while held keeps scrubbing; `pointerup` releases. The x position is
  clamped to 0–1 of the chart width and read as a fraction of the maximum duration
- **Top-3 rank labels** — a `pointer-events: none` container (`#multi-scrubber-labels`,
  80px tall, immediately above the strip, `z-index: 11`) redrawn on every
  scrub. For each of the first three `PilotScore` entries it finds that pilot's fix
  nearest to `startTime + fraction × maxDuration` and places `"1. Name"` at the fix's
  **projected screen x**, centred, 11px, white, with a `0 1px 3px rgba(0,0,0,0.8)`
  text-shadow
- **Per-pilot 3D position markers** — for those same top three, a short Threebox
  vertical line at the fix (from the fix altitude to +50 m, both scaled by
  `TERRAIN_EXAGGERATION`), width 8, opacity 1, coloured by rank via `getRankColor()`.
  They are pushed onto `multiTrack3DObjects` beside the track polylines, so they go
  away with `clearMulti3DTracks()`, on the next `renderMulti3DTracks()` or
  `clearMultiTrack()`. (The label container is emptied on every scrub; the 3D markers
  are not, despite the code comment saying they are)

## Annotation Overlay

Freehand drawing on the map. Strokes are geo-anchored (they persist through pan/zoom/pitch/bearing) and stored server-side in D1.

- **Rendering** — native Mapbox `line` layers over GeoJSON sources (no canvas overlay), so strokes sit flat on the map surface, terrain included
  - `annotation-strokes` source/layer: committed strokes with round caps/joins
  - `annotation-live` source/layer: in-progress stroke preview (lower opacity)
  - Sources/layers re-added on `style.load` to survive style changes
  - Transparent `<div>` input overlay (`z-index: 10`) captures pointer events

- **Drawing model**
  - Draw phase: freehand input captured in screen coordinates, converted to geo on each move for live preview
  - Commit phase: screen points simplified via Ramer-Douglas-Peucker (2px tolerance), then converted to `[lng, lat]` via `map.unproject()`
  - Render phase: Mapbox renders the GeoJSON line layers; strokes follow terrain

- **Line style** — `line-width: 3`, `line-color: #e03131` (red), `line-opacity: 0.85`, round caps and joins

- **Modes**
  - **Draw** (default): crosshair cursor, freehand strokes
  - **Erase**: pointer cursor, strokes within 12px of eraser path are removed

- **Toolbar** — floating bar (bottom-left, above scale bar, `z-index: 11`), white semi-transparent background, 8px border-radius
  - Buttons: Draw (D), Erase (E), Undo, Redo, Clear All (red trash icon), Close (✕ with a small "esc" hint, `title="Close (Esc)"`) — thin separators between the groups
  - Active tool highlighted with `#e8e8e8` background
  - Appears/disappears with annotation mode toggle

- **Map interaction** — when annotation mode is active, `dragPan`, `scrollZoom`, `doubleClickZoom`, `dragRotate`, `touchZoomRotate`, and `keyboard` are disabled; re-enabled on deactivation

- **Keyboard shortcuts** (Excalidraw-compatible)
  | Action | Shortcut |
  |--------|----------|
  | Toggle annotation mode | `D` |
  | Switch to eraser | `E` |
  | Exit annotation mode | `Escape` or `V` |
  | Undo | `Cmd/Ctrl+Z` (annotation mode only) |
  | Redo | `Cmd/Ctrl+Shift+Z` or `Cmd/Ctrl+Y` (annotation mode only) |
  | Clear all | `Cmd/Ctrl+Shift+Delete` (annotation mode only) |

- **Persistence** — strokes are scoped to a (user, track) pair and stored in **D1 via the API**, not in the browser: `map-annotations.ts` calls `storage.storeAnnotation` / `listAnnotations` / `deleteAnnotation` / `clearAnnotations`, which are HTTP calls to `/api/user/tracks/:id/annotations` (read-only `/api/u/:username/track/:id/annotations` in public-link mode, where writes are no-ops). Loaded on map initialization; anonymous or track-less sessions persist nothing. See `docs/browser-storage-spec.md` for the superseded IndexedDB design

- **Command palette** — "Annotate Map" item in Display Options group, toggles annotation mode, shows `(on)/(off) D` status

## Style Reload Behaviour

On style change, all custom sources/layers are re-added and current track/task/event data is restored via `restoreData()` (including an active time-scrub clip, re-applied after `setTrack`). Terrain and sky layer are also re-added on every `style.load` event.

## Resizing an embedded map

A report card's full-size map keeps the same ground in view when its box changes
size (`invalidateSize({ keepView: true })`): the zoom is scaled by the box's
shorter side. Mapbox alone keeps the zoom, so a box that shrinks shows a crop.
The analysis page does not pass the option, and behaves as Mapbox does.


## Where an embedded map opens

A map that knows what it will show opens on it: the provider's `bounds`
option frames that box as a fit does: 50 px padding, north up, looking
straight down.
Without it a map opens on the last map's view, or on the whole world, then
flies to the data, and downloads every tile of the view it leaves.

A report card's full-size map waits for the tracklog and opens on the flight, so its
first fit does not move it. Without a tracklog (none uploaded, or the download
failed) it opens on the task's turnpoints. Until then the box says "Loading
map…". Once made, the map stays: another pilot's track moves it with the
usual fit.

Measured on Corryong Cup 2026 task 1, 12 December 2026: the world view and the
task view before the flight cost 20 requests and 1.06 MB of tiles, about a
fifth of everything the page downloaded.
