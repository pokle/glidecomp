/**
 * Every pilot against the furthest flight of an open-distance task.
 *
 * A VIEW beside the ranking, never a second ranking: the report's
 * correlations are still measured against the whole field. What this adds is
 * the question a pilot asks after a distance day — "what did the one who went
 * furthest do that I did not?" — answered like for like, over the distance
 * both flew, and then by what the furthest flight did after it.
 *
 * Two surfaces, one source (benchmark-view.ts, reading the report's
 * `benchmark`):
 *
 * - {@link FurthestFlightList}: the body of the "furthest" section. The
 *   furthest flight named, then every pilot as a row that opens their own
 *   comparison. Server-rendered with its section.
 * - {@link FurthestFlightComparison}: one pilot's page — a table of the two
 *   flights over the shared distance, what the furthest flight did after it,
 *   and how each figure was worked out.
 *
 * The table is the exact reading and there is no chart: eight figures for two
 * flights read faster as numbers side by side than as marks.
 *
 * SSR-safe: nothing here touches the DOM.
 */
import { Link as AriaLink } from "react-aria-components";
import { Card, CardTitle, cardSurface } from "@/react/rac/card";
import { RowContent } from "@/react/rac/grid-list";
import { navRowClass } from "@/react/rac/nav-list";
import { cn } from "@/react/lib/utils";
import { ordinal } from "../lib/format";
import type { UnitPreferences } from "../lib/units";
import {
  benchmarkEntries,
  benchmarkPilot,
  entryDetail,
  formatStretchTime,
  listOfNames,
  SAME_TIME,
  sharedMeters,
  sharedTimeHow,
  stretchDistance,
  stretchFigures,
  tiedNames,
  timeDifferenceWords,
  wholeTimeHow,
  type BenchmarkEntry,
  type StretchFigure,
} from "./benchmark-view";
import type { TaskAnalysisReport, TaskBenchmark } from "./types";

type Report = Pick<TaskAnalysisReport, "pilots" | "benchmark">;

/** Why a report has nothing to show here: a race, or a field of one. */
export function NoFurthestFlightNote() {
  return (
    <p className="text-sm text-muted-foreground">
      There is no furthest flight to compare with on this task. This comparison
      is made on an open-distance task with two or more flights that could be
      measured.
    </p>
  );
}

/**
 * The furthest flight in a sentence, with whatever a reader must know before
 * trusting it as the yardstick: a tie, and a flight ranked ahead of it that
 * could not be measured.
 */
function BenchmarkSummary({
  report,
  benchmark,
  units,
}: {
  report: Report;
  benchmark: TaskBenchmark;
  units: UnitPreferences;
}) {
  const pilot = benchmarkPilot(report);
  if (!pilot) return null;
  const tied = tiedNames(report);
  return (
    <>
      <p>
        <span className="font-semibold">{pilot.pilotName}</span> flew furthest:{" "}
        <span className="tabular-nums">
          {stretchDistance(benchmark.scoredMeters, units)}, in{" "}
          {formatStretchTime(benchmark.whole.seconds)}
        </span>{" "}
        on task.
      </p>
      {tied.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {listOfNames(tied)} {tied.length === 1 ? "was" : "were"} scored the same distance.{" "}
          {pilot.pilotName} took the least time on task, so theirs is the flight the others
          are compared with.
        </p>
      ) : null}
      {pilot.rank > 1 ? (
        <p className="text-sm text-muted-foreground">
          {pilot.pilotName} is ranked {ordinal(pilot.rank)} on this task. This is the furthest
          flight with a tracklog that could be measured: a flight with no tracklog cannot be
          compared.
        </p>
      ) : null}
    </>
  );
}

/** The section's body: the furthest flight, then a row for every pilot. */
export function FurthestFlightList({
  report,
  units,
  hrefFor,
}: {
  report: Report;
  units: UnitPreferences;
  /** One pilot's comparison page, by name. */
  hrefFor: (pilotName: string) => string;
}) {
  const benchmark = report.benchmark;
  if (!benchmark) {
    return (
      <Card>
        <NoFurthestFlightNote />
      </Card>
    );
  }
  const entries = benchmarkEntries(report);
  return (
    <>
      <Card className="gap-2">
        <BenchmarkSummary report={report} benchmark={benchmark} units={units} />
      </Card>
      <section aria-labelledby="furthest-pilots-heading" className="flex flex-col gap-3">
        <h2 id="furthest-pilots-heading" className="text-lg font-semibold">
          Each pilot
        </h2>
        <p className="text-sm text-muted-foreground">
          The distance each pilot flew in common with the furthest flight, and how their time
          over it compares.
        </p>
        <ul
          aria-label="Each pilot against the furthest flight"
          className={cn(cardSurface, "divide-y divide-border overflow-hidden")}
        >
          {entries.map((entry) => (
            <EntryRow
              key={entry.trackFile}
              entry={entry}
              benchmark={benchmark}
              units={units}
              href={hrefFor(entry.pilotName)}
            />
          ))}
        </ul>
      </section>
    </>
  );
}

function EntryRow({
  entry,
  benchmark,
  units,
  href,
}: {
  entry: BenchmarkEntry;
  benchmark: TaskBenchmark;
  units: UnitPreferences;
  href: string;
}) {
  const leading = (
    <span className="w-8 shrink-0 font-medium tabular-nums text-muted-foreground">
      <span className="sr-only">Rank </span>
      {entry.rank}
    </span>
  );
  // A pilot with nothing to compare opens nothing, so the row claims
  // nothing: no link and no chevron. The line under the name says why.
  const opens = entry.kind === "benchmark" || entry.kind === "compared";
  const content = (
    <RowContent
      leading={leading}
      title={entry.pilotName}
      detail={entryDetail(entry, benchmark, units)}
      // Wraps where a phone is too narrow for it: both halves of the line
      // are the row's reading, and a clipped one says less than nothing.
      detailClassName="whitespace-normal tabular-nums"
      chevron={opens}
    />
  );
  return (
    <li>
      {opens ? (
        <AriaLink href={href} className={cn(navRowClass, "min-h-14")}>
          {content}
        </AriaLink>
      ) : (
        <div className={cn(navRowClass, "min-h-14")}>{content}</div>
      )}
    </li>
  );
}

/**
 * The figures as a table: one row a figure, one column a flight. A real
 * table, so a screen reader reads each value with its figure and its pilot.
 */
function FiguresTable({
  caption,
  columns,
  figures,
}: {
  caption: string;
  columns: string[];
  figures: StretchFigure[];
}) {
  return (
    <table className="w-full table-fixed border-collapse text-base">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b">
          <th scope="col" className="w-[38%] py-2 pr-2 text-left text-sm font-normal text-muted-foreground">
            <span className="sr-only">Figure</span>
          </th>
          {columns.map((name) => (
            <th
              key={name}
              scope="col"
              className="py-2 pl-2 text-right align-bottom text-sm font-semibold break-words"
            >
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {figures.map((f) => (
          <tr key={f.id} className="border-b last:border-b-0">
            <th scope="row" className="py-2 pr-2 text-left text-sm font-normal text-muted-foreground">
              {f.label}
            </th>
            {f.values.map((value, i) => (
              <td key={i} className="py-2 pl-2 text-right tabular-nums">
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How each figure was worked out: its inputs and its arithmetic, in words. */
function FiguresMethod({ figures, extra }: { figures: StretchFigure[]; extra?: StretchFigure[] }) {
  return (
    <Card aria-labelledby="furthest-method-heading" className="gap-3">
      <CardTitle id="furthest-method-heading">How each figure is worked out</CardTitle>
      <dl className="flex flex-col gap-3 text-sm">
        {[...figures, ...(extra ?? [])].map((f) => (
          <div key={f.id}>
            <dt className="font-semibold">{f.label}</dt>
            <dd className="text-muted-foreground">{f.how}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/**
 * One pilot's page. `entry` is that pilot's place in the view; the page
 * that holds this has already dealt with a name nobody answers to.
 */
export function FurthestFlightComparison({
  report,
  entry,
  units,
}: {
  report: Report;
  entry: BenchmarkEntry;
  units: UnitPreferences;
}) {
  const benchmark = report.benchmark;
  const yardstick = benchmarkPilot(report);
  if (!benchmark || !yardstick) return null;

  if (entry.kind === "benchmark") {
    const figures = stretchFigures([benchmark.whole], wholeTimeHow(), units);
    return (
      <>
        <Card aria-labelledby="furthest-whole-heading" className="gap-3">
          <CardTitle id="furthest-whole-heading">The furthest flight</CardTitle>
          <BenchmarkSummary report={report} benchmark={benchmark} units={units} />
          <p className="text-sm text-muted-foreground">
            Every other pilot of this task is compared with this flight. These are its
            figures over its whole time on task.
          </p>
          <FiguresTable
            caption={`${entry.pilotName}'s whole time on task`}
            columns={[entry.pilotName]}
            figures={figures}
          />
        </Card>
        <FiguresMethod figures={figures} />
      </>
    );
  }

  if (entry.kind !== "compared") {
    return (
      <Card className="gap-2">
        <p>
          {entry.kind === "no-window"
            ? `${entry.pilotName} has no time on task that could be measured, so there is nothing to compare.`
            : `${entry.pilotName} and ${yardstick.pilotName} flew less than 1 km of the same distance, which is too little to compare.`}
        </p>
      </Card>
    );
  }

  const row = entry.row;
  const shared = stretchDistance(sharedMeters(row), units);
  const difference = timeDifferenceWords(row.pilot.seconds, row.benchmark.seconds);
  const figures = stretchFigures([row.pilot, row.benchmark], sharedTimeHow(row, units), units);
  const apart: StretchFigure[] =
    row.meanSeparationMeters === undefined
      ? []
      : [
          {
            id: "apart",
            label: "How far apart they flew",
            values: [stretchDistance(row.meanSeparationMeters, units)],
            how:
              "The distance between the two pilots at 10 points spread evenly along the shared distance, " +
              "each taken where the pilot was when they first got that far, and then averaged. " +
              "It is not at the same moment: the two flew that ground at different times.",
          },
        ];

  return (
    <>
      <Card aria-labelledby="furthest-shared-heading" className="gap-3">
        <CardTitle id="furthest-shared-heading">Over the {shared} both flew</CardTitle>
        <p className="text-sm text-muted-foreground">
          Both pilots flew at least {stretchDistance(row.toMeters, units)} from the edge of
          the take-off cylinder. This is {entry.pilotName}'s flight to that point, beside{" "}
          {yardstick.pilotName}'s flight to the same distance.
        </p>
        <FiguresTable
          caption={`${entry.pilotName} and ${yardstick.pilotName} over the ${shared} both flew`}
          columns={[entry.pilotName, yardstick.pilotName]}
          figures={figures}
        />
        <p className="text-sm">
          Over it, {entry.pilotName} {difference === SAME_TIME ? "took the same time, " : "was "}
          <span className="font-semibold">{difference}</span>
          {row.meanSeparationMeters === undefined
            ? "."
            : `, and the two flew ${stretchDistance(row.meanSeparationMeters, units)} apart on average.`}
        </p>
      </Card>

      <Card aria-labelledby="furthest-beyond-heading" className="gap-2">
        <CardTitle id="furthest-beyond-heading">After that</CardTitle>
        <p>
          {yardstick.pilotName} flew on for another{" "}
          <span className="font-semibold tabular-nums">
            {stretchDistance(row.beyond.meters, units)}
          </span>
          , in{" "}
          <span className="font-semibold tabular-nums">
            {formatStretchTime(row.beyond.seconds)}
          </span>
          .
        </p>
        <p className="text-sm text-muted-foreground">
          The furthest point of {yardstick.pilotName}'s flight, less the shared distance; and
          the time from when they first passed it to when they got there.
        </p>
      </Card>

      <FiguresMethod figures={figures} extra={apart} />
    </>
  );
}
