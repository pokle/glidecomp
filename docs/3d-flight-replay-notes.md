# 3D Flight Replay — Implementation Notes & Learnings

A WebGL replay of a whole competition task: every pilot's IGC track rendered as
time-animated 3D trajectories, scrubbable, in either an abstract free-orbit view
or draped over a Mapbox satellite/terrain map. Lives at **`/replay`**
(standalone page, no auth; track data comes from the competition-api Worker —
see §8).

This doc captures the architecture, the non-obvious decisions, and the gotchas
that cost real time. It assumes the original engineering brief (the spec the
viewer was built from) as background.

---

## 1. What was built

- A page `/replay` showing the drawable field of Corryong Cup 2026 Task 1
  with synchronized playback, pilot identity, trail colouring (pilot /
  altitude / vertical speed [default] / **speed** / **glide ratio**), task
  geometry, gaggle detection, reconstructed thermal columns, and a selectable
  backdrop (abstract vs Mapbox terrain). *Drawable*, not "all ~32 pilots": the
  Worker packs only the tracks a HARD data-quality check has not withheld
  (see §5.16). Speed and glide colour from a per-vertex smoothed ground speed
  computed at load (prefix-sum path length over the same ±3-fix window as
  vario). The glide ramp is **logarithmic** over `GLIDE_LO..GLIDE_HI` (2…32 —
  a 4→8 improvement reads as strongly as 16→32); climbing/level segments
  render flat in the themed vario-zero colour (glide is effectively ∞ there).
- **Per-pilot live metrics** (see §5.15): rank badges pinned to the marker
  cones, and a draggable metrics callout (altitude / AGL / climb / ground
  speed / glide ratio / required glide) with a leader line to the pilot's
  cone. AGL and required glide are conditional — AGL needs the terrain
  backend's DEM, required glide needs turnpoint altitudes in the manifest, and
  each row hides itself when its input is absent. There is deliberately
  **no tooltip window next to the pilot** — hovering a cone routes that
  pilot's metrics into the callout as a live preview; clicking the cone pins
  (follows) them. Clicking/tapping away from every cone toggles play/pause
  (as does the spacebar), so the whole canvas is the play button.
- The packing logic is **pure and fs/DOM-free** (`packTracksFromIgc` in the
  engine), so the *same* code runs in two places:
  - **Runtime, Worker-served (primary):** `GET /api/comp/:comp_id/task/:task_id/3dvis`
    (and `GET /api/comp/sample-3dvis` for the public sample) reads each pilot's
    IGC from R2, packs, and returns one binary **bundle** — `[uint32 manifestLen]
    [manifest JSON][gzipped Float32 data]` — cached in KV. This is what the page
    loads (`viewer.loadBundle`). A task with no track to draw (none uploaded,
    or every one withheld) answers `404` `{ error: "No tracks to draw" }`, not
    a server error: the results record reads the same bundle for an
    open-distance task's map (engine `track-traces.ts`), and a `5xx` there
    would fail the export after its retries. The task page's open-distance
    diagram reads it too, cut down on the server:
    `GET /api/comp/:comp_id/task/:task_id/diagram-tracks`
    ([open-distance-diagram.md](open-distance-diagram.md#tracklogs)).
  - **Offline (CLI):** the `build-3dvis` CLI writes the same manifest +
    `tracks.bin.gz` to the gitignored `web/engine/out/3dvis/`, for offline
    inspection and regression. Nothing serves it; the page never reads it.
- The sample is a **real competition in the database** (comp + task + pilots +
  IGC in R2), so every user can view it; see *Sample competition* below.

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
opens on one reconstructed thermal column (see §5.17).

A long press or a right-click on the ground opens the point popup
(`replay/point-popup.ts`): the point's coordinates with Copy and the maps
links, the ground elevation on the terrain backdrop, and for an organiser
"Add waypoint to …". It is the 2D maps' popup, rebuilt for a scene that is
not one Mapbox map; each backend says where the ground is under a screen
point (`Backend.groundAt`). The rules are in
[mapbox-interactions-spec.md](mapbox-interactions-spec.md#point-popup-long-press--right-click).

---

## 2. Architecture

Three stages, kept cleanly separated (per the brief):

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
  runtime path the page actually loads (see §8).

Frontend (`web/frontend/src/replay.html` + `web/frontend/src/replay/`):
- `track-data.ts` — `loadTracksBundle` (one Worker fetch) / `loadTracks`
  (two-file mirror) + `DecompressionStream("gzip")` → typed arrays;
  per-vertex `aPilot`/`aVario`; `samplePilot()` binary-search + lerp.
- `flight-scene.ts` — the backend-agnostic Three content + custom shaders.
- `backend.ts` — the `Backend` interface.
- `abstract-backend.ts` / `terrain-backend.ts` — the two implementations.
- `replay-viewer.ts` — orchestrator (owns view state, drives the loop).
- `scene-bounds.ts` — `clipToTask`: the scene's bounds, clipped to the task's
  own turnpoint box (see §5.16). Pure, unit-tested.
- `thermal-layer.ts` — `ThermalLayer`: the reconstructed thermal columns as
  in-scene ring stacks (see §5.17).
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
- `map-styles.ts` — Mapbox style list (no mapbox-gl import → stays out of the
  initial bundle).
- `replay.html` / `replay/main.ts` — page chrome + wiring.

`mapbox-gl` is **lazy-imported** by `terrain-backend.ts` only, so it's a separate
~508 KB-gzip chunk fetched only when the user picks the map backdrop; the initial
`3dvis` chunk is Three-only (~142 KB gzip).

---

## 3. The binary format

`manifest.json` (tiny): origin (`lat0/lon0/alt0`), `mPerDegLat/Lon`, `t0/t1`,
`altMin/altMax`, `colors` palette, `timezone`, and `pilots[]` with
`{id, name, colorIdx, vertexOffset, vertexCount, reached}` (`id` is the
pilot's public comp_pilot id, the one the score API carries; the viewer adds
`rank` and `score` from the published scores) plus
optional `task.turnpoints[]` (projected `x/z`, radius, type, name, `alt` from
the waypoint's altSmoothed), `task.sssIndex` and `task.goalLine` (the goal
LINE's two endpoints, projected `{x1,z1,x2,z2}`). `reached` is the pilot's
turnpoint sequence from GAP scoring — `{tp, t}` pairs on the tRel clock — so
the viewer can resolve each pilot's *next* turnpoint at any replay time; with
the turnpoint altitudes it drives the callout's required-glide readout
(`requiredGlideToTarget` in the engine, the same reading as the 2D analysis
map's HUD).

`tracks.bin.gz`: gzip of one interleaved `Float32Array`, **4 floats per vertex**
`[x, y, z, tRel]`, pilots concatenated in `pilots[]` order. Per-vertex pilot
index, colour and vario are **derived at load** (not stored) to keep it minimal
(~4.6 MB raw → ~3.0 MB gzipped for 287k vertices).

Loaded via `res.body.pipeThrough(new DecompressionStream("gzip"))` straight into
a `Float32Array` — no unzip library. (Has a fallback for servers that
transparently gunzip.)

---

## 4. Key decisions

- **Raw Three.js, no R3F.** One merged `LineSegments` + a custom `ShaderMaterial`
  animated by a single `uTime` uniform (comet-tail fade + future-discard per
  vertex). Scrubbing is `uniforms.uTime.value = t` — zero CPU per frame.
- **Markers** are an `InstancedMesh` of cones, CPU-lerped each frame and oriented
  along velocity.
- **Altitude source:** GPS (the airScore-generated IGC files have pressure alt =
  0). `alt0` = min altitude, so the scene floor sits at y=0.
- **Origin:** mean of pilots' first fixes (takeoffs).
- **Ranks and results come from the published scores, never the bundle.**
  The viewer fetches `GET /api/comp/:id/task/:id/score`, the endpoint the
  scores page reads, and pairs each result to its track by the pilot's public
  id (`replay/published-scores.ts`). So the replay cannot disagree with the
  scores page, for a GAP task or an open-distance one. The legend sorts by
  rank and shows each pilot's rank chip (the same badge as their cone) and
  result: whole points for GAP, a distance in the reader's unit for open
  distance.
  - A rank is the pilot's rank in their class, as published. A task with two
    classes has two pilots ranked 1.
  - A pilot with no published result has no chip. A failed score fetch leaves
    every pilot without one; the replay still plays.
  - The sample route's URL holds no ids, so its response names its task in an
    `X-Replay-Task` header (`<comp id>/<task id>`).
  - Until 2026-12 the pack ranked the field itself with one GAP run, whatever
    the competition's format. An open-distance task scored 0 for every pilot,
    and every pilot wore rank 1.
- **Pilot colours hash the name** (`colorForName` in `track-packer.ts`), not the
  roster index, so a pilot keeps the same colour across rebuilds even if the
  field changes. FNV-1a → hue, with the saturation/lightness bands the old
  roster palette used so it stays visually consistent. Trade-off: hashing can occasionally put
  two pilots on near-identical hues (the golden-angle palette guaranteed maximal
  separation) — name-stability was judged worth it. Run `bun run build-3dvis`
  to inspect the manifest after touching the colour logic.

---

## 5. Gotchas & learnings (the expensive ones)

### 5.1 Coordinate handedness — use North = −Z

The single biggest bug. Projecting with **North = +Z** in a right-handed Y-up
Three scene is a *left-handed geographic* frame: a plain camera facing north
renders **East on the LEFT** — the whole abstract scene is mirrored E–W. It hid
for a long time because trails and cones are symmetric, and the Mapbox backend's
model matrix happened to compensate; the tell was turnpoint *positions* (ELLIOT
is east of CUDG in reality).

**Fix:** geographically-correct right-handed ENU in the packer:
`x = (lon−lon0)·mPerDegLon` (East = +X), `z = (lat0−lat)·mPerDegLat`
(**North = −Z**), `y = alt−alt0` (Up = +Y). Then a north-facing camera shows
East on the right.

The brief explicitly warned about this ("North ends up pointing toward the
default camera; flip the sign of z … the #1 source of 'why is everything
mirrored' confusion"). Believe it. **Verify E/W against the satellite map, not
against symmetric trails.**

### 5.2 Mapbox container collapses to 0 height

Mapbox adds the class `.mapboxgl-map { position: relative }` to its container,
which **overrides a Tailwind `absolute`**. With `position: relative`, `inset-0`
no longer resolves a height → the container collapses to 0 → the map renders
**solid black** (the abstract Three canvas was immune because it sets its own
pixel size). Fix: give the map container an explicit `h-full w-full`, never rely
on `absolute inset-0` for a Mapbox container.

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
- With North = −Z this model matrix is a **reflection (det < 0)** — but it
  **cancels Mapbox's own north-up mercator flip**, so the visible chirality
  matches the abstract backend. Net result: positions correct in both, and text
  labels need **no per-backend flip**.
- mapbox-gl v3.25 custom-layer render signature is still `(gl, matrix:number[])`
  for mercator; `map.redraw()` does **not** exist (use the internal `_render(0)`
  if you must force a synchronous frame).
- Anchoring `originMerc` at `alt0` reconstructs true MSL automatically, so the
  same asset works for both backends with **no absolute-altitude regen**.
- `setStyle()` wipes all sources/layers (DEM, sky, custom layer) and the
  `style.load` handler must re-add them every time; only frame the camera on the
  first load so style switches keep the view. Reuse the `WebGLRenderer` across
  switches (the GL context persists). Switching raster↔vector styles logs a
  benign `"style diff … Rebuilding"` warning.

### 5.4 InstancedMesh per-instance colour → do NOT set `vertexColors: true`

Use a plain `MeshBasicMaterial()` + `mesh.setColorAt(i, c)`; the renderer applies
`instanceColor` itself. Setting `vertexColors: true` makes the shader multiply by
the geometry's `color` attribute, which a `ConeGeometry` doesn't have → it
defaults to (0,0,0) and **every instance renders black**.

### 5.5 `scene.fog` darkens lit materials but not ShaderMaterials

Fog faded the (Lambert) marker cones to near-black at competition-scale distances
while the (ShaderMaterial) trails stayed bright. Dropped the fog and made markers
unlit `MeshBasicMaterial` (reads pure pilot colour from any angle anyway).

### 5.6 `gl.LINES` width is capped at 1px

`linewidth` is ignored on most platforms. To make trail width adjustable, render
the fixes **additionally as round `Points`** sized by a `uWidth` uniform
(`gl_PointSize`), layered over the thin connecting line (the line fills gaps when
zoomed in; the points give thickness; overlapping round dots merge into a smooth
thick ribbon). The points reuse the trail vertex shader and **share its uniforms
object**, so time-fade/colour/visibility/highlight all apply for free. (The
brief's "v2" alternative is `Line2`/`LineMaterial`, a bigger rewrite.)

### 5.7 Ground text labels — orientation is fiddly

Turnpoint names are canvas-texture planes laid flat (`rotation.x = −π/2`) with a
fixed orientation (North up, reading W→E), so they're upright facing north and
upside-down from the south (not billboards). After the North = −Z fix both
backends share chirality, so **no per-backend flip is needed** (an earlier
version needed one — that was a symptom of the handedness bug). When verifying
text orientation, symmetric glyphs (E/I/O) hide flips — **check L and T**, and
read on the high-contrast Dark map style zoomed in.

### 5.8 Vertical exaggeration applied per-object (on purpose)

Not a single group scale. Trails: `uVScale` in the vertex shader; markers:
`y *= vScale` in JS (keeps the cone shape); cylinder walls: `scale.y`. This keeps
every host transform **uniform**, so neither backend has to deal with a
non-uniform scale (which would shear the marker cones). Mapbox terrain
exaggeration is kept equal to `vScale`.

### 5.9 Local time — tz-lookup from the task location

IGC fixes are UTC and the comp's timezone isn't in the data. Resolve the IANA
zone from the task location with the engine's `src/timezone.ts` helper
(**`tz-lookup`**, pure JS, ~70 KB — runs in the Worker, bun and the browser;
kept out of the engine's main index so browser bundles never pay for it) and
store `manifest.timezone` (e.g. `Australia/Melbourne`). At runtime the Worker
prefers the comp's stored `timezone` setting (derived on route save,
organiser-overridable) and derives only as a fallback. The viewer formats with
`Intl`, which applies the correct DST offset per fix date. Compute the zone
*label* at the comp date, not today's, or the abbreviation is off by an hour
across a DST boundary.

### 5.10 Headless preview can't screenshot Mapbox — use Playwright

The `preview_*` harness reports a `0×0` viewport, suspends `requestAnimationFrame`
(so Mapbox never auto-paints), and Mapbox's canvas is `preserveDrawingBuffer:false`.
Result: Mapbox screenshots as black even when it works. **`_render(0)` + `gl.readPixels`
gives FALSE POSITIVES** (it reads the off-screen backbuffer, not the composited
canvas — it once "confirmed" a black map as working). Verify Mapbox with the
Playwright MCP (`browser_navigate` + `browser_take_screenshot`): real viewport,
live rAF. The abstract Three view does screenshot fine in the preview harness.

Also: suspended rAF in a hidden tab means a backgrounded-then-resumed tab gets a
huge first `dt` → clamp `dt` in the playback loop (`Math.min(dt, 0.1)`).

### 5.11 Matching OrbitControls mouse/touch to Mapbox — don't fight the built-in swap

We want both backdrops to feel identical: **drag pans, Ctrl/⌘+drag orbits**
(Mapbox's default), and Shift+drag (Mapbox box-zoom) does nothing here. Three
non-obvious facts made this a multi-attempt fix:

- **OrbitControls already swaps PAN↔ROTATE while a modifier is held.** When the
  resolved mouse action is `ROTATE` *and* `ctrlKey/metaKey/shiftKey` is down, it
  deliberately switches to PAN (and `PAN`+modifier → ROTATE). So forcing
  `mouseButtons.LEFT = ROTATE` on Ctrl is *wrong* — OrbitControls swaps it right
  back to PAN and you never orbit. **Fix:** set both `LEFT` and `RIGHT` to `PAN`
  and let the built-in swap produce the orbit. No per-event remapping.
- **macOS delivers Ctrl+click as a right-click** (`button === 2`). That's why
  `RIGHT` must also be `PAN` — otherwise Ctrl+drag on a Mac lands on the RIGHT
  slot and the swap never runs. (This burned a whole "it doesn't orbit at all"
  round; the user was on a Mac.)
- **Swallowing Shift+drag needs a capture listener on the canvas's _parent_.**
  A capture listener on the canvas itself does **not** beat OrbitControls: when
  the canvas is the event target, all its listeners fire in registration order
  (capture flag ignored), and OrbitControls registered first. Listen on the
  parent in the capture phase and `stopPropagation()` before the event ever
  descends to the canvas.
- Touch: `touches.ONE = PAN`, `touches.TWO = DOLLY_ROTATE` to mirror Mapbox
  (one finger pans, two fingers orbit + pinch-zoom).

Verify with Playwright `browser_run_code_unsafe` driving real `page.mouse` +
`page.keyboard` with modifiers; assert on `controls.getAzimuthalAngle()` /
`getPolarAngle()` (expose `controls` on `window` under `import.meta.env.DEV`).
Comparing the compass transform *string* is too noisy — parse the bearing number.

### 5.12 Free-look follow — track the pilot's delta, don't snap onto it

The first follow implementation set `controls.target = pilot` every frame, which
fights the user: any pan is overwritten next frame. The wanted behaviour is
"keep the pilot wherever it is on screen when the follow starts (or after I
pan/orbit)". Implementation: on the first follow frame **anchor** the pilot's
position without moving the camera; each later frame shift **both** `target` and
`camera.position` by the pilot's movement since the last frame
(`sample.pos − lastPos`). The camera↔target offset is never touched, so
pan/orbit/zoom all persist and the pilot stays pinned. Re-anchor (don't apply a
delta) when the followed pilot changes or goes inactive, to avoid a jump. Same
idea on terrain: `map.setCenter(center + pilotDelta)` reading the live centre
first so user drag survives. (Verified: pure follow pins the pilot to the exact
pixel; only transient OrbitControls damping causes a few px of settle after an
orbit/pan.)

**Terrain follow must YIELD to gestures.** Mapbox's `setCenter` wraps `jumpTo`,
whose first act is `stop()` — and `stop()` cancels the active gesture handlers.
Per-frame recentring therefore made **touch pan/orbit impossible while
following** (mouse drags mostly survived because they re-establish on every
mousemove; touch gestures are stateful and died continuously — it even fired
with playback paused, since the delta-zero case still called `setCenter`).
Fix (see `terrain-follow.test.ts`): keep the follow anchor fresh every frame
but skip `setCenter` when (a) the delta is zero, (b) any pointer is down on the
map (counter: container `pointerdown` / window `pointerup`+`pointercancel`, so
a finger released off-map can't leak it), or (c) `map.isEasing()` — our own
orientation presets, which the per-frame `stop()` used to kill too. Use
`isEasing()`, not `isMoving()`, in that guard: `isMoving()` could in principle
report the follow's own jumpTo and starve it. Because the anchor keeps
tracking during the gesture, the follow resumes from the pilot's live position
with no jump. The abstract backend needs none of this — OrbitControls deltas
compose with the follow shift naturally.

### 5.13 Orientation presets (compass / top / side) — drive OrbitControls via Spherical

Compass-click = north-up, plus Top/Side buttons. There's no `setAzimuthalAngle`
on OrbitControls, so tween in `render()`: read the current camera→target offset
into a `THREE.Spherical`, lerp `theta`/`phi` (ease-in-out cubic) keeping
`radius`, then `camera.position = target + offset.setFromSpherical(s)`. **θ = 0
is north-up** (camera due south of target, looking north) — matches
`getBearingDeg`'s `atan2(dir.x, −dir.z)`. Top = `phi ≈ 0.02`, Side =
`phi = maxPolarAngle`. This coexists with damping (`controls.update()` recomputes
its spherical from the position we set, with zero user input) and with follow
(the tween sets position relative to the follow-shifted target). These presets
deliberately **keep** the active follow; only Reset clears it. Terrain uses
`map.easeTo({ bearing/pitch })`.

### 5.14 Optimised task line — pre-project at build time, not runtime

The viewer draws the same optimised (shortest) task line as the 2D analysis map.
`calculateOptimizedTaskLine(task)` returns **lat/lon** tagging each cylinder
edge, but the runtime has no lat/lon task (only the ENU manifest), so we run the
optimiser in `packTracks()` and store the result pre-projected into ENU as
`manifest.task.optimizedPath: {x,z}[]` (same `projX/projZ` as the turnpoints).
`FlightScene.buildOptimizedPath()` then draws it as a flat line in the
regular-turnpoint amber (`regularTurnpointColor`, `0xfbbf24`/`0xb45309`), with
flat amber chevron arrowheads at each leg midpoint rotated by
`rotation.y = −atan2(dz, dx)` to show course direction (legs shorter than the
arrow are skipped). It lives in the shared `FlightScene.group`, so both backends
get it for free; `depthTest: false` keeps it over the terrain like the rings.
**The line starts at the takeoff centre, not an edge**, when turnpoint 0 is a
`TAKEOFF` — FAI treats a takeoff as a fixed point (`firstTurnpointRadius` → 0),
and this matches the 2D analysis map exactly. Don't "fix" it to start at the
SSS edge; it's intentional and rule-correct.

### 5.14b Backdrop/theme switches hand the camera over (ViewState)

Switching abstract ↔ map (or rebuilding for a theme change) used to snap to
each backend's default framing — a jarring loss of continuity. Both camera
models reduce to the same five numbers, so `rebuild()` captures a
backend-agnostic **`ViewState`** from the outgoing backend and seeds the
incoming one (`setInitialView` before `mount()`, applied instead of the
default whole-task framing): look-at point in local ENU (`y` = 0 from the
map side — it has no elevated look-at), `bearingDeg`, `pitchDeg` (0 =
straight down, Mapbox convention; abstract's polar angle maps 1:1, clamped
to Mapbox's 85° max), and **`mpp`** (metres per pixel at the view centre) —
which carries the zoom without either side knowing the other's projection.
Abstract: camera distance `= mpp·viewportH / (2·tan(fov/2))`, azimuth
`θ = −bearing` (θ grows counter-clockwise, bearing clockwise). Map:
`zoom = log2(40075016.686·cos(lat) / mpp) − 9` — the exact inverse of its
`getMetresPerPixel`. Round-trip pinned by `terrain-view.test.ts`; the
abstract path is exercised by every theme switch (verified: bearing and
scale-bar width survive a rebuild).

### 5.15 Per-pilot metrics overlays — DOM, not in-scene sprites

Rank badges on the cones and the follow callout are **DOM elements positioned
from `projectToScreen` every frame**, not THREE.Sprites. Reasons:

- The terrain backend bakes the whole view into `camera.projectionMatrix`
  (mercator bridge, §5.3), so sprite billboarding — which reads the
  model-view matrix — mis-orients there. DOM overlays sidestep this entirely
  and behave identically on both backends.
- DOM text is crisp at any zoom, styleable with Tailwind, and free to layer
  (z-index) against the other chrome.

The viewer emits a per-frame `onFrame(samples: PilotScreenSample[])` callback
with every pilot's projected screen position + live metrics; the array is
**reused across frames** (no allocation). Picking (`pickAt`) shares those same
projections. Click-vs-drag on the canvas is discriminated by pointer travel
(≤5 px = click; primary pointer only, so multi-touch gestures never count).
A click on a cone follows that pilot; a background click toggles play/pause
(suppressed when it's dismissing the open control drawer), as does Space
(unless a form control has focus).

**Ground speed and climb are averaged over a fixed window** in `samplePilot`
(`METRIC_AVG_SECONDS` = 20 s of flight time, independent of playback speed —
the readout is labelled "(20s avg)"). The jitter this fixes is *not* sensor
noise: at 16× the display replays the pilot's genuine within-thermal-circle
oscillation (climb really does swing −3 → +1 around each ~20 s circle, i.e.
flicker at ~0.7 Hz on screen). A fixed window was chosen over scaling with
playback speed deliberately: a "20 s average climb" means the same thing at
1× and 240×, which is what you want for judging how well a thermal is going.
Speed is the horizontal *path length* over the window — a straight-line
delta reads near zero while circling. Glide ratio is derived as
`speed / -climb`, shown as `∞` when level/climbing and capped (>40 → `∞`).
On top of that the callout digits repaint at most ~1×/s during playback
(live when paused or on pilot change); altitude stays per-frame (it's steady
by nature).

**Two conditional readouts sit beside those four.** **AGL** is
`altMsl − groundElevation` from the *active backend's* DEM
(`ReplayViewer.groundElevationAt` → `Backend.groundElevation?`, which only
`terrain-backend.ts` implements), clamped at 0 because GPS altitude and the
DEM disagree by a few metres right at the surface; on the abstract backdrop
there is no ground, so the row hides rather than lying. **Required glide** is
`requiredGlideToTarget` against the pilot's *next* turnpoint, resolved from
the manifest's `reached` sequence and turnpoint `alt` — the same reading as
the 2D analysis map's HUD (§3). Its row is revealed once, at load, only when
some turnpoint carries an altitude; imported tasks without them never show it.

**The climb readout is a vario gauge, not just digits**: a half-dial
(−4…+4 m/s) whose needle shows the *near-instantaneous* climb (fixed ±3-fix
window, `climbInst`) at full frame rate — flicker is intentional — drawn over
a phosphor trail of its last ~3 s of positions fading like a radium dial, so
the flicker's spread reads as a glowing variance band while the digit beneath
stays averaged. Implementation note: the trail is a ring buffer of needle
angles redrawn from scratch each frame; do NOT fade with
`destination-out` fills — 8-bit alpha rounding leaves permanently stuck ghost
pixels at low alpha. The trail resets on pilot switch.

The callout is draggable (pointer capture on the bubble, clamped to the
viewport, position persisted in `localStorage`), with an SVG leader line that
exits the bubble's nearest edge and ends in a dot on the pilot's cone —
hidden when the cone is off-screen or under the bubble.

The callout is the **single metrics surface**: hovering any cone shows that
pilot in it (a live preview — no floating tooltip beside the pilot, so the
racing stays unobscured), and clicking pins the followed pilot. The ✕ (stop
following) is hidden during hover-only previews. The old `#tooltip` element
remains only for the gaggle-ribbon hovers (GaggleUI).

**Theme (dark / light / auto)**: a switch in the control drawer, stored as
`theme` in the same `glidecomp:preferences` record ('system' = auto, follows
`prefers-color-scheme` live; **auto is the default** when nothing is stored). Light mode uses an **off-white** background
(`#f2f0e9`, deliberately not full white). Mechanics: main.ts toggles a
`light` class on `<html>`; the page's own `<style>` defines `--rp-*` tokens
plus scoped remaps of the dark slate utilities the markup uses (the page is
standalone, so remapping beats duplicating a light class next to every
utility). The gauge canvas reads the `--rp-*` tokens so it follows. In-scene
furniture (clear colour, grid, ground/gaggle labels, the vario-ramp zero via
a `uVarioZero` uniform) follows the theme **only on the abstract backdrop**,
which is rebuilt in place on switch — on terrain the backdrop is map
imagery, so the scene always builds dark-styled there. The saved theme is
applied to the chrome at the top of main() so light users don't get a dark
flash during load.

**Units** honour the same preferences as the analysis page: the `config`
singleton (`analysis/config.ts`, localStorage key `glidecomp:preferences`,
cloud-synced by `auth/preferences-sync` when a signed-in page runs — its
`schedulePush` no-ops on this no-auth page, so replay edits persist locally
and upload on the next authed page load). A "Units" section in the control
drawer edits them via `config.setUnit`; `onUnitsChanged` refreshes every
unit-bearing surface — callout digits (repaint forced past the 1 s throttle),
gauge dial labels (dial range stays ±VARIO_MAX m/s to match the colour ramp;
only the −max/0/+max labels convert), colour-scale legend, and the scale bar
(nice-number ladder computed in the chosen distance unit, with a `ft`
sub-unit for short bars in `mi` mode).

### 5.16 Scene bounds are the unit of scale — clip them to the task

`FlightScene` derives `extentXZ` and `center` from the packed track bounds,
and roughly everything sized in the scene reads them: the abstract backdrop's
grid and camera distance, the marker cones, the turnpoint and start/goal
labels, the gaggle hull padding and count-label width. So bad bounds are not
"a bad initial view" — every one of those sizes is wrong together.

Taking the bounds from the tracks alone makes them only as trustworthy as the
worst file anyone uploaded. **One track from another day and another country
put a task's extent at 2,225 km against a real field of 28 km**: every pilot
collapsed into a five-pixel smudge and the marker cones grew to 27 km across.

Two defences, at the two ends:

- **Worker side — never pack it:** `visualization.ts` packs
  only *drawable* tracks — a track whose stored data-quality report hard-failed
  is not this flight (S7A §4.4.2), so it is not drawn any more than it may be
  scored. Two rules carry over from scoring: an organiser's `quality_override`
  reinstates it (§4.4.6), and a track with **no** stored verdict is UNKNOWN,
  never assumed bad, so it stays in. The verdict is therefore a cache-key input
  too — see §8.
- **Viewer side:** `replay/scene-bounds.ts`'s `clipToTask(trackBounds, task)`,
  read by `flight-scene.ts`, clips the track bounds to the task's own turnpoint
  box grown by `TASK_BOX_SLACK` (50% of the box's longest side, applied equally
  on both axes so a narrow task still has room across its short side). The
  turnpoints come from the task definition, so a pilot's file cannot corrupt
  them. Pilots legitimately fly outside the box — a launch outside the first
  cylinder, a glide past goal, a land-out — hence slack rather than a hard clip.
  With no usable box (no turnpoints, or a box under `MIN_TASK_BOX_M` = 1000 m,
  which is a point rather than a task) it returns the track bounds unchanged:
  clipping onto a point would leave the field off-frame, a worse failure than
  the one this guards. Pinned by `scene-bounds.test.ts`.

### 5.17 Thermal columns — the measured shapes, drawn in the replay

`replay/thermal-layer.ts` renders the stored `ThermalShapeSummary` list
(summaries only, no point clouds — see [docs/thermal-shapes.md](thermal-shapes.md))
as in-scene geometry:

- **one ring per 100 m altitude band**, centred on that band's measured core
  and drawn at its `coreRadius` (the working radius), so the stack of rings
  *is* the column and a leaning stack is a leaning thermal;
- **the core axis** as a line through the band centres;
- **octahedron feeders** for bands carrying **two or more** sub-cores — a
  single sub-core is just the core, so only 2+ are drawn.

The "point cloud" role is played by the pilots' own trails: scrub into a
thermal's window and the trails spiral up through the rings.

**Time behaviour** is opacity only, so a frame costs nothing but writes. A
column is at `ACTIVE_OPACITY` while the clock is inside its window ±
`ACTIVE_PAD_S` (120 s) and drops to `GHOST_OPACITY` outside it, so the day's
thermals appear and die as the field found and left them. A highlighted
column stays at full strength and pushes every other one to
`DIMMED_OPACITY`. Vertical exaggeration follows the per-object rule (§5.8):
every y is `baseY × vScale`, re-applied in `setVScale` — never a group scale.

**Viewer API** (`replay-viewer.ts`): `setThermalShapes(shapes)` builds the
layer, `setThermalsVisible(v)` shows/hides it, `setThermalHighlight(id)`
emphasises one (`-1` clears), and `frameThermal(id)` flies to the column's
mid-height centre from the south. `frameThermal` floors its zoom on
`FlightScene.markerSpan`: a column is a kilometre or two across and a marker
is a fixed fraction of the *whole* task, so on a big task a tight frame ends
up inside a cone — a wall of flat colour with no thermal visible.

**Chrome and fetch.** The drawer's `#thermalPanelWrap` section (a show/hide
toggle, a `<select>` of columns labelled "time · N pilots · altitude band",
and a caption) starts `hidden`. `main.ts` fetches the task's task-analysis
report *after* load, never blocking, and only reveals the section when that
report answers with shapes — so **sample mode shows nothing** (the fetch
needs `?comp=`/`?task=` and returns null without them), and neither does a
task with no shapes or a pre-v20 report. The store is stale-first and never
computes on the request path, so a cold task answers `pending`: the fetch
retries **6 times at 5 s** before giving up. A network error returns null
immediately rather than retry-storming. Multi-class tasks answer one report
per class; the largest class is taken, matching the field the bundle mostly
shows.

**`?thermal=<id>` is a first-class URL parameter.** The analysis page's
"Watch this thermal in the 3D replay" link appends it
(`react/pages/TaskAnalysis.tsx`). Parsing lives apart from the entry
point in `replay/thermal-link.ts` (`parseThermalParam`) for one reason worth
saying out loud: `URLSearchParams.get()` answers `null` for an absent param
and `Number(null)` is `0` — a perfectly good thermal id — so a naive
`Number(get(…))` makes **every** plain replay load open as a deep link into
thermal 0. An absent param must read as "no deep link". Selecting a column in
the drawer writes the param back with `history.replaceState`, so **the
selection IS the shareable link**; picking "All thermals" removes it.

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
exactly those bindings — desktop only (`hidden md:grid`), because shortcuts
only matter with a physical keyboard.

Two guards keep the page from stealing keys it has no right to. A chord with
`meta`/`ctrl`/`alt` returns immediately — those belong to the browser and the
OS. And a focused `<input>`, `<select>` or `<textarea>` owns *all* its keys
(arrows move the scrubber and the speed list), while a focused `<button>`
owns only `Space` — which the browser turns into a re-click of that button.
Everything the handler does act on calls `preventDefault()`, so `Space` never
scrolls the page.

### 5.19 Collapsible timeline — and why the compass moved to the top right

`#timelineCollapse` (the ▾ chevron above the timeline's right edge) toggles a
`collapsed` class that hides every control marked `.tl-chrome` — play/pause,
clock, speed, ⌨ button, gaggle ribbon, and the panel's own background — down
to the bare scrubber floating over the scene. The chevron itself sits outside
the controls row (so phones don't overflow) and stays put as the way back;
playback still works through `Space` and canvas clicks. The choice persists in
`localStorage` under `replay.timelineCollapsed`, wrapped in try/catch so
private mode just doesn't remember it. Collapsing also closes the shortcuts
popover, whose ⌨ toggle just went away with the panel.

The same change moved the **compass and scale bar to the top right, under the
drawer's toggle** (then ☰, now ⋯ in the page bar): they used to sit near the bottom timeline, whose height *varies*
with the gaggle ribbon, and it was covering them. Both are desktop-only
(`hidden md:flex`) to save space on phones. (§5.13's compass note is about the
orientation-preset maths, which is unaffected.)

### 5.20 The page bar — the app's three slots, floating over the scene

Issue #869 gave the replay the bar every other page has (#863). It took the
places of the top-centre breadcrumb pill and the ☰ button:

- **Left, the way out:** a link back to the task page (`Back to Task 1
  (Open)`), or to Home for the sample. The installed app has no browser Back,
  so this link is the only way back there.
- **Centre, where you are:** "3D replay" over the trail. The title menu is a
  native `<details>`, the same as the content pages' bar
  (`static/src/components/SiteHeader.astro`), so it opens with no script.
  `setupBarMenu()` adds Escape, a click outside and focus leaving. The trail
  is built with `compPath`/`taskPath` from `react/lib/slug.ts`. The links
  work at once under the generic names "Competition" and "Task". One public
  comp fetch then gives them their real names.
- **Right, what you can do:** ⋯ opens the control drawer. The drawer is
  `z-[60]` above the bar's `z-50`, so ⋯ stays in its slot under the drawer
  and the title does not move.

The bar floats as glass pills (the owner's choice) and does not take a solid
strip: the scene shows between the pills, and the header takes no pointer
events. The callout's default position moved down to `top: 64px`, below the
bar. A tap on the scene that closes the title menu does not also start
playback (`onPickPilot` checks `barMenu.open`), because the menu closes on
`click` and the pick fires on pointer-up first.

The same change brought the chrome up to the standard's sizes (#860 §1, §5):

- Every control is 44 px on a coarse pointer and at least 24 px on a mouse.
- Text is at least 11 px. It was mostly 10 px.
- Selects and the pilot search are 16 px on a phone, so iOS does not zoom on
  focus.
- The viewport no longer sets `maximum-scale`, so pinch-zoom works on the
  page chrome. The canvases set `touch-action: none`, so the scene keeps its
  gestures.
- A pilot row in the list now follows on a tap anywhere in the row. Before,
  only the name was a target.

To make room for the larger "Climb" readout, it now sits under the dial
instead of over the dial's ±4 labels. The callout is `w-56`, and the gauge
keeps its 168 px canvas.

---

## 6. Performance notes

- ~287k vertices, one merged `LineSegments` draw call — trivial for the GPU
  (fill-rate bound from overdraw, not vertex bound).
- The per-frame cost is just ~32 marker lerps + uniform updates. Keep the rAF
  loop allocation-free: reuse a single `MarkerSample[]` and scratch `Vector3`s,
  cache the mercator model matrix (rebuild only on `vScale` change), and don't
  project the hovered marker twice.
- Pilot picking is screen-space nearest-marker (project all markers, pick within
  ~20px) — no raycasting/GPU-picking needed at this scale.

---

## 7. Possible follow-ups

- **Thick presentational strokes** via `Line2`/`LineMaterial` (true pixel width,
  no point-bead artefacts) — would need the `uTime` clipping ported into
  `LineMaterial`'s shader, or one draw call per pilot.
- **Vario as a 5th packed float** instead of deriving it at load (the brief's
  option) — currently smoothed in `track-data.ts`.
- **Task geometry depth** — turnpoint rings sit at `alt0`, not draped on the DEM;
  could query terrain elevation per turnpoint.
- ~~**Worker preprocessing**~~ — *done*: the packer runs in the competition-api
  Worker at request time (KV-cached), serving a single bundle; see *Sample
  competition* below.
- **Follow-cam smoothing**, colour-by leader-gap, airspace volumes.

---

## 8. Sample competition (Worker-served data)

The replay is fed by a **real competition in the database** rather than a static
file, so any user can view it and the same path serves any comp task.

- **Source:** `web/samples/comps/corryong-cup-2026-open-t1/` (33 IGC + `task.xctsk`)
  — the first task of the bundled Corryong Cup 2026 comp; `sample-3dvis` serves
  the earliest task by date. See the CLAUDE.md "Updating bundled data" notes for
  the full open/floater multi-class layout.
- **Seed:** `bun run seed` seeds every bundled comp; `bun run seed
  corryong-cup-2026` just this one (`--remote` for production). Idempotent — the
  comp is found by name (`SAMPLE_COMP_NAME` = "Corryong Cup 2026", shared in
  `web/workers/competition-api/src/sample.ts`); reruns wipe that comp's tasks /
  pilots / tracks (D1) and IGC objects (R2) and rebuild under the **same
  comp_id**, so a messed-with sample is fixed back up. It's a public comp
  (`test = 0`), single class `open`. Because
  the lookup is by name, renaming `SAMPLE_COMP_NAME` needs a matching `UPDATE
  comp SET name=…` on any already-seeded database, or the seeder inserts a
  duplicate under a new comp_id and `sample-3dvis` 404s.
- **Endpoint:** `web/workers/competition-api/src/visualization.ts`
  (`buildTask3dvisBundle`) + `routes/visualization.ts`. Mirrors `scoring/`:
  fetch `task_track` rows → drop the tracks a HARD quality check withheld
  (§5.16) → R2 `get` → gunzip → `packTracksFromIgc` → gzip data → frame the
  bundle → cache in KV under `3dvis:v4:<taskId>:<hash>`.
  - The hash covers the task's `xctsk`, the comp timezone (baked into the
    manifest, so an organiser override must invalidate the bundle), each
    track's id + `uploaded_at` + `quality_override`, **and each track's stored
    data-quality report**. The verdict has to be in there because neither half
    of it moves the rest of the key on its own: a verdict is computed *later*
    than the upload it judges, so `uploaded_at` is unchanged when a track
    first becomes withheld, and an organiser reinstating one touches only
    `quality_override`. Hashing the whole report is the cheap way to be
    exactly right — any change to any finding moves the key.
  - The version prefix is its own invalidation lever, bumped whenever the
    bundle's *shape* changes under an unchanged hash. `compute3dvisCacheKey`
    records the history: **v2** when the manifest gained `task.goalLine`,
    **v3** when it gained per-pilot turnpoint reach times, turnpoint altitudes
    and `task.sssIndex` (the required-glide readout), **v4** when withheld
    tracks stopped being packed — every bundle cut before that still carries
    them.
- **Timezone:** the manifest carries the comp's IANA zone from `comp.timezone`
  (migration 0011: derived from the task location on route save via the
  engine's `tz-lookup` helper, organiser-overridable in Competition Settings —
  see #269). When the column is unset (comps predating it) the Worker derives
  the zone from the task's first turnpoint at bundle-build time. Without
  either, the viewer falls back to the browser zone.
- **Frontend:** `loadTracksBundle` in `track-data.ts` (one fetch, split manifest
  from gzipped data) → `ReplayViewer.loadBundle`. `replay/main.ts` builds the URL.
- **Entry points:** exactly two links in the app, both from the SPA, and both
  passing real ids — the in-app path never needs `sample-3dvis`. The
  parameterless `/replay` (→ `sample-3dvis`) is reachable by typing the URL;
  **the homepage does not link to it**.
  - The **task page** (`src/react/pages/TaskDetail.tsx`) → "3D replay",
    `/replay?comp=<id>&task=<id>`. Gated on `replayAvailable`, which
    `ScoresSection` reports once the task has scoreable tracks, so the button
    appears only when there is something to replay.
  - The **task task-analysis page**
    (`src/react/pages/TaskAnalysis.tsx`, via `ThermalsPanel`) → "Watch
    this thermal in the 3D replay" on the selected thermal, which appends
    `&thermal=<id>` (§5.17) and opens in a new tab.

---

## 9. Conventions to keep

- Local ENU frame: **X = East, Y = Up, Z = South (North = −Z)**, right-handed.
- `mapbox-gl` stays lazy-imported (terrain-backend only); keep style/data lists
  in dependency-free modules so they don't drag the chunk into the initial load.
- Verify map/geography changes in a real browser (Playwright), and check E/W
  against the satellite imagery.
