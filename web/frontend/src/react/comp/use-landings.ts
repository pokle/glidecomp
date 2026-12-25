/**
 * Where each of a task's scored pilots landed: the end of their flight, or
 * the landing in their manual flight report. Fetched in the browser; the
 * scores are on the page without it.
 *
 * The manual flights are asked for only when a scored pilot has no track.
 * A pilot with neither has no landing, which is said beside the map and
 * never guessed from the distance.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchWithRetry } from "../lib/retry";
import type { ManualFlightEntry, PilotScoreEntry } from "./types";
import { useTaskTracks, type TaskTrack } from "./use-task-tracks";

export interface Landings {
  /** By comp pilot id, [lat, lon]. */
  places: Map<string, readonly [lat: number, lon: number]>;
  tracks: Map<string, TaskTrack["places"]>;
  /** Everything has been answered for, or has failed. */
  settled: boolean;
  failed: boolean;
  retry: () => void;
}

export function useLandings({
  compUrlId,
  taskId,
  takeoff,
  pilots,
}: {
  compUrlId: string;
  taskId: string;
  takeoff: { lat: number; lon: number } | null;
  /** The scored pilots, or null until the scores are in. */
  pilots: readonly PilotScoreEntry[] | null;
}): Landings {
  const flown = useTaskTracks({
    compUrlId,
    tasks: takeoff ? [{ id: taskId, takeoff }] : [],
    enabled: pilots !== null && takeoff !== null,
  });
  const tracks = useMemo(
    () => new Map((flown.tracks[taskId] ?? []).filter((t) => t.places.length > 0).map((t) => [t.id, t.places])),
    [flown.tracks, taskId]
  );

  const trackless = flown.settled && (pilots ?? []).some((p) => !tracks.has(p.comp_pilot_id));
  const [manual, setManual] = useState<ManualFlightEntry[] | null>(null);
  const [manualFailed, setManualFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!trackless) return;
    const abort = new AbortController();
    setManualFailed(false);
    void (async () => {
      try {
        const url = `/api/comp/${encodeURIComponent(compUrlId)}/task/${encodeURIComponent(taskId)}/manual-flight`;
        const res = await fetchWithRetry(() => fetch(url, { signal: abort.signal }), { signal: abort.signal });
        if (!res.ok) throw new Error(`manual-flight ${res.status}`);
        const body = (await res.json()) as { manual_flights: ManualFlightEntry[] };
        if (!abort.signal.aborted) setManual(body.manual_flights);
      } catch {
        if (!abort.signal.aborted) setManualFailed(true);
      }
    })();
    return () => abort.abort();
  }, [trackless, compUrlId, taskId, attempt]);

  const places = useMemo(() => {
    const found: Landings["places"] = new Map();
    for (const m of manual ?? []) found.set(m.comp_pilot_id, [m.landing_lat, m.landing_lon]);
    for (const [id, track] of tracks) found.set(id, track[track.length - 1]);
    return found;
  }, [manual, tracks]);

  const { retry: retryTracks, failed: tracksFailed } = flown;
  const retry = useCallback(() => {
    if (tracksFailed) retryTracks();
    setAttempt((n) => n + 1);
  }, [retryTracks, tracksFailed]);

  return {
    places,
    tracks,
    settled: flown.settled && (!trackless || manual !== null || manualFailed),
    failed: tracksFailed || manualFailed,
    retry,
  };
}
