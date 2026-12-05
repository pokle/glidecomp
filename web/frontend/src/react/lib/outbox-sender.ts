/**
 * Sends the tracks kept on this device, whichever page is open.
 *
 * A pilot who pressed Submit with no signal has their track kept
 * (src/outbox.ts) and then walks back to the car. The track must go without
 * their returning to /submit: so this runs once for the whole app, and tries
 * when the app opens, when the browser says a connection is back, when the
 * tab is looked at again, and on a timer for as long as something waits.
 *
 * There is no service-worker Background Sync here. A track goes only while
 * GlideComp is open, which is what the page tells the pilot when it keeps
 * one (docs/track-submission.md, "When there is no signal").
 *
 * What it says: a toast when a kept track has gone, and one that only points
 * at /submit when the server refused one — the reason is on that page, in the
 * flow, where a refusal belongs (docs/interaction-guide.md, 5.6). On /submit
 * itself it says nothing: the page shows the receipt, or the reason.
 */
import { useEffect } from "react";
import { flushOutbox, listOutbox, mayAutoSend, subscribeOutbox } from "../../outbox";
import { SUBMIT_STRINGS as S } from "../comp/submit-strings";
import { toast } from "./toast";
import { useUser } from "./user";

/**
 * How long to wait before trying again while a track waits and nothing else
 * prompts it. Soon at first, because a weak signal comes and goes within
 * seconds and the pilot may still be looking at "Saved, not sent yet"; then
 * once a minute.
 *
 * The timer matters more than it looks. A browser reports "online" whenever
 * it has any network at all, so a phone with one unusable bar never says it
 * went offline, and never fires the event that says it came back.
 */
const RETRY_STEPS_MS = [5_000, 15_000, 30_000];
const RETRY_MS = 60_000;

const onSubmitPage = () => window.location.pathname === "/submit";

export function useOutboxSender(): void {
  const { user, loading } = useUser();
  const userId = user?.id ?? null;

  useEffect(() => {
    // Who is signed in decides which tracks may go: wait to be told.
    if (loading || typeof window === "undefined" || !("caches" in window)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // How many timed tries have gone by since something last prompted one.
    let tries = 0;

    /** Try again later, for as long as something may still go by itself. */
    const arm = async () => {
      clearTimeout(timer);
      const waiting = (await listOutbox()).some((item) => mayAutoSend(item, userId));
      if (stopped || !waiting) return;
      timer = setTimeout(() => {
        tries++;
        void attempt();
      }, RETRY_STEPS_MS[tries] ?? RETRY_MS);
    };
    const attempt = async () => {
      if (stopped) return;
      // A tab nobody is looking at, or a browser that says it is offline,
      // does not try; it is still armed for later.
      if (document.visibilityState !== "hidden" && navigator.onLine !== false) {
        await flushOutbox(userId);
      }
      await arm();
    };
    /** Something says now is a good time: try, and start the short waits again. */
    const prompted = () => {
      tries = 0;
      void attempt();
    };

    prompted();
    const onVisible = () => {
      if (document.visibilityState === "visible") prompted();
    };
    window.addEventListener("online", prompted);
    document.addEventListener("visibilitychange", onVisible);
    const stop = subscribeOutbox((event) => {
      // A track has just been kept: start the timer for it, from its first
      // short wait. The form has only now tried, so this does not try again.
      if (event.type === "changed") {
        tries = 0;
        void arm();
      } else if (onSubmitPage()) return;
      else if (event.type === "sent") toast.success(S.sentInBackground(event.item.taskName));
      else toast.warning(S.refusedInBackground);
    });

    return () => {
      stopped = true;
      clearTimeout(timer);
      stop();
      window.removeEventListener("online", prompted);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, loading]);
}
