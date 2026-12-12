/**
 * The waypoints page's hazards and areas of interest (docs/area-features.md):
 * under the waypoints, narrowed by the same filter, with the layers this
 * reader sees. Never "no hazards" when they failed to arrive (#481).
 */
import {
  googleMyMapsViewerUrl,
  type AreaFeature,
  type AreaLayerSummary,
} from "@glidecomp/engine";
import { Alert, AlertDescription } from "@/react/rac/alert";
import { CheckList } from "@/react/rac/choice-list";
import { Loading } from "@/react/rac/progress";
import { SectionHeader } from "@/react/components/SectionHeader";
import { AreaFeatureList } from "./AreaFeatureList";
import { layerContents } from "./AreaFeaturesImport";
import type { AreaFeaturesState } from "./use-area-features";

export function HazardsSection({
  area,
  isAdmin,
  layers,
  hiddenLayers,
  onHiddenLayersChange,
  visibleFeatures,
  allHidden,
  filter,
  onLocate,
  onOpen,
}: {
  area: AreaFeaturesState;
  isAdmin: boolean;
  /** Every layer of the competition's features, hidden or not. */
  layers: AreaLayerSummary[];
  hiddenLayers: string[];
  onHiddenLayersChange: (layers: string[]) => void;
  /** The features shown and matching the filter. */
  visibleFeatures: AreaFeature[];
  /** Every layer is hidden. */
  allHidden: boolean;
  filter: string;
  onLocate: (f: AreaFeature) => void;
  /** An organiser's row opens the feature's page. */
  onOpen?: (f: AreaFeature) => void;
}) {
  const features = area.status === "ready" ? area.features.features : [];
  const areaSource = area.status === "ready" ? area.source : null;
  return area.status === "error" ? (
    // Never "no hazards" (#481): they failed to arrive.
    <Alert variant="destructive" className="mt-6">
      <AlertDescription>
        Could not load this competition’s hazards and areas of interest. Reload
        the page to try again.
      </AlertDescription>
    </Alert>
  ) : area.status === "loading" ? (
    <Loading className="mt-6 text-sm">Loading hazards…</Loading>
  ) : features.length > 0 ? (
    <>
      <SectionHeader title="Hazards and areas of interest" className="mt-6" />
      <p className="mt-1 mb-3 text-sm text-muted-foreground">
        {features.length === 1 ? "1 feature" : `${features.length} features`}
        {areaSource?.kind === "google-my-maps" ? (
          <>
            {", from "}
            <a
              className="underline underline-offset-2"
              href={googleMyMapsViewerUrl(areaSource.mid)}
              target="_blank"
              rel="noreferrer"
            >
              {areaSource.name || "a Google map"}
            </a>
            {" on Google Maps"}
          </>
        ) : null}
        {isAdmin
          ? ". Choose one to edit or remove it, or its pin to see it on the map."
          : ". Choose one to see it on the map."}
      </p>
      {/* Which layers this reader sees: a view of the page, in
          its URL, never a change to the competition. */}
      <CheckList
        className="mb-3"
        label="Layers"
        description="Untick a layer to hide it here, on the map and on the printed map. Only your view changes."
        value={layers.map((l) => l.name).filter((l) => !hiddenLayers.includes(l))}
        onChange={(shown) =>
          onHiddenLayersChange(layers.map((l) => l.name).filter((l) => !shown.includes(l)))
        }
        options={layers.map((l) => ({
          value: l.name,
          label: l.name || "Not in a layer",
          description: layerContents(l),
        }))}
      />
      <AreaFeatureList
        features={visibleFeatures}
        emptyMessage={
          allHidden
            ? "Every layer is hidden. Tick one above to show it."
            : `No hazards or areas of interest match “${filter.trim()}”.`
        }
        onLocate={onLocate}
        onOpen={onOpen}
      />
    </>
  ) : null;
}
