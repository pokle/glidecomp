import { InfoIcon } from "lucide-react";
import type { ThermalShapeSummary } from "@glidecomp/engine";
import { Button } from "@/react/rac/button";
import { cn } from "@/react/lib/utils";
import { Popover, PopoverTrigger } from "@/react/rac/popover";
import { formatMetricValue } from "../types";
import { degToCompass } from "../charts/day-profile/shared";
import { useChartLabelSize } from "@/react/charts/use-chart-label-size";
import {
  aggregateSectors,
  type ModelWindProfile,
  ROSE_R,
  ROSE_SIZE,
  roseGeometry,
} from "./thermal-geometry";

/**
 * Top-down view of the thermal about its own core. Wedge length is RELATIVE
 * climb by sector (the shape of the lift), each labelled with its mean
 * climb/sink rate; the dashed ring is the measured working circle and the
 * dotted ring the flown extent, each labelled with its diameter in the
 * viewer's units (drawn to the same scale as the feeder diamonds). Solid
 * arrow, labelled "actual": track-measured wind. Dashed arrow, labelled
 * "forecast": the model's wind — a model run, not an observation.
 */
export function ThermalRose({
  shape,
  model,
  climbFactor,
  climbUnit,
  distanceText,
}: {
  shape: ThermalShapeSummary;
  model: ModelWindProfile | null;
  climbFactor: number;
  climbUnit: string;
  /** Formats a ground distance in metres for display (viewer's units). */
  distanceText: (m: number) => string;
}) {
  const c = ROSE_SIZE / 2;
  // The rose is drawn at whatever size its wrapper gives it — under 300px in
  // a phone's pane, the whole viewport on the map page — on one 320-unit
  // drawing whose scale the map backdrop shares. So the drawing stays, and
  // the type is sized to be painted at 13px whatever the rose's size
  // (`charts/use-chart-label-size.ts`). It was 9 units, which a phone painted
  // at 8px (issue #860). `fs` is that size; offsets that hold type use it.
  const { svgRef, fontSize: fs } = useChartLabelSize(ROSE_SIZE);
  const sectors = aggregateSectors(shape);
  const maxAbs = Math.max(...sectors.map((s) => Math.abs(s.mean ?? 0)), 0.5);
  const { coreRadius, extent, metresPerPx } = roseGeometry(shape);

  const sectorWidth = 360 / Math.max(sectors.length, 1);
  const wedgePath = (bearing: number, r: number): string => {
    const a0 = ((bearing - sectorWidth / 2 - 90) * Math.PI) / 180;
    const a1 = ((bearing + sectorWidth / 2 - 90) * Math.PI) / 180;
    return (
      `M${c},${c} L${(c + r * Math.cos(a0)).toFixed(1)},${(c + r * Math.sin(a0)).toFixed(1)} ` +
      `A${r},${r} 0 0 1 ${(c + r * Math.cos(a1)).toFixed(1)},${(c + r * Math.sin(a1)).toFixed(1)} Z`
    );
  };

  // Every on-chart label carries a background-coloured halo (paint-order) so
  // it stays readable where it crosses a wedge, a ring — or the map backdrop.
  const HALO = "stroke-background [paint-order:stroke] [stroke-width:3px]";

  /** Arrow entering from the compass edge the wind blows FROM, named so the
   * two arrows never need the legend to tell apart. The two label radii
   * differ so the names stack instead of colliding when the forecast agrees
   * with the measurement. */
  const windArrow = (directionFromDeg: number, dashed: boolean, key: string, name: string) => {
    const a = ((directionFromDeg - 90) * Math.PI) / 180;
    const r0 = c - 10;
    const r1 = c - 34;
    const x0 = c + r0 * Math.cos(a);
    const y0 = c + r0 * Math.sin(a);
    const x1 = c + r1 * Math.cos(a);
    const y1 = c + r1 * Math.sin(a);
    const ah = Math.atan2(y1 - y0, x1 - x0);
    const lr = dashed ? r1 - fs * 2.5 : r1 - fs * 1.15;
    return (
      <g key={key} className={dashed ? "stroke-muted-foreground" : "stroke-foreground/80"} fill="none">
        <path d={`M${x0},${y0} L${x1},${y1}`} strokeWidth={1.6} strokeDasharray={dashed ? "4 3" : undefined} />
        <path
          d={`M${x1},${y1} L${x1 - 7 * Math.cos(ah - 0.5)},${y1 - 7 * Math.sin(ah - 0.5)} M${x1},${y1} L${x1 - 7 * Math.cos(ah + 0.5)},${y1 - 7 * Math.sin(ah + 0.5)}`}
          strokeWidth={1.6}
        />
        <text
          x={c + lr * Math.cos(a)}
          y={c + lr * Math.sin(a) + fs * 0.35}
          textAnchor="middle"
          fontSize={fs}
          className={cn(
            "fill-current",
            HALO,
            dashed ? "text-muted-foreground" : "text-foreground/80"
          )}
        >
          {name}
        </text>
      </g>
    );
  };

  const strongest = shape.strongestSide;
  const diameters =
    `Working diameter ${distanceText(coreRadius * 2)}; the field ranged across ${distanceText(extent * 2)}.`;
  const label = strongest
    ? `Top-down lift rose: strongest on the ${degToCompass(strongest.bearing)} side of the core at ` +
      `${formatMetricValue(climbUnit, strongest.meanVario * climbFactor)} ${climbUnit}. ${diameters} Exact numbers per band are in the table below.`
    : `Top-down lift rose. ${diameters} Exact numbers per band are in the table below.`;

  return (
    // No width cap of its own: the figure wrapper decides how big the rose
    // draws (max-w-80 inline; the thermal map page spends the viewport).
    <svg
      ref={svgRef}
      data-chart="thermal-rose"
      viewBox={`0 0 ${ROSE_SIZE} ${ROSE_SIZE}`}
      className="h-auto w-full"
      role="img"
      aria-label={label}
    >
      {/* Sector wedges: relative climb by side of the core. */}
      <g aria-hidden>
        {sectors.map((s) =>
          s.mean === null ? null : (
            <path
              key={s.bearing}
              d={wedgePath(s.bearing, (Math.abs(s.mean) / maxAbs) * ROSE_R)}
              className={s.mean >= 0 ? "fill-chart-3/30" : "fill-chart-1/30"}
            />
          )
        )}
      </g>
      {/* Each wedge's mean climb (sink keeps its minus sign), near the tip. */}
      <g aria-hidden>
        {sectors.map((s) => {
          if (s.mean === null) return null;
          const r = (Math.abs(s.mean) / maxAbs) * ROSE_R;
          // Inside the tip of a wedge long enough to hold it, else beyond it.
          const lr = r >= fs * 4.5 ? r - fs * 1.4 : r + fs * 1.2;
          const a = ((s.bearing - 90) * Math.PI) / 180;
          return (
            <text
              key={s.bearing}
              x={c + lr * Math.cos(a)}
              y={c + lr * Math.sin(a) + fs * 0.35}
              textAnchor="middle"
              fontSize={fs}
              className={cn("fill-current text-foreground/80", HALO)}
            >
              {s.mean >= 0 ? "+" : ""}
              {formatMetricValue(climbUnit, s.mean * climbFactor)}
            </text>
          );
        })}
      </g>
      {/* Working circle + flown extent, each labelled with its diameter. */}
      <g aria-hidden fill="none">
        <circle cx={c} cy={c} r={extent / metresPerPx} className="stroke-muted-foreground/50" strokeDasharray="2 4" />
        <circle cx={c} cy={c} r={coreRadius / metresPerPx} className="stroke-muted-foreground/70" strokeDasharray="5 3" />
        <circle cx={c} cy={c} r={2.5} className="fill-muted-foreground" />
      </g>
      <g aria-hidden>
        <text
          x={c}
          y={c - coreRadius / metresPerPx - 5}
          textAnchor="middle"
          fontSize={fs}
          className={cn("fill-current text-muted-foreground", HALO)}
        >
          {`⌀ ${distanceText(coreRadius * 2)}`}
        </text>
        <text
          x={c}
          y={c + extent / metresPerPx - 7}
          textAnchor="middle"
          fontSize={fs}
          className={cn("fill-current text-muted-foreground", HALO)}
        >
          {`⌀ ${distanceText(extent * 2)}`}
        </text>
      </g>
      {/* Feeder sub-cores, offset from their own band's core. */}
      <g aria-hidden>
        {shape.bands.flatMap((b) =>
          b.subCores.length < 2
            ? []
            : b.subCores.map((sc, i) => {
                const dx = (sc.east - b.core.east) / metresPerPx;
                const dy = -(sc.north - b.core.north) / metresPerPx;
                return (
                  <rect
                    key={`${b.altMid}-${i}`}
                    x={c + dx - 3}
                    y={c + dy - 3}
                    width={6}
                    height={6}
                    transform={`rotate(45 ${c + dx} ${c + dy})`}
                    className="fill-chart-4"
                  />
                );
              })
        )}
      </g>
      <g aria-hidden>
        <text
          x={c}
          y={fs * 1.05}
          textAnchor="middle"
          fontSize={fs}
          className={cn("fill-current text-muted-foreground", HALO)}
        >
          N
        </text>
        <text
          x={4}
          y={ROSE_SIZE - fs * 0.4}
          fontSize={fs}
          className={cn("fill-current text-muted-foreground", HALO)}
        >
          average climb ({climbUnit}) by sector
        </text>
        {shape.wind ? windArrow(shape.wind.direction, false, "measured", "actual") : null}
        {model ? windArrow(model.mean.directionDeg, true, "model", "forecast") : null}
      </g>
    </svg>
  );
}

/**
 * The ⓘ legend on the rose: every mark named, each with its own glyph drawn
 * in the same classes the rose uses, so the swatch always matches the chart.
 * A popover rather than a tooltip for the usual reason (rac/popover.tsx):
 * seven lines of prose need time, and touch users never see hover.
 */
export function RoseLegend() {
  const glyph = (children: React.ReactNode) => (
    <svg viewBox="0 0 20 14" aria-hidden className="mt-0.5 h-3.5 w-5 shrink-0">
      {children}
    </svg>
  );
  const rows: { glyph: React.ReactNode; text: string }[] = [
    {
      glyph: glyph(<path d="M3,12 L17,12 A14,14 0 0 0 12.9,2.1 Z" className="fill-chart-3/40" />),
      text: "Wedges: relative climb by side of the core — longer means stronger lift on that side (blue marks sink). Each is labelled with its average climb or sink rate.",
    },
    {
      glyph: glyph(
        <circle cx={10} cy={7} r={5.5} fill="none" strokeDasharray="5 3" className="stroke-muted-foreground/70" />
      ),
      text: "Dashed ring: the measured working circle, labelled with its diameter.",
    },
    {
      glyph: glyph(
        <circle cx={10} cy={7} r={5.5} fill="none" strokeDasharray="2 4" className="stroke-muted-foreground/50" />
      ),
      text: "Dotted ring: the widest the field ranged in this thermal, labelled with its diameter.",
    },
    {
      glyph: glyph(<circle cx={10} cy={7} r={2.5} className="fill-muted-foreground" />),
      text: "Centre dot: the core, seen from above — bands are re-centred, so lean and drift are already taken out.",
    },
    {
      glyph: glyph(
        <g fill="none" strokeWidth={1.6} className="stroke-foreground/80">
          <path d="M2,7 L15,7" />
          <path d="M15,7 L11,4 M15,7 L11,10" />
        </g>
      ),
      text: "Solid arrow (“actual”): wind measured from the pilots' circles, entering from the side it blows from.",
    },
    {
      glyph: glyph(
        <g fill="none" strokeWidth={1.6} className="stroke-muted-foreground">
          <path d="M2,7 L15,7" strokeDasharray="4 3" />
          <path d="M15,7 L11,4 M15,7 L11,10" />
        </g>
      ),
      text: "Dashed arrow (“forecast”): the weather model's wind — a model run, not an observation.",
    },
    {
      glyph: glyph(<rect x={7} y={4} width={6} height={6} transform="rotate(45 10 7)" className="fill-chart-4" />),
      text: "Diamonds: separate feeder cores in a band before they merged.",
    },
  ];
  return (
    <PopoverTrigger>
      <Button
        variant="ghost"
        size="icon"
        // size-6 (24px), the accessibility standard's §4.5 pointer-target
        // floor (WCAG 2.5.8).
        className="size-6 text-muted-foreground print:hidden"
        aria-label="What the thermal rose shows"
      >
        <InfoIcon aria-hidden className="size-3.5" />
      </Button>
      <Popover>
        <p className="font-medium">Reading the rose</p>
        <ul className="mt-2 space-y-1.5">
          {rows.map((r, i) => (
            <li key={i} className="flex gap-2">
              {r.glyph}
              <span className="text-xs">{r.text}</span>
            </li>
          ))}
        </ul>
      </Popover>
    </PopoverTrigger>
  );
}
