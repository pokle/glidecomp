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
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useFilter } from "react-aria-components";
import { SearchField } from "@/react/rac/field";
import { Button } from "@/react/rac/button";
import { NavList, NavRow } from "@/react/rac/nav-list";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import {
  ADD_WAYPOINT_CHOOSER_PATH,
  compAddWaypointHref,
  managedComps,
  type ManagedComp,
} from "../../analysis/map-add-waypoint";
import { readNewWaypointSeed } from "../comp/AddWaypointForm";
import { formatTaskDate } from "../lib/format";
import { useLeave } from "../lib/leave";
import { useGoToSignIn, useUser } from "../lib/user";
import { parseCoords } from "../comp/coords";
import { useDocumentTitle } from "../lib/use-document-title";

/** The bar has one line: the short name there, the sentence in its menu. */
const TITLE = "Add waypoint";
const FULL_TITLE = "Add a waypoint to a competition";

/** "12 Jan 2026 – 18 Jan 2026", one date, or nothing for a comp with no tasks. */
function taskDates(c: ManagedComp): string | null {
  if (!c.first_task_date) return null;
  const first = formatTaskDate(c.first_task_date);
  if (!c.last_task_date || c.last_task_date === c.first_task_date) return first;
  return `${first} – ${formatTaskDate(c.last_task_date)}`;
}

export function AddWaypointChooser() {
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const leave = useLeave();
  const [params] = useSearchParams();
  const seed = readNewWaypointSeed(params);
  const point = parseCoords(seed.coords);

  const [comps, setComps] = useState<ManagedComp[] | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const { contains } = useFilter({ sensitivity: "base" });

  useDocumentTitle(FULL_TITLE);

  useEffect(() => {
    if (loading || !user) return;
    let live = true;
    void managedComps().then((list) => {
      if (live) setComps(list);
    });
    return () => {
      live = false;
    };
  }, [loading, user]);

  const cancel = () => leave("/u/me");
  const bar = (withSearch: boolean) => (
    <PageBar
      title={TITLE}
      fullTitle={FULL_TITLE}
      cancel={cancel}
      below={
        withSearch ? (
          <SearchField
            variant="floating"
            aria-label="Search competitions"
            placeholder="Search by competition name"
            value={query}
            onChange={setQuery}
          />
        ) : undefined
      }
    />
  );

  if (!point) {
    return (
      <Page bar={bar(false)}>
        <p className="text-muted-foreground">
          This link has no point to add. Long-press or right-click a map to choose one.
        </p>
      </Page>
    );
  }

  const where = (
    <p className="text-sm text-muted-foreground">
      Adds{" "}
      <span className="font-medium text-foreground">
        {seed.details?.placeName ?? seed.coords}
      </span>
      {seed.details?.placeName ? <> ({seed.coords})</> : null} to the waypoints of the
      competition you choose. You can check every field before it is added, and nothing is
      saved until you press Save on the waypoints list.
    </p>
  );

  if (loading || !user) {
    return (
      <Page bar={bar(false)}>
        {where}
        <div className="mt-6">
          {loading ? (
            <Loading>Loading…</Loading>
          ) : (
            <Button
              type="button"
              variant="outline"
              onPress={() =>
                goToSignIn(`${ADD_WAYPOINT_CHOOSER_PATH}?${params.toString()}`)
              }
            >
              Sign in to add a waypoint
            </Button>
          )}
        </div>
      </Page>
    );
  }

  const words = query.trim().split(/\s+/).filter(Boolean);
  const shown = (comps ?? []).filter((c) => words.every((w) => contains(c.name, w)));
  const many = (comps?.length ?? 0) > 1;

  return (
    <Page bar={bar(many)}>
      {where}
      {/* The scroll margin keeps a row reached by keyboard out from under the
          bar and the search field that sticks with it: WCAG 2.4.11. */}
      <div className="mt-6 [&_a]:scroll-mt-32">
        {comps === undefined ? (
          <Loading>Loading your competitions…</Loading>
        ) : comps === null ? (
          <p className="text-muted-foreground">Could not load your competitions. Try again.</p>
        ) : comps.length === 0 ? (
          <p className="text-muted-foreground">
            You do not manage any competitions. Only a competition's organisers can add its
            waypoints.
          </p>
        ) : shown.length === 0 ? (
          <p role="status" className="text-muted-foreground">
            No competition matches.
          </p>
        ) : (
          <NavList label="Competitions you manage">
            {shown.map((c) => (
              <NavRow
                key={c.comp_id}
                to={compAddWaypointHref(c, point.lat, point.lon, seed.details)}
                label={c.name}
                description={
                  [taskDates(c), c.test ? "Hidden" : null].filter(Boolean).join(" · ") ||
                  undefined
                }
              />
            ))}
          </NavList>
        )}
      </div>
    </Page>
  );
}
