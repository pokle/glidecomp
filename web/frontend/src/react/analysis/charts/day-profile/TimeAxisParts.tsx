/**
 * The axes of a day-profile chart, drawn.
 *
 * The shared time axis is vertical hour gridlines and the wall-clock tick
 * labels. Every chart in the day-profile panel renders both from the SAME
 * TimeAxis object, which is what keeps a vertical scan meaningful across the
 * stack. The value axis (`ValueAxis`) is each chart's own scale, drawn the
 * same way in all of them.
 */
import { tickLabelStride, type TimeAxis } from "./time-axis";
import type { ChartFrame } from "./frame";
import { approxTextWidth } from "./met-shared";
import { XAxisTitle } from "@/react/charts/AxisTitle";

export function TimeGridColumns({
  axis,
  top,
  bottom,
}: {
  axis: TimeAxis;
  top: number;
  bottom: number;
}) {
  return (
    <>
      {axis.ticks.map((t) => (
        <line
          key={t.ms}
          x1={axis.x(t.ms)}
          x2={axis.x(t.ms)}
          y1={top}
          y2={bottom}
          className="stroke-border"
          strokeWidth={1}
        />
      ))}
    </>
  );
}

/**
 * The y axis: a gridline and a bare number per tick, with the unit stamped
 * once above them. "30 km/h" on every tick is a margin a phone cannot spare.
 */
export function ValueAxis({
  ticks,
  y,
  format,
  unit,
  top,
  frame,
  markZero = false,
}: {
  ticks: readonly number[];
  y: (v: number) => number;
  /** A tick's number. A trailing ".0" is dropped here. */
  format: (v: number) => string;
  /** The stamp: "km/h", "m AGL". */
  unit: string;
  /** Top of the plot. */
  top: number;
  frame: ChartFrame;
  /** Draw the zero line stronger, for values that go below it. */
  markZero?: boolean;
}) {
  const em = frame.fontSize;
  return (
    <>
      {ticks.map((t) => (
        <line
          key={t}
          x1={frame.plotLeft}
          x2={frame.plotRight}
          y1={y(t)}
          y2={y(t)}
          className={markZero && t === 0 ? "stroke-muted-foreground/50" : "stroke-border"}
          strokeWidth={1}
        />
      ))}
      <g aria-hidden fontSize={em} className="text-muted-foreground">
        {ticks.map((t) => (
          <text
            key={t}
            x={frame.plotLeft - em * 0.6}
            y={y(t) + em * 0.35}
            textAnchor="end"
            className="fill-current"
          >
            {format(t).replace(/\.0+$/, "")}
          </text>
        ))}
        {/* From the chart's left edge, not right-aligned to the ticks as
            `AxisUnit` is: the stamp can be wider than the margin. */}
        <text x={0} y={top - em * 0.3} className="fill-current">
          {unit}
        </text>
      </g>
    </>
  );
}

/**
 * The wall-clock labels under a chart, at the frame's type size and thinned
 * so neighbours never touch.
 */
export function TimeTickLabels({
  axis,
  y,
  frame,
}: {
  axis: TimeAxis;
  y: number;
  frame: ChartFrame;
}) {
  const stride = tickLabelStride(
    axis,
    approxTextWidth("00:00", frame.fontSize) + frame.fontSize * 0.7
  );
  return (
    <g aria-hidden fontSize={frame.fontSize} className="text-muted-foreground">
      {axis.ticks.map((t, i) =>
        i % stride === 0 ? (
          <text key={t.ms} x={axis.x(t.ms)} y={y} textAnchor="middle" className="fill-current">
            {t.label}
          </text>
        ) : null
      )}
    </g>
  );
}

/**
 * The shared axis's title, in its own strip UNDER the whole stack.
 *
 * Every chart in the panel repeats the hour ticks — that is what makes a
 * vertical scan legible — but the axis is one axis, so its title is written
 * once, at the bottom, rather than five times. Its own `<svg>` on the panel's
 * viewBox and plot bounds, so it lines up with the ticks above it without any
 * caller doing geometry.
 */
export function TimeAxisTitle({ zone, frame }: { zone: string; frame: ChartFrame }) {
  const h = frame.fontSize * 1.4;
  return (
    <svg viewBox={`0 0 ${frame.width} ${h}`} className="h-auto w-full" aria-hidden>
      <XAxisTitle
        left={frame.plotLeft}
        right={frame.plotRight}
        y={frame.fontSize}
        fontSize={frame.fontSize}
      >
        {`time of day (${zone})`}
      </XAxisTitle>
    </svg>
  );
}
