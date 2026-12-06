/**
 * Importing a competition's hazards and areas of interest: the body of
 * /comp/:compId/waypoints/hazards (pages/CompHazardsImportPage.tsx,
 * docs/area-features.md).
 *
 * One page, two steps, one URL, like the roster's CSV import:
 *
 *   1. Where the map is. A Google My Maps link (the server fetches the map,
 *      because a browser may not), or a KML or KMZ file. Google's own "KMZ"
 *      download holds only a pointer to the live map, so a file like that is
 *      followed to the same map and counts as the link.
 *   2. Which of its layers to bring. A club's map also holds things a pilot
 *      does not need on the waypoints page (a council boundary of 20,000
 *      points), so the organiser chooses. Import REPLACES the set.
 *
 * Nothing is classified. A feature keeps the name, layer and colour its
 * author gave it: what is a hazard and what is a pub is theirs to say.
 *
 * A map that does not load is refused under the link field, and a set too
 * big to store under the layers, by the kit form. The file button is an
 * action inside the form, so its refusal goes in the form's banner.
 */
import { useRef, useState } from "react";
import { FileTrigger } from "react-aria-components";
import {
  MAX_AREA_FEATURES,
  MAX_AREA_VERTICES,
  googleMyMapsId,
  googleMyMapsViewerUrl,
  looksLikeZip,
  parseAreaFeaturesKML,
  prepareAreaFeatures,
  readKmz,
  type AreaFeatureSource,
  type AreaLayerSummary,
  type ParsedAreaFile,
} from "@glidecomp/engine";
import { SettingsForm } from "@/react/components/SettingsForm";
import { Button } from "@/react/rac/button";
import { CheckList, type Choice } from "@/react/rac/choice-list";
import { TextField } from "@/react/rac/field";
import { FormSection, refusal, useFormAction, type SubmitResponse } from "@/react/rac/form";
import { api } from "../../comp/api";
import { useConfirm } from "../lib/confirm";
import type { Crumb } from "../lib/crumbs";
import { useLeave } from "../lib/leave";
import { compWaypointsPath } from "../lib/slug";
import { toast } from "../lib/toast";
import type { AreaFeaturesData } from "../loaders";

const TITLE = "Import hazards";
const FULL_TITLE = "Import hazards and areas of interest";

/** The field names, as the kit form and the server's refusals know them. */
const LINK = "link";
const LAYERS = "layers";

const NOT_A_LINK =
  "That is not a link to a Google My Maps map. Open the map, choose Share, and copy its link.";
const NOTHING_DRAWN = "That map has nothing drawn on it.";

/** A map that has been read, and where it came from. */
interface Loaded {
  parsed: ParsedAreaFile;
  /** The source, without the layers: those are chosen on the next step. */
  from: { kind: "google-my-maps"; mid: string; name: string } | { kind: "file"; name: string };
}

/** "1 feature", "29 features". */
export function featureCount(n: number): string {
  return `${n} feature${n === 1 ? "" : "s"}`;
}

/** "12 points, 3 lines, 2 areas", leaving out what a layer has none of. */
export function layerContents(layer: AreaLayerSummary): string {
  const part = (n: number, one: string, many: string) =>
    n === 0 ? null : `${n} ${n === 1 ? one : many}`;
  return [
    part(layer.points, "point", "points"),
    part(layer.lines, "line", "lines"),
    part(layer.areas, "area", "areas"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Ask the server for a Google map, and read what it sent. */
async function loadGoogleMap(
  compId: string,
  mid: string
): Promise<{ refused: SubmitResponse } | { loaded: Loaded }> {
  const res = await api.api.comp[":comp_id"]["area-features"]["google-map"].$get({
    param: { comp_id: compId },
    query: { mid },
  });
  if (!res.ok) return { refused: res };
  const parsed = parseAreaFeaturesKML(await res.text());
  if (parsed.features.length === 0) return { refused: refusal(NOTHING_DRAWN, { field: LINK }) };
  return {
    loaded: { parsed, from: { kind: "google-my-maps", mid, name: parsed.name || "Google map" } },
  };
}

export function AreaFeaturesImport({
  compId,
  compName,
  crumbs,
  current,
}: {
  /** The comp's id as its URLs carry it (with the share key of a hidden one). */
  compId: string;
  compName: string;
  crumbs: Crumb[];
  /** What the competition holds now. */
  current: AreaFeaturesData;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  return loaded ? (
    <ChooseLayers
      compId={compId}
      compName={compName}
      crumbs={crumbs}
      loaded={loaded}
      current={current}
    />
  ) : (
    <ChooseMap
      compId={compId}
      compName={compName}
      crumbs={crumbs}
      current={current}
      onLoaded={setLoaded}
    />
  );
}

// ── Step 1: where the map is ────────────────────────────────────────────────

function ChooseMap({
  compId,
  compName,
  crumbs,
  current,
  onLoaded,
}: {
  compId: string;
  compName: string;
  crumbs: Crumb[];
  current: AreaFeaturesData;
  onLoaded: (loaded: Loaded) => void;
}) {
  // The link the set came from last time is the likely one this time: the
  // map was changed, and this is the organiser coming back to refresh it.
  const [link, setLink] = useState(() =>
    current.source?.kind === "google-my-maps" ? googleMyMapsViewerUrl(current.source.mid) : ""
  );
  // The map the server sent, between the submit and the next step.
  const fetched = useRef<Loaded | null>(null);

  return (
    <SettingsForm
      crumbs={crumbs}
      title={TITLE}
      fullTitle={FULL_TITLE}
      description="Bring in what is drawn on a Google My Maps map: powerlines, paddocks not to land in, a pub. Pilots see it on the waypoints page and its map."
      // A pasted link is nothing Cancel needs to ask about.
      dirty={false}
      canCommit={link.trim() !== ""}
      submitLabel="Load"
      pendingLabel="Loading"
      onSubmit={async () => {
        const mid = googleMyMapsId(link);
        if (!mid) return refusal(NOT_A_LINK, { field: LINK });
        const got = await loadGoogleMap(compId, mid);
        if ("refused" in got) return got.refused;
        fetched.current = got.loaded;
        return undefined;
      }}
      onSuccess={() => {
        if (fetched.current) onLoaded(fetched.current);
      }}
    >
      <TextField
        label="Google My Maps link"
        name={LINK}
        description="The map must be shared with anyone who has the link."
        placeholder="https://www.google.com/maps/d/…"
        inputMode="url"
        autoComplete="off"
        spellCheck="false"
        value={link}
        onChange={setLink}
      />
      <FileStep compId={compId} onLoaded={onLoaded} />
      {current.features.features.length > 0 ? (
        <ImportedNow compId={compId} compName={compName} current={current} />
      ) : null}
    </SettingsForm>
  );
}

/** The other way in: a KML or KMZ file from any mapping tool. */
function FileStep({ compId, onLoaded }: { compId: string; onLoaded: (loaded: Loaded) => void }) {
  const reading = useFormAction();

  async function choose(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    let loaded: Loaded | null = null;
    await reading.run(async () => {
      let parsed: ParsedAreaFile;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const text = looksLikeZip(bytes) ? await readKmz(bytes) : new TextDecoder().decode(bytes);
        parsed = parseAreaFeaturesKML(text);
      } catch (err) {
        return refusal(
          `Could not read ${file.name}${err instanceof Error ? `: ${err.message}` : ""}. Choose a KML or KMZ file.`
        );
      }
      if (parsed.features.length === 0) {
        // Google's own download: a pointer to the live map, not the map.
        const mid = parsed.networkLinks.map(googleMyMapsId).find((id) => id !== null);
        if (!mid) return refusal(`${file.name} has no points, lines or areas in it.`);
        const got = await loadGoogleMap(compId, mid);
        if ("refused" in got) return got.refused;
        loaded = got.loaded;
      } else {
        loaded = { parsed, from: { kind: "file", name: file.name } };
      }
      return { ok: true, status: 200, text: async () => "", json: async () => null };
    });
    if (loaded) onLoaded(loaded);
  }

  return (
    <FormSection title="From a file">
      <p className="text-sm text-muted-foreground">
        A KML or KMZ file from Google Earth or another mapping tool works too.
      </p>
      <div>
        <FileTrigger acceptedFileTypes={[".kml", ".kmz"]} onSelect={(files) => void choose(files)}>
          <Button variant="outline" isPending={reading.pending}>
            Choose file
          </Button>
        </FileTrigger>
      </div>
    </FormSection>
  );
}

/** What the competition holds now, and the way to take it away. */
function ImportedNow({
  compId,
  compName,
  current,
}: {
  compId: string;
  compName: string;
  current: AreaFeaturesData;
}) {
  const confirm = useConfirm();
  const leave = useLeave();
  const removal = useFormAction();
  const n = current.features.features.length;
  const source = current.source;

  const remove = async () => {
    if (
      !(await confirm({
        title: "Remove hazards?",
        message: `This removes all ${featureCount(n)} from the waypoints page, its map and its printed map. The map they came from is not changed.`,
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    const res = await removal.run(() =>
      api.api.comp[":comp_id"]["area-features"].$put({
        param: { comp_id: compId },
        json: { features: { type: "FeatureCollection", features: [] }, source: null },
      })
    );
    if (!res) return;
    toast.success("Removed the hazards and areas of interest");
    leave(compWaypointsPath(compId, compName));
  };

  return (
    <FormSection title="Imported now">
      <p className="text-sm text-muted-foreground">
        {featureCount(n)}
        {source ? (
          <>
            {" "}
            from{" "}
            {source.kind === "google-my-maps" ? (
              <a
                href={googleMyMapsViewerUrl(source.mid)}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2"
              >
                {source.name}
              </a>
            ) : (
              source.name
            )}
          </>
        ) : null}
        . A change to the map shows here only after it is imported again.
      </p>
      <div>
        <Button variant="outline" isPending={removal.pending} onPress={() => void remove()}>
          Remove hazards
        </Button>
      </div>
    </FormSection>
  );
}

// ── Step 2: which layers ────────────────────────────────────────────────────

/** The layers to tick to begin with: last time's, for the same map. */
function initialLayers(loaded: Loaded, current: AreaFeaturesData): string[] {
  const all = loaded.parsed.layers.map((_, i) => String(i));
  const before = current.source;
  if (!before) return all;
  const sameMap =
    before.kind === "google-my-maps"
      ? loaded.from.kind === "google-my-maps" && loaded.from.mid === before.mid
      : loaded.from.kind === "file" && loaded.from.name === before.name;
  if (!sameMap) return all;
  const kept = all.filter((i) => before.layers.includes(loaded.parsed.layers[Number(i)].name));
  return kept.length > 0 ? kept : all;
}

function ChooseLayers({
  compId,
  compName,
  crumbs,
  loaded,
  current,
}: {
  compId: string;
  compName: string;
  crumbs: Crumb[];
  loaded: Loaded;
  current: AreaFeaturesData;
}) {
  const leave = useLeave();
  const { parsed, from } = loaded;
  // A layer is named by its place in the file: two may share a name, and
  // the features in no layer have none.
  const [chosen, setChosen] = useState<string[]>(() => initialLayers(loaded, current));

  const options: Choice[] = parsed.layers.map((layer, i) => ({
    value: String(i),
    label: layer.name || "Not in a layer",
    description: layerContents(layer),
  }));
  const names = new Set(chosen.map((i) => parsed.layers[Number(i)].name));
  const features = parsed.features.filter((f) => names.has(f.properties.layer ?? ""));
  const prepared = prepareAreaFeatures(features);
  const had = current.features.features.length;

  const tooBig = !prepared.ok
    ? prepared.reason === "too-many-features"
      ? `That is ${prepared.features.toLocaleString("en-AU")} features, and a competition holds ${MAX_AREA_FEATURES.toLocaleString("en-AU")}. Untick a layer.`
      : `These layers have too much outline to keep (${prepared.vertices.toLocaleString("en-AU")} points, and a competition holds ${MAX_AREA_VERTICES.toLocaleString("en-AU")}). Untick a layer of long boundaries.`
    : null;

  const source: AreaFeatureSource = { ...from, layers: [...names] };

  return (
    <SettingsForm
      crumbs={crumbs}
      title={TITLE}
      fullTitle={FULL_TITLE}
      description={
        <>
          Choose the layers of <strong>{from.name}</strong> that pilots need.
        </>
      }
      dirty={false}
      canCommit={features.length > 0}
      submitLabel="Import"
      pendingLabel="Importing"
      validate={() => ({ [LAYERS]: tooBig })}
      onSubmit={async () => {
        if (!prepared.ok) return undefined;
        return api.api.comp[":comp_id"]["area-features"].$put({
          param: { comp_id: compId },
          json: { features: prepared.collection, source },
        });
      }}
      onSuccess={() => {
        toast.success(`Imported ${featureCount(features.length)}`);
        leave(compWaypointsPath(compId, compName));
      }}
    >
      <CheckList label="Layers" name={LAYERS} value={chosen} onChange={setChosen} options={options} />
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {features.length === 0
          ? "Tick a layer to import it."
          : `${featureCount(features.length)} to import.`}
        {prepared.ok && prepared.simplifiedToM
          ? ` The longest outlines are simplified to within ${prepared.simplifiedToM} m so the set fits.`
          : null}
        {had > 0 ? ` This replaces the ${featureCount(had)} imported now.` : null}
      </p>
    </SettingsForm>
  );
}
