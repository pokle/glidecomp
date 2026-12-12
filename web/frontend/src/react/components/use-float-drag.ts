/**
 * Carrying FloatingContent's window by a finger or the mouse
 * (FloatingWindow.tsx): the grabber and the large window's rows drag it to a
 * corner, and the small window's face also opens large on a spread of two
 * fingers.
 */
import { useEffect, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import { DRAG_SLOP_PX, releaseVelocity, settle, type FloatState } from "./floating-window";
import type { FloatMode } from "./FloatingWindow";

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  samples: { x: number; y: number; t: number }[];
}

export function useFloatDrag({
  el,
  state,
  mode,
  floating,
  update,
  act,
  flipFrom,
  focusNext,
  resizeGuardUntil,
  onSettled,
}: {
  el: HTMLDivElement | null;
  state: FloatState;
  mode: FloatMode | null;
  floating: boolean;
  update: (next: FloatState) => void;
  /** A change the reader made by a control: animated, and focus follows. */
  act: (next: FloatState, focus?: "window" | "tab" | null) => void;
  flipFrom: MutableRefObject<DOMRect | null>;
  focusNext: MutableRefObject<"window" | "tab" | null>;
  /** Until when a click is the second tap of a change of size. */
  resizeGuardUntil: MutableRefObject<number>;
  /** A drag was released: the window animates home even if nothing changed. */
  onSettled: () => void;
}) {
  const drag = useRef<Drag | null>(null);
  /**
   * A drag ends in a click on the element that held the pointer, in most
   * browsers. Not in all (Safari sends none after a touch drag), so this is
   * a time and not a flag: a flag nothing clears would swallow the reader's
   * next real press.
   */
  const suppressClickUntil = useRef(0);
  const clickIsDragEnd = (e: { timeStamp: number }) =>
    e.timeStamp < suppressClickUntil.current || performance.now() < resizeGuardUntil.current;

  // A drag whose handle went away (the window changed under the finger: the
  // keyboard came up, a step brought it back) is over.
  useEffect(() => {
    drag.current = null;
    if (el) {
      delete el.dataset.dragging;
      el.style.transform = "";
    }
  }, [el, mode, floating]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    // A new press: any click from here on is its own, not an old drag's.
    suppressClickUntil.current = 0;
    if (!el || e.button !== 0) return;
    // A second finger does not take over a drag that is under way.
    if (drag.current?.moved) return;
    // Inside the detail, only what the page marked as a place to hold the
    // window by, and never a control that has a use for the touch itself.
    if (e.currentTarget.hasAttribute("data-float-detail")) {
      const t = e.target instanceof Element ? e.target : null;
      if (!t?.closest("[data-float-drag]") || t.closest("input, button, a, select")) return;
    }
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!el || !d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP_PX) return;
      d.moved = true;
      // An animation still running would fight the finger.
      for (const a of el.getAnimations()) a.cancel();
      el.dataset.dragging = "";
    }
    d.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (d.samples.length > 12) d.samples.shift();
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  };

  const endDrag = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!el || !d || d.pointerId !== e.pointerId) return null;
    drag.current = null;
    delete el.dataset.dragging;
    if (!d.moved) return "tap" as const;
    suppressClickUntil.current = e.timeStamp + 400;
    const rect = el.getBoundingClientRect();
    flipFrom.current = rect;
    const next = cancelled
      ? state
      : settle(state, {
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
          width: rect.width,
          ...releaseVelocity(d.samples, e.timeStamp),
          vw: document.documentElement.clientWidth,
          vh: window.innerHeight,
        });
    if (next.tucked) focusNext.current = "tab";
    update(next);
    onSettled();
    return "drag" as const;
  };

  const handle = {
    onPointerDown,
    onPointerMove,
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void endDrag(e, true),
    // Capture can be taken away without a cancel. Whatever is left is over.
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => void endDrag(e, true),
  };

  // The small window's face. Small, the map is a picture (owner's decision,
  // 28 November 2026: at that size it is too small to work): one finger
  // anywhere carries the window, a tap makes it large, and so does spreading
  // two fingers, which is what a reader does to a map they want bigger.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const spreadFrom = useRef<number | null>(null);
  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const face = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.current.size === 1) {
        onPointerDown(e);
        return;
      }
      // A second finger: this is not a carry any more.
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = null;
      if (el) {
        delete el.dataset.dragging;
        el.style.transform = "";
      }
      spreadFrom.current = spread();
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (fingers.current.has(e.pointerId)) {
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const from = spreadFrom.current;
      if (from == null) {
        onPointerMove(e);
        return;
      }
      const now = spread();
      if (now - from > 24 && now > from * 1.2) {
        fingers.current.clear();
        spreadFrom.current = null;
        act({ ...state, size: "large" });
      }
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      fingers.current.delete(e.pointerId);
      if (fingers.current.size < 2) spreadFrom.current = null;
      void endDrag(e, false);
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => {
      fingers.current.delete(e.pointerId);
      if (fingers.current.size < 2) spreadFrom.current = null;
      void endDrag(e, true);
    },
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => {
      fingers.current.delete(e.pointerId);
      void endDrag(e, true);
    },
  };

  return { handle, face, endDrag, clickIsDragEnd };
}
