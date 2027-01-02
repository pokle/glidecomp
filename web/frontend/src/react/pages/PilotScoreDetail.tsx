/**
 * Pilot score details — the explanation-first view of one pilot's score
 * for one task.
 *
 * TERMINOLOGY (July 2026): the owner has started calling this page a
 * pilot's "report card", and the homepage hero now shows the whole page
 * scaled down under that name. Nothing in the code or the UI has been
 * renamed — treat "report card" as the emerging user-facing term for
 * this page and prefer it in new copy; if it sticks, the rename to make
 * is the visible wording, not the route or the component.
 *
 * Clicking a score anywhere in the app lands here. The page leads with
 * the explanation (the flight narrative and every step of the points
 * calculation) and treats the map as supporting evidence: clicking any
 * explanation item marks on the map where it happened. That map is the
 * pre-rendered one (score-detail/FlightMap.tsx, docs/comp-map.md). Mapbox is
 * on the map's own page alone, and is downloaded only there.
 *
 * The published point values come from the score API (authoritative).
 * The narrative (start crossings incl. re-entries, turnpoint reachings,
 * best progress) comes from the per-pilot analysis endpoint — computed
 * server-side by the same engine code the scorer runs, from the same
 * inputs — so the page renders without downloading the tracklog. The
 * IGC is fetched separately, to draw the track on the map and the charts.
 */
import {
  ArrowRightIcon,
  ClipboardPenIcon,
  EarthIcon,
  FocusIcon,
  MapIcon,
  Rotate3dIcon,
  RouteIcon,
  UserCogIcon,
} from "lucide-react";
import { boundsOf } from "@glidecomp/base-map/frame";
import { lazy, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  parseIGC,
  type IGCFix,
  type ScoreExplanationItem,
} from "@glidecomp/engine";
import { api } from "../../comp/api";
import { gunzipResponse } from "../../analysis/storage";
import { formatTaskDate, isPastCloseDate, ordinal } from "../lib/format";
import { zoneNameWithOffset } from "../lib/time";
import { Page, PageBar, type BarAction } from "@/react/rac/page-bar";
import type { FootActions } from "@/react/rac/page-foot";
import { PlaceList, type Place } from "@/react/rac/nav-list";
import { Loading } from "@/react/rac/progress";
import { TASK_PAGE_LABEL, underPilot, underTask } from "../lib/crumbs";
import { fetchWithRetry, retry } from "../lib/retry";
import {
  compUrlId,
  idFromSegment,
  manualFlightPath,
  pilotMapPath,
  pilotPath,
  taskPath,
  taskPilotPath,
  taskPilotsPath,
  taskTracksMapPath,
} from "../lib/slug";
import { useAdminView } from "../lib/user";
import { useMounted } from "../lib/use-mounted";
import { Button, LinkButton } from "@/react/rac/button";
import { Tooltip, TooltipTrigger } from "@/react/rac/tooltip";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { usePollWhile } from "../lib/use-poll-while";
import { Timestamp } from "../components/Timestamp";
import { NotFound } from "../components/NotFound";
import type {
  CompDetailData,
  PilotAnalysisData,
  PilotScoreEntry,
  TaskDetailData,
  TaskScoreData,
} from "../comp/types";
import {
  FloatingContent,
  useFloatingDetail,
} from "../components/FloatingWindow";
import {
  FloatDragFooter,
  FloatingMapBox,
  FullMapSlot,
} from "../comp/FloatingMapFrame";
import { cn } from "@/react/lib/utils";
import { PreloadTerrain } from "../components/TerrainMap";
import { TrackNote, TrackScrubber, nearestFixIndexByTime } from "../score-detail/TrackScrubber";
import {
  TrackDataCleaningNote,
  TrackQualityNote,
  TrackValidityDocLink,
} from "../score-detail/TrackNotes";
import { ExplanationSection, sectionDomId } from "../score-detail/Explanation";
import { useLeave } from "../lib/leave";
import { ScoringGlossary } from "../components/ScoringGlossary";
import { MasterDetail } from "../components/MasterDetail";
import { PracticeNote } from "../comp/PracticeDay";
import { ScoresMarkNote } from "../comp/ScoresMark";
import { TaskInCompScores } from "../comp/TaskInCompScores";
import { HistoricalRulesNotice, RulesEditionBadge } from "../comp/RulesEdition";
import type { MapFocus } from "../comp/ScoreDetailMap";
import { useInitialData } from "../lib/initial-data";
// The derivation lives in score-detail/report-card.ts, pure and unit-tested.
import {
  buildReportCard,
  ScorePendingError,
  type ReportCard,
} from "../score-detail/report-card";
import { PointsSplitBar } from "../charts/PointsSplitBar";
import {
  noComparisonReason,
  pickRival,
  pilotRace,
  type PilotRace,
} from "../score-detail/flight-comparison";
import { FlightChartsSlot } from "../score-detail/FlightChartsSlot";
import { FlightMap } from "../score-detail/FlightMap";
import { emphasisOf, flightGround, mapSteps, type MapStep } from "../score-detail/flight-map";
import { flightProfile } from "../score-detail/flight-profile";
import { createPointedMoment } from "../score-detail/pointed-moment";
import { flightEnds, flightLine } from "../../comp-map/flight-line";
import { fitMap } from "../../comp-map/layout";
import { pointsSplit, type PointsSplit } from "../score-detail/points-split";
import { useSelectedLeg } from "../score-detail/use-selected-leg";
import type { PilotScoreLoaderData } from "../loaders";
import { readJson } from "../lib/read-json";

// Lazy so mapbox (and its CSS) loads only on the map's own page. The map
// provider, and mapbox-gl with it, is asked for at the same moment: left to
// ScoreDetailMap, its download waits for that chunk to arrive and run.
const ScoreDetailMap = lazy(() => {
  void import("../../analysis/mapbox-provider");
  return import("../comp/ScoreDetailMap");
});

// ---------------------------------------------------------------------------
// Data assembly
// ---------------------------------------------------------------------------



/**
 * The report card, plus the pilots it sits among: everyone scored in this
 * pilot's class, in the order the scores publish them. They are the rows of
 * the title's menu, the way from one pilot's card to the next. Read off the
 * score payload the page fetched anyway, so it costs no request.
 */
type DetailData = ReportCard & {
  /** The task's scores, which carry the organiser's mark. */
  score: TaskScoreData;
  field: Array<{ id: string; name: string }>;
  /** What was earned and lost for each part of the score. */
  split: PointsSplit | null;
  /** This pilot's race, start to the end of the speed section. */
  race: PilotRace | null;
  /** Who the flight charts compare them with, or why nobody. */
  rival: PilotScoreEntry | null;
  noComparison: string | null;
  /** The lines of the explanation that the map marks. */
  steps: MapStep[];
};

function buildDetailData(
  comp: CompDetailData,
  task: TaskDetailData,
  score: TaskScoreData,
  analysis: PilotAnalysisData,
  pilotId: string,
): DetailData {
  const card = buildReportCard(comp, task, score, analysis, pilotId);
  const cls = score.class_scores.find((c) =>
    c.pilots.some((p) => p.comp_pilot_id === pilotId),
  );
  const race = card.flight ? pilotRace(card.mapTask, card.flight) : null;
  const rival = pickRival(cls?.pilots ?? [], pilotId);
  return {
    ...card,
    score,
    field: (cls?.pilots ?? []).map((p) => ({ id: p.comp_pilot_id, name: p.pilot_name })),
    split: card.entry.track_excluded ? null : pointsSplit(card.entry, cls?.available_points),
    race,
    rival,
    noComparison: noComparisonReason(card, race, rival),
    steps: mapSteps(card),
  };
}

type DetailState =
  | { kind: "loading" }
  | { kind: "pending" }
  | { kind: "error"; message: string; notFound?: boolean }
  | { kind: "ready"; data: DetailData };

const NO_LEGS: PilotRace["legs"] = [];
const NO_CLIMBS: Array<{ startIndex: number; endIndex: number }> = [];

/** The least step of the track worth drawing, as a share of the ground the
 * map shows: about half a pixel of a wide one. */
const TRACK_DETAIL = 1 / 1500;

/**
 * Where the pilot's tracklog is. `none` is an answer (a flight recorded by
 * hand has none) and `failed` is not.
 */
type TrackState = "loading" | "ready" | "none" | "failed";

/** Shown for ids the held state is not for: see `held` in the page. */
const LOADING: DetailState = { kind: "loading" };

/**
 * The comp, task or pilot in the URL doesn't resolve — as opposed to the page
 * failing to load for some other reason. Worth separating, because a dead id is
 * the one failure the 404 page can do something about: its slug still names what
 * the visitor wanted, so it can offer the ids that exist now.
 */
class DetailNotFoundError extends Error {
  readonly notFound = true;
}

/** The task is there and nothing on it is scored: an answer, not asked again. */
class NotScoredError extends Error {}


/**
 * How hard to chase a score that has not landed yet. Same shape as the rescore
 * poll in comp/ScoreFreshness.tsx: quick at first, backing off, and giving up
 * rather than hammering a task whose revalidation has genuinely failed.
 */
const PENDING_MAX_ATTEMPTS = 8;
const PENDING_POLL_OPTIONS = {
  initialDelayMs: 2_000,
  backoff: 1.6,
  maxDelayMs: 15_000,
  maxAttempts: PENDING_MAX_ATTEMPTS,
  giveUpAfterMs: Infinity,
  // Not `true`: each look away would spend one of the attempts.
  resumeOnVisible: "when-due",
} as const;

/** True for the statuses that mean "no such thing": a real 404, or a 400 from
 *  an id sqid that doesn't decode at all. */
function isMissing(status: number): boolean {
  return status === 404 || status === 400;
}

async function loadDetail(
  compId: string,
  taskId: string,
  pilotId: string,
): Promise<DetailData> {
  const [compRes, taskRes, scoreRes, analysisRes] = await Promise.all([
    api.api.comp[":comp_id"].$get({ param: { comp_id: compId } }),
    api.api.comp[":comp_id"].task[":task_id"].$get({
      param: { comp_id: compId, task_id: taskId },
    }),
    api.api.comp[":comp_id"].task[":task_id"].score.$get({
      param: { comp_id: compId, task_id: taskId },
    }),
    api.api.comp[":comp_id"].task[":task_id"].pilot[":comp_pilot_id"].analysis.$get({
      param: { comp_id: compId, task_id: taskId, comp_pilot_id: pilotId },
    }),
  ]);

  if (isMissing(compRes.status) || isMissing(taskRes.status))
    throw new DetailNotFoundError("Task not found");
  // Not a 404: the task may well exist, and we failed to load it.
  if (!compRes.ok || !taskRes.ok)
    throw new Error("This task could not be loaded. Try again in a moment.");
  // A link to a card read before the task was cancelled.
  if (scoreRes.status === 422)
    throw new NotScoredError("This task has no route or was cancelled, so it has no score cards");
  if (!scoreRes.ok) throw new Error("Scores are not available for this task");
  // A missing analysis means this pilot has no result on this task — either the
  // id is dead or they never flew it. Both are "no such page", not a failure.
  if (isMissing(analysisRes.status))
    throw new DetailNotFoundError("No score for this pilot on this task");
  if (!analysisRes.ok)
    throw new Error("The analysis of the pilot's track is not available");

  const comp = await readJson<CompDetailData>(compRes);
  const task = await readJson<TaskDetailData>(taskRes);
  const score = await readJson<TaskScoreData>(scoreRes);
  const analysis = await analysisRes.json();

  return buildDetailData(comp, task, score, analysis, pilotId);
}


// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/**
 * The map's own controls where it is part of a page, styled like the
 * provider's (white regardless of theme). The size button has the top right
 * corner, as the window's own size buttons do (FloatingContent).
 */
const MAP_CONTROL =
  "absolute z-20 flex size-10 pointer-coarse:size-11 items-center justify-center rounded-md border border-black/20 bg-white text-[#333] shadow-md print:hidden data-hovered:bg-[#f2f2f2] data-hovered:text-[#333] dark:data-hovered:bg-[#f2f2f2]";

/**
 * The facts of record behind the score: when and where it was flown, the
 * published standing, when it was computed and under which rules. They close
 * "This task in the competition" (owner's decision, 25 December 2026): above
 * the result they were six lines to read past. The competition and the task
 * are not repeated, because the bar names both.
 */
function ScoreFacts({ data }: { data: DetailData }) {
  const { comp, task, entry, official } = data;
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>
        {formatTaskDate(task.task_date)} · {data.pilotClass} · ranked #{entry.rank} on this task ·
        times in{" "}
        {zoneNameWithOffset(
          new Date(task.task_date + "T12:00:00Z"),
          comp.timezone ?? undefined
        )}
      </p>
      {/* The officially published standing (issue #603) — display only, never a
          GlideComp score, so it is here and not in the explanation. */}
      {official ? (
        <p>
          Officially: {ordinal(official.rank)} · {Math.round(official.total)} pts (
          {official.url ? (
            <a
              href={official.url}
              target="_blank"
              rel="noopener"
              className="underline underline-offset-4 hover:text-foreground"
            >
              {official.source}
            </a>
          ) : (
            official.source
          )}
          )
        </p>
      ) : null}
      <p>
        Scores computed{" "}
        <Timestamp value={data.scoreComputedAt} compTimezone={comp.timezone} />
        {data.scoreStale ? " — a re-score is in progress" : ""}
        {" · "}
        <RulesEditionBadge edition={data.rulesEdition} />
      </p>
      <HistoricalRulesNotice
        plain
        edition={data.rulesEdition}
        taskDate={task.task_date}
        officialUrl={data.officialTaskUrl}
      />
    </div>
  );
}

/**
 * `view="map"` is the same page with the map alone, at full size
 * (`/pilot/:id/map`, #870), and there it is the Mapbox map, to pan and to
 * zoom. It is this component rather than a second one because both maps are
 * drawn from what the report card loads: the task, the events its steps are
 * anchored to and the tracklog, and the moment chosen on one is the moment
 * the other opens on. A screen of its own is a page
 * (docs/interaction-guide.md 2.1), left with Back.
 */
export function PilotScoreDetail({ view = "card" }: { view?: "card" | "map" } = {}) {
  const { compId: compParam, taskId: taskParam, pilotId: pilotParam } = useParams<{
    compId: string;
    taskId: string;
    pilotId: string;
  }>();
  // Route segments may be `${slug}-${id}`; the id is what the API + lookups need.
  const compId = idFromSegment(compParam ?? "");
  const taskId = idFromSegment(taskParam ?? "");
  const pilotId = idFromSegment(pilotParam ?? "");
  // SSR seed: the server fetched comp+task+score+analysis for this URL, so
  // derive the narrative synchronously and render it in the first paint (this
  // is the SEO centerpiece). The map + tracklog still load client-side.
  const initial = useInitialData<PilotScoreLoaderData>();
  // Which report card the address names. A link from one report card to
  // another (site search) changes the ids without a remount, so everything
  // loaded is held with the ids it is for, and read only for those: the old
  // pilot's card is never shown, or used to rebuild the address, under the
  // new pilot's ids.
  const idsKey = `${compId}/${taskId}/${pilotId}`;
  const [held, setHeld] = useState<{ key: string; state: DetailState }>(() => {
    const seeded = (): DetailState => {
      if (!initial || !pilotId) return LOADING;
      try {
        return {
          kind: "ready",
          data: buildDetailData(
            initial.comp,
            initial.task,
            initial.score,
            initial.analysis,
            pilotId,
          ),
        };
      } catch (err) {
        if (err instanceof ScorePendingError) return { kind: "pending" };
        return {
          kind: "error",
          message: err instanceof Error ? err.message : "Failed to load score details",
          notFound: err instanceof DetailNotFoundError,
        };
      }
    };
    return { key: idsKey, state: seeded() };
  });
  const state = held.key === idsKey ? held.state : LOADING;
  const readyData = state.kind === "ready" ? state.data : null;
  // The id every link carries: a hidden comp's share key rides along.
  const urlId = readyData ? compUrlId(readyData.comp, compId) : compId;
  const seededRef = useRef(initial != null);
  // Bumped by the pending poll below; re-runs the load effect. Counted for
  // one set of ids: new ids start again at 0, so their first load clears the
  // page rather than being taken for a poll of the old pilot's.
  const [pending, setPending] = useState({ key: idsKey, attempt: 0 });
  const pendingAttempt = pending.key === idsKey ? pending.attempt : 0;
  const [fixes, setFixes] = useState<IGCFix[] | null>(null);
  const [trackState, setTrackState] = useState<TrackState>("loading");
  const [trackAttempt, setTrackAttempt] = useState(0);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  // On a phone the map is a floating window (see FloatingWindow.tsx). Held
  // here because the page lays the map out for it, and brings it back when
  // the reader picks a step it had been put away for.
  const float = useFloatingDetail("score-map");
  // Whether the map is on the whole flight, or the reader has moved it, or
  // a step has flown it to a point. Off it, a button puts it back.
  const [mapFramed, setMapFramed] = useState(true);
  const [refitNonce, setRefitNonce] = useState(0);
  const leave = useLeave();
  // Time scrubber: draw the track only up to this fix (null = whole flight).
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  // The leg picked on the flight charts, held here for the map to read too.
  const { leg, selectLeg, clearLeg } = useSelectedLeg(readyData?.race?.legs ?? NO_LEGS);
  // With a leg picked and a moment chosen as well, the map brings out one of
  // them: the flight up to the moment once the reader has gone to a step or
  // the slider, and otherwise the leg.
  const [tracing, setTracing] = useState(false);
  const [pointed] = useState(createPointedMoment);
  // Deep-link into the standalone analysis viewer. `pilotId` narrows it to
  // this pilot's own track, which is what keeps the viewer's panel in
  // single-track mode with the full Events/Glides/Climbs/Sinks tooling.
  //
  // Offered to everyone. This page is public, and the viewer opens this one
  // shape of link without a session (issue #666, `analysis/public-deep-link`)
  // — so it is also static markup, identical on the server and after
  // hydration, rather than something that appears once /api/auth/me answers.
  //
  // It is a row near the foot of the page (`places` below), a button at the
  // foot and a row of ⋯. It was a button over the map, where it sat on top of
  // the map's own "Find my location", and then in ⋯ alone, where it went
  // unfound.
  const analysisUrl = taskTracksMapPath(urlId, taskId, pilotId);

  useEffect(() => {
    if (!compId || !taskId || !pilotId) return;
    // Seeded from SSR on the first render — skip the redundant fetch.
    if (seededRef.current) {
      seededRef.current = false;
      return;
    }
    let cancelled = false;
    const key = `${compId}/${taskId}/${pilotId}`;
    const setState = (next: DetailState) => setHeld({ key, state: next });
    // A poll re-entry keeps the "scores are being recomputed" panel up rather
    // than flashing the spinner every few seconds.
    if (pendingAttempt === 0) {
      setState({ kind: "loading" });
      setFocus(null);
      setSelectedItem(null);
    }
    // Retry through a transient D1 blip (the 4 concurrent reads can 404 one
    // spuriously on a cold DB) so we don't flash a false "not found". "Being
    // recomputed" is an answer, not a blip: the poll below asks again, slower.
    retry(() => loadDetail(compId, taskId, pilotId), {
      isAnswer: (err) => err instanceof ScorePendingError || err instanceof NotScoredError,
    })
      .then((data) => {
        if (!cancelled) setState({ kind: "ready", data });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ScorePendingError) {
          setState({ kind: "pending" });
          return;
        }
        setState({
          kind: "error",
          message: err instanceof Error ? err.message : "Failed to load score details",
          notFound: err instanceof DetailNotFoundError,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, pilotId, pendingAttempt]);

  // While the scores are catching up with a just-uploaded track, keep asking.
  // Backoff and give-up match ScoreFreshness's rescore poll: a revalidation is
  // usually under a second, but it queues behind whatever else the task is
  // doing. Pauses with the tab, because nobody is reading a hidden page.
  usePollWhile(
    state.kind === "pending",
    () => setPending((p) => ({ key: idsKey, attempt: (p.key === idsKey ? p.attempt : 0) + 1 })),
    pendingAttempt,
    PENDING_POLL_OPTIONS,
  );

  // The tracklog is only needed to draw the flight — the explanation renders
  // from the analysis endpoint without it, so load it independently and let
  // the map and the charts fill in when it arrives. Without it the map still
  // has the route and the places the explanation names.
  useEffect(() => {
    if (!compId || !taskId || !pilotId) return;
    const abort = new AbortController();
    setFixes(null);
    setScrubIndex(null);
    setTracing(false);
    setTrackState("loading");
    (async () => {
      let next: TrackState = "none";
      try {
        const res = await fetchWithRetry(
          () =>
            fetch(
              `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/igc/${encodeURIComponent(pilotId)}/download`,
              { credentials: "include", signal: abort.signal },
            ),
          { signal: abort.signal },
        );
        if (res.ok) {
          const igc = parseIGC(await gunzipResponse(res));
          if (abort.signal.aborted) return;
          if (igc.fixes.length > 0) {
            setFixes(igc.fixes);
            next = "ready";
          }
        } else if (res.status >= 500) next = "failed";
      } catch (err) {
        console.warn("Track unavailable for the map:", err);
        next = "failed";
      }
      if (!abort.signal.aborted) setTrackState(next);
    })();
    return () => abort.abort();
  }, [compId, taskId, pilotId, trackAttempt]);

  // The ground, the track on it, and what is brought out of the track.
  const ends = useMemo(() => (fixes ? flightEnds(fixes) : null), [fixes]);
  const flown = useMemo(
    () =>
      fixes && ends
        ? boundsOf(
            fixes
              .slice(ends[0], ends[1] + 1)
              .map((f) => ({ lat: f.latitude, lon: f.longitude })),
          )
        : null,
    [fixes, ends],
  );
  const ground = useMemo(() => {
    if (!readyData) return null;
    const reach = readyData.comp.tasks.find((t) => t.task_id === taskId)?.reach ?? null;
    return flightGround(readyData, reach, flown);
  }, [readyData, taskId, flown]);
  const fit = useMemo(
    () => (ground?.bounds ? fitMap(readyData?.comp.map, ground.bounds) : null),
    [ground, readyData],
  );
  const line = useMemo(
    () =>
      fit && fixes && ends && !ground?.flightIsFarOff
        ? flightLine(fit.frame, fixes, ends, Math.max(fit.view.width, fit.view.height) * TRACK_DETAIL)
        : null,
    [fit, fixes, ends, ground],
  );
  const profile = useMemo(() => (fixes ? flightProfile(fixes) : null), [fixes]);
  const emphasis = useMemo(
    () => emphasisOf(fixes, { leg, moment: scrubIndex, tracing }),
    [fixes, leg, scrubIndex, tracing],
  );

  const markerEvents = useMemo(
    () =>
      state.kind === "ready" ? [...state.data.eventsByItem.values()] : [],
    [state],
  );

  // Settle the address bar on the canonical `${slug}-${id}` once the names are
  // known. Must run before the early returns below (hooks are unconditional).
  useCanonicalPath(
    readyData && compId && taskId && pilotId
      ? (view === "map" ? pilotMapPath : pilotPath)(
          urlId,
          readyData.comp.name,
          taskId,
          readyData.task.name,
          pilotId,
          readyData.entry.pilot_name
        )
      : null
  );

  // Organisers' actions appear once the user resolves, as the page's admin
  // controls always have: the server and the first client render agree.
  const isAdmin = useAdminView(!!readyData?.comp.is_admin);
  const mounted = useMounted();

  if (!compId || !taskId || !pilotId) return null;

  // Generic labels until the data arrives; the links work either way. The
  // bar is there in every state, so the page does not jump when it loads.
  const ready = readyData;
  // The other views of this flight: rows near the foot of a long page, so in ⋯
  // as well. Plain links out of the SPA, to the vanilla analysis and replay
  // entries, and to the track as a file: Google documents no link that opens
  // one in Google Earth. A manual flight has no track to show.
  const flight = {
    map: {
      label: "Climbs and glides",
      icon: MapIcon,
      to: analysisUrl,
    },
    replay: {
      label: "3D replay",
      icon: Rotate3dIcon,
      to: `/replay?comp=${encodeURIComponent(urlId)}&task=${encodeURIComponent(taskId)}`,
    },
    earth: {
      label: "Google Earth",
      icon: EarthIcon,
      to: `/api/comp/${encodeURIComponent(urlId)}/task/${encodeURIComponent(taskId)}/igc/${encodeURIComponent(pilotId)}/kml`,
      download: true,
    },
  };
  const places: Place[] = ready?.hasTrack
    ? [
        { ...flight.map, description: "Each climb and glide, on a map" },
        { ...flight.replay, description: "Watch the whole task over the terrain" },
        { ...flight.earth, description: "Download this track as a KML file" },
      ]
    : [];
  // The pilot after this one in the class, as they are placed.
  const next = ready?.field[ready.field.findIndex((p) => p.id === pilotId) + 1];
  const foot: FootActions = ready
    ? [
        ready.hasTrack && flight.replay,
        ready.hasTrack && flight.map,
        next && {
          label: `Next pilot: ${next.name}`,
          icon: ArrowRightIcon,
          to: pilotPath(urlId, ready.comp.name, taskId, ready.task.name, next.id, next.name),
        },
        {
          label: TASK_PAGE_LABEL,
          icon: RouteIcon,
          to: taskPath(urlId, ready.comp.name, taskId, ready.task.name),
        },
      ]
    : [];

  const actions: BarAction[] = [];
  // The foot has the other two, and the bar takes those from there.
  if (ready?.hasTrack && view === "card") actions.push({ id: "earth", ...flight.earth, onPage: true });
  if (isAdmin && ready) {
    actions.push({
      id: "manual",
      icon: ClipboardPenIcon,
      group: true,
      label: "Record a manual flight",
      to: manualFlightPath(
        urlId,
        ready.comp.name,
        taskId,
        ready.task.name,
        pilotId,
        ready.entry.pilot_name
      ),
    });
  }
  // The page for this pilot on this task, where an organiser who is asked
  // about a score goes: their status, a penalty, their track. Nothing there
  // changes once the competition has closed. After mount, because the close
  // date is read against the visitor's clock.
  const manage =
    isAdmin && ready && mounted && !isPastCloseDate(ready.comp.close_date)
      ? {
          label: "Manage pilot",
          word: "Manage",
          icon: UserCogIcon,
          to: taskPilotPath(
            urlId,
            ready.comp.name,
            taskId,
            ready.task.name,
            pilotId,
            ready.entry.pilot_name
          ),
        }
      : undefined;
  const bar =
    view === "map" ? (
      // The map's own page: Back returns to the report card.
      <PageBar
        title="Map"
        fullTitle={ready ? `Map of ${ready.entry.pilot_name}'s flight` : "Map of the flight"}
        trail={underPilot(
          urlId,
          ready?.comp.name,
          taskId,
          ready?.task.name,
          pilotId,
          ready?.entry.pilot_name
        )}
      />
    ) : (
      <PageBar
        title={ready?.entry.pilot_name ?? "Pilot"}
        trail={underTask(urlId, ready?.comp.name, taskId, ready?.task.name)}
        related={
          // One row for every other pilot, which opens a page with a search
          // field. The menu listed them all, one row each: 43 on the sample
          // task (#870).
          ready && ready.field.length > 1
            ? {
                as: "siblings",
                items: [
                  {
                    label: ready.entry.pilot_name,
                    to: pilotPath(
                      urlId,
                      ready.comp.name,
                      taskId,
                      ready.task.name,
                      pilotId,
                      ready.entry.pilot_name
                    ),
                    current: true,
                  },
                  {
                    label: "Another pilot…",
                    to: taskPilotsPath(urlId, ready.comp.name, taskId, ready.task.name, pilotId),
                  },
                ],
              }
            : undefined
        }
        actions={actions}
        primary={manage}
      />
    );

  if (state.kind === "loading") {
    return (
      <>
        {/* The map's place in the tree, empty here: see `floatingContent`.
            Keeping the place keeps the PAGE at its own place, so the bar
            is not mounted again when the data arrives. */}
        {null}
      <Page width="wide" bar={bar}>
        <Loading>Loading score card…</Loading>
      </Page>
      </>
    );
  }

  if (state.kind === "pending") {
    // The pilot's track is in, but the served scores predate it — a wait, not
    // a 404. This page is where the submit flow sends someone the moment they
    // upload, so "no score found" would read as "your track did not go in".
    const gaveUp = pendingAttempt >= PENDING_MAX_ATTEMPTS;
    return (
      <>
        {/* The map's place in the tree, empty here: see `floatingContent`.
            Keeping the place keeps the PAGE at its own place, so the bar
            is not mounted again when the data arrives. */}
        {null}
      <Page width="wide" bar={bar}>
        <div>
          {gaveUp ? (
            <p role="status" className="text-muted-foreground">
              Your track is in. Scores are slow to update — reload in a minute.
            </p>
          ) : (
            <Loading>
              Your track is in. Updating scores…
            </Loading>
          )}
          <p className="mt-4">
            <LinkButton variant="outline" href={taskPath(urlId, ready?.comp.name, taskId, ready?.task.name)}>
              Go to the task
            </LinkButton>
          </p>
        </div>
      </Page>
      </>
    );
  }

  if (state.kind === "error") {
    // A dead id gets the 404 page, which searches the URL's own slugs for the
    // pilot/task/comp that exist now. Any other failure is a failure, not a
    // wrong address, so it says what went wrong and keeps the bar.
    if (state.notFound) {
      return <NotFound title="Page not found" message={`${state.message}.`} />;
    }
    return (
      <>
        {/* The map's place in the tree, empty here: see `floatingContent`.
            Keeping the place keeps the PAGE at its own place, so the bar
            is not mounted again when the data arrives. */}
        {null}
      <Page width="wide" bar={bar}>
        <p className="text-muted-foreground">{state.message}</p>
      </Page>
      </>
    );
  }

  const { data } = state;
  const { entry, explanation } = data;

  /** The step, on the map: marked, with the flight up to it. When a pilot
   * crosses one cylinder repeatedly, the track cut at the crossing is what
   * makes the sequence readable. A step with no time of its own (a manual
   * flight, a point worked out from the route) leaves the slider alone. */
  const chooseStep = (id: string) => {
    const event = data.eventsByItem.get(id);
    if (!event) return;
    pointed.set(null);
    setSelectedItem(id);
    setFocus((prev) => ({ event, nonce: (prev?.nonce ?? 0) + 1 }));
    setTracing(true);
    if (fixes && fixes.length > 1 && event.time.getTime() > 0) {
      setScrubIndex(nearestFixIndexByTime(fixes, event.time.getTime()));
    }
  };
  const onItemClick = (item: ScoreExplanationItem, pressed: Element) => {
    // A step is a question put to the map. If the map was put away, this is
    // the moment it is wanted, and away from the step that was pressed.
    float.reveal(pressed);
    chooseStep(item.id);
  };
  const onMapStep = (id: string) => {
    chooseStep(id);
    // Beside the explanation, or in a window over it, the step's line comes
    // into view. With the map in its place on a phone it does not: the page
    // would carry the map off from under the finger (guide 3.13).
    if (!float.docked) {
      document
        .querySelector(`[data-step-line="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  };
  /** A moment, from the slider, a chart or the map: no longer a step. */
  const chooseMoment = (index: number | null) => {
    setSelectedItem(null);
    setScrubIndex(index);
  };
  const chooseLeg = (number: number) => {
    setSelectedItem(null);
    setScrubIndex(null);
    setTracing(false);
    selectLeg(number);
  };
  const showWhole = () => {
    setSelectedItem(null);
    setScrubIndex(null);
    setTracing(false);
    clearLeg();
    // On the full map, the camera goes back to it as well.
    setRefitNonce((n) => n + 1);
  };

  const scrubber =
    fixes && fixes.length > 1 ? (
      <TrackScrubber
        fixes={fixes}
        scrubIndex={scrubIndex}
        timezone={data.comp.timezone}
        leg={view === "card" ? (emphasis?.leg?.number ?? null) : null}
        onScrub={(index) => {
          setTracing(true);
          chooseMoment(index);
        }}
        onWhole={showWhole}
      />
    ) : null;
  // Why the map has no track, in the slider's place.
  const noTrack =
    trackState === "loading"
      ? "Loading the track…"
      : trackState === "failed"
        ? "The track could not be loaded."
        : trackState === "none"
          ? data.hasTrack
            ? "There is no track to show."
            : "Recorded by hand, so there is no track."
          : ground?.flightIsFarOff
            ? "This track is not near the task. The full map shows where it is."
            : null;

  const mapPath = pilotMapPath(
    urlId,
    data.comp.name,
    taskId,
    data.task.name,
    pilotId,
    entry.pilot_name
  );
  const cardPath = pilotPath(
    urlId,
    data.comp.name,
    taskId,
    data.task.name,
    pilotId,
    entry.pilot_name
  );
  // The map and its slider: one subtree for the report card's column, the
  // floating window and the full-size page. `float.mode` says which it is in,
  // and the layout follows. On the full-size page the map is Mapbox's, which
  // opens on whatever was chosen here.
  const mode = float.mode;
  const small = mode === "small" || mode === "tucked";
  const footer =
    scrubber && !(ground?.flightIsFarOff && view === "card") ? (
      scrubber
    ) : (
      <TrackNote
        onRetry={trackState === "failed" ? () => setTrackAttempt((n) => n + 1) : undefined}
      >
        {noTrack}
      </TrackNote>
    );
  const detail = (
    <>
      {view === "map" ? (
        <FloatingMapBox
          mode={mode}
          docked={null}
          overlay={
            /* Off the flight: one press puts the whole of it back in view. */
            mapFramed ? null : (
              <TooltipTrigger>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Show the whole flight"
                  onPress={showWhole}
                  // In the foot's right corner, above the attribution.
                  className={cn(MAP_CONTROL, "right-2 bottom-8")}
                >
                  <FocusIcon aria-hidden className="size-5" />
                </Button>
                <Tooltip>Show the whole flight</Tooltip>
              </TooltipTrigger>
            )
          }
        >
          <ScoreDetailMap
            task={data.mapTask}
            fixes={fixes}
            climbs={profile?.climbs ?? NO_CLIMBS}
            trackPending={trackState === "loading"}
            events={markerEvents}
            focus={focus}
            scrubIndex={scrubIndex}
            openDistanceLine={data.openDistanceLine}
            bestProgressRoute={data.bestProgressRoute}
            refitNonce={refitNonce}
            onFramingChange={setMapFramed}
          />
        </FloatingMapBox>
      ) : fit ? (
        <FlightMap
          fit={fit}
          compUrlId={urlId}
          label={`Map of ${entry.pilot_name}'s flight on ${data.task.name}, over the route.`}
          route={data.mapTask}
          fixes={fixes}
          trackPending={trackState === "loading"}
          line={line}
          climbs={profile?.climbs ?? NO_CLIMBS}
          steps={data.steps}
          selectedStep={selectedItem}
          emphasis={emphasis}
          moment={scrubIndex}
          pointed={pointed}
          openDistanceLine={data.openDistanceLine}
          bestProgressRoute={data.bestProgressRoute}
          timezone={data.comp.timezone}
          small={small}
          onPickMoment={chooseMoment}
          onPickStep={onMapStep}
          className={
            mode == null
              ? "h-56 overflow-hidden rounded-lg border sm:h-72 @5xl:h-[calc(100dvh-8rem)]"
              : "flex-1"
          }
        />
      ) : null}
      <FloatDragFooter
        mode={mode}
        largeClassName="min-h-11 shrink-0 px-3"
        className={mode === "full" ? "shrink-0 px-4 py-2" : "mt-1.5"}
      >
        {footer}
      </FloatDragFooter>
      {mode == null ? (
        <p className="mt-1 hidden text-xs text-muted-foreground @5xl:block">
          {data.steps.length > 0 ? "Select a step to see where it happened. " : ""}
          {line ? "Select a point on the track to read the time and height. " : ""}
          The full map zooms, and has satellite pictures.
        </p>
      ) : null}
    </>
  );
  // First in the tree on the report card AND on the map's page, so the
  // router keeps it, and the map in it, when the reader goes between them.
  const floatingContent = (
    <FloatingContent
      float={float}
      label="map"
      ariaLabel="Track map"
      // The map's own page (#870). Opening this track in the analysis viewer
      // is a row of the report card.
      fullTo={mapPath}
      fullLabel="Open full map"
      // It leaves the page as the bar's Back does: the full-size map is a
      // page (guide 2.1).
      onLeaveFull={() => leave(cardPath)}
    >
      {detail}
    </FloatingContent>
  );

  if (view === "map") {
    return (
      <>
        {floatingContent}
        {/* The map under the bar, as wide and as tall as the screen. */}
        <Page fill="viewport" bar={bar}>
          <FullMapSlot float={float} ariaLabel="Track map" />
        </Page>
      </>
    );
  }

  // The map answers the steps that are anchored to it, which today are all in
  // the Flight section. Those sections stay beside the map; the rest of the
  // page follows in MasterDetail's `after`, so on a phone the pinned map
  // scrolls away once the reader is past the last step it can show. Found
  // from the data rather than by section id, so a later section that gains an
  // anchor keeps the map with it. The first section (Flight, or "Why this
  // tracklog was excluded") always stays, anchors or not.
  const lastAnchored = explanation.sections.reduce(
    (last, section, i) =>
      section.items.some((item) => data.eventsByItem.has(item.id)) ? i : last,
    0,
  );
  const mapSections = explanation.sections.slice(0, lastAnchored + 1);
  const restSections = explanation.sections.slice(lastAnchored + 1);
  const renderSection = (section: (typeof explanation.sections)[number]) => (
    <ExplanationSection
      key={section.id}
      section={section}
      selectedItem={selectedItem}
      hasAnchor={(item) => data.eventsByItem.has(item.id)}
      onItemClick={onItemClick}
    />
  );

  return (
    <>
    {fit ? <PreloadTerrain fit={fit} compUrlId={urlId} /> : null}
    {floatingContent}
    <Page width="wide" bar={bar} foot={foot}>
      {/* The result comes first. The pilot's name is the bar's title, and the
          page's <h1>; the competition and the task are its trail. The rest of
          what identifies the score is near the foot (`ScoreFacts`). */}
      <div>
        <p className="text-lg font-semibold">{explanation.headline}</p>
        {/* Before the points are read: they are the day's, and only the day's. */}
        {data.task.practice ? <PracticeNote className="mt-1" /> : null}
        <ScoresMarkNote score={data.score} timezone={data.comp.timezone ?? null} className="mt-1" />
        {/* The winner's bridging sentence — why the top score is still short
            of the points on offer. The one question the day's leader arrives
            with, answered before any scrolling. */}
        {explanation.headlineNote ? (
          <p className="mt-0.5 text-sm text-muted-foreground">
            {explanation.headlineNote}
          </p>
        ) : null}
        {data.split ? (
          <PointsSplitBar
            split={data.split}
            sectionHref={(part) =>
              explanation.sections.some((s) => s.id === part) ? `#${sectionDomId(part)}` : null
            }
          />
        ) : null}
      </div>

      {/* Explanation and map, paired by the shared MasterDetail: the map is
          evidence read ALONGSIDE the explanation, so a step must change a map
          that is on screen, never navigate to one.

          Side by side the map is the sticky right-hand column. On a phone it
          FLOATS (`floating`): a pinned map held half the screen for the whole
          read, and the fold that replaced that was all or nothing. The window
          covers a corner the reader chooses, and can be put away.

          The sections whose steps the map can show are the `master`; the
          rest of the page is `after`.

          `storageKey`: the noun is "map" here and on the waypoints page, and
          those are different decisions on very different pages. */}
      <div className="mt-4">
        <MasterDetail
          detailLabel="map"
          detailAriaLabel="Track map"
          storageKey="score-map"
          floating={float}
          // The map and its slider, on a phone (see `detail`).
          floatPlaceClassName="min-h-[15.875rem] sm:min-h-[19.875rem] @5xl:min-h-0"
          bleed="page"
          // 11fr/9fr, the split this page has always opened on.
          defaultMasterShare={11 / 20}
          // A map wants the whole line, not the chart pane's 35rem cap.
          paneWidthClassName="w-full"
          // The pane's content is deliberately fixed-height (the map sizes
          // itself, the scrubber is one row), so it needs neither the pane's
          // stacked cap nor a scrollbar of its own — exactly as before.
          // No card chrome: the map div carries its own rounded border, and
          // a pane border around it would double it. The wrapper's bleed
          // still paints the background the stuck pane needs.
          paneClassName="rounded-none border-0 bg-transparent max-h-none @5xl:max-h-none overflow-y-visible"
          // No `detail`: the pane is the map's place, side by side. The map
          // itself is rendered once, above, and is moved there, into its
          // window or onto its own page (FloatingContent).
          master={
            <div className="space-y-4">
              <TrackQualityNote
                quality={data.trackQuality}
                inExplanation={data.entry.track_excluded != null}
              />
              {mapSections.map(renderSection)}
              {/* Beside the map, which draws the same flight and moment. */}
              {data.hasTrack && !entry.track_excluded ? (
                <FlightChartsSlot
                  key={idsKey}
                  compId={compId}
                  taskId={taskId}
                  pilotClass={data.pilotClass}
                  task={data.mapTask}
                  timezone={data.comp.timezone}
                  entry={entry}
                  flight={data.flight}
                  race={data.race}
                  rival={data.rival}
                  noComparison={data.noComparison}
                  fixes={fixes}
                  profile={profile}
                  trackPending={trackState === "loading"}
                  scrubIndex={scrubIndex}
                  onScrub={chooseMoment}
                  pointed={pointed}
                  leg={leg}
                  onSelectLeg={chooseLeg}
                />
              ) : null}
            </div>
          }
          // Read on from the explanation, but nothing here moves the map: on
          // a phone the map lets go before this (see MasterDetail's `after`).
          after={
            <div className="mt-4 space-y-4">
              {restSections.map(renderSection)}
              {data.entry.track_excluded ? <TrackValidityDocLink /> : null}
              <TrackDataCleaningNote
                cleaning={data.altitudeCleaning}
                timezone={data.comp.timezone}
                fixes={fixes}
              />
              {/* Where to go next, for a reader who has been through the page.
                  Only the facts of record and the terms follow it. */}
              <PlaceList label="See this flight" places={places} className="pt-2" />
              {/* Closes the loop from this task back to the competition. Its
                  competition total loads after hydration — see TaskInCompScores
                  for why it is not in the SSR payload. */}
              <TaskInCompScores
                compId={compId}
                compName={data.comp.name}
                taskId={taskId}
                compPilotId={pilotId}
                practice={!!data.task.practice}
              >
                <ScoreFacts data={data} />
              </TaskInCompScores>
              {/* Last on the page: a reader who needed a definition has met every
                  term by now, and one who didn't never has to see it. */}
              <ScoringGlossary />
            </div>
          }
        />
      </div>
    </Page>
    </>
  );
}

