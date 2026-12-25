/**
 * Two pilots' race times as two bars on one scale, split at the turnpoints.
 *
 * Emphasis, as on every report card chart: this pilot in the accent, the
 * other in muted ink. The leg a reader has picked is solid in both bars and
 * the rest are outlines, so the pick shows without colour. A leg is named by
 * its number, which is the number of its row in the list under the chart.
 *
 * Tapping a bar picks the leg under it. The list is the same choice for a
 * keyboard, with every figure, so the drawing is one `img` with a sentence.
 */
import { approxTextWidth, truncateToWidth } from "./text-width";
import { nearestPointerProps } from "./use-nearest-pointer";
import { useChartBox } from "./use-chart-box";
import { clock, type ComparedLeg, type RaceComparison } from "../score-detail/flight-comparison";

/** Between segments, in pixels. */
const GAP = 2;

export function LegBars({
  comparison,
  mineName,
  theirName,
  selected,
  onSelect,
}: {
  comparison: RaceComparison;
  mineName: string;
  theirName: string;
  selected: number;
  onSelect: (leg: number) => void;
}) {
  const { ref, box } = useChartBox();
  const { width: W, fontSize: em } = box;
  const { legs } = comparison;

  const barHeight = Math.round(em * 2.2);
  const rowHeight = Math.round(em * 1.5) + barHeight;
  const rowGap = Math.round(em * 0.8);
  const H = rowHeight * 2 + rowGap;

  const totalOf = (who: "mine" | "theirs") =>
    legs.reduce((sum, l) => sum + l[who].seconds, 0);
  const longest = Math.max(totalOf("mine"), totalOf("theirs"), 1);

  const rows = (["mine", "theirs"] as const).map((who, r) => {
    let at = 0;
    const total = totalOf(who);
    return {
      who,
      name: who === "mine" ? mineName : theirName,
      total,
      top: r * (rowHeight + rowGap),
      segments: legs.map((leg: ComparedLeg) => {
        const x = (at / longest) * W;
        at += leg[who].seconds;
        const width = (leg[who].seconds / longest) * W;
        return { leg: leg.number, x, width: Math.max(0, width - GAP) };
      }),
    };
  });

  const nearest = (x: number, y: number) => {
    const row = y < rowHeight + rowGap / 2 ? rows[0] : rows[1];
    let best: { index: number; distance: number } | null = null;
    for (const s of row.segments) {
      const dx = Math.max(s.x - x, 0, x - (s.x + s.width));
      const dy = Math.max(row.top + rowHeight - barHeight - y, 0, y - (row.top + rowHeight));
      const distance = Math.hypot(dx, dy);
      if (!best || distance < best.distance) best = { index: s.leg, distance };
    }
    return best;
  };

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full cursor-pointer select-none"
      role="img"
      aria-label={`Race time by leg. ${mineName} ${clock(rows[0].total)}, ${theirName} ${clock(
        rows[1].total,
      )}. Leg ${selected} is marked.`}
      {...nearestPointerProps({
        viewBoxWidth: W,
        nearest,
        onHover: () => {},
        onPick: onSelect,
      })}
    >
      {rows.map((row) => {
        const mine = row.who === "mine";
        const totalLabel = clock(row.total);
        const totalWidth = approxTextWidth(totalLabel, em);
        return (
          <g key={row.who} aria-hidden fontSize={em}>
            <text x={0} y={row.top + em} className="fill-foreground font-medium">
              {truncateToWidth(row.name, em, W - totalWidth - em)}
            </text>
            <text
              x={W}
              y={row.top + em}
              textAnchor="end"
              className="fill-foreground tabular-nums"
            >
              {totalLabel}
            </text>
            {row.segments.map((s) => {
              const picked = s.leg === selected;
              const y = row.top + rowHeight - barHeight;
              const label = String(s.leg);
              return (
                <g key={s.leg}>
                  <rect
                    // The outline is drawn inside the segment's own box.
                    x={s.x + 0.5}
                    y={y + 0.5}
                    width={Math.max(0.5, s.width - 1)}
                    height={barHeight - 1}
                    rx={3}
                    strokeWidth={1}
                    className={
                      mine
                        ? picked
                          ? "fill-primary stroke-primary"
                          : "fill-primary/15 stroke-primary"
                        : picked
                          ? "fill-muted-foreground stroke-muted-foreground"
                          : "fill-muted-foreground/15 stroke-muted-foreground"
                    }
                  />
                  {s.width >= approxTextWidth(label, em) + 2 ? (
                    <text
                      x={s.x + s.width / 2}
                      y={y + barHeight / 2 + em * 0.35}
                      textAnchor="middle"
                      className={
                        picked
                          ? mine
                            ? "fill-primary-foreground font-medium"
                            : "fill-card font-medium"
                          : "fill-foreground"
                      }
                    >
                      {label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
