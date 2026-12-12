/**
 * The thermals section's census (ThermalsPanel.tsx): every thermal two or
 * more pilots shared, as a list on one climb scale, opening on the
 * most-shared. Choosing a row shows that thermal's detail.
 */
import { useMemo } from "react";
import type { Selection } from "react-aria-components";
import { ChevronRightIcon } from "lucide-react";
import type { FieldThermalShape } from "@glidecomp/engine";
import { Button } from "@/react/rac/button";
import { cn } from "@/react/lib/utils";
import { Cell, Column, Row, Table, TableBody, TableHeader } from "@/react/rac/table";
import { READING_LINK_ROOM, READING_TABLE } from "@/react/rac/reading-list";
import { formatTimeOfDay } from "../../lib/time";
import { degToCompass } from "../charts/day-profile/shared";
import { meanClimb } from "./thermal-geometry";
import { signedClimb, TOP_THERMALS } from "./thermal-text";

/**
 * The census's boxes, laid out as the kit's reading list
 * (rac/reading-list.tsx): a card for each thermal. Its start and place beside
 * the pilots who shared it, the bar for its mean climb under both, and its
 * height band and strongest side in words under that. The heading row keeps
 * the same room on the right as a row keeps for its chevron, so the scale's
 * ends sit over the bars' ends.
 */
export const CENSUS = {
  ...READING_TABLE,
  header: cn(READING_TABLE.header, "[&_tr]:pr-11"),
  row: cn(
    READING_TABLE.row,
    READING_LINK_ROOM,
    "cursor-pointer [grid-template-areas:'name_count'_'climb_climb'_'words_words']"
  ),
};

/** A row's bar beside its figure: one grid for the heading's scale and every
 * row, so the two line up. */
export const CENSUS_CLIMB = "grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-x-2.5";

export function ThermalCensus({
  shapes,
  chosenId,
  selectedId,
  showAll,
  onShowAllChange,
  onChoose,
  climbText,
  altLabel,
  altWithUnit,
  placeText,
  tz,
  mounted,
}: {
  shapes: FieldThermalShape[];
  /** The thermal the URL names, or null. */
  chosenId: number | null;
  /** The thermal the detail shows: never left out of a collapsed list. */
  selectedId: number;
  showAll: boolean;
  onShowAllChange: (showAll: boolean) => void;
  onChoose: (id: number) => void;
  climbText: (ms: number) => string;
  altLabel: (m: number) => string;
  altWithUnit: (m: number) => string;
  placeText: (s: FieldThermalShape) => string;
  tz: string | undefined;
  mounted: boolean;
}) {
  // The census's mean-climb bars, scaled from zero (climb is a magnitude —
  // a bar starting at the day's weakest thermal would exaggerate the spread)
  // to the day's strongest. Cached per shape id so the max and forty cells
  // don't each re-walk every band.
  const climbByShape = useMemo(
    () => new Map(shapes.map((s) => [s.id, meanClimb(s)])),
    [shapes]
  );
  const maxMeanClimb = Math.max(0, ...climbByShape.values());

  // The census opens on the most-shared thermals so the rose — the actual
  // reading — leads the section instead of competing with forty rows. Order
  // stays chronological (the stored list's order); "top" only decides which
  // rows show. The selected thermal always stays visible: collapsing the
  // list must never take the detail pane's subject out of the census.
  const topIds = useMemo(() => {
    const ranked = [...shapes].sort(
      (a, b) => b.pilotCount - a.pilotCount || a.startMs - b.startMs
    );
    return new Set(ranked.slice(0, TOP_THERMALS).map((s) => s.id));
  }, [shapes]);
  const truncatable = shapes.length > TOP_THERMALS;
  const collapsed = truncatable && !showAll;
  const visibleShapes = collapsed
    ? shapes.filter((s) => topIds.has(s.id) || s.id === selectedId)
    : shapes;

  // One table for both renders: the interactive census on screen, and — only
  // while the census is truncated — a non-interactive print copy of every
  // row, because this report prints whole (the family Disclosures force
  // their panels open in print for the same reason) and paper has no
  // "Show all" to press.
  const censusTable = (rows: FieldThermalShape[], interactive: boolean) => (
    <Table
      aria-label="Reconstructed thermals"
      // A LIST of thermals on one shared scale, at every width (issues
      // #804, #860). It was six columns, 538px wide in a phone's 359px
      // window. A row is now the thermal's start and place, the pilots who
      // shared it, one bar for its mean climb on a scale the list shares,
      // and its height band and strongest side in words. Still one table
      // with the kit's roles, so selection and the keyboard are unchanged;
      // its boxes are laid out as the kit's reading list, a card a row
      // (rac/reading-list.tsx).
      className={CENSUS.table}
      viewportClassName={CENSUS.viewport}
      {...(interactive
        ? {
            selectionMode: "single" as const,
            // TOGGLE, not the ranking's "replace": under `replace` react-aria
            // selects whatever the arrow keys focus, and stacked that would
            // navigate away from the census on the first Down press — taking
            // the list, and the keyboard user's place in it, off the screen.
            // Toggle moves focus and waits for Enter, which is what a list
            // you navigate OUT of has to do. A click still picks, on both.
            selectionBehavior: "toggle" as const,
            disallowEmptySelection: true,
            // The CHOSEN thermal, not the one the pane happens to be showing.
            // Lighting the default row before anyone picked it would make
            // re-picking it a no-op — RAC drops a selection event that does
            // not change the set — and stacked that row is the only way in.
            selectedKeys: chosenId !== null ? [chosenId] : [],
            onSelectionChange: (keys: Selection) => {
              if (keys !== "all") {
                const key = [...keys][0];
                if (key !== undefined) onChoose(Number(key));
              }
            },
          }
        : {})}
    >
      <TableHeader className={CENSUS.header}>
        {/* A row's first line is plainly its start and place, and its count
            says "pilots"; a screen reader keeps these headings. */}
        <Column isRowHeader className="sr-only">
          Thermal
        </Column>
        <Column className="sr-only">Pilots</Column>
        {/* The scale every row's bar is read against, once: zero at the
            bar's start and the strongest thermal's climb at its end. */}
        <Column className={cn(CENSUS.heading, "w-full")}>
          <span className={cn(CENSUS_CLIMB, "text-xs font-normal")}>
            <span className="flex justify-between gap-2">
              <span>Average climb: 0</span>
              <span className="tabular-nums">{climbText(maxMeanClimb)}</span>
            </span>
            <span />
          </span>
        </Column>
        <Column className="sr-only">Height band and strongest side</Column>
      </TableHeader>
      <TableBody>
        {rows.map((s) => {
          const meanClimb = climbByShape.get(s.id) ?? 0;
          return (
            <Row key={s.id} id={s.id} className={CENSUS.row}>
              <Cell className={cn(CENSUS.cell, "[grid-area:name] whitespace-normal text-base")}>
                <time
                  className="font-semibold tabular-nums"
                  dateTime={new Date(s.startMs).toISOString()}
                >
                  {formatTimeOfDay(new Date(s.startMs).toISOString(), tz, mounted)}
                </time>
                {" · "}
                {placeText(s)}
                {/* A row opens the thermal's detail: stacked it replaces the
                    list, side by side it fills the pane. */}
                <ChevronRightIcon
                  aria-hidden="true"
                  className="absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
                />
              </Cell>
              <Cell
                className={cn(
                  CENSUS.cell,
                  "[grid-area:count] justify-self-end text-sm tabular-nums text-muted-foreground"
                )}
              >
                {s.pilotCount} {s.pilotCount === 1 ? "pilot" : "pilots"}
              </Cell>
              <Cell className={cn(CENSUS.cell, "[grid-area:climb]")}>
                <span className={CENSUS_CLIMB}>
                  {/* Length is the climb's share of the strongest thermal's:
                      magnitude from zero, so the bars compare across rows. */}
                  <span
                    aria-hidden
                    className="relative h-1.5 rounded-full bg-muted [print-color-adjust:exact]"
                  >
                    {maxMeanClimb > 0 ? (
                      <span
                        className="absolute inset-y-0 left-0 min-w-1 rounded-full bg-foreground"
                        style={{ width: `${(meanClimb / maxMeanClimb) * 100}%` }}
                      />
                    ) : null}
                  </span>
                  <span className="text-right text-base tabular-nums">
                    <span className="sr-only">Average climb </span>{signedClimb(meanClimb, climbText)}
                  </span>
                </span>
              </Cell>
              <Cell
                className={cn(
                  CENSUS.cell,
                  "[grid-area:words] whitespace-normal text-sm text-muted-foreground"
                )}
              >
                {altLabel(s.bands[0].altMin)}–{altWithUnit(s.bands[s.bands.length - 1].altMax)}
                {s.strongestSide
                  ? ` · strongest on the ${degToCompass(s.strongestSide.bearing)} side`
                  : ""}
              </Cell>
            </Row>
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <div>
      <div className={collapsed ? "print:hidden" : undefined}>
        {censusTable(visibleShapes, true)}
      </div>
      {collapsed ? (
        <div aria-hidden className="hidden print:block">
          {censusTable(shapes, false)}
        </div>
      ) : null}
      {truncatable ? (
        <div className="mt-2 print:hidden">
          <Button variant="ghost" size="sm" onPress={() => onShowAllChange(!showAll)}>
            {showAll
              ? `Show the ${TOP_THERMALS} most shared`
              : `Show all ${shapes.length}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
