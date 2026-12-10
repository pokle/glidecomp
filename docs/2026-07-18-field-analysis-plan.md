# Comp analysis and task analysis — behavioural metrics in the engine + scoring CLI

> **Naming.** This plan was written as "field analysis", one name for two
> different things. They are now named apart: the **task analysis** is one
> task's field read against itself, and the **comp analysis** is the same
> question aggregated across a competition's tasks. The filename keeps its
> original date; the text below uses the current names.

## Context

GlideComp has scores and ranks but doesn't yet explain *how* better pilots fly. This feature computes per-pilot behavioural metrics (climbing, gliding, decision-making, gaggle flying, race craft, day profile/wind) across all pilots' tracks in a task, compares each pilot against the field, and ranks the metrics by Spearman correlation against GAP rank — so we learn which behaviours actually separate the leaderboard and which metrics deserve refinement later. Engine + CLI only: the report prints after the existing scores table in `score-task`, per task, and (new whole-comp mode) aggregated for an entire comp. Simple first implementations — "good, not perfect" — the correlation eval is the prioritisation tool.

Execution model: implemented by parallel agents. Stage 0 is a serial foundation that freezes shared types/files; Stage 1 is six parallel metric-family packages with disjoint file ownership; Stage 2 is serial integration.

Key facts from exploration (verified 2026-07-18):
- `scoreTask` (`web/engine/src/gap-scoring.ts`) retains per-pilot `turnpointResult: TurnpointSequenceResult` — every turnpoint crossing time/fixIndex (`sequence: TurnpointReaching[]`, `sssReaching`, `essReaching`), `legs`, `flownDistance`, `speedSectionTime`, `startGate`. Race-craft metrics need no re-derivation. Pair pilots by `trackFile`, never array index (project rule).
- Detectors exist per track: `detectFlightEvents`, `detectThermals`/`detectGlides` (glides = gaps between thermals; the union does NOT cover the flight — unclassified time exists), `detectCircles` (per-circle wind two ways: `windFromGroundSpeed`, `windFromCenterDrift`; no flight-level aggregation exists).
- `detectGaggles(frames, params, opts)` (`web/engine/src/cluster-detector.ts`) does cross-pilot clustering but the CALLER must supply time-gridded ENU `Frame[]` (`{t, states: [{pilot, x=east, y=alt, z=−north}]}`); supports `opts.startCylinder` exclusion. **No resampler exists anywhere in the engine — it's a Stage 0 foundation.**
- Geo via `web/engine/src/geo.ts` only (`andoyerDistance`, `calculateBearing`, `calculateTrackDistance`, `destinationPoint`, `localEastNorth`) — never inline geo math (project rule).
- `stoppedGlideRatio(scoring)` and `resolveGoalAltitude(task)` are in `web/engine/src/gap-stopped.ts` (relative import; not in the index barrel).
- CLI: `web/engine/cli/score-task.ts` (single task; GAP table printing ends ~line 555; manual argv parsing, unknown flags error; `--json` mode). Whole-comp enumeration pattern: `web/scripts/seed-sample-comp.ts` (`CompManifest`, `readTask`, `idFromFilename` at ~lines 283–464 — coupled to D1 seeding, so mirror a lean helper, don't refactor).
- Tests: `bun:test` in `web/engine/tests/`, helpers `tests/test-helpers.ts` (`createFix`, `BASE_TIME`). `kosci-loop` (synthetic, deterministic, PG, 44 pilots, 3 tasks) is the integration fixture; `corryong-cup-2026` (real, HG, 2 classes × 3 tasks) is the manual verification target.
- Project rule: every analysis decision must be explainable — each metric carries a printed explanation string.

## Module architecture

New pure (fs/DOM-free) module `web/engine/src/analysis/`; file I/O and manifest reading stay in the CLI layer.

```
web/engine/src/analysis/
  types.ts            # ALL shared types + MetricComputer contract  (FROZEN after Stage 0)
  stats.ts            # percentile, median, mean, rankWithTies, spearman, circularMeanWind
  resample.ts         # time-grid resampler → TimeGrid + ResampledTrack (feeds detectGaggles)
  shared-thermals.ts  # cross-pilot thermal clustering (union-find)
  phase-partition.ts  # three-way climb/glide/search partition
  working-band.ts     # day usable altitude band from field-wide thermal data
  context.ts          # buildPilotContext / buildFieldContext (runs every detector ONCE per pilot)
  registry.ts         # imports six family arrays, exports ALL_METRICS   (FROZEN after Stage 0)
  evaluate.ts         # run metrics, Spearman vs GAP rank, build TaskAnalysisReport model
  report.ts           # plain-text renderer (~100 col), generic over the registry
  aggregate.ts        # cross-task comp aggregation + comp-level correlations
  index.ts            # barrel
  metrics/climbing.ts gliding.ts decision.ts gaggle.ts racecraft.ts day-profile.ts   # Stage 1
```

`web/engine/src/index.ts` gets one export line re-exporting the barrel (`buildFieldContext`, `evaluateField`, `renderTaskAnalysis`, `aggregateComp`, `ALL_METRICS`, types).

### MetricComputer contract (`types.ts`) — the parallel-work interface

```ts
export type MetricFamily = 'climbing' | 'gliding' | 'decision' | 'gaggle' | 'racecraft' | 'day';
/** 'higher' = larger value should mean better GAP rank; 'neutral' = no prior, report signed ρ. */
export type MetricDirection = 'higher' | 'lower' | 'neutral';

export interface PilotMetricValue {
  trackFile: string;            // pairing key (project rule)
  value: number | null;         // null = not applicable (no thermals, never started, …)
  note?: string;                // e.g. "3 low saves, deepest at 12% of band"
}
export interface ReportTable {
  title: string;
  columns: { header: string; align: 'left' | 'right' }[];
  rows: string[][];
  footnotes?: string[];
}
export interface MetricOutput {
  perPilot: PilotMetricValue[];      // one per FieldContext.pilots element, same order
  fieldSummary?: string[];           // lines under the family heading
  extraTables?: ReportTable[];       // horserace, waterfall, wind, …
}
export interface MetricComputer {
  id: string;                        // 'climb.shared_percentile', 'race.leg_time_lost', …
  label: string;
  shortLabel?: string;               // ≤10-char column header for the family table
  unit: string;                      // 'pct' | 'm/s' | 's' | 'min' | 'km/h' | 'count' | 'ratio' | 'm'
  family: MetricFamily;
  direction: MetricDirection;
  explanation: string;               // 1–2 sentence method text, printed once (explainability rule)
  compute(field: FieldContext): MetricOutput;   // pure; must not mutate field
}
```

Rules that make parallelism safe: metrics ONLY read `FieldContext` (never re-run detectors); `value: null` is the universal "not applicable"; field-level-only metrics return all-null `perPilot` and the eval skips correlation below the minimum sample; cross-pilot proximity questions go through `grid`/`gaggles`/`sharedThermals`, never nested per-fix loops over pilots.

### Context types (`types.ts`)

```ts
export interface PilotAnalysisContext {
  pilotName: string; trackFile: string;
  pilotIndex: number;               // index into FieldContext.pilots AND grid PilotState.pilot
  fixes: IGCFix[];
  score: PilotScore;                // includes turnpointResult
  thermals: ThermalSegment[]; glides: GlideSegment[];   // fix indices absolute
  circles: CircleDetectionResult;   // segment/circle indices absolute; bearingRates slice-relative
  phases: PhaseInterval[];          // covers takeoff..landing exactly
  takeoffIndex: number; landingIndex: number;
  sssMs: number | null; essMs: number | null;
  track: ResampledTrack;            // this pilot on the shared grid
}
// NOTE (Stage 0 as built): no `events: FlightEvent[]` field — no metric spec reads raw
// FlightEvents and including it would run every detector twice. Detectors are invoked
// individually in context.ts (detectTakeoffLanding → slice → detectThermals/Glides/Circles).
export interface LegInfo { fromTaskIndex: number; toTaskIndex: number; optimizedMeters: number; }
export interface FieldContext {
  task: XCTask;
  category: 'hg' | 'pg';
  scoreResult: TaskScoreResult;
  pilots: PilotAnalysisContext[];   // sorted by score.rank ascending
  grid: TimeGrid;
  gaggles: GaggleResult;            // detectGaggles(grid.frames, DEFAULT_GAGGLE_PARAMS, {startCylinder})
  sharedThermals: SharedThermal[];  // includes singletons
  workingBand: WorkingBand;
  legs: LegInfo[];                  // from getOptimizedSegmentDistances(task)
  origin: { lat: number; lon: number };  // ENU reference = task.turnpoints[0] center
}
export function buildFieldContext(task, flights: PilotFlight[], scoreResult, category,
  opts?: { stepSeconds?: number }): FieldContext;
```

`buildFieldContext` pairs flights↔scores by `trackFile`, runs detectors once per pilot, builds grid/tracks, runs `detectGaggles` with the SSS cylinder (via `getEffectiveSSSIndex(task)`) projected to ENU with `localEastNorth` (mind the frame convention: **z = South = −north**), then shared thermals, working band, phase partitions.

## Foundational primitives (Stage 0)

### (a) Time-grid resampler — `resample.ts`

```ts
export interface ResampledSample { lat; lon; alt; east; north; vario; }   // numbers
export interface ResampledTrack { startStep: number; endStep: number;
  samples: (ResampledSample | null)[]; }   // length grid.count; null = not airborne / logger gap
export interface TimeGrid { t0Ms: number; stepSeconds: number;  // default 10 (= gaggle default)
  count: number; frames: Frame[]; }        // Frame.t = i*stepSeconds (relative s)
export function buildTimeGrid(pilots: {fixes; takeoffIndex; landingIndex}[],
  origin: {lat; lon}, stepSeconds = 10): { grid: TimeGrid; tracks: ResampledTrack[] };
export function sampleAt(grid, track, tMs): ResampledSample | null;   // nearest step
```

Two-pointer sweep per pilot (O(fixes + steps)). Linear interpolation; altitude = `gnssAltitude` falling back to `pressureAltitude` when 0; samples only between takeoff and landing; fix gaps > 60 s → nulls (no interpolation across dropouts). `vario` = (alt(t) − alt(t−step))/step. Frames states: `{pilot: pilotIndex, x: east, y: alt, z: -north}`. Cap grid at 14 h.

### (b) Shared-thermal clusterer — `shared-thermals.ts`

```ts
export interface ThermalUse { pilotIndex; thermalIndex; startMs; endMs; lat; lon;
  avgClimbRate; gainMeters; entryAltitude; exitAltitude; }
export interface SharedThermal { id; uses: ThermalUse[]; lat; lon; startMs; endMs; pilotCount; }
export function clusterSharedThermals(pilots: PilotAnalysisContext[],
  opts?: { maxDistanceMeters?: number /*800*/; maxGapSeconds?: number /*120*/ }): SharedThermal[];
```

Flatten every pilot's `ThermalSegment`s into `ThermalUse[]` (≤ ~1,000 for 80 pilots). Union-find (copy the pattern from `clusterFrame` in `cluster-detector.ts`): link uses when `andoyerDistance ≤ maxDistanceMeters` AND time intervals overlap or gap ≤ `maxGapSeconds`. Sort by `startMs` and break the inner loop once past the time horizon (effectively O(N·k)). Keep singletons (marker-usage denominator needs them). Centroid = mean lat/lon of uses.

### (c) Three-way phase partition — `phase-partition.ts`

```ts
export type FlightPhase = 'climb' | 'glide' | 'search';
export interface PhaseInterval { phase; startIndex; endIndex; startMs; endMs; durationSeconds; }
export function partitionPhases(fixes, thermals, circles, takeoffIndex, landingIndex,
  opts?: { minGlideNetSpeedMps?: number /*8*/; windowSeconds?: number /*60*/ }): PhaseInterval[];
```

1. Every `ThermalSegment` → `climb`. 2. Remaining gaps chopped into ≤ `windowSeconds` windows: `glide` when net displacement speed ≥ threshold AND the window doesn't overlap a `circlingSegment`; else `search`. 3. Merge adjacent same-phase intervals. Must cover `[takeoffIndex, landingIndex]` exactly, no overlaps (asserted in tests).

### (d) Working band — `working-band.ts`

```ts
export interface WorkingBand { floorMeters; ceilingMeters; spanMeters; sampleCount;
  hourly: { hourStartMs; floor; ceiling; samples }[];
  bandFraction(altMeters: number): number; }   // (alt−floor)/span, clamped [−0.5, 1.5]
export function estimateWorkingBand(pilots: PilotAnalysisContext[]): WorkingBand;
```

Floor = p10 of all field thermal ENTRY altitudes; ceiling = p90 of EXIT altitudes; span ≥ 1. Fallback for < 10 thermal samples: p10/p90 of all fix altitudes (metrics note the fallback).

### (e) Stats — `stats.ts`

`percentile(sorted, p)` (linear interp), `median`, `mean`, `rankWithTies(values)` (average ranks — standard Spearman tie treatment), `spearman(a, b)` (Pearson of tied ranks; NaN for n < 3 or zero variance), `circularMeanWind(estimates)` (vector u/v average → `{speed, direction, n}`). No dependencies.

## Per-metric specifications

Conventions: **post-SSS** = at/after `sssMs` (never started → null unless stated). **Speed section** = `[sssMs, essMs ?? landing]`. The scalar `value` feeds the eval; richer breakdowns go in `fieldSummary`/`extraTables`. Every metric's `explanation` states its method.

> **Naming revision, 2026-07-26 (issue #454).** The user-facing `label` of every metric was rewritten to say what it *means* rather than how it is computed, leading with the family's own vocabulary and carrying no parenthesised explainer; each `explanation` now opens with the insight in pilots' words before the method. Two metrics changed shape because no name could rescue their units — `decision.climbs_per_100km` → **`decision.km_between_climbs`** (km, higher — "how far do you get between stops?" is the question the old form made you invert; zero climbs is now null, not the best-possible 0) and `glide.track_efficiency` → **`glide.extra_distance`** (pct excess over the optimised line, not a bare ratio). Both transforms are monotone, so |ρ| and n are unchanged; the km one flips sign with its direction. The ids and labels below are the pre-revision ones — read `metrics/*.ts` for current names.

### P1 climbing — `metrics/climbing.ts`

1. **`climb.shared_percentile`** (pct, higher) — For each `SharedThermal` with `pilotCount ≥ 2`, rank `uses` by `avgClimbRate`; a use's percentile = 100·(#strictly slower)/(n−1). Value = duration-weighted mean percentile across the pilot's shared uses. Null if none. This is centering skill isolated from thermal selection.
2. **`climb.time_to_core`** (s, lower) — Per thermal ≥ 60 s: 30 s rolling climb rate; time-to-core = first time rolling rate ≥ 0.9·its peak, minus segment start. Value = median across qualifying thermals.
3. **`climb.exit_decay`** (m/s, neutral) — Per thermal ≥ 90 s: climb rate over the final 30 s ("give-up rate"). Value = median. Low = abandons weakening lift early; the ρ sign says which behaviour pays — hence neutral.
4. **`climb.selectivity`** (pct, neutral) — Encounters = post-SSS circling segments ≥ 30 s; accepted = those overlapping a `ThermalSegment`. Value = 100·accepted/encounters (null if < 3 encounters). `fieldSummary`: field median acceptance per hour bucket (acceptance threshold vs time of day, coarse).
5. **`climb.departure_band`** (pct, neutral) — Median over post-SSS thermals of `100·bandFraction(exitAltitude)`; `note` adds mean on-course altitude as band %.
6. **`climb.circle_smoothness`** (ratio, lower) — Per circle: `fitErrorRMS / radiusMeters`; value = median (≥ 10 circles else null). `fieldSummary`: per-pilot turn-direction split (% left).

### P2 gliding — `metrics/gliding.ts`

7. **`glide.speed`** (km/h, higher) — Duration-weighted mean of post-SSS glide `distance/duration` × 3.6. `fieldSummary`: field median/p90.
8. **`glide.ld_vs_field`** (ratio, higher) — Per completed speed-section leg (between consecutive `TurnpointReaching`s): pilot leg L/D = Σ fix-path distance in `glide` phases within the leg ÷ net altitude lost in those phases (skip legs losing < 100 m). Value = mean over legs of pilot L/D ÷ field median leg L/D. Captures "found a better line" without a map.
9. **`glide.stf_proxy`** (km/h, higher) — Speed-to-fly proxy (no polars exist; explanation says so). Pair each post-SSS glide with the next thermal ≤ 5 min later: (glide speed, next climb rate). Value = mean glide speed before stronger-than-median climbs − mean before weaker (null if < 4 pairs). Positive = flies faster when the day/next climb justifies it.
10. **`glide.extra_distance`** (pct, lower; was `glide.track_efficiency`, a ratio) — Per completed leg: actual path distance (`calculateTrackDistance` on the fix slice between reachings) ÷ optimized leg meters (`FieldContext.legs`). Value = distance-weighted mean.
11. **`glide.dolphin_fraction`** (pct, neutral) — Total gain = Σ positive 10 s-smoothed altitude deltas post-SSS; dolphin gain = same restricted to fixes outside every `ThermalSegment`. Value = 100·dolphin/total (null if total < 200 m). Showcases pilots reading the air without stopping to circle.

### P3 decision-making — `metrics/decision.ts`

12. **`decision.altitude_floor`** (pct, neutral; was `higher`) — Lowest fix between each consecutive PAIR of post-SSS thermals, keeping gaps that descended ≥ 100 m from the previous climb's exit; value = median as band % (null if < 2 such descents). Was 30 s-smoothed local minima with ≥ 100 m prominence until v19: the name said "between climbs" while the sweep read the altitude trace alone, and over the archive the two agree (Spearman 0.87) and separate identically (median |ρ| 0.43 vs 0.40) — so the pair walk is the same finding with the exclusions (first run-out, final glide, sled) made structural. Direction dropped to neutral because only 69% of archived tasks take the assumed sign.
13. **`decision.low_saves`** (count, neutral) — Post-SSS thermal with `entryAltitude` < floor + 0.15·span AND gain ≥ 300 m. Value = count (0 is valid for started pilots); `note` = deepest save.
14. **`decision.km_between_climbs`** (km, higher; was `decision.climbs_per_100km`, count/100 km, lower) — Post-SSS thermal count ÷ (flownDistance/100 km); null if < 20 km. `note`: pilot's mean shared-climb percentile, so the report shows "few stops AND strong climbs".
15. **`decision.search_fraction`** (pct, lower) — 100·search/(climb+glide+search) within the speed section. `fieldSummary`: field median/p25/p75 for all three phase shares.

### P4 gaggle — `metrics/gaggle.ts`

16. **`gaggle.affinity`** (pct, neutral) — Fraction of grid steps **from SSS onwards** (everyone gaggles near launch; gaggles also computed with start-cylinder exclusion) where the pilot appears in some episode's timeline snapshot. Null if never started.
17. **`gaggle.marker_usage`** (pct, neutral) — A post-SSS thermal use is "marked" when another pilot's use in the same `SharedThermal` started ≥ 30 s earlier and covers the pilot's entry. Value = 100·marked/uses (null if < 3 uses). Distinguishes "finds own climbs" from "climbs on others".
18. **`gaggle.departure_winrate`** (pct, neutral) — Departure = pilot present in an episode snapshot at t, absent from all its later snapshots, episode continues ≥ 120 s with ≥ 2 remaining members. For each: pilot's next `TurnpointReaching` after t vs the median reaching time of the members who stayed (same taskIndex). Value = 100·wins/departures; `note` = "W–L (n departures)". **Explanation printed verbatim** (must be self-explanatory): "When a pilot leaves a gaggle that continues to fly, did the departure pay off? We compare the arrival of the pilot who left at the next turnpoint against the median arrival of the pilots who stayed. A win rate of more than 50% means their departures beat the gaggle."

### P5 race craft — `metrics/racecraft.ts`

19. **`race.start_delay`** (s, lower) — Seconds between taken gate time (`turnpointResult.startGate?.time`, else the race gate) and `sssReaching.time`. `extraTables`: start table — delay, crossing altitude (and band %), distance behind lead at own start step (grid-based: min remaining-to-next-TP among already-started pilots vs own).
20. **`race.leg_time_lost`** (s, lower) — **The waterfall.** Leg time = `sequence[i+1].time − sequence[i].time`. Value = Σ over completed legs of max(0, pilotLeg − top10MeanLeg). `extraTables`: rows = pilots in rank order, one column per leg, cell = signed Δ vs winner ("+m:ss"/"−m:ss"), Total column; "—" for missing legs; footnote explains signs and the top-10 reference.
21. **`race.time_behind`** (min, lower) — **Horserace.** At each speed-section TP: elapsed = reaching − own start; behind = elapsed − min elapsed among reachers. Value = minutes behind at ESS (null if no ESS). `extraTables`: rows = pilots, cols = TP names (SSS…ESS/Goal), cells = minutes behind leader, "—" if unreached. Expected |ρ| ≈ 1 — kept deliberately as an eval sanity check (noted in explanation).
22. **`race.ess_margin`** (m, lower) — `essReaching.altitude − (resolveGoalAltitude(task) + distanceToGoal / stoppedGlideRatio(category))` — both helpers imported from `../gap-stopped` (relative; not in the index barrel). Null for non-ESS pilots. `fieldSummary`: top-10 vs rest margin distribution.
23. **`race.final_glide_init`** (ratio, neutral) — At the last post-SSS thermal exit before ESS/landing: required glide ratio = distance-to-goal ÷ (exitAlt − goalAlt). `note`: "left last climb X km out at Y m". Null if pilot never got within 1.5× final-leg distance.

### P6 day profile & wind — `metrics/day-profile.ts` (mostly field-level; printed regardless)

24. **`day.wind`** (perPilot all null) — Per-circle `windFromCenterDrift ?? windFromGroundSpeed` across all pilots, vector-averaged (`circularMeanWind`) for: whole task, per hour (circle midpoint), per leg (assign each circle to the leg its pilot occupied, via reaching times). `extraTables`: rows for task/hourly/per-leg with speed km/h, direction° (FROM), n. Printed even without a downstream use — the point is to eyeball wind-vs-leg-outcome (e.g. a mid-task wind switch).
25. **`day.climb_by_hour`** (perPilot all null) — Hourly buckets over all `ThermalUse`s: median and p90 climb, sample count. One table — the day's shape.
26. **`day.launch_timing`** (pct, higher) — Per pilot: 100·(airborne samples with 30 s-smoothed vario ≥ −0.5 m/s)/(airborne samples) — proportion of flight in non-sinking air, the lens on flying the day's optimal window. `fieldSummary`: best-conditions hour (argmax of #25) vs takeoff-time quartiles, one line.

## Eval (metric separation ranking) — `evaluate.ts` (Stage 0)

- Spearman = Pearson over `rankWithTies` ranks; NaN for n < 3 / constant series.
- Per metric: pilots with `value !== null` and a GAP rank; correlate value vs rank (rank 1 = best → a 'higher' metric should show **negative** ρ). Report signed ρ, |ρ|, n, direction, verdict ('strong' |ρ| ≥ 0.5, 'moderate' ≥ 0.3, 'weak' < 0.3, 'n too small' n < 5 — still shown, flagged; it was n < 8 until analysis v33, see [The noise floor and the smallest field](#the-noise-floor-and-the-smallest-field-2026-12-analysis-v33)).
- 'neutral' metrics ranked purely by |ρ|; the sign tells the user which way the behaviour pays.
- Cross-task (`aggregate.ts`): per metric, n-weighted mean |ρ| across tasks with per-task signed ρ listed; comp-level ρ on per-pilot metric means (matched by `pilotKeyFor`) vs comp rank (Σ totalScore desc). Classes never mix (open and floater are separate fields).
- Types: `MetricCorrelation {metricId, rho, absRho, n, verdict}`, `TaskAnalysisReport {basis, families, correlations}`, `CompAnalysisReport`.

## CLI integration — `web/engine/cli/score-task.ts` + `web/engine/cli/comp-manifest.ts`

Flags:
- `--analysis` — single-task mode: after the score table (~line 555), `buildFieldContext` → `evaluateField` → `renderTaskAnalysis`, print. With `--json`, attach the `TaskAnalysisReport` model as a `taskAnalysis` key instead of text.
- `--comp <slug-or-dir>` — whole-comp mode (implies `--analysis`; positionals become optional). `<slug>` → `web/samples/comps/<slug>/comp.json`; a path containing `comp.json` used directly. Wing from manifest `category` (hg→HG, pg→PG), `--wing` overrides. `scoring_format: 'open_distance'` comps (big-chip): score via `scoreOpenDistance`, rank by distance. Since analysis v33 an open-distance task has its own task window and a report of its own shape — see [Open-distance tasks](#open-distance-tasks-2026-12-analysis-v33) below.

New CLI-local helper `web/engine/cli/comp-manifest.ts` (mirror, don't refactor, the seed script's read path — `web/scripts/seed-sample-comp.ts` ~lines 283–464 — which is coupled to D1/Miniflare):

```ts
export function loadCompManifest(slugOrDir: string): { manifest: CompManifest; compsRoot: string };
export function readTaskDir(dir: string): { task: XCTask; pilots: PilotFlight[] };
/** Cross-task pilot key: federation id from filename (digits, per idFromFilename) else normalized name.
    trackFile can't pair across tasks — filenames embed the task date (lamb_18239_050126.igc). */
export function pilotKeyFor(trackFile: string, pilotName: string): string;
```

Comp flow: per class, per task (chronological): score exactly as single-task mode (auto nominal-distance 70% as today) → score table → per-task task-analysis report; retain per-task reports; then per class print the comp aggregate (`aggregateComp`). `--json` emits `{ tasks: [...], comp: {...} }`.

Report layout (`report.ts`, ~100 col, reuses the CLI's `padLeft`/`padRight` style):

```
=== Task Analysis ===========================================================
Basis: 42 scored pilots · grid 10 s · 118 shared thermals (73 multi-pilot) ·
working band 850–2350 m · phases cover 100.0% of flight time
--- Day profile & wind ---   (wind table, climb-by-hour table, launch-timing line)
--- Climbing ---             (explanations once, then ONE per-pilot table in rank
--- Gliding ---               order with one column per family metric, then
--- Decision-making ---       fieldSummary lines and extraTables)
--- Gaggle ---
--- Race craft ---           (start table · leg waterfall vs winner · horserace)
--- Metric separation ranking (Spearman ρ vs GAP rank) ---
  Metric               ρ     |ρ|   n   direction  verdict     (sorted |ρ| desc,
  race.time_behind  -0.97   0.97  38   lower      sanity≈rank  sign footnote)
```

`report.ts` is generic over the registry — a Stage 1 agent adding a metric to their family array appears in the report with zero report-code changes.

**Presentation principle (user, 2026-07-19): lead with the metric-separation results.** The separation ranking is the reader's guide — it tells a pilot which strategies actually mattered on that task/day (task-by-task inspection shows e.g. "T2 was a selectivity day, T3 a low-saves day") — so it prints FIRST, right after the basis line, before the family sections; the comp report likewise leads with the cross-task separation table. Any future surface presenting these metrics (task page UI, debrief) should follow the same order: separation ranking first, then the per-family detail.

## Testing

Stage 0: `web/engine/tests/field-resample.test.ts` (interpolation, >60 s gaps → nulls, ENU z = −north matches cluster-detector), `field-shared-thermals.test.ts` (concurrent 300 m apart clusters; 2 km / 10 min apart don't; singletons kept), `field-phase-partition.test.ts` (exact coverage, no overlaps, fast-straight → glide, slow-meander → search), `field-stats.test.ts` (Spearman hand-computed incl. ties/constant/n=2), `task-analysis.test.ts` (integration skeleton over `web/samples/comps/kosci-loop-t1/`: parse → `scoreTask` (PG) → `buildFieldContext` → `evaluateField` → `renderTaskAnalysis`; passes with stub families), plus `web/engine/tests/field-test-helpers.ts` (`makeTestField(...)` factory — FROZEN after Stage 0).

Stage 1: one test file per package (below), synthetic contexts via `makeTestField`.

Stage 2 manual verification:
```
bun run score-task -- web/samples/comps/corryong-cup-2026-open-t1/*.xctsk \
  web/samples/comps/corryong-cup-2026-open-t1/ --wing HG --analysis
bun run score-task -- --comp corryong-cup-2026
bun run score-task -- --comp kosci-loop
```
Eyeball: horserace matches the airscore-parity task's known results; wind plausible; `race.time_behind` |ρ| ≈ 1; runtime < ~30 s for the 6-task comp (`web/engine/cli/bench-analysis.ts` exists if profiling is needed).

## Todo list / staging DAG (for parallel agents)

### Stage 0 — serial, ONE agent (foundation; types.ts, registry.ts, test helpers FROZEN after) — DONE
- [x] Merge `origin/master` into this branch
- [x] Commit this plan as `docs/2026-07-18-field-analysis-plan.md`
- [x] `analysis/`: `types.ts` (full contract above), `stats.ts`, `resample.ts`, `shared-thermals.ts`, `phase-partition.ts`, `working-band.ts`, `context.ts`, `evaluate.ts`, `report.ts`, `aggregate.ts`, `index.ts`; one export line in `web/engine/src/index.ts`
- [x] Six `metrics/*.ts` stubs each exporting a typed empty array (`export const CLIMBING_METRICS: MetricComputer[] = []` etc.); `registry.ts` concatenating them into `ALL_METRICS`
- [x] CLI: `--analysis`, `--comp`, `cli/comp-manifest.ts`; stub metrics yield a valid (nearly empty) report end-to-end
- [x] Foundation tests + integration skeleton + `tests/field-test-helpers.ts`; `bun run test` green

**Stage 0 as-built notes for Stage 1 agents:**
- The contract deltas vs the spec above: no `PilotAnalysisContext.events` (see NOTE), `MetricComputer.shortLabel?` added, `WorkingBand.usedFallback: boolean` added, and `resample.ts` also exports `stepFor(grid, tMs)` (clamped grid-step lookup).
- `tests/field-test-helpers.ts` (FROZEN) exports `makeTestField(specs, opts?)` — runs the REAL foundation pass over hand-built fixes with a faked score — plus `makeTestTask`, `makeEmptyTurnpointResult`, `straightFixes`, `circlingFixes`, `TEST_ORIGIN`, `DEG_LAT_PER_M`, `DEG_LON_PER_M`.
- `tests/task-analysis.test.ts` has the metric authoring template: the `test.flown_distance` case shows a full MetricComputer, evaluation, correlation assertion, and render check. Copy its shape.
- `evaluateField` re-aligns `perPilot` by trackFile (order-tolerant), turns a thrown `compute()` into `MetricReport.error`, and skips correlation below 3 non-null values. Family sections render in `FAMILY_ORDER` (day first).
- Correlation sanity from the stub run: kosci-loop-t1 `test.flown_distance` shows ρ ≈ −0.9 vs rank.

### Stage 1 — SIX parallel agents (each owns exactly two files; no other edits)

| Pkg | Owns | Metrics | Foundation APIs consumed |
|---|---|---|---|
| P1 climbing | `metrics/climbing.ts`, `tests/field-metrics-climbing.test.ts` | 1–6 | sharedThermals, workingBand, thermals, circles, stats |
| P2 gliding | `metrics/gliding.ts`, `tests/field-metrics-gliding.test.ts` | 7–11 | glides, phases, legs, turnpointResult, geo |
| P3 decision | `metrics/decision.ts`, `tests/field-metrics-decision.test.ts` | 12–15 | phases, workingBand, thermals, score |
| P4 gaggle | `metrics/gaggle.ts`, `tests/field-metrics-gaggle.test.ts` | 16–18 | grid, gaggles, sharedThermals, turnpointResult |
| P5 racecraft | `metrics/racecraft.ts`, `tests/field-metrics-racecraft.test.ts` | 19–23 | turnpointResult, grid, legs, `../gap-stopped` helpers |
| P6 day | `metrics/day-profile.ts`, `tests/field-metrics-day.test.ts` | 24–26 | circles wind, ThermalUses, track vario |

Cross-package needs (shared thermals for P1+P4, grid for P4+P5, working band for P1+P3, phases for P2+P3) are all Stage 0 outputs — no Stage 1 package imports another Stage 1 file.

- [x] P1 · [x] P2 · [x] P3 · [x] P4 · [x] P5 · [x] P6 (each: implement + tests green in isolation)

**Synthetic-comp caveat (user, 2026-07-19): kosci-loop and big-chip are fully artificial fixtures** — kosci exists to test out-and-return/exit-turnpoint scoring, big-chip open-distance scoring. Their correlation values exercise the *machinery* (coverage, sanity ordering) and must never be read as behavioural findings. Only real comps (Corryong, and future imports) inform which metrics matter.

**Stage 1 as-built notes (deviations & findings, from the package agents):**
- ~~`glide.track_efficiency` reads a constant per-leg offset above 1 (~1.25–1.56 on the synthetic task): reachings sit on cylinder crossing points while `optimizedMeters` uses optimizer tag points.~~ **Retracted 2026-07-26 (v16).** Measured directly: a pilot flown down `calculateOptimizedTaskLine` scores exactly 0% (now a regression test). The offset above is a property of the synthetic test fixture — whose reachings are pinned at arbitrary east offsets rather than at the optimizer's tag points — not of the measurement, and no crossing-to-tag correction is needed. The real inflation was `search`-phase meander being counted at full path length; `glide.extra_distance` now counts full path only inside glides.
- `race.leg_time_lost`'s scalar is censored: pilots who bomb early complete few legs and so "lose" little time (Corryong T1 ρ ≈ 0). The waterfall table is right; the scalar needs a per-leg normalisation or completed-legs weighting to be a fair separator.
- `race.start_delay` stays signed (early starters negative). `glide.stf_proxy` returns null when next-climb rates are too uniform to split.
- `gaggle.marker_usage` has an O(uses²)-per-thermal scan — fine at ≲1k uses.
- `climb.shared_percentile` ranks uses, not pilots — a pilot with two uses in one cluster occupies two rank slots.
- First real-data separation ranking (Corryong open, comp-level ρ vs comp rank): glide.speed −0.76, gaggle.affinity −0.74, race.time_behind 0.77 (sanity), race.ess_margin 0.60, climb.selectivity −0.56, decision.search_fraction 0.54, race.start_delay 0.52, decision.climbs_per_100km 0.52, glide.ld_vs_field −0.51; weak on real data: climb.time_to_core, glide.stf_proxy, climb.circle_smoothness, day.launch_timing.

### Stage 2 — serial, ONE agent — DONE
- [x] Tighten kosci-loop-t1 integration assertions — **with these exemptions the fixture forces** (found in Stage 1): `decision.climbs_per_100km` is all-null there (flights max ~19.6 km, below its 20 km gate); `climb.selectivity`, `climb.circle_smoothness`, `race.final_glide_init` and `day.wind` samples are all-null/empty (the triangle-wave tracks yield zero detected circles field-wide and no qualifying final glides); `glide.stf_proxy` is sparse (uniform synthetic climb rates); and `race.time_behind`'s sanity check uses the goal-subset (Spearman over the 4 `madeGoal` pilots > 0.9 — it is 1.0 there), NOT whole-field |ρ|. As-built gates: 12 broad metrics ≥ 80% of started pilots, 4 leg/marker-scoped metrics ≥ 55%, ESS-scoped ≥ 5 of the 7 ESS reachers; day tables present.
- [x] Report leads with the metric-separation ranking (task report right after the basis line; comp report leads with the cross-task separation table) per the presentation principle above — asserted in the integration test.
- [x] Run corryong single-task + `--comp corryong-cup-2026` + `--comp kosci-loop` + `--comp big-chip` (open-distance path degraded to nulls on SSS-scoped metrics at the time; it is analysed properly since v33, see [Open-distance tasks](#open-distance-tasks-2026-12-analysis-v33)). Whole-comp runtime ~1 s.
- [x] Usage note in `score-task.ts` header comment; `bun run test` + `bun run typecheck:all` green (891 tests)

## Deferred — for later (all wanted, in time; recorded so nothing gets lost)

| Deferred item | Why deferred | What unblocks it |
|---|---|---|
| Lift-line map per leg | Inherently spatial; CLI can't draw maps. Learnable essence covered by `glide.ld_vs_field` | Map UI surface for analysis output |
| Thermal probability map / house thermals / trigger points | Spatial + cross-comp aggregation | Map UI + a store of analysis results across comps |
| Wind field reconstruction beyond one task (site wind climatology) | Cross-comp; task-scoped wind ships now (#24) | Cross-comp aggregation store |
| Gaggle lead/follow index (front vs back of gaggle, first to leave shared thermals) | Not selected this round; GAP leading points already partially capture it | Refinement pass after the eval says gaggle metrics separate |
| True MacCready speed-to-fly discipline | No glider polar data; proxy ships now (#9) | Polar database per glider class |
| Consistency & long game (rank variance, throwaway-task profile, skill trajectory, behavioural fingerprint radar) | Cross-comp per-pilot identity + history needed | Pilot identity across comps + stored per-task metric results |
| Task debrief surface (per pilot per task: annotated timeline, personal waterfall narrative) | UI/UX surface; out of scope this round | SPA task-page integration of `TaskAnalysisReport` |
| Site guide & **cross-comp pilot profile** surfaces | Cross-comp + UI | Both of the above |
| Horserace as a visual animation | CLI is text; the table ships now (#21) | UI surface (would make a great task-page feature) |

*Cross-year note (2026-10-22, #602):* the cross-comp rows above span years,
and GlideComp rescores every year under the current S7F edition. What that
buys is one constant measuring instrument across years — not scores
comparable across years: pilots flew to their own edition's incentives. When
these surfaces are built, describe them that way, and prefer the
formula-independent metrics (climb, glide, gaggle) for trajectories; a
trajectory of GAP points or GAP rank must carry the edition caveat.

*Naming note:* that deferred row originally read "pilot report card". It is a
**cross-comp pilot profile** — a pilot's behavioural history across every comp
they've flown. It is not the per-task GAP explainer at
`/comp/:id/task/:id/pilot/:id`, which has since shipped and is what "report
card" now means in this codebase (see
[docs/2026-07-28-report-card-improvements.md](2026-07-28-report-card-improvements.md)).

## Verification

1. `bun run test` — all foundation + metric-family unit tests and the kosci-loop-t1 integration test pass; `bun run typecheck:all` clean.
2. `bun run score-task -- web/samples/comps/corryong-cup-2026-open-t1/*.xctsk web/samples/comps/corryong-cup-2026-open-t1/ --wing HG --analysis` — scores table unchanged, task-analysis report printed after it, all family sections populated, correlation table sorted by |ρ| with `race.time_behind` near the top (sanity |ρ| ≈ 1).
3. `bun run score-task -- --comp corryong-cup-2026` — six tasks across two classes each print scores + analysis, then two per-class comp aggregates; classes never mixed; runtime < ~30 s.
4. `--json` modes emit well-formed JSON including `taskAnalysis`.
5. Existing behaviour untouched: `score-task` without new flags byte-identical output; `airscore-parity.test.ts` still green.

---

## UI surface — SHIPPED (2026-07-19)

The plan above was explicitly "engine + CLI only", with a forward note that any
future surface should follow the same presentation order. That surface now
exists, and it does.

**Where it lives.** Two pages, linked from the comp page's section nav and the
task page's button row (admin-only when this shipped; public since — see the
rollout note below):

| Route | Page | Content |
|---|---|---|
| `/comp/:compId/analysis` | `pages/CompAnalysis.tsx` | Per-task ρ matrix + mean \|ρ\| + comp ρ, then the scores behind them |
| `/comp/:compId/task/:taskId/analysis` | `pages/TaskAnalysis.tsx` | A box per section, plus the airtime split and the exclusion count |
| `/comp/:compId/task/:taskId/analysis/:section` | `pages/TaskAnalysisSection.tsx` | One section: `strategies`, `metrics`, `weather`, `thermals`, `furthest` (open distance only), `style`, `method` |

The per-task page is a child of the **task**, in the URL and in the
breadcrumbs alike — Competitions › comp › task › Task analysis — because
that is the path a reader actually walks. It was nested under the comp
report instead from July to August 2026, on the reasoning that a chapter
belongs with its report; in use the trail dropped the task and felt
disconnected from the page the reader had just left.
`/comp/:compId/analysis/task/:taskId` 301s (see [ssr.md](ssr.md)).

The whole-comp report, which collects every chapter, is reachable from a
"Comp analysis" sibling button in the chapter's header row.

**The per-task report is a page per section** (August 2026). It was one scroll
— basis, debrief, weather, thermals, ranking, heatmap, clusters, every
per-family table and every footnote — with a table of contents and an overview
block bolted on to make it survivable. Both of those were symptoms: a page that
needs a map is too big. The chapter URL is now a contents list — a box per
section, carrying its name and one line of this-task fact and no explanation —
and each section is its own page showing that one thing.

The basis box went the same way. Its four tiles — pilots, airtime, thermals,
working band — sat together with nothing to say which section each reading
belonged to; each is now the fact line on the box for the section it describes
(`analysis/basis-facts.ts`), so the working band reads beside the
thermals it is the band OF. What was left over belongs to no section and stays
above the boxes: how hard the day was, the airtime split, and the count of
pilots the scores hold that the analysis could not measure.

The day's difficulty leads that box — "12 of 32 made goal (38%)" (#683,
`TaskAnalysisBasis.goalCount`). It is context rather than one more reading:
the archive sweep behind #681 found that several behaviours only separate the
field on one kind of day, and that gliding wide of the course line reverses
sign between an easy day and a hard one. `glide.extra_distance`'s own
explanation now closes by telling the reader to read it "against how many
pilots made goal", and before this line the page did not state that number.

It is counted over the ANALYSED field, out of the same `pilotCount` every
correlation rests on, so a reader can check it against the tables underneath.
That parts company by a few points with the sweep that produced the goal-rate
bands, which divides by the scored field (`audit-metric-conditions.ts`): over
the bundled comps the goal count is identical under both definitions and only
the denominator moves, worst at corryong-2021-open-t1 (52% here, 47% there).
The backend never sees the difference — `task-analysis.ts` filters
`pilotScores` down to the analysed set before building the field context — so
it can only show up in a CLI sweep. Whether to band it in words ("a hard day")
is still open, and worth putting to organisers before a label judges their
task setting. The percentile heatmap
went with the split: a wall of every pilot against every behaviour is the same
"read the whole report at once" the split exists to undo, and the per-family
tables state the readings exactly. `analysis/sections.ts` is the single list all of it reads —
the summary's boxes, the section page's `:section` param, and the SSR
Function's route pattern.

**The boxes sit in three named groups** (December 2026, owner's decision;
`TASK_ANALYSIS_GROUPS` in `analysis/sections.ts`). *Behaviours* holds
"Winning strategies" and "How each pilot flew", the page of every pilot's
reading on every behaviour that was named "Metric details" until then (its
slug is still `metrics`). *The day* holds "Weather" and "Thermals". *Pilots
compared* holds "Against the furthest flight" (open distance only), "Similar
pilots" and "Flying style". "How this was measured" is last, under no
heading. Each group is a region named by a real heading one level under the
page's title, and the bar's title menu lists the pages in the same order
without the headings.

One report behind all of these pages: `analysis/use-task-report.ts` does the
fetching, the class selection, the unit conversion and the pending poll, and
`analysis/TaskAnalysisFrame.tsx` wears the trail, the heading, the
freshness line and the controls. A section page is its body and nothing else.

Presentation components are in `web/frontend/src/react/analysis/`. They
re-export the engine's `formatMetricValue` / `FAMILY_ORDER` / `FAMILY_LABELS`
rather than reimplementing them, so the pages and the CLI text report can never
disagree about a number.

**Rollout was admin + super-admin only** at first, deliberately — these metrics
are exploratory and easy to misread. The gate is one function,
`canViewAnalysis()` in `web/workers/competition-api/src/routes/analysis.ts`,
which carried a "WHEN WE GO PUBLIC" note listing the four things that change
(the gate, Cache-Control, a pleasant anonymous cold path, and SSR + a `ROUTES`
entry in `functions/comp/[[path]].ts`).

> **Update — these pages are PUBLIC.** The gate now mirrors the score route:
> anyone may read a normal comp's report, and only a hidden `test` comp is
> still admin-gated. Non-viewers get **404**, not 403. Cache-Control and the
> anonymous cold path moved with it; SSR did **not** — the pages are still a
> noindex client shell (`NOINDEX_SHELL_ROUTES`), because a cold report returns
> `pending` and computes in the background, leaving nothing to render on a
> first visit. `canViewAnalysis()` has since gone: the analysis routes gate
> through `readVisibleComp()` like every read route. This section is the
> 2026-07-19 snapshot.

**Storage: stale-first, like scores.** `task_analysis` (migration 0019)
materializes one gzipped report per task, following the `task_scores` contract:
reads never compute, mutations mark it stale, a lease-locked guarded CAS is the
only writer. Two differences, both because this compute is expensive and read
by few people:

1. **Revalidation is lazy** — triggered by a read of a stale row, not by the
   mutation. Recomputing on all 28 score-affecting mutations would multiply CPU
   and R2 traffic for a report nobody asked for.
2. **The cold path never computes synchronously.** It returns `pending: true`,
   schedules the work, and the UI polls (reusing `ScoreFreshness`'s
   If-None-Match poller). Because nothing else creates a row,
   `revalidateTaskAnalysis` seeds a placeholder before taking its lease — the
   lock is an `UPDATE`, which would otherwise no-op forever on a task that has
   never been mutated. *(That bug shipped past the unit tests, which pre-seeded
   rows, and was caught by driving the real app. There are now two regression
   tests for it.)*

**Invalidation is shared.** `bumpScoreInputs()` bumps BOTH tables in one batch,
so the 28 mutation call sites never learn this table exists. A test in
`test/analysis.test.ts` uploads an IGC through the real route and asserts
`task_analysis.inputs_rev` moved — that is what stops someone re-splitting
the bump later.

**Two integration constraints worth remembering:**

- **It re-scores.** `buildFieldContext` reads `PilotScore.turnpointResult`,
  which `scoreFlights` (the path `computeTaskScore` takes) deliberately strips.
  So `computeTaskAnalysis` calls the engine's `scoreTask()` itself from raw
  fixes. Both paths run from the extracted `resolveTaskScoringConfig()`, so the
  GAP parameters cannot drift apart.
- **Correlations use OFFICIAL ranks.** The re-score covers tracked pilots only,
  but manual flights (issue #306) count toward the published scores. Ranking
  within the tracked subset would correlate against a leaderboard nobody
  recognises, so official rank/total are overlaid by `trackFile` before
  `buildFieldContext`. Excluded pilots are listed on the page.

**Sizing.** 32 pilots × 26 metrics ≈ 202 KB JSON, **19.9 KB gzipped** —
extrapolating to ~90 KB at 150 pilots, comfortably a D1 BLOB. Memory, not CPU,
is the ceiling (the whole field's fixes are live at once), hence
`MAX_TASK_ANALYSIS_TRACKS = 80` in `scoring.ts`: an explicit, explainable
refusal instead of a silent isolate kill.

**Verified** by `.claude/skills/run-glidecomp/drive-task-analysis.mjs`, which
drives the real app end to end. The rendered separation ranking for Corryong T1
(Open) matches the CLI exactly across all 14 visible metrics —
`race.time_behind` 0.96, `glide.speed` −0.79, `gaggle.departure_winrate` −0.54,
`glide.track_efficiency` 0.53, `race.start_delay` 0.50, …

---

## Open-distance tasks (2026-12, analysis v33)

Until v33 the server refused the task analysis of an open-distance task, and
the UI hid the links. Such a task is one take-off cylinder: it has no start
and no goal, so every metric that read `sssMs` had no value.

**The task window.** Each pilot's context carries `taskWindow`
(`analysis/task-window.ts`), the part of the flight the window-scoped metrics
measure. It does not depend on the scoring format:

| Format | Window opens | Window closes |
|---|---|---|
| Race (GAP) | The start-of-speed-section reaching (`sssMs`) | The landing |
| Open distance, take-off inside the cylinder | The pilot's **last** exit from the take-off cylinder before their furthest fix | The furthest fix, which is the fix the scored distance is measured to |
| Open distance, take-off outside the cylinder | The take-off | The furthest fix |

For a race this is exactly the old `t >= sssMs` test, so no race report moves.
The 14 GAP tasks of the bundled comps give the same report before and after,
byte for byte.

For open distance:

- A pilot who leaves, comes back into the cylinder and leaves again is
  measured from the last departure.
- A pilot who never leaves the cylinder has no window. Window-scoped metrics
  give that pilot no value, as they do for a race pilot who never started.
- A pilot who took off outside the cylinder is measured from take-off. Later
  passes through the cylinder do not move the start. The cylinder is not a
  turnpoint, and a pilot does not have to tag it: when the launch moves and
  the cylinder of the task does not, a pilot can drift through it on the way
  out. Only the take-off fix decides which rule applies.
- The window never runs past the landing. A logger left on in the retrieve
  car can put the scorer's furthest fix after it.

**What the report leaves out.** A metric marked `needsCourse` is not run and
not listed for an open-distance task: the race-craft family,
`glide.extra_distance` and `gaggle.departure_winrate`. Since v35 the format
has a family of its own in their place: see
[Open-distance metrics](#open-distance-metrics-2026-12-analysis-v35).
`day.wind` has no
wind-by-leg table or series. `glide.ld_vs_field` compares the whole window as
one leg. Gaggle detection leaves out the take-off cylinder, as it leaves out
the start cylinder of a race.

**What the report adds.** `TaskAnalysisReport.format` is `'open-distance'`;
when it is absent the report is a race report, so stored reports from before
v33 still read correctly. The basis has `distance` (furthest and median scored
distance) and no `goalCount`.

**The instrument is the same.** Every correlation is still measured against
the whole field's published rank, which for open distance is rank by distance.
The server path (`computeTaskAnalysis`) scores with `scoreOpenDistance` and
keeps the official-rank overlay, the track-quality exclusions and the
manual-flight exclusions unchanged.

Tests: `web/engine/tests/field-open-distance.test.ts`, and "an open-distance
task is analysed" in `web/workers/competition-api/test/analysis.test.ts`.

## The noise floor and the smallest field (2026-12, analysis v34)

A correlation gets a verdict when two conditions are true: the field has
`MIN_CORRELATION_N` pilots or more with a value, and |ρ| is at or above the
noise floor for that number of pilots (`spearmanNoiseFloor(n)` in
`analysis/stats.ts`). The noise floor is the two-tailed α = 0.05 critical
value: shuffled ranks give a |ρ| that large no more than 5% of the time.

Until v34 the limit was 8 pilots and the floor was a t-approximation at every
n. The approximation is too low for small fields. With 5 pilots it gave 0.877,
so ρ = 0.9 passed, but shuffled ranks give |ρ| ≥ 0.9 in 10 of 120 orderings
(8.3%). The limit of 8 hid that error. Since v34:

- **The limit is 5 pilots.** Five is the smallest field in which an order can
  pass at all. With 4 pilots a perfect order occurs in 2 of 24 orderings
  (8.3%).
- **The floor is exact for 5 to 18 pilots.** Each value is the smallest |ρ|
  that a field of that size can produce and that shuffled ranks reach no more
  than 5% of the time. The values come from a count of every ordering, not
  from a published table. `web/engine/tests/field-stats.test.ts` does the
  count again for 5 to 14 pilots.
- **From 19 pilots the approximation stays.** It is 0.4555 at 19 pilots, where
  the exact value is 0.4596.
- **Below 5 pilots the floor is a number above 1** (`UNREACHABLE_NOISE_FLOOR`),
  so the test `absRho >= noiseFloor` is false for every ρ. It is a number
  because a report is stored as JSON, where `Infinity` and `NaN` become
  `null`, and `absRho >= null` is true. Do not print it as a critical value.
- **`aggregateComp` takes each task's floor from n**, not from the stored
  report. A report stored before v34 holds the old floor, and a task of 3 or
  4 pilots with a perfect order cleared it. Such a task can no longer vote on
  the sign in the comp analysis.

| Pilots | Exact floor | Chance that shuffled ranks reach it | Approximation before v34 |
|---|---|---|---|
| 3, 4 | none can pass | | 0.997, 0.950 |
| 5 | 1.000 | 1.67% | 0.877 |
| 6 | 0.886 | 3.33% | 0.811 |
| 7 | 0.786 | 4.80% | 0.754 |
| 8 | 0.738 | 4.58% | 0.707 |
| 9 | 0.700 | 4.33% | 0.666 |
| 10 | 0.648 | 4.90% | 0.632 |
| 11 | 0.618 | 4.78% | 0.602 |
| 12 | 0.587 | 4.89% | 0.576 |
| 13 | 0.560 | 4.99% | 0.553 |
| 14 | 0.538 | 4.996% | 0.532 |
| 15 | 0.521 | 4.88% | 0.514 |
| 16 | 0.503 | 4.93% | 0.497 |
| 17 | 0.488 | 4.90% | 0.482 |
| 18 | 0.472 | 4.99% | 0.468 |

Two limits follow from this:

- With 5 to 14 pilots, every correlation that passes is 'strong', because the
  floor is above 0.5. A small field can show a clear pattern or no pattern.
- The exact values assume no ties. A sample with tied values has a different
  null distribution. Since v37 a tied sample of 5 to 8 pilots has its own
  exact floor: see
  [A tie-aware floor](#a-tie-aware-floor-for-small-fields-2026-12-analysis-v37).
  A tied sample of 9 or more keeps the value from the table.

`MIN_CLUSTER_PILOTS` (style clusters) and the pilot-similarity noise floor are
different limits. They did not change.

## Open-distance metrics (2026-12, analysis v35)

v33 left the race-craft family out of an open-distance report and put nothing
in its place. v35 adds a family for the format, `distance` ("Distance craft"),
in `analysis/metrics/distance.ts`. It stands after race craft in
`FAMILY_ORDER`, so it takes the place race craft has in a race report.

**One filter decides which metrics a report has.** `metricsForFormat()` in
`evaluate.ts` reads two fields of a `MetricComputer`:

| Field | A race report | An open-distance report |
|---|---|---|
| `needsCourse: true` | Has the metric | Does not |
| `openDistance: 'only'` | Does not | Has the metric |
| `openDistance: 'never'` | Has the metric | Does not |

No metric of a race report changed. The 14 GAP tasks of the bundled comps give
the same report before and after v35, byte for byte.

**The metrics.**

| Id | Value | Notes |
|---|---|---|
| `dist.speed_made_good` | Scored distance ÷ time on task, km/h | `outcome`. No value under 10 minutes on task. |
| `dist.time_on_task` | Length of the task window, minutes | `outcome`. |
| `dist.launch_time` | Take-off, minutes after the first take-off of the field | No expected direction. A take-off more than 12 hours from the median take-off has no value and is not the first: such a track is from another day. |
| `dist.day_left` | Minutes from the furthest fix to the end of the day's lift | The lift ends with the last UTC hour that has 20% or more of the climbs of the busiest hour (`hourlyClimbBuckets`, the same buckets as `day.best_hour`). |
| `dist.direction` | Angle between the scored line and straight downwind, degrees | Wind is `wholeTaskWind()`, the whole-task row of `day.wind`. No value when it is under 5 km/h or has fewer than 10 circle estimates, or when the pilot scored less than 5 km. |
| `dist.track_efficiency` | Straight line of the window ÷ path flown, per cent | Path read every 10 s, with each climb counted as one line from entry to exit. Uses `coarseLoggerGate()`. |
| `dist.ring_time_behind` | Minutes behind the fastest pilot at a ring | Series kind `'horserace'`. The value is at the furthest ring that half the pilots reached. |
| `dist.band_time_lost` | Mean time lost per band against the 3 fastest pilots, minutes | Series kind `'waterfall'`, against the winner. |
| `decision.low_save_rate` | Low saves for each hour on task | Replaces `decision.low_saves`, which is a count and so grows with the length of the flight. |

`decision.km_between_climbs` stays, and on an open-distance task it divides the
straight line of the task window (`taskWindowLineMeters()`), because there is
no course distance. Its explanation there is in `openDistanceCopy` (see v36
below).

**The two outcome rows are factors, not checks.** Distance is speed made good
× time on task. Neither factor has to follow the ranks alone, so the race
wording ("these should always follow the ranks") is false here. An
open-distance report heads the rows "The score taken apart", and the summary
lines of `dist.speed_made_good` say which factor carried the spread: the
shares are the variances of log speed and log time against the variance of log
distance.

`dist.day_left` is close to `dist.time_on_task` turned over when the field
takes off together (take-off + time on task + day left = the day). It is kept
as a behaviour because the take-off term is the pilot's decision, and its
explanation says this.

**Rings.** `ringDistances()` gives the rings: steps of 0.5 to 1000 km, the
smallest step that gives 12 rings or fewer out to the furthest scored distance.
The ladder is the same as the open-distance task diagram's
([open-distance-diagram.md](open-distance-diagram.md)). A ring's time is
interpolated between the two fixes each side of it, on fixes thinned to 10 s.
The clock starts when the window opens. A pilot whose window opens outside the
cylinder has no time for the rings they started beyond.

A ring series carries `xDistancesMeters` beside its `xLabels`: one distance for
each label of a horserace, and the band edges (one more than the labels) for a
waterfall. The charts letter the axis from the distances in the reader's unit
(`seriesDistanceLabels()` in `src/react/analysis/units.ts`). `xLabels` stay as
kilometre text for the tables, the CLI and any UI older than v35.

**The comp analysis.** `aggregateComp()` writes `format: 'open-distance'` when
every task report it collects is open distance. The comp page then shows the
note for a whole competition, heads the totals "Distance" and prints them as
distances: the total of an open-distance competition is metres, not points.
A competition that mixes formats has no `format` and reads as before.

Tests: `web/engine/tests/field-open-distance-metrics.test.ts`,
`web/frontend/src/react/analysis/units.test.ts` and `ReadingNotes.test.ts`,
the worker test named above, and `e2e/task-analysis-open-distance.spec.ts`.

## Open-distance wording (2026-12, analysis v36)

The metric explanations were written for a race. Until v36 an open-distance
report printed them unchanged, and a note on the method page said what "after
the start" meant there. Since v36 the report has its own wording, and the note
no longer has that sentence. No value changed on any format.

**The mechanism.** `MetricComputer.openDistanceCopy` holds the `label`,
`explanation` and `winning` phrasings that an open-distance report prints in
place of the metric's own. `metricCopy()` in `evaluate.ts` is the one place
that applies it. `evaluateField` writes the result into the report, so the
task pages, the glossary, the CLI and the comp aggregate show it and none of
them reads the format. The comp glossary reads the registry, not a report, so
it calls `metricCopy()` too. The id, unit and direction of a metric never
change, because `aggregateComp()` pairs a metric across tasks by its id.

A field summary or a per-pilot note is written by `compute`, which has the
field. It words them with `isOpenDistance(field)`.

**"On task".** Where a race explanation says "after the start", the
open-distance one says "on task" (`onTaskWording()` in `metrics/util.ts`).
"On task" is the task window: from the last departure from the take-off
cylinder, or from take-off for a pilot who took off outside it, to the
furthest point. The v35 metrics already use the phrase (`dist.time_on_task`).
"After leaving the take-off cylinder" is not true for a pilot who took off
outside the cylinder, so it is not used. `onTaskWording()` throws when the
race explanation does not have the phrase, so a later change to the race
wording cannot leave a wrong override.

**What is reworded.** `decision.search_fraction` (label, the "more" phrasing,
explanation, field summary), `glide.ld_vs_field` (explanation, and no "1 leg
compared" note), `decision.altitude_floor`, `gaggle.affinity` (explanation and
the summary for no gaggles), `glide.speed`, `day.wind` (label and
explanation), and "on task" in `climb.selectivity`, `climb.departure_band`,
`glide.dolphin_fraction`, `gaggle.marker_usage` and the "no climbs" note of
`decision.km_between_climbs`. The CLI ranking is headed "vs rank by distance".
The method note of the style groups says "ranks", not "GAP ranks". The hint on
the Weather page names a leg only when the report has the chart by leg.

Tests: "open-distance wording" in
`web/engine/tests/field-open-distance-metrics.test.ts` holds the wording and
that a race report keeps every word. The last test of
`e2e/task-analysis-open-distance.spec.ts` reads each page whole for race
wording.

## A tie-aware floor for small fields (2026-12, analysis v37)

The table of v34 assumes that no two pilots have the same value or the same
rank. A sample with a tie has fewer different orderings, and it cannot reach
every ρ. With 5 pilots and one tied pair the largest possible |ρ| is 0.975.
The floor from the table is 1, so such a sample could not pass, although only
4 of its 120 orderings (3.3%) are that good. In a comp of 5 pilots the mean
percentiles tie often, so the comp-level ρ could not get a verdict.

`spearmanNoiseFloorFor(a, b)` in `stats.ts` takes the sample:

- With no tie, with fewer than 5 pairs, or with more than 8 pairs
  (`SPEARMAN_TIE_EXACT_MAX_N`), it gives `spearmanNoiseFloor(n)`. Nothing
  changes there. A tied sample of 9 or more pairs keeps the tie-free floor,
  which is then a guide and not an exact test.
- With a tie and 5 to 8 pairs, it walks all n! orderings of one series against
  the other and counts, in whole numbers, how many reach each |ρ|. The floor is
  the smallest possible |ρ| that 5% or fewer of the orderings reach. Both tails
  are counted together, because the distribution of a tied sample is not always
  symmetric.
- When no ordering is rare enough, the floor is `UNREACHABLE_NOISE_FLOOR` (2),
  as it is below 5 pairs.

The limit is 8 because 8! is 40,320 orderings and the comp analysis does this
work on each request. The result is kept in a cache by tie structure.

**The floor is still a |ρ|.** It is not a p-value. Each consumer still tests
`absRho >= noiseFloor`, so no stored shape and no page changed. The decision
is made in whole numbers. The floor is then set against the sample's own ρ so
that the comparison of the two floats gives the same answer.

**The comp aggregate does not read a stored floor.** It works the floor out
from the values and ranks that each stored report holds. A report stored
before v37 therefore votes on the sign by the rule of v37.

**What changed on the bundled comps.** On the 14 GAP tasks, 21 `noiseFloor`
values changed (some down, some up, some to 2). No verdict and no sign vote
changed. No other field changed.

Tests: "spearmanNoiseFloorFor" in `web/engine/tests/field-stats.test.ts`, which
checks each decision against a p-value from brute force, and "aggregateComp and
the tie-aware floor" in `comp-analysis.test.ts`.

## Against the furthest flight (2026-12, analysis v38)

After a distance day a pilot asks what the pilot who went furthest did that
they did not. The ranking does not answer that: it reads the whole field. An
open-distance report therefore also carries a **benchmark view**. It is a view
beside the ranking. No correlation, floor or verdict reads it.

**Whole flights are not compared.** The furthest flight flew longer, so it has
more thermals and more of everything. Each pilot is compared with it **like
for like, over the distance both flew**.

**The shared stretch** (`web/engine/src/analysis/benchmark.ts`). Distance is
measured from the edge of the take-off cylinder, as the scorer and the ring
race measure it.

- It starts at 0 when both pilots left the cylinder. When one of them took off
  outside the cylinder, it starts at that pilot's distance at take-off.
- It ends at the furthest distance that both reached while in the air. That is
  the compared pilot's own furthest point, unless the two are tied.
- Each pilot's part of it is from the first time they were at the near end to
  the first time they were at the far end. The times come from fixes 10 s
  apart, with the instant between two fixes interpolated.
- It is compared by distance and never by the clock. A pilot who took off two
  hours later is compared the same way.
- Under 1 km in common (`BENCHMARK_MIN_SHARED_METERS`) there is no comparison.

**The figures**, for each of the two flights over that stretch: the time
taken, the thermals entered, the time spent climbing, gliding and searching
(the partition that `decision.search_fraction` reads), the mean climb rate
(height gained in those thermals ÷ time in them), the mean glide speed
(distance of the glides begun there ÷ their time), and the lowest point as a
percentage of the working band. Then the mean distance between the two tracks
at 10 distances along the stretch, and what the benchmark did after the
stretch: how much further it went, and in how much time.

**Who the benchmark is.** The pilot with a time on task who was scored
furthest. A manual flight has no tracklog and cannot be the benchmark; the
page says so when the benchmark is not ranked first. A tie at the 0.1 km that
the scores publish goes to the pilot with the least time on task, and
`tiedWith` names the others. A field with fewer than two measured flights has
no benchmark.

**Where it is computed, and why there.** In the engine, when the report is
computed, and stored on the report as the optional `benchmark`
(`TaskBenchmark` in `types.ts`). The figures need the fixes, the thermals and
the flight phases of two pilots. A page has none of those: it would have to
download two tracklogs and run the detectors again, and its numbers could then
differ from the report's. A stored view is also server-rendered and costs a
reader nothing. A page that predates the field ignores it.

**A race report does not carry it.** It recomputes to the same bytes under
v38. The shape leaves room for a race: `kind` is `'furthest'` now and would be
`'winner'`, with the stretch ending at a turnpoint.

**The pages.** "Against the furthest flight" is a section
(`/analysis/furthest`, in `sections.ts`), so it has a box on the contents page
and a row in the title's menu, and both are left out when the report has no
benchmark. The section names the furthest flight and lists every pilot. A row
opens that pilot's page, `/analysis/furthest/pilot?pilot=<name>`
(`pages/TaskAnalysisFurthestPilot.tsx`, a client-only shell like
`/analysis/similar/pair`): a table of the two flights, what the furthest
flight did after the shared distance, and how each figure is worked out. The
furthest pilot's own row opens that flight's figures over its whole time on
task. A pilot with nothing to compare has a row that says why and opens
nothing.

It is not the pilot-comparison page of the similarity tool. That page compares
two pilots on whole-flight behaviours, each as a distance from the field's
mean. These figures are of a different stretch of each flight and come from a
different part of the report.

**The headline distance is the scored one** (`scoredMeters`). The stretch
figures stop where a flight was last in the air, which can be a little short
of the scored distance.

Tests: `web/engine/tests/field-benchmark.test.ts`, the open-distance and the
race test of `web/workers/competition-api/test/analysis.test.ts`,
`web/frontend/src/react/analysis/benchmark-view.test.ts` and
`e2e/task-analysis-furthest.spec.ts` (desktop and phone).
