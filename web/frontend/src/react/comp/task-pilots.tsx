/**
 * One task's pilots as an organiser manages them: who scored, who did not,
 * and what evidence each has.
 *
 * Two surfaces read it, so they cannot disagree: the list on the task page
 * ("Manage pilots & tracks", comp/TaskScoresAdmin.tsx) and the page a row of
 * it opens, one pilot on one task (pages/TaskPilotPage.tsx). Each fetches for
 * itself: nothing is handed over in memory from the page underneath, which a
 * reload or a shared link would not have.
 *
 * Staleness: a status, track or manual-flight change is a whole-task rescore
 * (launch validity ripples to everyone). Score figures grey out while stale;
 * the fresh outcome overrides the stale blob for ranked-or-tail placement (a
 * just-DNF'd pilot leaves the ranked section at once); ScoreFreshness
 * surfaces a Reload when the rescore lands. No silent resettle.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/react/lib/utils";
import { api } from "../../comp/api";
import { formatRankedScore } from "../lib/format";
import { formatDistance, useUnits } from "../lib/units";
import {
  fetchWithRetry,
  type ManualFlightEntry,
  type PilotListEntry,
  type PilotStatusEntry,
  type TrackInfo,
} from "./types";
import { useTaskScore, type PublishedScore } from "./use-task-score";
import { buildClassRows, type ClassRows, type Outcome, type RowPilot } from "./task-pilot-rows";

export const OUTCOME_LABEL: Record<Outcome, string> = {
  present: "Present",
  absent: "Absent",
  dnf: "Did Not Fly",
  landed: "Landed",
};

/**
 * The task's score as another part of the same page already holds it. The
 * task page fetches the score once (`useTaskScore`, or has it from the SSR
 * seed), and the list beneath its public scores reads that rather than asking
 * again.
 */
export type { PublishedScore };

/** The lists besides the score that the pilot rows are built from. */
export type AuxList = "roster" | "statuses" | "tracks" | "manual";
const ALL_AUX: readonly AuxList[] = ["roster", "statuses", "tracks", "manual"];
/** What a track, status or manual-flight action can change. */
const MUTABLE_AUX: readonly AuxList[] = ["statuses", "tracks", "manual"];

export function useTaskPilots({
  compId,
  taskId,
  refresh = 0,
  onMutated,
  published,
  pilotClasses = [],
}: {
  compId: string;
  taskId: string;
  /** The task's classes. A task that is not scored (no route, or cancelled)
   * has no scores to read them from, and its pilots are listed under these. */
  pilotClasses?: readonly string[];
  /** Parent bump to refetch scores (route edits). */
  refresh?: number;
  /** Told when a mutation happened, so the public scores refetch too. */
  onMutated?: () => void;
  /** The score the page already holds. Given, this hook fetches no score of
   * its own, and `refresh` refetches only the roster, statuses and evidence. */
  published?: PublishedScore;
}) {
  // Client-data gate (this grid is never server-rendered, but the roster /
  // status / track fetches still wait for mount like they always did).
  const [mounted, setMounted] = useState(false);

  // Bumped after a mutation, when this hook fetches the score itself.
  const [ownRefetch, setOwnRefetch] = useState(0);
  const usesPublished = published !== undefined;
  // Fetched here only when the page hands no score down; whoever fetched it
  // then refetches it.
  const own = useTaskScore({
    compId,
    taskId,
    refresh: refresh + ownRefetch,
    enabled: !usesPublished,
  });

  const [roster, setRoster] = useState<PilotListEntry[]>([]);
  const [statuses, setStatuses] = useState<Map<string, PilotStatusEntry>>(new Map());
  // Null until fetched: until then the score says who landed.
  const [tracks, setTracks] = useState<TrackInfo[] | null>(null);
  const [manualFlights, setManualFlights] = useState<ManualFlightEntry[] | null>(null);
  // Optimistic "scores are stale" the instant an admin mutates, before the
  // refetched score row reports stale itself.
  const [localDirty, setLocalDirty] = useState(false);

  useEffect(() => setMounted(true), []);

  // The task the lists are asked about now. An answer for the task before
  // (react-router keeps the page mounted when only the id changes) is
  // dropped rather than shown under this one.
  const asking = useRef("");
  asking.current = `${compId}\u0000${taskId}`;

  // The evidence of the task before says nothing about this one.
  useEffect(() => {
    setTracks(null);
    setManualFlights(null);
  }, [compId, taskId]);

  /** Fetch the lists `which` names, all four when it is omitted. */
  const fetchAux = useCallback(
    async (which: readonly AuxList[] = ALL_AUX) => {
      const param = { comp_id: compId, task_id: taskId };
      const task = api.api.comp[":comp_id"].task[":task_id"];
      const want = new Set(which);
      const askedAbout = `${compId}\u0000${taskId}`;
      /** One list through fetchWithRetry, kept only if still this task's. */
      const load = async <T,>(
        fetcher: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>,
        keep: (body: T) => void
      ) => {
        const res = await fetchWithRetry(fetcher);
        if (!res.ok) return;
        const body = (await res.json()) as T;
        if (asking.current === askedAbout) keep(body);
      };
      try {
        await Promise.all([
          want.has("roster") &&
            load<{ pilots: PilotListEntry[] }>(
              () => api.api.comp[":comp_id"].pilot.$get({ param: { comp_id: compId } }),
              (b) => setRoster(b.pilots ?? [])
            ),
          want.has("statuses") &&
            load<{ statuses: PilotStatusEntry[] }>(
              () => task["pilot-status"].$get({ param }),
              (b) => setStatuses(new Map(b.statuses.map((e) => [e.comp_pilot_id, e])))
            ),
          want.has("tracks") &&
            load<{ tracks: TrackInfo[] }>(
              () => task.igc.$get({ param }),
              (b) => setTracks(b.tracks ?? [])
            ),
          want.has("manual") &&
            load<{ manual_flights: ManualFlightEntry[] }>(
              () => task["manual-flight"].$get({ param }),
              (b) => setManualFlights(b.manual_flights ?? [])
            ),
        ]);
      } catch {
        // Non-critical — the scored table still renders from `score`.
      }
    },
    [compId, taskId]
  );

  // Roster / status / track / manual — client-only, after hydration.
  useEffect(() => {
    if (mounted) void fetchAux();
  }, [mounted, fetchAux, refresh]);

  /** After a mutation: mark scores stale locally (grey the columns), then
   * refetch the lists the action changed and the score, for its stale flag
   * and the ETag ScoreFreshness polls with. No silent resettle —
   * ScoreFreshness surfaces the Reload when the rescore lands.
   *
   * `changed` names the lists the action wrote. None of the actions here
   * changes the roster, so it is not refetched unless named. */
  const afterMutation = useCallback((changed: readonly AuxList[] = MUTABLE_AUX) => {
    setLocalDirty(true);
    void fetchAux(changed);
    if (!usesPublished) setOwnRefetch((n) => n + 1);
    onMutated?.();
    // onMutated is a stable parent callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchAux, usesPublished]);

  const { state: scoreState, score, etag } = published ?? own;

  // A fresh score — from the page, or fetched here — means the rescore we
  // were waiting on landed, and ends the optimistic staleness.
  const fresh = score != null && !score.stale;
  useEffect(() => {
    if (fresh) setLocalDirty(false);
  }, [fresh, score]);

  const lists = { roster: mounted ? roster : [], statuses, tracks, manualFlights };

  if (scoreState !== "ok" || !score) {
    return {
      state: scoreState === "ok" ? ("unavailable" as const) : scoreState,
      score: null,
      etag,
      greyed: false,
      classes:
        scoreState === "not-scored"
          ? buildClassRows(
              { class_scores: pilotClasses.map((c) => ({ pilot_class: c, pilots: [] })) },
              lists
            )
          : ([] as ClassRows[]),
      statuses,
      afterMutation,
    };
  }

  const greyed = score.stale || localDirty;

  const classes = buildClassRows(score, lists);

  return { state: "ok" as const, score, etag, greyed, classes, statuses, afterMutation };
}

/** The pilot's outcome on the task, and the evidence behind a landing. */
export function OutcomeBadge({ outcome, evidence }: { outcome: Outcome; evidence: RowPilot["evidence"] }) {
  const tone: Record<Outcome, string> = {
    landed: "bg-primary/10 text-link",
    present: "bg-muted text-muted-foreground",
    dnf: "bg-warning/15 text-caution",
    absent: "bg-destructive/10 text-danger",
  };
  return (
    <span className="inline-flex items-center gap-2">
      {/* The column header it used to sit under, for a screen reader. */}
      <span className="sr-only">Outcome</span>
      <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${tone[outcome]}`}>
        {OUTCOME_LABEL[outcome]}
      </span>
      {outcome === "landed" && evidence ? (
        <span className="text-xs text-muted-foreground">
          {evidence === "manual" ? "Manual flight" : "Track"}
        </span>
      ) : null}
    </span>
  );
}

/**
 * One pilot's facts, the same two lines on the list and on their page: rank,
 * name and points; then outcome, evidence and distance. A pilot with no score
 * yet has no rank, distance or points to show, so the lines say nothing about
 * them, and print no dashes.
 */
export function PilotFacts({
  row,
  isOpenDistance,
  greyed,
}: {
  row: RowPilot;
  isOpenDistance: boolean;
  /** The score is being recomputed: its figures are greyed. */
  greyed: boolean;
}) {
  const units = useUnits();
  const figure = cn("tabular-nums", greyed && "opacity-40");
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-baseline gap-3">
        {row.score ? (
          <span className={cn(figure, "shrink-0 text-muted-foreground")} aria-busy={greyed || undefined}>
            #{row.score.rank}
          </span>
        ) : null}
        {/* Wraps, never cut short: a name is how the organiser finds the row. */}
        <span className="min-w-0 flex-1 break-words font-medium">{row.name}</span>
        {!isOpenDistance && row.score ? (
          <span className={cn(figure, "shrink-0 font-medium")} aria-busy={greyed || undefined}>
            <span className="sr-only">Points </span>
            {formatRankedScore(row.score.total_score, "gap")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <OutcomeBadge outcome={row.outcome} evidence={row.evidence} />
        {row.score ? (
          <span className={cn(figure, "text-muted-foreground")} aria-busy={greyed || undefined}>
            <span className="sr-only">Distance </span>
            {formatDistance(row.score.flown_distance, { decimals: 1, prefs: units }).withUnit}
          </span>
        ) : null}
      </div>
    </div>
  );
}
