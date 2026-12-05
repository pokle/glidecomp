/**
 * Every pilot against the furthest flight: the words and figures of that
 * view, worked out from the report's `benchmark` (engine: analysis/
 * benchmark.ts). The engine measured everything; this module only reads it.
 *
 * PURE: no React, no DOM. The list of pilots (the section page) and one
 * pilot's page both read from here, so the two cannot disagree about who is
 * compared with whom, and each figure's label sits beside the sentence that
 * says how it was worked out.
 */
import { formatDistance, type UnitPreferences } from "@glidecomp/engine";
import { unitDisplay } from "../lib/units";
import type {
  BenchmarkRow,
  BenchmarkStretch,
  TaskAnalysisReport,
  TaskBenchmark,
} from "./types";

/** A pilot of the report, as this view names them. */
export interface BenchmarkPilot {
  trackFile: string;
  pilotName: string;
  rank: number;
}

/** One pilot's place in the view. */
export type BenchmarkEntry = BenchmarkPilot &
  (
    | { kind: "benchmark" }
    | { kind: "compared"; row: ComparedRow }
    | { kind: "no-window" }
    | { kind: "no-shared-distance" }
  );

/** A row with its comparison in hand. */
export type ComparedRow = BenchmarkRow &
  Required<Pick<BenchmarkRow, "fromMeters" | "toMeters" | "pilot" | "benchmark" | "beyond">>;

function isCompared(row: BenchmarkRow): row is ComparedRow {
  return (
    !row.reason &&
    row.fromMeters !== undefined &&
    row.toMeters !== undefined &&
    row.pilot !== undefined &&
    row.benchmark !== undefined &&
    row.beyond !== undefined
  );
}

/** The benchmark flight's pilot, or null where the report names nobody it holds. */
export function benchmarkPilot(
  report: Pick<TaskAnalysisReport, "pilots" | "benchmark">
): BenchmarkPilot | null {
  const b = report.benchmark;
  if (!b) return null;
  return report.pilots.find((p) => p.trackFile === b.trackFile) ?? null;
}

/**
 * Every pilot of the report in the report's order (by rank), each as the
 * benchmark, a comparison, or the reason there is none. A pilot the benchmark
 * holds no row for is left out: there is nothing to say about them.
 */
export function benchmarkEntries(
  report: Pick<TaskAnalysisReport, "pilots" | "benchmark">
): BenchmarkEntry[] {
  const b = report.benchmark;
  if (!b) return [];
  const rows = new Map(b.rows.map((r) => [r.trackFile, r]));
  const out: BenchmarkEntry[] = [];
  for (const p of report.pilots) {
    const pilot = { trackFile: p.trackFile, pilotName: p.pilotName, rank: p.rank };
    if (p.trackFile === b.trackFile) {
      out.push({ ...pilot, kind: "benchmark" });
      continue;
    }
    const row = rows.get(p.trackFile);
    if (!row) continue;
    if (isCompared(row)) out.push({ ...pilot, kind: "compared", row });
    else out.push({ ...pilot, kind: row.reason === "no-window" ? "no-window" : "no-shared-distance" });
  }
  return out;
}

/** The names of the pilots tied with the benchmark at the scored distance. */
export function tiedNames(
  report: Pick<TaskAnalysisReport, "pilots" | "benchmark">
): string[] {
  const tied = report.benchmark?.tiedWith ?? [];
  return tied
    .map((f) => report.pilots.find((p) => p.trackFile === f)?.pilotName)
    .filter((n): n is string => n !== undefined);
}

/** "1, 2 and 3". */
export function listOfNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * A length of flying time: "2h 51m", "44 min", or "under 1 min". Minutes, as
 * the figures are read; the engine times a stretch on fixes 10 s apart, so
 * seconds would claim more than it measured.
 */
export function formatStretchTime(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** Two times less than a minute apart. */
export const SAME_TIME = "within a minute";

/**
 * How the pilot's time over the shared distance sits against the
 * benchmark's: "15 min slower", "3 min faster", or "within a minute".
 */
export function timeDifferenceWords(pilotSeconds: number, benchmarkSeconds: number): string {
  const diff = pilotSeconds - benchmarkSeconds;
  if (Math.abs(diff) < 60) return SAME_TIME;
  return `${formatStretchTime(Math.abs(diff))} ${diff > 0 ? "slower" : "faster"}`;
}

/** A distance of the view in the reader's unit, to one decimal: "66.2 km". */
export function stretchDistance(meters: number, units: UnitPreferences): string {
  return formatDistance(meters, { decimals: 1, prefs: units }).withUnit;
}

/** How far the two flew in common. */
export function sharedMeters(row: ComparedRow): number {
  return row.toMeters - row.fromMeters;
}

function rate(value: number | null, engineUnit: "m/s" | "km/h", units: UnitPreferences): string {
  if (value === null) return "none";
  const { unit, factor } = unitDisplay(engineUnit, units);
  const shown = value * factor;
  // Feet per minute are whole numbers; everything else reads to one decimal.
  return `${unit === "fpm" ? shown.toFixed(0) : shown.toFixed(1)} ${unit}`;
}

function bandPercent(value: number | null): string {
  if (value === null) return "none";
  return `${Math.round(value)}%`;
}

/** One figure of a flight over a stretch, with how it was worked out. */
export interface StretchFigure {
  id: string;
  label: string;
  /** The figure for each flight given, in the order given. */
  values: string[];
  /** The inputs and the arithmetic, in a sentence. */
  how: string;
}

/**
 * The figures of one or two flights over the same stretch, in reading order.
 * `stretch` is the sentence part that names the stretch: every `how` is
 * written against "that time", which the first figure defines.
 */
export function stretchFigures(
  flights: BenchmarkStretch[],
  timeHow: string,
  units: UnitPreferences
): StretchFigure[] {
  const each = (read: (s: BenchmarkStretch) => string) => flights.map(read);
  return [
    {
      id: "time",
      label: "Time taken",
      values: each((s) => formatStretchTime(s.seconds)),
      how: timeHow,
    },
    {
      id: "thermals",
      label: "Thermals taken",
      values: each((s) => String(s.thermals)),
      how: "The thermals the pilot entered in that time.",
    },
    {
      id: "climbing",
      label: "Time climbing",
      values: each((s) => formatStretchTime(s.climbSeconds)),
      how: "The part of that time spent climbing in a thermal.",
    },
    {
      id: "gliding",
      label: "Time gliding",
      values: each((s) => formatStretchTime(s.glideSeconds)),
      how: "The part of that time spent gliding with real net speed.",
    },
    {
      id: "searching",
      label: "Time searching",
      values: each((s) => formatStretchTime(s.searchSeconds)),
      how: "The part of that time that was neither: finding lift, staying up, deciding what to do next.",
    },
    {
      id: "climb-rate",
      label: "Mean climb rate",
      values: each((s) => rate(s.climbRate, "m/s", units)),
      how: "The height gained in those thermals, divided by the time spent in them. A thermal entered in that time counts whole.",
    },
    {
      id: "glide-speed",
      label: "Mean glide speed",
      values: each((s) => rate(s.glideSpeed, "km/h", units)),
      how: "The distance covered on the glides begun in that time, divided by the time they took.",
    },
    {
      id: "lowest",
      label: "Lowest point",
      values: each((s) => bandPercent(s.lowestBandPct)),
      how:
        "The lowest altitude in that time, as a percentage of the day's working band. " +
        "0% is where the lowest tenth of the field's climbs started, and 100% is where the highest tenth stopped. " +
        "A negative value is below that.",
    },
  ];
}

/** How the time over a shared stretch was measured, naming its two ends. */
export function sharedTimeHow(row: ComparedRow, units: UnitPreferences): string {
  const to = stretchDistance(row.toMeters, units);
  if (row.fromMeters > 0) {
    return (
      `From the first time each pilot was ${stretchDistance(row.fromMeters, units)} from the edge ` +
      `of the take-off cylinder to the first time each was ${to} from it. ` +
      "The stretch starts there because one of the two took off outside the cylinder."
    );
  }
  return (
    "From the start of each pilot's time on task to the first time each was " +
    `${to} from the edge of the take-off cylinder. It is measured by distance and not by the clock, ` +
    "so it does not matter when either of them took off."
  );
}

/** How the benchmark's whole flight was timed. */
export function wholeTimeHow(): string {
  return (
    "The whole time on task: from the last time the pilot left the take-off cylinder, " +
    "or from take-off if that was outside it, to the furthest point of the flight."
  );
}

/**
 * The one line a row of the list carries under the pilot's name: the
 * distance in common with the furthest flight, and how the pilot's time over
 * it compares.
 */
export function entryDetail(
  entry: BenchmarkEntry,
  benchmark: TaskBenchmark,
  units: UnitPreferences
): string {
  switch (entry.kind) {
    case "benchmark":
      return `The furthest flight · ${stretchDistance(benchmark.scoredMeters, units)}`;
    case "compared":
      return (
        `${stretchDistance(sharedMeters(entry.row), units)} in common · ` +
        timeDifferenceWords(entry.row.pilot.seconds, entry.row.benchmark.seconds)
      );
    case "no-window":
      return "No time on task to compare";
    case "no-shared-distance":
      return "Under 1 km in common";
  }
}
