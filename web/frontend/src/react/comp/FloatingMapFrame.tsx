/**
 * Shared frame around a floating Mapbox map (`components/FloatingWindow.tsx`):
 * the lazy viewport gate, inert picture behaviour when docked on a phone,
 * the draggable footer row in the large window, and the map's place on its
 * full-size page.
 *
 * Call sites keep `FloatingContent` first in their fragment on both the main
 * view and `view === "map"` so React Router keeps the map instance (WebGL
 * context, camera, drawn state) mounted when navigating between them.
 */
import { Suspense, type ReactNode } from "react";
import {
  FloatSlot,
  floatDragRow,
  type FloatMode,
  type FloatingDetail,
} from "@/react/components/FloatingWindow";
import { cn } from "@/react/lib/utils";
import { useInView } from "../lib/use-in-view";
import { floatMapClass, inertWhenPicture } from "./float-map";

export const DEFAULT_MAP_FALLBACK = (
  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
    Loading map…
  </div>
);

/**
 * The map box inside a floating detail: waits for the container to near the
 * viewport while in the page flow (`mode == null`), marks itself inert while
 * docked as a picture on a phone, and applies the mode's Mapbox control
 * classes. Pass page-owned controls (such as "Show the whole flight") as
 * `overlay`.
 */
export function FloatingMapBox({
  mode,
  docked,
  applyFloatClass = true,
  fallback = DEFAULT_MAP_FALLBACK,
  flowClassName = "relative min-h-0 flex-1 overflow-hidden",
  floatClassName = "relative min-h-0 flex-1 overflow-hidden",
  overlay,
  children,
}: {
  mode: FloatMode | null;
  docked: "picture" | "live" | null;
  /** False when the column has no size button in its corner. */
  applyFloatClass?: boolean;
  fallback?: ReactNode;
  flowClassName?: string;
  floatClassName?: string;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  // Mapbox (764 KB) waits until the box nears the viewport — see lib/use-in-view.
  const [mapRef, mapInView] = useInView<HTMLDivElement>();
  return (
    <div
      ref={mapRef}
      {...inertWhenPicture(docked)}
      className={cn(
        mode == null ? flowClassName : floatClassName,
        applyFloatClass && floatMapClass(mode, docked)
      )}
    >
      {mode == null && !mapInView ? (
        fallback
      ) : (
        <Suspense fallback={fallback}>{children}</Suspense>
      )}
      {overlay}
    </div>
  );
}

/**
 * The bottom bar of a floating detail. In the large window it carries
 * `floatDragRow` so the reader can hold the window by it (anywhere but a
 * control inside it); in the full-size page or in the page flow it is a
 * plain row. Hidden on the small and tucked windows, which show a picture.
 */
export function FloatDragFooter({
  mode,
  largeClassName = "flex min-h-11 shrink-0 items-center gap-2 border-t border-border bg-card pr-1 pl-3",
  className = "flex shrink-0 items-center gap-2 border-t border-border bg-card py-1 pr-1 pl-4",
  children,
}: {
  mode: FloatMode | null;
  largeClassName?: string;
  className?: string;
  children: ReactNode;
}) {
  if (mode === "small" || mode === "tucked") return null;
  if (mode === "large") {
    return (
      <div {...floatDragRow} className={cn(floatDragRow.className, largeClassName)}>
        {children}
      </div>
    );
  }
  return <div className={className}>{children}</div>;
}

/**
 * The map's place on its full-size page (`view === "map"`): the rest of the
 * screen under the bar. The caller draws the `<Page fill="viewport">` around
 * it, because the page has to be the same element, in the same place in the
 * tree, as in the caller's loading state and its main view. A component here
 * that drew the page would make React mount the bar again when the data
 * arrives, and focus in the bar would be lost.
 */
export function FullMapSlot({
  float,
  ariaLabel,
}: {
  float: FloatingDetail;
  ariaLabel: string;
}) {
  return (
    <FloatSlot
      float={float}
      kind="full"
      role="region"
      aria-label={ariaLabel}
      className="flex min-h-0 w-full flex-1 flex-col overflow-hidden border-t border-border"
    />
  );
}
