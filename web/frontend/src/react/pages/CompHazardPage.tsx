/**
 * One hazard or area of interest (/comp/:compId/waypoints/hazards/:featureId)
 * — ADMIN-ONLY and NOT SSR'd (a noindex shell, src/react/comp-routes.ts).
 * Opened from its row on the waypoints page. See docs/area-features.md.
 *
 * The page is a form of the feature's WORDS, its name and description, which
 * an organiser may want to put in their own terms for this competition. Its
 * shape, layer and colour are the map's, and are changed there and imported
 * again; the page says that an import replaces what is edited here.
 *
 * At its foot, apart from Save and behind a question, the two ways to take
 * part of a club's map off this competition's: this feature, or the whole
 * layer it is in (the districts on the Corryong map). Either goes straight to
 * the server, and the page leaves for the waypoints.
 *
 * Only an organiser or a super admin reaches it: the routes it calls are
 * `requireCompAdmin`, and anyone else is sent to the waypoints
 * (OrganisersOnly), where a reader can HIDE a layer for themselves instead.
 */
import { useState } from "react";
import { useParams } from "react-router-dom";
import { TextField as AriaTextField } from "react-aria-components";
import { Trash2Icon } from "lucide-react";
import { areaFeatureLayer, areaFeatureShape, type AreaFeature } from "@glidecomp/engine";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { SettingsForm } from "@/react/components/SettingsForm";
import { SettingsPage } from "@/react/components/SettingsPage";
import { Alert, AlertDescription } from "@/react/rac/alert";
import { Button } from "@/react/rac/button";
import { Description, FieldError, Label, TextArea, TextField } from "@/react/rac/field";
import { useFormAction, useFormState } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { featureCount } from "../comp/AreaFeaturesImport";
import { SHAPE_WORD, ShapeMark } from "../comp/AreaFeatureList";
import type { CompDetailData } from "../comp/types";
import { useAreaFeatures } from "../comp/use-area-features";
import { useConfirm } from "../lib/confirm";
import { underCompWaypoints } from "../lib/crumbs";
import { useLeave } from "../lib/leave";
import { compHazardPath, compUrlId, compWaypointsPath, idFromSegment } from "../lib/slug";
import { toast } from "../lib/toast";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { useSeededResource } from "../lib/use-seeded-resource";
import { useAdminView, useUser } from "../lib/user";

/** The name a feature is shown by when its author gave it none. */
function featureTitle(feature: AreaFeature): string {
  return feature.properties.name || `Unnamed ${SHAPE_WORD[areaFeatureShape(feature.geometry)].toLowerCase()}`;
}

export function CompHazardPage() {
  const { compId: compParam, featureId = "" } = useParams<{ compId: string; featureId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const { loading } = useUser();

  const { data: comp, notFound, current } = useSeededResource<CompDetailData>({
    ids: [compId],
    seed: null,
    load: ([comp_id]) => api.api.comp[":comp_id"].$get({ param: { comp_id } }),
    title: (c) => `GlideComp - Hazard - ${c.name}`,
  });
  const urlId = comp ? compUrlId(comp, compId) : compId;
  useCanonicalPath(comp && current ? compHazardPath(urlId, comp.name, featureId) : null);
  const isAdmin = useAdminView(!!comp?.is_admin);
  const area = useAreaFeatures(compId);
  const crumbs = underCompWaypoints(urlId, comp?.name);

  if (notFound || !compId) return <NotFound title="Competition not found" />;
  if (!comp || loading || area.status === "loading") {
    // The bar is there before the data, so the page does not jump.
    return (
      <SettingsPage crumbs={crumbs} title="Hazard">
        <Loading>Loading…</Loading>
      </SettingsPage>
    );
  }
  if (!isAdmin) return <OrganisersOnly to={compWaypointsPath(urlId, comp.name)} />;
  if (area.status === "error") {
    return (
      <SettingsPage crumbs={crumbs} title="Hazard">
        <Alert variant="destructive">
          <AlertDescription>
            Could not load this competition’s hazards. Check your connection, then reload the
            page.
          </AlertDescription>
        </Alert>
      </SettingsPage>
    );
  }
  const features = area.features.features;
  const feature = features.find((f) => f.id === featureId);
  // Removed since the link was made, or a fresh import gave the ids out again.
  if (!feature) return <NotFound title="Hazard not found" />;

  return (
    <HazardForm
      // A different feature is a different form, with its own draft.
      key={feature.id}
      compId={urlId}
      compName={comp.name}
      feature={feature}
      layerIds={features.filter((f) => areaFeatureLayer(f) === areaFeatureLayer(feature)).map((f) => f.id)}
    />
  );
}

function HazardForm({
  compId,
  compName,
  feature,
  layerIds,
}: {
  compId: string;
  compName: string;
  feature: AreaFeature;
  /** The features in its layer, itself included. */
  layerIds: string[];
}) {
  const leave = useLeave();
  const [name, setName] = useState(feature.properties.name);
  const [description, setDescription] = useState(feature.properties.description ?? "");
  // Set the moment a save or a removal lands, so the guard stands down before
  // the page leaves.
  const [finished, setFinished] = useState(false);
  const dirty =
    name.trim() !== feature.properties.name || description.trim() !== (feature.properties.description ?? "");
  const title = featureTitle(feature);
  const shape = areaFeatureShape(feature.geometry);
  const layer = areaFeatureLayer(feature);

  const finish = () => {
    setFinished(true);
    leave(compWaypointsPath(compId, compName));
  };

  return (
    <SettingsForm
      crumbs={underCompWaypoints(compId, compName)}
      title={title}
      description={
        <span className="flex items-start gap-2">
          <ShapeMark shape={shape} colour={feature.properties.colour ?? "#b45309"} />
          <span>
            {SHAPE_WORD[shape]}
            {layer ? ` in the layer “${layer}”` : ""}. Its shape, layer and colour come from the
            map it was imported from. Importing again replaces any change made here.
          </span>
        </span>
      }
      dirty={dirty && !finished}
      guard={{ title: "Discard changes?", message: `Your changes to ${title} are not saved.` }}
      onSubmit={async () =>
        api.api.comp[":comp_id"]["area-features"][":feature_id"].$patch({
          param: { comp_id: compId, feature_id: feature.id },
          json: { name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}) },
        })
      }
      onSuccess={() => {
        toast.success(`Saved ${name.trim()}`);
        finish();
      }}
    >
      <TextField
        label="Name"
        name="name"
        value={name}
        onChange={setName}
        isRequired
        autoComplete="off"
      />
      <AriaTextField
        className="group flex flex-col gap-2"
        name="description"
        value={description}
        onChange={setDescription}
      >
        <Label>Description</Label>
        <TextArea rows={4} />
        <Description>Optional. Pilots read it under the name on the waypoints page.</Description>
        <FieldError />
      </AriaTextField>
      <Removal
        compId={compId}
        feature={feature}
        title={title}
        layer={layer}
        layerIds={layerIds}
        onRemoved={finish}
      />
    </SettingsForm>
  );
}

/** The foot of the form: this feature, or its whole layer, off the map. */
function Removal({
  compId,
  feature,
  title,
  layer,
  layerIds,
  onRemoved,
}: {
  compId: string;
  feature: AreaFeature;
  title: string;
  layer: string;
  layerIds: string[];
  onRemoved: () => void;
}) {
  const layerCount = layerIds.length;
  const confirm = useConfirm();
  const { pending } = useFormState();
  // Its refusal goes in the form's banner, focused, like a failed Save.
  const removal = useFormAction();
  const [which, setWhich] = useState<"one" | "layer" | null>(null);
  const where = "the waypoints page, its map and its printed map. The map it came from is not changed.";

  async function remove(kind: "one" | "layer") {
    const ok = await confirm(
      kind === "one"
        ? { title: `Remove ${title}?`, message: `It goes from ${where}`, confirmLabel: "Remove", destructive: true }
        : {
            title: `Remove the layer “${layer}”?`,
            message: `All ${featureCount(layerCount)} in it go from ${where}`,
            confirmLabel: "Remove layer",
            destructive: true,
          }
    );
    if (!ok) return;
    setWhich(kind);
    // The features the question counted, and no others: if one has gone
    // since this page loaded (another organiser, a fresh import), the server
    // refuses the lot and says to reload.
    const res = await removal.run(() =>
      api.api.comp[":comp_id"]["area-features"].remove.$post({
        param: { comp_id: compId },
        json: { ids: kind === "one" ? [feature.id] : layerIds },
      })
    );
    setWhich(null);
    if (!res) return;
    toast.success(kind === "one" ? `Removed ${title}` : `Removed the layer “${layer}”`);
    onRemoved();
  }

  return (
    // The destructive actions stay at the foot of the form, away from Save,
    // and behind a question.
    <div className="mt-2 flex flex-col items-start gap-3 border-t border-border pt-4">
      <Button
        variant="destructive"
        isPending={removal.pending && which === "one"}
        pendingLabel="Removing"
        isDisabled={pending || removal.pending}
        onPress={() => void remove("one")}
      >
        <Trash2Icon className="size-4" aria-hidden="true" />
        Remove this hazard
      </Button>
      {/* A layer of one is the feature itself, and the features in no
          layer are not a group anyone drew. */}
      {layer && layerCount > 1 ? (
        <Button
          variant="destructive"
          isPending={removal.pending && which === "layer"}
          pendingLabel="Removing"
          isDisabled={pending || removal.pending}
          onPress={() => void remove("layer")}
        >
          <Trash2Icon className="size-4" aria-hidden="true" />
          Remove the layer “{layer}” ({featureCount(layerCount)})
        </Button>
      ) : null}
    </div>
  );
}
