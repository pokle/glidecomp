# Thermal shapes

Each competition task is a natural experiment: many pilots climb the same
thermal, so pooling every pilot's track through one climb reconstructs the
thermal itself. The idea comes from Tomas Suchanek's thermal model in *Secrets
of Champions* (Pagen): a thermal has mass, so it stands against the wind like a
tethered balloon — it leans downwind, and the lift is strongest near the sharp
upwind edge. The archive data supports both claims (see "What the archive
says" below).

Everything is **measured, never modelled**: no fitted lift profile, no assumed
symmetry. Where the sampling is too thin, a band is dropped rather than
invented.

## How a shape is measured

`web/engine/src/analysis/thermal-shape.ts`, on top of the shared-thermal
clustering (`shared-thermals.ts`) and the circle detector.

1. Cluster every pilot's thermal segments into shared thermals (space + time
   union-find). Because the linking is transitive, a soared ridge chains into
   one 2 km "thermal" and a house thermal into an 80-minute blob — so clusters
   that are too elongated (> 1 km along their principal axis) or too
   long-lived (> 30 min) are **split recursively** at the widest gap along the
   offending axis.
2. Pool the fixes of every use, with a smoothed vario per fix (±2.5 s window).
3. Cut the pool into 100 m altitude bands. A band's **core** is the
   lift-weighted centroid of its fixes — so the band-by-band core positions
   trace the lean, and everything computed *around* the core (sector roses,
   radii) is normalised for lean, and for drift between bands. Drift WITHIN a
   band is not removed: a true 60 m circle in 5 m/s wind reports a 93–156 m
   working radius. On real data the pooled radius barely moves (144 vs 147 m;
   [engine review](2026-10-20-engine-code-review.md)).
4. Per band: working radius (lift-weighted RMS), extent radius (p90 of all
   fixes), mean/max climb, 8-sector lift rose, and **sub-cores** (union-find
   clusters of the strongest fixes — two or more in one band are separate
   feeders that had not merged yet).
5. Per thermal: the **lean** (weighted fit of band cores vs altitude, with a
   `confounded` flag when altitude and time correlate > 0.85 across the pool —
   a field climbing as one wave cannot separate lean from drift), the
   **wind** (per-circle estimates: direction from the vector mean, speed from
   the median magnitude — a vector mean's length collapses with scatter and
   would misreport a windy day as calm), and the **strongest side**.
6. Per pilot: `pilotClimbs` (added in `TASK_ANALYSIS_VERSION` 21) —
   min/median/max of that pilot's smoothed vario samples in the thermal,
   parallel to `pilots`. Optional in the type, so payloads stored before the
   bump still parse; a UI hides the table rather than failing.

## Storage and surfaces

- The task-analysis report carries `thermals` — summaries only, no point
  clouds — capped at `MAX_THERMAL_SHAPES` with `totalShapeCount` recording the
  census (a UI must say "top N of M", never present the cap as the census).
  Added in `TASK_ANALYSIS_VERSION` 20; stale-first storage, ETag, SSR seed
  and invalidation all ride the existing `task_analysis` machinery.
- Each summary names **where** the thermal was (`place`, version 32,
  `analysis/thermal-place.ts`), at its mean position, against the task's
  turnpoints. The first rule that fits wins:
  1. Inside a cylinder: the turnpoint's name. Where cylinders overlap
     (launch and an exit start), the smallest wins.
  2. Within 1 km outside a cylinder's edge: "Near B12". Nearest is measured
     to the edge, not the centre.
  3. Beside a leg of the optimised route, with its foot on the leg and no
     more than 5 km (or half the leg's length) off it: "Between B03 and B04".
  4. Otherwise, the distance and bearing from the waypoint whose cylinder
     edge is nearest: "4.2 km NE of B12", in the reader's distance unit.
  A large start cylinder names most pre-start thermals after itself, which
  is true. Reports stored before version 32 show "—" until they revalidate.
- An **open-distance** task has no course and usually one turnpoint, the
  take-off. Its report (version 39) names a thermal against the competition's
  waypoints, which on these comps are landmarks. The first rule that fits
  wins:
  1. Inside a task cylinder: the turnpoint's name, as on a race.
  2. Within 1 km of a waypoint: "Near Birchip". A waypoint has no cylinder,
     so the distance is to the point.
  3. Otherwise, the distance and bearing from the nearest waypoint:
     "4.2 km NE of Birchip". A waypoint is shown by its name, and by its code
     where it has no name.
  - There is no "between": without a course no two waypoints make a leg.
  - A comp with no waypoints keeps the turnpoint wording. So does a thermal
    that the take-off is nearer to than every waypoint.
  - The worker reads the comp's `comp_waypoints` row, the set the
    open-distance task diagram draws
    ([open-distance-diagram.md](open-distance-diagram.md)). The command line
    reads the manifest's `landmarks` (`--comp`).
  - A save of the waypoints of an open-distance comp marks its task analyses
    stale (`bumpTaskAnalysisInputs()` in the waypoints route). It never marks
    a score stale: the waypoints are not a scoring input.
  - A race does not read the waypoints, and its places are unchanged.
- **Task analysis page** (`/comp/:id/task/:id/analysis/thermals`): "The day's
  thermals" section — census table, top-down lift rose (with an ⓘ legend
  popover), readouts, climb profile, per-pilot climb table and band table.
  The model-wind cross-check comes from the task's weather column
  (independent request, `windAtHeight` interpolation) and is always drawn
  dashed and credited as a model run, never blended with the measurement.
  - Census and detail are the shared `MasterDetail` in its `navigation` mode,
    and **the selected thermal is `?thermal=<id>` in the query** — the same
    parameter name the 3D replay uses, so the two read alike. On a wide
    screen both halves are on view and a pick only `replace`s the URL; on a
    phone the census is the whole page, choosing a row navigates to the
    detail, and **the browser's Back returns to the census** (there is an
    "All thermals" control too). Nothing measures the viewport to decide
    that: the split is the same `@5xl` container query everywhere, and the
    only thing the ResizeObserver decides is push versus replace.
  - The rose (`react/analysis/thermals/ThermalsPanel.tsx`) puts the two
    radii on the picture, not just in the band table. Wedge length is
    *relative* climb by sector — the shape of the lift, with sink marked in
    blue — while the **dashed ring is the working radius** (the bands'
    sample-weighted mean `coreRadius`) and the **dotted ring the flown
    extent** (the largest band `extentRadius`). Both rings, and the feeder
    diamonds, share one metre scale, so the picture shows how wide the
    thermal was and how much wider the field ranged. A **solid arrow**
    carries the track-measured wind and a **dashed arrow** the weather
    model's, each entering from the side it blows from; the centre dot is the
    core, seen from above, with lean and drift already taken out by the
    band re-centring. The ⓘ popover names all seven marks with the same
    glyphs the rose draws, so a swatch can never drift from the chart.
  - The **Map** toggle lays the rose over satellite imagery at the rose's own
    ground scale (`?map=1`). With the map on, the corner's maximise control
    is a link to **`/analysis/thermals/map?thermal=<id>`**: the same figure
    with the map filling the viewport, a page of its own since #816. It reads
    the thermal from the query and the report through the same
    `use-task-report.ts`, so a reload or a shared link reproduces it; its
    restore control is the browser's Back. A noindex shell, not SSR'd — see
    [ssr.md](ssr.md).
- **3D replay** (`/replay?comp=&task=`): `ThermalLayer` draws each thermal as
  a ring stack (one ring per band at the measured core + working radius), the
  core axis, and feeder diamonds. The pilots' own trails are the point cloud.
  Columns fade with the clock outside their active window. `?thermal=<id>`
  deep-links one column (the analysis page's "watch this thermal" link);
  picking one in the drawer flies the camera in and jumps the clock.
  The replay fetches the same stored report the analysis page renders, so the
  two surfaces cannot disagree.
  - The drawer's **Thermals section stays hidden** until that report answers
    with shapes, so sample mode and thermal-less tasks show no empty
    furniture; the section carries its own show/hide toggle for the columns.
    Picking a thermal rewrites `?thermal=` in place, so **the selection is the
    shareable link**, and highlighting one holds it at full strength while
    dimming every other column — including the ones the clock says are active.
- **Research CLI**: `bun web/engine/cli/thermal-shapes.ts <task-dir>` — works
  directly on `glidecomp-archive` task dirs (no scoring needed), with
  `--out`/`--min-pilots`/`--no-samples`/`--no-weather`.

## What the archive says

Sweep over the archive (`open` classes, 2022–2026, four sites; the sweep
script lives with the analysis session, results summarised here):

- Flatland leans track the model's downwind direction far above chance.
- The strongest sector is biased toward the model's **upwind** direction —
  Suchanek's upwind ridge, visible in aggregate.
- Track-measured wind direction agrees with the model closely on windy days;
  both are noisy below ~3 m/s.

## Caveats to keep in mind

- Sampling is where pilots flew, not where the thermal was: a side nobody
  explored is invisible, not weak. Lift-weighted cores inherit this bias.
- Per-fix vario is differentiated GPS/baro altitude — individual samples are
  noisy; the band statistics are the trustworthy layer.
- Shapes are per pilot class (the report is); on multi-class tasks the replay
  overlays the largest class's shapes.
