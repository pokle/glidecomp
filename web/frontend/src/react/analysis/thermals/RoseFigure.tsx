/** The thermal's rose as the section shows it: with its legend, its scale, the satellite backdrop and the way to the full-size map. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ThermalShapeSummary } from "@glidecomp/engine";
import { Button, LinkButton, ToggleButton } from "@/react/rac/button";
import { ExpandIcon } from "../charts/ExpandIcon";
import { cn } from "@/react/lib/utils";
import { type ModelWindProfile, ROSE_SIZE, roseGeometry, shapeLocation } from "./thermal-geometry";
import { RoseLegend, ThermalRose } from "./ThermalRose";

// The map backdrop stays a separate lazy chunk: mapbox-gl (and its CSS) load
// only when someone flips the toggle, and never in the SSR entry.
const ThermalRoseMap = lazy(() => import("./ThermalRoseMap"));

const HAS_MAP_TOKEN = Boolean(import.meta.env.VITE_MAPBOX_TOKEN);

/**
 * The rose over its optional satellite backdrop, with the figure's own
 * controls: the Map toggle, the maximise control on the map's own corner
 * (press to fill the screen; the browser Fullscreen API mapbox's own control
 * rides on does not exist on iPhones, so "the screen" is a page of its own,
 * the thermal map at /analysis/thermals/map, left with its bar's Back), the
 * legend, and — once the camera has been
 * panned or zoomed away — Re-centre. One component for the inline detail pane
 * AND the thermal map page, so the two can never disagree about behaviour.
 *
 * While the map is shown the rose stops taking pointer events: drags and
 * pinches belong to the map (inline, touch panning takes two fingers so one
 * finger still scrolls the page). And once the camera leaves the locked
 * framing the rose fades out entirely — its rings and wedges are drawn at
 * ground scale for that framing only, and over a moved camera they would be
 * a lie. The map's core marker keeps saying where the thermal is, and
 * Re-centre restores the locked view (and the rose with it).
 *
 * Two layouts. Inline the figure IS the rose's square. `fill` (the map page)
 * spends the whole box on the MAP — that is what maximising is for — with
 * the rose a centred square over it; the scale lock then keys off the
 * rose's own width (`scaleRef`), not the map's, so the rings stay at true
 * ground size while the map shows more terrain around them.
 *
 * Maximising is a LINK (#816), not a layer over the page: the full-size
 * figure is a route of its own, so Back, reload and a shared link all work
 * the way they do everywhere else. That page's bar has the way back to the
 * section it came from, so the figure carries no restore control of its own.
 */
export function RoseFigure({
  shape,
  model,
  climbFactor,
  climbUnit,
  distanceText,
  showMap,
  onShowMapChange,
  maximiseHref,
  cooperativeGestures = true,
  fill = false,
  className,
}: {
  shape: ThermalShapeSummary;
  model: ModelWindProfile | null;
  climbFactor: number;
  climbUnit: string;
  distanceText: (m: number) => string;
  /** URL state (`?map=`), owned by the page, so Back and a reload keep it. */
  showMap: boolean;
  onShowMapChange: (on: boolean) => void;
  /** Inline: where the maximise control goes — the thermal map page. */
  maximiseHref?: string;
  /** Two-finger touch pan — on inline maps embedded in the scrolling page. */
  cooperativeGestures?: boolean;
  /** Fill the parent box with the map, rose centred over it (the map page). */
  fill?: boolean;
  className?: string;
}) {
  const [away, setAway] = useState(false);
  const [recentreToken, setRecentreToken] = useState(0);
  // The rose's own square, when it is smaller than the map (fill mode).
  const roseBoxRef = useRef<HTMLDivElement>(null);
  // Hiding the map hands the figure straight back to the rose.
  useEffect(() => {
    if (!showMap) setAway(false);
  }, [showMap]);
  const loc = shapeLocation(shape);
  const rose = (
    <ThermalRose
      shape={shape}
      model={model}
      climbFactor={climbFactor}
      climbUnit={climbUnit}
      distanceText={distanceText}
    />
  );
  return (
    <div
      className={cn(
        "relative",
        fill ? "h-full w-full" : "mx-auto w-full max-w-80",
        className
      )}
    >
      {showMap ? (
        <Suspense fallback={null}>
          {/* Interactive, so no aria-hidden: the map canvas is focusable and
              carries mapbox's own "Map" label. */}
          <div className={cn("absolute inset-0 overflow-hidden", !fill && "rounded-lg")}>
            <ThermalRoseMap
              lat={loc.lat}
              lon={loc.lon}
              metresPerSvgUnit={roseGeometry(shape).metresPerPx}
              svgSize={ROSE_SIZE}
              cooperativeGestures={cooperativeGestures}
              onAwayChange={setAway}
              recentreToken={recentreToken}
              scaleRef={fill ? roseBoxRef : undefined}
            />
            {/* Scrim so the rose's ink stays legible over imagery — gone with
                the rose while exploring, so the terrain reads clean. */}
            <div
              className={cn(
                "pointer-events-none absolute inset-0 bg-background/30 transition-opacity",
                away && "opacity-0"
              )}
            />
          </div>
        </Suspense>
      ) : null}
      <div
        aria-hidden={showMap && away ? true : undefined}
        className={cn(
          "transition-opacity",
          // Inline the rose is the box; filling, it floats centred over the
          // map, a square no bigger than the shorter viewport edge.
          fill
            ? "absolute inset-0 flex items-center justify-center"
            : "relative",
          // Gestures over the figure belong to the map while it is shown.
          showMap && "pointer-events-none",
          showMap && away && "opacity-0"
        )}
      >
        {fill ? (
          // ThermalMapView's box is the screen under the bar, less a few
          // lines of text (about 100dvh-8rem); 4rem less again keeps the
          // square clear of the toolbar rows on a landscape screen.
          <div
            ref={roseBoxRef}
            className="w-full max-w-[min(100%,calc(100dvh-12rem))]"
          >
            {rose}
          </div>
        ) : (
          rose
        )}
      </div>
      <div className="absolute top-0 left-0 flex items-center gap-1 print:hidden">
        {HAS_MAP_TOKEN ? (
          <ToggleButton size="sm" isSelected={showMap} onChange={onShowMapChange}>
            Map
          </ToggleButton>
        ) : null}
        {/* In the toolbar, not floated at the figure's foot: stacked, the
            pinned pane clips the figure's bottom edge off screen, and an
            affordance to find your way back must not need finding itself. */}
        {showMap && away ? (
          <Button
            variant="outline"
            size="sm"
            onPress={() => setRecentreToken((t) => t + 1)}
          >
            Re-centre
          </Button>
        ) : null}
      </div>
      {/* The map's own maximise control, mapbox-style on the map's corner:
          press to take the whole screen. Shown while the map is. The map
          page has no twin of it: its bar's Back is the way home (#863, no
          second control where Back does the same thing). */}
      {maximiseHref && showMap ? (
        <div className="absolute top-8 right-0 print:hidden">
          <LinkButton
            variant="outline"
            size="icon-sm"
            aria-label="Maximise map"
            href={maximiseHref}
            // Marks the entry it pushes: the map page's Back is then a real
            // Back, which returns this section with its scroll.
          >
            <ExpandIcon />
          </LinkButton>
        </div>
      ) : null}
      <div className="absolute top-0 right-0">
        <RoseLegend />
      </div>
    </div>
  );
}

// --- Climb profile ---
