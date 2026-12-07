/**
 * Back's scroll restore, against a page whose height and offset the test
 * drives — jsdom lays nothing out, so the window's scroll is a stand-in that
 * clamps the way a browser does.
 *
 * The two failures this file exists for:
 * - issue #844: a same-page REPLACE straight after Back (a list writing its
 *   default selection into the query, the canonical slug settling) cancelled
 *   the restore, and the reader landed at the top;
 * - issue #846: content loading late ABOVE the restored offset moved the
 *   reader off it, because the restore scrolled once and stopped;
 * - iOS Safari's swipe back: the browser moved the page itself a few frames
 *   after Back, and the page the reader returned to kept the offset of the
 *   one they had left;
 * - a press on a kit button did not end a hold, because react-aria stops the
 *   event before it bubbles to the window, so the scroll the press led to (a
 *   refused field brought into view) was undone;
 * - in development, StrictMode ran the hook's effect twice on mount, and the
 *   page load was taken for a Back and held.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  BrowserRouter,
  useNavigate,
  type NavigateFunction,
  type NavigateOptions,
} from "react-router-dom";
import {
  FOREIGN_GRACE_MS,
  HOLD_MS,
  RESTORE_GRACE_MS,
  SETTLE_MS,
  isBackOrForward,
  restoreScroll,
  useScrollRestoration,
} from "./scroll-restoration";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VIEWPORT = 800;

/** The page: its height, and where the window is scrolled to. */
const page = { height: 0, y: 0 };

const maxScroll = () => Math.max(0, page.height - VIEWPORT);

/** The browser reporting a scroll, as it does a frame after the fact. */
function fireScroll() {
  window.dispatchEvent(new Event("scroll"));
}

/** Content grows or shrinks; the window clamps if it has to, and says so. */
function setHeight(height: number) {
  page.height = height;
  if (page.y > maxScroll()) {
    page.y = maxScroll();
    fireScroll();
  }
}

/** The reader (or anyone but the restore) moving the page. */
function scrollBySomeoneElse(y: number) {
  page.y = y;
  fireScroll();
}

/**
 * Animation frames on a clock the test owns. Hand-rolled rather than
 * vi.useFakeTimers: the hook tests need jsdom's real timers for Back's
 * popstate, and a restore started under one clock must not be ticked by
 * another.
 */
let clock = 0;
let nextFrame = 1;
const queued = new Map<number, FrameRequestCallback>();

/** Run animation frames for `ms` of page time. */
function frames(ms: number) {
  act(() => {
    const end = clock + ms;
    while (clock < end) {
      clock += 16;
      const due = [...queued.values()];
      queued.clear();
      for (const callback of due) callback(clock);
    }
  });
}

let scrollTo: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clock = 0;
  queued.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = nextFrame++;
    queued.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queued.delete(id));
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  page.height = 0;
  page.y = 0;
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => page.y });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: VIEWPORT });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    get: () => page.height,
  });
  scrollTo = vi.fn((_x: number, y: number) => {
    page.y = Math.min(Math.max(0, y), maxScroll());
    fireScroll();
  });
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  document.documentElement.style.overflowAnchor = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("restoreScroll", () => {
  it("waits for the document to be tall enough, then restores the offset", () => {
    page.height = 600; // "Loading…"
    const restore = restoreScroll(1500);
    frames(200);
    expect(scrollTo).not.toHaveBeenCalled();

    setHeight(3000);
    frames(32);
    expect(page.y).toBe(1500);
    expect(restore.active).toBe(true);
    restore.cancel();
  });

  it("gives up waiting after the grace period, and goes as far as the page does", () => {
    page.height = 1800;
    const restore = restoreScroll(1500);
    frames(RESTORE_GRACE_MS + 50);
    expect(page.y).toBe(1000);
    restore.cancel();
  });

  it("holds the offset while late content above it settles (#846)", () => {
    page.height = 3000;
    const restore = restoreScroll(1500);
    frames(16);
    expect(page.y).toBe(1500);

    // The section above swaps its "Loading…" line for what it loaded: on the
    // way the page is briefly shorter, and the window clamps…
    setHeight(2000);
    expect(page.y).toBe(1200);
    frames(48);
    expect(restore.active).toBe(true);
    // …and once it is tall again the reader is put back where they were.
    setHeight(3200);
    frames(32);
    expect(page.y).toBe(1500);
    restore.cancel();
  });

  it("turns the browser's scroll anchoring off while it holds, and back on after", () => {
    document.documentElement.style.overflowAnchor = "auto";
    page.height = 3000;
    const restore = restoreScroll(1500);
    frames(16);
    // Anchoring would keep the TRANSITIONAL page's content in view as the
    // late section grows above it — the view the reader never left.
    expect(document.documentElement.style.overflowAnchor).toBe("none");

    frames(HOLD_MS + SETTLE_MS + 100);
    expect(restore.active).toBe(false);
    expect(document.documentElement.style.overflowAnchor).toBe("auto");
  });

  it("keeps holding while the layout is still changing at the end of the hold", () => {
    page.height = 3000;
    const restore = restoreScroll(1500);
    frames(HOLD_MS - 100);
    setHeight(3100);
    frames(200);
    expect(restore.active).toBe(true);
    frames(SETTLE_MS + 100);
    expect(restore.active).toBe(false);
  });

  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) {
    it(`never fights the reader: a ${type} ends it at once`, () => {
      page.height = 600;
      const restore = restoreScroll(1500);
      frames(32);
      window.dispatchEvent(new Event(type));
      expect(restore.active).toBe(false);
      expect(document.documentElement.style.overflowAnchor).toBe("");

      setHeight(3000);
      frames(200);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  }

  for (const type of ["pointerdown", "keydown"]) {
    it(`a ${type} the control keeps to itself still ends it — a press on a kit button`, () => {
      // react-aria stops a press it handles from propagating, and React
      // listens at its root, so the event never bubbles as far as the window.
      const reactRoot = document.body.appendChild(document.createElement("div"));
      const button = reactRoot.appendChild(document.createElement("button"));
      reactRoot.addEventListener(type, (event) => event.stopPropagation());

      page.height = 3000;
      const restore = restoreScroll(0);
      try {
        frames(48);
        button.dispatchEvent(new Event(type, { bubbles: true }));
        expect(restore.active).toBe(false);

        // What the press led to is the reader's: Save refused, and the form
        // brought the field into view.
        scrollBySomeoneElse(900);
        frames(32);
        expect(page.y).toBe(900);
      } finally {
        // A hold left running would fight the next test's.
        restore.cancel();
        reactRoot.remove();
      }
    });
  }

  it("puts right a scroll nobody asked for straight after Back — Safari's swipe back", () => {
    page.height = 3000;
    const restore = restoreScroll(0);
    frames(48);
    // The browser lays its own offset (the page the reader left) on top.
    scrollBySomeoneElse(900);
    expect(page.y).toBe(0);
    expect(restore.active).toBe(true);
    restore.cancel();
  });

  it("ends when something else scrolls the page — a scrollbar drag, find in page", () => {
    page.height = 3000;
    const restore = restoreScroll(1500);
    frames(FOREIGN_GRACE_MS + 16);
    scrollBySomeoneElse(400);
    expect(restore.active).toBe(false);

    setHeight(3300);
    frames(200);
    expect(page.y).toBe(400);
  });

  it("does nothing more once cancelled", () => {
    page.height = 600;
    const restore = restoreScroll(1500);
    restore.cancel();
    setHeight(3000);
    frames(200);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(restore.active).toBe(false);
  });
});

describe("useScrollRestoration", () => {
  let container: HTMLDivElement;
  let root: Root;
  let navigate: NavigateFunction;

  function Probe() {
    useScrollRestoration();
    navigate = useNavigate();
    return null;
  }

  /**
   * Back, and the popstate it fires. jsdom traverses history in two NESTED
   * `setTimeout(0)` tasks, the second queued only when the first runs, so
   * this waits for the event itself. It waited a fixed 20 ms until
   * 2026-12: on a runner whose event loop was 20 ms late, the first task
   * and that timer fell due together, the timer won the race with the
   * second, and the test went on before Back had happened.
   */
  async function back() {
    await act(async () => {
      const popped = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
      window.history.back();
      await popped;
      // React Router heard it first (it listened first); let what it set
      // in motion run before the test goes on.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function go(to: string, options?: NavigateOptions) {
    act(() => {
      void navigate(to, options);
    });
  }

  let entry = 0;
  beforeEach(() => {
    // A key and a place in the stack of its own per test: offsets are kept
    // per key and per place for the life of the module. react-router would
    // call every test's first entry "default" and put it at place 0, and a
    // test would then load on an offset an earlier one had saved there.
    entry += 1;
    window.history.replaceState(
      { usr: null, key: `entry-${entry}`, idx: entry * 100 },
      "",
      "/comp/1/task/2/analysis/strategies"
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(BrowserRouter, null, createElement(Probe))));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** Read somewhere down the page, then follow a link to another page. */
  function readThenLeave(y: number) {
    page.height = 3000;
    scrollBySomeoneElse(y);
    go("/comp/1/task/2/analysis/metrics/glide-speed");
    expect(page.y).toBe(0);
  }

  it("Back restores the offset the reader left at", async () => {
    readThenLeave(1200);
    await back();
    frames(32);
    expect(page.y).toBe(1200);
  });

  it("Back to a page left at the top keeps it there when the browser scrolls it late", async () => {
    // The reader leaves this page at the top, scrolls the next one, and
    // swipes back.
    page.height = 3000;
    scrollBySomeoneElse(0);
    go("/comp/1/task/2/analysis/metrics/glide-speed");
    scrollBySomeoneElse(900);
    await back();
    frames(48);
    // iOS Safari carries the offset it was showing over to the page it went
    // back to, a few frames after the popstate.
    scrollBySomeoneElse(900);
    frames(32);
    expect(page.y).toBe(0);
  });

  it("Back restores an entry whose address was corrected in the instant the reader left", async () => {
    // The page's own correction of its address (the canonical slug) waits on
    // a fetch. Here it lands in the same batch as the link the reader
    // follows, so the hook renders only the page they went to, and the entry
    // they left has a key no offset was saved under.
    page.height = 3000;
    scrollBySomeoneElse(1200);
    act(() => {
      void navigate("/comp/c-1/task/t-2/analysis/strategies", {
        replace: true,
        state: { preserveScroll: true },
      });
      void navigate("/comp/c-1/task/t-2/analysis/metrics/glide-speed");
    });
    expect(page.y).toBe(0);
    await back();
    frames(32);
    expect(page.y).toBe(1200);
  });

  it("a place in the stack forgets its offset when a new page arrives there", async () => {
    // Back, then a link forward: the new entry is where the old one was, and
    // must not inherit its offset when the reader comes Back to it later.
    readThenLeave(1200); // entry 0 at 1200, now on entry 1
    scrollBySomeoneElse(700); // entry 1 at 700
    await back();
    frames(32);
    go("/comp/1/task/2/analysis/weather"); // a NEW entry 1, at the top
    go("/comp/1/task/2/analysis/thermals"); // entry 2
    await back();
    frames(32);
    expect(page.y).toBe(0);
  });

  it("a same-page REPLACE straight after Back does not cancel the restore (#844)", async () => {
    readThenLeave(1200);
    // Back lands while the page is still loading, so the restore has to wait…
    page.height = 600;
    await back();
    frames(32);
    // …and before it can, the page writes its default selection into the
    // query, then settles its canonical slug: two REPLACEs of the same page.
    go("/comp/1/task/2/analysis/strategies?metric=glide.speed", { replace: true });
    go("/comp/c-1/task/t-2/analysis/strategies?metric=glide.speed", {
      replace: true,
      state: { preserveScroll: true },
    });
    setHeight(3000);
    frames(32);
    expect(page.y).toBe(1200);
  });

  it("a REPLACE onto a different page cancels the restore and starts at the top", async () => {
    readThenLeave(1200);
    page.height = 600;
    await back();
    go("/comp/1/settings", { replace: true });
    setHeight(3000);
    frames(200);
    expect(page.y).toBe(0);
  });

  it("an offset survives a same-page REPLACE the reader did not scroll after", async () => {
    // The thermals page: scroll, then flip the map on (a REPLACE writing
    // `?map=1`, so the entry has a new key) and leave without scrolling again.
    page.height = 3000;
    scrollBySomeoneElse(900);
    go("/comp/1/task/2/analysis/strategies?map=1", { replace: true });
    go("/comp/1/task/2/analysis/thermals/map");
    await back();
    frames(32);
    expect(page.y).toBe(900);
  });

  it("a PUSH starts at the top", () => {
    page.height = 3000;
    scrollBySomeoneElse(900);
    go("/comp/1/task/2");
    expect(page.y).toBe(0);
  });

  it("the page load is not a Back, and Back to the page loaded on is", async () => {
    expect(isBackOrForward("POP")).toBe(false);
    go("/comp/1/task/2");
    await back();
    expect(isBackOrForward("POP")).toBe(true);
  });

  describe("in development, where StrictMode runs the hook's effect twice on mount", () => {
    beforeEach(() => {
      act(() => root.unmount());
      root = createRoot(container);
      act(() =>
        root.render(
          createElement(StrictMode, null, createElement(BrowserRouter, null, createElement(Probe)))
        )
      );
    });

    it("the page load is not held: a scroll straight after it stays", () => {
      // The dev server put this back to the top for a second after every
      // page load, which no production build did.
      page.height = 3000;
      scrollBySomeoneElse(400);
      frames(32);
      expect(page.y).toBe(400);
      expect(document.documentElement.style.overflowAnchor).toBe("");
      expect(isBackOrForward("POP")).toBe(false);
    });

    it("Back is still restored and held", async () => {
      readThenLeave(1200);
      await back();
      frames(32);
      expect(page.y).toBe(1200);
      expect(isBackOrForward("POP")).toBe(true);
      // Held: a scroll nobody asked for is put right.
      scrollBySomeoneElse(300);
      expect(page.y).toBe(1200);
    });
  });
});
