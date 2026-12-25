// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Task analysis — shared types and the MetricComputer contract.
 *
 * THIS FILE IS THE CONTRACT between the task-analysis foundation and the
 * metric families in `metrics/*.ts`. Metric implementations may ONLY read the
 * FieldContext (never re-run detectors) and must express cross-pilot proximity
 * through `grid` / `gaggles` / `sharedThermals`, never nested per-fix loops
 * over pilots. See docs/2026-07-18-field-analysis-plan.md.
 */

import type { IGCFix } from '../igc-parser';
import type { XCTask } from '../xctsk-parser';
import type { ThermalSegment, GlideSegment } from '../event-types';
import type { CircleDetectionResult } from '../circle-detector';
import type { GaggleResult } from '../cluster-detector';
import type { PilotScore, TaskScoreResult } from '../gap-scoring';
import type { TaskWindow } from './task-window';
import type { TimeGrid, ResampledTrack } from './resample';
import type { SharedThermal } from './shared-thermals';
import type { PhaseInterval } from './phase-partition';
import type { WorkingBand } from './working-band';

// ---------------------------------------------------------------------------
// Context — everything a metric may read, computed once per field
// ---------------------------------------------------------------------------

/** One pilot's fully-analysed flight. All detector output is precomputed. */
export interface PilotAnalysisContext {
  pilotName: string;
  /** Pairing key across every per-pilot structure (project rule: never pair by array index). */
  trackFile: string;
  /** Index into FieldContext.pilots AND the grid frames' PilotState.pilot. */
  pilotIndex: number;
  fixes: IGCFix[];
  /** GAP score, including the full turnpointResult (crossing times, legs, gates). */
  score: PilotScore;
  /** Fix indices are absolute (into `fixes`). */
  thermals: ThermalSegment[];
  /** Fix indices are absolute (into `fixes`). */
  glides: GlideSegment[];
  /**
   * detectCircles over the takeoff→landing slice, with segment/circle fix
   * indices offset back to absolute. `bearingRates` stays aligned to the
   * sliced fixes (index i ↔ fixes[takeoffIndex + i]).
   */
  circles: CircleDetectionResult;
  /** Three-way climb/glide/search partition covering takeoff..landing exactly. */
  phases: PhaseInterval[];
  takeoffIndex: number;
  landingIndex: number;
  /**
   * SSS reaching time (epoch ms), null when the pilot never started — and
   * for every pilot of an open-distance task, which has no start. Read this
   * only for what genuinely means the RACE start (the race-craft family, the
   * wind by leg); a metric that means "the flying that counted" reads
   * {@link taskWindow}.
   */
  sssMs: number | null;
  /** ESS reaching time (epoch ms), null when not reached. */
  essMs: number | null;
  /**
   * When the pilot was on task — what the window-scoped metrics measure
   * (task-window.ts). A race: the SSS reaching → landing, so `startMs` IS
   * {@link sssMs}. Open distance: the final departure from the take-off
   * cylinder → the furthest fix. Null for a pilot who never started, or
   * never left the cylinder.
   */
  taskWindow: TaskWindow | null;
  /**
   * Median gap between fixes over takeoff..landing, in seconds — how often
   * the logger recorded. Null for a track too short to tell. Metrics that
   * need fine detail leave a coarse logger out (metrics/util.ts).
   */
  fixIntervalSeconds: number | null;
  /** This pilot on the shared time grid. */
  track: ResampledTrack;
}

/** One speed-section (or reference) leg of the task. */
export interface LegInfo {
  fromTaskIndex: number;
  toTaskIndex: number;
  /** Optimized leg distance in metres (getOptimizedSegmentDistances). */
  optimizedMeters: number;
}

/** The whole scored field, analysed. The single input to every metric. */
export interface FieldContext {
  task: XCTask;
  category: 'hg' | 'pg';
  /**
   * Its `format` is how the engine knows which kind of task this is: what
   * the field was actually scored as, never a guess from the task's shape.
   */
  scoreResult: TaskScoreResult;
  /** Sorted by score.rank ascending. */
  pilots: PilotAnalysisContext[];
  /** Shared time grid + per-step cluster-detector frames. */
  grid: TimeGrid;
  /**
   * detectGaggles over the grid frames, with the cylinder the field loiters
   * in before it is on task excluded: the start cylinder of a race, the
   * take-off cylinder of an open-distance task.
   */
  gaggles: GaggleResult;
  /** Cross-pilot thermal clusters, singletons included, ascending by start. */
  sharedThermals: SharedThermal[];
  workingBand: WorkingBand;
  /** One entry per task leg (turnpoint i → i+1). */
  legs: LegInfo[];
  /** ENU origin every grid east/north is measured from (first turnpoint's waypoint). */
  origin: { lat: number; lon: number };
  /**
   * The competition's waypoints, which on an open-distance comp are the
   * landmarks a thermal's place is named against (thermal-place.ts). Present
   * only for an open-distance field whose caller had some; a race never
   * carries them, whatever the caller passed.
   */
  landmarks?: import('./thermal-place').PlaceLandmark[];
}

// ---------------------------------------------------------------------------
// MetricComputer — the parallel-work interface
// ---------------------------------------------------------------------------

/**
 * 'distance' is the open-distance family ("Distance craft"): it takes the
 * place the race-craft family has on a race report, and the two never meet
 * on one report. A consumer that meets a family it does not know (an older
 * UI in front of a newer report) must leave it out, never fail.
 */
export type MetricFamily =
  | 'climbing'
  | 'gliding'
  | 'decision'
  | 'gaggle'
  | 'racecraft'
  | 'distance'
  | 'day';

/**
 * Expected relationship to GAP rank: 'higher' = a larger value should mean a
 * better (numerically lower) rank; 'neutral' = no prior, the Spearman sign
 * itself is the finding.
 */
export type MetricDirection = 'higher' | 'lower' | 'neutral';

/**
 * The metric's name written as the behaviour that WON, one phrasing per sign
 * of the correlation.
 *
 * A metric's own label is deliberately neutral, because which direction wins
 * is not a property of the metric — it is the sign of ρ on that task, and for
 * the metrics whose {@link MetricDirection} is 'neutral' the engine
 * holds no prior at all. "Gliding wide of the optimal course line" separated
 * the field on Corryong 2026 open T2 at ρ = +0.80, meaning the pilots who
 * held the line won; a surface that presents that row as a winning behaviour
 * without flipping the words says the opposite of the finding.
 *
 * So a surface that CLAIMS a direction picks by sign:
 *
 *     ρ < 0  →  larger values went with better ranks  →  `more`
 *     ρ > 0  →  smaller values went with better ranks →  `less`
 *
 * Only the findings digest does that today. Every other surface — the
 * ranking tables, the family tables, the glossary, the CLI report — keeps the
 * neutral label, because each shows ρ and a diverging meter whose bar already
 * carries the sign.
 *
 * A side is OMITTED where no honest phrasing of it reads as a behaviour worth
 * naming (being out-climbed, departures that did not pay). Consumers fall back
 * to the neutral label there, and must do the same for a whole metric with no
 * `winning` at all — reports stored before this field existed are served while
 * they revalidate.
 */
export interface MetricWinningPhrasings {
  /** Use when ρ < 0: more of this metric went with better ranks. */
  more?: string;
  /** Use when ρ > 0: less of this metric went with better ranks. */
  less?: string;
}

export interface PilotMetricValue {
  /** Pairing key back to FieldContext.pilots. */
  trackFile: string;
  /** null = not applicable for this pilot (no thermals, never started, …). */
  value: number | null;
  /** Optional short per-pilot note, e.g. "3 low saves, deepest at 12% of band". */
  note?: string;
}

/**
 * A report table cell:
 *  - literal text; or
 *  - `{ t }` — a single instant (ISO 8601), rendered as a time of day; or
 *  - `{ from, to }` — an instant range, rendered as "13:05–14:30 AEDT".
 *
 * The CONSUMER formats the times in the reader's zone: the engine never bakes a
 * zone into the report, so the same report reads in competition time on the web
 * (frontend uses `comp.timezone`) and in the task's local time on the CLI
 * (`renderTaskAnalysis({ timeZone })`). See ./format-time.ts and the frontend's
 * `formatTimeOfDay` / `formatTimeRange`.
 */
export type ReportCell = string | { t: string } | { from: string; to: string };

/** A generic table a metric wants printed (horserace, waterfall, wind…). Cells
 * are text or `{ t }` instants — see {@link ReportCell}. */
export interface ReportTable {
  title: string;
  columns: { header: string; align: 'left' | 'right' }[];
  rows: ReportCell[][];
  footnotes?: string[];
}

/**
 * A structured numeric series a metric wants CHARTED — the data twin of an
 * extraTable, emitted alongside it (never instead: the table is the CLI's
 * rendering and the UI's accessible equivalent, so it always ships).
 *
 * Discriminated by `kind`. A consumer that doesn't recognise a kind must
 * ignore the series (an older UI in front of a newer engine degrades to the
 * tables). Values are raw numbers and times are ISO instants — presentation
 * (decimal places, time zone) stays with the consumer, same rule as
 * {@link ReportCell}.
 */
export interface ReportSeriesBase {
  /** Stable id, unique within the metric (e.g. 'race.time_behind.horserace'). */
  id: string;
  title: string;
}

/**
 * Categorical-x, one-line-per-pilot series (the horserace and the leg
 * waterfall). Every pilot's points array aligns to xLabels, with null = not
 * reached / leg not completed.
 */
export interface CategoricalReportSeries extends ReportSeriesBase {
  kind: 'horserace' | 'waterfall';
  /** Categorical x positions, in order (turnpoint or leg labels). */
  xLabels: string[];
  /** Unit of point values, in the metric unit vocabulary ('min', 's', …). */
  yUnit: string;
  /** One row per pilot with any data; points align to xLabels. */
  perPilot: { trackFile: string; points: (number | null)[] }[];
  /**
   * Set when the x positions are DISTANCES and not turnpoints: the rings of
   * an open-distance task, in metres from the edge of the take-off cylinder.
   * A horserace carries one per xLabel (the ring). A waterfall carries the
   * edges of its bands, one more than its xLabels (the first is 0, the
   * cylinder's edge).
   *
   * `xLabels` still holds the same distances as text, in kilometres, so a
   * consumer that does not know this field draws the chart as it always
   * did. One that does formats the distances in the reader's unit — the
   * engine never bakes a unit preference into a report.
   */
  xDistancesMeters?: number[];
}

/**
 * Hourly wind — the data twin of the "Wind by hour" table. One point per
 * hour bucket that produced any circle wind estimate; `t` is the bucket's
 * hour-start instant (the bucket covers [t, t+1h)).
 */
export interface WindHourlySeries extends ReportSeriesBase {
  kind: 'wind-hourly';
  hours: { t: string; speedKmh: number; directionDeg: number; n: number }[];
  /** Combined wind over the whole task (the table's "Whole task" row) —
   * median magnitude, vector-mean direction (stats.ts combineWindEstimates). */
  wholeTask: { speedKmh: number; directionDeg: number; n: number } | null;
}

/**
 * Per-leg wind — the data twin of the "Wind by leg" table. Legs are in
 * course order.
 *
 * TWO windows per leg, and confusing them is the whole reason both are here.
 * `flownFrom`/`flownTo` bound when the FIELD WAS ON the leg (first entry to
 * last exit); `from`/`to` bound only the circles the wind was estimated from.
 * Glides produce no estimate, so the circling window can be a sliver of the
 * flown one — a final leg the leaders glide but one pilot thermals on gets a
 * two-minute circling window that, drawn alone, reads as the leg happening
 * before the leg preceding it. Circle attribution counts only legs a pilot
 * completed, so the circling window is always INSIDE the flown one.
 *
 * `n` counts circle estimates and `pilotsWithEstimates` the distinct pilots
 * behind them: a leg's wind can be one pilot's two minutes, and nothing else
 * in the row says so.
 */
export interface WindLegsSeries extends ReportSeriesBase {
  kind: 'wind-legs';
  legs: {
    label: string;
    /** Circling window — null when nobody circled there, in which case
     * speed/direction are null too and n is 0. */
    from: string | null;
    to: string | null;
    /**
     * Flown (occupancy) window over pilots who started and completed the
     * leg; null when nobody did. Optional so reports stored before
     * TASK_ANALYSIS_VERSION 17 still parse — a stale row is served while it
     * revalidates, so consumers must fall back to `from`/`to` without it.
     */
    flownFrom?: string | null;
    flownTo?: string | null;
    /** Pilots who flew the whole leg (the flown window's population). */
    pilotsOnLeg?: number;
    speedKmh: number | null;
    directionDeg: number | null;
    /** Circle wind-estimates behind this leg's figure. */
    n: number;
    /** Distinct pilots those estimates came from (see the note above). */
    pilotsWithEstimates?: number;
  }[];
}

/**
 * The quantile fan of a set of climb rates, in m/s, over `n` thermal uses.
 *
 * One sample is one pilot's average climb rate in one shared thermal, and the
 * samples are pooled UNWEIGHTED — a pilot who took four short climbs
 * contributes four samples, one who took a single long climb contributes one.
 * That is the same population the hourly buckets count, which is the point:
 * weighting by climb duration would make the whole-task figure describe a
 * different day from the hours beneath it.
 */
export interface ClimbQuantiles {
  p10: number;
  p25: number;
  median: number;
  p75: number;
  p90: number;
  n: number;
}

/**
 * Hourly climb-rate distribution — the data twin of the "Climb by hour"
 * table, with the full quantile fan (the table prints median and p90). All
 * rates are m/s; `t` is the bucket's hour-start instant.
 */
export interface ClimbHourlySeries extends ReportSeriesBase {
  kind: 'climb-hourly';
  hours: ({ t: string } & ClimbQuantiles)[];
  /**
   * The same fan over EVERY climb of the task, cut from one pooled sort —
   * never assembled from the hourly rows, because a quantile of quantiles is
   * not a quantile: the hours hold wildly different climb counts, so an
   * average of six hourly medians answers "what did a typical HOUR look like"
   * when the question is "what did a typical CLIMB look like".
   *
   * Null when the task has no shared thermals at all. Optional so reports
   * stored before TASK_ANALYSIS_VERSION 25 still parse — such a row is
   * served stale while it revalidates, so consumers must render without it.
   */
  wholeTask?: ClimbQuantiles | null;
}

/**
 * The day's timing marks — the data twin of the "Day timing" table, plus
 * the task's own clock (gates, launch window, deadline) so a chart can
 * anchor the field's behaviour to the race. All ISO instants.
 */
export interface DayTimingSeries extends ReportSeriesBase {
  kind: 'day-timing';
  /** The best-conditions one-hour window, null when there were no climbs. */
  bestHour: { from: string; to: string } | null;
  /** Every pilot's takeoff instant, ascending. */
  takeoffs: string[];
  /** Resolved start-gate instants, ascending ([] when the task has none). */
  startGates: string[];
  /** Launch-window open instant, null when the task doesn't define one. */
  launchOpen: string | null;
  /** Goal-deadline instant, null when the task doesn't define one. */
  deadline: string | null;
}

export type ReportSeries =
  | CategoricalReportSeries
  | WindHourlySeries
  | WindLegsSeries
  | ClimbHourlySeries
  | DayTimingSeries;

export interface MetricOutput {
  /**
   * One entry per FieldContext.pilots element. Entries are re-aligned by
   * trackFile during evaluation, so order mismatches are tolerated — but
   * every pilot must appear exactly once.
   */
  perPilot: PilotMetricValue[];
  /** Free-form lines printed under the family heading (field-level summaries). */
  fieldSummary?: string[];
  /** Rich tables printed after the family's per-pilot table. */
  extraTables?: ReportTable[];
  /** Structured twins of extraTables, for charting. Ignored by the CLI. */
  extraSeries?: ReportSeries[];
}

/** The words of a metric that a reader sees, as one format prints them. */
export interface MetricCopy {
  label: string;
  explanation: string;
  winning?: MetricWinningPhrasings;
}

export interface MetricComputer {
  /** Stable id, family-prefixed: 'climb.shared_percentile', 'race.leg_time_lost', … */
  id: string;
  /** Full label, e.g. "Climb vs field (shared thermals)". */
  label: string;
  /** Column header in the family table (≤ 10 chars); falls back to a truncated label. */
  shortLabel?: string;
  /** 'pct' | 'm/s' | 's' | 'min' | 'km/h' | 'count' | 'ratio' | 'm'. */
  unit: string;
  family: MetricFamily;
  direction: MetricDirection;
  /** 1–2 sentence method description, printed once per report (explainability rule). */
  explanation: string;
  /**
   * True for metrics DERIVED FROM the race outcome (time behind the leader,
   * time lost vs the top ranks) rather than a flying behaviour. They correlate
   * with rank by construction, so every ranking surface presents them apart —
   * as eval sanity checks, never as behavioural findings — and they never set
   * a family's headline |ρ| or get auto-selected. Absent = behavioural.
   */
  outcome?: true;
  /**
   * True for a metric that means nothing without a COURSE — legs between
   * turnpoints, a speed section, a goal: the race-craft family, flying wide
   * of the course line, and whether leaving a gaggle won the race to the
   * next turnpoint.
   *
   * An open-distance task has one take-off cylinder and no course, so such
   * a metric is LEFT OUT of an open-distance report rather than carried as
   * a row of blanks: a report that lists "Time behind the leader at ESS"
   * with no values reads as a measurement that failed, when there was never
   * anything to measure. Every consumer (the ranking, the family tables,
   * the glossary, the comp aggregate) then needs no rule of its own.
   * Absent = measurable on any task.
   */
  needsCourse?: true;
  /**
   * Which reports the metric is on, when the format decides it and a course
   * is not the reason ({@link needsCourse} is, for the metrics it marks).
   *
   *  - 'only': the metric measures something only an open-distance flight
   *    has — the distance-craft family, and the rate that replaces a count
   *    there. It is not run and not listed on a race report, so a race
   *    report is what it was before the metric existed.
   *  - 'never': the metric is left out of an open-distance report because a
   *    sibling marked 'only' says the same thing honestly there
   *    (`decision.low_saves`, a count that follows the length of the flight,
   *    gives way to `decision.low_save_rate`).
   *
   * Absent = on every report the other rules allow. `evaluateField` applies
   * all of this in one place (`metricsForFormat`).
   */
  openDistance?: 'only' | 'never';
  /**
   * The wording an OPEN-DISTANCE report prints in place of this metric's
   * own, for copy that is written for a race ("after the start", "down the
   * course", "speed-section leg") or for a metric that is computed
   * differently there (`decision.km_between_climbs` divides another
   * distance). Each field given replaces the one of the same name; the id,
   * unit and direction never change, because the comp analysis pairs a
   * metric across tasks by its id.
   *
   * `evaluateField` resolves it (through {@link MetricCopy} and
   * `metricCopy()`), so the stored report carries the strings and no
   * consumer of a report branches on the format. A race report never reads
   * it. Field summaries and per-pilot notes are written by `compute`, which
   * has the field and words them itself.
   */
  openDistanceCopy?: Partial<MetricCopy>;
  /**
   * The label rewritten as the winning behaviour, per sign of ρ. Absent on a
   * metric no surface ever claims a direction for (the outcome checks, and
   * the two day metrics with no per-pilot value).
   */
  winning?: MetricWinningPhrasings;
  /** Pure function of the field context. Must not mutate it. */
  compute(field: FieldContext): MetricOutput;
}

// ---------------------------------------------------------------------------
// Evaluation & report model
// ---------------------------------------------------------------------------

/**
 * How to read a correlation. 'strong'/'moderate'/'weak' are the |ρ| ≥ 0.5 /
 * ≥ 0.3 / below conventions — but only AFTER clearing the n-dependent noise
 * floor: 'within noise' means |ρ| is under what shuffled ranks produce 5% of
 * the time at this n, whatever its magnitude, and 'n too small' means fewer
 * than MIN_CORRELATION_N pilots entered at all.
 */
export type CorrelationVerdict = 'strong' | 'moderate' | 'weak' | 'within noise' | 'n too small';

/** Spearman correlation of a metric's values against GAP rank (rank 1 = best). */
export interface MetricCorrelation {
  metricId: string;
  /**
   * Signed ρ of (value, rank). Because rank 1 is best, a well-behaved
   * 'higher' metric shows NEGATIVE ρ and a 'lower' metric positive ρ.
   */
  rho: number;
  absRho: number;
  /** Pilots with a non-null value that entered the correlation. */
  n: number;
  /**
   * The α = 0.05 two-tailed critical |ρ| for this n ({@link
   * spearmanNoiseFloor}): below it, shuffled ranks do this well more than 5%
   * of the time. Optional so reports stored before the field existed still
   * parse.
   *
   * For n < 5 it is UNREACHABLE_NOISE_FLOOR, a number above 1: no order of
   * so few pilots can clear the floor, and `absRho >= noiseFloor` then says
   * so by itself. It is a number, not Infinity, because a report is stored
   * as JSON. Do not print it as a critical value.
   *
   * A STORED report can carry an older, lower value. Anything that decides
   * "did it clear the floor?" across reports of different ages takes the
   * floor from n (aggregateComp does), not from this field.
   */
  noiseFloor?: number;
  verdict: CorrelationVerdict;
}

/** One metric's computed output plus its correlation, ready to render. */
export interface MetricReport {
  id: string;
  label: string;
  shortLabel?: string;
  unit: string;
  family: MetricFamily;
  direction: MetricDirection;
  explanation: string;
  /** Outcome-derived sanity check, not a behaviour — see MetricComputer.outcome.
   * Optional so reports stored before the flag existed still parse (absent =
   * behavioural). */
  outcome?: true;
  /**
   * The label rewritten as the winning behaviour, per sign of ρ — see
   * {@link MetricWinningPhrasings}. Optional twice over: a metric may have no
   * directional phrasing at all, and reports stored before this field existed
   * are served while they revalidate. Consumers fall back to `label`.
   */
  winning?: MetricWinningPhrasings;
  /** Aligned to TaskAnalysisReport.pilots order. */
  perPilot: PilotMetricValue[];
  fieldSummary?: string[];
  extraTables?: ReportTable[];
  extraSeries?: ReportSeries[];
  /** Null when too few non-null values (< 3) or zero variance. */
  correlation: MetricCorrelation | null;
  /** Set when compute() threw — the report shows the failure instead of dying. */
  error?: string;
}

/**
 * How the field's airborne TIME divided between the three flight phases.
 *
 * Named for the measure, not the partition: a "phase split" over a set of
 * flights could as easily be a split of distance, and on a page full of
 * distance-derived metrics that ambiguity is live. Percentages here are
 * always seconds over seconds.
 *
 * This replaced the old `phaseCoveragePct` fact, which was 100% on every task
 * by construction: `partitionPhases` tiles takeoff→landing with no gaps and no
 * overlaps, so coverage restated its own invariant instead of describing the
 * day (that invariant is now guarded only by the phase-partition tests). The
 * split moves — a booming day is mostly glide, a broken one is mostly search —
 * so it characterises the conditions the metrics below were measured in.
 */
export interface FieldAirtimeSplit {
  /** Percentages of `airborneSeconds`; sum to 100. */
  climbPct: number;
  glidePct: number;
  searchPct: number;
  /**
   * Denominator: phase seconds summed over every analysed pilot. Equal to the
   * summed takeoff→landing time by the partition invariant above.
   */
  airborneSeconds: number;
}

/**
 * {@link FieldAirtimeSplit} for the two groups the goal share already names.
 *
 * Each side is pooled over that group (seconds over seconds), so the
 * percentages are of THAT group's airborne time, not of the field's. The
 * field-wide {@link TaskAnalysisBasis.airtimeSplit} is the seconds-weighted
 * mix of the two.
 *
 * Present only when both groups flew: a 0% or 100% goal day has nothing to
 * compare. Optional so reports stored before TASK_ANALYSIS_VERSION 29 still
 * parse — a stale row is served while it revalidates.
 */
export interface FieldAirtimeSplitByGoal {
  madeGoal: FieldAirtimeSplit;
  didNotMakeGoal: FieldAirtimeSplit;
}

/** Field-level facts printed in the report header. */
export interface TaskAnalysisBasis {
  pilotCount: number;
  gridStepSeconds: number;
  sharedThermalCount: number;
  /** Shared thermals used by ≥ 2 pilots. */
  multiPilotThermalCount: number;
  workingBandFloor: number;
  workingBandCeiling: number;
  workingBandFallback: boolean;
  /**
   * Optional so reports stored before TASK_ANALYSIS_VERSION 13 still parse —
   * those carry the retired `phaseCoveragePct` (≤ 10) or the same data under
   * its old name `phaseSplit` (11–12). A stale row is served while it
   * revalidates, so consumers must render without this.
   */
  airtimeSplit?: FieldAirtimeSplit;
  /**
   * {@link airtimeSplit} divided between pilots who made goal and those who
   * did not. Each side is that group's own mix — see
   * {@link FieldAirtimeSplitByGoal}. Absent when only one group flew, and on
   * reports stored before TASK_ANALYSIS_VERSION 29 (served stale while they
   * revalidate).
   */
  airtimeSplitByGoal?: FieldAirtimeSplitByGoal;
  /**
   * When the field was flying: first takeoff → last landing across the
   * analysed pilots, as ISO instants. The CONSUMER renders the zone (comp
   * time on the web, task-local on the CLI) — same rule as {@link ReportCell},
   * the engine never bakes one in.
   *
   * Optional: added in TASK_ANALYSIS_VERSION 14, and stored reports from
   * before it are served stale while they revalidate.
   */
  analysisWindow?: { from: string; to: string };
  /**
   * How many of the {@link pilotCount} analysed pilots made goal — the day's
   * difficulty, in the terms pilots themselves use for it.
   *
   * It is the context every other reading on the page needs. Several
   * behaviours only separate the field on one kind of day: leaving a climb
   * while it still works pays on an easy day and makes no measurable
   * difference on a hard one, and flying wide of the course line REVERSES
   * sign — it costs on an easy day and goes with a better result on a hard
   * one, where the pilots deviating to hunt lift are the ones still airborne.
   * v27 accordingly tells the reader to read glide.extra_distance "against
   * how many pilots made goal"; before this field the page could not say what
   * that number was. (Issue #683; evidence from the archive sweep behind
   * #681.)
   *
   * Counted over the ANALYSED field, so the share is CHECKABLE against the
   * report it sits on: its denominator is the same `pilotCount` behind every
   * correlation here, and its numerator is countable in the per-pilot tables.
   * `scoreResult.pilotScores` was the alternative and is rejected — it can
   * hold pilots `buildFieldContext` dropped for having no usable fixes, so on
   * the CLI (which has no exclusion note) the report would state a
   * denominator larger than its own tables with nothing to explain the gap.
   *
   * The cost is a known, bounded disagreement with the sweep that produced
   * the goal-rate bands: audit-metric-conditions.ts measures
   * `goal / scores.length` over the SCORED field. Across the bundled comps
   * the goal COUNT is identical under both definitions on every task — only
   * the denominator moves, and only where tracks were unanalysable:
   * corryong-2021-open-t1 reads 52% here against the sweep's 47% (the
   * largest gap, and enough to cross a band edge), corryong-2026-open-t1 38%
   * against 36%, unungra-2020-open-t3 69% against 64%. In the BACKEND the
   * two coincide exactly, because task-analysis.ts filters `pilotScores` down
   * to the analysed set before calling buildFieldContext — so this only ever
   * bites a sweep run from the CLI.
   *
   * ESS rate is not published beside it: the two run ρ ≈ 0.99 over the
   * archive, so it would be the same fact twice, and goal is the one pilots
   * talk in.
   *
   * Optional: added in TASK_ANALYSIS_VERSION 28, and stored reports from
   * before it are served stale while they revalidate. **Zero is a real
   * reading** — a day nobody completed is the hardest kind there is — so a
   * consumer must test for `undefined`, never for falsiness.
   */
  goalCount?: number;
  /**
   * How far the field flew — an OPEN-DISTANCE report's day line, in place of
   * {@link goalCount}. Nobody makes goal on a task that has none, so "0 of 5
   * made goal" would be a false statement about the day rather than a
   * reading of it; the furthest and the median flight say how big the day
   * was in the terms the format scores.
   *
   * Scored open distance in metres (take-off cylinder edge → furthest fix),
   * over the ANALYSED field — the same population as {@link pilotCount}, for
   * the reason `goalCount` gives. The consumer renders the unit.
   *
   * Present only on an open-distance report ({@link
   * TaskAnalysisReport.format}), which in turn never carries `goalCount` or
   * `airtimeSplitByGoal`. Absent for a field of no pilots.
   */
  distance?: { furthestMeters: number; medianMeters: number };
}

/**
 * The task's reconstructed thermals — shape summaries (no point clouds) of
 * every shared thermal enough pilots climbed in to measure. See
 * thermal-shape.ts for what a summary carries and how it is measured.
 */
/** A reconstructed thermal as the task report stores it. */
export type FieldThermalShape = import('./thermal-shape').ThermalShapeSummary & {
  /**
   * Where it was, against the task's turnpoints (thermal-place.ts), at the
   * thermal's mean position. On an open-distance report it is against the
   * competition's waypoints, where the comp has any. Optional: added in TASK_ANALYSIS_VERSION 32, and
   * stored reports from before it are served stale while they revalidate —
   * consumers must render without it.
   */
  place?: import('./thermal-place').ThermalPlace;
};

export interface FieldThermalsSummary {
  /**
   * Chronological. Only shapes with ≥ 2 pilots and ≥ 3 altitude bands —
   * below that there is no cross-pilot structure worth drawing — and capped
   * by pilot count so one task cannot balloon the stored report.
   */
  shapes: FieldThermalShape[];
  /** How many qualifying shapes existed before the cap; equal to
   * shapes.length when nothing was dropped. The UI must say when it is
   * showing fewer than existed — no silent caps. */
  totalShapeCount: number;
}

export interface TaskAnalysisReport {
  /**
   * What the task was scored as, when that is not GAP. ABSENT MEANS GAP: a
   * race report does not carry the field at all, so every report stored
   * before TASK_ANALYSIS_VERSION 33 (all of them races — open distance was
   * refused until then) reads correctly without it, and a race report is
   * byte-for-byte what it was.
   *
   * An open-distance report differs in what it CAN say: the field is ranked
   * by distance, there is no goal, no speed section and no legs, so the
   * metrics that need a course ({@link MetricComputer.needsCourse}: the
   * race-craft family, `glide.extra_distance`, `gaggle.departure_winrate`)
   * are not in it, and `day.wind` has no leg view. The window-scoped metrics
   * measure from the final departure from the take-off cylinder to the
   * furthest fix (task-window.ts).
   */
  format?: 'open-distance';
  basis: TaskAnalysisBasis;
  /** Rank order — every perPilot array is aligned to this. */
  pilots: { trackFile: string; pilotName: string; rank: number }[];
  /**
   * Registry order. An open-distance report leaves out the metrics that need
   * a course ({@link MetricComputer.needsCourse}).
   */
  metrics: MetricReport[];
  /**
   * Optional: added in TASK_ANALYSIS_VERSION 20, and stored reports from
   * before it are served stale while they revalidate — consumers must
   * render without it.
   */
  thermals?: FieldThermalsSummary;
  /**
   * Every pilot against the benchmark flight, over the ground both covered
   * (benchmark.ts). Optional: added in TASK_ANALYSIS_VERSION 38, written
   * only for an open-distance task with two or more measured pilots, and a
   * race report never carries it. Consumers must render without it.
   */
  benchmark?: TaskBenchmark;
  /**
   * Every pilot's climbs after the start, one by one (pilot-climbs.ts).
   * Optional: added in TASK_ANALYSIS_VERSION 41, and never written for an
   * open-distance task. Consumers must render without it.
   */
  climbs?: FieldPilotClimbs;
}

/** One climb, as the engine's thermal detector found it. */
export interface PilotClimb {
  /** Epoch ms of its first and last fix. */
  fromMs: number;
  toMs: number;
  gainMeters: number;
  /** Average over the climb, m/s. */
  climbRate: number;
}

export interface PilotClimbs {
  trackFile: string;
  /** Epoch ms of the pilot's scored start crossing. */
  startMs: number;
  /**
   * In time order, and never overlapping. The first may have begun before
   * `startMs`. Null when the instrument records too seldom to show where a
   * climb began and ended (`coarseLoggerGate`); empty means there were none.
   */
  climbs: PilotClimb[] | null;
  /** With null `climbs`: how often the instrument recorded, in seconds. */
  fixIntervalSeconds?: number;
}

/** {@link PilotClimbs} for every pilot who started, in rank order. */
export interface FieldPilotClimbs {
  pilots: PilotClimbs[];
}

/**
 * One flight's figures over one stretch of it — the shared stretch of a
 * {@link BenchmarkRow}, or the benchmark's whole time on task. Every figure
 * names its inputs in benchmark.ts (`stretchFigures`).
 */
export interface BenchmarkStretch {
  /** From the first time the pilot was at the stretch's near end to the
   * first time they were at its far end. */
  seconds: number;
  /** Thermals the pilot entered in that time. */
  thermals: number;
  /** That time divided by flight phase (phase-partition.ts). The three add
   * up to `seconds`, less any gap the phases do not cover. */
  climbSeconds: number;
  glideSeconds: number;
  searchSeconds: number;
  /** Height gained in those thermals ÷ the time spent in them, m/s. Null
   * with no thermal. */
  climbRate: number | null;
  /** Distance of the glides begun in that time ÷ their duration, km/h. Null
   * with no glide. */
  glideSpeed: number | null;
  /** The lowest fix in that time, as a percentage of the day's working band
   * (0 = where the lowest tenth of the field's climbs started). Null with no
   * fix. */
  lowestBandPct: number | null;
}

/** One pilot against the benchmark flight. */
export interface BenchmarkRow {
  trackFile: string;
  /**
   * Why there is no comparison. `no-window`: the pilot has no time on task
   * (never left the take-off cylinder). `no-shared-distance`: the two
   * flights covered less than a kilometre of the same ground. Absent when
   * the rest of the row is there.
   */
  reason?: 'no-window' | 'no-shared-distance';
  /**
   * The shared stretch, as distances from the edge of the take-off cylinder:
   * from where the later starter began to the furthest that BOTH reached.
   * `fromMeters` is 0 unless one of the two took off outside the cylinder.
   */
  fromMeters?: number;
  toMeters?: number;
  /** This pilot over the shared stretch. */
  pilot?: BenchmarkStretch;
  /** The benchmark over the same stretch of ground. */
  benchmark?: BenchmarkStretch;
  /**
   * How far apart the two tracks ran: the mean distance between where each
   * pilot was when they first reached the same distance from take-off, at
   * ten distances spread evenly along the shared stretch. Not at the same
   * moment: the two flew that ground at different times.
   */
  meanSeparationMeters?: number;
  /** What the benchmark did after the shared stretch, which this pilot did
   * not get to do: further distance from take-off, and the time it took. */
  beyond?: { meters: number; seconds: number };
}

/**
 * The benchmark view of a task: one flight as the yardstick, and every other
 * pilot compared with it LIKE FOR LIKE. The benchmark flew further, so whole-
 * flight totals mislead ("14 thermals against 9" mostly says it flew longer);
 * each row compares the two flights over the ground both covered.
 *
 * It is a VIEW. The correlations of the report are still measured against the
 * whole field's ranks, and nothing here feeds them.
 *
 * Shaped so a race can have one later: `kind` would be `'winner'` and the
 * shared stretch would end at a turnpoint, with fields of its own beside
 * `fromMeters` / `toMeters`.
 */
export interface TaskBenchmark {
  /** `furthest`: the measured pilot with the greatest scored distance. */
  kind: 'furthest';
  /** The benchmark flight. */
  trackFile: string;
  /** Other pilots with the same scored distance to 0.1 km. The benchmark is
   * the one of them who took the least time on task. */
  tiedWith?: string[];
  /** The benchmark's scored distance: the figure the scores publish. It can
   * be a little more than `whole.meters`, which stops where the flight was
   * last in the air. */
  scoredMeters: number;
  /** The benchmark's whole time on task, and how far it went in it (the
   * furthest it was from the cylinder's edge while airborne). */
  whole: BenchmarkStretch & { meters: number };
  /** Every other pilot of the report, in the report's own pilot order. */
  rows: BenchmarkRow[];
}

// ---------------------------------------------------------------------------
// Whole-comp aggregation model
// ---------------------------------------------------------------------------

/** One task's inputs to the comp aggregate. */
export interface CompTaskResult {
  /** e.g. "Task 1 (2026-01-05)". */
  label: string;
  report: TaskAnalysisReport;
  /** trackFile → cross-task pilot key (see cli pilotKeyFor). */
  pilotKeyByTrackFile: Record<string, string>;
  /** Per-pilot totals for comp ranking. */
  totals: { trackFile: string; pilotName: string; totalScore: number }[];
}

export interface CompMetricAggregate {
  id: string;
  label: string;
  unit: string;
  direction: MetricDirection;
  /** Outcome-derived sanity check, not a behaviour — see MetricComputer.outcome. */
  outcome?: true;
  /** Signed per-task ρ, parallel to CompAnalysisReport.taskLabels (null = not computed). */
  perTaskRho: (number | null)[];
  /**
   * Per-task correlation summary, parallel to taskLabels (null = no
   * correlation on that task). noiseFloor is the α = 0.05 critical |ρ| for
   * that task's n — a task is "informative" when |rho| clears it. It is
   * computed from n when the comp is aggregated, never copied from the
   * stored task report, and for n < 5 it is a number above 1 that no |rho|
   * clears.
   */
  perTaskCorrelation: ({ rho: number; n: number; noiseFloor: number } | null)[];
  /** n-weighted mean |ρ| across tasks; null when no task produced one. */
  meanAbsRho: number | null;
  /**
   * n-weighted mean of SIGNED per-task ρ; null when no task produced one.
   * Flip-flopping tasks cancel here, so |meanSignedRho| ranks consistent
   * separation while meanAbsRho ranks per-day power regardless of
   * direction — the gap between them is the day-dependence signal.
   */
  meanSignedRho: number | null;
  /** Sign counts over informative tasks (|ρ| ≥ that task's noise floor). */
  signSummary: SignSummary;
  /** Classification of signSummary — the finding, not a warning. */
  consistency: SignConsistency;
  /**
   * Correlation of each pilot's mean WITHIN-TASK percentile (0 = lowest
   * value on that task, 1 = highest, ties averaged) vs comp rank. Ranking
   * inside each task first keeps a day's level out of a pilot's mean, so
   * which tasks they flew cannot masquerade as the behaviour.
   */
  compRho: MetricCorrelation | null;
}

/** Sign counts across a metric's informative tasks. */
export interface SignSummary {
  /** Informative tasks with ρ < 0 (larger value ↔ better rank). */
  negative: number;
  /** Informative tasks with ρ > 0 (larger value ↔ worse rank). */
  positive: number;
  /** Tasks whose |ρ| sat under their noise floor (signs not counted). */
  quiet: number;
}

/**
 * How a metric's informative per-task signs read across the comp:
 *  - 'consistent': ≥ 2 informative tasks, all one sign — a trait signal.
 *  - 'leaning': a ≥ 2:1 majority one way.
 *  - 'split': near-even — the payoff depended on the day (the most
 *    interesting outcome, not a failure).
 *  - 'quiet': fewer than 2 informative tasks; nothing to read.
 */
export type SignConsistency = 'consistent' | 'leaning' | 'split' | 'quiet';

/** Optional inputs to aggregateComp. */
export interface CompAnalysisOptions {
  /**
   * The official competition ranking, by cross-task pilot key — the
   * published standings, FTV and all. When given, every comp-level ρ is
   * measured against it and pilots it does not rank are left out. Without
   * it the rank is the sum of the analysed tasks' totals, which knows
   * nothing of FTV or of tasks a pilot was scored on without an analysable
   * track.
   */
  compRanking?: Record<string, { rank: number; totalScore: number }>;
}

export interface CompAnalysisReport {
  /**
   * Set when EVERY task aggregated was scored as open distance — a
   * competition's format is one setting, so in practice all of them or none.
   * Absent means GAP, exactly as on {@link TaskAnalysisReport.format}, so a
   * race aggregate is what it was. A page reads it to say what the figures
   * measure and to print the totals as distances, not points.
   */
  format?: 'open-distance';
  taskLabels: string[];
  /**
   * Comp scores, rank 1 = best; equal totals share a rank. `taskCount` is
   * the number of tasks the pilot was ANALYSED in.
   */
  pilots: { key: string; name: string; taskCount: number; totalScore: number; rank: number }[];
  /** Registry order (union across tasks, first-seen order). */
  metrics: CompMetricAggregate[];
  /**
   * What `pilots[].rank` is: the official standings, or the sum of the
   * analysed tasks' totals. Optional only for payloads built before it
   * existed.
   */
  rankBasis?: 'official' | 'analysed-task-totals';
  /**
   * How unevenly pilots took part. `rho` is Spearman ρ between tasks
   * analysed and comp rank (negative: pilots in more tasks rank better);
   * null when everyone flew the same number. Optional only for payloads
   * built before it existed.
   */
  participation?: { minTasks: number; maxTasks: number; rho: number | null };
}
