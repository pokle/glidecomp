/**
 * One thermal in detail (ThermalsPanel.tsx): its rose, what was measured of
 * its wind, lean and sides, its climb by height, the way to watch it in the
 * replay, and its exact numbers.
 */
import {
  formatThermalPlace,
  type FieldThermalShape,
  type TaskWeather,
  type ThermalShapeSummary,
  type UnitPreferences,
} from "@glidecomp/engine";
import { ReportTableView } from "../ReportTableView";
import { formatTimeOfDay } from "../../lib/time";
import { formatMetricValue } from "../types";
import { degToCompass } from "../charts/day-profile/shared";
import { useChartLabelSize } from "@/react/charts/use-chart-label-size";
import { approxTextWidth } from "@/react/charts/text-width";
import { RoseFigure } from "./RoseFigure";
import { angDiff, type ModelWindProfile } from "./thermal-geometry";
import { signedClimb } from "./thermal-text";

const PROFILE_W = 320;

const PROFILE_ROW = 16;

/** Mean climb per altitude band, drawn as horizontal bars (highest band on
 * top). The band table below is the exact reading. */
export function ClimbProfile({
  shape,
  climbFactor,
  climbUnit,
  altitudeLabel,
}: {
  shape: ThermalShapeSummary;
  climbFactor: number;
  climbUnit: string;
  altitudeLabel: (m: number) => string;
}) {
  const bands = shape.bands;
  // The type is sized to be painted at 13px at the width the profile is
  // drawn (`charts/use-chart-label-size.ts`); it was 9 units, which a phone
  // painted at 8px (issue #860). Rows and margins hold type, so they are
  // measured in it.
  const { svgRef, fontSize: fs } = useChartLabelSize(PROFILE_W);
  const row = Math.max(PROFILE_ROW, fs * 1.45);
  const values = bands.map((b) => formatMetricValue(climbUnit, b.meanVario * climbFactor));
  const h = bands.length * row + fs * 1.6;
  const maxV = Math.max(...bands.map((b) => b.meanVario), 0.5);
  const labelW =
    Math.max(...bands.map((b) => approxTextWidth(altitudeLabel(b.altMin), fs))) + fs * 0.7;
  const valueW = Math.max(...values.map((v) => approxTextWidth(v, fs))) + fs * 0.6;
  const plotW = PROFILE_W - labelW - valueW;
  return (
    <svg
      ref={svgRef}
      data-chart="climb-profile"
      viewBox={`0 0 ${PROFILE_W} ${h}`}
      className="h-auto w-full max-w-80"
      role="img"
      aria-label={`Average climb by altitude band, from ${altitudeLabel(bands[0].altMin)} to ${altitudeLabel(bands[bands.length - 1].altMax)}. Exact numbers are in the band table.`}
    >
      {bands.map((b, i) => {
        const y = (bands.length - 1 - i) * row + 3;
        const w = Math.max((b.meanVario / maxV) * plotW, 1);
        const baseline = y + (row - 6) / 2 + fs * 0.35;
        return (
          <g key={b.altMid} aria-hidden fontSize={fs}>
            <text x={labelW - fs * 0.4} y={baseline} textAnchor="end" className="fill-current text-muted-foreground">
              {altitudeLabel(b.altMin)}
            </text>
            <rect x={labelW} y={y} width={w} height={row - 6} rx={2} className="fill-chart-3/70" />
            <text x={labelW + w + fs * 0.35} y={baseline} className="fill-current text-muted-foreground">
              {values[i]}
            </text>
          </g>
        );
      })}
      <text
        x={labelW}
        y={h - fs * 0.4}
        fontSize={fs}
        className="fill-current text-muted-foreground"
        aria-hidden
      >
        average climb ({climbUnit}) by band
      </text>
    </svg>
  );
}

// --- The panel ---

export function ThermalDetail({
  shape: selected,
  model,
  weather,
  weatherPending,
  headingId,
  tz,
  mounted,
  units,
  climb,
  distanceText,
  altLabel,
  altWithUnit,
  climbText,
  windText,
  showMap,
  onShowMapChange,
  maximiseHref,
  replayHref,
}: {
  shape: FieldThermalShape;
  model: ModelWindProfile | null;
  weather: TaskWeather | null;
  weatherPending: boolean;
  /** Labels the detail region. */
  headingId: string;
  tz: string | undefined;
  mounted: boolean;
  units: UnitPreferences;
  climb: { factor: number; unit: string };
  distanceText: (m: number) => string;
  altLabel: (m: number) => string;
  altWithUnit: (m: number) => string;
  climbText: (ms: number) => string;
  windText: (ms: number) => string;
  showMap: boolean;
  onShowMapChange: (on: boolean) => void;
  maximiseHref: string | undefined;
  replayHref: string | null;
}) {
  const multiCoreBands = selected.bands.filter((b) => b.subCores.length >= 2);
  return (
    <div className="p-4">
    <h3 id={headingId} className="text-sm font-semibold">
      Thermal at{" "}
      {formatTimeOfDay(new Date(selected.startMs).toISOString(), tz, mounted)} —{" "}
      {selected.pilotCount} pilots, {selected.useCount} climbs
    </h3>
    {selected.place ? (
      <p className="mt-0.5 text-sm text-muted-foreground">
        {formatThermalPlace(selected.place, { prefs: units })}
      </p>
    ) : null}
    {/* One column always: the pane is never wider than its 35rem cap
        (stacked) or the grid's right column (side by side), so the old
        rose-beside-readouts split has no width to spend. */}
    <div className="mt-3 space-y-4">
      <RoseFigure
        shape={selected}
        model={model}
        climbFactor={climb.factor}
        climbUnit={climb.unit}
        distanceText={distanceText}
        showMap={showMap}
        onShowMapChange={onShowMapChange}
        maximiseHref={maximiseHref}
      />
      <div className="space-y-3 text-sm">
        <ul className="space-y-2">
          {selected.wind ? (
            <li>
              Wind {windText(selected.wind.speed)} from {Math.round(selected.wind.direction)}°{" "}
              ({degToCompass(selected.wind.direction)}), measured from {selected.wind.samples} circle
              estimates in the pilots' own tracks.
            </li>
          ) : null}
          {model && weather ? (
            <li>
              Model wind {windText(model.mean.speedMs)} from {Math.round(model.mean.directionDeg)}°{" "}
              ({degToCompass(model.mean.directionDeg)}) — a model run, not an observation
              {selected.wind
                ? `; ${Math.round(angDiff(model.mean.directionDeg, selected.wind.direction))}° from the track-measured wind`
                : ""}
              .
            </li>
          ) : weatherPending ? (
            <li className="text-muted-foreground">Model wind cross-check loading…</li>
          ) : null}
          {selected.lean ? (
            <li>
              Leans {Math.round(selected.lean.tiltDeg)}° from vertical toward{" "}
              {Math.round(selected.lean.bearing)}° ({degToCompass(selected.lean.bearing)})
              {selected.wind
                ? (() => {
                    const downwind = (selected.wind.direction + 180) % 360;
                    const d = Math.round(angDiff(selected.lean.bearing, downwind));
                    return d <= 45
                      ? `, within ${d}° of downwind`
                      : `, ${d}° off downwind (${Math.round(downwind)}°)`;
                  })()
                : ""}
              .
              {selected.lean.confounded ? (
                <span className="text-muted-foreground">
                  {" "}
                  The field climbed as one wave, so lean cannot be told from drift here.
                </span>
              ) : null}
            </li>
          ) : null}
          {selected.strongestSide ? (
            <li>
              Strongest on the {degToCompass(selected.strongestSide.bearing)} side of the core at
              {signedClimb(selected.strongestSide.meanVario, climbText)}
              {selected.strongestSide.oppositeMeanVario !== null
                ? ` against ${signedClimb(selected.strongestSide.oppositeMeanVario, climbText)} on the ${degToCompass((selected.strongestSide.bearing + 180) % 360)} side`
                : ""}
              .
            </li>
          ) : null}
          {multiCoreBands.length > 0 ? (
            <li>
              Multiple cores in {multiCoreBands.length} of {selected.bands.length} bands between{" "}
              {altLabel(multiCoreBands[0].altMin)} and {altWithUnit(multiCoreBands[multiCoreBands.length - 1].altMax)}{" "}
              — separate feeders (⬧ in the rose) before they merged.
            </li>
          ) : null}
        </ul>
        <ClimbProfile shape={selected} climbFactor={climb.factor} climbUnit={climb.unit} altitudeLabel={altLabel} />
        {replayHref ? (
          <a
            href={replayHref}
            // A new tab, deliberately: coming back from the replay does
            // not restore the scroll position in this long page.
            target="_blank"
            rel="noopener"
            className="inline-block text-sm underline underline-offset-4 hover:text-foreground"
          >
            Watch this thermal in the 3D replay
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </div>
    </div>

    {/* Per-pilot climb ranges — only in reports stored since
        TASK_ANALYSIS_VERSION 21; older payloads simply lack the field
        and the table stays hidden rather than failing. */}
    {selected.pilotClimbs && selected.pilotClimbs.length === selected.pilots.length ? (
      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-muted-foreground">
          Pilots in this thermal (climb rates)
        </summary>
        {/* Four columns, so a list of records at every width (guide
            5.7): as a table it was forced to 448 px in a phone's
            327 px box, with Max off screen. */}
        <ReportTableView
          table={{
            title: "Pilots in this thermal, climb rates",
            columns: [
              { header: "Pilot", align: "left" },
              { header: "Min", align: "right" },
              { header: "Median", align: "right" },
              { header: "Max", align: "right" },
            ],
            rows: selected.pilots
              .map((name, i) => ({ name, climb: selected.pilotClimbs![i] }))
              .sort((a, b) => b.climb.medianVario - a.climb.medianVario)
              .map(({ name, climb }) =>
                climb.samples === 0
                  ? [name, "—", "—", "—"]
                  : [
                      name,
                      signedClimb(climb.minVario, climbText),
                      signedClimb(climb.medianVario, climbText),
                      signedClimb(climb.maxVario, climbText),
                    ],
              ),
          }}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Each pilot's slowest, typical and best climb over their own vario samples in this
          thermal — a negative minimum means they touched sink inside it.
        </p>
      </details>
    ) : null}

    <details className="mt-4">
      <summary className="cursor-pointer text-sm text-muted-foreground">
        Band table (exact numbers)
      </summary>
      {/* Nine or ten columns, so a list of records at every width
          (guide 5.7): as a table it was forced to 790 px in a phone's
          327 px box. Highest band first, as in the climb profile. */}
      <ReportTableView
        table={{
          title: "Thermal bands, exact numbers",
          columns: [
            { header: "Band", align: "left" },
            { header: "Core offset E/N", align: "right" },
            { header: "Working radius", align: "right" },
            { header: "Extent", align: "right" },
            { header: "Average climb", align: "right" },
            { header: "Best climb", align: "right" },
            { header: "Samples", align: "right" },
            { header: "Pilots", align: "right" },
            { header: "Cores", align: "right" },
            ...(model ? [{ header: "Model wind", align: "right" as const }] : []),
          ],
          rows: [...selected.bands].reverse().map((b) => {
            const mw = model?.bands.find((x) => x.altMid === b.altMid);
            return [
              `${altLabel(b.altMin)}–${altWithUnit(b.altMax)}`,
              `${distanceText(b.core.east)} / ${distanceText(b.core.north)}`,
              distanceText(b.coreRadius),
              distanceText(b.extentRadius),
              signedClimb(b.meanVario, climbText),
              signedClimb(b.maxVario, climbText),
              String(b.sampleCount),
              String(b.pilotCount),
              String(Math.max(b.subCores.length, 1)),
              ...(model
                ? [mw ? `${windText(mw.speedMs)} @ ${Math.round(mw.directionDeg)}°` : "—"]
                : []),
            ];
          }),
        }}
      />
    </details>
  </div>
  );
}
