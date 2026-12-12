/**
 * Importing a competition's hazards and areas of interest
 * (/comp/:compId/waypoints/hazards) — ADMIN-ONLY and NOT SSR'd (a noindex
 * shell, src/react/comp-routes.ts). Reached from the waypoints page's ⋯
 * menu, left with Back. See docs/area-features.md.
 *
 * The page finds the competition and what it holds now; the two steps
 * themselves (where the map is, then which of its layers) are
 * comp/AreaFeaturesImport.tsx. Unlike the waypoints editor's other pages it
 * does not touch the waypoints draft: Import sends the set to the server
 * and is done, so an unsaved change to the waypoints is neither saved nor
 * lost by it.
 */
import { useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { SettingsPage } from "@/react/components/SettingsPage";
import { Alert, AlertDescription } from "@/react/rac/alert";
import { Loading } from "@/react/rac/progress";
import { AreaFeaturesImport } from "../comp/AreaFeaturesImport";
import { useAreaFeatures } from "../comp/use-area-features";
import { underCompWaypoints } from "../lib/crumbs";
import { compHazardsImportPath, compWaypointsPath, idFromSegment } from "../lib/slug";
import { useUser } from "../lib/user";
import { useCompPage } from "../lib/use-comp-page";

/** The bar has one line: the short name there, the sentence in its menu. */
const TITLE = "Import hazards";
const FULL_TITLE = "Import hazards and areas of interest";

export function CompHazardsImportPage() {
  const { compId: compParam } = useParams<{ compId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const { loading } = useUser();

  const { comp, urlId, notFound, isAdmin } = useCompPage({
    compId,
    title: (c) => `GlideComp - Import hazards - ${c.name}`,
    path: (id, c) => compHazardsImportPath(id, c.name),
  });
  const area = useAreaFeatures(compId);
  const crumbs = underCompWaypoints(urlId, comp?.name);

  if (notFound) return <NotFound title="Competition not found" />;
  if (!comp || loading || area.status === "loading") {
    // The bar is there before the data, so the page does not jump.
    return (
      <SettingsPage crumbs={crumbs} title={TITLE} fullTitle={FULL_TITLE}>
        <Loading>Loading competition…</Loading>
      </SettingsPage>
    );
  }

  // Anyone else goes to the waypoints themselves (OrganisersOnly).
  if (!isAdmin) return <OrganisersOnly to={compWaypointsPath(urlId, comp.name)} />;

  // Import replaces the set, and the page says what it replaces: without
  // that answer it would be saying "nothing" on a guess (#481).
  if (area.status === "error") {
    return (
      <SettingsPage crumbs={crumbs} title={TITLE} fullTitle={FULL_TITLE}>
        <Alert variant="destructive">
          <AlertDescription>
            Could not load this competition’s hazards. Check your connection, then reload the
            page.
          </AlertDescription>
        </Alert>
      </SettingsPage>
    );
  }

  return (
    <AreaFeaturesImport
      compId={urlId}
      compName={comp.name}
      crumbs={crumbs}
      current={{ features: area.features, source: area.source, updated_at: area.updated_at }}
    />
  );
}
