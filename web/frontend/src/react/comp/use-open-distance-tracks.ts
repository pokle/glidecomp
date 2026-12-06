/**
 * Every pilot's tracklog for the task page's open-distance diagram, fetched
 * in the browser once the page has hydrated.
 *
 * The tracks are decoration over data the page already shows: the server's
 * HTML draws each flight's straight scored line, and the scores table under
 * the diagram holds the exact figures. So they stay out of the SSR loader,
 * and every way this can fail leaves the straight lines in place:
 *
 * - a dropped request or a 5xx is retried (fetchWithRetry), then given up;
 * - a 404 is the API's answer that the task has no track to draw (none
 *   uploaded, or every one withheld), so there are no tracks;
 * - any other answer, or a body that will not read, is no tracks.
 *
 * The tracks come thinned from competition-api
 * (`GET /api/comp/:id/task/:id/diagram-tracks`, engine `diagramTracks()`):
 * the 3D replay bundle the replay and the results record read, cut down on
 * the server to what a screen can show, so a phone downloads tens of
 * kilobytes and decodes nothing. The route gates a hidden comp like every
 * read route; the caller passes the comp id from compUrlId(), so a hidden
 * comp's share key goes with it.
 *
 * Client-only: the effect never runs on the server, and the state starts
 * null, so the first client render matches the server's markup.
 */
import { useEffect, useState } from "react";
import { diagramTrackMetres } from "@glidecomp/engine";
import { fetchWithRetry } from "../lib/retry";
import type { OpenDistanceTrack } from "./open-distance-diagram-layout";

export interface OpenDistanceTracksRequest {
  /** The comp's URL id, share key included (compUrlId). */
  compUrlId: string;
  taskId: string;
  /** False until the task has flights to draw; nothing is fetched before. */
  enabled: boolean;
  /**
   * Changes when the scores do (a re-score after an upload), so the tracks
   * are fetched again. The route's ETag makes a repeat a 304 when nothing
   * changed.
   */
  revision: string;
}

/** The route's answer (competition-api routes/visualization.ts). */
interface DiagramTracksBody {
  grid_m: number;
  tracks: Array<{ id: string; steps: number[] }>;
}

/** The tracks, or null while there are none to draw (yet, or at all). */
export function useOpenDistanceTracks({
  compUrlId,
  taskId,
  enabled,
  revision,
}: OpenDistanceTracksRequest): OpenDistanceTrack[] | null {
  const [tracks, setTracks] = useState<OpenDistanceTrack[] | null>(null);
  useEffect(() => {
    if (!enabled || !compUrlId || !taskId) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const url = `/api/comp/${encodeURIComponent(compUrlId)}/task/${encodeURIComponent(taskId)}/diagram-tracks`;
        const res = await fetchWithRetry(() => fetch(url, { signal: abort.signal }), {
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        if (!res.ok) {
          // 404: no tracks. Anything else: the straight lines stay.
          if (res.status === 404) setTracks(null);
          return;
        }
        const body = (await res.json()) as DiagramTracksBody;
        if (abort.signal.aborted || !(body.grid_m > 0)) return;
        const decoded = body.tracks.map((t) => ({ id: t.id, metres: diagramTrackMetres(t.steps, body.grid_m) }));
        setTracks(decoded.length > 0 ? decoded : null);
      } catch {
        // Dropped after the retries, aborted, or unreadable: the straight
        // lines stay.
      }
    })();
    return () => abort.abort();
  }, [compUrlId, taskId, enabled, revision]);
  return enabled ? tracks : null;
}
