/**
 * One pilot's editor (/comp/:compId/pilots/:pilotId, and /pilots/new for a
 * blank one) — ADMIN-ONLY and NOT SSR'd (functions/comp/[[path]].ts serves it
 * a noindex shell, like the roster it belongs to).
 *
 * The form is comp/PilotForm.tsx. This page fetches what the list used to hand
 * the sheet: the comp (its classes and name) and the roster (the pilot, and
 * the teams the Team field offers). A new pilot's name rides in `?name=`, set
 * by the list's + when a search found nobody.
 *
 * Leaving goes back the way the reader came. Opened from the list (the row or
 * the +, or any other page of the app: lib/leave.ts), that is a real Back, so the list
 * returns with its search, its sort and its scroll exactly as they were.
 * Opened any other way (a bookmark, a reload), it replaces this entry with
 * the list instead, so Back from there does not land on a saved form.
 */
import { useEffect, useMemo } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useLeave } from "../lib/leave";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { useUser } from "../lib/user";
import { underCompPilots } from "../lib/crumbs";
import { compPilotPath, compPilotsPath, compScoresPath, idFromSegment } from "../lib/slug";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { fetchWithRetry } from "../comp/types";
import type { CompPilot } from "../comp/csv";
import { lookAlikes } from "../comp/pilot-merge";
import { rosterTeams } from "../comp/team-names";
import { PilotForm } from "../comp/PilotForm";
import { useCompPage } from "../lib/use-comp-page";
import { useStateFor } from "../lib/use-state-for";

export function CompPilotPage() {
  const { compId: compParam, pilotId: pilotParam } = useParams<{
    compId: string;
    pilotId?: string;
  }>();
  const compId = idFromSegment(compParam ?? "");
  // No :pilotId is the /new route.
  const pilotId = pilotParam ? idFromSegment(pilotParam) : null;
  const [searchParams] = useSearchParams();
  const leave = useLeave();
  const { loading } = useUser();

  // No `path`: the canonical path needs the pilot's name, settled below.
  const { comp, urlId, notFound, current, isAdmin } = useCompPage({
    compId,
    title: (c) => `GlideComp - ${c.name} pilots`,
  });

  // This comp's roster: another comp's, loaded before the URL changed, is
  // never shown as this one's.
  const [roster, setRoster] = useStateFor<CompPilot[] | null>(compId, null);
  const [rosterError, setRosterError] = useStateFor(compId, false);
  useEffect(() => {
    if (!compId) return;
    let cancelled = false;
    void (async () => {
      try {
        // A dropped request is not "no such pilot" (#481).
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"].pilot.$get({ param: { comp_id: compId } })
        );
        if (cancelled) return;
        if (!res.ok) {
          setRosterError(true);
          return;
        }
        const body = await res.json();
        if (cancelled) return;
        setRoster(body.pilots);
      } catch {
        if (!cancelled) setRosterError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId]);

  const pilot = useMemo(
    () => (pilotId && roster ? (roster.find((p) => p.comp_pilot_id === pilotId) ?? null) : null),
    [pilotId, roster]
  );
  const teams = useMemo(() => rosterTeams(roster ?? []), [roster]);
  const alike = useMemo(
    () => (pilot && roster ? lookAlikes(pilot, roster).map((a) => a.pilot) : []),
    [pilot, roster]
  );

  useCanonicalPath(
    comp && current && (pilot || !pilotId)
      ? compPilotPath(urlId, comp.name, pilot ? pilot.comp_pilot_id : "new", pilot?.name)
      : null
  );

  if (notFound) return <NotFound title="Competition not found" />;

  const crumbs = underCompPilots(urlId, comp?.name);
  const backToList = () => {
    leave(compPilotsPath(urlId, comp?.name));
  };
  // The bar before the data, as the form will have it (Cancel on the left),
  // so the page does not jump when the pilot arrives.
  const waiting = (body: React.ReactNode) => (
    <Page
      bar={
        <PageBar
          title={pilot?.name ?? (pilotId ? "Pilot" : "New pilot")}
          trail={crumbs}
          cancel={backToList}
        />
      }
    >
      {body}
    </Page>
  );
  if (!comp || loading || (roster === null && !rosterError)) {
    return waiting(<Loading>Loading pilot…</Loading>);
  }

  // Visitors find every pilot in the score tables.
  if (!isAdmin) return <OrganisersOnly to={compScoresPath(urlId, comp.name)} />;
  if (rosterError) return waiting(<p className="text-muted-foreground">Could not load pilots</p>);
  // A pilot removed since the link was made (or never on this roster).
  if (pilotId && !pilot) return <NotFound title="Pilot not found" />;

  return (
    <PilotForm
      // A fresh form per pilot: going from one pilot's URL to another's must
      // not carry the first draft across.
      key={pilotId ?? "new"}
      compId={urlId}
      compName={comp.name}
      compClasses={comp.pilot_classes}
      pilot={pilot}
      initialName={pilotId ? undefined : (searchParams.get("name") ?? undefined)}
      teams={teams}
      alike={alike}
      onDone={backToList}
    />
  );
}
