/**
 * Editable route map for the task route editor (RouteEditorDialog).
 *
 * A thin React wrapper around the shared analysis MapProvider — the same
 * Mapbox renderer the score-details map uses, so visuals follow
 * docs/mapbox-interactions-spec.md. It renders the task being edited live
 * (cylinders + optimised route line), draws loaded waypoints as pickable
 * markers, and reports picks back:
 *   - clicking a waypoint marker  → onWaypointPick(waypoint)
 *   - clicking bare ground (pick mode) → onMapPick(lat, lon)
 *
 * Loaded lazily (via React.lazy in the dialog) so the map library and CSS
 * stay out of the SSR'd task-detail bundle.
 */
import { useEffect, useRef, useState } from "react";
import { areaFeatureBounds, type AreaFeatureCollection, type XCTask } from "@glidecomp/engine";
import {
  createMapProvider,
  type MapBounds,
  type MapCamera,
  type MapPickDetails,
  type MapProvider,
  type MapWaypoint,
} from "../../analysis/map-provider";
import { PLACE_SEARCH_AVAILABLE } from "@/react/lib/geocode";
import { PlaceSearchField } from "./PlaceSearchField";
import { useMapAddWaypoint } from "@/react/lib/use-map-add-waypoint";
import "mapbox-gl/dist/mapbox-gl.css";

/** How far the camera comes in for a place the geocoder gave no extent for. */
const PLACE_FALLBACK_ZOOM = 10;

export default function RouteMap({
  task,
  waypoints,
  areaFeatures,
  addMode,
  fitNonce,
  focus,
  placeSearch = false,
  searchBelow = false,
  keepView = false,
  initialCamera,
  onCameraChange,
  onWaypointPick,
  onMapPick,
}: {
  /** The task being edited — drawn live as cylinders + optimised route line. */
  task: XCTask | null;
  /** Loaded waypoints, drawn as pickable markers. */
  waypoints: MapWaypoint[];
  /**
   * The competition's hazards and areas of interest, drawn under the
   * waypoints (docs/area-features.md). A tap on one says what it is.
   */
  areaFeatures?: AreaFeatureCollection;
  /**
   * When false (default): a tap picks the nearest loaded waypoint within a
   * finger-friendly tolerance. When true: a tap reports its ground point via
   * onMapPick so the editor can place a brand-new waypoint (crosshair cursor).
   */
  addMode: boolean;
  /**
   * Bump this to fit the view to the current waypoints (e.g. after loading a
   * file). Fitting is NOT tied to every `waypoints` change, so editing a
   * coordinate doesn't re-zoom the map out from under the user.
   */
  fitNonce?: number;
  /**
   * Fly the map to a waypoint's coordinates (from a table-row click). `key`
   * changes on every request so clicking the same row re-centres after the
   * user has panned away; the coordinates themselves don't retrigger. With
   * `bounds` (a line or an area), the view is fitted to that box instead.
   */
  focus?: { lat: number; lon: number; key: number; bounds?: MapBounds } | null;
  /**
   * Show the search box above the map. Off by default, and meant for
   * editing surfaces: a brand-new competition has no waypoints to fit to, so
   * the map opens on the whole globe and searching is the only way to reach
   * the valley the organiser is setting up. Once there are waypoints it finds
   * those too, by code or name. Each place search is a billed geocoding
   * request, so leave it off on read-only public views.
   */
  placeSearch?: boolean;
  /**
   * The search box goes UNDER the map. For a map whose top right corner
   * carries the size buttons of a floating detail (the waypoints page, the
   * route editor; components/FloatingWindow.tsx): above, the field would sit under them,
   * and under the window's grabber.
   */
  searchBelow?: boolean;
  /**
   * When the map's box changes size, go on showing the same ground — the
   * fit, or the reader's own view — rather than a crop of it, as the report
   * card's map does (`invalidateSize({ keepView: true })`). For a map that
   * changes size under the reader: a floating window going small or large.
   * Off by default, so a map that has not asked for it resizes exactly as it
   * did. Note that a map resized this way to under 240 px also paints out
   * the task's labels (the provider's compact rule, which touches nothing
   * else): a route drawn in a small window is a picture of the route.
   */
  keepView?: boolean;
  /**
   * Open on this exact view instead of the globe (or wherever the last map
   * anywhere in the app left off). For handing the camera to the next
   * instance of the same map — the waypoints map, coming back from Add
   * waypoint or a waypoint's page, which unmounted it. Read once, at mount;
   * changing it later does nothing.
   *
   * Passing one also suppresses the mount-time fit to the waypoints: an
   * explicit view beats a computed one, or maximising would throw the admin
   * back out to the whole set every time.
   */
  initialCamera?: MapCamera | null;
  /** Reports the camera whenever it settles, so the caller can hand it to
   *  the next instance (see `initialCamera`). */
  onCameraChange?: (camera: MapCamera) => void;
  onWaypointPick: (waypoint: MapWaypoint) => void;
  /** Ground pick. `details` carries best-effort extras from the Mapbox data
   *  (ground elevation, nearby place name), when available. */
  onMapPick: (lat: number, lon: number, details?: MapPickDetails) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const addWaypoint = useMapAddWaypoint();
  const [provider, setProvider] = useState<MapProvider | null>(null);
  // See ScoreDetailMap: clear*() on a destroyed map throws and blanks the app
  // on unmount; this flag lets the data-effect cleanups skip what destroy did.
  const destroyedRef = useRef(false);

  // Latest pick handlers held in refs so the provider callbacks (registered
  // once) always call the current closure without re-registering.
  const onWaypointPickRef = useRef(onWaypointPick);
  const onMapPickRef = useRef(onMapPick);
  const onCameraChangeRef = useRef(onCameraChange);
  onWaypointPickRef.current = onWaypointPick;
  onMapPickRef.current = onMapPick;
  onCameraChangeRef.current = onCameraChange;

  // The hand-over camera as it was at mount — the map is created with it, so
  // a later prop change would only fight whatever the user has done since.
  const initialCameraRef = useRef(initialCamera);

  // Create the provider once per mount; destroy on unmount. Each mount gets
  // its own inner node (StrictMode double-mount guard over a shared container).
  useEffect(() => {
    const outer = containerRef.current;
    if (!outer) return;
    const inner = document.createElement("div");
    inner.style.width = "100%";
    inner.style.height = "100%";
    outer.appendChild(inner);
    let cancelled = false;
    let created: MapProvider | null = null;
    destroyedRef.current = false;
    createMapProvider(inner, {
      appControls: false,
      camera: initialCameraRef.current ?? undefined,
      addWaypoint,
    })
      .then((p) => {
        if (cancelled) {
          p.destroy();
          return;
        }
        created = p;
        p.onWaypointClick((wp) => onWaypointPickRef.current(wp));
        p.onMapClick((lat, lon, details) => onMapPickRef.current(lat, lon, details));
        p.onBoundsChange(() => onCameraChangeRef.current?.(p.getCamera()));
        setProvider(p);
      })
      .catch((err) => {
        console.error("Failed to initialise route map:", err);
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
  }, [addWaypoint]);

  // Fit the view when the route first appears and each time it grows (open,
  // pick, add) — but not on coordinate-only edits (drag, typing), so fine
  // adjustments don't re-zoom the map out from under the user.
  const lastFitCountRef = useRef(-1);
  useEffect(() => {
    if (!provider) return;
    const count = task?.turnpoints.length ?? 0;
    if (task && count > 0) {
      void provider.setTask(task, { fit: count > lastFitCountRef.current });
      lastFitCountRef.current = count;
    } else if (!destroyedRef.current) {
      provider.clearTask();
      lastFitCountRef.current = -1;
    }
  }, [provider, task]);

  useEffect(() => {
    if (!provider) return;
    provider.setWaypoints(waypoints);
    return () => {
      if (!destroyedRef.current) provider.clearWaypoints();
    };
  }, [provider, waypoints]);

  // Fit to the waypoints only when the caller bumps fitNonce (e.g. after a
  // load), so editing a coordinate doesn't re-zoom the map.
  // Seeded with the caller's nonce when the map opens on a handed-over
  // camera, so the mount-time fit is skipped and only a LATER bump fits.
  const lastFitNonce = useRef<number | undefined>(
    initialCameraRef.current ? fitNonce : undefined
  );
  useEffect(() => {
    if (!provider) return;
    // The waypoints are the area. With none, the hazards and areas of
    // interest are; they are not added to the waypoints' fit, because one
    // shire boundary among them would take the view out to the whole region.
    const areaBounds =
      waypoints.length === 0 && areaFeatures && areaFeatures.features.length > 0
        ? areaFeatures.features
            .map((f) => areaFeatureBounds(f.geometry))
            .reduce((a, b) => ({
              west: Math.min(a.west, b.west),
              south: Math.min(a.south, b.south),
              east: Math.max(a.east, b.east),
              north: Math.max(a.north, b.north),
            }))
        : null;
    if (waypoints.length === 0 && !areaBounds) return;
    if (fitNonce !== lastFitNonce.current) {
      lastFitNonce.current = fitNonce;
      if (areaBounds) provider.fitToBounds(areaBounds);
      else provider.fitToWaypoints();
    }
  }, [provider, fitNonce, waypoints, areaFeatures]);

  useEffect(() => {
    if (!provider || !areaFeatures) return;
    provider.setAreaFeatures(areaFeatures);
    return () => {
      if (!destroyedRef.current) provider.clearAreaFeatures();
    };
  }, [provider, areaFeatures]);

  useEffect(() => {
    if (!provider) return;
    provider.setInteractionMode(addMode ? "add-waypoint" : "view");
  }, [provider, addMode]);

  // Fly to a waypoint when a table row asks to (keyed so repeat clicks re-centre).
  const lastFocusKey = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!provider || !focus) return;
    if (focus.key === lastFocusKey.current) return;
    lastFocusKey.current = focus.key;
    // A line or an area is shown whole; a point is flown to.
    if (focus.bounds) provider.fitToBounds(focus.bounds, { maxZoom: 15 });
    else provider.panTo(focus.lat, focus.lon);
  }, [provider, focus]);

  // Keep the map painted correctly as the responsive layout resizes it.
  useEffect(() => {
    const container = containerRef.current;
    if (!provider || !container) return;
    const observer = new ResizeObserver(() => provider.invalidateSize({ keepView }));
    observer.observe(container);
    return () => observer.disconnect();
  }, [provider, keepView]);

  // The search box sits above the map rather than floating over it: both
  // top corners already carry Mapbox controls (style picker, navigation,
  // geolocate), and a popover listbox in normal flow can't be clipped by the
  // container's overflow-hidden. Or below it (`searchBelow`). Either way the
  // map's own element keeps its place among its siblings, so moving the
  // search, or dropping it, never remounts the map.
  const showSearch = placeSearch && PLACE_SEARCH_AVAILABLE;
  const search = (
    <div
      className={
        searchBelow
          ? "shrink-0 border-t border-border bg-card p-1.5"
          : "shrink-0 border-b border-border bg-card p-1.5"
      }
    >
      <PlaceSearchField
        isDisabled={!provider}
        waypoints={waypoints}
        onWaypointPick={(wp) => provider?.panTo(wp.lat, wp.lon)}
        onPick={(place) => {
          if (!provider) return;
          if (place.bounds) provider.fitToBounds(place.bounds);
          else provider.panTo(place.lat, place.lon, PLACE_FALLBACK_ZOOM);
        }}
      />
    </div>
  );
  return (
    <div className="flex h-full w-full flex-col">
      {showSearch && !searchBelow ? search : null}
      <div ref={containerRef} className="min-h-0 w-full flex-1" />
      {showSearch && searchBelow ? search : null}
    </div>
  );
}
