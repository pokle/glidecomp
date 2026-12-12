/**
 * The thermals section's state in the URL (ThermalsPanel.tsx and the thermal
 * map page): which thermal is chosen, and whether the satellite backdrop is
 * on.
 */
import { useSearchParams } from "react-router-dom";
import { useMounted } from "../../lib/use-mounted";

/** The URL parameter the selected thermal round-trips through. */
export const THERMAL_PARAM = "thermal";

/**
 * The thermal a query value names, or null for "nothing chosen".
 *
 * Compares the raw text rather than a parsed number, deliberately. Thermal
 * ids start at ZERO, and `URLSearchParams.get` answers `null` for a parameter
 * that is not there — so `Number(...)` turned an absent parameter into a
 * choice of the thermal with id 0. On every task that had one the census
 * could never be the view, and "All thermals" (which deletes the parameter)
 * appeared to do nothing. Absent, empty and junk all mean nothing chosen.
 */
export function thermalFromParam<T extends { id: number }>(
  param: string | null,
  shapes: readonly T[]
): T | null {
  if (param === null || param === "") return null;
  return shapes.find((s) => String(s.id) === param) ?? null;
}

/**
 * The thermal a page is showing: the one the query names, else the
 * most-shared — the deterministic default, so the SSR render and the first
 * client render agree. Shared by the section and the thermal map page, so a
 * link between them can never land on a different thermal.
 */
export function shownThermal<T extends { id: number; pilotCount: number }>(
  param: string | null,
  shapes: readonly T[]
): T {
  return thermalFromParam(param, shapes) ?? mostSharedThermal(shapes);
}

/** The thermal most pilots shared; the first of them on a tie. */
export function mostSharedThermal<T extends { pilotCount: number }>(shapes: readonly T[]): T {
  return shapes.reduce((best, s) => (s.pilotCount > best.pilotCount ? s : best), shapes[0]);
}

/** The URL parameter the satellite backdrop's toggle round-trips through. */
export const MAP_PARAM = "map";

/**
 * Whether the satellite backdrop is on — URL state (`?map=1` / `?map=0`
 * against a per-page default), so Back to the section returns it as it was
 * left, and a reload keeps it. Written with `replace`: flipping a backdrop
 * is not a place to go Back to (and a same-path replace keeps the scroll —
 * lib/scroll-restoration.ts).
 *
 * Off until mounted, whatever the query says: mapbox-gl is browser-only and
 * lazy, so the SSR snapshot never carries it, and the first client render
 * must agree with that snapshot or hydration fails.
 */
export function useShowMap(defaultOn: boolean): [boolean, (on: boolean) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const mounted = useMounted();
  const raw = searchParams.get(MAP_PARAM);
  const on = raw === "1" ? true : raw === "0" ? false : defaultOn;
  const set = (next: boolean) =>
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === defaultOn) p.delete(MAP_PARAM);
        else p.set(MAP_PARAM, next ? "1" : "0");
        return p;
      },
      { replace: true }
    );
  return [mounted && on, set];
}
