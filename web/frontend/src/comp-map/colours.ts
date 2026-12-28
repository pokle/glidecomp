/**
 * The pre-rendered map's colours for what cannot read a style sheet: an SVG
 * image, and Mapbox. They are comp-map.css's own (`--map-ink`, `--map-halo`,
 * `--map-1`, `--map-2`); colours.test.ts holds them to it.
 */
export interface MapColours {
  /** The route: cylinders, the line through them, dots and names. */
  ink: string;
  /** Round every line and name, so that it reads on any ground. */
  halo: string;
  /** One pilot's track. */
  track: string;
  /** A distance the score is measured by, which nobody flew. */
  measured: string;
}

/** By the ground they are drawn on: light or dark. */
export const MAP_COLOURS: Record<"light" | "dark", MapColours> = {
  light: { ink: "#1d1d1f", halo: "rgba(255, 255, 255, 0.85)", track: "#005bbf", measured: "#d33e25" },
  dark: { ink: "#f5f5f7", halo: "rgba(0, 0, 0, 0.75)", track: "#5aa9ff", measured: "#baff3f" },
};
