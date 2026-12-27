/**
 * Where each pilot landed, on the pre-rendered map: a pin with the pilot's
 * place on it, one pin for everybody in goal, and the chosen pilot's track.
 * It only draws, and says which pilot was chosen. The list beside it is the
 * same choice (TaskScores.tsx) and is the map's text alternative.
 *
 * A finger dragged on the map scrolls the page, as on every pre-rendered map,
 * and a tap chooses the pin nearest it (interaction guide 3.13), so a pin can
 * be smaller than a fingertip. The pins are one stop for Tab: the left and
 * right arrows go between them, in the order of the places.
 *
 * The pins are plain buttons and answer `click`, not the kit's press: on a
 * phone the browser gives a tap that just misses a button to the button, and
 * the kit, which looks where the finger was, then drops it.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import type { XCTask } from "@glidecomp/engine";
import { cn } from "@/react/lib/utils";
import { Menu, MenuItem } from "@/react/rac/menu";
import { TerrainMap } from "../components/TerrainMap";
import { linePath, placeNames, placeStyle, project, type MapFit } from "../../comp-map/layout";
import { nearestPin, pinWidth, placePins, PIN_PX, type Landing, type Pin } from "../../comp-map/pins";
import { MOUSE_REACH_PX } from "../charts/use-nearest-pointer";
import { RouteLines, routeNames } from "./RouteLines";

export interface LandedPilot {
  id: string;
  rank: number;
  name: string;
  inGoal: boolean;
  place: readonly [lat: number, lon: number];
}

/** Until the map is measured: a phone's. */
const PHONE_PX = 340;
const TOWNS_SHOWN = 6;

export function LandingMap({
  fit,
  compUrlId,
  route,
  pilots,
  selectedId,
  track,
  onSelect,
  label,
  small = false,
  className,
}: {
  fit: MapFit;
  compUrlId: string;
  route: XCTask;
  pilots: readonly LandedPilot[];
  selectedId: string | null;
  /** The chosen pilot's flight. */
  track: ReadonlyArray<readonly [lat: number, lon: number]> | null;
  /** Null when the chosen pilot is chosen again. */
  onSelect: (id: string | null) => void;
  label: string;
  /** In the small window, a picture an inch wide: a dot for each pilot and
   * the chosen one's pin, with no names. */
  small?: boolean;
  className?: string;
}) {
  const { frame } = fit;
  const box = useRef<HTMLDivElement>(null);
  const [pxPerUnit, setPxPerUnit] = useState(PHONE_PX / fit.view.width);
  // How far apart two pins are drawn decides which of them join. Only that:
  // the map itself fits its box with no script.
  useEffect(() => {
    const plane = box.current?.querySelector(".map-plane");
    if (!plane || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) setPxPerUnit(e.contentRect.width / frame.width);
    });
    ro.observe(plane);
    return () => ro.disconnect();
  }, [frame]);

  const pins = useMemo(() => {
    const goalAt = route.turnpoints[route.turnpoints.length - 1].waypoint;
    const inGoal = pilots.filter((p) => p.inGoal);
    return placePins({
      landings: pilots.map((p): Landing => ({ id: p.id, rank: p.rank, name: p.name, ...project(frame, ...p.place) })),
      goal: inGoal.length > 0 ? { ...project(frame, goalAt.lat, goalAt.lon), ids: new Set(inGoal.map((p) => p.id)) } : null,
      selectedId,
      pxPerUnit,
    });
  }, [pilots, selectedId, pxPerUnit, frame, route]);

  const lettering = useMemo(() => {
    const spots = routeNames(frame, route);
    const avoid = [...spots, ...pins.map((p) => ({ x: p.x, y: p.y + p.drop / pxPerUnit, clear: PIN_PX / 2 + 3, clearX: pinWidth(p.label) / 2 }))];
    const taken: [] = [];
    return {
      names: placeNames(fit, spots, { avoid, taken }),
      towns: placeNames(fit, fit.picture?.towns ?? [], { avoid, taken, max: TOWNS_SHOWN }),
    };
  }, [fit, frame, route, pins, pxPerUnit]);

  // The pin whose pilots are listed, and the element the list hangs from.
  const [open, setOpen] = useState<Pin | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // A pilot chosen from the list gets a pin of their own, and focus with it:
  // the pin that held the list may be gone.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current || focusNext.current !== selectedId) return;
    focusNext.current = null;
    pinEls().at(-1)?.focus({ preventScroll: true });
  }, [selectedId]);
  const [stop, setStop] = useState<string | null>(null);
  // The one pin Tab stops at: the last one used, else the chosen, else the first.
  const stopKey = (pins.find((p) => p.key === stop) ?? pins.find((p) => p.key === selectedId) ?? pins[0])?.key;

  const choose = (pin: Pin) => {
    setStop(pin.key);
    if (pin.pilots.length > 1) {
      opener.current = pinEls()[pins.indexOf(pin)] ?? null;
      setOpen(pin);
    } else onSelect(pin.pilots[0].id === selectedId ? null : pin.pilots[0].id);
  };
  const pinEls = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-pin]") ?? [])];

  const onClick = (e: MouseEvent) => {
    // A pin answers for itself.
    if ((e.target as Element).closest("button, a, [role=menu]") || !box.current?.contains(e.target as Node)) return;
    const centres = pinEls().map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    const mouse = (e.nativeEvent as PointerEvent).pointerType === "mouse";
    const i = nearestPin(centres, { x: e.clientX, y: e.clientY }, mouse ? MOUSE_REACH_PX : Infinity);
    if (i !== null) choose(pins[i]);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const els = pinEls();
    const i = els.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    const to =
      e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = Math.min(els.length - 1, Math.max(0, to));
    setStop(pins[next].key);
    els[next].focus();
  };

  return (
    <div ref={box} onClick={onClick} onKeyDown={onKeyDown} className={cn("flex min-h-0 flex-col", className)}>
      <TerrainMap
        fit={fit}
        compUrlId={compUrlId}
        label={label}
        eager
        pad={26}
        className="min-h-0 flex-1"
        names={small ? [] : lettering.names}
        towns={small ? [] : lettering.towns}
        lines={
          <>
            <RouteLines frame={frame} route={route} />
            {track ? (
              <>
                <path d={linePath(frame, track)} stroke="var(--map-halo)" strokeWidth={5} />
                <path d={linePath(frame, track)} data-track="" stroke="var(--map-1)" strokeWidth={2.5} />
              </>
            ) : null}
          </>
        }
      >
        {small
          ? pilots.map((p) => (
              <span
                key={p.id}
                aria-hidden="true"
                className="absolute size-2 -translate-1/2 rounded-full border border-(--map-halo) bg-(--map-ink)"
                style={placeStyle(frame, project(frame, ...p.place))}
              />
            ))
          : null}
        {pins.filter((pin) => !small || pin.key === selectedId).map((pin) => (
          <PinMark
            key={pin.kind === "goal" ? "goal" : pin.key}
            pin={pin}
            at={placeStyle(frame, pin)}
            selected={pin.pilots.length === 1 && pin.pilots[0].id === selectedId}
            tabStop={pin.key === stopKey}
            open={open?.key === pin.key}
            onClick={() => choose(pin)}
          />
        ))}
      </TerrainMap>
      <Menu
        aria-label={open?.label ?? "Pilots"}
        autoFocus="first"
        popover={{ triggerRef: opener, isOpen: open !== null, onOpenChange: (o) => !o && setOpen(null) }}
        className="max-h-72 overflow-y-auto"
        onAction={(key) => {
          setOpen(null);
          if (key !== selectedId) focusNext.current = String(key);
          onSelect(String(key));
        }}
      >
        {(open?.pilots ?? []).map((p) => (
          <MenuItem key={p.id} id={p.id} textValue={p.name}>
            <span className="w-7 shrink-0 text-right text-muted-foreground tabular-nums">{p.rank}</span>
            {p.name}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

function PinMark({
  pin,
  at,
  selected,
  tabStop,
  open,
  onClick,
}: {
  pin: Pin;
  at: { left: string; top: string };
  selected: boolean;
  tabStop: boolean;
  open: boolean;
  onClick: () => void;
}) {
  const goal = pin.kind === "goal";
  const several = pin.pilots.length > 1;
  const names = pin.pilots.map((p) => p.name).join(", ");
  return (
    <button
      type="button"
      data-pin={pin.kind}
      aria-label={several && goal ? pin.label : `${pin.label}: ${names}`}
      aria-pressed={several ? undefined : selected}
      aria-haspopup={several ? "menu" : undefined}
      aria-expanded={several ? open : undefined}
      tabIndex={tabStop ? 0 : -1}
      onClick={onClick}
      style={{
        ...at,
        "--pole": `${Math.abs(pin.drop) - PIN_PX / 2}px`,
        height: PIN_PX,
        minWidth: PIN_PX,
        transform: `translate(-50%, calc(-50% + ${pin.drop}px))`,
      } as CSSProperties}
      className={cn(
        "absolute flex cursor-default items-center justify-center rounded-full border px-1.5 text-xs font-bold whitespace-nowrap tabular-nums shadow-sm outline-none select-none",
        "focus-visible:z-20 focus-visible:ring-3 focus-visible:ring-ring",
        selected
          ? "z-10 border-(--map-halo) bg-(--map-1) text-(--map-ground)"
          : goal
            ? cn(
                "border-(--map-halo) bg-(--map-ink) text-(--map-ground)",
                // The pole.
                "after:absolute after:left-1/2 after:h-(--pole) after:w-0.5 after:-translate-x-1/2 after:bg-(--map-ink)",
                pin.drop < 0 ? "after:top-full" : "after:bottom-full"
              )
            : "border-(--map-ink) bg-card text-card-foreground hover:bg-muted"
      )}
    >
      {pin.label}
    </button>
  );
}
