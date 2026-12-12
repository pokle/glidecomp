/**
 * Task analysis — the behavioural metrics for one task's field, and
 * which of them actually separated the leaderboard.
 *
 * PUBLIC (a hidden `test` comp opens only for its admins and holders of its
 * share link — `readVisibleComp()` in the worker's routes/analysis.ts; the
 * API 404s it for anyone else, and this page reflects that rather than
 * second-guessing it).
 *
 * Its own page rather than a section on the task page: it is a long,
 * exploratory read that shouldn't compete with the official scores.
 *
 * Lives at /comp/:compId/task/:taskId/analysis — this task's chapter of the
 * comp analysis. Both the URL and the breadcrumb parent on the TASK,
 * so the H1 is "Task analysis" and the task's name sits in the standfirst. The
 * whole-comp report, which collects every chapter, is a sibling link in the
 * bar's ⋯ menu.
 *
 * This page is a CONTENTS LIST, not the report. It was the whole report until
 * August 2026 — basis, debrief, weather, thermals, ranking, heatmap, clusters,
 * every per-family table and every footnote, in one scroll with a table of
 * contents to survive it. What it is now is one box per section: its name, and
 * one line of what this task has in it. Nothing else. A box is something to
 * choose between, so it carries no explanation — whatever needs explaining is
 * on the other side of the box, on the section's own page
 * (pages/TaskAnalysisSection.tsx, analysis/sections.ts).
 *
 * The fact lines are the old basis box, redistributed: its four tiles said
 * pilots, airtime, thermals and working band with nothing to say which
 * section each belonged to, and each now sits on the box for the section it
 * describes (analysis/basis-facts.ts). What was left over — the airtime
 * split, and the count of pilots the scores hold that this could not measure —
 * belongs to no section and stays in AnalysisBasis above the boxes.
 *
 * The boxes sit in three named groups, in a fixed order
 * (TASK_ANALYSIS_GROUPS in analysis/sections.ts): the behaviours first,
 * because which of them went with better ranks is the finding and each
 * pilot's readings are the evidence for it; then the day that shaped them;
 * then the pilots compared with each other. The method note is last, under
 * no heading.
 *
 * SSR'd via loadTaskAnalysis + functions/comp/[[path]].ts: the server
 * seeds the most-recently-cached report from `useInitialData()`, or a pending
 * placeholder while the first compute runs; the client hydrates from the same
 * data and takes over polling.
 */
import { STRATEGY_VERDICTS, winningLabel } from "../analysis/types";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import { Card, CardTitle } from "@/react/rac/card";
import { Badge } from "@/react/rac/badge";
import { compUrlId, taskAnalysisPath, taskAnalysisSectionPath, taskSimilarityPath } from "../lib/slug";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { AnalysisBasis } from "../analysis/AnalysisBasis";
import { TASK_ANALYSIS_ICONS } from "../analysis/section-icons";
import {
  SIMILAR_PILOTS_LABEL,
  TaskAnalysisFrame,
  isEmptySection,
} from "../analysis/TaskAnalysisFrame";
import { useTaskAnalysis } from "../analysis/use-task-report";
import {
  TASK_ANALYSIS_GROUPS,
  findTaskAnalysisSection,
  type TaskAnalysisPageKey,
  type TaskAnalysisSectionSlug,
} from "../analysis/sections";
import { rankMetrics } from "../analysis/SeparationRanking";
import { EXCLUDED_PILOTS_ID } from "../analysis/Footnotes";
import { fieldFact, thermalsFact, windFact } from "../analysis/basis-facts";
import { benchmarkPilot, stretchDistance } from "../analysis/benchmark-view";
import { useUnits } from "../lib/units";
import type { MetricReport } from "../analysis/types";
import { useMounted } from "../lib/use-mounted";

/** How many behaviours the strategies box names. The same top-3 the metric
 *  families use for what to open by default. */
const STRATEGY_COUNT = 3;

export function TaskAnalysis() {
  const bundle = useTaskAnalysis();
  const { compId, taskId, comp, task, styleClusters } = bundle;
  // The box facts are altitudes and wind speeds, so they convert at the edge
  // like every other reading (the metric values in `report` already have).
  const units = useUnits();
  // A zone abbreviation waits for mount: the server's may differ (lib/time).
  const mounted = useMounted();

  // Settle the address bar on the canonical `${slug}-${id}` once both names
  // load (the analysis body carries neither, so wait for the name fetches).
  useCanonicalPath(
    comp && task
      ? taskAnalysisPath(compUrlId(comp, compId), comp.name, taskId, task.name)
      : null
  );

  // Every link out of here carries the report's view state — the class being
  // read, and the pilot pinned into the highlight context. Both live in the
  // URL precisely so they survive a walk between pages, and a box that
  // dropped them would silently answer a different question to the one the
  // reader is looking at.
  const [searchParams] = useSearchParams();
  const search = searchParams.toString();
  const query = search ? `?${search}` : "";
  const hrefFor = (slug: TaskAnalysisSectionSlug) =>
    taskAnalysisSectionPath(compId, comp?.name, taskId, task?.name, slug) + query;

  return (
    <TaskAnalysisFrame bundle={bundle}>
      {({ active, report }) => {
        const strategies = rankMetrics(report.metrics)
          .filter((r) => STRATEGY_VERDICTS.has(r.correlation.verdict))
          .slice(0, STRATEGY_COUNT);
        // Null when no circle produced an estimate: a task nobody thermalled
        // has no wind to report, and saying nothing beats reporting the
        // absence of a measurement as a calm day.
        const weather = windFact(bundle.dayMetrics, units);
        // Who the yardstick is and how far they went: what a reader needs to
        // know before choosing the box. Null on a race.
        const furthest = benchmarkPilot(report);

        /** The one line of this-task fact each box carries under its name. */
        const facts: Partial<Record<TaskAnalysisSectionSlug, React.ReactNode>> = {
          strategies: (
            <>
              {strategies.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {strategies.map(({ metric, correlation }) => (
                    <Badge key={metric.id} variant="secondary">
                      {winningLabel(metric, correlation.rho)}
                    </Badge>
                  ))}
                </div>
              ) : (
                // "No clear pattern" is itself the day's finding — a lottery
                // day — and a box that vanished on those days would quietly
                // overclaim on all the rest.
                <Facts>No clear pattern</Facts>
              )}
              {/* What the correlations rest on, beside the correlations: a
                  thin day is exactly when a reader should distrust them. */}
              <Facts>{fieldFact(report.basis, comp?.timezone ?? undefined, mounted)}</Facts>
            </>
          ),
          weather: weather ? (
            <Facts>{weather}</Facts>
          ) : bundle.weatherNotes.trim().length > 0 ? (
            // No wind estimate, but the organiser wrote the day up. Saying so
            // is the fact: it is what is behind the box.
            <Facts>Notes from the organiser</Facts>
          ) : null,
          thermals: <Facts>{thermalsFact(report.basis, units)}</Facts>,
          // Not the pilot count too: it is already on the strategies box, and
          // the same number twice in a list of eight is noise.
          metrics: <Facts>{report.metrics.length} behaviours</Facts>,
          furthest: furthest ? (
            <Facts>
              {furthest.pilotName} · {stretchDistance(report.benchmark!.scoredMeters, units)}
            </Facts>
          ) : null,
          style: styleClusters ? <Facts>{styleClusters.k} groups</Facts> : null,
        };

        // A section with nothing in it gets no box: an empty promise is worse
        // than a missing one, and the reader cannot tell which until they have
        // paid a page load to find out.
        // The same rule decides the rows of the title's menu.
        const empty = (slug: TaskAnalysisSectionSlug) => isEmptySection(bundle, slug);

        // The similarity sheet is not a section of the report — its own route,
        // its own controls, a tool rather than a reading — but it belongs in
        // the same list, because that is where a reader looks for it: one
        // set of places to go, rather than a door hidden inside another page.
        // The groups place it beside the flying style it extends.
        const boxFor = (key: TaskAnalysisPageKey): Box | null => {
          if (key === "similar") {
            return {
              key,
              href: taskSimilarityPath(compId, comp?.name, taskId, task?.name) + query,
              label: SIMILAR_PILOTS_LABEL,
              icon: TASK_ANALYSIS_ICONS.similar,
            };
          }
          const section = findTaskAnalysisSection(key);
          if (!section || empty(key)) return null;
          return {
            key,
            href: hrefFor(key),
            label: section.label,
            icon: TASK_ANALYSIS_ICONS[key],
            facts: facts[key],
          };
        };
        // A group the day left nothing in gets no heading either.
        const groups = TASK_ANALYSIS_GROUPS.map((group) => ({
          label: group.label,
          boxes: group.pages.flatMap((key) => boxFor(key) ?? []),
        })).filter((group) => group.boxes.length > 0);

        return (
          <>
            {/* The two facts that belong to no one section: how the airtime
                divided, and how many pilots the scores hold that this could
                not measure. Everything else the basis used to state now sits
                on the box for the section it describes. */}
            <AnalysisBasis
              basis={report.basis}
              excluded={active.excluded}
              excludedHref={`${hrefFor("method")}#${EXCLUDED_PILOTS_ID}`}
              units={units}
            />

            {/* The boxes in their groups. A group is a region named by its
                heading, which is the heading the kit's grouped lists wear
                (NavList's CardTitle), and a box's name is one level under
                it. The method note is in no group, so its name stays a peer
                of the group headings and does not read as one of the pilots
                compared. Inside a group the boxes are spaced like the comp
                list's cards (space-y-2.5): rows of one list. */}
            {groups.map((group) =>
              group.label ? (
                <section
                  key={group.label}
                  aria-labelledby={groupHeadingId(group.label)}
                  className="space-y-2.5"
                >
                  <CardTitle as="h2" id={groupHeadingId(group.label)}>
                    {group.label}
                  </CardTitle>
                  {group.boxes.map((box) => (
                    <SectionBox key={box.key} box={box} nameAs="h3" />
                  ))}
                </section>
              ) : (
                <div key="ungrouped" className="space-y-2.5">
                  {group.boxes.map((box) => (
                    <SectionBox key={box.key} box={box} nameAs="h2" />
                  ))}
                </div>
              )
            )}
          </>
        );
      }}
    </TaskAnalysisFrame>
  );
}

/** What one box shows and where it goes. */
interface Box {
  key: TaskAnalysisPageKey;
  href: string;
  label: string;
  icon: LucideIcon;
  facts?: React.ReactNode;
}

/** The DOM id of a group's heading, which names the group's region. */
function groupHeadingId(label: string): string {
  return `analysis-group-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
}

/**
 * One box: a section's name, and what this task has in it.
 *
 * The whole card is the link, not the heading inside it — the box exists to be
 * chosen, so the whole of it should be hittable, and on a phone a heading-sized
 * target in a card-sized box is a miss waiting to happen. The heading stays a
 * heading inside the link, so heading navigation still lists the sections.
 */
function SectionBox({
  box: { href, label, icon: Icon, facts },
  nameAs: Name,
}: {
  box: Box;
  /** The level of the box's name: under its group's heading, or beside the
   * group headings for a box in no group. */
  nameAs: "h2" | "h3";
}) {
  return (
    <Link
      to={href}
      // `block`: an `<a>` is inline by default, and vertical margin does
      // nothing to an inline box, so the stack's spacing collapsed to ~2 px.
      className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {/* The chevron says what every other row that opens a page says
          (NavRow, the task list): this goes somewhere. Without it the boxes
          read as static cards. */}
      <Card className="flex-row items-center gap-3 transition-colors hover:bg-accent/40">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {/* Inline with the name rather than a column of its own: on a
              phone a column would take the width the strategy chips wrap
              in. Muted, as on a ⋯ row, so the name stays what is read. */}
          <Name className="flex items-center gap-2.5 text-lg font-semibold">
            <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            {label}
          </Name>
          {facts}
        </div>
        <ChevronRightIcon
          aria-hidden
          className="size-5 shrink-0 text-muted-foreground"
        />
      </Card>
    </Link>
  );
}

/** A box's one line of this-task fact, under its name. */
function Facts({ children }: { children: React.ReactNode }) {
  return <p className="text-sm tabular-nums text-muted-foreground">{children}</p>;
}
