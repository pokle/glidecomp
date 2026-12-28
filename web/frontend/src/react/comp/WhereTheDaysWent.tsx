/**
 * "Where the days went", on the competition page: every track of every task
 * on one map, each task in its own colour, and any one task alone with its
 * route.
 *
 * The picker is under the map and is its legend: ten names above it would push
 * the map off a phone's screen.
 *
 * With several tasks on the map there are no routes. Lines that cross for no
 * reason a reader can see say nothing, and where everybody went is the point
 * (owner's decision, December 2026).
 *
 * The map shows the same ground whichever task is chosen: a reader compares
 * the days by where they lie, and a map that moves loses their place (owner's
 * decision, December 2026). The map and the picker also stay where they are on
 * the page, so what changes height is under them.
 *
 * The map is in the server's HTML, with the ground, the names and the one
 * task's route. The tracks follow in the browser once the map is near the
 * screen (use-task-tracks.ts). Which task is shown is `?day=` in the URL.
 */
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { groundOf } from "@glidecomp/base-map/ground";
import { boundsOf, unionBounds } from "@glidecomp/base-map/frame";
import type { XCTask } from "@glidecomp/engine";
import { Button } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { ChipChoice } from "@/react/rac/chip-choice";
import { SectionHeader } from "../components/SectionHeader";
import { TerrainMap } from "../components/TerrainMap";
import { fitMap, linePath, placeNames } from "../../comp-map/layout";
import { countOf, formatTaskDate } from "../lib/format";
import { taskPath } from "../lib/slug";
import { useInView } from "../lib/use-in-view";
import { useSetSearchParam } from "../lib/use-set-search-param";
import { RouteLines, routeNames } from "./RouteLines";
import { useTaskTracks } from "./use-task-tracks";
import type { CompDetailData, TaskSummary } from "./types";

const TOWNS_SHOWN = 7;
const TONES = 10;
/** A task's colour: by its place among the competition's tasks, so it stays
 * the same whatever else is shown. */
const toneOf = (i: number) => `var(--map-${(i % TONES) + 1})`;

type FlownTask = TaskSummary & { route: XCTask; tone: string };

/** The tasks with a route, and with tracks as far as we know. */
export function flownTasks(tasks: TaskSummary[]): FlownTask[] {
  return tasks
    .map((t, i) => ({ ...t, tone: toneOf(i) }))
    .filter((t): t is FlownTask => !!t.route && t.route.turnpoints.length > 0 && t.has_tracks !== false);
}

export function WhereTheDaysWent({ comp, urlId }: { comp: CompDetailData; urlId: string }) {
  const [params] = useSearchParams();
  const setParam = useSetSearchParam({ preventScrollReset: true });
  const [ref, near] = useInView<HTMLDivElement>();
  const tasks = useMemo(() => flownTasks(comp.tasks), [comp.tasks]);
  const { tracks, settled, failed, retry } = useTaskTracks({
    compUrlId: urlId,
    tasks: tasks.map((t) => ({ id: t.task_id, takeoff: t.route.turnpoints[0].waypoint })),
    enabled: near && tasks.length > 0,
  });

  const only = tasks.length === 1 ? tasks[0] : (tasks.find((t) => t.task_id === params.get("day")) ?? null);
  const shown = only ? [only] : tasks;

  const bounds = useMemo(() => {
    const ground = groundOf(tasks.map((t) => ({ turnpoints: t.route.turnpoints, reach: t.reach ?? null })));
    // The first reader of a task's tracks has them before the server has said
    // how far they went.
    const flown = tasks.flatMap((t) =>
      t.reach ? [] : (tracks[t.task_id] ?? []).map((k) => boundsOf(k.places.map(([lat, lon]) => ({ lat, lon }))))
    );
    return unionBounds(ground, ...flown);
  }, [tasks, tracks]);

  const fit = useMemo(() => (bounds ? fitMap(comp.map, bounds) : null), [comp.map, bounds]);
  const lines = useMemo(
    () => (fit ? shown.map((t) => ({ task: t, d: (tracks[t.task_id] ?? []).map((k) => linePath(fit.frame, k.places)).join("") })) : []),
    // `shown` is made from `tasks` and `only`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fit, tasks, only, tracks]
  );
  if (!fit || tasks.length === 0) return null;

  const taken: Parameters<typeof placeNames>[2] = { taken: [] };
  const spots = only ? routeNames(fit.frame, only.route) : [];
  const names = placeNames(fit, spots, { ...taken, avoid: spots });
  const towns = placeNames(fit, fit.picture?.towns ?? [], { ...taken, avoid: spots, max: TOWNS_SHOWN });

  const flights = shown.reduce((n, t) => n + (tracks[t.task_id]?.length ?? 0), 0);
  const arrived = shown.every((t) => tracks[t.task_id]);
  const what = only
    ? `${only.name}, ${formatTaskDate(only.task_date, { weekday: "short", day: "numeric", month: "short" })}`
    : `${tasks.length} tasks`;

  return (
    <Card id="map" className="scroll-mt-24">
      <SectionHeader title="Where the days went" />
      {/* Both sentences hold their room, so the map under them stays put when
          a task is chosen. */}
      <p className="grid text-sm text-muted-foreground *:[grid-area:1/1]">
        <span className={only ? undefined : "invisible"}>Every pilot’s track, and the route.</span>
        {tasks.length > 1 ? (
          <span className={only ? "invisible" : undefined}>
            {`Every track from ${tasks.length === 2 ? "both" : `all ${tasks.length}`} tasks, in the colour of its task. Choose a task to see its route.`}
          </span>
        ) : null}
      </p>
      <div ref={ref}>
        <TerrainMap
          fit={fit}
          compUrlId={urlId}
          label={
            only
              ? `Map of ${only.name}: its route${flights > 0 ? ` and ${countOf(flights, "track")}` : ""}.`
              : `Map of ${countOf(flights, "track")} from ${tasks.length} tasks.`
          }
          className="aspect-[5/4] w-full rounded-lg border border-border sm:aspect-[16/9]"
          names={names}
          towns={towns}
          lines={
            <>
              {lines.map(({ task, d }) => (
                <path key={task.task_id} d={d} data-task={task.task_id} stroke={task.tone} strokeOpacity={0.75} className="stroke-1 sm:stroke-[1.5px]" />
              ))}
              {only ? <RouteLines frame={fit.frame} route={only.route} /> : null}
            </>
          }
        />
      </div>
      {tasks.length > 1 ? (
        <ChipChoice
          aria-label="Task on the map"
          value={only?.task_id ?? "all"}
          onChange={(id) => setParam({ day: id === "all" ? null : id })}
          options={[
            { value: "all", label: "All tasks" },
            ...tasks.map((t) => ({ value: t.task_id, label: t.name, swatch: t.tone })),
          ]}
        />
      ) : null}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <p role="status">
          {arrived
            ? `${what}: ${flights === 0 ? "no tracks" : countOf(flights, "track")}`
            : failed && settled
              ? "Some tracks could not be loaded."
              : "Loading tracks…"}
        </p>
        {failed && settled ? (
          <Button variant="outline" size="sm" onPress={retry}>
            Try again
          </Button>
        ) : only ? (
          <Link
            to={taskPath(urlId, comp.name, only.task_id, only.name)}
            className="inline-flex min-h-9 items-center text-link underline underline-offset-4 pointer-coarse:min-h-11"
          >
            Open {only.name}
          </Link>
        ) : null}
      </div>
    </Card>
  );
}
