/**
 * Every pilot's tracklog for the task page's open-distance diagram, fetched
 * in the browser once the page has hydrated.
 *
 * The tracks are decoration over data the page already shows: the server's
 * HTML draws each flight's straight scored line, and the scores table under
 * the diagram holds the exact figures. So the bundle stays out of the SSR
 * loader (it can run to megabytes), and every way this can fail leaves the
 * straight lines in place:
 *
 * - a dropped request or a 5xx is retried (fetchWithRetry), then given up;
 * - a 404 is the API's answer that the task has no track to draw (none
 *   uploaded, or every one withheld), so there are no tracks;
 * - any other answer, or a bundle that will not decode, is no tracks.
 *
 * The bundle comes from the same route the 3D replay and the results record
 * read (`GET /api/comp/:id/task/:id/3dvis`), which holds exactly the tracks
 * the scorer reads and gates a hidden comp like every read route. The caller
 * passes the comp id from compUrlId(), so a hidden comp's share key goes with
 * it.
 *
 * Client-only: the effect never runs on the server, and the state starts
 * null, so the first client render matches the server's markup.
 */
import { useEffect, useState } from "react";
import { fetchWithRetry } from "../lib/retry";
import { readTraces, traceToleranceMetres, type PilotTrace } from "./open-distance-traces";

export interface OpenDistanceTracesRequest {
  /** The comp's URL id, share key included (compUrlId). */
  compUrlId: string;
  taskId: string;
  /** False until the task has flights to draw; nothing is fetched before. */
  enabled: boolean;
  /**
   * Cylinder radius plus the furthest scored distance, metres: the drawing's
   * reach, which decides how finely the tracks are kept as they decode.
   */
  reachMetres: number;
  /**
   * Changes when the scores do (a re-score after an upload), so the tracks
   * are fetched again. The route's ETag makes a repeat a 304 when nothing
   * changed.
   */
  revision: string;
}

/** The tracks, or null while there are none to draw (yet, or at all). */
export function useOpenDistanceTraces({
  compUrlId,
  taskId,
  enabled,
  reachMetres,
  revision,
}: OpenDistanceTracesRequest): PilotTrace[] | null {
  const [traces, setTraces] = useState<PilotTrace[] | null>(null);
  useEffect(() => {
    if (!enabled || !compUrlId || !taskId || !(reachMetres > 0)) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const url = `/api/comp/${encodeURIComponent(compUrlId)}/task/${encodeURIComponent(taskId)}/3dvis`;
        const res = await fetchWithRetry(() => fetch(url, { signal: abort.signal }), {
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        if (!res.ok) {
          // 404: no tracks. Anything else: the straight lines stay.
          if (res.status === 404) setTraces(null);
          return;
        }
        const decoded = await readTraces(await res.arrayBuffer(), traceToleranceMetres(reachMetres));
        if (!abort.signal.aborted) setTraces(decoded.length > 0 ? decoded : null);
      } catch {
        // Dropped after the retries, aborted, or undecodable: the straight
        // lines stay.
      }
    })();
    return () => abort.abort();
  }, [compUrlId, taskId, enabled, reachMetres, revision]);
  return enabled ? traces : null;
}
