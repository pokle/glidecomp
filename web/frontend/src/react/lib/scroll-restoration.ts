/**
 * SPA scroll management.
 *
 * With the browser's native `history.scrollRestoration` ("auto"), Safari
 * restores a history entry's scroll offset on back/forward *immediately* —
 * before React has re-rendered the page, whose content loads async and is
 * momentarily only a short "Loading…" document. iOS Safari pins the
 * viewport beyond the end of that short document and fails to re-clamp
 * when the content grows, leaving a blank white screen until a manual
 * scroll or reload (observed going back from the score-details page to
 * the task page).
 *
 * So the SPA owns scrolling instead:
 * - forward navigations (PUSH/REPLACE) start at the top;
 * - a REPLACE that only corrects or annotates the page the reader is already
 *   on (the canonical slug settling, a query parameter written) leaves them
 *   where they are, and carries their offset over to the entry's new key;
 * - back/forward (POP) restores the offset saved for that history entry
 *   ({@link restoreScroll}): once the document has grown tall enough to show
 *   it, and then HELD there for a moment while late content above it settles.
 *   The reader taking over scrolling ends both at once.
 *
 * ## A same-page replace does not cancel a restore (issue #844)
 *
 * Back to a task-analysis page landed at the top, two ways:
 * - The restore was the layout effect's cleanup, so the next location change
 *   cancelled it — and the next location change was usually the page's own:
 *   the list's default selection written into the query, or the canonical
 *   slug replacing a bare id. Both are REPLACEs of the page being restored,
 *   which leave the scroll alone, so the restore was cancelled and nothing
 *   took its place. The restore in flight now lives in a ref, and only a
 *   navigation to another page (or another Back) cancels it.
 * - A REPLACE gives the entry a new key, and offsets are saved per key from
 *   scroll events. A reader who scrolled, then flipped the thermals' map on
 *   (`?map=1`) and left without scrolling again had no offset under the new
 *   key, so Back restored nothing. A same-page REPLACE now copies the offset
 *   across.
 *
 * ## Late content above the restored offset (issue #846)
 *
 * An offset is saved against the page as the reader left it, and restored
 * against the page as it is DURING its reload. Back to the comp page from a
 * task restored while the scores above the task list still said
 * "Loading scores…", a line shorter than the table that replaced it. Two
 * things then put the reader short of where they were:
 * - the browser's scroll anchoring (CSS `overflow-anchor`) keeps the content
 *   on screen in place as the scores grow above it — which keeps the
 *   transitional page's view, the wrong one;
 * - with no anchoring, nothing moves at all, which is right; but a page that
 *   grew and shrank on the way could clamp the offset.
 * Anchoring is not the fix, then, it is half the fault. While a restore holds,
 * the root's `overflow-anchor` is `none` — which is how Safari, iOS included,
 * behaved anyway before version 27 added scroll anchoring — and the offset is
 * re-applied whenever the page lets it drift. The held offset is the right
 * one because Back shows the same page the reader left: once its late content
 * is in, the layout is the one the offset was measured on.
 *
 * The hold never fights the reader. Any wheel, touch, key or pointer press
 * ends it, and so does any scroll the hold did not cause (a scrollbar drag,
 * find-in-page): the page is then theirs, anchoring and all.
 *
 * ## Safari's swipe back puts its own offset on the page
 *
 * Swiping back from the left edge in iOS Safari landed on the right page at
 * the offset of the page the reader had just left: scroll the pilots list,
 * swipe back, and the comp page was scrolled as far. The browser moves the
 * page itself a few frames after the popstate, even with restoration set to
 * "manual", and two things let that stand:
 * - an entry left at the top was "restored" with one `scrollTo(0, 0)` and no
 *   hold, so whatever came after it won;
 * - a hold took any scroll it did not cause for the reader's own, and let go.
 * So Back always holds, the top included, and for {@link FOREIGN_GRACE_MS}
 * after it starts a scroll nobody asked for is put right rather than obeyed.
 * The swipe's touches came before the popstate, so they are not a takeover;
 * the reader's next touch, wheel or key still is, at once.
 *
 * ## A press on a kit button is a takeover too
 *
 * Back to a form, then Save pressed with a mouse or a key within
 * {@link FOREIGN_GRACE_MS}: the server refused a field, the form scrolled it
 * into view, and the hold scrolled it out again. The takeover listeners were
 * on `window` in the bubble phase, and react-aria's `usePress` stops a
 * `pointerdown` or `keydown` it handles from propagating. React delegates
 * events at its root, so that stops the native event there and `window` never
 * heard it. A finger was not affected: its `touchstart` is not stopped.
 *
 * The listeners now capture. `window` hears an event first on its way down,
 * before any handler below it can stop it, so every press is the reader's
 * whatever it lands on. That is the rule the hold always stated; it had
 * exempted the kit's own controls by accident.
 *
 * ## The page load is told by its location, not by a count
 *
 * Whether a POP is Back or the page load used to be a count of the locations
 * the hook's layout effect had run for. In development React's StrictMode
 * runs every effect twice on mount, so the count passed 1 on the load itself:
 * a hold started on every page load, a scroll made in its first second was
 * put back, and the page's own hash was not scrolled to. A production build
 * mounts once and was not affected. The hook now keeps the location it
 * mounted on and compares, so running the effect again changes nothing.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** Saved scroll offsets per history entry (location.key). In-memory is
 * enough: a full reload starts a fresh document at the top anyway. */
const savedPositions = new Map<string, number>();

/**
 * The same offsets by the entry's PLACE in the history stack (react-router's
 * `idx`), for the entry whose key the hook never saw.
 *
 * A REPLACE gives an entry a new key, and the hook copies the offset across
 * when it renders that location. But a page's own correction of its address
 * (the canonical slug, lib/use-canonical-path.ts) waits on a fetch, and can
 * land in the same instant the reader follows a link away. React then renders
 * only the page they went to: the entry they left has a key no offset was
 * ever saved under, and Back restored nothing. A replace never changes an
 * entry's place in the stack, so the place still finds it.
 *
 * The key stays the first answer. It is exact, and a place is reused: Back
 * and then a link forward puts a NEW entry where an old one was, so arriving
 * at a place by PUSH, or by a REPLACE to another page, forgets what was
 * saved for it.
 */
const savedByIndex = new Map<number, number>();

/** Where the current entry is in react-router's history stack, or null under
 * a history react-router did not write. */
function entryIndex(): number | null {
  const state = window.history.state as { idx?: unknown } | null;
  return typeof state?.idx === "number" ? state.idx : null;
}

/**
 * True while the location on screen is the one the document loaded on.
 * react-router calls the page load a POP as well, and it is not a Back: there
 * is no page before it whose offset could leak, and a hash in its URL is the
 * page's to scroll to.
 *
 * Set from the location itself, never counted: StrictMode runs the hook's
 * effect twice on mount, and a second run must leave it as it is.
 */
let onLoadLocation = true;

/**
 * True when this navigation is Back or Forward to an entry the reader has
 * been on — a POP after the page load — whose scroll is the restorer's. A
 * page that scrolls to its URL's hash on arrival (the comp page's `#tasks`)
 * must leave these alone: re-running that scroll over the restored offset
 * put the reader at the top of the section, not where they were. Call it
 * from an effect, after the hook has seen the location.
 */
export function isBackOrForward(navigationType: string): boolean {
  return navigationType === "POP" && !onLoadLocation;
}

/** How long a restore waits for async content to reach the target height. */
export const RESTORE_GRACE_MS = 3000;
/**
 * How long after Back the restored offset is held against late content. Late
 * means a section loading its own data after the page's — the comp page's
 * scores, a task analysis's debrief — and an e2e delays one by 800 ms.
 */
export const HOLD_MS = 3000;
/** The hold also outlasts layout changes: it ends once the document's height
 * has been still this long… */
export const SETTLE_MS = 500;
/** …but never later than this, whatever the page keeps doing. */
export const HOLD_LIMIT_MS = 10_000;
/**
 * For this long after Back, a scroll the hold did not cause and the reader
 * did not start (no touch, wheel, key or pointer press) is the browser's own
 * restoration landing late — iOS Safari after a swipe back — and is undone.
 */
export const FOREIGN_GRACE_MS = 1000;
/** Sub-pixel offsets (a phone's device pixel ratio) are not a drift. */
const TOLERANCE_PX = 1;

/** Input that means the reader has taken over scrolling. A pointer press
 * covers a scrollbar drag in the browsers that report one. */
const TAKEOVER_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
/**
 * Heard in the capture phase, on `window`, so nothing below can keep one from
 * the hold: react-aria stops the presses and keys its controls handle.
 */
const TAKEOVER_LISTENER = { passive: true, capture: true } as const;

/** A Back/Forward restore in flight. */
export interface ScrollRestore {
  /** The offset being restored — the reader's position while it is active. */
  readonly target: number;
  /** Waiting to restore, or holding the restored offset. */
  readonly active: boolean;
  /** Stop now, leaving the scroll wherever it is. */
  cancel(): void;
}

/**
 * Restore `target` once the document is tall enough to show it (or the grace
 * period runs out), then hold it while the layout settles — see the notes at
 * the top of this file. Browser-only: call it from an effect.
 */
export function restoreScroll(target: number): ScrollRestore {
  const root = document.documentElement;
  const started = performance.now();
  const anchorBefore = root.style.overflowAnchor;
  root.style.overflowAnchor = "none";

  let active = true;
  let restored = false;
  let frame = 0;
  let lastHeight = -1;
  let lastChange = started;

  const maxScroll = () => Math.max(0, root.scrollHeight - window.innerHeight);

  const stop = () => {
    if (!active) return;
    active = false;
    cancelAnimationFrame(frame);
    for (const type of TAKEOVER_EVENTS) {
      window.removeEventListener(type, stop, TAKEOVER_LISTENER);
    }
    window.removeEventListener("scroll", onScroll);
    root.style.overflowAnchor = anchorBefore;
  };

  // A scroll the hold did not cause ends it. Its own scrollTo lands on the
  // target, and a document too short for the target clamps to its end; any
  // other offset was somebody else's doing. Straight after Back that is the
  // browser's (Safari's swipe back), so it is put right instead; after the
  // grace it is the reader's (a scrollbar drag, find in page).
  function onScroll() {
    if (!restored) return;
    const y = window.scrollY;
    const max = maxScroll();
    if (Math.abs(y - target) <= TOLERANCE_PX) return;
    if (target > max && y >= max - TOLERANCE_PX) return;
    if (performance.now() - started <= FOREIGN_GRACE_MS) {
      window.scrollTo(0, Math.min(target, max));
      return;
    }
    stop();
  }

  const tick = () => {
    if (!active) return;
    const now = performance.now();
    const height = root.scrollHeight;
    if (height !== lastHeight) {
      lastHeight = height;
      lastChange = now;
    }
    const max = maxScroll();
    if (!restored) {
      if (max >= target || now - started > RESTORE_GRACE_MS) {
        restored = true;
        window.scrollTo(0, Math.min(target, max));
      }
    } else {
      const want = Math.min(target, max);
      if (Math.abs(window.scrollY - want) > TOLERANCE_PX) window.scrollTo(0, want);
    }
    const settled = now - started > HOLD_MS && now - lastChange > SETTLE_MS;
    if (restored && (settled || now - started > HOLD_LIMIT_MS)) {
      stop();
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  for (const type of TAKEOVER_EVENTS) {
    window.addEventListener(type, stop, TAKEOVER_LISTENER);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  tick();

  return {
    target,
    get active() {
      return active;
    },
    cancel: stop,
  };
}

export function useScrollRestoration(): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  const currentKey = useRef(location.key);
  const currentIndex = useRef<number | null>(null);
  const prevPathname = useRef(location.pathname);
  // The location the hook mounted on, which is the page load: the Shell
  // mounts it once per document.
  const loadLocation = useRef(location);
  // The Back/Forward restore in flight. A ref, not the layout effect's
  // cleanup: a same-page REPLACE straight after Back must not cancel it.
  const restoring = useRef<ScrollRestore | null>(null);

  // Record the offset continuously while the user is on a page. It can't be
  // captured at navigation time: React swaps the DOM first, the shrunken
  // document clamps scrollY to 0, and the real offset is gone. Our own
  // scrollTo calls below also fire scroll events, which conveniently
  // re-save the correct offset under the new entry's key.
  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
    const save = () => {
      savedPositions.set(currentKey.current, window.scrollY);
      if (currentIndex.current !== null) savedByIndex.set(currentIndex.current, window.scrollY);
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      window.removeEventListener("scroll", save);
      restoring.current?.cancel();
    };
  }, []);

  useLayoutEffect(() => {
    // Runs synchronously after the DOM swap, before the browser dispatches
    // any clamp-induced scroll event — so re-keying here keeps the old
    // entry's saved offset intact.
    currentKey.current = location.key;
    // Every navigation is a new location object, Back to the first entry
    // included, so this is true for the page load alone.
    onLoadLocation = location === loadLocation.current;
    const index = entryIndex();
    currentIndex.current = index;
    const samePathname = location.pathname === prevPathname.current;
    prevPathname.current = location.pathname;

    if (navigationType === "POP") {
      restoring.current?.cancel();
      restoring.current = null;
      // By key, or by place for an entry replaced without the hook seeing it.
      const target =
        savedPositions.get(location.key) ??
        (index !== null ? savedByIndex.get(index) : undefined) ??
        0;
      // The top is held too: a browser's own late restore (Safari's swipe
      // back) would otherwise leave the last page's offset on this one. The
      // page load is a POP as well, with no last page and nothing saved, and
      // its hash (the comp page's #scores) must be free to move it.
      if (target > 0 || !onLoadLocation) restoring.current = restoreScroll(target);
      else window.scrollTo(0, 0);
      return;
    }
    // A REPLACE that only corrects the address of the page the reader is
    // already on must not move them: the canonical `${slug}-${id}` settling
    // over a bare-id URL (marked with preserveScroll, and able to arrive
    // SECONDS late on a slow connection — yanking a reader who has scrolled
    // back to the top), or a filter rewriting the query string (same
    // pathname, e.g. the task-analysis class select). A replace that lands
    // on a DIFFERENT page (the /profile → /settings kind) still starts at
    // the top.
    const samePage =
      navigationType === "REPLACE" &&
      (((location.state as { preserveScroll?: boolean } | null)?.preserveScroll ??
        false) ||
        samePathname);
    if (samePage) {
      // The entry has a new key and the reader has not moved, so their
      // offset is this key's too — without it, Back to this entry found no
      // offset unless they happened to scroll again after the replace. While
      // a restore is still in flight their offset is the one it is restoring.
      const pending = restoring.current?.active ? restoring.current.target : null;
      savedPositions.set(location.key, pending ?? window.scrollY);
      if (index !== null) savedByIndex.set(index, pending ?? window.scrollY);
      return;
    }
    // A new page at this place in the stack: what was saved for the place
    // belonged to the entry it replaces.
    if (index !== null) savedByIndex.delete(index);
    restoring.current?.cancel();
    restoring.current = null;
    window.scrollTo(0, 0);
  }, [location, navigationType]);
}
