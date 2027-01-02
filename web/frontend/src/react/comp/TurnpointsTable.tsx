/**
 * The turnpoint listing — XCTrack's compact "FLY tab" shape: a role column
 * (TAKEOFF / SSS / ESS / GOAL plus the Exit badge), the turnpoint with its
 * radius and altitude underneath, and the optimized leg into it on the right,
 * closed by the optimized total.
 *
 * Given the day's wind it also resolves that wind against each leg — the one
 * thing a pilot wants from the weather before launch is which legs are the
 * slog, and that is a head/cross/tail component per leg, not a single arrow
 * over the whole task. This is the part of the retired task strip worth
 * keeping, moved to where the legs already are.
 *
 * Shared by the task detail page (read-only, server-rendered) and the route
 * editor, which renders it over the route being edited so the editor shows
 * exactly what the task page will. Read-only by design: it's a listing, not a
 * grid — editing happens in the editor's Enter task field and dialogs.
 *
 * SSR-safe: no browser-only imports, no window/document, and every number is
 * formatted deterministically from the unit preferences.
 */
import { useMemo, type FocusEvent } from "react";
import {
  compassPoint,
  computeTurnpointDirections,
  getOptimizedSegmentDistances,
  type XCTask,
} from "@glidecomp/engine";
import { Badge } from "@/react/rac/badge";
import { Table, TableHeader, TableBody, Column, Row, Cell } from "@/react/rac/table";
import { formatTimeRange } from "@/react/lib/time";
import { useMounted } from "@/react/lib/use-mounted";
import { cn } from "@/react/lib/utils";
import {
  formatAltitude,
  formatCylinderRadius,
  formatDistance,
  useUnits,
  type UnitPreferences,
} from "../lib/units";
import { unitDisplay } from "../analysis/units";
import { buildTaskLegs } from "./task-legs";
import { legWind, legWindWord, MIN_WIND_LEG_M, type TaskWind } from "./task-wind";

export function TurnpointsTable({
  xctsk,
  wind = null,
  timezone = null,
  highlightIndex = null,
  onTurnpointHover,
  onTurnpointSelect,
}: {
  xctsk: XCTask;
  /**
   * The day's wind, when the page has it. Optional and arriving late: the
   * weather is a separate client fetch, so the listing is complete without it
   * and the Leg wind column appears when it lands (rather than sitting there
   * empty, promising a figure the page may never get).
   */
  wind?: TaskWind | null;
  /** Competition IANA zone, for the hours the wind covers (viewer-local when
   * null, as the weather charts are). */
  timezone?: string | null;
  /**
   * Turnpoint to mark as the one under the reader's attention — the task
   * diagram beside the table sets this when a turnpoint is hovered, tapped or
   * tabbed to, so the picture and the numbers point at the same thing.
   */
  highlightIndex?: number | null;
  /**
   * The same tie in the other direction: fires with the row under the pointer
   * or keyboard focus, and with null when the reader leaves, so the host can
   * raise the matching turnpoint in the diagram. Optional — the route editor
   * renders this listing with no diagram to point at.
   */
  onTurnpointHover?: (index: number | null) => void;
  /**
   * Fires on click/tap/Enter on a row. Touch has no hover, so without this a
   * phone reader could never point the diagram at a turnpoint from the table.
   */
  onTurnpointSelect?: (index: number) => void;
}) {
  const units = useUnits();
  // A zone abbreviation waits for mount: the server's may differ (lib/time).
  const mounted = useMounted();
  const { directions, legs, totalM, bearings } = useMemo(() => {
    const directions = computeTurnpointDirections(xctsk);
    // legs[i] is the optimized segment INTO turnpoint i+1; turnpoint 0
    // (take-off) has no incoming leg. Guard the geometry so a half-defined
    // route (missing coordinates) still renders the identities.
    let legs: number[] = [];
    try {
      if (xctsk.turnpoints.length >= 2) legs = getOptimizedSegmentDistances(xctsk);
    } catch {
      legs = [];
    }
    const totalM = legs.length > 0 ? legs.reduce((sum, d) => sum + d, 0) : null;
    // Leg bearings, off the same optimised line the distances come from, so a
    // leg's wind can never be resolved against a course the table doesn't
    // show. buildTaskLegs returns null on a half-defined route — the same
    // case the distances above already tolerate — and the wind goes quiet.
    const course = buildTaskLegs(xctsk);
    // A leg too short to have a direction of its own has no bearing here, and
    // so no wind (MIN_WIND_LEG_M).
    const bearings = course
      ? course.legs.map((leg) => (leg.meters >= MIN_WIND_LEG_M ? leg.bearingDeg : null))
      : [];
    return { directions, legs, totalM, bearings };
  }, [xctsk]);

  const lastIndex = xctsk.turnpoints.length - 1;
  // With no leg long enough to state a wind for, the column would be dashes.
  const showWind = wind !== null && bearings.some((b) => b !== null);
  const hasShortLeg = bearings.includes(null);
  const windSpeed = unitDisplay("km/h", units);

  // Keyboard half of the tie-in. The grid moves focus a CELL at a time and
  // RAC's Row takes no focus handlers, so the listing listens once at the top
  // and reads the row out of the event's target: arrowing down the table walks
  // the diagram's highlight with it. Clearing only when focus leaves the whole
  // listing keeps the highlight steady while the reader moves across a row.
  const focusHandlers = onTurnpointHover
    ? {
        onFocus: (e: FocusEvent<HTMLDivElement>) => {
          const row = (e.target as HTMLElement).closest("tr");
          const body = row?.parentElement;
          if (!row || body?.tagName !== "TBODY") return;
          const index = Array.prototype.indexOf.call(body.children, row);
          if (index >= 0) onTurnpointHover(index);
        },
        onBlur: (e: FocusEvent<HTMLDivElement>) => {
          if (!e.currentTarget.contains(e.relatedTarget)) onTurnpointHover(null);
        },
      }
    : {};

  return (
    <div className="mt-2" {...focusHandlers}>
      {/* With the wind column the listing fits a 375 px phone but not a
          320 px one, where it scrolls in its own viewport — which a keyboard
          user can only reach if that viewport is a labelled tab stop
          (WCAG 2.1.1). Three columns fit, so the stop is only claimed when
          there are four. */}
      <Table
        aria-label="Turnpoints"
        scrollLabel={showWind ? "Turnpoints" : undefined}
      >
        <TableHeader>
          {/* Empty visible header for the role column; labelled for AT. */}
          <Column isRowHeader={false} aria-label="Type" className="w-16 px-1.5" />
          <Column isRowHeader className="px-1.5">
            Turnpoint
          </Column>
          {/* Abbreviated, and allowed to wrap, so four columns fit a phone
              without scrolling: the headers and the wind reading are the long
              things here, and the kit's columns and cells are nowrap by
              default — which turns a two-word heading into a hard minimum
              width. The unabbreviated name goes to assistive tech, which reads
              the header before every cell in the column. */}
          <Column
            className="px-1.5 text-right whitespace-normal"
            aria-label="Leg distance"
          >
            Leg Dist.
          </Column>
          {showWind ? (
            <Column
              className="px-1.5 text-right whitespace-normal"
              aria-label="Leg wind"
            >
              Leg Wind
            </Column>
          ) : null}
        </TableHeader>
        <TableBody>
          {xctsk.turnpoints.map((tp, i) => {
            const bearing = bearings[i - 1] ?? null;
            // The last turnpoint is the goal in GAP scoring even when the
            // xctsk leaves its type unset, so label it rather than blank.
            const role = tp.type ?? (i === lastIndex ? "GOAL" : null);
            const isExit = tp.type !== "TAKEOFF" && directions[i] === "exit";
            const legM = i >= 1 ? legs[i - 1] : undefined;
            // Composed from the parts rather than `withUnit`: a radius prints
            // briefing-style ("400m") everywhere else, which reads as one word
            // and would fight the "r." in front of it here. Metric whatever the
            // reader's distance unit — the FAI states cylinder radii in metres,
            // and so does the editor that sets them.
            const r = formatCylinderRadius(tp.radius);
            const radius = `${r.formatted} ${r.unit}`;
            const alt = tp.waypoint.altSmoothed
              ? formatAltitude(tp.waypoint.altSmoothed, { prefs: units }).withUnit
              : null;
            return (
              <Row
                key={i}
                className={i === highlightIndex ? "bg-muted" : undefined}
                onHoverChange={
                  onTurnpointHover
                    ? (hovered) => onTurnpointHover(hovered ? i : null)
                    : undefined
                }
                onAction={onTurnpointSelect ? () => onTurnpointSelect(i) : undefined}
              >
                <Cell className="px-1.5 align-top">
                  <div className="flex flex-col gap-1">
                    {role ? (
                      <span className="text-[11px] font-medium tracking-wide text-muted-foreground">
                        {role}
                      </span>
                    ) : null}
                    {isExit ? (
                      <span title="Exit: the route arrives from inside, so pilots cross it flying out">
                        <Badge variant="outline">Exit</Badge>
                      </span>
                    ) : null}
                  </div>
                </Cell>
                {/* Allowed to wrap: the kit's cells are nowrap, and this one's
                    second line made the column the widest on a phone. */}
                <Cell className="px-1.5 align-top whitespace-normal">
                  <div className="flex flex-col leading-tight">
                    <span className="font-medium">{tp.waypoint.name}</span>
                    {/* Cylinder radius (always) · the waypoint's ground
                        elevation (when the xctsk carries one — files without
                        an altitude come through as 0, shown as nothing rather
                        than a misleading sea-level reading).

                        Two bare lengths side by side say nothing about which
                        is which, so both are labelled — abbreviated for
                        sighted readers, in full for assistive tech, which
                        would otherwise read "r." and "amsl" as words.

                        On a narrow phone the line breaks after the "·" and
                        nowhere else: a figure is never parted from its unit
                        or its label. */}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      <span className="whitespace-nowrap">
                        <span className="sr-only">radius </span>
                        <span aria-hidden="true">r. </span>
                        {radius}
                        {alt ? <span aria-hidden="true"> ·</span> : null}
                      </span>
                      {alt ? (
                        <>
                          <span className="sr-only">, elevation</span>{" "}
                          <span className="whitespace-nowrap">
                            {alt}
                            <span className="sr-only"> above sea level</span>
                            <span aria-hidden="true"> amsl</span>
                          </span>
                        </>
                      ) : null}
                    </span>
                  </div>
                </Cell>
                <Cell className="px-1.5 text-right align-top tabular-nums">
                  {legM !== undefined ? (
                    formatDistance(legM, { decimals: 1, prefs: units }).withUnit
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </Cell>
                {showWind ? (
                  <Cell className="px-1.5 text-right align-top tabular-nums whitespace-normal">
                    {wind && bearing !== null ? (
                      <LegWindReading
                        wind={wind}
                        bearingDeg={bearing}
                        units={units}
                      />
                    ) : (
                      // Take-off has no leg into it, a very short leg has no
                      // direction worth the name, and a route the geometry
                      // could not be read off has neither.
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Cell>
                ) : null}
              </Row>
            );
          })}
        </TableBody>
      </Table>
      {totalM !== null ? (
        <div className="flex items-center justify-between border-t px-2 py-2 text-sm">
          <span className="text-muted-foreground">Optimized total</span>
          <span className="font-medium tabular-nums">
            {formatDistance(totalM, { decimals: 1, prefs: units }).withUnit}
          </span>
        </div>
      ) : null}
      {/* What the wind column IS. One vector for the whole task, over hours
          it names, said out loud: an unflown task has no per-leg timing to
          hang hourly wind on, so a reader must not take these for a forecast
          leg by leg. */}
      {showWind && wind ? (
        <p className="mt-1 px-2 text-xs text-muted-foreground">
          One modelled wind for{" "}
          {formatTimeRange(
            new Date(wind.fromMs).toISOString(),
            new Date(wind.toMs).toISOString(),
            timezone ?? undefined,
            mounted
          )}
          :{" "}
          {Math.round(wind.speedKmh * windSpeed.factor)} {windSpeed.unit} from{" "}
          {compassPoint(wind.fromDeg)},{" "}
          {wind.heightM !== null
            ? `at about ${formatAltitude(wind.heightM, { prefs: units }).withUnit}`
            : "at the surface"}
          . Each leg shows the headwind, tailwind or crosswind part of it.
          {hasShortLeg
            ? ` Legs under ${formatDistance(MIN_WIND_LEG_M, { decimals: 1, prefs: units }).withUnit} show none.`
            : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One leg's wind: the dominant component, the arrow for it, and the word.
 *
 * The magnitude is the DOMINANT component, so a headwind leg reports how much
 * wind is in its face rather than the raw wind speed, which would overstate
 * every leg but a straight upwind one. Head and tail are emphasised because
 * those are the legs that change a plan; a crosswind is a fact to know, not a
 * slog.
 */
function LegWindReading({
  wind,
  bearingDeg,
  units,
}: {
  wind: TaskWind;
  bearingDeg: number;
  units: UnitPreferences;
}) {
  const resolved = legWind(wind, bearingDeg);
  // The module works in km/h and converts at the display boundary, as the
  // weather charts do.
  const speed = unitDisplay("km/h", units);
  const magnitude = Math.round(
    (resolved.kind === "cross" ? resolved.crossKmh : Math.abs(resolved.alongKmh)) *
      speed.factor
  );

  return (
    <span
      className={cn(
        resolved.kind === "cross" ? "text-muted-foreground" : "font-medium"
      )}
    >
      {/* The reading wraps on a narrow screen — but only between the figure
          and the word for it. An arrow orphaned from its number, or "km/h" on
          a line of its own, is not a reading. */}
      <span className="whitespace-nowrap">
        <span aria-hidden="true">
          {resolved.kind === "head" ? "▲" : resolved.kind === "tail" ? "▼" : "↔"}
        </span>{" "}
        {magnitude} {speed.unit}
      </span>{" "}
      <span className="sr-only">{legWindWord(resolved.kind)}</span>
      <span aria-hidden="true">
        {resolved.kind === "head" ? "head" : resolved.kind === "tail" ? "tail" : "cross"}
      </span>
    </span>
  );
}
