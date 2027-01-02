/**
 * The flights of a task that is not scored, having no route or having been
 * cancelled (comp/cancelled-words.ts): who has sent a track, each a row that
 * opens that flight on the analysis page. It stands where the scores would,
 * because nothing on the task is scored. A practice day is the usual one with
 * no route (comp/PracticeDay.tsx); an ordinary task has these until its
 * route is set.
 *
 * Fetched in the browser: the server says how many tracks there are
 * (`track_count`), and the list is public (GET …/igc).
 */
import { useEffect, useState } from "react";
import { NavRow } from "@/react/rac/nav-list";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { taskTracksMapPath } from "../lib/slug";
import { ScoreList } from "./score-rows";
import { fetchWithRetry, type TrackInfo } from "./types";

type State = { kind: "loading" } | { kind: "failed" } | { kind: "ok"; tracks: TrackInfo[] };

export function TaskFlights({
  compId,
  compUrlId,
  taskId,
  refresh,
  showClasses,
}: {
  compId: string;
  /** As it goes in URLs: a hidden comp's share key rides along. */
  compUrlId: string;
  taskId: string;
  /** Bumped when a track was added or removed on this page. */
  refresh: number;
  /** The task has more than one class: each row says which. */
  showClasses: boolean;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"].task[":task_id"].igc.$get({
            param: { comp_id: compId, task_id: taskId },
          })
        );
        const body = res.ok ? ((await res.json()) as { tracks: TrackInfo[] }) : null;
        if (cancelled) return;
        setState(body ? { kind: "ok", tracks: flightsOf(body.tracks) } : { kind: "failed" });
      } catch {
        if (!cancelled) setState({ kind: "failed" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, refresh]);

  if (state.kind === "loading") return <Loading className="mt-2">Loading flights…</Loading>;
  if (state.kind === "failed") {
    return <p className="mt-2 text-muted-foreground">The flights could not be loaded. Reload to try again.</p>;
  }
  if (state.tracks.length === 0) return <p className="mt-2 text-muted-foreground">No tracks yet.</p>;
  return (
    <ScoreList label="Flights" className="mt-3">
      {state.tracks.map((t) => (
        <NavRow
          key={t.comp_pilot_id}
          to={taskTracksMapPath(compUrlId, taskId, t.comp_pilot_id)}
          label={t.pilot_name}
          description={showClasses ? t.pilot_class : undefined}
        />
      ))}
    </ScoreList>
  );
}

/** The tracks that count for their pilot, by name: with no scores there is no
 * other order. One the pilot was marked Did Not Fly over is left out. */
export function flightsOf(tracks: readonly TrackInfo[]): TrackInfo[] {
  return tracks
    .filter((t) => t.active)
    .sort((a, b) => a.pilot_name.localeCompare(b.pilot_name, "en"));
}
