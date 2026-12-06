/**
 * A competition's hazards and areas of interest as a LIST, above its
 * waypoints (docs/area-features.md): a power line, a paddock nobody may land
 * in, a bomb-out paddock, a pub.
 *
 * A row is one feature, in the words its author gave it: its name, the layer
 * it was drawn in, and its description in full — never cut short, because
 * "Land here if you're not high enough to get over the high tension lines" is
 * the whole point of the row. Nothing here classifies a feature: "DO NOT LAND
 * HERE" is the organiser's wording, and it is what a pilot reads.
 *
 * Read-only for everyone, like a visitor's waypoint rows (WaypointList.tsx):
 * nothing is behind a row, so it has no chevron and its whole width shows the
 * feature on the page's map. The set is changed where it was drawn, and
 * brought in again (pages/CompHazardsImportPage.tsx).
 *
 * The mark at the left is the feature's SHAPE (a point, a line, an area) in
 * the colour it has on the map, so a row can be matched to what is drawn.
 * The colour is never the only signal: the shape is also said in words.
 */
import { areaFeatureShape, type AreaFeature } from "@glidecomp/engine";
import { GridList, GridListItem, RowContent } from "@/react/rac/grid-list";

/** A feature drawn with no colour of its own (the map's default). */
const DEFAULT_COLOUR = "#b45309";

const SHAPE_WORD = { point: "Point", line: "Line", area: "Area" } as const;

/** The shape as a mark: a dot, a stroke or a filled outline. */
function ShapeMark({ shape, colour }: { shape: "point" | "line" | "area"; colour: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden="true">
      {shape === "point" ? (
        <circle cx="12" cy="12" r="5" fill={colour} stroke="var(--color-border)" strokeWidth="1" />
      ) : shape === "line" ? (
        <path d="M3 18 L10 9 L15 13 L21 5" fill="none" stroke={colour} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M4 7 L14 4 L20 11 L16 20 L6 18 Z" fill={colour} fillOpacity="0.3" stroke={colour} strokeWidth="2" strokeLinejoin="round" />
      )}
    </svg>
  );
}

export function AreaFeatureList({
  features,
  emptyMessage,
  onLocate,
}: {
  features: AreaFeature[];
  /** Why the list is empty: "nothing matches" is the only reason it is shown. */
  emptyMessage: string;
  /** Show this feature on the page's map. */
  onLocate: (feature: AreaFeature) => void;
}) {
  return (
    <GridList
      aria-label="Hazards and areas of interest"
      variant="rows"
      items={features}
      onAction={(key) => {
        const feature = features.find((f) => f.id === key);
        if (feature) onLocate(feature);
      }}
      renderEmptyState={() => (
        <p className="p-6 text-center text-sm text-muted-foreground">{emptyMessage}</p>
      )}
    >
      {(feature) => {
        const shape = areaFeatureShape(feature.geometry);
        const { name, layer, description } = feature.properties;
        const title = name || `Unnamed ${shape}`;
        return (
          <GridListItem
            variant="rows"
            id={feature.id}
            textValue={`${title}, ${SHAPE_WORD[shape].toLowerCase()}`}
            className="cursor-pointer"
          >
            <RowContent
              leading={<ShapeMark shape={shape} colour={feature.properties.colour ?? DEFAULT_COLOUR} />}
              title={title}
              detailClassName="whitespace-normal"
              detail={
                <>
                  {SHAPE_WORD[shape]}
                  {layer && layer !== name ? ` · ${layer}` : ""}
                </>
              }
            >
              {description ? (
                <p className="mt-1 text-sm whitespace-pre-line text-foreground">{description}</p>
              ) : null}
            </RowContent>
          </GridListItem>
        );
      }}
    </GridList>
  );
}
