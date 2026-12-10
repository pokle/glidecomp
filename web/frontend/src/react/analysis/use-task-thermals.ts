/**
 * The selected class's thermal shapes, for the pages that draw them: the
 * Thermals section and the thermal map.
 *
 * The shapes were three quarters of the task analysis report, and only these
 * pages (and the 3D replay) draw them, so they are served from their own
 * route, `…/analysis/thermals`. The report itself still comes from
 * use-task-report.ts; this hook adds the shapes for the class it selected,
 * and follows the same rules: the SSR seed for the first render, a retried
 * fetch, and a poll while the stored report is still pending.
 *
 * A report body that carries its shapes inline (no `thermals.shapeCount`)
 * is used as it is, with no request. That body is one stored or served
 * before the routes were split: the stale-first store keeps serving old
 * bodies, and the Worker and Pages do not deploy at the same instant.
 *
 * SSR-safe: no browser globals at module scope, and the first render is
 * seeded from useInitialData so the server and the client agree.
 */
import { useEffect, useMemo, useState } from "react";
import { fetchWithRetry } from "../comp/types";
import { useInitialData } from "../lib/initial-data";
import { usePollWhile } from "../lib/use-poll-while";
import type { TaskAnalysisLoaderData } from "../loaders";
import type { TaskReportBundle } from "./use-task-report";
import type { FieldThermalsSummary, TaskThermalsData } from "./types";

export type TaskThermalsStatus = "loading" | "ready" | "error";

export interface TaskThermals {
  status: TaskThermalsStatus;
  /** The selected class's shapes once `ready`; null while loading, on an
   *  error, and when the class has no thermals at all. */
  thermals: FieldThermalsSummary | null;
}

/** The thermals route for a task, beside the report's own. */
export function thermalsUrl(compId: string, taskId: string): string {
  return `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/analysis/thermals`;
}

export function useTaskThermals(bundle: TaskReportBundle): TaskThermals {
  const { compId, taskId, data, active, selectedClass } = bundle;
  const initial = useInitialData<TaskAnalysisLoaderData>();
  const [served, setServed] = useState<TaskThermalsData | null>(
    initial?.thermals ?? null
  );
  const [failed, setFailed] = useState(false);
  const [refetchTick, setRefetchTick] = useState(0);

  const inline = active?.report.thermals;
  // Shapes are fetched only when the report says they are served apart and
  // there is at least one. Everything else is answered from the report.
  const needsFetch = inline?.shapeCount !== undefined && inline.shapeCount > 0;
  // Which stored report the report body is. When it changes (the pending
  // poll landed, or the page moved to another task) the shapes are asked
  // for again, so they never describe a different report.
  const reportKey = `${compId}§${taskId}§${data?.computed_at ?? ""}`;
  const seededKey = initial?.thermals
    ? `${compId}§${taskId}§${initial.analysis.computed_at ?? ""}`
    : null;

  useEffect(() => {
    if (!needsFetch || !compId || !taskId) return;
    // Seeded by SSR for this very report: no request on mount.
    if (refetchTick === 0 && seededKey === reportKey && served) return;
    let cancelled = false;
    (async () => {
      setFailed(false);
      try {
        const res = await fetchWithRetry(() =>
          fetch(thermalsUrl(compId, taskId), { credentials: "include" })
        );
        if (cancelled) return;
        if (!res.ok) {
          setFailed(true);
          return;
        }
        const body = (await res.json()) as TaskThermalsData;
        if (!cancelled) setServed(body);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `served` is read only to skip the SSR-seeded first fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsFetch, compId, taskId, reportKey, refetchTick]);

  // The report and the shapes are one stored row, so the shapes are pending
  // only when the report was: a recompute that landed between the two
  // requests. Poll as the report does, and stop as it does.
  const pending = needsFetch && served?.pending === true;
  usePollWhile(pending, () => setRefetchTick((t) => t + 1), refetchTick);

  return useMemo((): TaskThermals => {
    if (!active) return { status: "loading", thermals: null };
    if (!inline) return { status: "ready", thermals: null };
    if (inline.shapeCount === undefined) return { status: "ready", thermals: inline };
    if (inline.shapeCount === 0) return { status: "ready", thermals: { ...inline, shapes: [] } };
    if (failed) return { status: "error", thermals: null };
    if (!served || served.pending) return { status: "loading", thermals: null };
    const cls = served.classes.find((c) => c.pilot_class === selectedClass);
    return { status: "ready", thermals: cls?.thermals ?? null };
  }, [active, inline, served, failed, selectedClass]);
}
