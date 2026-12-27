/**
 * Where FloatingContent's host is and how it is dressed (FloatingWindow.tsx):
 * in its place in the page, in the window, or on the full-size page; and,
 * while it floats, the page's room around it.
 */
import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { cn } from "@/react/lib/utils";
import { tuckSide, type FloatEdge, type FloatSide, type FloatState } from "./floating-window";
import type { FloatMode } from "./FloatingWindow";

const SIDE: Record<FloatSide, string> = {
  left: "left-[calc(0.75rem+env(safe-area-inset-left,0px))]",
  // By `left` and the `translate` property, so it shares nothing with the
  // `transform` a drag and an animation use.
  centre: "left-1/2 -translate-x-1/2",
  right: "right-safe-3",
};
const SIZE = {
  small: "size-[min(11.5rem,48vw)]",
  large: cn(
    "w-[calc(100vw-1.5rem-env(safe-area-inset-left,0px)-env(safe-area-inset-right,0px))] max-w-[32rem]",
    "h-[min(24rem,55svh)] [@media(max-height:500px)]:h-[calc(100svh-5.5rem)] [@media(max-height:500px)]:max-w-[24rem]"
  ),
} as const;
/** Large under a tall bar, on a short screen: at the top it starts 3.5rem
 * lower, so it is 3.5rem shorter, or its foot would be off the screen. */
const LARGE_TALL_BAR = "[@media(max-height:500px)]:h-[calc(100svh-9rem)]";
/** Past its own side, and out of the accessibility tree with it. */
const TUCKED: Record<"left" | "right", string> = {
  left: "invisible -translate-x-[calc(100%+2rem)]",
  right: "invisible translate-x-[calc(100%+2rem)]",
};
/** z-30: over the page, under the page bar (z-40) and every popover (z-50). */
const WINDOW =
  "fixed z-30 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl print:visible print:static print:mt-4 print:h-80 print:w-full print:max-w-none print:translate-x-0 print:shadow-none";

const MOVE_MS = 320;
const MOVE_EASING = "cubic-bezier(0.22, 0.9, 0.3, 1)";

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Place, dress and animate the host: a child of the window's place after the
 * page bar, of the page's slot or of the full-size page's, and undressed when
 * it goes. Focus follows the reader's own action (`focusNext`).
 */
export function useHostPlacement({
  el,
  slots,
  full,
  floating,
  hidden,
  mode,
  state,
  ariaLabel,
  edgeClass,
  tallBar,
  settleTick,
  flipFrom,
  focusNext,
  tabRef,
}: {
  el: HTMLDivElement | null;
  slots: { flow: HTMLElement | null; full: HTMLElement | null };
  full: boolean;
  floating: boolean;
  hidden: boolean;
  mode: FloatMode | null;
  state: FloatState;
  ariaLabel: string;
  edgeClass: Record<FloatEdge, string>;
  tallBar: boolean;
  /** Bumped by a release that changes nothing: it still animates home. */
  settleTick: number;
  /** Where the window was drawn before the change now being made. */
  flipFrom: MutableRefObject<DOMRect | null>;
  /** Which control takes focus after the reader's own action. */
  focusNext: MutableRefObject<"window" | "tab" | null>;
  tabRef: RefObject<HTMLButtonElement | null>;
}): void {
  /** Where the host is now, so it is moved only when that changes. */
  const placed = useRef<"flow" | "window" | "full" | null>(null);

  // Gone with the content: a host left dressed as a window is an empty box
  // over whatever the page shows next (its loading or its error state).
  useLayoutEffect(() => {
    if (!el) return;
    return () => {
      el.remove();
      el.className = "";
      el.removeAttribute("role");
      el.removeAttribute("aria-label");
      delete el.dataset.floating;
      delete el.dataset.corner;
      el.inert = false;
      placed.current = null;
    };
  }, [el]);

  // Place, dress and animate the host. One effect, because the order is the
  // point: it must be in its new place before that place is measured.
  useLayoutEffect(() => {
    if (!el) return;
    const want = full ? "full" : floating ? "window" : "flow";
    const flowOrFull = want === "full" ? slots.full : slots.flow;
    if (want === "window") {
      if (placed.current !== "window" || !el.isConnected) {
        // Straight after the page bar: where the pinned pane was read, and
        // the first stop after the bar for a keyboard. At the end of the
        // body it was read after the footer, forty Tab presses away.
        // A page whose bar is its form (the waypoints page: Save is the
        // bar's) wraps the bar in that form: the window goes after what
        // holds the bar in `main`, never into the form, where a field in
        // the window would submit the page.
        let bar: Element | null = document.querySelector("main header");
        while (bar?.parentElement && bar.parentElement.tagName !== "MAIN") bar = bar.parentElement;
        if (bar) bar.insertAdjacentElement("afterend", el);
        else document.body.appendChild(el);
      }
    } else if (flowOrFull) {
      if (el.parentElement !== flowOrFull) flowOrFull.appendChild(el);
    } else {
      // Nowhere to show it yet (the page is still loading its slot).
      el.remove();
    }
    const animate =
      (want === "window" && placed.current === "window") ||
      // Into the window from its place in the page, or back.
      (want !== placed.current &&
        (want === "window" || want === "flow") &&
        (placed.current === "window" || placed.current === "flow"));
    const moved = want !== placed.current;
    placed.current = want;

    el.className =
      want === "window"
        ? cn(
            WINDOW,
            edgeClass[state.edge],
            // Put away, a window from the middle leaves by the right.
            SIDE[hidden ? tuckSide(state.side) : state.side],
            SIZE[state.size],
            tallBar && state.size === "large" && LARGE_TALL_BAR,
            hidden && TUCKED[tuckSide(state.side)]
          )
        : want === "full"
          ? "relative flex min-h-0 flex-1 flex-col"
          : // In the column. Positioned, for the size button in its corner.
            "relative";
    el.inert = want === "window" && hidden;
    if (want === "window") {
      el.setAttribute("role", "region");
      el.setAttribute("aria-label", ariaLabel);
      el.dataset.floating = mode ?? "";
      el.dataset.corner = `${state.edge}-${state.side}`;
    } else {
      el.removeAttribute("role");
      el.removeAttribute("aria-label");
      delete el.dataset.floating;
      delete el.dataset.corner;
    }
    el.style.transform = "";
    el.style.transition = "";

    const first = flipFrom.current;
    flipFrom.current = null;
    // A move still running when the next one starts must end first, or its
    // transform goes on applying to the host in its new place. Called back
    // into the page part-way out to the window, the host was drawn about
    // twice the column's width, so a phone zoomed the whole page out to fit
    // it and stayed zoomed out; and that inflated box was read as `last`
    // below. `first` was read while the move ran, which is where the reader
    // last saw the window, so the next move starts from there.
    if (moved || (animate && first)) for (const a of el.getAnimations?.() ?? []) a.cancel();
    if (animate && first && !reducedMotion() && typeof el.animate === "function") {
      const last = el.getBoundingClientRect();
      if (last.width > 0 && last.height > 0) {
        const dx = first.left - last.left;
        const dy = first.top - last.top;
        const sx = first.width / last.width;
        const sy = first.height / last.height;
        // `visibility` rides along so a window on its way out is seen going.
        el.animate(
          [
            {
              transformOrigin: "0 0",
              transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
              visibility: "visible",
            },
            { transformOrigin: "0 0", transform: "none", visibility: "visible" },
          ],
          { duration: MOVE_MS, easing: MOVE_EASING }
        );
      }
    }

    const focus = focusNext.current;
    focusNext.current = null;
    if (focus === "tab") tabRef.current?.focus({ preventScroll: true });
    else if (focus === "window") {
      el.querySelector<HTMLElement>("[data-float-focus]")?.focus({ preventScroll: true });
    }
  }, [
    el,
    full,
    floating,
    hidden,
    mode,
    slots.flow,
    slots.full,
    state.edge,
    state.side,
    state.size,
    ariaLabel,
    settleTick,
    edgeClass,
    tallBar,
  ]);
}

/**
 * While the window floats, keep the page's lines and its focused controls
 * clear of it.
 */
export function useScrollClearance(
  el: HTMLDivElement | null,
  floating: boolean,
  state: FloatState
): void {
  // Resting at the bottom, the window would cover the page's last lines for
  // good: the page cannot scroll further to bring them out. So the page is
  // made that much longer while it rests there. And wherever it rests, a
  // control that takes focus is scrolled to a stop clear of it, not under it
  // (WCAG 2.4.11): the page's scroll padding on that edge is the window.
  useEffect(() => {
    // Kept while it steps aside for the keyboard: the page must not jump
    // under a reader who has just begun to type.
    if (!el || !floating || state.tucked) return;
    const body = document.body;
    const root = document.documentElement;
    const bottom = state.edge === "bottom";
    const before = {
      pad: body.style.paddingBottom,
      top: root.style.scrollPaddingTop,
      bottom: root.style.scrollPaddingBottom,
    };
    const apply = () => {
      const h = el.offsetHeight;
      if (bottom) {
        body.style.paddingBottom = `${h + 24}px`;
        root.style.scrollPaddingBottom = `${h + 24}px`;
      } else {
        // From the top of the screen: the page bar, then the window.
        root.style.scrollPaddingTop = `${el.offsetTop + h + 12}px`;
      }
    };
    apply();
    // Its height follows the screen (a turn, a toolbar), not only its size.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      body.style.paddingBottom = before.pad;
      root.style.scrollPaddingTop = before.top;
      root.style.scrollPaddingBottom = before.bottom;
    };
  }, [el, floating, state.tucked, state.edge]);
}
