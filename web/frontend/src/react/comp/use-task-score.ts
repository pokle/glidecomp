/**
 * One task's score, as every surface that shows it loads it: the task page
 * (its public podium and the organisers' list under it, from one fetch), the
 * page for one pilot on one task, and the comp's "Scores by task" tab.
 *
 * Each had written the fetch out by hand, and each copy had the same two
 * faults:
 *
 *   - **A blip was the answer.** A bare fetch that met one 5xx or one dropped
 *     request said "Scores not available", and nothing asked again
 *     (CLAUDE.md, "A failure to ask is not an answer"). The fetch now goes
 *     through `fetchWithRetry`; a 4xx is still an answer.
 *   - **A late answer for another task.** react-router keeps the task page
 *     mounted when only the task in the path changes, and an answer for the
 *     task before could land after the one for the task now. An answer is
 *     kept only for the task it was asked about, and one for a task the page
 *     has moved on from reads as still loading.
 *
 * The ETag goes with the score, for ScoreFreshness to poll with.
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../../comp/api";
import { fetchWithRetry, type TaskScoreData } from "./types";

/**
 * The task's score with how its fetch went. "not-scored" is the 422 a task
 * with no route, or a cancelled one, answers with; "unavailable" is any other
 * refusal, or no answer after the retries.
 */
export interface PublishedScore {
  state: "loading" | "not-scored" | "unavailable" | "ok";
  score: TaskScoreData | null;
  etag: string | null;
}

const LOADING: PublishedScore = { state: "loading", score: null, etag: null };

/** As much of a response as the score is read from. */
interface ScoreResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers: { get(name: string): string | null };
}

/** Fetch a task's score through fetchWithRetry, and say how it went. */
export async function loadTaskScore(
  fetcher: () => Promise<ScoreResponse>
): Promise<PublishedScore> {
  try {
    const res = await fetchWithRetry(fetcher);
    if (res.status === 422) return { state: "not-scored", score: null, etag: null };
    if (!res.ok) return { state: "unavailable", score: null, etag: null };
    const score = (await res.json()) as TaskScoreData;
    return { state: "ok", score, etag: res.headers.get("ETag") };
  } catch {
    return { state: "unavailable", score: null, etag: null };
  }
}

export function useTaskScore({
  compId,
  taskId,
  refresh = 0,
  seed = null,
  enabled = true,
}: {
  compId: string;
  taskId: string;
  /** Bumped to fetch again (a route edit, an organiser's change). */
  refresh?: number;
  /** The SSR loader's score for this task, for the first render. */
  seed?: TaskScoreData | null;
  /** False for a caller handed the score by its page: it fetches nothing. */
  enabled?: boolean;
}): PublishedScore {
  const key = `${compId}\u0000${taskId}`;
  const [got, setGot] = useState<{ key: string; published: PublishedScore } | null>(() =>
    seed ? { key, published: { state: "ok", score: seed, etag: null } } : null
  );
  // The seed answers the first load and only the first: a refresh fetches.
  const seeded = useRef(seed != null);

  useEffect(() => {
    if (!enabled || !compId || !taskId) return;
    if (seeded.current) {
      seeded.current = false;
      return;
    }
    let cancelled = false;
    void loadTaskScore(() =>
      api.api.comp[":comp_id"].task[":task_id"].score.$get({
        param: { comp_id: compId, task_id: taskId },
      })
    ).then((published) => {
      if (!cancelled) setGot({ key, published });
    });
    return () => {
      cancelled = true;
    };
    // `key` is compId and taskId together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, taskId, refresh, enabled]);

  return got?.key === key ? got.published : LOADING;
}

/** The task has scored tracks: the 3D replay has something to show. */
export function hasScoredPilots(published: PublishedScore): boolean {
  return published.score?.class_scores.some((c) => c.pilots.length > 0) ?? false;
}
