# 3D Flight Replay — Implementation Notes & Learnings

A WebGL replay of a whole competition task at **`/replay`**: every pilot's IGC
track as a time-animated 3D trajectory, scrubbable, in an abstract free-orbit
view or draped over a Mapbox satellite/terrain map. A standalone page with no
auth; the track data comes from the competition-api Worker (§8). These notes
hold the architecture, the decisions that are not obvious, and the gotchas
that cost time.

---

## 1. What was built

- `/replay` shows the drawable field of a task (by default Corryong Cup 2026
  Task 1) with synchronised playback, pilot identity, trail colouring (pilot /
  altitude / vertical speed [default] / **speed** / **glide ratio**), task
  geometry, gaggle detection, reconstructed thermal columns, and a selectable
  backdrop (abstract or Mapbox terrain). *Drawable*, not every pilot: the
  Worker packs only the tracks a HARD data-quality check has not withheld
  (§5.16).
  - Speed and glide colour from a per-vertex smoothed ground speed computed
    at load (prefix-sum path length over the same ±3-fix window as vario).
  - The glide ramp is **logarithmic** over `GLIDE_LO..GLIDE_HI` (2…32), so a
    4→8 improvement reads as strongly as 16→32. Climbing and level segments
    render flat in the themed vario-zero colour (glide is effectively ∞
    there).
- **Per-pilot live metrics** (§5.15): rank badges pinned to the marker cones,
  and one draggable metrics callout (altitude / AGL / climb / ground speed /
  glide ratio / required glide) with a leader line to the pilot's cone.
- The packing logic is **pure and fs/DOM-free** (`packTracksFromIgc` in the
  engine), so the same code runs in two places:
  - **The Worker, which the page loads:**
    `GET /api/comp/:comp_id/task/:task_id/3dvis` (and
    `GET /api/comp/sample-3dvis` for the public sample) reads each pilot's IGC
    from R2, packs, and returns one binary **bundle**
    (`[uint32 manifestLen][manifest JSON][gzipped Float32 data]`), cached in
    KV, loaded by `viewer.loadBundle`. A task with no track to draw (none
    uploaded, or every one withheld) answers `404`
    `{ error: "No tracks to draw" }`, not a server error: the results record
    reads the same bundle for an open-distance task's map (engine
    `track-traces.ts`), and a `5xx` there would fail the export after its
    retries. The task page's open-distance diagram reads it too, cut down on
    the server: `GET /api/comp/:comp_id/task/:task_id/diagram-tracks`
    ([open-distance-diagram.md](open-distance-diagram.md#tracklogs)).
  - **Offline (CLI):** `build-3dvis` writes the same manifest +
    `tracks.bin.gz` to the gitignored `web/engine/out/3dvis/`, for offline
    inspection and regression. Nothing serves it; the page never reads it.

### Run / regenerate

```bash
bun run dev                   # workers + frontend; http://localhost:3000/replay
bun run seed                     # load every bundled comp into local D1 + R2 (idempotent)
bun run seed corryong-cup-2026   # …or just the comp the replay defaults to
bun run seed --remote            # …or into production D1 + R2
bun run build-3dvis           # offline: pack the sample into web/engine/out/3dvis/
```

The page calls `/api/comp/sample-3dvis` by default; `?comp=<id>&task=<id>` points
the same viewer at any competition task the user may view, and `?thermal=<id>`
opens on one reconstructed thermal column (§5.17).

A long press or a right-click on the ground opens the 2D maps' point popup,
rebuilt for the scene (`replay/point-popup.ts`, `Backend.groundAt`). Its rules
are in
[mapbox-interactions-spec.md](mapbox-interactions-spec.md#point-popup-long-press--right-click).

---

## 2. Architecture

Three stages, kept separate:

```
IGC + task.xctsk ──▶ packTracksFromIgc() (pure) ──▶ manifest + Float32 data
                       │                                      │
        ┌──────────────┴───────────────┐                     │
        ▼                               ▼                     │
 [build-3dvis CLI]            [competition-api Worker]        │
 tracks.bin.gz + manifest      GET …/3dvis → bundle (KV-cached)│
 (offline, not served)         R2 IGC → pack → one response    │
                                                        ┌──────┘
                                                        ▼
                                   [FlightScene]  shared Three objects
                              (merged LineSegments + Points + markers + cylinders)
                                                        │
                          ┌─────────────────────────────┴───────────────────────┐
                          ▼                                                       ▼
                  [AbstractBackend]                                      [TerrainBackend]
            own WebGL canvas + OrbitControls                     Mapbox GL custom 3D layer
                          └─────────────────────────────┬───────────────────────┘
                                                        ▼
                                              [ReplayViewer] orchestrator
                                   playback clock · picking · state · setBackdrop()
```

### Files

Engine (pure, no DOM — runs in both the Worker and the CLI):
- `web/engine/src/track-packer.ts` — pure `packTracks()`: project, time-align,
  pack the binary + manifest, palette, task geometry. Exported from `index.ts`.
- `web/engine/src/track-pack-pipeline.ts` — `packTracksFromIgc()`: parse IGC →
  turnpoint reach times → `packTracks`. Shared by the Worker and the CLI.
  It ranks and scores nothing (see "Ranks and results" in §4).
- `web/engine/cli/build-3dvis.ts` — offline: reads IGC + task, resolves
  the timezone (engine `src/timezone.ts` / tz-lookup), gzips, writes the
  asset to `web/engine/out/3dvis/`.

Worker (`web/workers/competition-api/src/`):
- `visualization.ts` (`buildTask3dvisBundle`) + `routes/visualization.ts` — the
  runtime path the page loads (§8).

Frontend (`web/frontend/src/replay.html` + `web/frontend/src/replay/`):
- `track-data.ts` — `loadTracksBundle` (one Worker fetch) / `loadTracks`
  (two-file mirror) + `DecompressionStream("gzip")` → typed arrays;
  per-vertex `aPilot`/`aVario`; `samplePilot()` binary-search + lerp.
- `flight-scene.ts` — the backend-agnostic Three content + custom shaders.
- `backend.ts` — the `Backend` interface.
- `abstract-backend.ts` / `terrain-backend.ts` — the two implementations.
- `replay-viewer.ts` — orchestrator (owns view state, drives the loop).
- `scene-bounds.ts` — `clipToTask`: the scene's bounds, clipped to the task's
  own turnpoint box (§5.16). Pure, unit-tested.
- `thermal-layer.ts` — `ThermalLayer`: the reconstructed thermal columns as
  in-scene ring stacks (§5.17).
- `thermal-link.ts` — `parseThermalParam`: the `?thermal=` deep link, parsed
  apart from the entry point so the absent case cannot read as thermal 0.
- `gaggles.ts` — viewer adapter over the engine's pure cluster detector:
  samples the loaded tracks onto a time grid and adds a stable gaggle colour.
- `gaggle-hull.ts` — pure 2D convex hull + rounded offset outline for the
  blob (1 point → circle, 2 → capsule, ≥3 → rounded polygon).
- `gaggle-layer.ts` — `GaggleLayer`: the in-scene blob + count label per
  active gaggle, recomputed per frame from a reused object pool.
- `gaggle-ui.ts` — `GaggleUI`: the timeline ribbon and the drawer's gaggle
  list (hover highlights, click seeks). Pure DOM.
- `map-styles.ts` — Mapbox style list (no mapbox-gl import, so it stays out of
  the initial bundle).
- `replay.html` / `replay/main.ts` — page chrome + wiring.

`mapbox-gl` is **lazy-imported** by `terrain-backend.ts` only: a separate
~508 KB-gzip chunk fetched only when the user picks the map backdrop. The
initial `3dvis` chunk is Three-only (~142 KB gzip).

---

## 3. The binary format

`manifest.json` (tiny): origin (`lat0/lon0/alt0`), `mPerDegLat/Lon`, `t0/t1`,
`altMin/altMax`, `colors` palette, `timezone`, and `pilots[]` with
`{id, name, colorIdx, vertexOffset, vertexCount, reached}`, plus optional
`task.turnpoints[]` (projected `x/z`, radius, type, name, `alt` from the
waypoint's altSmoothed), `task.sssIndex` and `task.goalLine` (the goal LINE's
two endpoints, projected `{x1,z1,x2,z2}`).

- `id` is the pilot's public comp_pilot id, the one the score API carries; the
  viewer adds `rank` and `score` from the published scores (§4).
- `reached` is the pilot's turnpoint sequence from GAP scoring, `{tp, t}` pairs
  on the tRel clock, so the viewer can resolve each pilot's *next* turnpoint at
  any replay time. With the turnpoint altitudes it drives the callout's
  required-glide readout (`requiredGlideToTarget` in the engine, the same
  reading as the 2D analysis map's HUD).

`tracks.bin.gz`: gzip of one interleaved `Float32Array`, **4 floats per vertex**
`[x, y, z, tRel]`, pilots concatenated in `pilots[]` order. Per-vertex pilot
index, colour and vario are **derived at load**, not stored, to keep it small
(~4.6 MB raw → ~3.0 MB gzipped for 287k vertices).

Loaded via `res.body.pipeThrough(new DecompressionStream("gzip"))` straight into
a `Float32Array`, with no unzip library, and a fallback for servers that
transparently gunzip.

---

## 4. Key decisions

- **Raw Three.js, no R3F.** One merged `LineSegments` + a custom `ShaderMaterial`
  animated by a single `uTime` uniform (comet-tail fade + future-discard per
  vertex). Scrubbing is `uniforms.uTime.value = t` — zero CPU per frame.
- **Markers** are an `InstancedMesh` of cones, CPU-lerped each frame and oriented
  along velocity.
- **Altitude source:** GPS (the AirScore-generated IGC files have pressure alt =
  0). `alt0` = min altitude, so the scene floor sits at y=0.
- **Origin:** mean of pilots' first fixes (takeoffs).
- **Ranks and results come from the published scores, never the bundle.**
  The viewer fetches `GET /api/comp/:id/task/:id/score`, the endpoint the
  scores page reads, and pairs each result to its track by the pilot's public
  id (`replay/published-scores.ts`), so the replay cannot disagree with the
  scores page, for a GAP task or an open-distance one. (Until 2026-12 the pack
  ranked the field itself with one GAP run, whatever the format: an
  open-distance task scored 0 for every pilot, and every pilot wore rank 1.)
  The legend sorts by rank and shows each pilot's rank chip (the same badge as
  their cone) and result: whole points for GAP, a distance in the reader's
  unit for open distance.
  - A rank is the pilot's rank in their class, as published. A task with two
    classes has two pilots ranked 1.
  - A pilot with no published result has no chip. A failed score fetch leaves
    every pilot without one; the replay still plays.
  - The sample route's URL holds no ids, so its response names its task in an
    `X-Replay-Task` header (`<comp id>/<task id>`).
- **Pilot colours hash the name** (`colorForName` in `track-packer.ts`), not the
  roster index, so a pilot keeps the same colour across rebuilds even if the
  field changes: FNV-1a → hue, with the old roster palette's
  saturation/lightness bands. Trade-off: two pilots can occasionally land on
  near-identical hues (the old golden-angle palette guaranteed maximal
  separation); name-stability was judged worth it. Run `bun run build-3dvis`
  to inspect the manifest after touching the colour logic.

---

## 5. Gotchas & learnings (the expensive ones)

### 5.1 Coordinate handedness — use North = −Z

The biggest bug. Projecting with **North = +Z** in a right-handed Y-up Three
scene is a *left-handed geographic* frame: a camera facing north renders **East
on the LEFT**, so the whole abstract scene is mirrored E–W. Trails and cones are
symmetric and the Mapbox backend's model matrix happened to compensate, so it
went unnoticed until turnpoint *positions* gave it away (ELLIOT is east of
CUDG).

**Fix:** right-handed ENU in the packer: `x = (lon−lon0)·mPerDegLon`
(East = +X), `z = (lat0−lat)·mPerDegLat` (**North = −Z**), `y = alt−alt0`
(Up = +Y). A north-facing camera then shows East on the right. **Verify E/W
against the satellite map, not against symmetric trails.**

### 5.2 Mapbox container collapses to 0 height

Mapbox adds `.mapboxgl-map { position: relative }` to its container, which
**overrides a Tailwind `absolute`**. With `position: relative`, `inset-0` no
longer resolves a height, the container collapses to 0, and the map renders
**solid black** (the abstract Three canvas is immune because it sets its own
pixel size). Give the map container an explicit `h-full w-full`; never rely on
`absolute inset-0` for a Mapbox container.

### 5.3 Hosting Three in a raw Mapbox custom layer (no Threebox)

A raw `{ type: 'custom', renderingMode: '3d' }` layer reuses our `uTime`
ShaderMaterial verbatim (Threebox would fight it). The bridge: in `render(gl,
matrix)`, set `camera.projectionMatrix = mapboxMatrix · modelMatrix`, where the
model matrix maps local ENU metres → mercator:

```
mercator.x = originMerc.x + xE · s
mercator.y = originMerc.y + zS · s     (local +Z is south; mercator Y is south)
mercator.z = alt0·vScale·s + yUp · s
```

with `s = originMerc.meterInMercatorCoordinateUnits()`. Notes:
- With North = −Z this model matrix is a **reflection (det < 0)**, but it
  **cancels Mapbox's own north-up mercator flip**, so the visible chirality
  matches the abstract backend: positions are correct in both, and text
  labels need **no per-backend flip**.
- mapbox-gl v3.25 custom-layer render signature is still `(gl, matrix:number[])`
  for mercator; `map.redraw()` does **not** exist (use the internal `_render(0)`
  if you must force a synchronous frame).
- Anchoring `originMerc` at `alt0` reconstructs true MSL, so the same asset
  works for both backends with **no absolute-altitude regen**.
- `setStyle()` wipes all sources/layers (DEM, sky, custom layer), so the
  `style.load` handler must re-add them every time; frame the camera only on
  the first load so style switches keep the view. Reuse the `WebGLRenderer`
  across switches (the GL context persists). Switching raster↔vector styles
  logs a benign `"style diff … Rebuilding"` warning.

### 5.4 InstancedMesh per-instance colour → do NOT set `vertexColors: true`

Use a plain `MeshBasicMaterial()` + `mesh.setColorAt(i, c)`; the renderer applies
`instanceColor` itself. `vertexColors: true` makes the shader multiply by the
geometry's `color` attribute, which a `ConeGeometry` doesn't have, so it
defaults to (0,0,0) and **every instance renders black**.

### 5.5 `scene.fog` darkens lit materials but not ShaderMaterials

Fog faded the (Lambert) marker cones to near-black at competition-scale distances
while the (ShaderMaterial) trails stayed bright. There is no fog, and the
markers are unlit `MeshBasicMaterial` (pure pilot colour from any angle).

### 5.6 `gl.LINES` width is capped at 1px

`linewidth` is ignored on most platforms. For an adjustable trail width the
fixes are **also drawn as round `Points`** sized by a `uWidth` uniform
(`gl_PointSize`), over the thin connecting line: the line fills gaps when
zoomed in, the points give thickness, and overlapping round dots merge into a
smooth thick ribbon. The points reuse the trail vertex shader and **share its
uniforms object**, so time-fade/colour/visibility/highlight all apply to them.

### 5.7 Ground text labels — orientation is fiddly

Turnpoint names are canvas-texture planes laid flat (`rotation.x = −π/2`) with a
fixed orientation (North up, reading W→E): upright facing north, upside-down
from the south, not billboards. Both backends share chirality (§5.1, §5.3), so
**no per-backend flip is needed**; one that seems needed is a symptom of the
handedness bug. Symmetric glyphs (E/I/O) hide flips: **check L and T**, on the
high-contrast Dark map style, zoomed in.

### 5.8 Vertical exaggeration applied per-object (on purpose)

Not a single group scale. Trails: `uVScale` in the vertex shader; markers:
`y *= vScale` in JS (keeps the cone shape); cylinder walls: `scale.y`. This keeps
every host transform **uniform**, so neither backend has to deal with a
non-uniform scale (which would shear the marker cones). Mapbox terrain
exaggeration is kept equal to `vScale`.

### 5.9 Local time — tz-lookup from the task location

IGC fixes are UTC and the comp's timezone isn't in the data. The packer
resolves the IANA zone from the task location with the engine's
`src/timezone.ts` helper (**`tz-lookup`**, pure JS, ~70 KB; runs in the Worker,
bun and the browser; kept out of the engine's main index so browser bundles
never pay for it) and stores `manifest.timezone` (e.g. `Australia/Melbourne`).
At runtime the Worker prefers the comp's stored `timezone` (§8) and derives
only as a fallback. The viewer formats with `Intl`, which applies the correct
DST offset per fix date. Compute the zone *label* at the comp date, not
today's, or the abbreviation is off by an hour across a DST boundary.

### 5.10 Headless preview can't screenshot Mapbox — use Playwright

The `preview_*` harness reports a `0×0` viewport and suspends
`requestAnimationFrame` (so Mapbox never auto-paints), and Mapbox's canvas is
`preserveDrawingBuffer:false`, so Mapbox screenshots as black even when it
works. **`_render(0)` + `gl.readPixels` gives FALSE POSITIVES**: it reads the
off-screen backbuffer, not the composited canvas. Verify Mapbox with the
Playwright MCP (`browser_navigate` + `browser_take_screenshot`): real viewport,
live rAF. The abstract Three view screenshots fine in the preview harness.

A tab that was hidden (rAF suspended) and resumed gets a huge first `dt`, so
the playback loop clamps it (`Math.min(dt, 0.1)`).

### 5.11 Matching OrbitControls mouse/touch to Mapbox — don't fight the built-in swap

Both backdrops behave the same: **drag pans, Ctrl/⌘+drag orbits** (Mapbox's
default), and Shift+drag (Mapbox box-zoom) does nothing here. Three facts make
this work:

- **OrbitControls already swaps PAN↔ROTATE while a modifier is held.** When the
  resolved mouse action is `ROTATE` *and* `ctrlKey/metaKey/shiftKey` is down, it
  switches to PAN (and `PAN`+modifier → ROTATE). So forcing
  `mouseButtons.LEFT = ROTATE` on Ctrl is *wrong*: OrbitControls swaps it back
  to PAN and you never orbit. Set both `LEFT` and `RIGHT` to `PAN` and let the
  built-in swap produce the orbit. No per-event remapping.
- **macOS delivers Ctrl+click as a right-click** (`button === 2`). That is why
  `RIGHT` must also be `PAN`: otherwise Ctrl+drag on a Mac lands on the RIGHT
  slot and the swap never runs.
- **Swallowing Shift+drag needs a capture listener on the canvas's _parent_.**
  A capture listener on the canvas itself does **not** beat OrbitControls: when
  the canvas is the event target, all its listeners fire in registration order
  (capture flag ignored), and OrbitControls registered first. Listen on the
  parent in the capture phase and `stopPropagation()` before the event
  descends to the canvas.
- Touch: `touches.ONE = PAN`, `touches.TWO = DOLLY_ROTATE` to mirror Mapbox
  (one finger pans, two fingers orbit + pinch-zoom).

Verify with Playwright `browser_run_code_unsafe` driving real `page.mouse` +
`page.keyboard` with modifiers; assert on `controls.getAzimuthalAngle()` /
`getPolarAngle()` (expose `controls` on `window` under `import.meta.env.DEV`).
The compass transform *string* is too noisy to compare; parse the bearing
number.

### 5.12 Free-look follow — track the pilot's delta, don't snap onto it

Setting `controls.target = pilot` every frame fights the user: any pan is
overwritten next frame. The follow keeps the pilot wherever it is on screen
when the follow starts (or after a pan/orbit). On the first follow frame it
**anchors** the pilot's position without moving the camera; each later frame
it shifts **both** `target` and `camera.position` by the pilot's movement since
the last frame (`sample.pos − lastPos`). The camera↔target offset is never
touched, so pan/orbit/zoom all persist and the pilot stays pinned. It
re-anchors (applies no delta) when the followed pilot changes or goes inactive,
to avoid a jump. Terrain does the same with
`map.setCenter(center + pilotDelta)`, reading the live centre first so a user
drag survives. (Measured: pure follow pins the pilot to the exact pixel; only
transient OrbitControls damping causes a few px of settle after an orbit/pan.)

**Terrain follow must YIELD to gestures.** Mapbox's `setCenter` wraps `jumpTo`,
whose first act is `stop()`, which cancels the active gesture handlers.
Recentring every frame made **touch pan/orbit impossible while following**
(mouse drags mostly survive because they re-establish on every mousemove;
touch gestures are stateful and died continuously, even with playback paused,
since a zero delta still called `setCenter`). So (`terrain-follow.test.ts`)
the follow anchor stays fresh every frame, but `setCenter` is skipped when
(a) the delta is zero, (b) any pointer is down on the map (a counter: container
`pointerdown` / window `pointerup`+`pointercancel`, so a finger released
off-map can't leak it), or (c) `map.isEasing()`: our own orientation presets,
which the per-frame `stop()` used to kill too. Use `isEasing()`, not
`isMoving()`, in that guard: `isMoving()` could report the follow's own
jumpTo and starve it. Because the anchor keeps tracking during the gesture,
the follow resumes from the pilot's live position with no jump. The abstract
backend needs none of this: OrbitControls deltas compose with the follow
shift.

### 5.13 Orientation presets (compass / top / side) — drive OrbitControls via Spherical

Compass-click = north-up, plus Top/Side buttons. There's no `setAzimuthalAngle`
on OrbitControls, so tween in `render()`: read the current camera→target offset
into a `THREE.Spherical`, lerp `theta`/`phi` (ease-in-out cubic) keeping
`radius`, then `camera.position = target + offset.setFromSpherical(s)`. **θ = 0
is north-up** (camera due south of target, looking north), matching
`getBearingDeg`'s `atan2(dir.x, −dir.z)`. Top = `phi ≈ 0.02`, Side =
`phi = maxPolarAngle`. This coexists with damping (`controls.update()` recomputes
its spherical from the position we set, with zero user input) and with follow
(the tween sets position relative to the follow-shifted target). These presets
deliberately **keep** the active follow; only Reset clears it. Terrain uses
`map.easeTo({ bearing/pitch })`.

### 5.14 Optimised task line — pre-project at build time, not runtime

The viewer draws the same optimised (shortest) task line as the 2D analysis map.
`calculateOptimizedTaskLine(task)` returns **lat/lon**, but the runtime has no
lat/lon task (only the ENU manifest), so `packTracks()` runs the optimiser and
stores the result pre-projected into ENU as
`manifest.task.optimizedPath: {x,z}[]` (same `projX/projZ` as the turnpoints).
`FlightScene.buildOptimizedPath()` draws it as a flat line in the
regular-turnpoint amber (`regularTurnpointColor`, `0xfbbf24`/`0xb45309`), with
flat amber chevron arrowheads at each leg midpoint rotated by
`rotation.y = −atan2(dz, dx)` to show course direction (legs shorter than the
arrow are skipped). It lives in the shared `FlightScene.group`, so both backends
draw it; `depthTest: false` keeps it over the terrain like the rings.
**The line starts at the first turnpoint's centre, not its edge**: S7F 2026
§7.2 measures from the centre of the launch waypoint whatever its radius.
Only a task that sets `firstTurnpointAtBoundary` starts on the cylinder's
edge (`web/engine/src/task-optimizer.ts`). This matches the 2D analysis map
exactly. Don't "fix" it to start at the SSS edge; it is rule-correct.

### 5.14b Backdrop/theme switches hand the camera over (ViewState)

Switching abstract ↔ map (or rebuilding for a theme change) keeps the view
rather than snapping to the incoming backend's default framing. Both camera
models reduce to the same five numbers, so `rebuild()` captures a
backend-agnostic **`ViewState`** from the outgoing backend and seeds the
incoming one (`setInitialView` before `mount()`, applied instead of the
default whole-task framing): look-at point in local ENU (`y` = 0 from the
map side, which has no elevated look-at), `bearingDeg`, `pitchDeg` (0 =
straight down, Mapbox convention; abstract's polar angle maps 1:1, clamped
to Mapbox's 85° max), and **`mpp`** (metres per pixel at the view centre),
which carries the zoom without either side knowing the other's projection.
Abstract: camera distance `= mpp·viewportH / (2·tan(fov/2))`, azimuth
`θ = −bearing` (θ grows counter-clockwise, bearing clockwise). Map:
`zoom = log2(40075016.686·cos(lat) / mpp) − 9`, the exact inverse of its
`getMetresPerPixel`. The round trip is pinned by `terrain-view.test.ts`; every
theme switch exercises the abstract path (bearing and scale-bar width survive
a rebuild).

### 5.15 Per-pilot metrics overlays — DOM, not in-scene sprites

Rank badges on the cones and the follow callout are **DOM elements positioned
from `projectToScreen` every frame**, not THREE.Sprites:

- The terrain backend bakes the whole view into `camera.projectionMatrix`
  (mercator bridge, §5.3), so sprite billboarding, which reads the
  model-view matrix, mis-orients there. DOM overlays behave identically on
  both backends.
- DOM text is crisp at any zoom, styleable with Tailwind, and layers (z-index)
  against the other chrome.

The viewer emits a per-frame `onFrame(samples: PilotScreenSample[])` callback
with every pilot's projected screen position + live metrics; the array is
**reused across frames** (no allocation). Picking (`pickAt`) shares those
projections. Click-vs-drag on the canvas is decided by pointer travel
(≤5 px = click; primary pointer only, so multi-touch gestures never count).
A click on a cone follows that pilot; a click or tap on the background toggles
play/pause (suppressed when it is dismissing the open control drawer), as does
Space (unless a form control has focus), so the whole canvas is the play
button.

**The callout is the single metrics surface.** There is deliberately no
tooltip beside the pilot, so the racing stays unobscured: hovering any cone
shows that pilot in the callout as a live preview, and clicking pins the
followed pilot. The ✕ (stop following) is hidden during hover-only previews.
The old `#tooltip` element remains only for the gaggle-ribbon hovers
(GaggleUI). The callout is draggable (pointer capture on the bubble, clamped
to the viewport, position persisted in `localStorage`), with an SVG leader
line that exits the bubble's nearest edge and ends in a dot on the pilot's
cone, hidden when the cone is off-screen or under the bubble.

**Ground speed and climb are averaged over a fixed window** in `samplePilot`
(`METRIC_AVG_SECONDS` = 20 s of flight time, whatever the playback speed;
the readout is labelled "(20s avg)"). The jitter this removes is not sensor
noise: at 16× the display replays the pilot's real within-circle oscillation
(climb swings −3 → +1 around each ~20 s circle, a ~0.7 Hz flicker on screen).
The window is fixed rather than scaled with playback speed so that a "20 s
average climb" means the same at 1× and 240×, which is what judging a thermal
needs. Speed is the horizontal *path length* over the window (a straight-line
delta reads near zero while circling). Glide ratio is `speed / -climb`, shown
as `∞` when level or climbing and capped (>40 → `∞`). The callout digits
repaint at most ~1×/s during playback (live when paused or on pilot change);
altitude repaints every frame, as it is steady by nature.

**Two conditional readouts sit beside those four**, each row hidden when its
input is absent. **AGL** is `altMsl − groundElevation` from the *active
backend's* DEM (`ReplayViewer.groundElevationAt` → `Backend.groundElevation?`,
which only `terrain-backend.ts` implements), clamped at 0 because GPS altitude
and the DEM disagree by a few metres at the surface; the abstract backdrop has
no ground, so the row hides rather than lying. **Required glide** is
`requiredGlideToTarget` against the pilot's *next* turnpoint, resolved from
the manifest's `reached` sequence and turnpoint `alt` (the 2D analysis map's
HUD reading, §3). Its row is revealed once, at load, only when some turnpoint
carries an altitude; imported tasks without them never show it.

**The climb readout is a vario gauge, not just digits**: a half-dial
(−4…+4 m/s) whose needle shows the *near-instantaneous* climb (fixed ±3-fix
window, `climbInst`) at full frame rate, flicker intended, over a phosphor
trail of its last ~3 s of positions fading like a radium dial, so the
flicker's spread reads as a glowing variance band while the digit beneath
stays averaged. The trail is a ring buffer of needle angles redrawn from
scratch each frame; do NOT fade with `destination-out` fills, whose 8-bit
alpha rounding leaves permanently stuck ghost pixels at low alpha. The trail
resets on pilot switch.

**Theme (dark / light / auto)**: a switch in the control drawer, stored as
`theme` in the same `glidecomp:preferences` record ('system' = auto, follows
`prefers-color-scheme` live; **auto is the default** when nothing is stored).
Light mode uses an **off-white** background (`#f2f0e9`, deliberately not full
white). `main.ts` toggles a `light` class on `<html>`; the page's own `<style>`
defines `--rp-*` tokens plus scoped remaps of the dark slate utilities the
markup uses (the page is standalone, so remapping beats a light class beside
every utility). The gauge canvas reads the `--rp-*` tokens. In-scene furniture
(clear colour, grid, ground/gaggle labels, the vario-ramp zero via a
`uVarioZero` uniform) follows the theme **only on the abstract backdrop**,
which is rebuilt in place on switch; on terrain the backdrop is map imagery,
so the scene always builds dark-styled there. The saved theme is applied to
the chrome at the top of `main()`, so light users get no dark flash during
load.

**Units** follow the analysis page's preferences: the `config` singleton
(`analysis/config.ts`, localStorage key `glidecomp:preferences`, cloud-synced
by `auth/preferences-sync` when a signed-in page runs; its `schedulePush`
no-ops on this no-auth page, so replay edits persist locally and upload on the
next authed page load). A "Units" section in the control drawer edits them via
`config.setUnit`; `onUnitsChanged` refreshes every unit-bearing surface:
callout digits (a repaint forced past the 1 s throttle), gauge dial labels
(the dial range stays ±VARIO_MAX m/s to match the colour ramp; only the
−max/0/+max labels convert), the colour-scale legend, and the scale bar
(nice-number ladder in the chosen distance unit, with a `ft` sub-unit for
short bars in `mi` mode).

### 5.16 Scene bounds are the unit of scale — clip them to the task

`FlightScene` derives `extentXZ` and `center` from the packed track bounds,
and nearly everything sized in the scene reads them: the abstract backdrop's
grid and camera distance, the marker cones, the turnpoint and start/goal
labels, the gaggle hull padding and count-label width. Bad bounds make every
one of those sizes wrong together.

From the tracks alone, the bounds are only as trustworthy as the worst file
anyone uploaded. **One track from another day and another country put a task's
extent at 2,225 km against a real field of 28 km**: every pilot collapsed into
a five-pixel smudge and the marker cones grew to 27 km across. Two defences:

- **Worker side — never pack it:** `visualization.ts` packs only *drawable*
  tracks. A track whose stored data-quality report hard-failed is not this
  flight (S7A §4.4.2), so it is not drawn any more than it may be scored. Two
  rules carry over from scoring: an organiser's `quality_override` reinstates
  it (§4.4.6), and a track with **no** stored verdict is UNKNOWN, never assumed
  bad, so it stays in. The verdict is therefore a cache-key input too (§8).
- **Viewer side:** `replay/scene-bounds.ts`'s `clipToTask(trackBounds, task)`,
  read by `flight-scene.ts`, clips the track bounds to the task's own turnpoint
  box grown by `TASK_BOX_SLACK` (50% of the box's longest side, applied equally
  on both axes so a narrow task still has room across its short side). The
  turnpoints come from the task definition, so a pilot's file cannot corrupt
  them. Pilots legitimately fly outside the box (a launch outside the first
  cylinder, a glide past goal, a land-out), hence slack rather than a hard
  clip. With no usable box (no turnpoints, or a box under `MIN_TASK_BOX_M` =
  1000 m, which is a point rather than a task) it returns the track bounds
  unchanged: clipping onto a point would leave the field off-frame, a worse
  failure than the one this guards. Pinned by `scene-bounds.test.ts`.

### 5.17 Thermal columns — the measured shapes, drawn in the replay

`replay/thermal-layer.ts` renders the stored `ThermalShapeSummary` list
(summaries only, no point clouds; see [docs/thermal-shapes.md](thermal-shapes.md))
as in-scene geometry:

- **one ring per 100 m altitude band**, centred on that band's measured core
  and drawn at its `coreRadius` (the working radius), so the stack of rings
  *is* the column and a leaning stack is a leaning thermal;
- **the core axis** as a line through the band centres;
- **octahedron feeders** for bands carrying **two or more** sub-cores (a
  single sub-core is just the core).

The pilots' own trails stand in for the point cloud: scrub into a thermal's
window and the trails spiral up through the rings.

**Time behaviour** is opacity only, so a frame costs nothing but writes. A
column is at `ACTIVE_OPACITY` while the clock is inside its window ±
`ACTIVE_PAD_S` (120 s) and at `GHOST_OPACITY` outside it, so the day's
thermals appear and die as the field found and left them. A highlighted
column stays at full strength and pushes every other one to
`DIMMED_OPACITY`. Vertical exaggeration follows the per-object rule (§5.8):
every y is `baseY × vScale`, re-applied in `setVScale`, never a group scale.

**Viewer API** (`replay-viewer.ts`): `setThermalShapes(shapes)` builds the
layer, `setThermalsVisible(v)` shows/hides it, `setThermalHighlight(id)`
emphasises one (`-1` clears), and `frameThermal(id)` flies to the column's
mid-height centre from the south. `frameThermal` floors its zoom on
`FlightScene.markerSpan`: a column is a kilometre or two across and a marker
is a fixed fraction of the *whole* task, so on a big task a tight frame ends
up inside a cone, a wall of flat colour with no thermal visible.

**Chrome and fetch.** The drawer's `#thermalPanelWrap` section (a show/hide
toggle, a `<select>` of columns labelled "time · N pilots · altitude band",
and a caption) starts `hidden`. `main.ts` fetches the task's task-analysis
report *after* load, never blocking, and reveals the section only when that
report answers with shapes. So **sample mode shows nothing** (the fetch needs
`?comp=`/`?task=` and returns null without them), and neither does a task
with no shapes or a pre-v20 report. The store is stale-first and never
computes on the request path, so a cold task answers `pending`: the fetch
retries **6 times at 5 s** before giving up. A network error returns null
immediately rather than retry-storming. A multi-class task answers one report
per class; the largest class is taken, matching the field the bundle mostly
shows.

**`?thermal=<id>` is a first-class URL parameter.** The analysis page's
"Watch this thermal in the 3D replay" link appends it
(`react/pages/TaskAnalysis.tsx`). It is parsed apart from the entry point, in
`replay/thermal-link.ts` (`parseThermalParam`), because
`URLSearchParams.get()` answers `null` for an absent param and `Number(null)`
is `0`, a valid thermal id: a naive `Number(get(…))` makes **every** plain
replay load open as a deep link into thermal 0. An absent param must read as
"no deep link". Selecting a column in the drawer writes the param back with
`history.replaceState`, so **the selection IS the shareable link**; picking
"All thermals" removes it.

### 5.18 Keyboard shortcuts — and letting focused controls keep their keys

`main.ts` binds a single document `keydown`:

| Key | Action |
|---|---|
| `Space` | play / pause |
| `←` / `→` | step ∓/± 30 s (`ARROW_STEP_S`) |
| `⇧` + `←` / `→` | step ∓/± 5 min (×10) |
| `Home` / `End` | jump to the start / the end |
| `↑` / `↓` | one step faster / slower on the playback-speed `<select>` |
| `Esc` | close the control drawer and the shortcuts popover |

The ⌨ button beside the speed selector opens `#kbdPanel`, a popover listing
those bindings. It is desktop only (`hidden md:grid`), because shortcuts need a
physical keyboard.

Two guards keep the page from stealing keys. A chord with `meta`/`ctrl`/`alt`
returns immediately: those belong to the browser and the OS. A focused
`<input>`, `<select>` or `<textarea>` owns *all* its keys (arrows move the
scrubber and the speed list), while a focused `<button>` owns only `Space`,
which the browser turns into a re-click of that button. Every key the handler
acts on calls `preventDefault()`, so `Space` never scrolls the page.

### 5.19 Collapsible timeline — and the compass at the top right

`#timelineCollapse` (the ▾ chevron above the timeline's right edge) toggles a
`collapsed` class that hides every control marked `.tl-chrome` (play/pause,
clock, speed, ⌨ button, gaggle ribbon, and the panel's own background), down
to the bare scrubber floating over the scene. The chevron sits outside the
controls row (so phones don't overflow) and stays put as the way back;
playback still works through `Space` and canvas clicks. The choice persists in
`localStorage` under `replay.timelineCollapsed`, wrapped in try/catch so
private mode just doesn't remember it. Collapsing also closes the shortcuts
popover, whose ⌨ toggle went away with the panel.

The **compass and scale bar sit at the top right, under the drawer's ⋯
toggle**, because the bottom timeline's height *varies* with the gaggle ribbon
and covered them there. Both are desktop-only (`hidden md:flex`) to save space
on phones.

### 5.20 The page bar — the app's three slots, floating over the scene

The replay has the page bar the other pages have (#863; for the replay,
#869):

- **Left, the way out:** a link back to the task page (`Back to Task 1
  (Open)`), or to Home for the sample. The installed app has no browser Back,
  so this link is the only way back there.
- **Centre, where you are:** "3D replay" over the trail. The title menu is a
  native `<details>`, the same as the content pages' bar
  (`static/src/components/SiteHeader.astro`), so it opens with no script.
  `setupBarMenu()` adds Escape, a click outside and focus leaving. The trail
  is built with `compPath`/`taskPath` from `react/lib/slug.ts`. The links
  work at once under the generic names "Competition" and "Task"; one public
  comp fetch then gives them their real names.
- **Right, what you can do:** ⋯ opens the control drawer. The drawer is
  `z-[60]` above the bar's `z-50`, so ⋯ stays in its slot under the drawer
  and the title does not move.

The bar floats as glass pills (the owner's choice) and does not take a solid
strip: the scene shows between the pills, and the header takes no pointer
events. The callout's default position is `top: 64px`, below the bar. A tap
on the scene that closes the title menu does not also start playback
(`onPickPilot` checks `barMenu.open`), because the menu closes on `click` and
the pick fires on pointer-up first.

The chrome meets the standard's sizes (#860 §1, §5):

- Every control is 44 px on a coarse pointer and at least 24 px on a mouse.
- Text is at least 11 px.
- Selects and the pilot search are 16 px on a phone, so iOS does not zoom on
  focus.
- The viewport does not set `maximum-scale`, so pinch-zoom works on the page
  chrome. The canvases set `touch-action: none`, so the scene keeps its
  gestures.
- A tap anywhere in a pilot row in the list follows that pilot.

The "Climb" readout sits under the dial, clear of the dial's ±4 labels. The
callout is `w-56`, and the gauge keeps its 168 px canvas.

---

## 6. Performance notes

- ~287k vertices, one merged `LineSegments` draw call — trivial for the GPU
  (fill-rate bound from overdraw, not vertex bound).
- The per-frame cost is ~32 marker lerps + uniform updates. Keep the rAF
  loop allocation-free: reuse a single `MarkerSample[]` and scratch `Vector3`s,
  cache the mercator model matrix (rebuild only on `vScale` change), and don't
  project the hovered marker twice.
- Pilot picking is screen-space nearest-marker (project all markers, pick within
  ~20px); no raycasting or GPU picking is needed at this scale.

---

## 7. Possible follow-ups

- **Thick presentational strokes** via `Line2`/`LineMaterial` (true pixel width,
  no point-bead artefacts) — would need the `uTime` clipping ported into
  `LineMaterial`'s shader, or one draw call per pilot.
- **Vario as a 5th packed float** instead of deriving it at load — currently
  smoothed in `track-data.ts`.
- **Task geometry depth** — turnpoint rings sit at `alt0`, not draped on the DEM;
  could query terrain elevation per turnpoint.
- **Follow-cam smoothing**, colour-by leader-gap, airspace volumes.

---

## 8. Sample competition (Worker-served data)

The replay is fed by a **real competition in the database** (comp + task +
pilots + IGC in R2) rather than a static file, so any user can view it and the
same path serves any comp task.

- **Source:** `web/samples/comps/corryong-cup-2026-open-t1/` (33 IGC + `task.xctsk`),
  the first task of the bundled Corryong Cup 2026 comp; `sample-3dvis` serves
  the earliest task by date. The comp's open/floater class layout is in
  [sample-data.md](sample-data.md#what-is-bundled).
- **Seed:** `bun run seed` (or `bun run seed corryong-cup-2026`; `--remote` for
  production). Idempotent: the comp is found by name (`SAMPLE_COMP_NAME` =
  "Corryong Cup 2026", shared in `web/workers/competition-api/src/sample.ts`);
  a rerun updates its tasks and pilots in place, keeping their ids, so a
  messed-with sample is fixed back up ([sample-data.md](sample-data.md)). It's
  a public comp (`test = 0`) with two classes, open and floater. Because the
  lookup is by name, renaming `SAMPLE_COMP_NAME` needs a matching
  `UPDATE comp SET name=…` on every already-seeded database, or the seeder
  inserts a duplicate under a new comp_id and `sample-3dvis` 404s.
- **Endpoint:** `web/workers/competition-api/src/visualization.ts`
  (`buildTask3dvisBundle`) + `routes/visualization.ts`. Mirrors `scoring/`:
  fetch `task_track` rows → drop the tracks a HARD quality check withheld
  (§5.16) → R2 `get` → gunzip → `packTracksFromIgc` → gzip data → frame the
  bundle → cache in KV under `3dvis:v5:<taskId>:<hash>`.
  - The hash covers the task's `xctsk`, the comp timezone (baked into the
    manifest, so an organiser override must invalidate the bundle), each
    track's id + `uploaded_at` + `quality_override`, **and each track's stored
    data-quality report**. The report has to be in there because nothing else
    in the key moves when the verdict does: a verdict is computed *later*
    than the upload it judges, so `uploaded_at` is unchanged when a track
    first becomes withheld, and an organiser reinstating one touches only
    `quality_override`. Hashing the whole report is the cheap way to be
    exactly right: any change to any finding moves the key.
  - The version prefix is bumped whenever the bundle's *shape* changes under
    an unchanged hash; `compute3dvisCacheKey` records each bump and why.
- **Timezone:** the manifest carries the comp's IANA zone from `comp.timezone`
  (migration 0011: derived from the task location on route save via the
  engine's `tz-lookup` helper, organiser-overridable in Competition Settings,
  #269). When the column is unset (comps predating it) the Worker derives
  the zone from the task's first turnpoint at bundle-build time. Without
  either, the viewer falls back to the browser zone.
- **Frontend:** `loadTracksBundle` in `track-data.ts` (one fetch, split manifest
  from gzipped data) → `ReplayViewer.loadBundle`. `replay/main.ts` builds the URL.
- **Entry points:** exactly two links in the app, both from the SPA, both
  passing real ids, so the in-app path never needs `sample-3dvis`. The
  parameterless `/replay` (→ `sample-3dvis`) is reachable by typing the URL;
  **the homepage does not link to it**.
  - The **task page** (`src/react/pages/TaskDetail.tsx`) → "3D replay",
    `/replay?comp=<id>&task=<id>`. Gated on `replayAvailable`, which
    `ScoresSection` reports once the task has scoreable tracks, so the button
    appears only when there is something to replay.
  - The **task analysis page** (`src/react/pages/TaskAnalysis.tsx`, via
    `ThermalsPanel`) → "Watch this thermal in the 3D replay" on the selected
    thermal, which appends `&thermal=<id>` (§5.17) and opens in a new tab.

---

## 9. Conventions to keep

- Local ENU frame: **X = East, Y = Up, Z = South (North = −Z)**, right-handed.
- `mapbox-gl` stays lazy-imported (terrain-backend only); keep style/data lists
  in dependency-free modules so they don't drag the chunk into the initial load.
- Verify map/geography changes in a real browser (Playwright), and check E/W
  against the satellite imagery.
