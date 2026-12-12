/**
 * The competition (and task) an analysis page is about: their names for the
 * headings and the bar, the comp's zone for every time shown, and whether
 * the reader administers it.
 *
 * The task analysis, the similarity page and the comp analysis each fetched
 * these with a bare `$get` and a `catch` that called them cosmetic. They are
 * not all cosmetic: `comp.timezone` sets every time on the task analysis, so
 * one blip showed the day in UTC. The fetches now go through
 * `fetchWithRetry` (CLAUDE.md, "A failure to ask is not an answer"); after
 * the retries the page still renders without them, as before.
 *
 * The analysis routes answer with their own status (a hidden comp's 401, the
 * 422 for a task that cannot be analysed), so the pages keep their own loader
 * for the analysis itself; this is only what sits around it.
 */
import { useEffect, useState } from "react";
import { api } from "../../comp/api";
import { fetchWithRetry, type CompDetailData, type TaskDetailData } from "../comp/types";

export interface CompTaskMeta {
  comp: CompDetailData | null;
  task: TaskDetailData | null;
}

const NOTHING: CompTaskMeta = { comp: null, task: null };

/** As much of a response as is read here. */
interface JsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** One resource through fetchWithRetry; null when it did not come. */
async function read<T>(fetcher: () => Promise<JsonResponse>): Promise<T | null> {
  try {
    const res = await fetchWithRetry(fetcher);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * Fetch the comp, and the task when there is one. The API client's types
 * stop at the route's declared shape, so the bodies are read as the
 * serialisers' types here, once.
 */
export async function loadCompTaskMeta(
  ask: { comp: () => Promise<JsonResponse>; task?: () => Promise<JsonResponse> }
): Promise<CompTaskMeta> {
  const [comp, task] = await Promise.all([
    read<CompDetailData>(ask.comp),
    ask.task ? read<TaskDetailData>(ask.task) : Promise.resolve(null),
  ]);
  return { comp, task };
}

/**
 * `seeded` is the SSR loader's copy for the URL the server rendered, which
 * spares the round trip. Answers are kept for the ids they were asked about:
 * one for the comp before never shows its zone under the comp now.
 */
export function useCompTaskMeta(
  compId: string | undefined,
  taskId: string | undefined,
  seeded: CompTaskMeta | null
): CompTaskMeta {
  const key = `${compId ?? ""}\u0000${taskId ?? ""}`;
  // The ids the seed answers in full: the URL the server rendered. A seed
  // the loader could not fill (it gives a comp that failed as null) is shown
  // and then asked for again.
  const [seedKey] = useState(() =>
    seeded?.comp && (!taskId || seeded.task) ? key : null
  );
  const [got, setGot] = useState<{ key: string; meta: CompTaskMeta } | null>(() =>
    seeded ? { key, meta: seeded } : null
  );

  useEffect(() => {
    if (!compId || key === seedKey) return;
    let cancelled = false;
    void loadCompTaskMeta({
      comp: () => api.api.comp[":comp_id"].$get({ param: { comp_id: compId } }),
      task: taskId
        ? () =>
            api.api.comp[":comp_id"].task[":task_id"].$get({
              param: { comp_id: compId, task_id: taskId },
            })
        : undefined,
    }).then((meta) => {
      if (!cancelled) setGot({ key, meta });
    });
    return () => {
      cancelled = true;
    };
    // `key` is compId and taskId together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return got?.key === key ? got.meta : NOTHING;
}
