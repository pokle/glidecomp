/**
 * Which competition to add a map point to (/add-waypoint?at=…&pick=…) —
 * signed-in only, and not SSR'd: `public/_redirects` serves the app shell.
 *
 * Reached from the point popup of a map outside a competition the reader
 * manages — a personal track, the sample flights, another organiser's comp —
 * or by "Add to another competition" on one they do manage
 * (analysis/map-add-waypoint.ts). It lists the competitions they manage, most
 * recent first. A row opens that competition's Add waypoint page with the
 * point and what the map said about it, so the fields are filled exactly as
 * Add from map fills them; Add there goes on to the waypoints list, where
 * Save is.
 *
 * Cancel, and the browser's Back, go back to the map.
 */
import { useSearchParams } from "react-router-dom";
import { Page, PageBar } from "@/react/rac/page-bar";
import { ADD_WAYPOINT_CHOOSER_PATH, compAddWaypointHref } from "../../analysis/map-add-waypoint";
import { ManagedCompsPage, useManagedComps } from "../components/ManagedCompsPage";
import { readNewWaypointSeed } from "../comp/AddWaypointForm";
import { useLeave } from "../lib/leave";
import { parseCoords } from "../comp/coords";
import { useDocumentTitle } from "../lib/use-document-title";

/** The bar has one line: the short name there, the sentence in its menu. */
const TITLE = "Add waypoint";
const FULL_TITLE = "Add a waypoint to a competition";

export function AddWaypointChooser() {
  const leave = useLeave();
  const [params] = useSearchParams();
  const seed = readNewWaypointSeed(params);
  const point = parseCoords(seed.coords);
  const comps = useManagedComps();

  useDocumentTitle(FULL_TITLE);

  const cancel = () => leave("/u/me");

  if (!point) {
    return (
      <Page bar={<PageBar title={TITLE} fullTitle={FULL_TITLE} cancel={cancel} />}>
        <p className="text-muted-foreground">
          This link has no point to add. Long-press or right-click a map to choose one.
        </p>
      </Page>
    );
  }

  return (
    <ManagedCompsPage
      title={TITLE}
      fullTitle={FULL_TITLE}
      cancel={cancel}
      intro={
        <>
          Adds{" "}
          <span className="font-medium text-foreground">
            {seed.details?.placeName ?? seed.coords}
          </span>
          {seed.details?.placeName ? <> ({seed.coords})</> : null} to the waypoints of the
          competition you choose. You can check every field before it is added, and nothing is
          saved until you press Save on the waypoints list.
        </>
      }
      comps={comps}
      signIn={{
        label: "Sign in to add a waypoint",
        next: `${ADD_WAYPOINT_CHOOSER_PATH}?${params.toString()}`,
      }}
      none="You do not manage any competitions. Only a competition's organisers can add its waypoints."
      to={(c) => compAddWaypointHref(c, point.lat, point.lon, seed.details)}
    />
  );
}
