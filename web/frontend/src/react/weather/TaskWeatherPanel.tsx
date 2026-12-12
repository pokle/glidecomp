/**
 * The modelled weather for a task's day — wind, sky, thermal ceiling — on one
 * shared time axis, with the provider credit and grid-cell provenance.
 *
 * Works the same for a day already flown and a day still to come: the engine's
 * registry picks an archive or a live forecast, and the difference reaches the
 * reader through `source.kind`, which every chart stamps into its own plot.
 *
 * This is the TASK PAGE's weather surface: modelled charts alone, because the
 * task page has no pilot-derived series to set them against. The
 * task-analysis page instead stacks the same charts (via MetChartsGroup)
 * under the flown, track-derived ones on a single axis — see
 * analysis/charts/day-profile/DayProfilePanel.tsx — so a reader there
 * can compare the predicted day against the day the field actually flew.
 */
import { useMemo, useState } from "react";
import { bestDaylightWindow } from "@glidecomp/engine";
import type { TaskWeather } from "./types";
import { zoneAbbrev } from "@/react/lib/time";
import { useMounted } from "@/react/lib/use-mounted";
import { buildTimeAxis } from "@/react/analysis/charts/day-profile/time-axis";
import { useChartFrame } from "@/react/analysis/charts/day-profile/frame";
import {
  MetChartsGroup,
  MetAttribution,
} from "@/react/analysis/charts/day-profile/MetChartsGroup";
import { weatherInstants } from "@/react/analysis/charts/day-profile/met-shared";
import { TimeAxisTitle } from "@/react/analysis/charts/day-profile/TimeAxisParts";

const HOUR_MS = 3_600_000;

export function TaskWeatherPanel({
  weather,
  compTimezone,
  pending = false,
  tooFarAhead = false,
}: {
  /** Modelled conditions for the task window; null while loading, when the
   * task has no route or date, or when every provider failed. */
  weather: TaskWeather | null;
  /** Competition IANA zone; the axis ticks in it (viewer-local when null). */
  compTimezone: string | null;
  /** True while an answer is still on its way (first client request, or the
   * server's background fetch) — renders a placeholder line rather than
   * nothing, so the section doesn't pop into an already-read page. */
  pending?: boolean;
  /** The task is set beyond the forecast horizon. Worth a sentence rather
   * than silence: an organizer who laid the comp out in advance is looking at
   * a page that will fill itself in, and should be told so. */
  tooFarAhead?: boolean;
}) {
  // A zone abbreviation waits for mount: the server's may differ (lib/time).
  const mounted = useMounted();
  const timeZone = compTimezone ?? undefined;
  // One hour selected for the whole stack: tap or drag on a phone, hover with
  // a mouse, arrow keys from a keyboard (see HourColumns.tsx). Each chart
  // prints its own figures for it in its legend row.
  const [selectedMs, setSelectedMs] = useState<number | null>(null);
  // The stack is laid out at the width it is really drawn — measured once
  // here, so the three charts cannot disagree about where an hour is.
  const { ref: frameRef, frame } = useChartFrame();

  // Only the flying day's daylight hours. A task with no launch-window or
  // deadline times falls back to a whole-day weather query (see the
  // engine's task-query.ts), and charting that raw runs the axis through
  // local midnight into the next dawn — dead space on a chart about flying
  // weather. `bestDaylightWindow` picks the ONE sunrise-to-sunset span the
  // answer mostly covers; in polar day/night there is none, and everything
  // shows.
  const hours = useMemo(() => {
    if (!weather) return [];
    const { lat, lon, fromMs, toMs } = weather.resolved;
    const win = bestDaylightWindow(lat, lon, fromMs, toMs);
    if (!win) return weather.hours;
    return weather.hours.filter((h) => {
      const t = new Date(h.t).getTime();
      return Number.isFinite(t) && t + HOUR_MS > win.sunriseMs && t < win.sunsetMs;
    });
  }, [weather]);

  const axis = useMemo(
    () => buildTimeAxis(weatherInstants(hours), timeZone, [frame.plotLeft, frame.plotRight]),
    [hours, timeZone, frame]
  );

  if (!weather || hours.length === 0 || !axis) {
    // Deterministic (no zone abbreviation, no dates), so both branches are
    // safe to server-render while the client takes over the fetch.
    if (tooFarAhead) {
      return (
        <p className="text-sm text-muted-foreground">
          Too far ahead for a forecast. Check back about two weeks out.
        </p>
      );
    }
    return pending ? (
      <p className="text-sm text-muted-foreground">
        Fetching the day&rsquo;s weather — it will appear here in a moment.
      </p>
    ) : null;
  }

  const zone = zoneAbbrev(new Date(axis.domainStart), timeZone, mounted);

  return (
    <figure ref={frameRef} className="space-y-1">
      <MetChartsGroup
        weather={weather}
        hours={hours}
        axis={axis}
        frame={frame}
        timeZone={timeZone}
        selectedMs={selectedMs}
        onSelect={setSelectedMs}
      />
      {/* The axis all three share, named once at the foot of the stack. */}
      <TimeAxisTitle zone={zone} frame={frame} />

      <p className="text-xs text-muted-foreground print:hidden">
        Select an hour on a chart to see its exact figures.
      </p>
      <p className="text-xs text-muted-foreground">
        All charts share that one time axis. Arrows fly WITH the wind —
        direction figures are degrees the wind blows from.
      </p>
      <MetAttribution weather={weather} />
    </figure>
  );
}
