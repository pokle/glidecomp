/**
 * This pilot's flight on the pre-rendered map: the route, the track with its
 * climbs, the places the explanation speaks of, and the moment or the leg the
 * reader has chosen. It needs no map library (docs/comp-map.md); Mapbox is on
 * the map's own page.
 *
 * It is one choice with the explanation and the flight charts. It draws what
 * is chosen there, and a tap on it chooses: the place under the finger, or
 * the nearest moment of the flight. The explanation, the list of legs and
 * the slider are the same choices for a keyboard, and its text alternative,
 * so the map is one `img` with a sentence (interaction guide 3.13).
 *
 * The map never moves by itself. What is chosen is brought out by fading the
 * rest.
 */
import { memo, useMemo, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { fixAltitude, type IGCFix, type XCTask } from "@glidecomp/engine";
import { cn } from "@/react/lib/utils";
import { TerrainMap } from "../components/TerrainMap";
import { linePath, placeNames, placeStyle, project, type MapFit } from "../../comp-map/layout";
import type { FlightLine } from "../../comp-map/flight-line";
import { MOUSE_REACH_PX } from "../charts/use-nearest-pointer";
import { RouteLines, routeNames } from "../comp/RouteLines";
import { formatTimeInZone } from "../lib/time";
import { formatAltitude, formatDistance, useUnits } from "../lib/units";
import { clock } from "./flight-comparison";
import type { Emphasis, MapStep } from "./flight-map";
import { usePointedMoment, type PointedMoment } from "./pointed-moment";
import type { BestProgressRoute, OpenDistanceLine } from "./report-card";

/** A press this near a marked place is for the place, in pixels. */
const STEP_REACH_PX = 20;
/** This near the leg that is brought out, a press is for the leg and not for
 * another pass over the same ground. */
const LEG_REACH_PX = 24;
const TOWNS_SHOWN = 6;

export interface FlightMapProps {
  fit: MapFit;
  compUrlId: string;
  /** What the map shows, in a sentence. */
  label: string;
  route: XCTask;
  /** Null: no tracklog, or it is still on its way. */
  fixes: IGCFix[] | null;
  trackPending: boolean;
  line: FlightLine | null;
  /** Fix numbers of each climb. */
  climbs: ReadonlyArray<{ startIndex: number; endIndex: number }>;
  steps: readonly MapStep[];
  selectedStep: string | null;
  emphasis: Emphasis;
  /** The moment chosen. */
  moment: number | null;
  pointed: PointedMoment;
  openDistanceLine: OpenDistanceLine | null;
  bestProgressRoute: BestProgressRoute | null;
  timezone: string | null;
  /** In the small window, a picture two inches wide: no names, and the mark's
   * label is its name or its time alone. */
  small?: boolean;
  onPickMoment: (index: number) => void;
  onPickStep: (id: string) => void;
  className?: string;
}

export function FlightMap({
  fit,
  compUrlId,
  label,
  route,
  fixes,
  trackPending,
  line,
  climbs,
  steps,
  selectedStep,
  emphasis,
  moment,
  pointed,
  openDistanceLine,
  bestProgressRoute,
  timezone,
  small = false,
  onPickMoment,
  onPickStep,
  className,
}: FlightMapProps) {
  const { frame } = fit;
  const box = useRef<HTMLDivElement>(null);
  const placed = useMemo(
    () => steps.map((s) => ({ ...s, ...project(frame, s.lat, s.lon) })),
    [steps, frame],
  );
  const chosen = placed.find((s) => s.id === selectedStep) ?? null;
  const marked = placed.filter((s) => !s.minor || s === chosen);

  const lettering = useMemo(() => {
    const spots = routeNames(frame, route);
    const taken: [] = [];
    const avoid = [...spots, ...placed.filter((s) => !s.minor).map((s) => ({ x: s.x, y: s.y, clear: 6 }))];
    return {
      names: placeNames(fit, spots, { avoid, taken }),
      towns: placeNames(fit, fit.picture?.towns ?? [], { avoid, taken, max: TOWNS_SHOWN }),
    };
  }, [fit, frame, route, placed]);

  /** Where a pointer is on the ground, and how big a pixel is there. */
  const under = (e: MouseEvent | PointerEvent) => {
    const plane = box.current?.querySelector(".map-plane")?.getBoundingClientRect();
    if (!plane || plane.width === 0) return null;
    const unitsPerPx = frame.width / plane.width;
    return { x: (e.clientX - plane.left) * unitsPerPx, y: (e.clientY - plane.top) * unitsPerPx, unitsPerPx };
  };
  type Under = NonNullable<ReturnType<typeof under>>;
  const stepAt = (p: Under) => {
    let best: { id: string; distance: number } | null = null;
    for (const s of marked) {
      const distance = Math.hypot(s.x - p.x, s.y - p.y) / p.unitsPerPx;
      if (distance <= STEP_REACH_PX && (!best || distance < best.distance)) best = { id: s.id, distance };
    }
    return best?.id ?? null;
  };
  const momentAt = (p: Under, reachPx: number) => {
    if (!line) return null;
    if (emphasis?.leg) {
      const onLeg = line.nearest(p, emphasis.from, emphasis.to);
      if (onLeg.distance / p.unitsPerPx <= LEG_REACH_PX) return onLeg.index;
    }
    const { index, distance } = line.nearest(p);
    return distance / p.unitsPerPx <= reachPx ? index : null;
  };

  const onClick = (e: MouseEvent) => {
    if ((e.target as Element).closest("a, button")) return;
    const p = under(e);
    if (!p) return;
    const step = stepAt(p);
    if (step) return onPickStep(step);
    const mouse = (e.nativeEvent as globalThis.PointerEvent).pointerType === "mouse";
    const index = momentAt(p, mouse ? MOUSE_REACH_PX : Infinity);
    if (index !== null) onPickMoment(index);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const p = under(e);
    pointed.set(p && momentAt(p, MOUSE_REACH_PX));
  };

  return (
    <div
      ref={box}
      data-flight-map=""
      onClick={onClick}
      onPointerMove={onPointerMove}
      onPointerLeave={() => pointed.set(null)}
      className={cn("min-h-0", (line || marked.length > 0) && "cursor-pointer", className)}
    >
      <TerrainMap
        fit={fit}
        compUrlId={compUrlId}
        label={label}
        eager
        pad={small ? 8 : 18}
        className="h-full w-full"
        names={small ? [] : lettering.names}
        towns={small ? [] : lettering.towns}
        lines={
          <>
            <RouteLines frame={frame} route={route} quiet={line !== null || trackPending} />
            <Track line={line} climbs={climbs} emphasis={emphasis} />
            {openDistanceLine ? (
              <Measured d={linePath(frame, [
                [openDistanceLine.origin.lat, openDistanceLine.origin.lon],
                [openDistanceLine.end.lat, openDistanceLine.end.lon],
              ])} />
            ) : null}
            {bestProgressRoute ? (
              <Measured d={linePath(frame, bestProgressRoute.coords.map((c) => [c.lat, c.lon] as const))} />
            ) : null}
            {marked.map((s) => (
              <g key={s.id} data-step={s.id}>
                <path d={`M${s.x} ${s.y}h0`} stroke="var(--map-halo)" strokeWidth={13} />
                <path d={`M${s.x} ${s.y}h0`} stroke="var(--map-ink)" strokeWidth={9} />
              </g>
            ))}
          </>
        }
        overlay={
          <Marker
            fit={fit}
            line={line}
            fixes={fixes}
            timezone={timezone}
            small={small}
            chosen={chosen}
            moment={moment}
            emphasis={emphasis}
            pointed={pointed}
            openDistanceLine={openDistanceLine}
            bestProgressRoute={bestProgressRoute}
          />
        }
      />
    </div>
  );
}

/** The track: what is brought out over what is not, and the climbs in it
 * heavier, as they are in the cross-section. */
const Track = memo(function Track({
  line,
  climbs,
  emphasis,
}: {
  line: FlightLine | null;
  climbs: FlightMapProps["climbs"];
  emphasis: Emphasis;
}) {
  const whole = useMemo(() => line?.path(line.first, line.last) ?? "", [line]);
  if (!line) return null;
  const from = emphasis?.from ?? line.first;
  const to = emphasis?.to ?? line.last;
  const out = emphasis ? line.path(from, to) : whole;
  const climbing = climbs
    .map((c) => line.path(Math.max(from, c.startIndex), Math.min(to, c.endIndex)))
    .join("");
  return (
    <>
      {emphasis ? (
        <path data-rest="" d={whole} stroke="var(--map-ink)" strokeOpacity={0.45} strokeWidth={1.25} />
      ) : null}
      <path d={out} stroke="var(--map-halo)" strokeWidth={5} />
      <path data-track={emphasis?.leg ? "leg" : emphasis ? "until" : "whole"} d={out} stroke="var(--map-1)" strokeWidth={2.25} />
      <path data-climbs="" d={climbing} stroke="var(--map-1)" strokeWidth={4.5} />
    </>
  );
});

/** A distance the score is measured by, which nobody flew. */
function Measured({ d }: { d: string }) {
  return (
    <>
      <path d={d} stroke="var(--map-halo)" strokeWidth={5} />
      <path data-measured="" d={d} stroke="var(--map-2)" strokeWidth={2.25} strokeDasharray="1 5" />
    </>
  );
}

/**
 * The moment, place or leg in question, with its label. Alone in reading what
 * the mouse is over, so pointing along the track draws only this again.
 */
function Marker({
  fit,
  line,
  fixes,
  timezone,
  small,
  chosen,
  moment,
  emphasis,
  pointed,
  openDistanceLine,
  bestProgressRoute,
}: Pick<
  FlightMapProps,
  | "fit"
  | "line"
  | "fixes"
  | "timezone"
  | "emphasis"
  | "moment"
  | "pointed"
  | "openDistanceLine"
  | "bestProgressRoute"
> & { small: boolean; chosen: (MapStep & { x: number; y: number }) | null }) {
  const units = useUnits();
  const over = usePointedMoment(pointed);
  const time = (ms: number) => formatTimeInZone(ms, timezone ?? undefined);

  const momentLabel = (index: number) => {
    const fix = fixes?.[index];
    if (!fix || !line) return null;
    const height = formatAltitude(fixAltitude(fix), { prefs: units }).withUnit;
    return (
      <MarkLabel fit={fit} at={line.at(index)} dot>
        {small ? time(fix.time) : `${time(fix.time)} · ${height}`}
      </MarkLabel>
    );
  };

  if (over !== null) return momentLabel(over);
  if (chosen) {
    return (
      <MarkLabel fit={fit} at={chosen} dot>
        {small || chosen.timeMs === null ? chosen.name : `${chosen.name} · ${time(chosen.timeMs)}`}
      </MarkLabel>
    );
  }
  if (moment !== null) return momentLabel(moment);
  if (emphasis?.leg && line) {
    const { number, seconds, to } = emphasis.leg;
    const middle = Math.round((emphasis.from + emphasis.to) / 2);
    return (
      <MarkLabel fit={fit} at={line.at(middle)}>
        {small ? `Leg ${number}` : `Leg ${number} to ${to} · ${clock(seconds)}`}
      </MarkLabel>
    );
  }
  // Nothing chosen: what the measured line says, at its middle.
  if (small) return null;
  const distance = (metres: number) => formatDistance(metres, { decimals: 1, prefs: units }).withUnit;
  if (openDistanceLine) {
    const { origin, end } = openDistanceLine;
    const at = project(fit.frame, (origin.lat + end.lat) / 2, (origin.lon + end.lon) / 2);
    return <MarkLabel fit={fit} at={at}>{distance(openDistanceLine.distance)}</MarkLabel>;
  }
  if (bestProgressRoute) {
    const [from] = bestProgressRoute.coords;
    return (
      <MarkLabel fit={fit} at={project(fit.frame, from.lat, from.lon)}>
        {`${distance(bestProgressRoute.distanceToGoal)} short of goal`}
      </MarkLabel>
    );
  }
  return null;
}

/** A label beside a place, kept on the map: it slides along its place as the
 * place nears a side, and goes under it near the top. */
function MarkLabel({
  fit: { frame, view },
  at,
  dot = false,
  children,
}: {
  fit: MapFit;
  at: { x: number; y: number };
  dot?: boolean;
  children: ReactNode;
}) {
  const share = (v: number) => Math.max(0, Math.min(1, v));
  const across = share((at.x - view.x) / view.width);
  const under = share((at.y - view.y) / view.height) < 0.3;
  return (
    <span aria-hidden="true" data-mark="" className="absolute z-10" style={placeStyle(frame, at)}>
      {dot ? (
        <span className="absolute size-4 -translate-1/2 rounded-full border-2 border-(--map-halo) bg-(--map-1) ring-2 ring-(--map-1)" />
      ) : null}
      <span
        data-mark-label=""
        className="absolute rounded-md border border-border bg-card px-1.5 py-1 text-xs leading-none font-semibold whitespace-nowrap text-card-foreground tabular-nums shadow-md"
        style={{
          transform: `translate(${Math.round(across * -100)}%, ${under ? "0.9rem" : "calc(-100% - 0.9rem)"})`,
        }}
      >
        {children}
      </span>
    </span>
  );
}
