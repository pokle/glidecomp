/**
 * Poll while something is still being computed, and give up eventually.
 *
 * The task-analysis pages both promise "this page refreshes itself" while a
 * cold analysis computes in the background — the cold path never computes on
 * the request, so the first reader gets `pending` and has to be told when the
 * real answer lands. The ScoreFreshness ETag poll cannot cover it: a pending
 * response has no stored body to validate against.
 *
 * Both pages had their own copy of this effect, identical down to the
 * constants and differing only in the name of the predicate — and both copies
 * carried the same bug. `startedAt` and `delay` were locals of the effect, and
 * the effect listed the refetch counter in its deps, so every tick tore it down
 * and rebuilt it with the clock back at zero. The backoff never grew past its
 * first step and the deadline never arrived: an analysis that stayed pending
 * was polled every three seconds for as long as the page was open. Both now
 * live in refs that survive the re-run, so the documented behaviour is the
 * actual behaviour.
 *
 * Three behaviours are worth keeping in one place:
 *
 *   - **It backs off.** 3s, then ×1.5 up to 10s. A fixed short interval would
 *     hammer an endpoint that is expensive precisely when it is pending.
 *   - **It stops.** After ~2 minutes it simply stops asking. The pending banner
 *     stays up and a manual reload picks up whatever is newest; a poll that ran
 *     forever would keep a backgrounded tab talking to the API all day.
 *   - **It waits for a visible tab.** A hidden tab reschedules instead of
 *     fetching, so a comp left open in a background tab costs nothing.
 */
import { useEffect, useRef } from "react";

/** First wait before re-asking. */
const INITIAL_DELAY_MS = 3_000;
/** The wait never grows past this. */
const MAX_DELAY_MS = 10_000;
/** Multiplier applied after each scheduled wait. */
const BACKOFF = 1.5;
/** Total time to keep asking before leaving it to a manual reload. */
const GIVE_UP_AFTER_MS = 120_000;

export interface PollWhileOptions {
  /** First wait before re-asking. Defaults to 3s. */
  initialDelayMs?: number;
  /** The wait never grows past this. Defaults to 10s. */
  maxDelayMs?: number;
  /** Multiplier applied after each scheduled wait. Defaults to 1.5. */
  backoff?: number;
  /** Total time to keep asking before leaving it to a manual reload. Defaults to 120s. */
  giveUpAfterMs?: number;
  /** Optional cap on the number of ticks in one active poll episode. */
  maxAttempts?: number;
  /**
   * What the tab coming back into view does. Defaults to false: nothing.
   *   - `true`: tick at once, whatever is left of the wait.
   *   - `"when-due"`: tick only if the wait ran out while the tab was hidden,
   *     so a hidden tab spends one tick at most and a quick look away spends
   *     none. For a poll with `maxAttempts`.
   */
  resumeOnVisible?: boolean | "when-due";
  /** What is being polled for. A new value starts over, with the full budget. */
  episodeKey?: unknown;
}

/**
 * While `active`, call `tick` on a backing-off schedule.
 *
 * `tick` is expected to cause a refetch, which is what ends the poll — so pass
 * the same value the caller bumps (its refetch counter) as `restartKey`, so a
 * landed response restarts the schedule rather than leaving the old timer to
 * fire against stale state.
 */
export function usePollWhile(
  active: boolean,
  tick: () => void,
  restartKey: unknown,
  options?: PollWhileOptions
): void {
  const initialDelayMs = options?.initialDelayMs ?? INITIAL_DELAY_MS;
  const maxDelayMs = options?.maxDelayMs ?? MAX_DELAY_MS;
  const backoff = options?.backoff ?? BACKOFF;
  const giveUpAfterMs = options?.giveUpAfterMs ?? GIVE_UP_AFTER_MS;
  const maxAttempts = options?.maxAttempts;
  const resumeOnVisible = options?.resumeOnVisible ?? false;
  const episodeKey = options?.episodeKey;

  // These outlive the effect on purpose. `restartKey` changing re-runs the
  // effect on every landed response, so anything held as an effect-local is
  // reset by the very thing whose repetition it is meant to be limiting.
  const startedAt = useRef<number | null>(null);
  const delay = useRef(initialDelayMs);
  const attempts = useRef(0);
  const episode = useRef(episodeKey);

  // Read through a ref so a fresh closure each render doesn't have to restart
  // the schedule to be seen.
  const tickRef = useRef(tick);
  tickRef.current = tick;

  useEffect(() => {
    if (!active) {
      // Not pending any more — the next poll is a new one and starts over.
      startedAt.current = null;
      delay.current = initialDelayMs;
      attempts.current = 0;
      return;
    }
    if (startedAt.current === null || episode.current !== episodeKey) {
      episode.current = episodeKey;
      startedAt.current = Date.now();
      delay.current = initialDelayMs;
      attempts.current = 0;
    }
    const began = startedAt.current;

    const withinBudget = () =>
      Date.now() - began <= giveUpAfterMs &&
      (maxAttempts === undefined || attempts.current < maxAttempts);

    const fire = () => {
      if (!withinBudget()) return;
      attempts.current += 1;
      tickRef.current();
    };

    let timer: number | undefined;
    // "when-due" only: the wait ran out while the tab was hidden.
    let due = false;
    const schedule = () => {
      if (!withinBudget()) return;
      timer = window.setTimeout(() => {
        if (!document.hidden) fire();
        else if (resumeOnVisible === "when-due") due = true;
        else schedule();
      }, delay.current);
      delay.current = Math.min(delay.current * backoff, maxDelayMs);
    };

    const onVisibility = () => {
      if (resumeOnVisible === "when-due") {
        if (document.hidden || !due) return;
        due = false;
        fire();
        return;
      }
      window.clearTimeout(timer);
      if (!document.hidden) fire();
    };

    if (resumeOnVisible) {
      document.addEventListener("visibilitychange", onVisibility);
      if (!document.hidden || resumeOnVisible === "when-due") schedule();
    } else {
      schedule();
    }

    return () => {
      window.clearTimeout(timer);
      if (resumeOnVisible) {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [
    active,
    restartKey,
    initialDelayMs,
    maxDelayMs,
    backoff,
    giveUpAfterMs,
    maxAttempts,
    resumeOnVisible,
    episodeKey,
  ]);
}
