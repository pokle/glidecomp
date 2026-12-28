/**
 * A flight in cross-section: height against time, over the ground that was
 * under the pilot.
 *
 * Climbs are a heavy line and everything between them a thin one, so the two
 * are told apart by weight as well as colour. The chart is tied to the map and
 * the slider under it: they are one moment, `scrubIndex`, and pressing the
 * chart sets it. A mouse over either shows the moment under it on both
 * (`pointed`). The range input under the plot is the same choice for a keyboard,
 * and says the height, which the map's slider does not.
 *
 * Client-only, as the track cleaning chart is: it draws the tracklog the page
 * downloads for the map. Without the ground it still draws the flight.
 */
import { useMemo } from "react";
import { fixAltitude, type IGCFix } from "@glidecomp/engine";
import { formatTimeInZone } from "../lib/time";
import { formatAltitude, unitDisplay, type UnitPreferences } from "../lib/units";
import {
  clockTicks,
  groundAt,
  groundRuns,
  heights,
  type FlightProfile as Profile,
} from "../score-detail/flight-profile";
import { usePointedMoment, type PointedMoment } from "../score-detail/pointed-moment";
import { nearestFixIndexByTime } from "../score-detail/TrackScrubber";
import { AxisUnit } from "./AxisTitle";
import { ChartReadout } from "./ChartReadout";
import { extent, linearScale, niceTicks } from "./scale";
import { approxTextWidth, truncateToWidth } from "./text-width";
import { decimateSeries, type Point } from "./track-cleaning";
import { useChartBox } from "./use-chart-box";
import { nearestPointerProps } from "./use-nearest-pointer";

export interface ProfileMark {
  ms: number;
  label: string;
}

/** Rows of turnpoint names over the plot. */
const MARK_ROWS = 2;

/**
 * Names over their lines, in the first row with room. The last turnpoint and
 * the start are placed first: they are the ends of the race. A name that fits
 * in neither row is left out; its line is drawn, and the leg list names it.
 */
export function placeMarks(
  marks: Array<{ x: number; label: string }>,
  fontSize: number,
  [left, right]: [number, number],
): Array<{ x: number; textX: number; label: string; row: number | null }> {
  const placed = marks.map(({ x, label }) => {
    const width = approxTextWidth(label, fontSize);
    const textX = Math.max(left, Math.min(right - width, x - width / 2));
    return { x, textX, label, width, row: null as number | null };
  });
  const gap = fontSize * 0.5;
  const last = placed.length - 1;
  for (const i of [last, ...placed.keys()].filter((k, at) => k >= 0 && (at === 0 || k !== last))) {
    const mark = placed[i];
    for (let row = 0; row < MARK_ROWS && mark.row === null; row++) {
      const clear = placed.every(
        (o) =>
          o.row !== row ||
          mark.textX >= o.textX + o.width + gap ||
          mark.textX + mark.width + gap <= o.textX,
      );
      if (clear) mark.row = row;
    }
  }
  return placed.map(({ x, textX, label, row }) => ({ x, textX, label, row }));
}

function path(points: Point[], x: (v: number) => number, y: (v: number) => number): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`)
    .join("");
}

export function FlightProfile({
  fixes,
  profile,
  ground,
  marks,
  shade,
  scrubIndex,
  onScrub,
  pointed,
  timezone,
  units,
  summary,
}: {
  fixes: IGCFix[];
  profile: Profile;
  /** Height of the ground at each of `profile.ground`; null while it loads
   * or when it could not be had. */
  ground: (number | null)[] | null;
  marks: ProfileMark[];
  /** The leg to shade. */
  shade: { fromMs: number; toMs: number } | null;
  scrubIndex: number | null;
  onScrub: (index: number | null) => void;
  /** What a mouse is over, here or on the map. */
  pointed: PointedMoment;
  timezone: string | null;
  units: UnitPreferences;
  /** The reading in a sentence: the drawing's name. */
  summary: string;
}) {
  const { ref, box } = useChartBox();
  const { width: W, fontSize: em } = box;
  const hovered = usePointedMoment(pointed);
  const { fromIndex, toIndex } = profile;

  const runs = useMemo(
    () => (ground ? groundRuns(profile.ground, ground) : []),
    [profile, ground],
  );

  const plot = {
    left: Math.round(em * 3.4),
    right: W - 6,
    top: Math.round(em * (marks.length > 0 ? 1.4 * MARK_ROWS + 0.6 : 1.5)),
    bottom: 0,
  };
  const plotHeight = Math.round(Math.max(em * 11, Math.min(W * 0.34, em * 18)));
  plot.bottom = plot.top + plotHeight;
  const H = plot.bottom + Math.round(em * 1.8);

  const lines = useMemo(() => {
    const buckets = Math.max(60, Math.round((W - 50) / 2));
    const span = toIndex - fromIndex || 1;
    return {
      all: decimateSeries(heights(fixes, fromIndex, toIndex), buckets),
      climbs: profile.climbs.map((c) =>
        decimateSeries(
          heights(fixes, c.startIndex, c.endIndex),
          Math.max(4, Math.round((buckets * (c.endIndex - c.startIndex)) / span)),
        ),
      ),
    };
  }, [fixes, profile, fromIndex, toIndex, W]);

  const t0 = fixes[fromIndex].time;
  const t1 = fixes[toIndex].time;
  const [low, high] = extent([
    ...lines.all.map((p) => p[1]),
    ...runs.flatMap((r) => r.map((p) => p[1])),
  ]) ?? [0, 1];
  const pad = Math.max(20, (high - low) * 0.05);
  const x = linearScale([t0, t1], [plot.left, plot.right]);
  const y = linearScale([low - pad, high + pad], [plot.bottom, plot.top]);

  const display = unitDisplay("m", units);
  const heightTicks = niceTicks(
    [(low - pad) * display.factor, (high + pad) * display.factor],
    4,
  );
  const wall = (ms: number) => formatTimeInZone(ms, timezone ?? undefined);
  const timeTicks = clockTicks([t0, t1], Math.floor((plot.right - plot.left) / (em * 3.6)));

  const halfTime = approxTextWidth("00:00", em) / 2;

  const placed = placeMarks(
    marks.map((m) => ({
      x: x(m.ms),
      label: truncateToWidth(m.label, em, em * 7),
    })),
    em,
    [plot.left, plot.right],
  );

  const altitude = (m: number) => formatAltitude(m, { prefs: units }).withUnit;
  const describe = (index: number): string => {
    const fix = fixes[index];
    const h = fixAltitude(fix);
    const under = groundAt(runs, fix.time);
    const climbing = profile.climbs.some((c) => index >= c.startIndex && index <= c.endIndex);
    return [
      wall(fix.time),
      altitude(h),
      ...(under !== null ? [`about ${altitude(Math.max(0, h - under))} above the ground`] : []),
      ...(profile.coarseSeconds === null ? [climbing ? "climbing" : "between climbs"] : []),
    ].join(", ");
  };

  const clamp = (i: number) => Math.max(fromIndex, Math.min(toIndex, i));
  const chosen = scrubIndex === null ? null : clamp(scrubIndex);
  const shown = hovered !== null ? clamp(hovered) : chosen;
  const cursor = shown === null ? null : fixes[shown];

  const nearest = (px: number) => {
    const share = (px - plot.left) / (plot.right - plot.left);
    const ms = t0 + Math.max(0, Math.min(1, share)) * (t1 - t0);
    return { index: clamp(nearestFixIndexByTime(fixes, ms)), distance: 0 };
  };
  const pick = (index: number) => onScrub(index >= toIndex ? null : index);

  return (
    <div>
      <ChartReadout prompt="Select a moment to read the height." lines={2}>
        {shown === null ? null : describe(shown)}
      </ChartReadout>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 h-auto w-full cursor-pointer select-none"
        role="img"
        aria-label={summary}
        {...nearestPointerProps({
          viewBoxWidth: W,
          nearest,
          onHover: pointed.set,
          onPick: (i) => {
            pointed.set(null);
            pick(i);
          },
        })}
      >
        <g aria-hidden fontSize={em}>
          {shade ? (
            <rect
              data-shade
              x={x(Math.max(t0, shade.fromMs))}
              y={plot.top}
              width={Math.max(1, x(Math.min(t1, shade.toMs)) - x(Math.max(t0, shade.fromMs)))}
              height={plotHeight}
              className="fill-primary/15"
            />
          ) : null}
          {heightTicks.map((t) => (
            <g key={t}>
              <line
                x1={plot.left}
                x2={plot.right}
                y1={y(t / display.factor)}
                y2={y(t / display.factor)}
                className="stroke-border"
                strokeWidth={1}
              />
              <text
                x={plot.left - em * 0.5}
                y={y(t / display.factor) + em * 0.35}
                textAnchor="end"
                className="fill-muted-foreground tabular-nums"
              >
                {t}
              </text>
            </g>
          ))}
          <AxisUnit left={plot.left} top={plot.top} fontSize={em}>
            {display.unit}
          </AxisUnit>
          {runs.map((run, i) => (
            <g key={i} data-ground>
              <path
                d={`${path(run, x, y)}L${x(run[run.length - 1][0]).toFixed(1)} ${plot.bottom}L${x(
                  run[0][0],
                ).toFixed(1)} ${plot.bottom}Z`}
                className="fill-muted-foreground/25"
              />
              <path
                d={path(run, x, y)}
                fill="none"
                strokeWidth={1}
                className="stroke-muted-foreground"
              />
            </g>
          ))}
          {placed.map((m, i) => (
            <g key={i}>
              <line
                x1={m.x}
                x2={m.x}
                y1={m.row === null ? plot.top : m.row * em * 1.4 + em * 1.2}
                y2={plot.bottom}
                className="stroke-muted-foreground"
                strokeWidth={1}
                strokeDasharray="2 3"
              />
              {m.row !== null ? (
                <text x={m.textX} y={m.row * em * 1.4 + em} className="fill-foreground">
                  {m.label}
                </text>
              ) : null}
            </g>
          ))}
          <path
            d={path(lines.all, x, y)}
            fill="none"
            strokeWidth={1.25}
            strokeLinejoin="round"
            className="stroke-foreground"
          />
          {lines.climbs.map((c, i) => (
            <path
              key={i}
              data-climb
              d={path(c, x, y)}
              fill="none"
              strokeWidth={3.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="stroke-primary"
            />
          ))}
          {timeTicks.map((t) => (
            <text
              key={t}
              x={Math.max(plot.left + halfTime, Math.min(plot.right - halfTime, x(t)))}
              y={plot.bottom + em * 1.4}
              textAnchor="middle"
              className="fill-muted-foreground tabular-nums"
            >
              {wall(t).slice(0, 5)}
            </text>
          ))}
          {cursor ? (
            <g>
              <line
                x1={x(cursor.time)}
                x2={x(cursor.time)}
                y1={plot.top}
                y2={plot.bottom}
                className="stroke-foreground"
                strokeWidth={1}
              />
              <circle
                cx={x(cursor.time)}
                cy={y(fixAltitude(cursor))}
                r={5}
                className="fill-foreground stroke-card"
                strokeWidth={2}
              />
            </g>
          ) : null}
        </g>
      </svg>
      <input
        type="range"
        min={fromIndex}
        max={toIndex}
        step={1}
        value={chosen ?? toIndex}
        aria-label="Moment on the height chart"
        aria-valuetext={describe(chosen ?? toIndex)}
        onChange={(e) => pick(Number(e.currentTarget.value))}
        style={{ marginLeft: plot.left, width: `calc(100% - ${plot.left}px)` }}
        className="block h-6 accent-primary pointer-coarse:h-11 print:hidden"
      />
    </div>
  );
}
