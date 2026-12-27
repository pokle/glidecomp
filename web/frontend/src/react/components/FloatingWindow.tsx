/**
 * A detail that floats over the page on a phone, the way a video does in
 * picture-in-picture (owner's decisions, 28 November and 2 December 2026;
 * docs/interaction-guide.md 2.8 holds the rule and this is its one owner).
 *
 * It starts IN ITS PLACE in the page, the width of the page, like any
 * figure, and floats only while that place is off the screen: more than half
 * of it scrolled under the page bar, or still more than half below the foot.
 * Scrolled back to its place, it goes back there. The window appears at the
 * edge its place went off by: at the top when the reader has scrolled past
 * it, at the foot when it is still to come. Its place keeps its height while
 * it is away, so the page under the reader's finger never moves. In its
 * place on a phone, a map is a picture, as on the small window: a finger on
 * it scrolls the page (the page lays that out: see `float.docked`).
 *
 * It replaces {@link MasterDetail}'s PINNED pane where a caller opts in. A
 * pinned map held half of a phone's screen for as long as the reader was in
 * its section, and the only way out was to hide it altogether. (A page with
 * no MasterDetail, whose map was a block in its flow, opts in with
 * {@link useFloatOnNarrowScreen}: the route editor.) The window
 * covers a corner instead, and the reader decides which:
 *
 * - It is held by the GRABBER at its top (and, large, by its last row
 *   anywhere but a control). Dragged, it comes to rest in the nearest corner.
 *   It never stops in between, so there is nothing to tidy up.
 * - Dragged or flicked OFF A SIDE it is put away, leaving a tab on that edge.
 *   The tab brings it back.
 * - The button in its top right corner makes it LARGE or SMALL. Small, it
 *   is a picture: a finger anywhere on it carries the window, and a tap, or
 *   two fingers spread on it, makes it large. Large, the map is live.
 * - While the reader TYPES, it puts itself away, and comes back afterwards.
 *   That is how it stays clear of the on-screen keyboard without following
 *   the keyboard from script, which is what the fixed bars could not do.
 *
 * Every one of those has a control that is not a drag (guide 2.9, WCAG
 * 2.5.7): a tap on the grabber opens them as a menu, and the tab is a button.
 *
 * ## One detail, three places
 *
 * The detail is ONE subtree, rendered through a portal into one element the
 * hook owns (the HOST). The host is moved, never remounted, between:
 *
 * - the FLOW slot: the pane's place in the page, side by side;
 * - the WINDOW: straight after the page bar, in `main`, where nothing
 *   above it is a containing block for `position: fixed`;
 * - the FULL slot: the detail's own page, at full size (guide 2.1: a figure
 *   at full size is a page with a URL, left with Back).
 *
 * So a map keeps its WebGL context, its camera and whatever was drawn on it
 * when the window changes size, when the screen is turned, and when the
 * reader opens the full-size page and comes back. That last one needs the
 * two routes to render the SAME component, with {@link FloatingContent} at
 * the same place in its tree: the router then keeps the instance.
 *
 * At rest the window is positioned by CSS alone: a corner is `top`/`bottom`
 * and `left`/`right`, with the safe-area insets. Script moves it only while
 * a finger is on it, and animates it to where the CSS already put it. So
 * Safari's moving toolbars, a rotation and a zoom need no listener.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MapIcon,
  Maximize2Icon,
  Minimize2Icon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/react/lib/utils";
import { readStoredCollapsed } from "./master-detail-split";
import {
  DEFAULT_FLOAT,
  DRAG_SLOP_PX,
  opensKeyboard,
  readStoredFloat,
  tuckSide,
  writeStoredFloat,
  type FloatEdge,
  type FloatSide,
  type FloatState,
} from "./floating-window";
import { FloatMenu } from "./FloatMenu";
import { useFloatDrag } from "./use-float-drag";
import { useHostPlacement, useScrollClearance } from "./use-float-placement";

/**
 * Where the detail is and how the reader sees it: the window, small or
 * large; its tab, when put away; or the full-size page. (In its place in
 * the page it is null: see `docked`.)
 */
export type FloatMode = "small" | "large" | "tucked" | "full";

type SlotKind = "flow" | "full";

/**
 * A floating detail's state, owned by the page so that it can lay the detail
 * out for where it is (`mode`) and bring the window back when the reader
 * asks the detail a question (`reveal`). From {@link useFloatingDetail}.
 */
export interface FloatingDetail {
  /** null while the detail is in the page's flow: side by side, on the
   * server, until the layout has been measured, and while DOCKED. */
  mode: FloatMode | null;
  /** Stacked, and in its place in the page because that place is on the
   * screen. A map is a picture there, as on the small window: a finger on
   * it scrolls the page. (Side by side, `docked` is false: the column is
   * not a phone's, and its map is live.) */
  docked: boolean;
  /** Bring a tucked window back. The reader asked to see something in it,
   * by pressing `pressed`: the window returns clear of it. With `"large"` it
   * also comes back large, or grows from small: for a question only a live
   * map can answer, such as a tap to place a point on it. */
  reveal: (pressed?: Element | null, size?: "large") => void;
  /** For MasterDetail, FloatSlot and FloatingContent. Not for pages. */
  internal: {
    state: FloatState;
    active: boolean;
    typing: boolean;
    docked: boolean;
    host: HTMLDivElement | null;
    slots: Record<SlotKind, HTMLElement | null>;
    slotRef: Record<SlotKind, (el: HTMLElement | null) => void>;
    setActive: (active: boolean) => void;
    update: (next: FloatState) => void;
    /** Set by the window: called before a change it should animate. */
    beforeChange: { current: (() => void) | null };
    /** Set by the window: called before the detail leaves its place in the
     * page for the window, or comes back to it. */
    beforeDock: { current: (() => void) | null };
  };
}

/** The page bar, if it cannot be measured: where "under the bar" begins. */
const BAR_PX = 64;
/** Less than this much of its place on the screen: it floats. */
const DOCK_RATIO = 0.5;

/**
 * `storageKey` is the one MasterDetail remembers this pane's fold under, so a
 * reader who had hidden the pinned pane meets the window already tucked.
 */
export function useFloatingDetail(storageKey: string): FloatingDetail {
  const [state, setState] = useState<FloatState>(DEFAULT_FLOAT);
  const [active, setActive] = useState(false);
  // In its place until shown otherwise: the server renders it there.
  const [dockedState, setDocked] = useState(true);
  const dockedStateRef = useRef(true);
  const [typing, setTyping] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [slots, setSlots] = useState<Record<SlotKind, HTMLElement | null>>({
    flow: null,
    full: null,
  });

  // The one element the detail lives in, wherever it is shown. In a layout
  // effect: the server and the first client render have no host and draw
  // nothing, and the detail arrives before the first paint.
  useLayoutEffect(() => {
    const node = document.createElement("div");
    setHost(node);
    return () => {
      node.remove();
      setHost(null);
    };
  }, []);

  const slotRef = useMemo(() => {
    const set = (kind: SlotKind) => (el: HTMLElement | null) =>
      setSlots((prev) => (prev[kind] === el ? prev : { ...prev, [kind]: el }));
    return { flow: set("flow"), full: set("full") };
  }, []);

  // In an effect, not an initialiser: there is no localStorage on the server.
  useEffect(() => {
    const stored = readStoredFloat(storageKey);
    if (stored) setState(stored);
    else if (readStoredCollapsed(storageKey)) {
      setState({ ...DEFAULT_FLOAT, tucked: true });
    }
  }, [storageKey]);

  const update = useCallback(
    (next: FloatState) => {
      setState(next);
      writeStoredFloat(storageKey, next);
    },
    [storageKey]
  );

  const stateRef = useRef(state);
  stateRef.current = state;
  const beforeChange = useRef<(() => void) | null>(null);
  const beforeDock = useRef<(() => void) | null>(null);
  const docked = active && dockedState && !slots.full;
  const dockedRef = useRef(docked);
  dockedRef.current = docked;
  const reveal = useCallback((pressed?: Element | null, size?: "large") => {
    // In its place in the page, it is on screen already.
    if (dockedRef.current) return;
    const s = stateRef.current;
    if (!s.tucked && (!size || s.size === size)) return;
    // Back as the small window, on the half of the screen the reader is not
    // looking at. The caller says what was pressed: focus does not, because
    // Safari does not focus a button that is tapped. A window that is out
    // already only grows, where it is.
    const rect = s.tucked ? (pressed?.getBoundingClientRect() ?? null) : null;
    const edge: FloatEdge = rect
      ? rect.top + rect.height / 2 < window.innerHeight / 2
        ? "bottom"
        : "top"
      : s.edge;
    beforeChange.current?.();
    update({ ...s, tucked: false, size: size ?? "small", edge });
  }, [update]);

  // Docked or not, from where its place in the page is. Observed on the
  // place, which keeps its height while the detail is away, so leaving
  // cannot move what is observed and the two cannot chase each other.
  useEffect(() => {
    const place = slots.flow;
    if (!active || slots.full || !place) return;
    if (typeof IntersectionObserver === "undefined") return;
    // The screen starts under the page bar (taller with a second layer, as
    // on the waypoints page).
    const bar = document.querySelector("main header")?.getBoundingClientRect().bottom;
    const barPx = Math.round(bar != null && bar > 0 ? bar : BAR_PX);
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        const next = e.intersectionRatio >= DOCK_RATIO;
        if (dockedStateRef.current === next) return;
        dockedStateRef.current = next;
        if (!next) {
          // The window appears at the edge its place went off by: near
          // where the reader last saw it.
          const top = e.rootBounds?.top ?? barPx;
          const edge: FloatEdge = e.boundingClientRect.top < top ? "top" : "bottom";
          const s = stateRef.current;
          if (s.edge !== edge) update({ ...s, edge });
        }
        if (!next && host) {
          // Away: the place keeps the detail's height, and shows that it
          // is a place.
          place.style.minHeight = `${place.offsetHeight}px`;
          place.dataset.away = "";
        } else {
          place.style.minHeight = "";
          delete place.dataset.away;
        }
        beforeDock.current?.();
        setDocked(next);
      },
      {
        rootMargin: `-${barPx}px 0px 0px 0px`,
        threshold: [0, 0.1, 0.25, DOCK_RATIO, 0.75, 1],
      }
    );
    io.observe(place);
    return () => {
      io.disconnect();
      place.style.minHeight = "";
      delete place.dataset.away;
      dockedStateRef.current = true;
      setDocked(true);
    };
  }, [active, slots.flow, slots.full, host, update]);

  const floating = active && !slots.full && !docked;

  // Out of the keyboard's way. Only where a keyboard takes screen: with a
  // mouse and real keys, a map that left whenever a field was focused would
  // be a map that could not be read while searching.
  //
  // A field INSIDE the window does not put it away: the reader is typing
  // into it (the waypoints map's place search), and a window that left
  // would take the field with it.
  useEffect(() => {
    if (!floating) return;
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const typingIn = (el: EventTarget | null) =>
      opensKeyboard(el as HTMLElement | null) && !(el instanceof Node && host?.contains(el));
    const onIn = (e: FocusEvent) => {
      if (typingIn(e.target)) setTyping(true);
    };
    const onOut = (e: FocusEvent) => {
      setTyping(typingIn(e.relatedTarget));
    };
    if (typingIn(document.activeElement)) setTyping(true);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      setTyping(false);
    };
  }, [floating, host]);

  const mode: FloatMode | null = slots.full
    ? "full"
    : !active || docked
      ? null
      : state.tucked || typing
        ? "tucked"
        : state.size;

  return useMemo(
    () => ({
      mode,
      docked,
      reveal,
      internal: {
        state,
        active,
        typing,
        docked,
        host,
        slots,
        slotRef,
        setActive,
        update,
        beforeChange,
        beforeDock,
      },
    }),
    [mode, docked, reveal, state, active, typing, host, slots, slotRef, update]
  );
}

/**
 * For a page whose detail has no {@link MasterDetail} to sit in: the route
 * editor's map, a block under its list at every width. MasterDetail says when
 * to float (stacked, under its `@5xl` container); this says it for such a
 * page, by the SCREEN's width. Such a page is in the narrow column, whose
 * measure is fixed (48rem at most), so its own container never reaches 64rem
 * and cannot say whether this is a phone. The screen is the measure, at the
 * width where a wide page's content reaches MasterDetail's 64rem: 64rem and
 * the page's 1rem gutter each side. So the map floats on the same screens as
 * the report card's and the waypoints map, and is in the page on the others.
 * On a phone it is in the page too, under the list, until that place is off
 * the screen: give the `flow` slot a box (`block`) to be watched.
 */
export function useFloatOnNarrowScreen(float: FloatingDetail): void {
  const { setActive } = float.internal;
  useEffect(() => {
    const wide = window.matchMedia(WIDE_SCREEN);
    const apply = () => setActive(!wide.matches);
    apply();
    wide.addEventListener("change", apply);
    return () => wide.removeEventListener("change", apply);
  }, [setActive]);
}

/** {@link useFloatOnNarrowScreen}'s width, as a media query. */
const WIDE_SCREEN = "(min-width: 66rem)";

/**
 * A place the detail can be shown: `flow` is the pane's place in the page,
 * `full` is its own page. Wherever a `full` slot is mounted the detail is in
 * it; otherwise it floats while stacked and sits in `flow` side by side.
 */
export function FloatSlot({
  float,
  kind,
  className = "contents",
  ...rest
}: {
  float: FloatingDetail;
  kind: SlotKind;
  className?: string;
  "aria-label"?: string;
  role?: string;
}) {
  return <div ref={float.internal.slotRef[kind]} className={className} {...rest} />;
}

// Whole class strings: Tailwind reads the source, not the running program.
/** Under the page bar (3.75rem). On a short screen the bar is static and
 * scrolls away, but at the top of the page it is there, so the window keeps
 * clear of it at every height rather than sit on the bar's buttons. */
const EDGE: Record<FloatEdge, string> = {
  top: "top-[calc(4.25rem+env(safe-area-inset-top,0px))]",
  bottom: "bottom-safe-3",
};
/** The same, under a bar with a second layer (PageBar's `below`: the
 * waypoints page's filter). That bar is 7.25rem tall: a window at 4.25rem
 * would have its grabber and its buttons under the filter. */
const EDGE_TALL_BAR: Record<FloatEdge, string> = {
  top: "top-[calc(7.75rem+env(safe-area-inset-top,0px))]",
  bottom: "bottom-safe-3",
};

const STEP_LEFT: Record<FloatSide, FloatSide> = { left: "left", centre: "left", right: "centre" };
const STEP_RIGHT: Record<FloatSide, FloatSide> = { left: "centre", centre: "right", right: "right" };

/**
 * Mark a row of the detail as a place to hold the large window by, as its
 * grabber is: `<div {...floatDragRow}>`. A control inside the row (a slider,
 * a button, a link) keeps its own touch.
 */
export const floatDragRow = {
  "data-float-drag": "",
  className: "cursor-grab touch-none select-none",
} as const;

/** The window's own buttons, drawn like the map provider's: white in both
 * themes, because they sit on a map and not on the page. */
const CONTROL =
  "flex size-9 items-center justify-center rounded-md border border-black/20 bg-white text-[#333] shadow-md outline-none [-webkit-tap-highlight-color:transparent] pointer-coarse:size-11 focus-visible:ring-3 focus-visible:ring-ring";

/**
 * The detail itself, and the window around it while it floats. Render it
 * ONCE, at a place in the page's tree that is the same on the report page and
 * on the full-size page, so the router keeps it across the two.
 */
export function FloatingContent({
  float,
  label,
  ariaLabel,
  fullTo,
  fullLabel = `Expand ${label}`,
  onLeaveFull,
  icon: TabGlyph = MapIcon,
  tallBar = false,
  children,
}: {
  float: FloatingDetail;
  /** The noun, lower case: "map", "diagram", "chart". Every control is named
   * with it: "Enlarge map", "Show map". */
  label: string;
  /** The window's name as a region. */
  ariaLabel: string;
  /**
   * The detail's own page, at full size: the top rung of the size ladder.
   * Given one, "larger" on the large window and on the column links to it.
   * Without one the ladder is small and large, and the column has no button.
   */
  fullTo?: string;
  /** What the link to it is called, where "Expand map" would not say enough:
   * the page shows another kind of map. */
  fullLabel?: string;
  /** Leave the full-size page ("smaller", on that page). The page's own
   * way out: `leave(...)` from `useLeave()`. */
  onLeaveFull?: () => void;
  /** What the tab shows when the window is put away. */
  icon?: LucideIcon;
  /** The page's bar has a second layer (PageBar's `below`), so the places
   * at the top start under both. */
  tallBar?: boolean;
  /**
   * The detail. A function is given where it is, to lay itself out for it:
   * null in the page's column, or the window's size, or "full". (A page
   * that holds the controller can read `float.mode` as well.)
   */
  children: ReactNode | ((mode: FloatMode | null) => ReactNode);
}) {
  const { state, active, typing, update, beforeChange, beforeDock, host: el, slots } =
    float.internal;
  const { mode, docked } = float;
  const full = mode === "full";
  const floating = active && !full && !docked;
  const hidden = mode === "tucked";
  const edgeClass = tallBar ? EDGE_TALL_BAR : EDGE;

  /** Where the window was drawn before the change now being made. */
  const flipFrom = useRef<DOMRect | null>(null);
  /** A release that changes nothing still has to animate home. */
  const [settleTick, setSettleTick] = useState(0);
  /** Which control takes focus after the reader's own action. */
  const focusNext = useRef<"window" | "tab" | null>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const elRef = useRef<HTMLDivElement | null>(null);
  elRef.current = el;

  // Back from the full-size page, the reader was just looking at the map:
  // it does not return as a tab, whatever state it was left in before.
  const wasFull = useRef(full);
  useEffect(() => {
    if (wasFull.current && !full && state.tucked) update({ ...state, tucked: false });
    wasFull.current = full;
  }, [full, state, update]);

  const captureFlip = useCallback(() => {
    if (el && floating) flipFrom.current = el.getBoundingClientRect();
  }, [el, floating]);

  useEffect(() => {
    beforeChange.current = captureFlip;
    return () => {
      beforeChange.current = null;
    };
  }, [beforeChange, captureFlip]);

  // Between its place in the page and the window, it is seen to go: from
  // wherever it is drawn now.
  useEffect(() => {
    beforeDock.current = () => {
      if (el?.isConnected) flipFrom.current = el.getBoundingClientRect();
    };
    return () => {
      beforeDock.current = null;
    };
  }, [beforeDock, el]);

  /**
   * A change of size draws the new face under the finger that asked for it,
   * and a second tap of a double tap would land on it and undo the change.
   * A new press does NOT clear this one: the second tap is a new press.
   */
  const resizeGuardUntil = useRef(0);

  /** A change the reader made by a control: animate it, and follow it. */
  const act = useCallback(
    (next: FloatState, focus: "window" | "tab" | null = "window") => {
      captureFlip();
      focusNext.current = focus;
      if (next.size !== state.size) resizeGuardUntil.current = performance.now() + 300;
      update(next);
    },
    [captureFlip, update, state.size]
  );

  useHostPlacement({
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
  });
  useScrollClearance(el, floating, state);
  const { handle, face, endDrag, clickIsDragEnd } = useFloatDrag({
    el,
    state,
    mode,
    floating,
    update,
    act,
    flipFrom,
    focusNext,
    resizeGuardUntil,
    onSettled: () => setSettleTick((t) => t + 1),
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const grabberRef = useRef<HTMLButtonElement>(null);
  // The tab: a tap brings the window back, and so does pulling it inward.
  const tabDrag = useRef<{ id: number; x: number } | null>(null);
  const show = () => act({ ...state, tucked: false });
  const tabSide = tuckSide(state.side);
  const small = mode === "small";
  const toggleSize = () => act({ ...state, size: small ? "large" : "small" });

  // The window has no bar: a bar spent a row of a small screen on words. A
  // grabber floats over the top of the map, and the buttons that size the
  // window sit in its top right corner at both sizes. The grabber is also a
  // button: a tap opens the same moves as a menu, which is the way that is
  // not a drag, and the arrow keys carry the window between corners.
  const chrome =
    floating && (mode === "small" || mode === "large") ? (
      <>
        <button
          ref={grabberRef}
          type="button"
          {...handle}
          onPointerUp={(e) => void endDrag(e, false)}
          onClick={(e) => {
            // The click that ends a drag is not a tap.
            if (!clickIsDragEnd(e)) setMenuOpen(true);
          }}
          onKeyDown={(e) => {
            const next =
              e.key === "ArrowLeft" ? { side: STEP_LEFT[state.side] }
              : e.key === "ArrowRight" ? { side: STEP_RIGHT[state.side] }
              : e.key === "ArrowUp" ? { edge: "top" as const }
              : e.key === "ArrowDown" ? { edge: "bottom" as const }
              : null;
            if (!next) return;
            e.preventDefault();
            act({ ...state, ...next }, null);
          }}
          aria-label={`Move or hide ${label}`}
          aria-description="Arrow keys move it to another corner."
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-float-handle=""
          className={cn(
            "absolute top-0 left-1/2 z-30 flex h-11 -translate-x-1/2 cursor-grab touch-none justify-center rounded-b-lg pt-1.5 outline-none select-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-3 focus-visible:ring-ring in-data-dragging:cursor-grabbing",
            // Narrow at both sizes: on a 320px screen a wider one reaches
            // the map's style picker.
            "w-16 print:hidden"
          )}
        >
          <span
            aria-hidden
            className={cn(
              "h-1.5 rounded-full bg-white shadow-md ring-1 ring-black/60",
              small ? "w-9" : "w-12"
            )}
          />
        </button>
        <FloatMenu
          label={label}
          state={state}
          small={small}
          isOpen={menuOpen}
          onOpenChange={setMenuOpen}
          triggerRef={grabberRef}
          focusAfter={() =>
            tabRef.current ?? elRef.current?.querySelector<HTMLElement>("[data-float-focus]")
          }
          onChoose={(id) => {
            if (id === "size") toggleSize();
            else if (id === "hide") act({ ...state, tucked: true }, "tab");
            else if (id === "edge") {
              act({ ...state, edge: state.edge === "top" ? "bottom" : "top" });
            } else act({ ...state, side: id });
          }}
        />
        {/* The sizes are a ladder: small, large, the full page. Two glyphs
            walk it, in the top right corner at every size: arrows inward
            for one step smaller, arrows outward for one step larger, in
            that order. The top has no "larger" and the bottom no "smaller".
            The page draws the same pair on the column and on the full-size
            page. */}
        <div className="absolute top-1.5 right-1.5 z-30 flex gap-1.5 print:hidden">
          {small ? (
            <button
              type="button"
              title={`Enlarge ${label}`}
              aria-label={`Enlarge ${label}`}
              data-float-focus=""
              onClick={(e) => {
                if (!clickIsDragEnd(e)) toggleSize();
              }}
              className={CONTROL}
            >
              <Maximize2Icon aria-hidden className="size-5" />
            </button>
          ) : (
            <>
              <button
                type="button"
                title={`Make ${label} smaller`}
                aria-label={`Make ${label} smaller`}
                data-float-focus=""
                onClick={(e) => {
                  if (!clickIsDragEnd(e)) toggleSize();
                }}
                className={CONTROL}
              >
                <Minimize2Icon aria-hidden className="size-5" />
              </button>
              {fullTo ? (
                <Link
                  to={fullTo}
                  title={fullLabel}
                  aria-label={fullLabel}
                  className={CONTROL}
                >
                  <Maximize2Icon aria-hidden className="size-5" />
                </Link>
              ) : null}
            </>
          )}
        </div>
      </>
    ) : null;

  const content = (
    <>
      {chrome}
      {/* The same element in every mode, so the detail is never remounted. */}
      {/* The face: over the picture, under the grabber and the button. Not
          a control of its own: the button beside it has the same job and
          the name, and the grabber's menu has the moves. */}
      {floating && small ? (
        <div
          {...face}
          onClick={(e) => {
            if (!clickIsDragEnd(e)) toggleSize();
          }}
          data-float-face=""
          className="absolute inset-0 z-20 cursor-grab touch-none select-none [-webkit-tap-highlight-color:transparent] in-data-dragging:cursor-grabbing print:hidden"
        />
      ) : null}
      <div
        data-float-detail=""
        // Small, a picture takes no input.
        inert={floating && mode !== "large"}
        {...(floating && mode === "large"
          ? { ...handle, onPointerUp: (e) => void endDrag(e, false) }
          : {})}
        className={floating || full ? "flex min-h-0 flex-1 flex-col" : "contents"}
      >
        {typeof children === "function" ? children(mode) : children}
      </div>
      {/* The same ladder outside the window: "larger" on the column, and
          "smaller" on the full-size page, in the same top right corner. */}
      {mode == null && fullTo ? (
        <Link
          to={fullTo}
          title={fullLabel}
          aria-label={fullLabel}
          className={cn(CONTROL, "absolute top-1.5 right-1.5 z-20 print:hidden")}
        >
          <Maximize2Icon aria-hidden className="size-5" />
        </Link>
      ) : null}
      {full && onLeaveFull ? (
        <button
          type="button"
          title={`Shrink ${label}`}
          aria-label={`Shrink ${label}`}
          onClick={onLeaveFull}
          className={cn(CONTROL, "absolute top-1.5 right-1.5 z-20 print:hidden")}
        >
          <Minimize2Icon aria-hidden className="size-5" />
        </button>
      ) : null}
    </>
  );

  // Only a window the reader put away has a tab. One that stepped aside for
  // the keyboard comes back by itself, and a tab would sit on the keyboard.
  const tab =
    floating && state.tucked
      ? createPortal(
          <button
            ref={tabRef}
            type="button"
            aria-label={`Show ${label}`}
            data-float-tab={tabSide}
            onClick={show}
            onPointerDown={(e) => {
              tabDrag.current = { id: e.pointerId, x: e.clientX };
            }}
            onPointerMove={(e) => {
              const d = tabDrag.current;
              if (!d || d.id !== e.pointerId) return;
              const inward = tabSide === "right" ? d.x - e.clientX : e.clientX - d.x;
              if (inward > DRAG_SLOP_PX * 2) {
                tabDrag.current = null;
                show();
              }
            }}
            onPointerUp={() => {
              tabDrag.current = null;
            }}
            onPointerCancel={() => {
              tabDrag.current = null;
            }}
            className={cn(
              "fixed z-30 flex h-16 touch-pan-y [-webkit-tap-highlight-color:transparent] flex-col items-center justify-center gap-0.5 border border-border bg-card text-foreground shadow-lg outline-none print:hidden",
              "transition-opacity duration-300 starting:opacity-0",
              "focus-visible:ring-3 focus-visible:ring-ring",
              edgeClass[state.edge],
              tabSide === "right"
                ? "right-0 w-[calc(2.75rem+env(safe-area-inset-right,0px))] rounded-l-xl border-r-0 pr-[env(safe-area-inset-right,0px)]"
                : "left-0 w-[calc(2.75rem+env(safe-area-inset-left,0px))] rounded-r-xl border-l-0 pl-[env(safe-area-inset-left,0px)]",
              // Stepped aside for the keyboard as well: nothing to offer yet.
              typing && "hidden"
            )}
          >
            {tabSide === "right" ? (
              <ChevronLeftIcon aria-hidden className="size-4 text-muted-foreground" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
            )}
            <TabGlyph aria-hidden className="size-5" />
          </button>,
          document.body
        )
      : null;

  return (
    <>
      {el ? createPortal(content, el) : null}
      {tab}
    </>
  );
}
