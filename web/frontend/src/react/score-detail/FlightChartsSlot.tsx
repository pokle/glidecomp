/**
 * Where the flight charts go on the report card. It holds their space, and
 * loads them as the reader comes near. On the server, and until then, it is
 * an empty box, so the charts cost a reader who never scrolls nothing.
 */
import { Suspense } from "react";
import { lazyNamed } from "../lib/lazy-named";
import { useInView } from "../lib/use-in-view";
import type { FlightChartsProps } from "./FlightCharts";

const FlightCharts = lazyNamed(() => import("./FlightCharts"), "FlightCharts");

export function FlightChartsSlot(props: FlightChartsProps) {
  // Two phone screens ahead: the other pilot's flight is one request more.
  const [ref, inView] = useInView<HTMLDivElement>({ rootMargin: "1200px" });
  const compared = props.rival !== null && props.race !== null && !props.noComparison;
  // About what the charts take, so what follows hardly moves: four cards and
  // a row for each leg, or the cross-section alone.
  const held = { minHeight: compared ? `${115 + 4.4 * (props.race?.legs.length ?? 0)}rem` : "28rem" };
  return (
    <div
      ref={ref}
      data-flight-charts
      className="space-y-4"
      style={inView ? undefined : held}
    >
      {inView ? (
        <Suspense fallback={<div style={held} />}>
          <FlightCharts {...props} />
        </Suspense>
      ) : null}
    </div>
  );
}
