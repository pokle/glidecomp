/**
 * Map Provider Interface
 *
 * Abstraction layer for map visualization, backed by MapBox GL JS.
 */

import type { IGCFix, XCTask, FlightEvent, FlightSegments, AreaFeatureCollection } from '@glidecomp/engine';
import type { TrackStanding } from './field-scores';
import type { MapAnnotationLayer } from './map-annotations';

/** A loaded track with metadata for multi-track display */
// Shared with the report card.
import type { BestProgressRoute, OpenDistanceLine } from "../react/score-detail/report-card";
import type { AddWaypointContext } from "./map-add-waypoint";
export type { BestProgressRoute, OpenDistanceLine };

export interface LoadedTrack {
    pilotName: string;
    date: Date | null;
    filename: string;
    fixes: IGCFix[];
    events: FlightEvent[];
    /** Typed glide/climb data built by detectFlight alongside the events */
    segments: FlightSegments;
    /** The pilot's public id, on a track loaded from a competition task. It
     *  is what a published result is paired to the track by. */
    compPilotId?: string;
}



/**
 * Interaction mode for the map. Controls which click/hover handlers are active.
 * - 'view': default mode — track clicks, turnpoint clicks, hover cursors all active
 * - 'add-waypoint': task editor map-click mode — crosshair cursor, all other clicks suppressed
 */
export type MapInteractionMode = 'view' | 'add-waypoint';

/**
 * A pickable waypoint marker for the task route editor. Loaded from a
 * competition waypoint file and drawn as a small clickable dot the user can
 * pick to add as a turnpoint. `id` is opaque to the provider — it's echoed
 * back through onWaypointClick so the caller can resolve the source record.
 */
export interface MapWaypoint {
    id: string;
    /** Short code shown as the marker label (e.g. "A01"). */
    code: string;
    /** Long descriptive name shown on hover (e.g. "BORDANO LANDING"). */
    name: string;
    lat: number;
    lon: number;
}

/**
 * Extra context the provider can attach to an add-waypoint map pick, when its
 * data source offers it. Everything is best-effort: the Mapbox provider fills
 * what it can from the terrain DEM and the rendered label tiles.
 */
export interface MapPickDetails {
    /** Ground elevation in metres AMSL at the picked point (terrain DEM). */
    elevation?: number;
    /** Name of the nearest labelled feature (peak, locality, POI) on screen
     *  near the pick, e.g. "Mount Bogong". */
    placeName?: string;
    /** Nearest peak (`natural-point`/landform) label to the tap, when one falls
     *  inside the label-search box — the snap-to-peak candidate. The dialog
     *  decides whether to auto-snap or only offer it (see the metre threshold in
     *  route-editor's `peakSnapMode`). Absent when no peak is close. */
    peak?: PickedPeak;
}

/** A peak label found near an add-waypoint tap — the snap-to-peak candidate. */
export interface PickedPeak {
    /** The peak's label text, e.g. "Mount Bogong". */
    name: string;
    /** Summit node coordinates (the label's Point geometry). */
    lat: number;
    lon: number;
    /** Ground distance from the tapped point to the summit node, metres. */
    distanceM: number;
    /** Summit elevation, metres AMSL — surveyed `elevation_m` when the style
     *  carries it, else re-queried from the terrain DEM at the summit; absent
     *  when neither is available. */
    elevation?: number;
    /** Whether the summit label sat within the finger-width auto-snap pixel
     *  tolerance of the tap. One of the two auto-snap guards (the other is the
     *  ground-distance cap, applied in the dialog); a screen-space fact only the
     *  provider can measure. */
    withinTapPx: boolean;
}

/**
 * Bounds in degrees
 */
export interface MapBounds {
    north: number;
    south: number;
    east: number;
    west: number;
}

/**
 * Where the camera is, exactly — the view one provider instance can hand to
 * the next when the same map is re-created somewhere else (the waypoint
 * editor's inline pane and its full-screen sheet are two instances of one
 * map, and an admin who has framed a valley must not be dropped back on the
 * globe by maximising it).
 *
 * Bounds cannot do this job: fitting a box pads it and clamps the zoom, so
 * every hand-over would drift a little further out.
 */
export interface MapCamera {
    lat: number;
    lon: number;
    zoom: number;
    pitch: number;
    bearing: number;
}

/** Part of a flight, by fix number, both ends included. */
export interface FixRange {
    startIndex: number;
    endIndex: number;
}

/**
 * The map's full surface, as one contract.
 *
 * There was a second provider once (Leaflet, removed in #358), and while it
 * lived most of this interface was optional — `setMultiTrack?`, `set3DMode?`
 * and the rest meant "Mapbox does this, Leaflet doesn't". With one provider
 * left, that optionality bought nothing and cost the type checker: a `?.` at
 * every call site can never be false, and renaming a method here turned its
 * callers into silent no-ops instead of compile errors.
 *
 * So every member is required. A future provider that genuinely cannot do
 * something implements it as a no-op rather than omitting it, and the two
 * `supports*` flags stay as the honest way to ask about a capability.
 */
export interface MapProvider {
    /**
     * Render flight track on the map. `climbs`, by fix number, are drawn
     * heavier on a map in the pre-rendered map's colours.
     */
    setTrack(fixes: IGCFix[], climbs?: readonly FixRange[]): void;

    /** Clear the flight track from the map */
    clearTrack(): void;

    /** Clip the rendered track to fixes[0..index] and mark that position
     *  (the score-details time scrubber). Pass null to restore the full
     *  track and remove the marker. No-op when no track is loaded; affects
     *  the 2D track rendering only. */
    setTrackScrub(index: number | null): void;

    /** Render task turnpoints and cylinders. By default fits the view to the
     *  task when no track is loaded; pass `{ fit: false }` to leave the current
     *  view alone (the route editor uses this so live edits don't re-zoom). */
    setTask(task: XCTask, options?: { fit?: boolean }): Promise<void>;

    /** Clear the task from the map */
    clearTask(): void;

    /** Render event markers on the map */
    setEvents(events: FlightEvent[]): void;

    /** Clear event markers from the map */
    clearEvents(): void;

    /** Pan to and highlight an event location. If skipPan is true, only highlights without panning. */
    panToEvent(event: FlightEvent, options?: { skipPan?: boolean }): void;

    /** Get current visible bounds */
    getBounds(): MapBounds;

    /** Where the camera is now — to re-open another instance of this map on
     *  the same view (see {@link MapCamera}). */
    getCamera(): MapCamera;

    /** Register callback for when map bounds change */
    onBoundsChange(callback: () => void): void;

    /** Clean up resources */
    destroy(): void;

    /** Tell the map to resize/redraw (call after container size changes) */
    invalidateSize(options?: { keepView?: boolean }): void;

    /** Put the map back on its last fit (the whole flight, the whole task). */
    refit(): void;

    /** Told `false` when the reader moves the map off its fit, or a flight
     * to a point leaves it, and `true` when a fit puts it back. */
    onFramingChange(callback: (framed: boolean) => void): void;

    /** Whether this provider supports 3D track rendering */
    supports3D: boolean;

    /** Enable/disable 3D track rendering (only available if supports3D is true) */
    set3DMode(enabled: boolean): void;

    /** Show/hide task visualization (cylinders, lines, labels) */
    setTaskVisibility(visible: boolean): void;

    /** Show/hide track visualization */
    setTrackVisibility(visible: boolean): void;

    /** Whether this provider supports the speed overlay (all-glide chevrons/labels) */
    supportsSpeedOverlay: boolean;

    /** Enable/disable speed overlay for all glide segments */
    setSpeedOverlay(enabled: boolean): void;

    /** Register callback for when user clicks on the track */
    onTrackClick(callback: (fixIndex: number) => void): void;

    /** Register callback for when user clicks on a task turnpoint */
    onTurnpointClick(callback: (turnpointIndex: number) => void): void;

    /** Pan to a turnpoint center without changing zoom */
    panToTurnpoint(turnpointIndex: number): void;

    /** Fly the view to a bare coordinate — used to locate a waypoint from the
     *  editor's table. Zooms in to at least `minZoom` so the point is legible,
     *  but never zooms further out than the current level. */
    panTo(lat: number, lon: number, minZoom?: number): void;

    /** Show a HUD overlay with metrics for a non-glide track point */
    showTrackPointHUD(fixIndex: number): void;

    /** Hide the track point HUD overlay */
    hideTrackPointHUD(): void;

    /** Register callback for map click (used by task editor to add waypoints).
     *  `details` carries best-effort extra context (ground elevation, nearby
     *  place name) — see MapPickDetails; undefined when none is available. */
    onMapClick(callback: (lat: number, lon: number, details?: MapPickDetails) => void): void;

    /** Set the active interaction mode (controls which click/hover handlers fire) */
    setInteractionMode(mode: MapInteractionMode): void;

    // ── Editable waypoint markers (task route editor) ──

    /** Draw pickable waypoint markers (loaded from a waypoint file). Replaces
     *  any previously drawn set. Markers stay clickable in every interaction
     *  mode so they can be picked while add-waypoint (map-click) mode is on. */
    setWaypoints(waypoints: MapWaypoint[]): void;

    /** Clear all pickable waypoint markers */
    clearWaypoints(): void;

    /** Fit the view to the currently-set waypoint markers (used after loading
     *  a waypoint file so the whole set is visible). No-op if none are set. */
    fitToWaypoints(): void;

    /** Fit the view to an arbitrary box — used by the place search, where the
     *  geocoder returns a town's or a region's extent and zooming to its
     *  centre point alone would tell us nothing about how big it is.
     *  `maxZoom` caps how far a pin-sized box pulls the camera in. */
    fitToBounds(bounds: MapBounds, options?: { maxZoom?: number }): void;

    // ── A competition's hazards and areas of interest ──

    /** Draw a competition's hazards and areas of interest (engine
     *  `area-features.ts`): areas, lines and points in the colours their
     *  author gave them, named once zoomed in. A tap on one opens a popup
     *  with its name, layer and description. Replaces any set drawn before. */
    setAreaFeatures(collection: AreaFeatureCollection): void;

    /** Clear the hazards and areas of interest */
    clearAreaFeatures(): void;

    /** Register callback for when the user clicks a pickable waypoint marker */
    onWaypointClick(callback: (waypoint: MapWaypoint) => void): void;

    /** Get the annotation layer for direct control (Mapbox only) */
    getAnnotationLayer(): MapAnnotationLayer | null;

    // ── Multi-track support ──

    /**
     * Render multiple tracks on the map. A track's colour is its place in
     * `tracks` (orange = first, grey = last), so pass them in standing order.
     * `standings` gives each track its rank, paired by `LoadedTrack.filename`,
     * best first; a track with no rank is drawn and never numbered.
     */
    setMultiTrack(tracks: LoadedTrack[], standings: TrackStanding[]): void;

    /** Clear all multi-track rendering */
    clearMultiTrack(): void;

    /** Register callback for when user clicks on a track in multi-track mode.
     *  Returns the track index and fix index. */
    onMultiTrackClick(callback: (trackIndex: number, fixIndex: number) => void): void;

    /** Show pilot name in HUD */
    showTrackPointHUDWithName(fixIndex: number, pilotName: string): void;

    // ── Open distance support ──

    /** Draw scored open-distance lines (take-off exit → furthest fix), each
     *  annotated with its distance. Replaces any previously drawn lines. */
    setOpenDistanceLines(lines: OpenDistanceLine[]): void;

    /** Clear all open-distance lines */
    clearOpenDistanceLines(): void;

    // ── Best-progress (landout) route support ──

    /** Draw a landed-out pilot's routed distance-to-goal line (best-progress
     *  point → un-reached turnpoints → goal), labelled with the remaining
     *  distance. Replaces any previously drawn route. */
    setBestProgressRoute(route: BestProgressRoute): void;

    /** Clear the best-progress route line */
    clearBestProgressRoute(): void;
}

/** Options for the provider factory. */
export interface MapProviderOptions {
    /**
     * Add the analysis-app chrome (menu + panel-toggle buttons). Default
     * true; embedders like the score-details page pass false to get a plain
     * map with only the standard navigation controls.
     */
    appControls?: boolean;

    /**
     * A long press or right-click on the map opens a popup with that point's
     * coordinates, a Copy button and links to Google Maps and Apple Maps
     * (`point-coordinates.ts`). On by default, on every map.
     */
    pointCoordinates?: boolean;

    /**
     * The point popup also offers to add the point to a competition's
     * waypoints, for an organiser (`map-add-waypoint.ts`). Asked each time
     * the popup opens: where the map is now. Left out, it offers none.
     */
    addWaypoint?: () => AddWaypointContext;

    /**
     * Open on this exact view instead of the one the last map left behind.
     * For handing the camera from one instance to another (see
     * {@link MapCamera}) — the persisted location is debounced by seconds and
     * shared app-wide, so it cannot answer "carry on from where that map is".
     */
    camera?: MapCamera;

    /**
     * Open framed on this ground, `[[west, south], [east, north]]`, as a fit
     * frames it: 50 px padding, north up, looking straight down. A map that
     * knows what it will show passes it, so it does not open on the whole
     * world (or wherever the last map was left) and then fly in: the tiles
     * for that first view are about a megabyte nobody looks at. `camera`
     * beats it.
     */
    bounds?: [[number, number], [number, number]];

    /**
     * Draw the ground in 3D, over elevation tiles, with a sky. Default true.
     * False draws it flat, and Outdoors becomes Mapbox's own Outdoors, which
     * shades relief from vector tiles. For a map read from straight above,
     * where 3D shows nothing: the report card's. Its 3D mode is not for it.
     */
    terrain?: boolean;

    /**
     * Save this map's camera as the place every map opens next (debounced by
     * seconds, and once more on destroy). Default true. A map that shows one
     * thing in passing, such as the report card's, passes false so it never
     * moves where the analysis map opens.
     */
    persistCamera?: boolean;

    /**
     * Draw the task and the flight in the pre-rendered map's colours
     * (`comp-map/colours.ts`), so that a map opened from one looks like it:
     * its light colours on a light style, its dark ones on satellite pictures
     * and the dark style. Default false: the analysis map's own colours, by
     * height and by type of turnpoint.
     */
    preRenderedColours?: boolean;
}

/**
 * Factory function to create a map provider.
 * Uses dynamic import so the map code is bundled in its own chunk.
 */
export async function createMapProvider(
    container: HTMLElement,
    options: MapProviderOptions = {}
): Promise<MapProvider> {
    const { createMapBoxProvider } = await import('./mapbox-provider');
    return createMapBoxProvider(container, options);
}
