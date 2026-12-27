/**
 * Pilot roster editor page (/comp/:id/pilots) — ADMIN-ONLY and NOT SSR'd
 * (functions/comp/[[path]].ts serves it a noindex shell). The roster used to
 * be a section of the comp page; it moved here
 * because for visitors it duplicated the score tables, while for admins it
 * is a management surface (a list of pilots that open pages, CSV import and
 * export, the CIVL fill) that deserves room of its own. See PilotsSection.
 */
import { useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { useUser } from "../lib/user";
import { underComp } from "../lib/crumbs";
import { idFromSegment, compPilotsPath, compScoresPath } from "../lib/slug";
import { PilotsSection, useRoster } from "../comp/PilotsSection";
import { useCompPage } from "../lib/use-comp-page";

export function CompPilotsPage() {
  const { compId: compParam } = useParams<{ compId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const { loading } = useUser();
  const { comp, urlId, notFound, isAdmin } = useCompPage({
    compId,
    title: (c) => `GlideComp - ${c.name} pilots`,
    path: (id, c) => compPilotsPath(id, c.name),
  });
  // Beside the comp, not after it: the roster needs only the id in the URL.
  const roster = useRoster(compId);

  if (notFound) {
    return <NotFound title="Competition not found" />;
  }

  // The bar before the data, so the page does not jump when it arrives.
  if (!comp || loading) {
    return (
      <Page bar={<PageBar title="Pilots" trail={underComp(compId, comp?.name)} />}>
        <Loading>Loading pilots…</Loading>
      </Page>
    );
  }

  // The roster editor is a management tool; visitors find every pilot in
  // the score tables instead.
  if (!isAdmin) return <OrganisersOnly to={compScoresPath(urlId, comp.name)} />;

  return <PilotsSection compId={compId} comp={comp} roster={roster} />;
}
