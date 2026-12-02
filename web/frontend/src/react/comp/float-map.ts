/**
 * A Mapbox map inside a floating detail (`components/FloatingWindow.tsx`):
 * which of the provider's own controls it keeps at each size. For the box
 * the map is mounted in.
 *
 * Whole class strings: Tailwind reads the source, not the running program.
 */
import type { FloatMode } from "../components/FloatingWindow";

/** The size buttons have the map's top right corner wherever it is shown, so
 * the provider's column of controls starts under them. */
const BELOW_SIZE_BUTTON =
  "[&_.mapboxgl-ctrl-top-right]:top-11! pointer-coarse:[&_.mapboxgl-ctrl-top-right]:top-12!";

/**
 * `docked`: in its place in the page on a phone (`float.docked`). There it
 * is a "picture" (owner's decision, 2 December 2026: a live map in the page
 * caught the thumb that meant to scroll past it), with the small window's
 * controls, which is to say none. A page that ARMS the map to place a point
 * makes it "live" while armed, with the large window's controls: it is
 * about that size. Put {@link inertWhenPicture} on the same box.
 */
export function floatMapClass(
  mode: FloatMode | null,
  docked: "picture" | "live" | null = null
): string {
  if (docked) return floatMapClass(docked === "picture" ? "small" : "large");
  switch (mode) {
    case "small":
    case "tucked":
      // A picture of the map alone, which takes no touch. The provider's
      // logo and attribution stay. A popup would not fit.
      return "[&_.mapboxgl-ctrl-top-left]:hidden [&_.mapboxgl-ctrl-top-right]:hidden [&_.mapboxgl-ctrl-bottom-left>*:not(:has(.mapboxgl-ctrl-logo))]:hidden [&_.ann-toggle]:hidden! [&_.mapboxgl-popup]:hidden";
    case "large":
      // The window is not large: the provider's zoom, compass, locate and
      // scale are dropped (owner's decision, 28 November 2026), and its
      // style and drawing controls stay.
      return "[&_.mapboxgl-ctrl-top-right]:hidden [&_.mapboxgl-ctrl-scale]:hidden";
    default:
      // The column, and the full-size page: everything.
      return BELOW_SIZE_BUTTON;
  }
}

/** The map's box, docked as a picture: it takes no touch, so a finger on it
 * scrolls the page. Spread on the box {@link floatMapClass} dresses. */
export function inertWhenPicture(docked: "picture" | "live" | null): { inert?: boolean } {
  return docked === "picture" ? { inert: true } : {};
}
