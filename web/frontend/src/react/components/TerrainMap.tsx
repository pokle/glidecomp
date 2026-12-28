/**
 * The pre-rendered map: a painted picture of the ground with live lines, pins
 * and names over it (docs/comp-map.md). It is in the page's HTML, needs no
 * map library, and takes no touch, so a finger on it scrolls the page. With
 * no picture yet, the same things are drawn on plain ground.
 *
 * It draws what it is given and knows nothing of competitions. A page passes
 * the ground to show and its own marks as children: SVG for lines in `lines`,
 * in frame units, and HTML in `children`, placed with `placeStyle()`.
 */
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/react/lib/utils";
import { isCloseView, mapStyle, pictureUrls, placeStyle, type MapFit, type MapName } from "../../comp-map/layout";

/** Up to this width a screen is sent the smaller of the two sizes. */
const SMALL = "(max-width: 640px)";

/**
 * Asks for the map's picture from the server's HTML, for a page where the map
 * itself is drawn only in the browser (the floating window is). Without it
 * the picture waits for the page's script.
 */
export function PreloadTerrain({ fit, compUrlId }: { fit: MapFit; compUrlId: string }) {
  if (!fit.picture) return null;
  const { small, large } = pictureUrls(compUrlId, fit.picture.picture);
  if (isCloseView(fit)) return <link rel="preload" as="image" href={large} />;
  return (
    <>
      <link rel="preload" as="image" href={small} media={SMALL} />
      <link rel="preload" as="image" href={large} media={`not all and ${SMALL}`} />
    </>
  );
}

export function TerrainMap({
  fit,
  compUrlId,
  label,
  lines,
  names = [],
  towns = [],
  overlay,
  children,
  pad = 14,
  eager = false,
  className,
}: {
  /** From `fitMap()`. */
  fit: MapFit;
  /** The competition as it goes in URLs, its share key included. */
  compUrlId: string;
  /** What the map shows, in a sentence. With `children` it names the group
   * they are in, and without, the picture. */
  label: string;
  /** SVG elements, in frame units, their strokes in pixels. */
  lines?: ReactNode;
  /** The names that matter to the reader: turnpoints. */
  names?: MapName[];
  /** The names of the ground, drawn quieter. */
  towns?: MapName[];
  /** HTML that is part of the picture, such as a label: nothing to press. */
  overlay?: ReactNode;
  /** Marks a reader can press. */
  children?: ReactNode;
  /** Least room between what is shown and the box's edge, in pixels. */
  pad?: number;
  /** True when the map is at the top of its page. */
  eager?: boolean;
  /** Give it a height or an aspect ratio. */
  className?: string;
}) {
  const { frame, picture } = fit;
  const urls = picture ? pictureUrls(compUrlId, picture.picture) : null;
  const letter = (n: MapName, tone: string) => (
    <span
      key={`${n.text} ${n.x} ${n.y}`}
      aria-hidden="true"
      className={cn("map-name text-xs leading-none", tone)}
      style={{ ...placeStyle(frame, n), transform: n.transform }}
    >
      {n.text}
    </span>
  );
  return (
    <div data-testid="terrain-map" className={cn("map-box", className)}>
      <div role={children ? "group" : "img"} aria-label={label} className="map-plane" data-plain={picture ? undefined : ""} style={mapStyle(fit, pad) as CSSProperties}>
        {urls ? (
          <picture>
            {isCloseView(fit) ? null : <source media={SMALL} srcSet={urls.small} />}
            <img
              src={urls.large}
              alt=""
              width={frame.width}
              height={frame.height}
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              className="map-picture"
            />
          </picture>
        ) : null}
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${frame.width} ${frame.height}`}
          preserveAspectRatio="none"
          className="map-lines"
        >
          {lines}
        </svg>
        {/* Over the lines, or a busy map hides the names it needs most. */}
        {towns.map((n) => letter(n, "text-muted-foreground"))}
        {names.map((n) => letter(n, "font-semibold text-(--map-ink)"))}
        {overlay}
        {children}
      </div>
      {picture ? (
        <span className="absolute right-0 bottom-0 rounded-tl-md bg-card/80">
          <a
            href="/about#map-data"
            className="touch-target flex min-h-6 items-center px-1.5 text-[11px] leading-none text-muted-foreground"
          >
            © OpenStreetMap and others
          </a>
        </span>
      ) : null}
    </div>
  );
}
