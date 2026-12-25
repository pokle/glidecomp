/**
 * The other pilot's flight, for the report card's comparison: where they
 * reached each turnpoint, and both pilots' climbs.
 *
 * Both are already stored. The turnpoints are the same per-pilot analysis
 * the other pilot's own report card is drawn from, and the climbs are part
 * of the task analysis. No second tracklog is downloaded, and nothing here
 * asks the server to compute a score.
 */
import { useEffect, useState } from "react";
import {
  reviveTurnpointSequenceResult,
  type PilotClimb,
  type TurnpointSequenceResult,
} from "@glidecomp/engine";
import { fetchWithRetry, type PilotAnalysisData } from "../comp/types";
import { usePollWhile } from "../lib/use-poll-while";

/** One pilot's climbs, as `GET …/analysis/climbs` serves them. */
export interface PilotClimbsRow {
  comp_pilot_id: string;
  start_ms: number;
  /** Null when the instrument records too seldom to show them. */
  climbs: PilotClimb[] | null;
  fix_interval_seconds: number | null;
}

interface ClimbsData {
  pending?: boolean;
  stale?: boolean;
  /** Set when the analysis cannot be made for this task. */
  error?: string | null;
  classes: Array<{
    pilot_class: string;
    /** Null in an analysis stored before climbs were kept. */
    pilots: PilotClimbsRow[] | null;
  }>;
}

export type Fetched<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; value: T };

function taskUrl(compId: string, taskId: string): string {
  return `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}`;
}

/** Null `value`: they flew without a tracklog. */
export function useRivalFlight(
  compId: string,
  taskId: string,
  rivalId: string,
): Fetched<TurnpointSequenceResult | null> {
  const [state, setState] = useState<Fetched<TurnpointSequenceResult | null>>({
    status: "loading",
  });
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      try {
        const res = await fetchWithRetry(() =>
          fetch(`${taskUrl(compId, taskId)}/pilot/${encodeURIComponent(rivalId)}/analysis`, {
            credentials: "include",
          }),
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as PilotAnalysisData;
        const value = body.turnpoint_result
          ? reviveTurnpointSequenceResult(body.turnpoint_result)
          : null;
        if (!cancelled) setState({ status: "ready", value });
      } catch {
        if (!cancelled) setState({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, rivalId]);
  return state;
}

/** The class's climbs by pilot. Null `value`: this task has none stored and
 * will not have. */
export function useTaskClimbs(
  compId: string,
  taskId: string,
  pilotClass: string,
): Fetched<PilotClimbsRow[] | null> {
  const [data, setData] = useState<ClimbsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithRetry(() =>
          fetch(`${taskUrl(compId, taskId)}/analysis/climbs`, { credentials: "include" }),
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as ClimbsData;
        if (!cancelled) setData(body);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, tick]);

  const rows = data?.classes.find((c) => c.pilot_class === pilotClass)?.pilots ?? null;
  // Not analysed yet, or analysed before climbs were kept: the read has asked
  // for a fresh analysis, and it is on its way.
  const waiting =
    data !== null && !data.error && (data.pending === true || (data.stale === true && !rows));
  usePollWhile(waiting && !failed, () => setTick((t) => t + 1), tick);

  if (failed) return { status: "error" };
  if (!data || waiting) return { status: "loading" };
  return { status: "ready", value: rows };
}
