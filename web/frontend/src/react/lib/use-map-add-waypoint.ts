/**
 * Where a map on a page of the app is, for its point popup's Add waypoint
 * links (analysis/map-add-waypoint.ts): the competition in the URL, whether
 * the page is that comp's waypoints editor, and the router, so a link is
 * followed without loading the app again and Cancel on the Add waypoint page
 * comes back to this map as it was.
 *
 * Read from the route rather than passed down, so a map needs no new prop:
 * every map under `/comp/:compId/…` belongs to that comp.
 */
import { useCallback, useRef } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { AddWaypointContext } from "../../analysis/map-add-waypoint";
import { idFromSegment } from "./slug";

/** A pathname inside a comp's waypoints editor. */
const WAYPOINTS_EDITOR = /^\/comp\/[^/]+\/waypoints(?:\/|$)/;

/**
 * A stable function answering where the map is now. Stable, because a map is
 * made once per mount and keeps the function it was given.
 */
export function useMapAddWaypoint(): () => AddWaypointContext {
  const { compId } = useParams<{ compId: string }>();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const now = useRef<AddWaypointContext>({});
  now.current = {
    compId: compId ? idFromSegment(compId) : null,
    inEditor: WAYPOINTS_EDITOR.test(pathname),
    navigate: (href) => navigate(href),
  };
  return useCallback(() => now.current, []);
}
