/**
 * The diagram of an open-distance task: the country round the launch.
 *
 * A race task has a route to draw. An open-distance task has one take-off
 * cylinder, so TaskDiagram shows a ring and a name, and says nothing of what
 * the task is: fly any way you like, as far as you can. This draws what a
 * pilot reads the day by instead:
 *
 * - **rings** at round distances from the cylinder's edge, each a line of
 *   equal score;
 * - **the comp's waypoints**, which on these comps are the landmarks pilots
 *   know where they are by: towns, lakes, hills;
 * - **the wind**, which decides which way the view opens;
 * - **the flights**, once the task is scored: each pilot's scored line from
 *   the cylinder's edge to their furthest point, the furthest one named;
 * - **the tracklogs**, once the browser has them (use-open-distance-tracks.ts):
 *   each pilot's track in place of their straight line, the furthest flight's
 *   darker and heavier, on top. A flight with no tracklog (a manual flight)
 *   keeps its straight line.
 *
 * Which of those exist changes through a comp day, and the drawing follows:
 * the full circle before there is a forecast, the downwind sector once there
 * is one, and the same sector with the field drawn on it after scoring. The
 * rules are in open-distance-diagram-layout.ts, which this only renders.
 *
 * Like TaskDiagram it is a diagram and not a map, monochrome, and one image
 * to a screen reader: its accessible name is its reading in a sentence, and
 * the exact figures are in the scores below it. Shape carries the role, never
 * colour: a cross is a waypoint, a dot ends a flight, a ringed dot is the
 * launch.
 *
 * SSR-safe: geometry comes from the pure layout module and coordinates are
 * rounded, so the server and the browser emit the same markup. The flights
 * and the wind arrive with the page's own data and may be absent on the
 * first paint; the diagram is complete without them. The tracklogs never
 * reach the server at all: they are fetched after hydration and swapped in.
 */
import { useMemo } from "react";
import type { XCTask } from "@glidecomp/engine";
import { cn } from "@/react/lib/utils";
import { useUnits } from "../lib/units";
import { unitDisplay } from "../analysis/units";
import { CHART_LABEL_PX, useChartLabelSize } from "@/react/charts/use-chart-label-size";
import { WindRose, windRoseText } from "./TaskDiagram";
import {
  buildOpenDistanceDiagram,
  OPEN_DISTANCE_DIAGRAM,
  type OpenDistanceFlight,
  type OpenDistanceLabel,
  type OpenDistanceTrack,
  type OpenDistanceWaypoint,
} from "./open-distance-diagram-layout";

// Shared with the results record, which draws the same diagram on paper.
const {
  width: WIDTH,
  height: HEIGHT,
  padding: PADDING,
  dotRadius: DOT_RADIUS,
  lineWidth: LINE_WIDTH,
  labelMaxChars: LABEL_MAX_CHARS,
} = OPEN_DISTANCE_DIAGRAM;
/** Rough mean glyph advance, as the layout assumes it. */
const GLYPH_ADVANCE = 0.58;

export interface OpenDistanceDiagramProps {
  task: XCTask;
  /** The comp's waypoint set. Empty when it has none, or it has not arrived. */
  waypoints: OpenDistanceWaypoint[];
  /** The day's modelled wind, or null before there is weather. */
  wind?: { fromDeg: number; speedKmh: number } | null;
  /** Every scored flight that left the take-off cylinder. */
  flights?: OpenDistanceFlight[];
  /**
   * Each pilot's tracklog, or null before they arrive (and always on the
   * server). Drawn in place of each traced flight's straight line.
   */
  tracks?: readonly OpenDistanceTrack[] | null;
  className?: string;
}

const NO_FLIGHTS: OpenDistanceFlight[] = [];

export function OpenDistanceDiagram({
  task,
  waypoints,
  wind = null,
  flights = NO_FLIGHTS,
  tracks = null,
  className,
}: OpenDistanceDiagramProps) {
  const units = useUnits();
  const distance = unitDisplay("km", units);
  const speed = unitDisplay("km/h", units);
  // Names are painted at the footnote size whatever width the pane is drawn
  // at, so the layout has to know that size to find them room (issue #860).
  // Rounded, so the server and the browser agree on every coordinate.
  const measured = useChartLabelSize(WIDTH, CHART_LABEL_PX.footnote);
  const fontSize = round2(measured.fontSize);

  const formatDistance = (metres: number) =>
    `${((metres / 1000) * distance.factor).toFixed(1)} ${distance.unit}`;

  const layout = useMemo(
    () =>
      buildOpenDistanceDiagram(
        { task, waypoints, windFromDeg: wind?.fromDeg ?? null, flights, tracks: tracks ?? undefined },
        {
          width: WIDTH,
          height: HEIGHT,
          padding: PADDING,
          labelFontSize: fontSize,
          dotRadius: DOT_RADIUS,
          ringUnitMetres: 1000 / distance.factor,
          ringLabel: (value) => `${value} ${distance.unit}`,
          flightLabel: (flight) =>
            `${flight.name} · ${((flight.distanceM / 1000) * distance.factor).toFixed(1)} ${distance.unit}`,
          labelMaxChars: LABEL_MAX_CHARS,
          reserved: wind
            ? {
                // The rose and its words, as WindRose lays them out.
                width:
                  fontSize * 3.2 +
                  windRoseText(wind, speed).length * GLYPH_ADVANCE * fontSize * 0.92 +
                  2,
                height: fontSize * 3,
              }
            : null,
        }
      ),
    // The unit objects are rebuilt each render; their fields are what count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [task, waypoints, wind, flights, tracks, fontSize, distance.factor, distance.unit, speed.factor, speed.unit]
  );

  if (!layout) return null;

  const { launch } = layout;
  const traced = new Set(layout.tracks.map((t) => t.id));
  const bestTrack = layout.tracks.find((t) => t.best) ?? null;
  const best = flights.length > 0 && layout.flights.length > 0 ? layout.flights[0] : null;
  const bestFlight = best ? flights.find((f) => f.id === best.id) : undefined;

  // The reading, in a sentence (interaction guide 3.13). The exact figures
  // are the scores table further down the page.
  const sentences = [`Open distance from ${launch.name}: fly in any direction, as far as you can.`];
  if (wind) sentences.push(`Wind ${windRoseText(wind, speed)}.`);
  if (layout.waypoints.length > 0) {
    sentences.push(
      `${layout.waypoints.length} ${layout.waypoints.length === 1 ? "waypoint" : "waypoints"} shown` +
        (layout.reach > 0 ? `, with rings out to ${layout.reach} ${distance.unit}.` : ".")
    );
  }
  if (bestFlight) {
    sentences.push(
      `${layout.flights.length} ${layout.flights.length === 1 ? "flight" : "flights"} drawn; ` +
        `the furthest is ${bestFlight.name}, ${formatDistance(bestFlight.distanceM)}.`
    );
  }

  return (
    <svg
      ref={measured.svgRef}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      width={layout.width}
      height={layout.height}
      className={cn("text-foreground", className)}
      role="img"
      aria-label={sentences.join(" ")}
      data-view={layout.view}
      data-tracks={layout.tracks.length}
    >
      {/* Rings run past the frame and nothing clips them explicitly: an
          outermost <svg> clips to its viewport already (see TaskDiagram). */}
      <g fill="none" stroke="currentColor">
        {layout.rings.map((ring) => (
          <circle
            key={`ring-${ring.value}`}
            cx={launch.center.x}
            cy={launch.center.y}
            r={ring.radius}
            strokeWidth={0.75}
            strokeOpacity={ring.major ? 0.4 : 0.2}
            strokeDasharray={ring.major ? "2 3" : "1 4"}
          />
        ))}

        {/* Waypoints: a cross each. One with no room for its name is fainter,
            and still dark enough to be seen (3:1). */}
        {layout.waypoints.map((w, i) => (
          <path
            key={`wp-${i}`}
            data-waypoint={w.name}
            d={`M${round2(w.x - 2.6)} ${w.y} H${round2(w.x + 2.6)} M${w.x} ${round2(w.y - 2.6)} V${round2(w.y + 2.6)}`}
            strokeWidth={1}
            strokeLinecap="round"
            strokeOpacity={w.label ? 0.8 : 0.55}
          />
        ))}

        {/* The tracklogs, once the browser has them: one path per pilot, in
            the muted ink at full strength so a lone track still meets 3:1
            against the panel in both themes. A screen pixel wide at every
            width (non-scaling), so a phone's narrower drawing does not thin
            them to nothing. The furthest flight's is drawn with its dot,
            below. */}
        {layout.tracks.length > 0 ? (
          <g
            stroke="var(--muted-foreground)"
            strokeWidth={1}
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            {layout.tracks.map((t) =>
              t.best ? null : (
                <path
                  key={`track-${t.id}`}
                  data-track={t.id}
                  d={trackPath(t.points)}
                  vectorEffect="non-scaling-stroke"
                />
              )
            )}
          </g>
        ) : null}

        {/* The field: a line to each pilot's furthest point, drawn as a
            tracklog is (the muted ink, full strength, a screen pixel wide),
            so it meets 3:1 in both themes and does not change weight when the
            tracks arrive. The furthest flight in the weight a race task's
            route is drawn in, last, so it lies on top. A flight with a
            tracklog drawn above keeps only its dot here. */}
        {[...layout.flights].reverse().map((f) => (
          <g key={`flight-${f.id}`} data-flight={f.id}>
            {f.best && bestTrack ? (
              <path
                data-track={bestTrack.id}
                d={trackPath(bestTrack.points)}
                strokeWidth={2}
                strokeOpacity={0.9}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : traced.has(f.id) ? null : f.best ? (
              <path
                d={`M${f.from.x} ${f.from.y} L${f.to.x} ${f.to.y}`}
                strokeWidth={LINE_WIDTH}
                strokeOpacity={0.9}
                strokeLinecap="round"
              />
            ) : (
              <path
                d={`M${f.from.x} ${f.from.y} L${f.to.x} ${f.to.y}`}
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <circle
              cx={f.to.x}
              cy={f.to.y}
              r={f.best ? DOT_RADIUS : 1.5}
              fill="currentColor"
              fillOpacity={f.best ? 1 : 0.6}
              stroke="none"
            />
          </g>
        ))}

        {/* The launch: its cylinder to scale where that can be seen, and the
            dot a turnpoint has. */}
        {launch.showCylinder ? (
          <circle
            cx={launch.center.x}
            cy={launch.center.y}
            r={launch.radius}
            strokeWidth={0.75}
            strokeOpacity={0.55}
            fill="var(--background)"
          />
        ) : null}
        <circle
          cx={launch.center.x}
          cy={launch.center.y}
          r={DOT_RADIUS}
          fill="currentColor"
          stroke="none"
        />
      </g>

      {wind ? <WindRose wind={wind} fontSize={fontSize} /> : null}

      {/* Lettering last, with a background-coloured halo, so a name crossing
          a ring or a flight stays readable. */}
      {layout.rings.map((ring) =>
        ring.label ? (
          <Lettering key={`ring-label-${ring.value}`} label={ring.label} fontSize={fontSize} muted />
        ) : null
      )}
      {layout.waypoints.map((w, i) =>
        w.label ? <Lettering key={`wp-label-${i}`} label={w.label} fontSize={fontSize} /> : null
      )}
      {launch.label ? <Lettering label={launch.label} fontSize={fontSize} strong /> : null}
      {layout.bestLabel ? <Lettering label={layout.bestLabel} fontSize={fontSize} strong /> : null}
    </svg>
  );
}

/** One name, painted over the geometry with a halo. */
function Lettering({
  label,
  fontSize,
  strong = false,
  muted = false,
}: {
  label: OpenDistanceLabel;
  fontSize: number;
  /** The launch and the furthest flight: what the eye should find first. */
  strong?: boolean;
  /** Ring distances: the scale, which recedes behind the names. */
  muted?: boolean;
}) {
  return (
    <text
      x={label.x}
      y={label.y}
      textAnchor={label.anchor}
      fontSize={fontSize}
      className={cn(
        "select-none fill-current",
        strong ? "font-semibold" : "font-normal",
        muted ? "tabular-nums" : null
      )}
      fillOpacity={strong ? 1 : muted ? 0.7 : 0.85}
      style={{
        paintOrder: "stroke",
        stroke: "var(--background)",
        strokeWidth: round2(fontSize * 0.3),
        strokeLinejoin: "round",
      }}
    >
      {label.text}
    </text>
  );
}

/** One tracklog as an SVG path: a move, then a line to each kept point. */
function trackPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  let d = `M${points[0].x} ${points[0].y}L`;
  for (let i = 1; i < points.length; i++) d += `${i > 1 ? " " : ""}${points[i].x} ${points[i].y}`;
  return d;
}

/** Two decimals: below what an SVG can show, and the same on the server. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
