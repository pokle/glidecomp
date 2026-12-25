// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

// Behavioural metrics computed across a whole field of tracks: the TASK
// analysis of one task, and the COMP analysis aggregated over a comp's tasks.
// whole field of tracks. See docs/2026-07-18-field-analysis-plan.md.

export type {
  PilotAnalysisContext,
  LegInfo,
  FieldContext,
  MetricFamily,
  MetricDirection,
  PilotMetricValue,
  ReportCell,
  ReportTable,
  ReportSeries,
  CategoricalReportSeries,
  WindHourlySeries,
  WindLegsSeries,
  ClimbHourlySeries,
  ClimbQuantiles,
  DayTimingSeries,
  MetricOutput,
  MetricComputer,
  MetricCopy,
  BenchmarkRow,
  BenchmarkStretch,
  TaskBenchmark,
  CorrelationVerdict,
  MetricCorrelation,
  MetricReport,
  TaskAnalysisBasis,
  FieldAirtimeSplit,
  FieldAirtimeSplitByGoal,
  TaskAnalysisReport,
  FieldThermalsSummary,
  FieldThermalShape,
  FieldPilotClimbs,
  PilotClimbs,
  PilotClimb,
  CompTaskResult,
  CompAnalysisOptions,
  CompMetricAggregate,
  CompAnalysisReport,
  SignSummary,
  SignConsistency,
} from './types';
export { buildFieldContext, airborneSeconds, type BuildFieldContextOptions } from './context';
export { analyseAirborne, type AirborneFlight } from './airborne';
export { buildPilotClimbs } from './pilot-climbs';
export { THERMAL_EDGE_MAX_INTERVAL_S } from './metrics/util';
export { buildTimeGrid, sampleAt, stepFor, type ResampledSample, type ResampledTrack, type TimeGrid } from './resample';
export { clusterSharedThermals, DEFAULT_SHARED_THERMAL_OPTIONS, type SharedThermal, type SharedThermalOptions, type ThermalUse } from './shared-thermals';
export { partitionPhases, DEFAULT_PHASE_OPTIONS, type FlightPhase, type PhaseInterval, type PhasePartitionOptions } from './phase-partition';
export {
  extractThermalShapes,
  extractThermalShape,
  summariseThermalShape,
  DEFAULT_THERMAL_SHAPE_OPTIONS,
  type ThermalShapeSummary,
  type ThermalShape,
  type ThermalShapeBand,
  type ThermalShapePilot,
  type ThermalPilotClimb,
  type ThermalShapeOptions,
  type ThermalSample,
  type ThermalSectorStat,
  type ThermalSubCore,
  type ThermalLean,
  type ThermalWindEstimate,
} from './thermal-shape';
export {
  describeThermalPlace,
  formatThermalPlace,
  NEAR_MARGIN_METERS,
  BETWEEN_MAX_OFFSET_METERS,
  describeOpenDistanceThermalPlace,
  landmarksFromWaypoints,
  type ThermalPlace,
  type PlaceLandmark,
} from './thermal-place';
export { estimateWorkingBand, type WorkingBand, type WorkingBandHour } from './working-band';
export { percentile, median, mean, rankWithTies, spearman, circularMeanWind, combineWindEstimates, type WindSample, type MeanWind } from './stats';
export {
  evaluateField,
  metricCopy,
  metricsForFormat,
  MIN_CORRELATION_N,
  MAX_THERMAL_SHAPES,
} from './evaluate';
export {
  clusterPilotStyles,
  MIN_CLUSTER_PILOTS,
  MIN_COVERAGE,
  STYLE_NICKNAMES,
  type StyleClusterReport,
  type StyleCluster,
  type StyleClusterMember,
  type StyleSignature,
  type SignatureHint,
  type UnclusteredPilot,
} from './clustering';
export {
  findSimilarPilots,
  MIN_COSINE_METRICS,
  type SimilarityRanking,
  type SimilarityContribution,
  type SimilarPilot,
  type SkippedPilot,
  type PilotSimilarityReport,
  type FindSimilarPilotsOptions,
} from './similarity';
export { similarityNoiseFloor } from './similarity-noise-floor';
export { renderTaskAnalysis, renderCompAnalysis, formatMetricValue } from './report';
export { aggregateComp } from './aggregate';
export { ALL_METRICS, FAMILY_ORDER, FAMILY_LABELS } from './registry';
export { TASK_ANALYSIS_VERSION } from './version';
export { spearmanNoiseFloor, roundPercentagesToHundred } from './stats';
export { correlationVerdict } from './evaluate';
export { signConsistency } from './aggregate';
export { buildBenchmark, BENCHMARK_MIN_SHARED_METERS } from './benchmark';
