/**
 * The landmarks of the task page's open-distance diagram: the comp's
 * waypoints, round the launch. An open-distance task has no route to draw,
 * so the diagram draws the country instead (OpenDistanceDiagram).
 *
 * Extra to the page: the diagram is complete without them, so a failed
 * fetch costs the landmarks and nothing else. The server's loader may have
 * sent them already (`initial`); they are fetched again only on a refresh.
 */
import { useEffect, useMemo, useState } from "react";
import type { WaypointFileRecord } from "@glidecomp/engine";
import { api } from "../../comp/api";
import { readJson } from "../lib/read-json";
import { fetchWithRetry } from "./types";
import {
  openDistanceWaypoints as toOpenDistanceWaypoints,
  type OpenDistanceWaypoint,
} from "./open-distance-diagram-layout";

export function useOpenDistanceLandmarks({
  openDistance,
  compId,
  refresh,
  initial,
}: {
  /** The task is open distance: nothing is fetched otherwise. */
  openDistance: boolean;
  /** As the URL carries it (share key and all). */
  compId: string | undefined;
  /** Bumped to fetch again. */
  refresh: number;
  /** The SSR loader's waypoints; stable for the life of the URL. */
  initial: WaypointFileRecord[] | undefined;
}): OpenDistanceWaypoint[] {
  const [landmarks, setLandmarks] = useState<WaypointFileRecord[] | null>(initial ?? null);
  useEffect(() => {
    if (!openDistance || !compId) return;
    if (initial && refresh === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"].waypoints.$get({ param: { comp_id: compId } })
        );
        if (cancelled || !res.ok) return;
        const body = await readJson<{ waypoints: WaypointFileRecord[] }>(res);
        if (!cancelled) setLandmarks(body.waypoints);
      } catch {
        // No landmarks; the launch and the rings still draw.
      }
    })();
    return () => {
      cancelled = true;
    };
    // `initial` is stable for the life of the SSR'd URL.
  }, [openDistance, compId, refresh]);
  // Built by the layout module, which the results record shares, so the
  // paper copy draws the same landmarks as this page.
  return useMemo(() => toOpenDistanceWaypoints(landmarks ?? []), [landmarks]);
}
