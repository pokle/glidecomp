// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Field evaluation: run every registered metric over the FieldContext, then
 * Spearman-correlate each metric's per-pilot values against GAP rank. The
 * correlation ranking is the point of the whole exercise — it says which
 * behaviours actually separate the leaderboard, and therefore which metrics
 * deserve refinement.
 */

import { median, spearman, spearmanNoiseFloor, spearmanNoiseFloorFor } from './stats';
import { ALL_METRICS } from './registry';
import { buildBenchmark } from './benchmark';
import { buildPilotClimbs } from './pilot-climbs';
import type { FlightPhase } from './phase-partition';
import { extractThermalShapes, summariseThermalShape } from './thermal-shape';
import { describeOpenDistanceThermalPlace, describeThermalPlace } from './thermal-place';
import type {
  CorrelationVerdict,
  TaskAnalysisBasis,
  TaskAnalysisReport,
  FieldContext,
  FieldAirtimeSplit,
  FieldAirtimeSplitByGoal,
  FieldThermalsSummary,
  MetricComputer,
  MetricCopy,
  MetricCorrelation,
  MetricOutput,
  MetricReport,
  PilotAnalysisContext,
  PilotMetricValue,
} from './types';

/**
 * Below this many paired values a correlation is shown but gets no verdict.
 *
 * Five is not a taste: it is the smallest field in which ANY order can clear
 * the α = 0.05 noise floor (stats.ts, spearmanNoiseFloor). With four pilots
 * a perfect order turns up in 2 of 24 shuffles. At five, only a perfect
 * order passes; the exact floor does the rest of the work from there, so
 * this limit and the floor agree instead of the limit hiding a floor that
 * was too low. It was 8 until analysis v34, when the floor below 19 pilots
 * was an approximation that let too much through.
 */
export const MIN_CORRELATION_N = 5;

/**
 * The verdict on a correlation of |ρ| = absRho over n pairs. The magnitude
 * conventions (strong ≥ 0.5, moderate ≥ 0.3) apply only AFTER clearing the
 * n-dependent noise floor — at small n, shuffled ranks routinely produce
 * "strong"-sized coefficients, and calling those strong would present luck
 * as a finding. One function so every surface (per-task eval, comp
 * aggregate) judges identically.
 *
 * Everything that clears the floor at n ≤ 14 is 'strong': the floor there is
 * above 0.5. That is what a small field can say — a clear pattern, or none.
 *
 * `noiseFloor` is the sample's own floor where the caller has the sample
 * (stats.ts, spearmanNoiseFloorFor: exact for a small sample with ties).
 * Left out, it is the tie-free floor for n.
 */
export function correlationVerdict(
  absRho: number,
  n: number,
  noiseFloor: number = spearmanNoiseFloor(n),
): CorrelationVerdict {
  if (n < MIN_CORRELATION_N) return 'n too small';
  if (absRho < noiseFloor) return 'within noise';
  return absRho >= 0.5 ? 'strong' : absRho >= 0.3 ? 'moderate' : 'weak';
}

/**
 * A metric's label, explanation and winning phrasings as a report of the
 * given format prints them: the metric's own for a race, and its
 * `openDistanceCopy` over them for an open-distance task. The one place the
 * override is applied, for the report and for anything that reads the
 * registry beside a report (the comp analysis glossary).
 */
export function metricCopy(
  metric: Pick<MetricComputer, 'label' | 'explanation' | 'winning' | 'openDistanceCopy'>,
  openDistance: boolean,
): MetricCopy {
  const base: MetricCopy = {
    label: metric.label,
    explanation: metric.explanation,
    ...(metric.winning ? { winning: metric.winning } : {}),
  };
  return openDistance && metric.openDistanceCopy ? { ...base, ...metric.openDistanceCopy } : base;
}

/**
 * The metrics a report of this format carries — the ONE place the format
 * decides it, so the ranking, the family tables, the glossary and the comp
 * aggregate need no rule of their own.
 *
 * An open-distance task has no course, so it leaves out the metrics that
 * need one ({@link MetricComputer.needsCourse}) and those a sibling replaces
 * there (`openDistance: 'never'`). A race leaves out the metrics that only
 * an open-distance flight has (`openDistance: 'only'`), which is what keeps
 * a race report byte for byte what it was before they existed.
 */
export function metricsForFormat(
  metrics: MetricComputer[],
  openDistance: boolean,
): MetricComputer[] {
  return openDistance
    ? metrics.filter((m) => !m.needsCourse && m.openDistance !== 'never')
    : metrics.filter((m) => m.openDistance !== 'only');
}

export function evaluateField(
  field: FieldContext,
  metrics: MetricComputer[] = ALL_METRICS,
): TaskAnalysisReport {
  const pilots = field.pilots.map((p) => ({
    trackFile: p.trackFile,
    pilotName: p.pilotName,
    rank: p.score.rank,
  }));

  // Each format runs and lists only its own metrics — see metricsForFormat.
  const openDistance = field.scoreResult.format === 'open-distance';
  const applicable = metricsForFormat(metrics, openDistance);

  const reports: MetricReport[] = applicable.map((m) => {
    let output: MetricOutput | null = null;
    let error: string | undefined;
    try {
      output = m.compute(field);
    } catch (err) {
      // A broken metric shows its failure in the report instead of killing
      // the whole analysis (and every other metric) with it.
      error = err instanceof Error ? err.message : String(err);
    }

    const copy = metricCopy(m, openDistance);
    const perPilot = alignPerPilot(field, m.id, output?.perPilot ?? []);
    const correlation = correlate(m.id, perPilot, pilots.map((p) => p.rank));
    return {
      id: m.id,
      label: copy.label,
      shortLabel: m.shortLabel,
      unit: m.unit,
      family: m.family,
      direction: m.direction,
      explanation: copy.explanation,
      ...(m.outcome ? { outcome: true as const } : {}),
      ...(copy.winning ? { winning: copy.winning } : {}),
      perPilot,
      fieldSummary: output?.fieldSummary,
      extraTables: output?.extraTables,
      extraSeries: output?.extraSeries,
      correlation,
      ...(error !== undefined ? { error } : {}),
    };
  });

  const thermals = buildThermals(field);
  // Null on a race: a race report carries no such field and is byte for
  // byte what it was.
  const benchmark = buildBenchmark(field);
  const climbs = buildPilotClimbs(field);
  return {
    // Written only when it is not GAP, so a race report is byte-for-byte
    // what it was — see TaskAnalysisReport.format.
    ...(openDistance ? { format: 'open-distance' as const } : {}),
    basis: buildBasis(field),
    pilots,
    metrics: reports,
    ...(thermals ? { thermals } : {}),
    ...(benchmark ? { benchmark } : {}),
    ...(climbs ? { climbs } : {}),
  };
}

/** Most shapes one stored report carries; keeps the gzipped blob bounded. */
export const MAX_THERMAL_SHAPES = 40;

/**
 * Reconstruct the task's shared thermals as shape summaries (point clouds
 * stripped — the 3D replay draws the pilots' actual trails instead).
 *
 * Only multi-pilot shapes with ≥ 3 bands qualify: one pilot's climb has no
 * cross-pilot structure, and under three bands there is no axis to measure.
 * When more qualify than the cap allows, the least-shared are dropped and
 * `totalShapeCount` records what existed — a consumer must say "top N of M",
 * never present the cap as the census.
 *
 * Failure here degrades to an absent field rather than killing the report,
 * matching the per-metric error handling above.
 */
function buildThermals(field: FieldContext): FieldThermalsSummary | undefined {
  try {
    const shapes = extractThermalShapes(
      field.pilots.map((p) => ({
        fixes: p.fixes,
        thermals: p.thermals,
        circles: p.circles.circles,
        label: p.pilotName,
      })),
    ).filter((s) => s.pilotCount >= 2 && s.bands.length >= 3);
    if (shapes.length === 0) return undefined;

    let kept = shapes;
    if (shapes.length > MAX_THERMAL_SHAPES) {
      const byPilots = [...shapes].sort(
        (a, b) => b.pilotCount - a.pilotCount || b.samples.length - a.samples.length,
      );
      const keep = new Set(byPilots.slice(0, MAX_THERMAL_SHAPES).map((s) => s.id));
      kept = shapes.filter((s) => keep.has(s.id));
    }
    return {
      shapes: kept.map((shape) => {
        // An open-distance task has no course to name a thermal by, so it
        // is named against the comp's waypoints (and against the take-off
        // where the comp has none). A race is named as it always was.
        const { lat, lon } = shape.origin;
        const place =
          field.scoreResult.format === 'open-distance'
            ? describeOpenDistanceThermalPlace(field.task, lat, lon, field.landmarks ?? [])
            : describeThermalPlace(field.task, lat, lon);
        return { ...summariseThermalShape(shape), ...(place ? { place } : {}) };
      }),
      totalShapeCount: shapes.length,
    };
  } catch {
    return undefined;
  }
}

/**
 * Re-align a metric's perPilot array to FieldContext.pilots order by
 * trackFile. Tolerates any order; a missing pilot becomes null, a duplicate
 * or unknown trackFile is an authoring bug worth failing loudly on.
 */
function alignPerPilot(
  field: FieldContext,
  metricId: string,
  values: PilotMetricValue[],
): PilotMetricValue[] {
  const byTrack = new Map<string, PilotMetricValue>();
  for (const v of values) {
    if (byTrack.has(v.trackFile)) {
      throw new Error(`metric ${metricId}: duplicate perPilot entry for ${v.trackFile}`);
    }
    byTrack.set(v.trackFile, v);
  }
  const aligned = field.pilots.map(
    (p) => byTrack.get(p.trackFile) ?? { trackFile: p.trackFile, value: null },
  );
  for (const p of field.pilots) byTrack.delete(p.trackFile);
  if (byTrack.size > 0) {
    throw new Error(
      `metric ${metricId}: perPilot entries for unknown trackFiles: ${[...byTrack.keys()].join(', ')}`,
    );
  }
  return aligned;
}

function correlate(
  metricId: string,
  perPilot: PilotMetricValue[],
  ranks: number[],
): MetricCorrelation | null {
  const values: number[] = [];
  const pairedRanks: number[] = [];
  for (let i = 0; i < perPilot.length; i++) {
    const v = perPilot[i].value;
    if (v === null || !isFinite(v)) continue;
    values.push(v);
    pairedRanks.push(ranks[i]);
  }
  const n = values.length;
  const rho = spearman(values, pairedRanks);
  if (!isFinite(rho)) return null;
  const absRho = Math.abs(rho);
  // The floor for THIS sample: a small field with a tie has its own.
  const noiseFloor = spearmanNoiseFloorFor(values, pairedRanks);
  return {
    metricId,
    rho,
    absRho,
    n,
    noiseFloor,
    verdict: correlationVerdict(absRho, n, noiseFloor),
  };
}

/**
 * Share of airborne time in each phase, pooled over `pilots`.
 *
 * Pooled (total seconds per phase / total seconds), not a mean of per-pilot
 * shares: the question is what the DAY — or this group of it — was like, and
 * a pilot who landed after ten minutes is ten minutes of evidence about it,
 * not an equal vote with someone who flew for three hours.
 */
function accumulateAirtime(pilots: PilotAnalysisContext[]): FieldAirtimeSplit {
  const seconds: Record<FlightPhase, number> = { climb: 0, glide: 0, search: 0 };
  for (const p of pilots) {
    for (const ph of p.phases) seconds[ph.phase] += ph.durationSeconds;
  }
  const total = seconds.climb + seconds.glide + seconds.search;
  const pct = (s: number) => (total > 0 ? (s / total) * 100 : 0);
  return {
    climbPct: pct(seconds.climb),
    glidePct: pct(seconds.glide),
    searchPct: pct(seconds.search),
    airborneSeconds: total,
  };
}

function buildAirtimeSplit(field: FieldContext): FieldAirtimeSplit {
  return accumulateAirtime(field.pilots);
}

/**
 * The field split, grouped by whether the pilot made goal.
 *
 * Absent when either group is empty (a 0% or 100% goal day has nothing to
 * compare) or when a group contributed no airborne time.
 */
function buildAirtimeSplitByGoal(field: FieldContext): FieldAirtimeSplitByGoal | undefined {
  const made = field.pilots.filter((p) => p.score.madeGoal);
  const out = field.pilots.filter((p) => !p.score.madeGoal);
  if (made.length === 0 || out.length === 0) return undefined;
  const madeGoal = accumulateAirtime(made);
  const didNotMakeGoal = accumulateAirtime(out);
  if (madeGoal.airborneSeconds <= 0 || didNotMakeGoal.airborneSeconds <= 0) {
    return undefined;
  }
  return { madeGoal, didNotMakeGoal };
}

/**
 * First takeoff → last landing across the analysed pilots.
 *
 * The pair the airtime total needs to mean anything: 80 hours over 30 pilots
 * is a long day or a crowded one, and only the window says which. Null when no
 * pilot has a usable flight window (every pilot's phases are empty too, so the
 * whole basis is degenerate).
 */
function buildAnalysisWindow(field: FieldContext): { from: string; to: string } | undefined {
  let from = Infinity;
  let to = -Infinity;
  for (const p of field.pilots) {
    if (p.landingIndex <= p.takeoffIndex) continue;
    from = Math.min(from, p.fixes[p.takeoffIndex].time);
    to = Math.max(to, p.fixes[p.landingIndex].time);
  }
  if (!isFinite(from) || !isFinite(to)) return undefined;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

/**
 * How far the analysed field flew: the furthest and the median scored open
 * distance. Undefined for a field of no pilots.
 */
function buildDistance(field: FieldContext): TaskAnalysisBasis['distance'] {
  const distances = field.pilots.map((p) => p.score.flownDistance);
  if (distances.length === 0) return undefined;
  return { furthestMeters: Math.max(...distances), medianMeters: median(distances) };
}

function buildBasis(field: FieldContext): TaskAnalysisBasis {
  const analysisWindow = buildAnalysisWindow(field);
  // An open-distance task has no goal, so the day is stated in distance and
  // the goal facts are left OUT rather than published as zeroes: "0 of 5
  // made goal" would read as the hardest day there is, on a day that may
  // have been a personal best for the whole field.
  if (field.scoreResult.format === 'open-distance') {
    const distance = buildDistance(field);
    return {
      ...buildMeasurementBasis(field),
      ...(analysisWindow ? { analysisWindow } : {}),
      ...(distance ? { distance } : {}),
    };
  }
  const airtimeSplitByGoal = buildAirtimeSplitByGoal(field);
  return {
    ...buildMeasurementBasis(field),
    ...(analysisWindow ? { analysisWindow } : {}),
    ...(airtimeSplitByGoal ? { airtimeSplitByGoal } : {}),
    // Always stated, zero included: "0 of 44 made goal" is the day's loudest
    // fact, not a missing measurement. Over the ANALYSED field (`pilots`, not
    // `scoreResult.pilotScores`) so the share stays checkable against this
    // report's own tables — see TaskAnalysisBasis.goalCount, which also
    // records where that parts company with the sweep's bands.
    goalCount: field.pilots.filter((p) => p.score.madeGoal).length,
  };
}

/** The basis facts every format states: what was measured, and over what. */
function buildMeasurementBasis(field: FieldContext) {
  return {
    pilotCount: field.pilots.length,
    gridStepSeconds: field.grid.stepSeconds,
    sharedThermalCount: field.sharedThermals.length,
    multiPilotThermalCount: field.sharedThermals.filter((s) => s.pilotCount >= 2).length,
    workingBandFloor: field.workingBand.floorMeters,
    workingBandCeiling: field.workingBand.ceilingMeters,
    workingBandFallback: field.workingBand.usedFallback,
    airtimeSplit: buildAirtimeSplit(field),
  };
}
