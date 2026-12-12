/**
 * The waypoints page's own state (pages/CompWaypoints.tsx): whether the map
 * is armed to place a waypoint, which hazard layers the reader hid, and
 * where a row's pin sends the map.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  HIDDEN_LAYER_PARAM,
  areaFeatureAnchor,
  areaFeatureBounds,
  areaFeatureLayer,
  type AreaFeature,
  type AreaFeatureCollection,
} from "@glidecomp/engine";
import type { MapBounds } from "../../analysis/map-provider";
import type { FloatingDetail } from "@/react/components/FloatingWindow";
import { parseCoords } from "./coords";
import type { AreaFeaturesState } from "./use-area-features";
import type { WpRow } from "./waypoints-draft";

/**
 * "Add from map", armed or not: in the URL on the full-size map, in state on
 * the list.
 */
export function useAddFromMap(view: "list" | "map") {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // Armed by "Add from map": the next tap opens Add waypoint on that point.
  // On the list it disarms — on a map this small, the tap after that should
  // pan. On the full-size page it stays armed, in the URL (see the top).
  const [listAddMode, setListAddMode] = useState(false);
  const addMode = view === "map" ? searchParams.get("add") === "1" : listAddMode;
  const setAddMode = (on: boolean) => {
    if (view === "map") {
      // Merged, so the layers of hazards the reader hid stay hidden.
      const next = new URLSearchParams(searchParams);
      if (on) next.set("add", "1");
      else next.delete("add");
      setSearchParams(next, { replace: true, state: location.state });
    } else setListAddMode(on);
  };
  // Armed on the list, the full-size page opens armed (`fullTo`, below): the
  // arming went there with the map, so the list does not keep it as well.
  useEffect(() => {
    if (view === "map") setListAddMode(false);
  }, [view]);
  return { addMode, setAddMode };
}

/**
 * The hazard layers this reader hid, in the URL, and what the map draws of
 * the rest. `hideQuery` carries them to the full-size map and the PDF.
 */
export function useHiddenLayers(area: AreaFeaturesState) {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // Any reader may hide a layer of them, or all of them, from this page,
  // its map and its printed map. A view of the page, not a change to it, so
  // it is in the URL (guide 2.4): once for each hidden layer, written with a
  // replace, and carried by the links to the full-size map and the PDF.
  const hiddenLayers = searchParams.getAll(HIDDEN_LAYER_PARAM);
  const hiddenKey = hiddenLayers.join("\u0000");
  const setHiddenLayers = (layers: string[]) => {
    const next = new URLSearchParams(searchParams);
    next.delete(HIDDEN_LAYER_PARAM);
    for (const l of layers) next.append(HIDDEN_LAYER_PARAM, l);
    setSearchParams(next, { replace: true, state: location.state });
  };
  // What the map draws: one object for as long as neither changes, so the
  // map does not draw the set again on every render.
  const shownArea = useMemo((): AreaFeatureCollection | undefined => {
    if (area.status !== "ready") return undefined;
    const hidden = new Set(hiddenKey ? hiddenKey.split("\u0000") : []);
    return {
      type: "FeatureCollection",
      features: area.features.features.filter((f) => !hidden.has(areaFeatureLayer(f))),
    };
  }, [area, hiddenKey]);
  // The hidden layers, for the links that leave this page for another view
  // of the same waypoints: the full-size map and the PDF.
  const hideQuery =
    hiddenLayers.length > 0
      ? `?${new URLSearchParams(hiddenLayers.map((l) => [HIDDEN_LAYER_PARAM, l]))}`
      : "";
  return { hiddenLayers, setHiddenLayers, hideQuery, shownArea };
}

/**
 * Where the map is asked to go: a waypoint's point, or a hazard's whole
 * extent. `reveal` brings a put-away map window back, away from the row in
 * `listRef` that was pressed.
 */
export function useMapFocus(
  reveal: FloatingDetail["reveal"],
  listRef: RefObject<HTMLDivElement | null>
) {
  // Fly-to-waypoint request from a row's pin (see `locate`).
  // A line or an area carries its box, and the map shows the whole of it.
  const [focus, setFocus] = useState<{
    lat: number;
    lon: number;
    key: number;
    bounds?: MapBounds;
  } | null>(null);
  const focusSeq = useRef(0);

  // Fly the map to a row's coordinates (bumping the key so a repeat press on
  // the same row re-centres). No-op when the row's coordinates aren't valid.
  // A row is a question put to the map: if the window was put away, this is
  // the moment it is wanted, and away from the row that was pressed.
  const locate = useCallback(
    (r: Pick<WpRow, "id" | "coords">) => {
      const c = parseCoords(r.coords);
      if (!c) return;
      reveal(listRef.current?.querySelector(`[role="row"][data-key="${r.id}"]`));
      setFocus({ lat: c.lat, lon: c.lon, key: ++focusSeq.current });
    },
    [reveal]
  );

  const locateFeature = useCallback(
    (f: AreaFeature) => {
      const [lon, lat] = areaFeatureAnchor(f.geometry);
      reveal(listRef.current?.querySelector(`[role="row"][data-key="${f.id}"]`));
      setFocus({
        lat,
        lon,
        key: ++focusSeq.current,
        bounds: f.geometry.type === "Point" ? undefined : areaFeatureBounds(f.geometry),
      });
    },
    [reveal]
  );

  return { focus, locate, locateFeature };
}
