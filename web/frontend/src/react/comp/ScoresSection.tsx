/**
 * One task's scores, one class at a time: a row per pilot with their rank,
 * what they did (goal and time, or the distance flown) and their points, and
 * beside the list a map of where each of them landed (LandingMap.tsx). The
 * row is a link to the pilot's report card, which explains every point; the
 * place at its left shows the pilot on the map. Open distance has no goal, so
 * its rows give the distance alone.
 *
 * The chosen pilot is `?pilot=` and the class `?class=`, so a link shows what
 * the sender saw. The list and the map are the same choice: choosing on one
 * marks the other.
 */
import { useMemo, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { groundOf } from "@glidecomp/base-map/ground";
import { boundsOf, unionBounds } from "@glidecomp/base-map/frame";
import type { XCTask } from "@glidecomp/engine";
import { Badge } from "@/react/rac/badge";
import { Button } from "@/react/rac/button";
import { MasterDetail } from "../components/MasterDetail";
import { FloatingContent, useFloatingDetail } from "../components/FloatingWindow";
import { ClassPicker } from "../analysis/ClassPicker";
import { fitMap } from "../../comp-map/layout";
import { formatDuration } from "../lib/format";
import { formatTimeInZone } from "../lib/time";
import { formatDistance, useUnits } from "../lib/units";
import { useSetSearchParam } from "../lib/use-set-search-param";
import { FloatDragFooter } from "./FloatingMapFrame";
import { LandingMap, type LandedPilot } from "./LandingMap";
import { ScoreFreshness } from "./ScoreFreshness";
import { ScoresMarkNote } from "./ScoresMark";
import { useLandings } from "./use-landings";
import { useTaskScore } from "./use-task-score";
import { pilotPath } from "../lib/slug";
import { useCompName } from "./comp-name-context";
import { Points, ScoreList, ScoreMapRow } from "./score-rows";
import { penaltyFigures, penaltyKind } from "./ruling-strings";
import type { ClassScore, CompDetailData, PilotScoreEntry, ScoringFormat, TaskSummary } from "./types";

export function ScoresSection({
  compId,
  task,
  map,
  timezone,
}: {
  compId: string;
  task: TaskSummary;
  /** The competition's picture of the ground. */
  map: CompDetailData["map"];
  /** Comp-local IANA zone for the computed-at timestamp. */
  timezone: string | null;
}) {
  const [params] = useSearchParams();
  const setParam = useSetSearchParam({ preventScrollReset: true });
  // Fetched through useTaskScore: retried through a blip, and an answer for
  // a task the tab has moved on from is not shown under this one.
  const { state, score, etag } = useTaskScore({ compId, taskId: task.task_id });

  if (state === "loading") return <p className="text-muted-foreground">Loading scores…</p>;
  // The list offers scored tasks only, so this one changed since it loaded.
  if (state === "not-scored") {
    return <p className="text-muted-foreground">This task has no route or was cancelled, so it is not scored.</p>;
  }
  if (state === "unavailable" || !score) return <p className="text-muted-foreground">Scores not available</p>;

  const classes = score.class_scores;
  const cls = classes.find((c) => c.pilot_class === params.get("class")) ?? classes[0];
  const list = cls ? { compId, task, cls, timezone, format: score.scoring_format ?? "gap" } : null;
  return (
    <section className="flex flex-col gap-3">
      <ScoresMarkNote score={score} timezone={timezone} />
      {classes.length > 1 ? (
        <ClassPicker
          classes={classes.map((c) => c.pilot_class)}
          value={cls.pilot_class}
          onChange={(name) => setParam({ class: name === classes[0].pilot_class ? null : name, pilot: null })}
        />
      ) : null}
      {list && cls.pilots.length > 0 && task.route && task.route.turnpoints.length > 0 ? (
        <ScoresAndMap {...list} route={task.route} map={map} />
      ) : list ? (
        <ScoreClassList {...list} />
      ) : null}
      <ScoreFreshness
        computedAt={score.computed_at}
        stale={score.stale}
        timezone={timezone}
        etag={etag}
        pollUrl={`/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(task.task_id)}/score`}
      />
    </section>
  );
}

interface ClassListProps {
  compId: string;
  task: TaskSummary;
  cls: ClassScore;
  /** Comp-local IANA zone. Passed explicitly (never the runtime default) —
   * this page is server-rendered, so an ESS time formatted in the server's
   * zone and then the viewer's would be a hydration mismatch. */
  timezone: string | null;
  format: ScoringFormat;
}

/** The names of the pilots who are not on the map, or how many. */
const NAMED_AT_MOST = 5;

// Where the column sticks: under a bar with the tabs as its second layer.
const PANE_WRAP = "@5xl:top-[calc(8rem+env(safe-area-inset-top,0px))]";

/** The list, and the map of where its pilots landed: a column beside it, and
 * on a phone above it, floating once it has scrolled away (guide 2.8). */
function ScoresAndMap({ route, map, ...list }: ClassListProps & { route: XCTask; map: CompDetailData["map"] }) {
  const { compId, task, cls, format } = list;
  const [params] = useSearchParams();
  const setParam = useSetSearchParam({ preventScrollReset: true });
  const compName = useCompName();
  const units = useUnits();
  const float = useFloatingDetail("landings");
  const { mode } = float;
  const rows = useRef<HTMLDivElement>(null);
  const { places, tracks, settled, failed, retry } = useLandings({
    compUrlId: compId,
    taskId: task.task_id,
    takeoff: route.turnpoints[0].waypoint,
    pilots: cls.pilots,
  });

  const landed = useMemo(
    () =>
      cls.pilots.flatMap((p): LandedPilot[] => {
        const place = places.get(p.comp_pilot_id);
        return place ? [{ id: p.comp_pilot_id, rank: p.rank, name: p.pilot_name, inGoal: p.made_goal, place }] : [];
      }),
    [cls, places]
  );
  const fit = useMemo(() => {
    const at = landed.map(({ place: [lat, lon] }) => ({ lat, lon }));
    const ground = groundOf([{ turnpoints: route.turnpoints, reach: task.reach ?? null }]);
    const bounds = at.length > 0 ? unionBounds(ground, boundsOf(at)) : ground;
    return bounds ? fitMap(map, bounds) : null;
  }, [landed, route, task.reach, map]);

  const chosen = cls.pilots.find((p) => p.comp_pilot_id === params.get("pilot") && places.has(p.comp_pilot_id)) ?? null;
  const chosenId = chosen?.comp_pilot_id ?? null;
  const select = (id: string | null) => setParam({ pilot: id });
  const onMap = (id: string) =>
    places.has(id)
      ? {
          selected: id === chosenId,
          onToggle: (pressed: Element) => {
            select(id === chosenId ? null : id);
            float.reveal(pressed);
          },
        }
      : null;
  const fromMap = (id: string | null) => {
    select(id);
    // Beside the list, or in a window over it, the pilot's row comes into
    // view. With the map in the page on a phone it does not: the page would
    // carry the map off from under the finger, and the line above the map
    // says what the row says.
    if (id && !float.docked) {
      rows.current?.querySelector(`[data-pilot="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  };

  if (!fit) return <ScoreClassList {...list} />;

  const missing = settled && !failed ? cls.pilots.filter((p) => !places.has(p.comp_pilot_id)) : [];
  const line = (
    <div className="flex min-h-9 min-w-0 flex-1 items-center justify-between gap-3 text-sm text-muted-foreground pointer-coarse:min-h-11">
      <p role="status" className="min-w-0 truncate">
        {chosen ? (
          <>
            <span className="font-semibold text-foreground">
              {chosen.rank}. {chosen.pilot_name}
            </span>{" "}
            · {resultOf(chosen, format, units)}
          </>
        ) : !settled ? (
          "Loading landings…"
        ) : failed ? (
          "Some landings could not be loaded."
        ) : landed.length === 0 ? (
          "No landings to show."
        ) : (
          "Where each pilot landed. Tap a number."
        )}
      </p>
      {chosen ? (
        <Link
          to={pilotPath(compId, compName, task.task_id, task.name, chosen.comp_pilot_id, chosen.pilot_name)}
          className="inline-flex min-h-9 shrink-0 items-center text-link underline underline-offset-4 pointer-coarse:min-h-11"
        >
          Report card
        </Link>
      ) : settled && failed ? (
        <Button variant="outline" size="sm" onPress={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );

  return (
    <>
      <FloatingContent float={float} label="map" ariaLabel="Where each pilot landed" tallBar>
        {mode == null ? <div className="flex px-3">{line}</div> : null}
        <LandingMap
          fit={fit}
          compUrlId={compId}
          route={route}
          pilots={landed}
          selectedId={chosenId}
          track={(chosenId && tracks.get(chosenId)) || null}
          onSelect={fromMap}
          label={`Map of ${task.name}: its route, and where ${landed.length} of ${cls.pilots.length} pilots landed.`}
          small={mode === "small" || mode === "tucked"}
          className={
            mode == null
              ? "aspect-[4/3] w-full sm:aspect-[16/9] @5xl:aspect-auto @5xl:h-[min(36rem,calc(100dvh-15rem))]"
              : "flex-1"
          }
        />
        {mode != null ? <FloatDragFooter mode={mode} largeClassName="flex min-h-11 shrink-0 items-center border-t border-border bg-card px-3">{line}</FloatDragFooter> : null}
        {mode == null && missing.length > 0 ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            No landing to show for{" "}
            {missing.length <= NAMED_AT_MOST
              ? missing.map((p) => p.pilot_name).join(", ")
              : `${missing.length} pilots`}
            .
          </p>
        ) : null}
      </FloatingContent>
      <MasterDetail
        detailLabel="map"
        storageKey="landings"
        detailAriaLabel="Where each pilot landed"
        floating={float}
        bleed="page"
        defaultMasterShare={0.5}
        paneWidthClassName="w-full"
        paneWrapClassName={PANE_WRAP}
        paneClassName="max-h-none overflow-y-visible @5xl:max-h-[calc(100dvh-9.5rem)] @5xl:overflow-y-auto"
        master={
          <div ref={rows}>
            <ScoreClassList {...list} onMap={onMap} />
          </div>
        }
      />
    </>
  );
}

/** What a pilot did, in a few words. */
function resultOf(p: PilotScoreEntry, format: ScoringFormat, units: ReturnType<typeof useUnits>): string {
  if (format === "open_distance" || !p.made_goal) {
    return formatDistance(p.flown_distance, { decimals: 1, prefs: units }).withUnit;
  }
  return p.speed_section_time !== null ? `Goal in ${formatDuration(p.speed_section_time)}` : "Goal";
}

function ScoreClassList({
  compId,
  task,
  cls,
  timezone,
  format,
  onMap,
}: ClassListProps & {
  /** How a pilot's row stands to the map, or null if they are not on it. */
  onMap?: (id: string) => { selected: boolean; onToggle: (pressed: Element) => void } | null;
}) {
  const compName = useCompName();
  const units = useUnits();
  const isOpenDistance = format === "open_distance";
  // The ESS arrival order — the sole input to arrival points, and the whole
  // field's copy of it. This list IS the full-field view, so the order
  // belongs here rather than duplicated into every pilot's report card.
  const hasArrivalOrder = cls.pilots.some((p) => p.arrival_position != null);

  const v = cls.task_validity;
  const ap = cls.available_points;
  // The arrival field size, as the scorer counted it.
  const essFieldSize =
    cls.validity_inputs?.num_reached_ess ??
    cls.pilots.filter((p) => p.reached_ess).length;
  // FAI S7F §11 (HG): nobody reached ESS, so the task carried no time and no
  // arrival points. Gated on the published zero as well as the field count, so
  // a pre-rule cached body keeps its old caption rather than being described
  // as something it is not; a whole-day zero is a different finding.
  const noEssOffer =
    cls.gap_params?.scoring === "HG" &&
    ap.total > 0 &&
    ap.time === 0 &&
    essFieldSize === 0;

  return (
    <div>
      {/* The table this replaced had up to thirteen columns, and on a phone
          the total was the ninth of them, off the right-hand edge. A row now
          says what the pilot did and what it scored; the points split
          (distance, time, leading, arrival) is the report card's job, and
          the row opens it. The CSV and the results record keep the grid. */}
      <ScoreList label={`Scores — ${cls.pilot_class}`}>
        {cls.pilots.map((p) => (
          <ScoreMapRow
            key={p.comp_pilot_id}
            id={p.comp_pilot_id}
            name={p.pilot_name}
            map={onMap?.(p.comp_pilot_id) ?? null}
            href={pilotPath(compId, compName, task.task_id, task.name, p.comp_pilot_id, p.pilot_name)}
            rank={p.rank}
            title={
              <>
                {p.pilot_name}
                {/* Without this, a 0 km / 0 pts row reads as a scoring bug
                    rather than a withheld tracklog. The row already opens
                    the explanation, so this is a signpost, not a dead end. */}
                {p.track_excluded ? (
                  <Badge
                    variant="destructive"
                    className="ml-2 align-middle"
                    title={p.track_excluded.reasons.join("; ")}
                  >
                    Excluded
                  </Badge>
                ) : null}
              </>
            }
            detail={
              <>
                {resultOf(p, format, units)}
                {/* The order is BY the clock, so the clock time and the
                    position it produced go together. */}
                {p.arrival_position != null && hasArrivalOrder ? (
                  <>
                    {" · ESS "}
                    {p.ess_time_ms != null
                      ? `${formatTimeInZone(new Date(p.ess_time_ms), timezone ?? undefined)} `
                      : ""}
                    (#{p.arrival_position})
                  </>
                ) : null}
                {penaltyKind({ points: p.penalty_points, percent: p.penalty_percent }) ? (
                  <span className="text-caution">
                    {penaltyKind({ points: p.penalty_points, percent: p.penalty_percent }) === "bonus"
                      ? " · Bonus "
                      : " · Penalty "}
                    {penaltyFigures({ points: p.penalty_points, percent: p.penalty_percent })}
                  </span>
                ) : null}
              </>
            }
            figure={<Points value={p.total_score} format={format} />}
          />
        ))}
      </ScoreList>
      {isOpenDistance ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Open distance — score is metres flown from the take-off exit to the furthest point
          reached.
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {/* Two decimals (trimmed) so a 99.93% day doesn't read as a
              contradictory "100% · 999 pts". */}
          Task validity: {Number((v.task * 100).toFixed(2))}%
          {/* Stopped tasks (S7F §13.4.3): surface the fourth factor. */}
          {v.stopped !== undefined
            ? ` (task stopped — stopped validity ${Number((v.stopped * 100).toFixed(2))}%)`
            : ""}{" "}
          · Available: {Number(ap.total.toFixed(1))} pts
          (dist {Math.round(ap.distance)}, time {Math.round(ap.time)}, lead{" "}
          {Math.round(ap.leading)})
          {/* FAI S7F §11: nobody reached ESS on an HG task, so the time and
              arrival offers are zero and nothing replaces them — without this
              the split visibly fails to add up to the total. */}
          {noEssOffer ? (
            <>
              {" "}
              — nobody reached ESS, so only distance and leading points (
              {Number((ap.distance + ap.leading).toFixed(1))} pts) were on offer.
            </>
          ) : null}
        </p>
      )}
      {cls.pilots.length > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Tap a row for the full breakdown{onMap ? ", or a pilot’s place to see where they landed" : ""}.
        </p>
      ) : null}
    </div>
  );
}
