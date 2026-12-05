/**
 * Metric value against published rank — Spearman ρ made visible.
 *
 * The separation ranking reduces each metric to one coefficient; this scatter
 * is the evidence behind it. A ρ of −0.6 can be a clean monotone trend, two
 * gaggle-shaped clusters, or one outlier doing all the work, and only the
 * dots can tell you which.
 *
 * Rank 1 renders at the TOP so "up is better" everywhere on the page. Hand-
 * rolled SVG, no chart library: see charts/chart-utils.ts for why.
 *
 * Trend curve: a local-quadratic LOESS fit (chart-utils `loessTrend`) traces
 * the shape the ρ is claiming — but ONLY where ρ clears its noise floor. A
 * curve is a strong claim: the eye follows it and stops reading the dots,
 * so drawing one through scatter that shuffled ranks reproduce would
 * manufacture a finding. Where it is withheld the caption says why, rather
 * than leaving a silent absence.
 *
 * Labelling: the best/worst three pilots and the value extremes are named
 * permanently (selective direct labels); the selected or pinned dot is named
 * in place; and an opt-in checkbox labels every pilot, growing the chart
 * vertically so the names have room. In label-everyone mode the special
 * labels go bold to stand out of the crowd.
 *
 * Selecting a dot: a tap, a click or a finger dragged across chooses the dot
 * nearest the pointer (`charts/use-nearest-pointer.ts`), and a mouse moving
 * near a dot does the same as a hover. Until issue #860 a dot answered only
 * a mouse on its own 24-unit halo, about 14px across on a phone.
 *
 * Accessibility: the figure carries a caption stating the statistics in
 * words; every dot is a focusable element with the pilot's name/value/rank as
 * its accessible name, arrow keys walk the dots in rank order, and the family
 * tables below the page remain the full data equivalent. A readout line above
 * the plot names the selected dot for sighted users.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/react/lib/utils";
import { Checkbox } from "@/react/rac/checkbox";
import {
  formatMetricValue,
  type TaskAnalysisReport,
  type MetricReport,
} from "../types";
import { formatShownRho, unitWords, verdictWords } from "../units";
import { usePilotHighlight } from "../PilotHighlightContext";
import { PilotHighlightMark } from "../PilotHighlightMark";
import {
  axisTitleFor,
  extent,
  linearScale,
  loessTrend,
  niceTicks,
  polylineExtent,
  spreadLabels,
} from "./chart-utils";
// Re-exported where it grew up, so RankScatter's own tests and any reader
// that knows it from here are unchanged by the move to chart-utils.
export { axisTitleFor };
import { notableExcludedRanks, notableRanksPhrase } from "../exclusions";
import { XAxisTitle, YAxisTitle } from "@/react/charts/AxisTitle";
import { ChartReadout } from "@/react/charts/ChartReadout";
import { approxTextWidth, truncateToWidth } from "@/react/charts/text-width";
import { nearestPoint } from "@/react/charts/nearest";
import { focusMark, nearestPointerProps } from "@/react/charts/use-nearest-pointer";

const W = 560;
/** The plot's viewBox width — the unit `minHeight` is expressed in, so a
 * caller sizing the chart against a measured box can ask for the matching
 * aspect without hardcoding this number twice. */
export const SCATTER_WIDTH = W;
const BASE_H = 316;
// left fits the rank ticks AND the rotated y-axis title; bottom fits the x
// ticks and the x-axis title beneath them. Both grew when the axes were
// titled — BASE_H grew with them so the plot itself did not shrink.
const MARGIN = { top: 10, right: 16, bottom: 42, left: 52 };

/**
 * ViewBox font-size that renders at the document's body size (1rem) once the
 * SVG is scaled to its CSS width. `text-[10px]` is 10 viewBox units, so on a
 * 360px-wide pane it paints at ~6px — unreadable, which is why the names
 * looked like a smudge on both phone and desktop. Measuring the drawn width
 * and asking for `bodyPx * W / cssWidth` is the same conversion minHeight
 * uses for the rank axis.
 */
function useBodySizedLabel(viewBoxWidth: number): {
  svgRef: (el: SVGSVGElement | null) => void;
  fontSize: number;
} {
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [fontSize, setFontSize] = useState(16);
  useEffect(() => {
    if (!svgEl || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const w = svgEl.getBoundingClientRect().width;
      if (w <= 0) return;
      const body =
        typeof window !== "undefined"
          ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
          : 16;
      setFontSize((body * viewBoxWidth) / w);
    };
    const observer = new ResizeObserver(update);
    observer.observe(svgEl);
    update();
    return () => observer.disconnect();
  }, [svgEl, viewBoxWidth]);
  return { svgRef: setSvgEl, fontSize };
}

interface ScatterPoint {
  trackFile: string;
  name: string;
  rank: number;
  value: number;
}

/** Where the drawn trend curve starts and ends, in ranks (already clamped to
 * the rank axis and rounded). Null when no curve is drawn. */
export interface TrendEnds {
  startRank: number;
  endRank: number;
}

/** The caption's statistics-in-words, shared with the accessible name.
 * Exported for tests. `excludedTopRanks` — top-3 leaderboard ranks among the
 * unplotted pilots — turns a silent absence into information: a ρ over a
 * subpopulation that excludes the winner must say so, because "not
 * applicable" for the best pilots is often structural, not random (a race
 * leader ends gaggles rather than leaving them). */
export function captionText(
  metric: MetricReport,
  excluded: number,
  excludedTopRanks: number[] = [],
  trend: TrendEnds | null = null,
): string {
  const c = metric.correlation;
  const parts: string[] = [];
  if (c) {
    // verdictWords, not the raw token: this caption sits under the chart the
    // ranking's chip links to, and the two must say the same thing.
    // The figure is the reader's: positive is more of the behaviour going
    // with doing well (units.ts, shownRho). The sentences below still decide
    // on the engine's sign.
    parts.push(
      `Strength ${formatShownRho(c.rho)} (${verdictWords(c.verdict)}, ${c.n} pilot${c.n === 1 ? "" : "s"}).`
    );
    if (metric.direction === "neutral") {
      parts.push(
        c.rho === 0
          ? "This one can pay either way, and there was no lean here."
          : `This one can pay either way. Here, larger values went with ${
              c.rho < 0 ? "better" : "worse"
            } ranks.`
      );
    } else {
      // Rank 1 is at the top and numerically smallest, so ρ < 0 means larger
      // values went with better ranks — the dots gather top-right. The
      // gathering sentence must follow the OBSERVED sign, not the registry's
      // higher/lower prior: on the day a metric runs against expectation the
      // caption has to say so, not describe the day it expected to see.
      const expected = metric.direction === "higher" ? "More" : "Less";
      if (c.rho === 0) {
        parts.push(`${expected} is expected to be better here, but there was no lean either way.`);
      } else {
        const gatherRight = c.rho < 0;
        const side = gatherRight ? "right" : "left";
        const asExpected = (metric.direction === "higher") === gatherRight;
        parts.push(
          asExpected
            ? `${expected} is expected to be better here, and it was: top ranks gather to the ${side}.`
            : `${expected} is expected to be better here, but this task ran the other way: top ranks gather to the ${side}.`
        );
      }
    }
  } else {
    parts.push("Too few pilots have a value to compare with the ranks. Read the dots, not a trend.");
  }
  // The curve, and — just as important — why there isn't one. A curve fitted
  // through dots whose ρ is indistinguishable from shuffled ranks would draw
  // a shape out of luck and be believed, so the absence gets stated rather
  // than left for the reader to notice.
  if (trend) {
    parts.push(
      `The curve is a trend fitted through the dots: left to right it runs from about rank ${
        trend.startRank
      } to about rank ${trend.endRank}.`
    );
  } else if (c && (c.verdict === "within noise" || c.verdict === "n too small")) {
    parts.push(
      c.verdict === "n too small"
        ? "There is no trend curve. Too few pilots have a value to fit one that means anything."
        : "There is no trend curve. This pattern could be chance, so a curve here would follow luck."
    );
  }
  if (excluded > 0) {
    const notable =
      excludedTopRanks.length > 0
        ? `, including ${notableRanksPhrase(excludedTopRanks)}`
        : "";
    parts.push(
      `${excluded} pilot${excluded === 1 ? " has" : "s have"} no value and ${
        excluded === 1 ? "is" : "are"
      } not plotted${notable}.`
    );
  }
  return parts.join(" ");
}


export function RankScatter({
  metric,
  pilots,
  showAllLabels = false,
  onShowAllLabelsChange,
  minHeight,
}: {
  metric: MetricReport;
  pilots: TaskAnalysisReport["pilots"];
  /** Name every dot (bolding the special ones). Owned by the caller so the
   * choice survives switching metrics. */
  showAllLabels?: boolean;
  onShowAllLabelsChange?: (value: boolean) => void;
  /**
   * Floor for the viewBox height, in the same units as {@link W}. The plot is
   * always drawn {@link W} wide and scales to whatever CSS width it is given,
   * so its aspect ratio decides how much of a tall box it can use: at the
   * default {@link BASE_H} a phone-width chart is ~190px tall no matter how
   * much screen is free. Callers that want the rank axis to spend the screen
   * (the ranking pane, the full-size chart page) measure their box and pass
   * the height that matches its aspect.
   *
   * A floor, never a cap: below BASE_H the axis labels and the spread-out
   * pilot names stop fitting, so a smaller request is ignored.
   */
  minHeight?: number;
}) {
  // Join by trackFile, never by array index (project rule) — and sort by
  // rank so arrow keys read the leaderboard top-down.
  const points = useMemo<ScatterPoint[]>(() => {
    const valueByTrack = new Map(metric.perPilot.map((p) => [p.trackFile, p.value]));
    return pilots
      .flatMap((p) => {
        const value = valueByTrack.get(p.trackFile);
        return value === null || value === undefined || !Number.isFinite(value)
          ? []
          : [{ trackFile: p.trackFile, name: p.pilotName, rank: p.rank, value }];
      })
      .sort((a, b) => a.rank - b.rank);
  }, [metric, pilots]);

  // The trend curve, in data space (value → rank) — memoised because it is
  // real arithmetic and every hover re-renders this component.
  //
  // The noise floor is the gate: a curve is a strong claim (the eye follows
  // it and stops reading the dots), so one is only drawn where ρ says there
  // is a monotone relationship to follow. 'within noise' and 'n too small'
  // get dots alone — a shape traced through scatter that shuffled ranks
  // reproduce 5% of the time is an invitation to see a finding that isn't
  // there. The caption says why it is missing (captionText).
  const trend = useMemo(() => {
    const c = metric.correlation;
    if (!c || c.verdict === "within noise" || c.verdict === "n too small") return null;
    return loessTrend(
      points.map((p) => p.value),
      points.map((p) => p.rank)
    );
  }, [metric.correlation, points]);

  const [focusIndex, setFocusIndex] = useState(0);
  const [focusedTrack, setFocusedTrack] = useState<string | null>(null);
  const [hoveredTrack, setHoveredTrack] = useState<string | null>(null);
  const dotRefs = useRef<(SVGGElement | null)[]>([]);
  // Page-wide pilot highlight (no-op outside the provider): selecting a dot
  // lights the pilot up in the heatmap and tables, and vice versa.
  const { highlight, setHighlight } = usePilotHighlight();
  const { svgRef, fontSize } = useBodySizedLabel(W);
  const labelGap = fontSize + 4;
  const xAxisTitle = axisTitleFor(metric).replace(/ \(([^)]+)\)$/, "\n($1)");
  const xTitleLines = xAxisTitle.includes("\n") ? 2 : 1;
  // Room for body-sized ticks and axis titles. The constants below were
  // fitted to 10 viewBox-unit type; growing them with fontSize is what
  // keeps "30" and "rank — 1 is the winner" on the page. A second x-title
  // line (the unit in words) is what stops a phone-width chart clipping
  // "kilometres per hour" off both sides.
  const margin = {
    // The top-ranked pilot's name sits at the top of the plot, and a line of
    // body-sized type is taller than the 10 units this margin was cut for:
    // its ascenders were sliced off by the frame.
    top: Math.max(MARGIN.top, Math.round(fontSize * 0.65)),
    right: MARGIN.right,
    bottom: Math.max(
      MARGIN.bottom,
      Math.round(fontSize * (1.2 + 1.15 * xTitleLines) + 8)
    ),
    left: Math.max(MARGIN.left, Math.round(fontSize * 2.8 + 8)),
  };

  const excluded = pilots.length - points.length;
  const maxRank = Math.max(...pilots.map((p) => p.rank), 1);
  // Clamped into the rank axis: local quadratic regression extrapolates at
  // the edges, and "rank 0.4" is not a thing that exists.
  const trendRanks = trend?.map((p) => ({
    x: p.x,
    y: Math.min(maxRank, Math.max(1, p.y)),
  }));
  const caption = captionText(
    metric,
    excluded,
    notableExcludedRanks(pilots, metric.perPilot),
    trendRanks && trendRanks.length > 0
      ? {
          startRank: Math.round(trendRanks[0].y),
          endRank: Math.round(trendRanks[trendRanks.length - 1].y),
        }
      : null
  );

  if (points.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No pilot has a usable value for this behaviour, so there is nothing to plot.
      </p>
    );
  }

  // Naming everyone needs a row of vertical space per pilot, so the chart
  // grows instead of the labels compressing into an unreadable pile. The
  // caller's floor (the full-size chart page's measured aspect) comes in on
  // the same max(): whichever wants more room wins.
  const height = Math.max(
    BASE_H + (margin.bottom - MARGIN.bottom) + (margin.top - MARGIN.top),
    minHeight ?? 0,
    showAllLabels ? margin.top + margin.bottom + points.length * labelGap + 16 : 0
  );
  const plot = {
    left: margin.left,
    right: W - margin.right,
    top: margin.top,
    bottom: height - margin.bottom,
  };

  const xDomain = extent(points.map((p) => p.value))!;
  const x = linearScale(xDomain, [plot.left + 10, plot.right - 10]);
  const y = linearScale([1, maxRank], [plot.top + 8, plot.bottom - 8]);

  const trendPixels = trendRanks?.map((p) => ({ x: x(p.x), y: y(p.y) }));
  const trendPath = trendPixels
    ? `M${trendPixels.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L")}`
    : null;
  const trendEnd = trendRanks?.[trendRanks.length - 1];
  // The curve's one label, at its right-hand end. It sits on the side of the
  // curve AWAY from rank 1, because the permanent top-3 names live up there
  // and the curve's better-ranked end usually points straight at them. And
  // it sits clear of the curve along its whole width: at this type size a
  // fixed offset from the end point put the word on the line it names.
  const trendLabel = (() => {
    const end = trendPixels?.[trendPixels.length - 1];
    if (!trendEnd || !end || !trendPixels) return null;
    const right = end.x - fontSize * 0.4;
    const width = approxTextWidth("trend", fontSize) * 1.1;
    const extent = polylineExtent(trendPixels, right - width, end.x) ?? {
      min: end.y,
      max: end.y,
    };
    const below = trendEnd.y < maxRank / 2;
    const baseline = below ? extent.max + fontSize * 1.05 : extent.min - fontSize * 0.45;
    return {
      x: right,
      y: Math.min(plot.bottom - fontSize * 0.3, Math.max(plot.top + fontSize * 0.9, baseline)),
    };
  })();

  const xTicks = niceTicks(xDomain, 5);
  // Rank ticks: always show 1 (it is the whole point of the axis), then
  // whatever whole-number steps fit.
  const yTicks = [
    1,
    ...niceTicks([1, maxRank], 4).filter((t) => Number.isInteger(t) && t !== 1),
  ];

  // The always-on labels: the best and worst three plotted pilots, plus the
  // value extremes regardless of rank — "flew the fastest, still ranked
  // 15th" is exactly the kind of outlier the scatter exists to surface.
  // Points are rank-sorted, so the strict comparisons resolve a tied extreme
  // to its best-ranked pilot, and the Set dedupes overlaps.
  let minIdx = 0;
  let maxIdx = 0;
  points.forEach((p, i) => {
    if (p.value < points[minIdx].value) minIdx = i;
    if (p.value > points[maxIdx].value) maxIdx = i;
  });
  const specialIndices = new Set([
    ...points.slice(0, 3).keys(),
    ...points.map((_, i) => i).slice(-3),
    minIdx,
    maxIdx,
  ]);

  // What actually gets a label: everyone (opt-in), or the specials plus the
  // focused or pinned dot — naming the one you just clicked (or picked in
  // Highlight a pilot) in place beats making you glance away to the readout.
  const focusedIdx =
    focusedTrack !== null ? points.findIndex((p) => p.trackFile === focusedTrack) : -1;
  // The dot under the mouse is highlighted page-wide through the provider.
  // Read it here too, so the chart marks it where there is no provider.
  const highlightTrack = hoveredTrack ?? highlight;
  const highlightedIdx =
    highlightTrack !== null ? points.findIndex((p) => p.trackFile === highlightTrack) : -1;
  const labelIndices = showAllLabels
    ? points.map((_, i) => i)
    : [
        ...new Set([
          ...specialIndices,
          ...(focusedIdx >= 0 ? [focusedIdx] : []),
          ...(highlightedIdx >= 0 ? [highlightedIdx] : []),
        ]),
      ];
  const emphasized =
    highlightedIdx >= 0
      ? points[highlightedIdx]
      : focusedIdx >= 0
        ? points[focusedIdx]
        : undefined;
  // Named above the plot: what THIS chart chose — the dot under the mouse,
  // else the one with focus — not the page's highlight, which may be a pin.
  const named = points.find((p) => p.trackFile === (hoveredTrack ?? focusedTrack));
  // Adjacent ranks sit only a few pixels apart vertically, so the label
  // baselines are spread to at least a line-height apart.
  const labelYs = spreadLabels(
    labelIndices.map((i) => y(points[i].rank) + fontSize * 0.35),
    labelGap,
    // A baseline, measured from the top of the drawing: the first name's
    // ascenders need the room above it.
    fontSize * 0.85,
    plot.bottom - 2
  );

  function pointLabel(p: ScatterPoint): string {
    return `${p.name}, ${formatMetricValue(metric.unit, p.value)} ${unitWords(
      metric.unit
    )}, rank ${p.rank}`;
  }

  function onDotKeyDown(e: React.KeyboardEvent, i: number) {
    let next: number | null = null;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = Math.min(i + 1, points.length - 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = Math.max(i - 1, 0);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = points.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next !== i) {
      setFocusIndex(next);
      dotRefs.current[next]?.focus();
    }
  }

  const dots = points.map((p) => ({ x: x(p.value), y: y(p.rank) }));
  const pointer = nearestPointerProps({
    viewBoxWidth: W,
    nearest: (px, py) => nearestPoint(dots, px, py),
    onHover: (i) => {
      const track = i === null ? null : points[i].trackFile;
      setHoveredTrack(track);
      setHighlight(track);
    },
    onPick: (i) => focusMark(dotRefs.current[i]),
  });

  return (
    <figure className="space-y-1" data-chart="rank-scatter">
      <ChartReadout prompt="Select a dot to name the pilot behind it." lines={2}>
        {named ? pointLabel(named) : null}
      </ChartReadout>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full select-none"
        role="group"
        aria-label={`${metric.label} against rank, scatter plot. ${caption}`}
        {...pointer}
      >
        {/* Gridlines first, so dots draw over them. */}
        {xTicks.map((t) => (
          <line
            key={`gx${t}`}
            x1={x(t)}
            x2={x(t)}
            y1={plot.top}
            y2={plot.bottom}
            className="stroke-border"
            strokeWidth={1}
          />
        ))}
        {yTicks.map((t) => (
          <line
            key={`gy${t}`}
            x1={plot.left}
            x2={plot.right}
            y1={y(t)}
            y2={y(t)}
            className="stroke-border"
            strokeWidth={1}
          />
        ))}

        {/* Tick labels. aria-hidden: the caption and dot labels carry the
            information; stray "20"s only add noise to a screen reader.
            X ticks are the number only: the axis title already names the
            unit in words, and body-sized "40 km/h" on every tick stacked. */}
        <g aria-hidden fontSize={fontSize} className="text-muted-foreground">
          {xTicks.map((t) => (
            <text
              key={`tx${t}`}
              x={x(t)}
              y={plot.bottom + fontSize * 0.95}
              textAnchor="middle"
              className="fill-current"
            >
              {formatMetricValue(metric.unit, t).replace(/\.0+$/, "")}
              {metric.unit === "pct" ? "%" : ""}
            </text>
          ))}
          {yTicks.map((t) => (
            <text
              key={`ty${t}`}
              x={plot.left - Math.max(6, fontSize * 0.35)}
              y={y(t) + fontSize * 0.35}
              textAnchor="end"
              className="fill-current"
            >
              {t}
            </text>
          ))}
        </g>

        {/* The axes, named. Rank 1 is at the top and is the winner, which is
            the single most misreadable thing about this chart — the corner
            label that used to sit here said only "rank". */}
        <YAxisTitle
          // A whole line of type in from the edge: the rotated line's ascent
          // points left, and at 0.95 its box ran a hair off the frame.
          x={Math.max(12, Math.round(fontSize * 1.05))}
          top={plot.top}
          bottom={plot.bottom}
          fontSize={fontSize}
        >
          rank — 1 is the winner
        </YAxisTitle>
        {/* Centred on the full viewBox, not the plot: the left margin is
            fat (rotated title + rank ticks) and a body-sized metric name is
            often as wide as the chart, so a plot-centred title ran off the
            right. */}
        <XAxisTitle
          left={0}
          right={W}
          y={plot.bottom + fontSize * 2.1}
          fontSize={fontSize}
        >
          {xAxisTitle}
        </XAxisTitle>

        {points.map((p, i) => (
          <g
            key={p.trackFile}
            ref={(el) => {
              dotRefs.current[i] = el;
            }}
            role="img"
            aria-label={pointLabel(p)}
            tabIndex={i === focusIndex ? 0 : -1}
            data-dot={p.trackFile}
            className="cursor-default outline-none"
            onKeyDown={(e) => onDotKeyDown(e, i)}
            onFocus={() => {
              setFocusIndex(i);
              setFocusedTrack(p.trackFile);
              setHighlight(p.trackFile);
            }}
            onBlur={() => {
              setFocusedTrack(null);
              setHighlight(null);
            }}
          >
            {/* The pointer is answered by the <svg>, which finds the nearest
                dot, so a dot needs no invisible halo for a target. */}
            <circle cx={dots[i].x} cy={dots[i].y} r={5} className="fill-chart-1/70" />
          </g>
        ))}

        {/* Direct labels, drawn over the dots so names stay legible — plus a
            background-coloured stroke halo (paint-order) so a name crossing a
            dot or gridline still reads. Text wears muted ink, not the series
            colour — the dot beside it carries identity. aria-hidden: every
            dot already announces its pilot. */}
        <g
          aria-hidden
          fontSize={fontSize}
          strokeWidth={Math.max(3, fontSize * 0.18)}
          className="stroke-background text-muted-foreground [paint-order:stroke]"
        >
          {labelIndices.map((pi, k) => {
            const p = points[pi];
            const px = x(p.value);
            // In label-everyone mode the special pilots go bold to stand out
            // of the crowd.
            const bold = showAllLabels && specialIndices.has(pi);
            // Anchor away from the nearer edge, which is the side with more
            // room — and where even that is too little, cut the name short
            // and say so. A dot in the middle of a phone-width chart has room
            // for about fifteen characters either side; a longer name ran
            // off the frame and was sliced there. The line above the plot has
            // a selected pilot's name in full.
            const nameLeft = plot.left;
            const nameRight = W - 2;
            const onRight = px > (nameLeft + nameRight) / 2;
            const inset = Math.max(9, fontSize * 0.55);
            const room = onRight ? px - inset - nameLeft : nameRight - (px + inset);
            return (
              <text
                key={p.trackFile}
                x={onRight ? px - inset : px + inset}
                y={labelYs[k]}
                textAnchor={onRight ? "end" : "start"}
                className={cn("fill-current", bold && "font-semibold")}
              >
                {truncateToWidth(`${p.rank}. ${p.name}`, fontSize * (bold ? 1.08 : 1), room)}
              </text>
            );
          })}
        </g>

        {/* The trend curve LAST, over the dots and the names, and — unlike
            every other mark here — with NO background casing. Both of the
            obvious alternatives are worse: underneath, the pilot labels'
            casing punches gaps through it and an interrupted line reads as a
            dashed one (a different encoding entirely — projected, uncertain);
            on top WITH a casing, it erases glyphs out of the names it
            crosses, which in label-every-pilot mode is most of them. A bare
            2px line crosses a letter or a dot without destroying either, and
            ink-vs-series-colour keeps the two apart.

            Foreground ink, NOT a chart colour: the curve is an annotation
            over the one series, not a second series, and the same convention
            the labels follow ("the dot carries identity") applies. It is also
            the only choice that passes on both counts — --chart-3 sits at
            2.2:1 on the light background, under the 3:1 non-text-contrast bar
            (accessibility standard §3.1), and orange/blue is a colour-only
            distinction where ink/colour is not.

            aria-hidden: the caption states the trend in words. */}
        {trendPath ? (
          <path
            aria-hidden
            d={trendPath}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-foreground"
          />
        ) : null}

        {/* Direct label rather than a legend box: with one curve, a legend
            would be a whole extra element to explain a single line, and this
            names it where the eye already is. Placed by `trendLabel` above,
            at the chart's own type size: it was the one label left at 10
            viewBox units, which a phone painted at 5.7px. Drawn last, over
            both dots and pilot names. */}
        {trendLabel ? (
          <text
            aria-hidden
            x={trendLabel.x}
            y={trendLabel.y}
            textAnchor="end"
            fontSize={fontSize}
            strokeWidth={Math.max(3, fontSize * 0.18)}
            className="fill-current stroke-background font-medium text-foreground [paint-order:stroke]"
          >
            trend
          </text>
        ) : null}

        {/* Emphasis last, over the field, the names and the trend. A 2px
            --ring stroke on a --chart-1 fill was invisible: those tokens are
            the same blue. A diamond in --chart-5 (and a background casing so
            it punches through the curve) is the pin you can actually find —
            shape as well as colour, matching the glyph next to Highlight a
            pilot. Colour is not the only difference.
            pointer-events none: the rank-order dots below keep the
            keyboard, and the <svg> answers the pointer. */}
        {emphasized ? (
          <PilotHighlightMark
            x={x(emphasized.value)}
            y={y(emphasized.rank)}
            className="pointer-events-none"
          />
        ) : null}
      </svg>

      {onShowAllLabelsChange ? (
        <Checkbox
          isSelected={showAllLabels}
          onChange={onShowAllLabelsChange}
          className="print:hidden"
        >
          Label every pilot
        </Checkbox>
      ) : null}

      {/* The axes now say which way is which, so the caption no longer
          opens by explaining them — it is the statistics, in words. */}
      <figcaption className="text-xs text-muted-foreground">
        Each dot is a pilot. {caption}
      </figcaption>
    </figure>
  );
}
