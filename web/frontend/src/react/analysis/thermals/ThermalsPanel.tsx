/**
 * The task's reconstructed thermals — the "Thermals" section of the task
 * task-analysis page.
 *
 * Everything renders from the stored ThermalShapeSummary list (no point
 * clouds): a census table of the day's shared thermals, paired with one
 * selected thermal in detail — a top-down lift rose around the measured core,
 * the headline readouts (lean vs wind, strongest side, feeders), the climb
 * profile by altitude band, and the exact numbers in a band table. Census and
 * detail are laid out by the shared {@link MasterDetail}, in its `navigation`
 * mode — side by side on a wide screen, one at a time on a phone. The
 * summaries are MEASUREMENTS pooled from the field's own tracks, never a
 * fitted model, and the captions say so.
 *
 * Which thermal is selected lives in the URL, as `?thermal=<id>`. That is what
 * makes the stacked layout a real master/detail rather than a pinned preview:
 * a phone shows the census alone, choosing a row NAVIGATES to the detail, and
 * the browser's own Back returns to the list (MasterDetail's `navigation`
 * mode). Side by side nothing navigates — both halves are on screen — so a
 * pick only replaces the URL, and Back still means "leave this page".
 *
 * The model wind is the one outside number: the task's weather column
 * (independent request, same as DayProfilePanel) interpolated to each band's
 * altitude via the engine's windAtHeight. It is drawn dashed and labelled as
 * a model run beside the track-measured wind — a reader must never mistake
 * the prediction for the measurement (docs/weather.md).
 */
import { useId, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  type FieldThermalShape,
  type FieldThermalsSummary,
  formatThermalPlace,
  type TaskWeather,
} from "@glidecomp/engine";
import { MasterDetail } from "@/react/components/MasterDetail";
import { useMasterDetailSelection } from "@/react/components/use-master-detail-selection";
import { Explain } from "@/react/rac/explain";
import { formatAltitude, useUnits } from "../../lib/units";
import { shortDistanceLabel, unitDisplay } from "../units";
import { useMounted } from "../../lib/use-mounted";
import { formatMetricValue } from "../types";
import { ThermalCensus } from "./ThermalCensus";
import { ThermalDetail } from "./ThermalDetail";
import { TOP_THERMALS } from "./thermal-text";
import {
  MAP_PARAM,
  mostSharedThermal,
  shownThermal,
  THERMAL_PARAM,
  thermalFromParam,
  useShowMap,
} from "./thermal-url";
import { RoseFigure } from "./RoseFigure";
import { modelWindFor } from "./thermal-geometry";
import { censusIntro } from "./thermal-text";

export function ThermalsPanel({
  thermals,
  compTimezone,
  weather,
  weatherPending,
  replayHrefFor,
  mapPath,
}: {
  thermals: FieldThermalsSummary;
  compTimezone: string | null;
  weather: TaskWeather | null;
  weatherPending: boolean;
  /** Deep link into the 3D replay for one thermal; null hides the link. */
  replayHrefFor: (thermalId: number) => string | null;
  /** The thermal map page (no query — the panel adds the thermal and the
   * report's view state); null hides the maximise control. */
  mapPath: string | null;
}) {
  const units = useUnits();
  // A zone abbreviation waits for mount: the server's may differ (lib/time).
  const mounted = useMounted();
  const climb = unitDisplay("m/s", units);
  const speed = unitDisplay("km/h", units);
  const tz = compTimezone ?? undefined;
  const shapes = thermals.shapes;

  // Deterministic default (also the SSR render): the most-shared thermal.
  const defaultId = useMemo(() => mostSharedThermal(shapes).id, [shapes]);
  // The selection is URL state, not component state: stacked, choosing a row
  // is a navigation, and Back is how a reader gets out of the detail. Read
  // from the query on both the server and the first client render, so a
  // shared link opens on the thermal it names.
  const [searchParams] = useSearchParams();
  const chosen = thermalFromParam(searchParams.get(THERMAL_PARAM), shapes);
  // Satellite backdrop under the rose — off by default (and in the SSR
  // snapshot), so mapbox-gl only ever loads on an explicit flip.
  const [showMap, setShowMap] = useShowMap(false);
  // What the pane shows. With nothing chosen it is still the default thermal:
  // side by side the pane is on screen from the first paint and must not be
  // empty, and stacked it is off screen anyway until a row is picked.
  const selected = chosen ?? mostSharedThermal(shapes);
  // Labels the detail region (it is read before the census it belongs to).
  const headingId = useId();

  // The query parameter, the push-vs-replace decision, the back control and
  // the side-by-side seed all live in the shared hook — the census only says
  // WHICH thermal the URL names and which one stands in for it.
  const { showingDetail, wide, choose, back, onWideChange } =
    useMasterDetailSelection({
      param: THERMAL_PARAM,
      chosen: chosen?.id ?? null,
      defaultId,
    });

  const model = useMemo(() => modelWindFor(selected, weather), [selected, weather]);

  const altLabel = (m: number) => formatAltitude(m, { prefs: units }).formatted;
  const altWithUnit = (m: number) => formatAltitude(m, { prefs: units }).withUnit;
  // A thermal's width is a ground distance: the distance unit, not altitude's.
  const distanceText = (m: number) => shortDistanceLabel(m, units);
  // Absent on reports stored before the place was (TASK_ANALYSIS_VERSION 32).
  const placeText = (s: FieldThermalShape) =>
    s.place ? formatThermalPlace(s.place, { prefs: units }) : "—";
  const climbText = (ms: number) => `${formatMetricValue(climb.unit, ms * climb.factor)} ${climb.unit}`;
  // Wind readouts follow the horizontal-speed preference; measurements are m/s.
  const windText = (ms: number) =>
    `${formatMetricValue(speed.unit, ms * 3.6 * speed.factor)} ${speed.unit}`;

  const replayHref = replayHrefFor(selected.id);
  // The figure at the size of the screen, for actually exploring the terrain
  // around the thermal: a page of its own (#816). The link names the thermal
  // this pane shows, and carries the report's view state (class, pinned
  // pilot) — the backdrop is on there by default, so `map` stays behind.
  const maximiseHref = mapPath
    ? (() => {
        const q = new URLSearchParams(searchParams);
        q.set(THERMAL_PARAM, String(selected.id));
        q.delete(MAP_PARAM);
        return `${mapPath}?${q.toString()}`;
      })()
    : undefined;

  // The census opens on the most-shared thermals (ThermalCensus); the
  // intro above it says how many it shows.
  const [showAll, setShowAll] = useState(false);
  const collapsed = shapes.length > TOP_THERMALS && !showAll;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {/* The count states what the census is SHOWING (top-10 collapsed,
            the stored set expanded) against the day's true total, so the
            sentence stays honest in every state — including print, where
            the hidden rows come back and the screen count would be a lie. */}
        <span className={collapsed ? "print:hidden" : undefined}>
          {censusIntro(collapsed ? TOP_THERMALS : shapes.length, thermals.totalShapeCount)}
        </span>
        {collapsed ? (
          <span className="hidden print:inline">{censusIntro(shapes.length, thermals.totalShapeCount)}</span>
        ) : null}{" "}
        Everything shown is measured from the tracks. Nothing comes from a
        model of how a thermal should look.
        {/* An instruction to interact — meaningless on paper. */}
        <span className="print:hidden"> Select a thermal to see it in detail.</span>
      </p>

      <MasterDetail
        detailLabel="detail"
        detailHeadingId={headingId}
        navigation={{
          showingDetail,
          backLabel: "All thermals",
          onBack: back,
        }}
        onWideChange={onWideChange}
        // Side by side the pane sticks under the page's bar AND the class
        // select stuck beneath it (about 7rem), not under the bar alone.
        paneWrapClassName="scroll-mt-28 @5xl:top-28"
        paneClassName="@5xl:max-h-[calc(100dvh-9rem)]"
        master={
          <ThermalCensus
            shapes={shapes}
            chosenId={chosen?.id ?? null}
            selectedId={selected.id}
            showAll={showAll}
            onShowAllChange={setShowAll}
            onChoose={(id) => choose(id, wide)}
            climbText={climbText}
            altLabel={altLabel}
            altWithUnit={altWithUnit}
            placeText={placeText}
            tz={tz}
            mounted={mounted}
          />
        }
        detail={
          <ThermalDetail
            shape={selected}
            model={model}
            weather={weather}
            weatherPending={weatherPending}
            headingId={headingId}
            tz={tz}
            mounted={mounted}
            units={units}
            climb={climb}
            distanceText={distanceText}
            altLabel={altLabel}
            altWithUnit={altWithUnit}
            climbText={climbText}
            windText={windText}
            showMap={showMap}
            onShowMapChange={setShowMap}
            maximiseHref={maximiseHref}
            replayHref={replayHref}
          />
        }
      />

      {/* The reconstruction method is behind the ⓘ. The model ATTRIBUTION is
          not: it is a licence obligation, so it stays on the page in both
          media, and the "a model run, not an observation" caveat stays with
          it — a prediction must never be readable as a record. */}
      <ForecastAttribution weather={weather} />
      {/* The note renders <p>s, so its print copy sits beside the paragraph,
          not inside it — a <p> cannot hold another <p>. */}
      <div className="hidden text-xs text-muted-foreground print:block">
        <ThermalsNote />
      </div>
    </div>
  );
}

/** How a thermal shape is built and what each mark on the rose means. One
 * definition, rendered in the ⓘ and again for print. */
function ThermalsNote() {
  return (
    <>
      <p>
        Each thermal pools every pilot&rsquo;s fixes through the same climb into
        100 m altitude bands. A band&rsquo;s core is the centre of its fixes,
        with each fix weighted by its climb rate, so a fix in sink counts for
        nothing. The rose and the sector readings are measured from each
        band&rsquo;s own core, so the thermal&rsquo;s lean and drift are
        already taken out of them.
      </p>
      <p>
        Wedge length is relative climb by side of the core, each wedge labelled
        with its mean climb or sink rate; the dashed ring is the measured
        working circle and the dotted ring the widest the field ranged, each
        labelled with its diameter. The solid &ldquo;actual&rdquo; arrow is the
        wind measured from the pilots&rsquo; circles; the dashed
        &ldquo;forecast&rdquo; arrow is the weather model&rsquo;s wind.
      </p>
    </>
  );
}

/**
 * The forecast arrow's caveat and the weather model's attribution, with the
 * reconstruction method behind the ⓘ. Wherever the rose is drawn with its
 * dashed "forecast" arrow — the section and the thermal map page alike — this
 * goes with it: the attribution is a licence obligation, and a prediction must
 * never be readable as a record.
 */
function ForecastAttribution({ weather }: { weather: TaskWeather | null }) {
  return (
    <p className="text-xs text-muted-foreground">
      <span className="inline-flex items-baseline gap-1">
        <span>
          The dashed &ldquo;forecast&rdquo; arrow is the weather
          model&rsquo;s wind — a model run, not an observation.
          {weather?.source
            ? ` Model: ${weather.source.attribution} (${weather.source.model}).`
            : ""}
        </span>
        <Explain label="How the thermals were reconstructed" className="self-center">
          <ThermalsNote />
        </Explain>
      </span>
    </p>
  );
}

/**
 * What a task with no shared thermal shows, on the section and on the thermal
 * map page alike.
 */
export function NoThermalsNote() {
  return (
    <p className="text-sm text-muted-foreground">
      No thermal on this task was shared by two pilots, so there is nothing
      to reconstruct: a thermal's shape comes from the tracks that circled
      it together.
    </p>
  );
}

/**
 * One thermal's rose over the terrain it worked, at the size of the screen:
 * the body of the thermal map page (pages/TaskThermalMap.tsx, #816). It was a
 * FullScreenSheet over the section until 2026-11; it is a page now, so the
 * thermal comes from the query (`?thermal=`), never from the section that
 * linked here — a reload or a shared link has no section underneath.
 *
 * The backdrop is ON by default here (it is what the page is for), and
 * `?map=0` remembers turning it off. The page is a `fill` page (rac/page-bar):
 * the figure's box is whatever the screen has left under the bar, and the
 * page does not scroll, so one finger pans this map (cooperative gestures are
 * off — the map is the page's whole subject). Nothing is fixed to the screen,
 * and the way back is the bar's.
 */
export function ThermalMapView({
  thermals,
  weather,
}: {
  thermals: FieldThermalsSummary;
  weather: TaskWeather | null;
}) {
  const units = useUnits();
  const climb = unitDisplay("m/s", units);
  const [searchParams] = useSearchParams();
  const selected = shownThermal(searchParams.get(THERMAL_PARAM), thermals.shapes);
  const model = useMemo(() => modelWindFor(selected, weather), [selected, weather]);
  const [showMap, setShowMap] = useShowMap(true);
  const distanceText = (m: number) => shortDistanceLabel(m, units);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* min-h-56: a landscape phone, where the bar is not stuck and the
          page may scroll, still gets a figure worth looking at. */}
      <div className="relative min-h-56 w-full flex-1">
        {/* `fill`: the MAP spends the whole box — that is what maximising
            is for — and the rose floats over it as a centred square no
            bigger than the box's shorter edge. */}
        <RoseFigure
          shape={selected}
          model={model}
          climbFactor={climb.factor}
          climbUnit={climb.unit}
          distanceText={distanceText}
          showMap={showMap}
          onShowMapChange={setShowMap}
          cooperativeGestures={false}
          fill
          // Pinned to the box rather than sized as a percentage of it: the
          // box's height comes from flex, which a percentage cannot read.
          className="absolute inset-0"
        />
      </div>
      <ForecastAttribution weather={weather} />
    </div>
  );
}
