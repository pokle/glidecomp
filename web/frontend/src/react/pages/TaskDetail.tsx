/**
 * Task detail page — React port of the task view in comp-detail.ts.
 *
 * Built on the RAC kit (src/react/rac/) — see
 * docs/2026-07-18-rac-adoption-guide.md. This page (and everything it opens)
 * is built entirely from react-aria-components primitives: visuals match the
 * rest of the app, and the interaction layer (dialogs, tables, fields, menus)
 * is RAC.
 *
 * Everyone sees a read-only "Route" section (summary, diagram and turnpoint
 * listing); admins additionally get the route editor (pages/TaskRoutePage)
 * covering turnpoints, start gates, goal, and .xctsk / XContest
 * import-export (#270).
 *
 * The page is for information, and every action is in the bar (issue #863):
 * the task's name is the bar's title, the competition's other tasks are in
 * the title's menu (where "← Task 2" links were), and ⋯ holds sharing, then
 * the organisers' tools. The main action is the bar's labelled button: a
 * pilot's is "Submit your track", and an organiser's is the route until there
 * is one, then the settings (comp/organiser-action.ts). Nothing on the page itself is a manage button. The
 * other views of the flown task (the 3D replay, every track on one map, the
 * task analysis) are rows at the top of the page.
 */
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { isOpenDistanceTask, type XCTask } from "@glidecomp/engine";
import { Badge } from "@/react/rac/badge";
import { Loading, ProgressBar } from "@/react/rac/progress";
import { Page, PageBar, type BarAction } from "@/react/rac/page-bar";
import type { FootActions } from "@/react/rac/page-foot";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { Tag, TagGroup } from "@/react/rac/tag-group";
import { api } from "../../comp/api";
import {
  formatInstant,
} from "../lib/time";
import { toast } from "../lib/toast";
import { useAdminView, useUser } from "../lib/user";
import { formatTaskDate, todayInZone } from "../lib/format";
import { SectionHeader } from "../components/SectionHeader";
import { MasterDetail } from "../components/MasterDetail";
import { WeatherSection } from "../weather/WeatherSection";
import { useTaskWeather } from "../weather/use-task-weather";
import { taskWindFromWeather, type TaskWind } from "../comp/task-wind";
import { ShareTaskDialog } from "../comp/TaskExportButtons";
import { TaskScoresPublic } from "../comp/TaskScoresPublic";
import { useTaskScore } from "../comp/use-task-score";
import { CompNameProvider } from "../comp/comp-name-context";
import { TaskScoresAdmin } from "../comp/TaskScoresAdmin";
import { TurnpointsTable } from "../comp/TurnpointsTable";
import { TaskDiagram } from "../comp/TaskDiagram";
import { OpenDistanceDiagram } from "../comp/OpenDistanceDiagram";
import { useOpenDistanceTracks } from "../comp/use-open-distance-tracks";
import { useOpenDistanceLandmarks } from "../comp/use-open-distance-landmarks";
import {
  openDistanceFlights as toOpenDistanceFlights,
  type OpenDistanceFlight,
  type OpenDistanceTrack,
  type OpenDistanceWaypoint,
} from "../comp/open-distance-diagram-layout";
import { goalSummary, startConfigSummary } from "../comp/route";
import { isPastCloseDate } from "../comp/types";
import { useInitialData } from "../lib/initial-data";
import { useMounted } from "../lib/use-mounted";
import type { TaskDetailLoaderData } from "../loaders";
import {
  ChartColumnIcon,
  CopyPlusIcon,
  FileArchiveIcon,
  FlaskConicalIcon,
  MapIcon,
  NotebookPenIcon,
  QrCodeIcon,
  Rotate3dIcon,
  RouteIcon,
  SettingsIcon,
  ShareIcon,
  TrophyIcon,
} from "lucide-react";
import { PracticeNote } from "../comp/PracticeDay";
import { CancelledNote } from "../comp/CancelledTask";
import { unscoredReason } from "../comp/cancelled-words";
import { taskMainAction } from "../comp/organiser-action";
import { submitTrackAction } from "../comp/submit-track";
import { useTaskFileAction } from "../comp/use-task-file-action";
import { useTracksZip } from "../comp/use-tracks-zip";
import { underComp, taskSiblings, TASK_ANALYSIS_LABEL } from "../lib/crumbs";
import { compScoresPath, idFromSegment, submitTrackPath, taskPath, taskAnalysisPath, taskQrPath, taskSettingsPath, taskRoutePath, taskTestIgcPath, taskTracksMapPath, taskWeatherPath } from "../lib/slug";
import { useTaskPage } from "../lib/use-task-page";
import { Card } from "@/react/rac/card";
import { PlaceList, type Place } from "@/react/rac/nav-list";

export function TaskDetail() {
  const { compId: compParam, taskId: taskParam } = useParams<{ compId: string; taskId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const taskId = idFromSegment(taskParam ?? "");
  const { user } = useUser();
  const location = useLocation();
  const navigate = useNavigate();
  // Gate the ICU zone abbreviation in SSR-rendered instants (the stop notice
  // below) until mounted, so the server markup and first client render agree.
  const mounted = useMounted();
  // SSR seed for the public half of the page (header, route, scores). Null on
  // client boot / SPA navigations, where useTaskPage fetches instead.
  const initial = useInitialData<TaskDetailLoaderData>();

  const [refresh, setRefresh] = useState(0);
  // The task and its competition, each through `useSeededResource`: a
  // dropped request is retried, not left as a page without its comp — which
  // cost the organisers' tools in ⋯, the analysis link and the canonical
  // address for good. The address is settled once both are this URL's own.
  // The task is the page: a dead task id is a dead URL, and a competition
  // that never came costs the organisers' tools, not the page.
  const {
    comp,
    task,
    urlId,
    taskNotFound: notFound,
    notFound: eitherNotFound,
  } = useTaskPage({
    compId,
    taskId,
    seed: initial ? { comp: initial.comp, task: initial.task } : null,
    title: (t) => `GlideComp - ${t.name}`,
    path: taskPath,
    refresh,
  });

  const [scoresRefresh, setScoresRefresh] = useState(0);
  // Bumped when the admin manage grid mutates, so the score below is fetched
  // again for the public results too.
  const [resultsRefresh, setResultsRefresh] = useState(0);
  // The task's score, fetched ONCE here: the public results read it, the
  // organisers' list under them reads it, and the open-distance diagram
  // draws its flights from it.
  const published = useTaskScore({
    compId,
    taskId,
    refresh: scoresRefresh + resultsRefresh,
    seed: initial?.score ?? null,
  });

  const isAdmin = useAdminView(!!comp?.is_admin);

  // `#edit-route` deep link (the comp page's featured-task card used to point
  // here; a bookmarked or shared link still can). The editor is its own route
  // now, so the hash is a REDIRECT rather than a flag that opens a dialog —
  // which is also what makes it disappear from the address bar on arrival.
  useEffect(() => {
    if (location.hash !== "#edit-route" || !isAdmin || !task || !comp) return;
    navigate(taskRoutePath(urlId, comp.name, taskId, task.name), {
      replace: true,
    });
  }, [location.hash, isAdmin, task, comp, urlId, taskId, navigate]);

  // Submitting is a page of its own (/submit), not a dialog over this one:
  // see the overlays rule in docs/interaction-guide.md. The comp and task go in the URL — a
  // hidden comp's share key with the comp — so a reload or a shared link
  // lands on the same form, and Back comes back here.
  const submitHref = submitTrackPath(urlId, taskId);

  // Fetched ONCE here and handed down, rather than in each consumer: the
  // weather section and the route views both want it, and the endpoint can
  // schedule a background provider fetch, so asking twice is not free.
  const weather = useTaskWeather(compId || null, taskId || null);
  const wind = useMemo(
    () => taskWindFromWeather(weather.data?.weather ?? null),
    [weather.data]
  );

  // An open-distance task has no route to draw, so its diagram draws the
  // country round the launch instead (OpenDistanceDiagram): the comp's
  // waypoints as landmarks, and each scored flight's line. Both are extra to
  // the page: the diagram is complete without either, so a failed fetch here
  // costs the landmarks and nothing else.
  const openDistance = !!task?.xctsk && isOpenDistanceTask(task.xctsk);
  const openDistanceWaypoints = useOpenDistanceLandmarks({
    openDistance,
    compId,
    refresh,
    initial: initial?.waypoints,
  });
  // The flights the results section lists, so the diagram draws the same.
  const publishedScore = published.score;
  // Built by the layout module, which the results record shares, so the
  // paper copy draws the same flights as this page.
  const openDistanceFlights = useMemo<OpenDistanceFlight[]>(
    () => toOpenDistanceFlights(publishedScore),
    [publishedScore]
  );
  // Every pilot's tracklog, drawn in place of the straight lines once it
  // arrives. Fetched in the browser only, after hydration: the server's HTML
  // is complete with the straight lines. A failure keeps the straight lines
  // (use-open-distance-tracks.ts).
  const openDistanceTracks = useOpenDistanceTracks({
    compUrlId: urlId,
    taskId,
    enabled: openDistance && openDistanceFlights.length > 0,
    revision: openDistanceFlights.map((f) => `${f.id}:${f.distanceM}`).join(","),
  });

  const [shareOpen, setShareOpen] = useState(false);

  // "Clone task" in ⋯: a new task in this competition with this one's route,
  // classes and scoring parameters. The server picks the name ("Day 1" →
  // "Day 2", or the next number free) and moves the date by as many days.
  // Its refusal shows under the bar, never as a toast (rac/form.tsx).
  const cloning = useAction();
  async function cloneTask() {
    if (!comp) return;
    const res = await cloning.run(
      () =>
        api.api.comp[":comp_id"].task[":task_id"].clone.$post({
          param: { comp_id: compId, task_id: taskId },
        }),
      { fallback: "Failed to clone the task." }
    );
    if (!res) return;
    const made = await res.json();
    toast.success(`Cloned as ${made.name}, ${formatTaskDate(made.task_date)}`);
    // The comp's task list (the title's menu) has to hold the clone too.
    setRefresh((n) => n + 1);
    // Pushed, so Back returns to the task it was cloned from.
    navigate(taskPath(urlId, comp.name, made.task_id, made.name));
  }

  const taskFile = useTaskFileAction(urlId, taskId ?? "");

  // "Tracks (ZIP)" in ⋯: the IGC files this task's scores came from, which
  // CIVL asks for with the results.
  const tracksZip = useTracksZip(urlId, taskId ?? "");

  if (notFound || !compId || !taskId) {
    return <NotFound title="Task not found" />;
  }

  const isClosed = isPastCloseDate(comp?.close_date ?? null);
  const hasRoute = !!task?.xctsk && task.xctsk.turnpoints.length > 0;
  const unscored = unscoredReason(hasRoute, task?.cancelled);
  // A cancelled task is not waiting for its route.
  const needsRoute = unscored === "no-route";

  // "Submit your track" is a pilot's labelled button, beside ⋯: the one thing
  // they come to this page to DO. An organiser has it at the foot and in ⋯.
  // Mount-gated: whether it shows depends
  // on who is asking (an organiser keeps it on a closed or hidden task) and
  // on today's date, and the server renders this page for anyone, so the
  // markup must settle after hydration rather than before. It does not
  // depend on a session — submitting is open to anyone the comp's roster
  // knows.
  //
  // A hidden comp's share link is for READING a draft: every write route
  // refuses anyone but its admins, so no visitor is offered a button that
  // can only fail.
  //
  // Nor is a pilot offered it on a task whose day has not come: the upload
  // routes refuse that too (`taskNotStarted` in competition-api's
  // submission-gate.ts, which reads the comp's zone, or UTC without one).
  // Read after mount only, so the server's day never reaches the markup.
  const notStarted =
    !!task && mounted && task.task_date > todayInZone(comp?.timezone ?? "UTC");
  const canSubmit =
    !!task &&
    mounted &&
    !isClosed &&
    (!notStarted || isAdmin) &&
    (!task.submissions_closed || isAdmin) &&
    (!comp?.test || isAdmin);

  // The bar's main button. Not until the competition has answered, which says
  // who is reading: an organiser would see Submit first, and press it as it
  // changed. A competition that never came leaves the page, and a pilot's
  // button, as they were.
  const organise =
    isAdmin && comp && task
      ? taskMainAction({ urlId, compName: comp.name, taskId, taskName: task.name, needsRoute })
      : undefined;
  const primary =
    organise ??
    (canSubmit && (comp || eitherNotFound) ? submitTrackAction(submitHref) : undefined);

  // Every other action of the page, in the bar's ⋯ (issue #863: the page is
  // for information). Two groups, with a rule between them: the ways to take
  // the task away, and the organisers' tools.
  const actions: BarAction[] = [];
  if (task) {
    const share: BarAction[] = [];
    if (task.xctsk) {
      share.push(
        { id: "share", label: "Share task", icon: ShareIcon, onAction: () => setShareOpen(true) },
        {
          id: "qr",
          label: "QR code",
          icon: QrCodeIcon,
          to: taskQrPath(urlId, comp?.name, taskId, task.name),
        }
      );
    }

    // The organisers' tools. `useAdminView` is the right check precisely
    // because it also takes them away while a super admin previews as a
    // pilot. Each is a routed page (#637, #822), so each is a link.
    const manage: BarAction[] = [];
    if (isAdmin && comp) {
      // The bar's main button is the route while the task needs one, and the
      // settings after that; the other is here. A cancelled task that never
      // had a route is not offered one.
      if (hasRoute) {
        manage.push({
          id: "route",
          icon: RouteIcon,
          label: "Edit route",
          to: taskRoutePath(urlId, comp.name, taskId, task.name),
        });
      } else if (needsRoute) {
        manage.push({
          id: "settings",
          icon: SettingsIcon,
          label: "Task settings",
          to: taskSettingsPath(urlId, comp.name, taskId, task.name),
        });
      }
      manage.push(
        {
          id: "notes",
          icon: NotebookPenIcon,
          label: task.weather_notes.trim().length > 0 ? "Edit notes" : "Add notes",
          to: taskWeatherPath(urlId, comp.name, taskId, task.name),
        },
        {
          id: "clone",
          icon: CopyPlusIcon,
          label: "Clone task",
          isDisabled: cloning.pending,
          onAction: () => void cloneTask(),
        }
      );
      // Nothing is scored without a route, without a track, or on a cancelled
      // task, and the file is of the tracks that are scored.
      if (!unscored && task.track_count > 0) {
        manage.push({
          id: "tracks-zip",
          icon: FileArchiveIcon,
          label: "Tracks (ZIP)",
          isDisabled: tracksZip.action.pending,
          onAction: () =>
            void tracksZip.save({
              compName: comp.name,
              taskName: task.name,
              taskDate: task.task_date,
            }),
        });
      }
      // A file to test submission and scoring with. Nothing here reaches the
      // server — the page makes a file and offers it as a download. A route
      // is required because there is nothing to fly without one.
      if (task.xctsk) {
        manage.push({
          id: "igc",
          icon: FlaskConicalIcon,
          label: "Create test IGC",
          to: taskTestIgcPath(urlId, comp.name, taskId, task.name),
        });
      }
    }
    for (const group of [share, manage]) {
      if (group.length > 0) actions.push({ ...group[0], group: true }, ...group.slice(1));
    }
  }

  // The pages to look at, as rows on the page: in ⋯ they went unfound. Only
  // once the task has a track, so a task still to be flown opens on its
  // route. Read from the task and not from its score, which can arrive later
  // and would push the page down.
  const places: Place[] = [];
  if (task && task.track_count > 0) {
    places.push(
      // The replay and the analysis page are separate entries, not SPA
      // routes: the router bridge loads them for real (rac/router.tsx).
      {
        label: "3D replay",
        description: "Watch every flight over the terrain",
        icon: Rotate3dIcon,
        to: `/replay?comp=${encodeURIComponent(urlId)}&task=${encodeURIComponent(taskId)}`,
      },
      {
        label: "All tracks",
        description: "Every track on one map",
        icon: MapIcon,
        to: taskTracksMapPath(urlId, taskId),
      }
    );
    // It reads the ranks, so a task that is not scored has none. A page of its own
    // under this task; the comp analysis collects every task's, and is linked
    // from its foot.
    if (!unscored) {
      places.push({
        label: TASK_ANALYSIS_LABEL,
        description: "What went with a better rank",
        icon: ChartColumnIcon,
        to: taskAnalysisPath(urlId, comp?.name, taskId, task.name),
      });
    }
  }

  // What comes next, at the foot and in ⋯, which leaves out the one that is
  // the bar's button. With no route, an organiser's is the route here too.
  const foot: FootActions = task
    ? [
        needsRoute && organise,
        canSubmit && submitTrackAction(submitHref),
        hasRoute && {
          label: "QR code",
          icon: QrCodeIcon,
          to: taskQrPath(urlId, comp?.name, taskId, task.name),
        },
        hasRoute && taskFile,
        {
          label: "Scores",
          icon: TrophyIcon,
          // Unscored, this task has no scores there to open on.
          to: !unscored
            ? `${compScoresPath(urlId, comp?.name)}?task=${encodeURIComponent(taskId)}`
            : compScoresPath(urlId, comp?.name),
        },
      ]
    : [];

  // The bar is there before the task is, under the trail's fallback names, so
  // the page does not jump when the task arrives. The other tasks are in the
  // title's menu: the way from one task to the next.
  const bar = (
    <PageBar
      title={task?.name ?? "Task"}
      trail={underComp(urlId, comp?.name)}
      related={taskSiblings(urlId, comp?.name, comp?.tasks, taskId)}
      actions={actions}
      primary={primary}
    />
  );

  if (!task) {
    return (
      <Page width="wide" bar={bar}>
        <Loading>Loading task…</Loading>
      </Page>
    );
  }

  return (
    <Page width="wide" bar={bar} foot={foot}>
      <ActionErrorBanner action={cloning} className="mb-3" />
      <ActionErrorBanner action={tracksZip.action} className="mb-3" />
      {tracksZip.progress ? (
        <ProgressBar
          className="mb-3"
          aria-label="Tracks downloaded"
          value={tracksZip.progress.done}
          maxValue={tracksZip.progress.total}
          label={
            <span role="status" className="text-sm">
              Downloading the tracks…
            </span>
          }
          valueText={`${tracksZip.progress.done} of ${tracksZip.progress.total}`}
        />
      ) : null}
      {/* What the task is: its day, its state, its classes. The name is the
          bar's title. */}
      <div>
          <p className="text-sm text-muted-foreground">
            <span>
              {formatTaskDate(task.task_date, {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </span>
            {/* Only the negative case is worth words — a defined route shows
                itself in the turnpoint table below. */}
            {!task.xctsk ? (
              <span>{task.practice || task.cancelled ? " · No route" : " · Route not set yet"}</span>
            ) : null}
          </p>
          {task.cancelled ? <CancelledNote className="mt-1" /> : null}
          {/* A cancelled task's note has said it does not count. */}
          {task.practice && !task.cancelled ? (
            <PracticeNote className="mt-1">
              {hasRoute ? undefined : "This day does not count towards the competition."}
            </PracticeNote>
          ) : null}
          {task.submissions_closed ? (
            // Above the fold, so a pilot learns the task stopped taking files
            // without first choosing one and being refused.
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <Badge>Closed for track submissions</Badge>
              <span className="text-muted-foreground">
                The organisers are no longer accepting tracks for this task.
              </span>
            </p>
          ) : null}
          {task.stop_announcement_time && !task.cancelled ? (
            // Stopped task (FAI S7F §13.4): surface the stop prominently —
            // it reshapes every score. Comp-zone (or UTC) rendering keeps
            // the SSR markup deterministic.
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="destructive">Task stopped</Badge>
              <span className="text-muted-foreground">
                Stop announced{" "}
                {formatInstant(
                  new Date(task.stop_announcement_time),
                  comp?.timezone ?? "UTC",
                  mounted
                )}{" "}
                — scored as a stopped task (FAI S7F §13.4)
              </span>
            </p>
          ) : null}
          <TagGroup label="Pilot classes" className="mt-1.5">
            {task.pilot_classes.map((cls) => (
              <Tag key={cls} id={cls}>
                {cls}
              </Tag>
            ))}
          </TagGroup>
        {/* A sentence, not a disabled button in the bar: a greyed-out control invites
            tapping and explains nothing. Admins see it AND keep "Submit your
            track", because the flag stops pilots, not the scorekeeper. */}
        {mounted && !isClosed && task.submissions_closed ? (
          <p className="mt-2 text-sm text-muted-foreground">
            This task is closed for track submissions.
            {isAdmin ? " You can still upload as an organiser." : ""}
          </p>
        ) : null}
      </div>

      {task.xctsk ? (
        <ShareTaskDialog
          compId={compId}
          taskId={taskId}
          taskName={task.name}
          isOpen={shareOpen}
          onOpenChange={setShareOpen}
        />
      ) : null}

      <PlaceList label="See the flights" places={places} className="mt-5" />

      {/* The sections below are cards; the stack owns the rhythm between them
          (SectionHeader no longer carries a margin of its own). */}
      <div className="mt-6 flex flex-col gap-6">
      <TurnpointsSection
        xctsk={task.xctsk}
        taskDate={task.task_date}
        timezone={comp?.timezone ?? null}
        wind={wind}
        isAdmin={isAdmin}
        openDistance={
          openDistance
            ? { waypoints: openDistanceWaypoints, flights: openDistanceFlights, tracks: openDistanceTracks }
            : null
        }
      />

      {/* The day's weather — the organizer's notes plus the modelled
          conditions (the same charts the task-analysis report leads with).
          Sits directly under the route, above the results: the conditions
          are context for reading everything below them. */}
      <WeatherSection
        weather={weather}
        notes={task.weather_notes}
        isAdmin={isAdmin}
        compTimezone={comp?.timezone ?? null}
      />

      {/* Public results: top-3 podium per class + the link to the comp's
          scores page (the canonical scores surface), plus the signed-in
          pilot's own your-submission line. Submitting is in the bar. The
          management grid below is admin-only. */}
      <CompNameProvider value={comp?.name ?? null}>
        <TaskScoresPublic
          compId={compId}
          compUrlId={urlId}
          taskId={taskId}
          taskName={task.name}
          unscored={unscored}
          pilotClasses={task.pilot_classes}
          timezone={comp?.timezone ?? null}
          isOpenDistance={comp?.scoring_format === "open_distance"}
          isAuthenticated={user != null}
          submitHref={canSubmit ? submitHref : undefined}
          refresh={scoresRefresh + resultsRefresh}
          published={published}
          taskDate={task.task_date}
        />
      </CompNameProvider>

      {/* Admin management grid (statuses, uploads on behalf, manual flights,
          restores) — the tool the old public "scores" table was secretly
          doubling as. Admin-only and never server-rendered. */}
      {isAdmin && comp ? (
        <CompNameProvider value={comp.name}>
        <TaskScoresAdmin
          compId={compId}
          taskId={taskId}
          taskName={task.name}
          scoringFormat={comp.scoring_format === "open_distance" ? "open_distance" : "gap"}
          timezone={comp.timezone ?? null}
          submissionsClosed={task.submissions_closed}
          pilotClasses={task.pilot_classes}
          refresh={scoresRefresh}
          onMutated={() => {
            setResultsRefresh((n) => n + 1);
            // The task's track count, which decides the rows at the top.
            setRefresh((n) => n + 1);
          }}
          published={published}
        />
        </CompNameProvider>
      ) : null}
      </div>
    </Page>
  );
}

/**
 * The read-only turnpoint list — an XCTrack-style compact layout that fits a
 * phone on the hill: role (TAKEOFF/SSS/ESS/GOAL) first, then the waypoint with
 * its radius (and altitude) stacked beneath, then the optimized leg distance
 * right-aligned. An optimized-total footer closes it.
 *
 * Both the crossing direction (Exit is the unusual case — a cylinder the route
 * reaches from inside, crossed flying out) and the leg distances are derived
 * from the route geometry by the engine — the same inference the scorer uses —
 * so what pilots read here can never disagree with how the task is scored.
 */
/**
 * Compact start/goal summary above the turnpoint list — the XCTrack "FLY tab"
 * header: the speed-section start on the left, the goal on the right, both
 * scannable rather than buried in a sentence. Rendered deterministically
 * (comp-local when a zone is set, UTC otherwise) so the SSR markup matches.
 */
function TaskSummaryHeader({
  xctsk,
  taskDate,
  timezone,
}: {
  xctsk: XCTask;
  taskDate: string;
  timezone: string | null;
}) {
  const goal = xctsk.goal;
  if (!xctsk.sss && !goal) return null;

  return (
    <dl className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(15rem,100%),1fr))] gap-x-6 gap-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      {xctsk.sss ? (
        <div>
          <dt className="text-xs text-muted-foreground">Start of speed section</dt>
          <dd className="font-medium">
            {startConfigSummary(xctsk.sss, { timeZone: timezone, taskDate })}
          </dd>
        </div>
      ) : null}
      {goal ? (
        <div>
          <dt className="text-xs text-muted-foreground">Goal</dt>
          <dd className="font-medium">
            {goalSummary(goal, { timeZone: timezone, taskDate })}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/**
 * The task's route — headed "Route", because it is the start/goal summary and
 * the diagram as well as the turnpoint listing (the component keeps its older
 * name). Read-only for everyone; organisers reach the route editor
 * (turnpoints, start gates, goal, .xctsk / XContest import-export) from
 * "Edit route" in the bar's ⋯.
 */
function TurnpointsSection({
  xctsk,
  taskDate,
  timezone,
  wind,
  isAdmin,
  openDistance,
}: {
  xctsk: XCTask | null;
  taskDate: string;
  /** Comp-local IANA zone; gate times in the summary show comp-local when set. */
  timezone: string | null;
  /** The day's modelled wind, once the weather lands. Null until then. */
  wind: TaskWind | null;
  /** An organiser sees the section before there is a route to show. */
  isAdmin: boolean;
  /**
   * Set for an open-distance task, which has no route: the diagram draws the
   * landmarks round the launch and the scored flights instead.
   */
  openDistance: {
    waypoints: OpenDistanceWaypoint[];
    flights: OpenDistanceFlight[];
    tracks: OpenDistanceTrack[] | null;
  } | null;
}) {
  // Which turnpoint the reader is pointing at, shared by the diagram and the
  // table so the shape and the numbers stay tied together — either one can
  // set it, and both show it. Client-only state, so it does not affect the
  // server-rendered markup.
  const [focused, setFocused] = useState<number | null>(null);

  if (!xctsk && !isAdmin) return null;
  return (
    <Card>
      {/* No button here: "Edit route" is in the bar's ⋯ (#863). */}
      <SectionHeader title="Route" />
      {xctsk && xctsk.turnpoints.length > 0 && openDistance ? (
        // One take-off and no route. The diagram is not paired with the
        // listing as a route's is: the listing is one row, and the diagram
        // has names to find room for, so it takes the card's width.
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex justify-center rounded-lg bg-muted/20 p-2">
            <OpenDistanceDiagram
              task={xctsk}
              waypoints={openDistance.waypoints}
              flights={openDistance.flights}
              tracks={openDistance.tracks}
              wind={wind}
              // Scales down on a phone; the viewBox keeps the drawing whole.
              className="h-auto max-w-full"
            />
          </div>
          <TurnpointsTable xctsk={xctsk} wind={wind} timezone={timezone} />
        </div>
      ) : xctsk && xctsk.turnpoints.length > 0 ? (
        <>
          <TaskSummaryHeader
            xctsk={xctsk}
            taskDate={taskDate}
            timezone={timezone}
          />
          {/* Two views of one route, paired by the shared MasterDetail: the
              diagram is the shape on the ground (drawn from the same optimised
              line the table measures and the scorer uses — not a map, "View on
              map" above is for that), the table is the numbers and the
              accessible reading of it. On a phone the diagram pins to the top
              while the turnpoint list scrolls under it, so a row you point at
              highlights a shape that is on screen; side by side it is the
              sticky right-hand column. */}
          <div className="mt-3">
            <MasterDetail
              detailLabel="diagram"
              detailAriaLabel="Route diagram"
              detail={
                <div className="flex justify-center bg-muted/20 p-2">
                  <TaskDiagram
                    task={xctsk}
                    size="md"
                    // Scales down rather than scrolling sideways: the `md`
                    // preset can be wider than a phone's pane. The viewBox
                    // keeps the drawing intact at any width.
                    className="h-auto max-w-full"
                    onTurnpointHover={(tp) => setFocused(tp?.index ?? null)}
                    onTurnpointSelect={(tp) => setFocused(tp.index)}
                    highlightIndex={focused}
                    wind={wind}
                  />
                </div>
              }
              master={
                <TurnpointsTable
                  xctsk={xctsk}
                  wind={wind}
                  timezone={timezone}
                  highlightIndex={focused}
                  onTurnpointHover={setFocused}
                  onTurnpointSelect={setFocused}
                />
              }
            />
          </div>
        </>
      ) : (
        <p className="mt-2 text-muted-foreground">No route defined yet</p>
      )}
    </Card>
  );
}
