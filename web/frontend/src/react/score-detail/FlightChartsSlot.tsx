/**
 * Where the flight charts go on the report card. It holds their space, and
 * loads them as the reader comes near. On the server, and until then, it is
 * an empty box, so the charts cost a reader who never scrolls nothing.
 */
import { Suspense, type CSSProperties } from "react";
import { lazyNamed } from "../lib/lazy-named";
import { useInView } from "../lib/use-in-view";
import type { FlightChartsProps } from "./FlightCharts";

const FlightCharts = lazyNamed(() => import("./FlightCharts"), "FlightCharts");

export function FlightChartsSlot(props: FlightChartsProps) {
  // Two phone screens ahead: the other pilot's flight is one request more.
  const [ref, inView] = useInView<HTMLDivElement>({ rootMargin: "1200px" });
  const compared = props.rival !== null && props.race !== null && !props.noComparison;
  // About what the charts take, so what follows hardly moves: four cards and
  // a row for each leg, or the cross-section alone. On a phone the words wrap
  // to more lines. The browser puts right what is left only where it has
  // scroll anchoring, and side by side it does not.
  const legs = 4.4 * (props.race?.legs.length ?? 0);
  const held = compared ? `${115 + legs}rem` : "28rem";
  const heldWide = compared ? `${99 + legs}rem` : "28rem";
  return (
    <div
      ref={ref}
      data-flight-charts
      // The space is held until the LAST chart is in, not until the first one
      // is: each arrives on its own request, and a slot that shrank to the
      // first moved the rest of the page by a screen or more, twice.
      className="flex flex-col gap-4 has-data-pending:min-h-(--held) @xl:has-data-pending:min-h-(--held-wide)"
      style={{ "--held": held, "--held-wide": heldWide } as CSSProperties}
    >
      {inView ? (
        <Suspense fallback={<div data-pending />}>
          <FlightCharts {...props} />
        </Suspense>
      ) : (
        <div data-pending />
      )}
    </div>
  );
}
