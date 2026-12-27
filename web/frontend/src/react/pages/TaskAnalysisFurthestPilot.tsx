/**
 * One pilot against the furthest flight of an open-distance task.
 *
 * /comp/:compId/task/:taskId/analysis/furthest/pilot?pilot=<name> — what a
 * row of the "Against the furthest flight" section opens. The row has room
 * for the distance in common and one figure; this page holds the rest: the
 * two flights side by side over the distance both flew, what the furthest
 * flight did after it, and how each figure was worked out.
 *
 * WHY NOT THE PILOT-COMPARISON PAGE (/analysis/similar/pair). That page sets
 * two pilots side by side on their WHOLE-flight behaviours, each as a
 * distance from the field's mean, and adds them into a similarity. Whole
 * flights are exactly what this view must not compare: the furthest flight
 * flew longer, so it has more thermals and more of everything. The figures
 * here are of a different stretch of each flight, and come from the report's
 * `benchmark` and not from its metrics, so that page could not carry them
 * honestly.
 *
 * A PAGE with its own URL, never an overlay (docs/interaction-guide.md). The
 * pilot is the report's own pinned-pilot parameter (`?pilot=`), so a reload
 * and a shared link open the same comparison, and the pin goes with the
 * reader to the other pages of the report. Another pilot is another row of
 * the list, one Back away; the page has no picker of its own. Nothing is computed here: the report is fetched through
 * use-task-report.ts like every sibling, and the engine stored the figures
 * with it.
 *
 * Client-only: a noindex shell in comp-routes.ts. It is a closer look at one
 * row of a section that is server-rendered.
 */
import { useSearchParams } from "react-router-dom";
import { Card } from "@/react/rac/card";
import { LinkButton } from "@/react/rac/button";
import { TaskAnalysisFrame, reportViewState } from "../analysis/TaskAnalysisFrame";
import { useTaskAnalysis } from "../analysis/use-task-report";
import { findTaskAnalysisSection } from "../analysis/sections";
import { FurthestFlightComparison, NoFurthestFlightNote } from "../analysis/FurthestFlight";
import { benchmarkEntries, benchmarkPilot } from "../analysis/benchmark-view";
import { PILOT_PARAM } from "../analysis/PilotPicker";
import { CLASS_PARAM } from "../analysis/use-task-report";
import { compUrlId, taskAnalysisSectionPath, taskFurthestPilotPath } from "../lib/slug";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { useUnits } from "../lib/units";

/** The section this page hangs off. */
const FURTHEST_SECTION = findTaskAnalysisSection("furthest")!;

export function TaskAnalysisFurthestPilot() {
  const bundle = useTaskAnalysis();
  const { compId, taskId, comp, task, report } = bundle;
  const [searchParams] = useSearchParams();
  const units = useUnits();

  useCanonicalPath(
    comp && task
      ? taskFurthestPilotPath(compUrlId(comp, compId), comp.name, taskId, task.name)
      : null
  );

  const name = searchParams.get(PILOT_PARAM);
  const entries = report ? benchmarkEntries(report) : [];
  const entry = name ? (entries.find((e) => e.pilotName === name) ?? null) : null;
  const yardstick = report ? benchmarkPilot(report) : null;

  // Back to the list in the class being read. The pilot stays pinned too:
  // the trail's crumbs carry the same view state.
  const listSearch = new URLSearchParams();
  const cls = searchParams.get(CLASS_PARAM);
  if (cls !== null) listSearch.set(CLASS_PARAM, cls);
  const listQuery = listSearch.toString();
  const listHref =
    taskAnalysisSectionPath(compUrlId(comp, compId), comp?.name, taskId, task?.name, "furthest") +
    (listQuery ? `?${listQuery}` : "");

  // The next pilot of the list, in the class being read.
  const nextEntry = entry ? entries[entries.indexOf(entry) + 1] : undefined;
  const nextSearch = new URLSearchParams(listSearch);
  if (nextEntry) nextSearch.set(PILOT_PARAM, nextEntry.pilotName);
  const next = nextEntry && {
    label: nextEntry.pilotName,
    to: `${taskFurthestPilotPath(
      compUrlId(comp, compId),
      comp?.name,
      taskId,
      task?.name
    )}?${nextSearch.toString()}`,
  };

  const lede = !entry
    ? FURTHEST_SECTION.lede
    : entry.kind === "benchmark"
      ? "The furthest flight of this task."
      : yardstick
        ? `Beside ${yardstick.pilotName}, who flew furthest, over the distance both flew.`
        : FURTHEST_SECTION.lede;

  return (
    <TaskAnalysisFrame
      bundle={bundle}
      // No slug: a leaf under the section, so the title's menu lists nothing.
      section={{ label: entry ? entry.pilotName : FURTHEST_SECTION.label, lede }}
      parent={{ ...FURTHEST_SECTION, search: reportViewState(searchParams) }}
      next={next}
    >
      {({ report }) =>
        !report.benchmark ? (
          <Card>
            <NoFurthestFlightNote />
          </Card>
        ) : entry ? (
          <FurthestFlightComparison report={report} entry={entry} units={units} />
        ) : (
          // A report in hand and nobody by that name in this class, or no
          // name at all: say so, with the way to the pilots who can be
          // compared.
          <Card className="gap-3">
            <p className="text-sm text-muted-foreground">
              {name
                ? `There is no pilot named ${name} in this analysis.`
                : "No pilot is chosen."}{" "}
              Choose a pilot to see their flight beside the furthest one.
            </p>
            <div>
              <LinkButton variant="outline" href={listHref}>
                {FURTHEST_SECTION.label}
              </LinkButton>
            </div>
          </Card>
        )
      }
    </TaskAnalysisFrame>
  );
}
