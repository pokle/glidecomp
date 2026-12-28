/**
 * The full-size map of a pilot's flight, `/pilot/:id/map`: read-only, to pan
 * and to zoom. The report card itself has the pre-rendered map
 * (score-detail/FlightMap.tsx), and this one is in its colours.
 *
 * Thin React wrapper around the shared analysis MapProvider (Mapbox — the
 * same renderer the analysis page uses; docs/mapbox-interactions-spec.md). Loaded lazily so the map library
 * stays out of the main app bundle.
 */
import { useEffect, useRef, useState } from "react";
import { getBoundingBox, type FlightEvent, type IGCFix, type XCTask } from "@glidecomp/engine";
import {
  createMapProvider,
  type FixRange,
  type MapProvider,
  type MapProviderOptions,
  type OpenDistanceLine,
  type BestProgressRoute,
} from "../../analysis/map-provider";
import { useMapAddWaypoint } from "../lib/use-map-add-waypoint";
import "mapbox-gl/dist/mapbox-gl.css";

/**
 * The ground the map opens on: the box its first fit frames, the flight's or,
 * without one, the task's turnpoints. Opening there, rather than on the globe
 * or the task, saves downloading a view the map would fly away from. None
 * without either.
 */
function openingBounds(
  task: XCTask | null,
  fixes: IGCFix[] | null,
): MapProviderOptions["bounds"] {
  const points =
    fixes && fixes.length > 0
      ? fixes
      : (task?.turnpoints ?? []).map((tp) => ({
          latitude: tp.waypoint.lat,
          longitude: tp.waypoint.lon,
        }));
  if (points.length === 0) return undefined;
  const box = getBoundingBox(points);
  return [
    [box.minLon, box.minLat],
    [box.maxLon, box.maxLat],
  ];
}

/** A pan/highlight request — bump `nonce` to re-trigger the same event. */
export interface MapFocus {
  event: FlightEvent;
  nonce: number;
}

export default function ScoreDetailMap({
  task,
  fixes,
  climbs,
  trackPending = false,
  events,
  focus,
  scrubIndex,
  openDistanceLine,
  bestProgressRoute,
  refitNonce = 0,
  onFramingChange,
}: {
  task: XCTask | null;
  fixes: IGCFix[] | null;
  /** Drawn heavier, as on the report card. Fix numbers of each. */
  climbs: readonly FixRange[];
  /**
   * The tracklog is still on its way. The map is not made until it arrives
   * (or fails), so it opens on the flight. Once made, the map stays.
   */
  trackPending?: boolean;
  events: FlightEvent[];
  focus: MapFocus | null;
  /** Draw the track only up to this fix (the time scrubber); null = whole flight. */
  scrubIndex?: number | null;
  /** The scored open-distance line (exit → furthest), when applicable. */
  openDistanceLine?: OpenDistanceLine | null;
  /** A landed-out pilot's routed distance-to-goal line, when applicable. */
  bestProgressRoute?: BestProgressRoute | null;
  /** Bump to put the map back on the whole flight. */
  refitNonce?: number;
  /** Whether the map is showing its fit, or the reader has moved off it. */
  onFramingChange?: (framed: boolean) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const addWaypoint = useMapAddWaypoint();
  const [provider, setProvider] = useState<MapProvider | null>(null);
  // On unmount React runs effect cleanups in definition order, so the map is
  // destroy()ed before the data-effect cleanups below run. Calling clear*()
  // on a destroyed Mapbox map throws (its style is gone), and an error thrown
  // while React is unmounting for a navigation takes the whole app down — a
  // blank page on browser-back. This flag lets the later cleanups skip work
  // that destroy() already did.
  const destroyedRef = useRef(false);
  // Read once, when the map is made: later ones are the effects' below.
  const openingRef = useRef({ task, fixes });
  openingRef.current = { task, fixes };
  // Once the map may be made, it stays made: a track reloading for the next
  // pilot moves it, never remakes it.
  const [mayOpen, setMayOpen] = useState(!trackPending);
  if (!trackPending && !mayOpen) setMayOpen(true);

  // Create the provider once per mount; destroy on unmount. Each mount gets
  // its own inner DOM node — StrictMode mounts twice, and the async provider
  // creation races otherwise over a shared container.
  useEffect(() => {
    const outer = containerRef.current;
    if (!outer || !mayOpen) return;
    const inner = document.createElement("div");
    inner.style.width = "100%";
    inner.style.height = "100%";
    outer.appendChild(inner);
    let cancelled = false;
    let created: MapProvider | null = null;
    destroyedRef.current = false;
    createMapProvider(inner, {
      appControls: false,
      addWaypoint,
      persistCamera: false,
      preRenderedColours: true,
      // Read from straight above, where 3D terrain shows nothing, and the
      // flat style is a quarter of the download (#1009).
      terrain: false,
      bounds: openingBounds(openingRef.current.task, openingRef.current.fixes),
    })
      .then((p) => {
        if (cancelled) {
          p.destroy();
          return;
        }
        created = p;
        setProvider(p);
      })
      .catch((err) => {
        console.error("Failed to initialise map:", err);
      });
    return () => {
      cancelled = true;
      destroyedRef.current = true;
      try {
        created?.destroy();
      } catch (err) {
        console.warn("Map teardown failed:", err);
      }
      setProvider(null);
      inner.remove();
    };
  }, [addWaypoint, mayOpen]);

  useEffect(() => {
    if (!provider || !task) return;
    void provider.setTask(task);
    return () => {
      if (!destroyedRef.current) provider.clearTask();
    };
  }, [provider, task]);

  useEffect(() => {
    if (!provider || !fixes || fixes.length === 0) return;
    provider.setTrack(fixes, climbs);
    return () => {
      if (!destroyedRef.current) provider.clearTrack();
    };
  }, [provider, fixes, climbs]);

  // Declared after the track effect so it runs later in the same commit:
  // setTrack redraws the whole line, so the clip must be re-applied whenever
  // the fixes (re)load, not just when the scrub position moves.
  useEffect(() => {
    if (!provider) return;
    provider.setTrackScrub(scrubIndex ?? null);
  }, [provider, fixes, climbs, scrubIndex]);

  useEffect(() => {
    if (!provider || events.length === 0) return;
    provider.setEvents(events);
    return () => {
      if (!destroyedRef.current) provider.clearEvents();
    };
  }, [provider, events]);

  useEffect(() => {
    if (!provider || !openDistanceLine) return;
    provider.setOpenDistanceLines([openDistanceLine]);
    return () => {
      if (!destroyedRef.current) provider.clearOpenDistanceLines();
    };
  }, [provider, openDistanceLine]);

  useEffect(() => {
    if (!provider || !bestProgressRoute) return;
    provider.setBestProgressRoute(bestProgressRoute);
    return () => {
      if (!destroyedRef.current) provider.clearBestProgressRoute();
    };
  }, [provider, bestProgressRoute]);

  useEffect(() => {
    if (!provider || !focus) return;
    provider.panToEvent(focus.event);
  }, [provider, focus]);

  const framingCb = useRef(onFramingChange);
  framingCb.current = onFramingChange;
  useEffect(() => {
    provider?.onFramingChange((framed) => framingCb.current?.(framed));
  }, [provider]);

  useEffect(() => {
    if (provider && refitNonce > 0) provider.refit();
  }, [provider, refitNonce]);

  // Keep the map painted correctly when the responsive layout resizes it.
  useEffect(() => {
    const container = containerRef.current;
    if (!provider || !container) return;
    // `keepView`: this map is evidence, framed on a flight. When its box
    // changes size (the floating window going small or large, a phone being
    // turned) it should go on showing that flight, not a crop of it.
    const observer = new ResizeObserver(() => provider.invalidateSize({ keepView: true }));
    observer.observe(container);
    return () => observer.disconnect();
  }, [provider]);

  return (
    <div ref={containerRef} className="h-full w-full">
      {mayOpen ? null : (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
          Loading map…
        </div>
      )}
    </div>
  );
}
