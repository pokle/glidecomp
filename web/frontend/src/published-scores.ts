// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Asking for a task's published scores.
 *
 * Every page that shows a competition's ranks or points reads the score
 * endpoint, the one the scores page reads, and never scores the field again
 * for itself: a second scorer disagrees with the first on penalties, classes,
 * a task's own parameters, manual flights and withheld tracks. The replay and
 * the analysis page's whole-field view both ask through here.
 *
 * The three outcomes are kept apart on purpose. A failure to ask is not an
 * answer: a caller that must tell "this task has no scores" from "the scores
 * could not be fetched" reads `status`, and only a caller that shows the same
 * thing either way may fold them together.
 */

export type ScoreFetch =
  /** The endpoint answered with a body. It is not yet read or checked. */
  | { status: 'ok'; body: unknown }
  /** A 4xx: an answer. No such task, or a task with no route to score. */
  | { status: 'none' }
  /** Every try was dropped or answered 5xx. Nothing is known. */
  | { status: 'failed' };

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;

/**
 * Fetch a task's score body. `comp` is the id as the page's URL carries it,
 * share key included, so a hidden competition answers its link holder.
 *
 * A dropped request or a 5xx is retried. A 4xx is an answer and ends it.
 */
export async function fetchScoreBody(
  comp: string,
  task: string,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
  delayMs: number = RETRY_DELAY_MS,
): Promise<ScoreFetch> {
  const url = `/api/comp/${encodeURIComponent(comp)}/task/${encodeURIComponent(task)}/score`;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delayMs * attempt));
    try {
      const res = await fetcher(url, { credentials: 'include' });
      if (res.ok) return { status: 'ok', body: await res.json() };
      if (res.status < 500) return { status: 'none' };
    } catch {
      // dropped request, or a body that did not parse: ask again
    }
  }
  return { status: 'failed' };
}
