/**
 * Ground-elevation lookup from Mapbox Terrain-RGB DEM tiles.
 *
 * Used by the waypoints editor to fill in altitudes that the uploaded
 * waypoint file didn't carry. We deliberately do NOT read elevations off the
 * live map (`map.queryTerrainElevation`): that only answers for DEM tiles the
 * current viewport happens to have loaded, at the viewport's zoom — a map
 * fitted to a whole comp sits around z8–9, where the DEM runs 150–300 m per
 * pixel and ridge-top waypoints read low by tens of metres. Instead we fetch
 * the Terrain-RGB tiles ourselves at a fixed high zoom with the same access
 * token, so every point gets the same ~10 m-per-pixel answer regardless of
 * what the map is showing.
 *
 * Tiles are 512 px `@2x` tiles at z13 (equivalent grid to z14@256 — about
 * 9.5·cos(lat) m/pixel), deduplicated per request: clustered waypoints share
 * tile fetches.
 *
 * ## Why this decodes the PNG itself instead of using a canvas
 *
 * A Terrain-RGB pixel is a 24-bit NUMBER spread across three bytes, and these
 * tiles are RGBA — Mapbox marks no-data, including the sea beyond a coastline,
 * with partial alpha. A canvas stores premultiplied 8-bit RGBA, so drawing
 * such a pixel and reading it back does not round-trip: the RGB payload is
 * multiplied by alpha on the way in and divided by it on the way out, and what
 * survives is the nearest byte. `premultiplyAlpha: 'none'` does not help,
 * because the loss is in the canvas, not the decoder.
 *
 * That is not a rounding nuisance. The red byte carries 6553.6 m per step, so
 * a single step of premultiplication error reads as kilometres. Measured, for
 * a real 166 m coastal hill:
 *
 * | alpha | read back |
 * |-------|-----------|
 * | 255   | 166 m     |
 * | 200   | 192 m     |
 * | 128   | 6720 m    |
 * | 100   | -6413 m   |
 * | 0     | -10000 m  |
 *
 * A waypoint on the Great Ocean Road came back as 13273 m this way, and the
 * editor offered to write it into the waypoint file. So the PNG is inflated
 * and unfiltered here instead, which is exact by construction — no canvas, no
 * premultiplication and no colour management can touch the bytes. It also
 * makes this path unit-testable against a real recorded tile, which the canvas
 * version could not be, and drops the OffscreenCanvas requirement.
 *
 * The caller supplies the inflater and, if it likes, the fetch: elevation.ts
 * uses `DecompressionStream` (and imports this dynamically, out of the SSR
 * bundle), and a test can pass a recorded tile.
 */
import { decodeTerrainPng, type Inflate, type TerrainPixels } from '@glidecomp/base-map/terrain-png';

export { decodeTerrainPng, type Inflate, type TerrainPixels } from '@glidecomp/base-map/terrain-png';

/** What reading a tile needs from the platform. */
export interface ElevationIO {
  inflate: Inflate;
  /** Defaults to the global fetch. */
  fetch?: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;
}

const TERRAIN_TILESET = 'mapbox.terrain-rgb';
const TILE_ZOOM = 13;

/** Which tiles to read: the zoom, and 512 px (`2`) or 256 px (`1`) tiles. */
export interface TerrainGrid {
  zoom: number;
  scale: 1 | 2;
}

/** About 10 m a pixel: the height of one waypoint. */
const POINT_GRID: TerrainGrid = { zoom: TILE_ZOOM, scale: 2 };

/**
 * About 120 m a pixel at 36° latitude, for the ground under a whole flight.
 * At {@link POINT_GRID} an 80 km task is some thirty tiles and 7 MB; here it
 * is a handful, each about 150 kB. A ridge top reads tens of metres low, so
 * this is for a drawing. Never write a height read from it into a file.
 */
export const FLIGHT_GRID: TerrainGrid = { zoom: 10, scale: 1 };
const FETCH_CONCURRENCY = 8;

/**
 * The range a GROUND ELEVATION can possibly fall in, in metres AMSL.
 *
 * Everest is 8849 m and the lowest dry land is the Dead Sea shore at about
 * -430 m (which people do fly), so this is generous at both ends and still
 * rejects anything that is not an elevation at all.
 *
 * It has to be checked, because one wrong byte in a Terrain-RGB pixel is not a
 * small error: the red channel carries 6553.6 m per step, so a single bit of
 * corruption reads as kilometres. A coastal waypoint on this project's own
 * Great Ocean Road competition came back as 13273 m — the app printed it and
 * offered to write it into the waypoint file. Whatever produces a bad byte,
 * this module's contract is "metres AMSL, or null", and 13273 m is neither.
 */
const MIN_PLAUSIBLE_ELEVATION_M = -500;
const MAX_PLAUSIBLE_ELEVATION_M = 9000;

/** Whether a decoded pixel can be a ground elevation at all. */
export function isPlausibleElevation(metres: number): boolean {
  return (
    Number.isFinite(metres) &&
    metres >= MIN_PLAUSIBLE_ELEVATION_M &&
    metres <= MAX_PLAUSIBLE_ELEVATION_M
  );
}

export interface LatLon {
  lat: number;
  lon: number;
}

export interface TilePoint {
  /** Slippy-map tile x/y at `zoom`. */
  x: number;
  y: number;
  /** Position within the tile, each in [0, 1). Multiply by the tile's pixel
   *  size (which varies: 256 plain, 512 @2x) to get pixel coordinates. */
  fx: number;
  fy: number;
}

/**
 * Web-Mercator (slippy) tile containing a coordinate, plus the fractional
 * position inside that tile. Latitude is clamped to the Mercator limits and
 * longitude normalised, so any real-world coordinate maps to a valid tile.
 */
export function tileForPoint(lat: number, lon: number, zoom: number = TILE_ZOOM): TilePoint {
  const n = 2 ** zoom;
  // Normalise longitude to [-180, 180) so out-of-range inputs still land on a tile.
  const lonNorm = ((((lon + 180) % 360) + 360) % 360) - 180;
  const xf = ((lonNorm + 180) / 360) * n;
  const latRad = (Math.max(-85.051128, Math.min(85.051128, lat)) * Math.PI) / 180;
  const yf = Math.min(
    n - 1e-9,
    Math.max(0, ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
  );
  const x = Math.min(n - 1, Math.floor(xf));
  const y = Math.floor(yf);
  return { x, y, fx: xf - x, fy: yf - y };
}

/** Decode one Terrain-RGB pixel to metres AMSL. */
export function decodeTerrainRgb(r: number, g: number, b: number): number {
  return -10000 + (r * 65536 + g * 256 + b) * 0.1;
}

/** Fetch one terrain tile and decode it for pixel reads. */
async function loadTile(
  x: number,
  y: number,
  token: string,
  io: ElevationIO,
  { zoom, scale }: TerrainGrid
): Promise<TerrainPixels> {
  const size = scale === 2 ? '@2x' : '';
  const url = `https://api.mapbox.com/v4/${TERRAIN_TILESET}/${zoom}/${x}/${y}${size}.pngraw?access_token=${token}`;
  const res = await (io.fetch ?? fetch)(url);
  if (!res.ok) throw new Error(`Terrain tile ${zoom}/${x}/${y}: HTTP ${res.status}`);
  return decodeTerrainPng(new Uint8Array(await res.arrayBuffer()), io.inflate);
}

/**
 * Read one point's elevation as the MEDIAN of the 3x3 pixels around it,
 * counting only pixels that can be an elevation at all.
 *
 * Two reasons not to trust the single nearest pixel:
 *
 *  - **A corrupt pixel is a kilometres-wide error**, not a small one (see
 *    isPlausibleElevation). Dropping the implausible ones before taking a
 *    median means one bad byte cannot become the answer.
 *  - **A waypoint sits on a hilltop or a cliff edge**, which is where a ~10 m
 *    DEM grid is least stable: a pixel either side of a coastal escarpment
 *    differs by the height of the escarpment. A median of the neighbourhood is
 *    the standard robust read, and at z13 the 3x3 spans about 30 m — still the
 *    waypoint's own ground rather than the next valley's.
 *
 * The neighbourhood is clamped to the tile, so a point within a pixel of a
 * tile edge is read from the pixels that ARE here rather than by fetching a
 * second tile for two more samples. Returns null when nothing in the
 * neighbourhood is plausible.
 */
export function sampleElevation(image: TerrainPixels, fx: number, fy: number): number | null {
  const cx = Math.min(image.width - 1, Math.floor(fx * image.width));
  const cy = Math.min(image.height - 1, Math.floor(fy * image.height));
  const found: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = cx + dx;
      const py = cy + dy;
      if (px < 0 || py < 0 || px >= image.width || py >= image.height) continue;
      const i = (py * image.width + px) * image.channels;
      const metres = decodeTerrainRgb(image.data[i], image.data[i + 1], image.data[i + 2]);
      if (isPlausibleElevation(metres)) found.push(metres);
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a - b);
  const mid = found.length >> 1;
  const median = found.length % 2 ? found[mid] : (found[mid - 1] + found[mid]) / 2;
  return median;
}

/**
 * Ground elevation (metres AMSL) for each point, in input order. A point
 * whose tile can't be fetched or decoded yields `null` rather than failing
 * the whole batch; so does one whose pixels cannot be an elevation. Only a
 * missing access token rejects outright. `grid` defaults to the fine one.
 */
export async function fetchElevations(
  points: LatLon[],
  token: string,
  io: ElevationIO,
  grid: TerrainGrid = POINT_GRID
): Promise<(number | null)[]> {
  if (!token) throw new Error('Mapbox access token is not configured');
  const results: (number | null)[] = new Array(points.length).fill(null);

  // Group the points by tile so clustered waypoints share one fetch.
  const tiles = new Map<string, { x: number; y: number; points: { index: number; fx: number; fy: number }[] }>();
  points.forEach((p, index) => {
    const t = tileForPoint(p.lat, p.lon, grid.zoom);
    const key = `${t.x}/${t.y}`;
    let entry = tiles.get(key);
    if (!entry) {
      entry = { x: t.x, y: t.y, points: [] };
      tiles.set(key, entry);
    }
    entry.points.push({ index, fx: t.fx, fy: t.fy });
  });

  const queue = [...tiles.values()];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      let image: TerrainPixels;
      try {
        image = await loadTile(job.x, job.y, token, io, grid);
      } catch {
        continue; // this tile's points stay null
      }
      for (const { index, fx, fy } of job.points) {
        results[index] = sampleElevation(image, fx, fy);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(FETCH_CONCURRENCY, queue.length) }, worker)
  );
  return results;
}
