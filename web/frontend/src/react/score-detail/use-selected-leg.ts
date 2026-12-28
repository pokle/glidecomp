/**
 * The leg of the flight a reader has picked on a report card.
 *
 * It is in the address (`?leg=5`), so a link carries it and Back does not
 * step through every leg looked at. The page holds it, not the charts, so
 * that anything on the page can read it: a map draws the leg from
 * `fromTaskIndex`/`toTaskIndex` (indexes into `ReportCard.mapTask`) and from
 * `fromMs`/`toMs`, the pilot's own time on it.
 */
import { useSearchParams } from "react-router-dom";
import { useSetSearchParam } from "../lib/use-set-search-param";
import type { FlightLeg } from "./flight-comparison";

export const LEG_PARAM = "leg";

/** The leg an address names, or null when it names none this pilot flew. */
export function legFromParam(param: string | null, legs: FlightLeg[]): FlightLeg | null {
  if (!param || !/^\d+$/.test(param)) return null;
  return legs.find((l) => l.number === Number(param)) ?? null;
}

export function useSelectedLeg(legs: FlightLeg[]): {
  /** Null until the reader picks one. The charts then show the leg that
   * cost the most time, which they work out for themselves. */
  leg: FlightLeg | null;
  selectLeg: (number: number) => void;
  /** Back to none picked. */
  clearLeg: () => void;
} {
  const [params] = useSearchParams();
  const setParams = useSetSearchParam({ preventScrollReset: true, keepState: true });
  return {
    leg: legFromParam(params.get(LEG_PARAM), legs),
    selectLeg: (number) => {
      if (params.get(LEG_PARAM) !== String(number)) setParams({ [LEG_PARAM]: String(number) });
    },
    clearLeg: () => {
      if (params.has(LEG_PARAM)) setParams({ [LEG_PARAM]: null });
    },
  };
}
