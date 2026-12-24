/**
 * The map picture: the ground of a competition painted once, as pixels, so a
 * page shows it at the speed of a photograph (docs/comp-map.md).
 *
 * It holds only what never changes with the scores: relief, water, rivers
 * and roads. Everything a reader reads (routes, tracks, pins, the names of
 * towns) is drawn live over it by the page, so it stays sharp, can be
 * selected, and follows the theme.
 *
 * One picture serves both themes. Dark is this one dimmed by CSS, which keeps
 * the light in the north-west: inverting it would turn every ridge into a
 * valley.
 *
 * Pure: pixels in, pixels out. Turning them into a file is the caller's
 * (competition-api map-picture-webp.ts).
 */
import type { GroundFrame } from "./frame";
import { loadBaseMap, type BaseMap, type BaseMapSource, type MapPoint } from "./tiles";

/** RGBA, 8 bits a channel, row 0 at the top. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** A town to name on the map, in frame units. */
export interface MapTown {
  name: string;
  x: number;
  y: number;
}

/**
 * The revision of how a picture is painted. It is part of every picture's
 * name, and a picture of an older revision is painted again, so bump it with
 * any change here (or in ./tiles.ts, or in the encoder's settings) that a
 * reader would see.
 */
export const MAP_PICTURE_REV = 1;

/** Towns kept with a picture: the biggest, which is as many as a map this
 * size can name. */
const MAX_TOWNS = 24;

type Colour = readonly [number, number, number];
/** Flat or sunlit ground, and a slope in full shadow. */
const GROUND: Colour = [238, 240, 232];
const SHADOW: Colour = [96, 112, 104];
const WATER: Colour = [190, 215, 232];
const RIVER: Colour = [160, 196, 220];
const ROAD: Colour = [255, 255, 255];

export async function paintMapPicture(
  frame: GroundFrame,
  source: BaseMapSource
): Promise<{ pixels: Pixels; towns: MapTown[]; stats: BaseMap["stats"] }> {
  const { width, height } = frame;
  const map = await loadBaseMap(
    {
      lat0: frame.lat0,
      lon0: frame.lon0,
      centre: { x: width / 2, y: height / 2 },
      metresPerUnit: frame.metresPerUnit,
      width,
      height,
    },
    // Never the results record's store of finished maps: this picture is
    // itself the finished map.
    { ...source, maps: undefined },
    { pixelsPerPoint: 1, exaggeration: 1.6, shadeStrength: 0.6, coarserTerrain: 1 }
  );

  const data = new Uint8ClampedArray(width * height * 4);
  const shade = map.shade?.pixels;
  for (let i = 0; i < width * height; i++) {
    const dark = shade ? (255 - shade[i]) / 255 : 0;
    const o = i * 4;
    for (let c = 0; c < 3; c++) data[o + c] = GROUND[c] + (SHADOW[c] - GROUND[c]) * dark;
    data[o + 3] = 255;
  }
  const pixels = { width, height, data };

  const mask = new Uint8Array(width * height);
  for (const rings of map.water) fillRings(mask, width, height, rings);
  blend(pixels, mask, WATER);
  for (const line of map.rivers) strokeLine(mask, width, height, line, 1.8);
  blend(pixels, mask, RIVER);
  for (const { rank, line } of map.roads) strokeLine(mask, width, height, line, rank === 0 ? 3.2 : 2);
  blend(pixels, mask, ROAD);

  return {
    pixels,
    towns: map.towns
      .slice(0, MAX_TOWNS)
      .map((t) => ({ name: t.name, x: Math.round(t.at.x), y: Math.round(t.at.y) })),
    stats: map.stats,
  };
}

/** The picture at half the size, each pixel the mean of four. */
export function halve(from: Pixels): Pixels {
  const width = from.width >> 1;
  const height = from.height >> 1;
  const data = new Uint8ClampedArray(width * height * 4);
  const row = from.width * 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = 2 * y * row + 8 * x;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        data[o + c] = (from.data[a + c] + from.data[a + 4 + c] + from.data[a + row + c] + from.data[a + row + 4 + c]) / 4;
      }
    }
  }
  return { width, height, data };
}

/** Lay `colour` over the pixels where the mask says, and clear the mask. */
function blend(pixels: Pixels, mask: Uint8Array, colour: Colour): void {
  const { data } = pixels;
  for (let i = 0; i < mask.length; i++) {
    const m = mask[i];
    if (m === 0) continue;
    const a = m / 255;
    const o = i * 4;
    for (let c = 0; c < 3; c++) data[o + c] += (colour[c] - data[o + c]) * a;
    mask[i] = 0;
  }
}

/**
 * Mark a line `thickness` wide: each pixel near it by how much of it the line
 * covers, judged from the distance to its middle. The darkest mark wins, so
 * a line that crosses itself, or repeats in the next tile's margin, is not
 * drawn twice as strong.
 */
function strokeLine(mask: Uint8Array, width: number, height: number, line: MapPoint[], thickness: number): void {
  const reach = thickness / 2 + 0.5;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - reach));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - reach));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + reach));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - a.x;
        const py = y + 0.5 - a.y;
        const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        const d = Math.hypot(px - t * dx, py - t * dy);
        const cover = Math.min(1, reach - d);
        if (cover <= 0) continue;
        const o = y * width + x;
        const m = Math.round(cover * 255);
        if (m > mask[o]) mask[o] = m;
      }
    }
  }
}

/** Rows a pixel is sampled at when an area is filled. */
const SUBROWS = 4;

/**
 * Mark an area: its outer rings, less their holes. Each pixel row is cut by
 * SUBROWS lines; along each, the ring's crossings say where it is inside
 * (nonzero winding, as vector tiles wind their rings), exactly to a fraction
 * of a pixel.
 */
function fillRings(mask: Uint8Array, width: number, height: number, rings: MapPoint[][]): void {
  let top = Infinity;
  let bottom = -Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      if (p.y < top) top = p.y;
      if (p.y > bottom) bottom = p.y;
    }
  }
  const y0 = Math.max(0, Math.floor(top));
  const y1 = Math.min(height - 1, Math.floor(bottom));
  const cover = new Float32Array(width);
  for (let y = y0; y <= y1; y++) {
    cover.fill(0);
    let any = false;
    for (let s = 0; s < SUBROWS; s++) {
      const sy = y + (s + 0.5) / SUBROWS;
      const cuts: Array<{ x: number; way: number }> = [];
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          if (a.y <= sy === b.y <= sy) continue;
          cuts.push({ x: a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x), way: b.y > a.y ? 1 : -1 });
        }
      }
      cuts.sort((p, q) => p.x - q.x);
      let winding = 0;
      for (let i = 0; i + 1 < cuts.length; i++) {
        winding += cuts[i].way;
        if (winding === 0) continue;
        const from = Math.max(0, cuts[i].x);
        const to = Math.min(width, cuts[i + 1].x);
        if (to <= from) continue;
        any = true;
        for (let x = Math.floor(from); x < to; x++) {
          cover[x] += (Math.min(x + 1, to) - Math.max(x, from)) / SUBROWS;
        }
      }
    }
    if (!any) continue;
    for (let x = 0; x < width; x++) {
      const m = Math.round(Math.min(1, cover[x]) * 255);
      const o = y * width + x;
      if (m > mask[o]) mask[o] = m;
    }
  }
}
