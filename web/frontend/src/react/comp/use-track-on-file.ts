/**
 * One pilot's track on one task, for the pages under the organiser's page for
 * the pilot: their penalty, and moving the track to another day. The track
 * may be one that no longer counts (`active: false`).
 *
 * A dropped request is not "no track" (#481), so it goes through
 * fetchWithRetry and a failure says so.
 */
import { useEffect, useState } from "react";
import { api } from "../../comp/api";
import { fetchWithRetry, type TrackInfo } from "./types";

export function useTrackOnFile({
  compId,
  taskId,
  compPilotId,
}: {
  compId: string;
  taskId: string;
  compPilotId: string;
}): { track: TrackInfo | null; state: "loading" | "ok" | "error" } {
  const [track, setTrack] = useState<TrackInfo | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  useEffect(() => {
    if (!compId || !taskId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"].task[":task_id"].igc.$get({
            param: { comp_id: compId, task_id: taskId },
          })
        );
        if (cancelled) return;
        if (!res.ok) {
          setState("error");
          return;
        }
        const { tracks } = await res.json();
        if (cancelled) return;
        setTrack(tracks.find((t) => t.comp_pilot_id === compPilotId) ?? null);
        setState("ok");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, compPilotId]);
  return { track, state };
}
