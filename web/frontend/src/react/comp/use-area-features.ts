/**
 * A competition's hazards and areas of interest, for the waypoints page
 * (docs/area-features.md): the set the server holds, read once.
 *
 * Seeded from the SSR data where the page was server-rendered, and fetched
 * otherwise, through `fetchWithRetry`. A fetch that failed is `error`, never
 * an empty set: "there are no hazards here" is a statement a pilot acts on,
 * and a dropped request must not make it (#481).
 */
import { useEffect, useState } from "react";
import { api } from "../../comp/api";
import { useInitialData } from "../lib/initial-data";
import type { AreaFeaturesData, CompWaypointsLoaderData } from "../loaders";
import { fetchWithRetry } from "./types";

export type AreaFeaturesState =
  | { status: "loading" }
  | { status: "error" }
  | ({ status: "ready" } & AreaFeaturesData);

export function useAreaFeatures(compId: string): AreaFeaturesState {
  // Null on a client boot, on an SPA navigation, and where the server's own
  // fetch failed (`areaFeatures: null`): each of those asks here.
  const seed = useInitialData<CompWaypointsLoaderData>()?.areaFeatures ?? null;
  const [state, setState] = useState<AreaFeaturesState>(() =>
    seed ? { status: "ready", ...seed } : { status: "loading" }
  );

  useEffect(() => {
    if (seed || !compId) return;
    let cancelled = false;
    // A set already on screen stays until the new answer lands. The id in the
    // path changes without the competition changing (a hidden comp's URL
    // gains its share key as the page settles), and going back to "loading"
    // for that would unmount whatever is showing the set: the import page's
    // form, with what was typed in it.
    setState((was) => (was.status === "ready" ? was : { status: "loading" }));
    void (async () => {
      try {
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"]["area-features"].$get({ param: { comp_id: compId } })
        );
        if (cancelled) return;
        if (!res.ok) {
          // A hidden comp answers 404 here exactly when the page itself is
          // "not found", which the page says. Anything else did not answer.
          setState({ status: "error" });
          return;
        }
        const data = (await res.json()) as unknown as AreaFeaturesData;
        if (!cancelled) setState({ status: "ready", ...data });
      } catch {
        if (!cancelled) setState({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, seed]);

  return state;
}
