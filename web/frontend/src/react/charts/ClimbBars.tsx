/**
 * Two pilots' climbs, one row each on the same scales. A bar is one climb:
 * as wide as it was long, as tall as it was strong, so its area is the
 * height it gained. The bars stand side by side with the gliding left out,
 * and a row is as long as the pilot's whole time spent climbing.
 *
 * Emphasis as on the leg bars: this pilot in the accent, the other in muted
 * ink, solid on the picked leg and outlined elsewhere. Pointing at a bar
 * names it; the table under the chart has every figure.
 */
import { useState } from "react";
import { cn } from "@/react/lib/utils";
import { unitDisplay, type UnitPreferences } from "../lib/units";
import type { FlightLeg, RaceClimb } from "../score-detail/flight-comparison";
import { ChartReadout } from "./ChartReadout";
import { linearScale, niceTicks } from "./scale";
import { useChartBox } from "./use-chart-box";
import { nearestPointerProps } from "./use-nearest-pointer";

export interface ClimbRow {
  name: string;
  climbs: RaceClimb[];
  /** This pilot's time on the picked leg. */
  leg: FlightLeg;
}

const GAP = 1;

/** Whether a climb belongs to a leg: the leg it was started on. */
export function climbOnLeg(climb: RaceClimb, leg: { fromMs: number; toMs: number }): boolean {
  return climb.fromMs >= leg.fromMs && climb.fromMs < leg.toMs;
}

export function ClimbBars({
  rows,
  units,
  summary,
  describe,
  onPoint,
  onPick,
}: {
  /** This pilot, then the other. */
  rows: [ClimbRow, ClimbRow];
  units: UnitPreferences;
  summary: string;
  describe: (row: number, climb: number) => string;
  /** A mouse is over a climb, or no longer is (null). */
  onPoint: (at: { row: number; climb: number } | null) => void;
  /** A climb was chosen. */
  onPick: (at: { row: number; climb: number }) => void;
}) {
  const { ref, box } = useChartBox();
  const { width: W, fontSize: em } = box;
  const [chosen, setChosen] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);

  const left = Math.round(em * 2.4);
  const plotHeight = Math.round(em * 6);
  const rowHeight = plotHeight + Math.round(em * 2.6);
  const H = rowHeight * 2;

  const total = (r: ClimbRow) => r.climbs.reduce((sum, c) => sum + c.seconds, 0);
  const longest = Math.max(1, ...rows.map(total));
  const strongest = Math.max(0.5, ...rows.flatMap((r) => r.climbs.map((c) => c.climbRate)));
  const x = linearScale([0, longest], [left, W]);
  const display = unitDisplay("m/s", units);
  const ticks = niceTicks([0, strongest * display.factor], 2);

  // One list over both rows, so a mark is one number.
  const bars = rows.flatMap((row, r) => {
    const base = r * rowHeight + rowHeight - Math.round(em * 0.8);
    const y = linearScale([0, strongest], [base, base - plotHeight]);
    let at = 0;
    return row.climbs.map((c, i) => {
      const x0 = x(at);
      at += c.seconds;
      const top = y(Math.max(0, c.climbRate));
      return {
        row: r,
        climb: i,
        x: x0,
        width: Math.max(1, x(at) - x0 - GAP),
        y: top,
        height: Math.max(1, base - top),
        picked: climbOnLeg(c, row.leg),
      };
    });
  });

  const nearest = (px: number, py: number) => {
    let best: { index: number; distance: number } | null = null;
    bars.forEach((b, index) => {
      const dx = Math.max(b.x - px, 0, px - (b.x + b.width));
      const dy = Math.max(b.row * rowHeight - py, 0, py - (b.row + 1) * rowHeight);
      const distance = Math.hypot(dx, dy);
      if (!best || distance < best.distance) best = { index, distance };
    });
    return best;
  };

  const shown = hovered ?? chosen;
  const mark = shown === null ? undefined : bars[shown];

  return (
    <div>
      <ChartReadout prompt="Select a climb to read it." lines={2}>
        {mark ? describe(mark.row, mark.climb) : null}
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
          onHover: (i) => {
            setHovered(i);
            onPoint(i === null ? null : bars[i]);
          },
          onPick: (i) => {
            setChosen(i);
            onPick(bars[i]);
          },
        })}
      >
        <g aria-hidden fontSize={em}>
          {rows.map((row, r) => {
            const base = r * rowHeight + rowHeight - Math.round(em * 0.8);
            const y = linearScale([0, strongest * display.factor], [base, base - plotHeight]);
            return (
              <g key={r}>
                <text x={left} y={r * rowHeight + em} className="fill-foreground font-medium">
                  {row.name}
                </text>
                {ticks.map((t) => (
                  <g key={t}>
                    <line x1={left} x2={W} y1={y(t)} y2={y(t)} className="stroke-border" />
                    <text
                      x={left - em * 0.4}
                      y={y(t) + em * 0.35}
                      textAnchor="end"
                      className="fill-muted-foreground tabular-nums"
                    >
                      {t}
                    </text>
                  </g>
                ))}
              </g>
            );
          })}
          {bars.map((b, i) => (
            <rect
              key={i}
              data-climb-bar
              x={b.x + 0.5}
              y={b.y}
              width={Math.max(1, b.width - 1)}
              height={b.height}
              strokeWidth={1}
              className={cn(
                b.row === 0 ? "stroke-primary" : "stroke-muted-foreground",
                b.row === 0
                  ? b.picked
                    ? "fill-primary"
                    : "fill-primary/15"
                  : b.picked
                    ? "fill-muted-foreground"
                    : "fill-muted-foreground/15",
              )}
            />
          ))}
          {mark ? (
            <rect
              x={mark.x - 1.5}
              y={mark.y - 2}
              width={mark.width + 3}
              height={mark.height + 3}
              fill="none"
              strokeWidth={2}
              className="stroke-foreground"
            />
          ) : null}
        </g>
      </svg>
    </div>
  );
}
