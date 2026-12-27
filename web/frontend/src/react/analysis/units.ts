/**
 * Unit names as words, for accessible names — "km/h" reads badly in a screen
 * reader; "kilometres per hour" doesn't.
 *
 * Its own module (rather than living in PerPilotMetricList, where it
 * started) because both the table and the charts need it, and the charts are
 * also imported by MetricExplanation — which the table imports, so leaving
 * it in the table would close an import cycle.
 */
import type { UnitPreferences } from "@glidecomp/engine";
import { formatDistance, unitDisplay } from "../lib/units";
import { formatSigned } from "../lib/format";
import type {
  CorrelationVerdict,
  TaskAnalysisReport,
  MetricDirection,
  MetricReport,
} from "./types";

export function unitWords(unit: string): string {
  switch (unit) {
    case "pct":
      return "percent";
    case "m":
      return "metres";
    case "ft":
      return "feet";
    case "m/s":
      return "metres per second";
    case "fpm":
      return "feet per minute";
    case "km/h":
      return "kilometres per hour";
    case "km":
      return "kilometres";
    case "mi":
      return "miles";
    case "nmi":
      return "nautical miles";
    case "mph":
      return "miles per hour";
    case "kts":
      return "knots";
    case "s":
      return "seconds";
    case "min":
      return "minutes";
    case "count":
      return "count";
    case "ratio":
      return "ratio";
    case "deg":
      return "degrees";
    case "/h":
      return "per hour";
    default:
      return unit;
  }
}

export { unitDisplay, type UnitDisplay } from "../lib/units";

/**
 * A ring's distance as a chart letters it, in the reader's unit: "25 km",
 * "2.5 km", "15.5 mi". One decimal, dropped when it is a zero.
 */
export function ringDistanceLabel(meters: number, units: UnitPreferences): string {
  return formatDistance(meters, { decimals: 1, prefs: units }).withUnit.replace(/\.0(?=\D|$)/, "");
}

/**
 * A short ground distance in the reader's distance unit: a thermal's
 * diameter, tens to hundreds of metres. "0.35 km", "0.22 mi", "0.050 km":
 * two decimals, three under a tenth of the unit, so a 50 m core does not read
 * as "0.05" with one figure that means anything.
 */
export function shortDistanceLabel(meters: number, units: UnitPreferences): string {
  const { value } = formatDistance(meters, { prefs: units });
  const decimals = Math.abs(value) < 0.1 ? 3 : 2;
  return formatDistance(meters, { decimals, prefs: units }).withUnit;
}

/**
 * The x labels of a series whose positions are distances (the rings of an
 * open-distance task), lettered in the reader's unit. Null for a series of
 * turnpoints, and for one whose distances do not line up with its labels —
 * the caller then draws the engine's own labels, as it does for a report
 * stored before the field existed.
 *
 * `extra` is how many more distances than labels the series carries: 0 for
 * a horserace (one ring per label), 1 for a waterfall (the edges of its
 * bands).
 */
export function seriesDistanceLabels(
  series: { xLabels: string[]; xDistancesMeters?: number[] },
  units: UnitPreferences,
  extra: 0 | 1
): string[] | null {
  const d = series.xDistancesMeters;
  if (!d || d.length !== series.xLabels.length + extra) return null;
  return d.map((m) => ringDistanceLabel(m, units));
}


/**
 * A copy of the report with every metric's per-pilot values and unit token
 * converted for display. Correlations, percentiles and ranks are invariant
 * under this linear scaling, so everything derived downstream (ρ badges,
 * heatmap percentiles, scatter shapes) is unchanged — only the numbers and
 * unit labels read differently. Engine-authored prose (fieldSummary lines,
 * extraTables cells) is pre-rendered text and stays in metric units.
 *
 * Metrics that need no conversion are returned by reference, so an all-metric
 * viewer gets the original report object back (and memo identities hold).
 */
export function displayReport(
  report: TaskAnalysisReport,
  units: UnitPreferences
): TaskAnalysisReport {
  let changed = false;
  const metrics = report.metrics.map((m) => {
    const conv = unitDisplay(m.unit, units);
    if (conv.factor === 1 && conv.unit === m.unit) return m;
    changed = true;
    return {
      ...m,
      unit: conv.unit,
      perPilot: m.perPilot.map((p) =>
        p.value === null ? p : { ...p, value: p.value * conv.factor }
      ),
    } satisfies MetricReport;
  });
  return changed ? { ...report, metrics } : report;
}

/**
 * How a correlation's verdict reads to a pilot rather than to a statistician.
 *
 * The engine's `CorrelationVerdict` tokens are stored in every report blob and
 * printed by the CLI, so they stay as they are; these are their display forms
 * on the public pages. Note they collapse two axes on purpose — how clear the
 * pattern is (strong/moderate/weak) and whether there is one to read at all
 * (within noise, n too small) — because that is the one question the reader
 * has: how seriously to take this row.
 *
 * "within noise" was the worst offender: it names a statistical procedure
 * rather than a conclusion. "could be chance" says the conclusion. Every
 * threshold behind these words is still spelled out in VerdictLegend.
 */
export function verdictWords(verdict: CorrelationVerdict): string {
  switch (verdict) {
    case "strong":
      return "clear pattern";
    case "moderate":
      return "some pattern";
    case "weak":
      return "faint pattern";
    case "within noise":
      return "could be chance";
    case "n too small":
      return "too few pilots";
    default:
      return verdict;
  }
}

/**
 * How a metric's expected relationship to rank reads in prose. Lives here
 * (not in MetricExplanation, where it started) for the same cycle-breaking
 * reason as unitWords: both the popover and the glossary need it, and the
 * popover links into the glossary.
 */
export function directionWords(direction: MetricDirection): string {
  switch (direction) {
    case "higher":
      return "higher is better";
    case "lower":
      return "lower is better";
    default:
      return "can pay either way";
  }
}

/**
 * A correlation as a reader is shown it: against DOING WELL, not against the
 * rank number.
 *
 * The engine correlates a behaviour with rank, and rank 1 is the best rank.
 * So flying faster, which went with better ranks, came out NEGATIVE, and a
 * reader had to know how ranks are numbered to see that a bar on the left
 * was good news. Every figure on screen is this coefficient with its sign
 * turned over: positive means more of the behaviour went with doing well.
 *
 * It is turned over where it is SHOWN and nowhere else. Stored reports, the
 * engine's own arithmetic (`rho < 0` meaning "more was better") and the
 * command-line report, which says "vs GAP rank" in its heading, keep the
 * engine's sign. So use this for a figure a reader sees, and the raw `rho`
 * for a decision.
 */
export function shownRho(rho: number): number {
  return rho === 0 ? 0 : -rho;
}

/** {@link shownRho} as a figure with its sign: "+0.79", "−0.55", "0.00". */
export function formatShownRho(rho: number): string {
  return formatSigned(shownRho(rho));
}
