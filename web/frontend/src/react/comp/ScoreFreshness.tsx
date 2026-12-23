/**
 * Score freshness UI for the stale-first score store
 * (docs/score-caching-stale-first-plan.md): every scores surface shows when
 * its scores were computed, and says so plainly while a re-score is in
 * flight. When the response is stale this renders the "Hold tight" notice
 * and polls the same endpoint with `If-None-Match` — 304s while the
 * re-score runs (one D1 row read, no body, never triggers extra compute),
 * flipping to "Re-score finished [Reload]" when the ETag changes. No silent
 * data swap: rankings reordering under the reader is more disorienting
 * than an explicit reload.
 */
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Button } from "@/react/rac/button";
import { ProgressBar } from "@/react/rac/progress";
import { Timestamp } from "../components/Timestamp";
import { usePollWhile } from "../lib/use-poll-while";

/** Poll cadence: every ~4s backing off to ~15s, giving up after ~2 minutes
 * (the notice stays; the next manual reload picks up whatever is newest). */
const POLL_OPTIONS = {
  initialDelayMs: 4_000,
  maxDelayMs: 15_000,
  backoff: 1.6,
  giveUpAfterMs: 120_000,
  resumeOnVisible: true,
} as const;

type RescoreState = "idle" | "rescoring" | "landed";

/**
 * While `stale`, conditionally poll `url` with the stale body's ETag until
 * the re-score lands (a 200 means the stored state_key changed). Pauses
 * while the tab is hidden and resumes on return.
 */
function useRescorePoll(
  stale: boolean,
  etag: string | null,
  url: string | null
): RescoreState {
  const [state, setState] = useState<RescoreState>(stale ? "rescoring" : "idle");
  const [pollTick, setPollTick] = useState(0);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    setState(stale ? "rescoring" : "idle");
  }, [stale, etag, url]);

  const active = stale && state === "rescoring" && Boolean(etag && url);

  usePollWhile(
    active,
    () => {
      if (!etag || !url) return;
      const gen = generationRef.current;
      void (async () => {
        try {
          const res = await fetch(url, {
            headers: { "If-None-Match": etag },
            credentials: "include",
          });
          if (generationRef.current !== gen) return;
          if (res.ok) {
            // The served identity changed — the re-score landed. (The ETag
            // folds the staleness label in, so this fires even for a re-score
            // that reproduced identical scores.)
            setState("landed");
            return;
          }
          // 304: same stale body, still re-scoring. Anything else: keep trying.
        } catch {
          // Transient network error — keep polling.
        }
        if (generationRef.current === gen) {
          setPollTick((t) => t + 1);
        }
      })();
    },
    pollTick,
    // Another stale body is another re-score to wait for: its own two minutes,
    // and its own timer even if the last body's poll is still in flight.
    { ...POLL_OPTIONS, episodeKey: `${etag} ${url}` }
  );

  return state;
}

/**
 * Complete sentences per variant — NOT word-splicing. "Scores" is plural and
 * "analysis" is singular, so templating a noun into shared copy produced
 * "Analysis are being computed…"; live-region text is read aloud verbatim.
 */
const COPY = {
  scores: {
    computedPrefix: "Scores computed",
    pendingTitle: "Scores are being computed for the first time…",
    staleTitle: "Hold tight, scores are being re-scored…",
    staleBody:
      "Something changed (a track, a penalty or the task), so the scores below may shift slightly.",
    landedTitle: "Re-score finished",
    landedBody: "Updated scores are ready — reload to see them.",
  },
  analysis: {
    computedPrefix: "Analysis computed",
    pendingTitle: "The task analysis is pending…",
    staleTitle: "Hold tight, the analysis is being recomputed…",
    staleBody:
      "Something changed (a track, a penalty or the task), so the analysis below may shift slightly.",
    landedTitle: "Recompute finished",
    landedBody: "The updated analysis is ready — reload to see it.",
  },
} as const;

export function ScoreFreshness({
  computedAt,
  stale,
  timezone,
  etag = null,
  pollUrl = null,
  variant = "scores",
  pending = false,
}: {
  /** ISO compute timestamp; null (comp with no scored tasks) renders nothing,
   * unless `pending` — a first-ever compute has no timestamp yet. */
  computedAt: string | null;
  stale: boolean;
  /** Comp IANA zone; the timestamp defaults to it, else the viewer's local zone. */
  timezone: string | null;
  /** ETag of the (stale) body being shown — enables conditional polling. */
  etag?: string | null;
  /** Endpoint to poll for the re-score landing; usually the one that served the data. */
  pollUrl?: string | null;
  /** Which copy set to use. The analysis pages pass "analysis". */
  variant?: keyof typeof COPY;
  /** No previous result at all (the task-analysis cold path, which never
   * computes on the request). Shows "being computed for the first time"
   * rather than a stale-results warning about results that don't exist. */
  pending?: boolean;
}) {
  const copy = COPY[variant];
  const rescore = useRescorePoll(stale, etag, pollUrl);

  /* The visual half of "work is in flight". It is `aria-hidden` on purpose:
     these Alerts are already polite live regions carrying a complete sentence
     (see the COPY note above — the wording is deliberate), and an announced
     progressbar beside it would say the same thing a second time. The
     aria-label is only there to keep react-aria's "label your progressbar"
     dev warning quiet. */
  const busyBar = (
    <ProgressBar
      isIndeterminate
      aria-hidden
      aria-label={copy.pendingTitle}
      className="mt-3"
    />
  );

  if (pending) {
    return (
      <div className="mt-2">
        <Alert role="status" aria-live="polite">
          <AlertTitle>{copy.pendingTitle}</AlertTitle>
          <AlertDescription>
            {variant === "analysis"
              ? "Usually ready within a few minutes; this page updates itself. If not, reload in 10 minutes."
              : "Usually ready within a minute; this page updates itself."}
            {busyBar}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!computedAt) return null;

  return (
    <div className="mt-2 space-y-2">
      <p className="text-sm text-muted-foreground">
        {copy.computedPrefix}{" "}
        <Timestamp value={computedAt} compTimezone={timezone} />
      </p>
      {rescore === "rescoring" ? (
        <Alert role="status" aria-live="polite">
          <AlertTitle>{copy.staleTitle}</AlertTitle>
          <AlertDescription>
            {copy.staleBody}
            {busyBar}
          </AlertDescription>
        </Alert>
      ) : null}
      {rescore === "landed" ? (
        <Alert role="status" aria-live="polite">
          <AlertTitle>
            {copy.landedTitle}{" "}
            <Button
              size="sm"
              className="ml-2"
              onPress={() => window.location.reload()}
            >
              Reload
            </Button>
          </AlertTitle>
          <AlertDescription>{copy.landedBody}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
