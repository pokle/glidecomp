/**
 * The flights of several tasks for a map of them all, fetched in the browser
 * once the map is near the screen. A few at a time: the page is readable
 * without them, and ten at once would hold up whatever the reader asks for
 * next. Each task is handed over as it arrives.
 *
 * They come from `diagram-tracks?detail=overview` (competition-api
 * routes/visualization.ts): the flights alone, without the drives round them.
 * The browser asks each time whether the copy it holds is still right (a 304
 * when it is): the answer may be kept for minutes, and a map of a track that
 * was replaced must not stand beside the scores of the new one.
 * A 404 is the answer that a task has nothing to draw. Any other failure,
 * after the retries, is `failed`, and never taken for "no tracks".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { diagramTrackLatLon } from "@glidecomp/engine";
import { fetchWithRetry } from "../lib/retry";

export type TaskTrack = { id: string; places: Array<[lat: number, lon: number]> };

export interface TaskTracksState {
  /** By task id. A task is absent until it has arrived. */
  tracks: Record<string, TaskTrack[]>;
  /** Every task has been answered for, or has failed. */
  settled: boolean;
  failed: boolean;
  retry: () => void;
}

const AT_ONCE = 3;

export function useTaskTracks({
  compUrlId,
  tasks,
  enabled,
}: {
  compUrlId: string;
  /** `takeoff` is what the server wrote the points from. */
  tasks: Array<{ id: string; takeoff: { lat: number; lon: number } }>;
  enabled: boolean;
}): TaskTracksState {
  const [tracks, setTracks] = useState<Record<string, TaskTrack[]>>({});
  const [phase, setPhase] = useState<"waiting" | "done" | "failed">("waiting");
  const [attempt, setAttempt] = useState(0);
  // Asked for once each, so a retry asks only for what is missing.
  const have = useRef(new Set<string>());
  const wanted = useRef(tasks);
  wanted.current = tasks;
  const key = `${compUrlId} ${tasks.map((t) => t.id).join()}`;

  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const queue = wanted.current.filter((t) => !have.current.has(t.id));
    let failed = false;
    setPhase("waiting");
    const work = async () => {
      for (let task = queue.shift(); task; task = queue.shift()) {
        const { id, takeoff } = task;
        try {
          const url = `/api/comp/${encodeURIComponent(compUrlId)}/task/${encodeURIComponent(id)}/diagram-tracks?detail=overview`;
          const res = await fetchWithRetry(() => fetch(url, { signal: abort.signal, cache: "no-cache" }), { signal: abort.signal });
          if (!res.ok && res.status !== 404) throw new Error(`diagram-tracks ${res.status}`);
          const body = res.ok
            ? ((await res.json()) as { grid_m: number; tracks: Array<{ id: string; steps: number[] }> })
            : { grid_m: 1, tracks: [] };
          if (abort.signal.aborted) return;
          have.current.add(id);
          const arrived = body.tracks.map((t) => ({ id: t.id, places: diagramTrackLatLon(t.steps, body.grid_m, takeoff) }));
          setTracks((was) => ({ ...was, [id]: arrived }));
        } catch {
          if (abort.signal.aborted) return;
          failed = true;
        }
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, work)).then(() => {
      if (!abort.signal.aborted) setPhase(failed ? "failed" : "done");
    });
    return () => abort.abort();
  }, [key, compUrlId, enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { tracks, settled: phase !== "waiting", failed: phase === "failed", retry };
}
