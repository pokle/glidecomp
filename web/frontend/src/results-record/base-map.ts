/**
 * PROTOTYPE — a light base map under an open-distance task's map in the
 * results record: the shape of the ground (a hillshade) and the water
 * (lakes, reservoirs, the sea, rivers), so a reader of the printed record can
 * find their way round it.
 *
 * Both layers come from open data, never from Mapbox: Mapbox's Product Terms
 * (§1.7) count a PDF as printed media and allow none without bought print
 * rights, and forbid storing what its APIs return (§1.9).
 *
 * - **Terrain**: the Terrain Tiles on the AWS Open Data registry (Mapzen's
 *   "terrarium" PNG encoding), a composite of public elevation models.
 * - **Water**: OpenStreetMap, as Protomaps vector tiles (one PMTiles file,
 *   read by HTTP range requests). ODbL: print is allowed with attribution.
 *
 * NOTHING HERE IS WEB MERCATOR ON PAPER. Both sources are tiled in Web
 * Mercator; the record's map is drawn on a local east/north plane round the
 * take-off (`localEastNorth`, open-distance-diagram-layout.ts). So nothing is
 * pasted as a picture: every hillshade pixel is computed AT its place on the
 * record's plane (inverted to latitude and longitude, then sampled from the
 * tile that holds it), and every water vertex goes through the same
 * projection as a waypoint's cross. A town's cross therefore sits on the
 * town by construction, at any field size.
 *
 * The requests carry a tile address (zoom, x, y) and nothing else: no comp,
 * no task, no share key.
 */
import {
  closePath,
  concatTransformationMatrix,
  drawObject,
  fill,
  lineTo,
  LineCapStyle,
  LineJoinStyle,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
  type PDFOperator,
} from "pdf-lib";
import { unzlibSync, zlibSync } from "fflate";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { metresPerDegree, simplifyLine } from "@glidecomp/engine";
import { decodeTerrainPng } from "../analysis/terrain-elevation";
import type { DiagramPoint } from "../react/comp/task-diagram-layout";
import { covers, crosses, labelBox, overlaps, type Box, type LabelAnchor } from "../react/comp/label-geometry";
import type { PdfWriter } from "./pdf-writer";

/** Where the map sits on the earth: the layout's frame, in its own terms. */
export interface MapFrame {
  /** The take-off: the origin of the east/north plane. */
  lat0: number;
  lon0: number;
  /** The take-off's place on the map, in points. */
  centre: DiagramPoint;
  /** Metres of ground per point of paper. */
  metresPerUnit: number;
  width: number;
  height: number;
}

/** Where the tiles come from. Each answers the tile's bytes, or null for a
 * tile the source does not have (open sea in a vector set); it throws on a
 * failure to fetch. */
export interface BaseMapSource {
  /** A terrarium-encoded 256 px elevation PNG. */
  terrain(z: number, x: number, y: number): Promise<Uint8Array | null>;
  /** An MVT vector tile with a `water` layer (Protomaps basemap schema). */
  vector(z: number, x: number, y: number): Promise<Uint8Array | null>;
  /** Most detailed zoom each set has. */
  maxTerrainZoom: number;
  maxVectorZoom: number;
  /** Where finished maps are kept, so the same map is made from tiles only
   * once. Absent, every map is made from its tiles. */
  maps?: BaseMapStore;
}

/**
 * Finished base maps, each under a key made from everything that decides it
 * (`baseMapKey`). A page-wide map is about 130 tile reads, and a Worker reads
 * six at a time; a kept one is a single read. Every failure here is a miss:
 * the map is made from its tiles instead.
 */
export interface BaseMapStore {
  /** Names the vector data (the OpenStreetMap extract), so a new extract
   * makes new maps. The terrain does not change. */
  build: string;
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

export interface BaseMapOptions {
  /** Hillshade pixels per point of paper. 2 ≈ 144 dpi. */
  pixelsPerPoint?: number;
  /** Vertical exaggeration of the hillshade. */
  exaggeration?: number;
  /** How dark the darkest slope prints, 0–1. */
  shadeStrength?: number;
}

export interface Town {
  name: string;
  at: DiagramPoint;
  population: number;
}

export interface BaseMap {
  /** Grey hillshade, one byte a pixel, row 0 at the top. White is flat. */
  shade: { width: number; height: number; pixels: Uint8Array } | null;
  /** Water areas, each a set of rings (outer and holes, nonzero winding). */
  water: DiagramPoint[][][];
  /** Rivers and canals. */
  rivers: DiagramPoint[][];
  /** Major roads: rank 0 highways, trunk and primary roads; rank 1 secondary. */
  roads: Array<{ rank: 0 | 1; line: DiagramPoint[] }>;
  /** OSM's cities, towns and villages, biggest first. Lettered by the caller,
   * after the names that come first (placeTownLabels). Also how the
   * alignment is proved: a waypoint's cross against the town it names. */
  towns: Town[];
  /** What was asked for, for the report; `kept` when the map came whole
   * from the store rather than from its tiles. */
  stats: { terrainZoom: number; terrainTiles: number; vectorZoom: number; vectorTiles: number; kept?: boolean };
}

// ── Web Mercator, in tile units at zoom z ──────────────────────────────────

const tileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const tileY = (lat: number, z: number) => {
  const φ = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * 2 ** z;
};
const lonOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/** Metres a Web Mercator pixel spans at this latitude, for a 256 px tile. */
const mercatorMetresPerPixel = (lat: number, z: number) =>
  (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

/** The plane's two directions: map point ↔ latitude/longitude. */
function planeOf(frame: MapFrame) {
  const { mPerDegLat, mPerDegLon } = metresPerDegree(frame.lat0);
  const k = frame.metresPerUnit;
  return {
    toLatLon(x: number, y: number) {
      return {
        lat: frame.lat0 + ((frame.centre.y - y) * k) / mPerDegLat,
        lon: frame.lon0 + ((x - frame.centre.x) * k) / mPerDegLon,
      };
    },
    toMap(lat: number, lon: number): DiagramPoint {
      return {
        x: frame.centre.x + ((lon - frame.lon0) * mPerDegLon) / k,
        y: frame.centre.y - ((lat - frame.lat0) * mPerDegLat) / k,
      };
    },
  };
}

/** The tiles at zoom z that cover the frame (plus a margin of `pad` tiles). */
function tilesOver(frame: MapFrame, z: number, pad = 0) {
  const plane = planeOf(frame);
  const nw = plane.toLatLon(0, 0);
  const se = plane.toLatLon(frame.width, frame.height);
  const max = 2 ** z - 1;
  const clampT = (v: number) => Math.max(0, Math.min(max, v));
  const x0 = clampT(Math.floor(tileX(nw.lon, z)) - pad);
  const x1 = clampT(Math.floor(tileX(se.lon, z)) + pad);
  const y0 = clampT(Math.floor(tileY(nw.lat, z)) - pad);
  const y1 = clampT(Math.floor(tileY(se.lat, z)) + pad);
  const out: Array<{ x: number; y: number }> = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
}

async function pool<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ── Terrain → hillshade ──────────────────────────────────────────────────────

const TILE = 256;

/** A tile's zlib data, inflated by the runtime where it can (workerd, Node,
 * browsers): several times quicker than inflating it in JavaScript, and a
 * page-wide map inflates a hundred tiles. */
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") return unzlibSync(data);
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      // A view the stream APIs accept: never over a SharedArrayBuffer.
      controller.enqueue(data as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  return new Uint8Array(await new Response(source.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
}

async function loadShade(
  frame: MapFrame,
  source: BaseMapSource,
  opts: Required<BaseMapOptions>
): Promise<{ shade: BaseMap["shade"]; zoom: number; tiles: number }> {
  const plane = planeOf(frame);
  const nx = Math.round(frame.width * opts.pixelsPerPoint);
  const ny = Math.round(frame.height * opts.pixelsPerPoint);
  const cellX = frame.width / nx;
  const cellY = frame.height / ny;
  const cellMetres = cellX * frame.metresPerUnit;

  // The coarsest zoom whose pixels are no larger than ours.
  let z = Math.ceil(Math.log2(mercatorMetresPerPixel(frame.lat0, 0) / cellMetres));
  z = Math.max(0, Math.min(source.maxTerrainZoom, z));

  const tiles = tilesOver(frame, z);
  // The tiles are a block; each is kept at its place in it. A tile outside
  // the block, or one the source does not have, reads as sea level.
  const tx0 = Math.min(...tiles.map((t) => t.x));
  const ty0 = Math.min(...tiles.map((t) => t.y));
  const cols = Math.max(...tiles.map((t) => t.x)) - tx0 + 1;
  const rows = Math.max(...tiles.map((t) => t.y)) - ty0 + 1;
  const grids: Array<Float32Array | null> = new Array(cols * rows).fill(null);
  await pool(tiles, 8, async ({ x, y }) => {
    const bytes = await source.terrain(z, x, y);
    if (!bytes) return;
    const png = await decodeTerrainPng(bytes, inflate);
    const g = new Float32Array(TILE * TILE);
    for (let i = 0; i < TILE * TILE; i++) {
      const o = i * png.channels;
      g[i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768;
    }
    grids[(y - ty0) * cols + (x - tx0)] = g;
  });

  // Elevation at a global pixel position (tile units × 256).
  const read = (px: number, py: number) => {
    const c = Math.floor(px / TILE) - tx0;
    const r = Math.floor(py / TILE) - ty0;
    if (c < 0 || r < 0 || c >= cols || r >= rows) return 0;
    const g = grids[r * cols + c];
    return g ? g[(py - (r + ty0) * TILE) * TILE + (px - (c + tx0) * TILE)] : 0;
  };

  // Elevations on OUR grid, with a one-cell border for the slope. The plane
  // is separable (a column has one longitude, a row one latitude), so each
  // column's and row's place in the tiles is worked out once, not per pixel.
  // Pixel CENTRES sit at +0.5 in a tile; sample against them.
  const W = nx + 2;
  const H = ny + 2;
  const colX = new Float64Array(W);
  for (let i = 0; i < W; i++) colX[i] = tileX(plane.toLatLon((i - 0.5) * cellX, 0).lon, z) * TILE - 0.5;
  const elev = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    const gy = tileY(plane.toLatLon(0, (j - 0.5) * cellY).lat, z) * TILE - 0.5;
    const iy = Math.floor(gy);
    const fy = gy - iy;
    for (let i = 0; i < W; i++) {
      // Bilinear, between the four tile pixels round the sample.
      const gx = colX[i];
      const ix = Math.floor(gx);
      const fx = gx - ix;
      const a = read(ix, iy);
      const b = read(ix + 1, iy);
      const c = read(ix, iy + 1);
      const d = read(ix + 1, iy + 1);
      elev[j * W + i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
  }

  // Horn's slope, lit from the north-west at 45°, the cartographic custom.
  const az = (315 * Math.PI) / 180;
  const alt = (45 * Math.PI) / 180;
  const flat = Math.sin(alt);
  const pixels = new Uint8Array(nx * ny);
  const zf = opts.exaggeration;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const e = (di: number, dj: number) => elev[(j + 1 + dj) * W + (i + 1 + di)];
      // x east, y NORTH (rows run south, so the row difference is negated).
      const dzdx =
        (e(1, -1) + 2 * e(1, 0) + e(1, 1) - (e(-1, -1) + 2 * e(-1, 0) + e(-1, 1))) / (8 * cellMetres);
      const dzdy =
        (e(-1, -1) + 2 * e(0, -1) + e(1, -1) - (e(-1, 1) + 2 * e(0, 1) + e(1, 1))) / (8 * cellMetres);
      const gx = dzdx * zf;
      const gy = dzdy * zf;
      // Light from azimuth az (clockwise from north): direction (sin az, cos az).
      const shade =
        (Math.sin(alt) - Math.cos(alt) * (gx * Math.sin(az) + gy * Math.cos(az))) /
        Math.sqrt(1 + gx * gx + gy * gy);
      // Flat ground prints as paper; only slopes turned from the light darken.
      const dark = Math.max(0, Math.min(1, (flat - shade) / flat));
      pixels[j * nx + i] = Math.round(255 * (1 - opts.shadeStrength * dark));
    }
  }
  return { shade: { width: nx, height: ny, pixels }, zoom: z, tiles: tiles.length };
}

// ── Water ────────────────────────────────────────────────────────────────────

/** Line kinds drawn from the water layer. Streams and drains are left out:
 * at a 150 km field they are a mesh, not a landmark. */
const RIVER_KINDS = new Set(["river", "canal"]);
/** Road grades drawn, and how heavily. Tertiary roads and lanes are left
 * out: in farm country they are a grid, not a landmark. */
const ROAD_RANK: Record<string, 0 | 1> = {
  motorway: 0,
  trunk: 0,
  primary: 0,
  secondary: 1,
};
/** Place grades lettered. Hamlets and suburbs are left out. */
const TOWN_KINDS = new Set(["city", "town", "village"]);

async function loadVector(frame: MapFrame, source: BaseMapSource) {
  const plane = planeOf(frame);
  // About one tile pixel (of 256) to a point of paper: what the set was
  // generalised for at that zoom is what reads at print size.
  let z = Math.round(Math.log2(mercatorMetresPerPixel(frame.lat0, 0) / frame.metresPerUnit));
  z = Math.max(0, Math.min(source.maxVectorZoom, z));
  const tiles = tilesOver(frame, z);
  const water: DiagramPoint[][][] = [];
  const rivers: DiagramPoint[][] = [];
  const roads: BaseMap["roads"] = [];
  const towns = new Map<string, Town>();
  const inside = (pts: DiagramPoint[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    return { visible: x1 >= 0 && y1 >= 0 && x0 <= frame.width && y0 <= frame.height, area: (x1 - x0) * (y1 - y0) };
  };
  const thin = (pts: DiagramPoint[]) => {
    const xy: number[] = [];
    for (const p of pts) xy.push(p.x, p.y);
    const s = simplifyLine(xy, 0.2);
    const out: DiagramPoint[] = [];
    for (let i = 0; i < s.length; i += 2) out.push({ x: s[i], y: s[i + 1] });
    return out;
  };

  await pool(tiles, 8, async (t) => {
    const bytes = await source.vector(z, t.x, t.y);
    if (!bytes) return;
    const tile = new VectorTile(new Pbf(bytes));
    const places = tile.layers.places;
    for (let i = 0; places && i < places.length; i++) {
      const f = places.feature(i);
      if (f.properties.kind !== "locality" || !TOWN_KINDS.has(String(f.properties.kind_detail))) continue;
      const [[p]] = f.loadGeometry();
      const name = f.properties.name;
      if (typeof name !== "string" || !p) continue;
      const at = plane.toMap(latOf(t.y + p.y / places.extent, z), lonOf(t.x + p.x / places.extent, z));
      if (at.x < 0 || at.y < 0 || at.x > frame.width || at.y > frame.height) continue;
      // A tile's buffer repeats its neighbour's places; one of each.
      const key = `${name}@${Math.round(at.x / 4)},${Math.round(at.y / 4)}`;
      if (!towns.has(key)) towns.set(key, { name, at, population: Number(f.properties.population) || 0 });
    }
    const streets = tile.layers.roads;
    for (let i = 0; streets && i < streets.length; i++) {
      const f = streets.feature(i);
      const rank = ROAD_RANK[String(f.properties.kind_detail)];
      if (f.type !== 2 || rank === undefined || !["highway", "major_road"].includes(String(f.properties.kind))) continue;
      const toMap = (q: { x: number; y: number }) =>
        plane.toMap(latOf(t.y + q.y / streets.extent, z), lonOf(t.x + q.x / streets.extent, z));
      for (const r of f.loadGeometry()) {
        const line = thin(r.map(toMap));
        if (line.length > 1 && inside(line).visible) roads.push({ rank, line });
      }
    }
    const layer = tile.layers.water;
    if (!layer) return;
    const toMap = (p: { x: number; y: number }) =>
      plane.toMap(latOf(t.y + p.y / layer.extent, z), lonOf(t.x + p.x / layer.extent, z));
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type === 3) {
        const rings = f.loadGeometry().map((r) => thin(r.map(toMap)));
        const { visible, area } = inside(rings[0] ?? []);
        // A lake smaller than about a point across says nothing on paper.
        if (visible && area >= 1) water.push(rings);
      } else if (f.type === 2 && RIVER_KINDS.has(String(f.properties.kind))) {
        for (const r of f.loadGeometry()) {
          const line = thin(r.map(toMap));
          if (line.length > 1 && inside(line).visible) rivers.push(line);
        }
      }
    }
  });
  return {
    water,
    rivers,
    roads,
    towns: [...towns.values()].sort((a, b) => b.population - a.population || (a.name < b.name ? -1 : 1)),
    zoom: z,
    tiles: tiles.length,
  };
}

export async function loadBaseMap(
  frame: MapFrame,
  source: BaseMapSource,
  options: BaseMapOptions = {}
): Promise<BaseMap> {
  const opts: Required<BaseMapOptions> = {
    pixelsPerPoint: options.pixelsPerPoint ?? 2,
    exaggeration: options.exaggeration ?? 2,
    shadeStrength: options.shadeStrength ?? 0.45,
  };
  const store = source.maps;
  if (!store) return makeBaseMap(frame, source, opts);
  const key = await baseMapKey(frame, source, opts, store.build);
  const kept = await store.get(key).catch((err: unknown) => (logStoreFailure("read", key, err), null));
  if (kept) {
    try {
      return await decodeBaseMap(kept);
    } catch (err) {
      logStoreFailure("decode", key, err);
    }
  }
  const map = await makeBaseMap(frame, source, opts);
  // Only a whole map is kept: a tile that failed has already thrown.
  await store.put(key, await encodeBaseMap(map)).catch((err: unknown) => logStoreFailure("write", key, err));
  return map;
}

async function makeBaseMap(frame: MapFrame, source: BaseMapSource, opts: Required<BaseMapOptions>): Promise<BaseMap> {
  const [shade, water] = await Promise.all([loadShade(frame, source, opts), loadVector(frame, source)]);
  return {
    shade: shade.shade,
    water: water.water,
    rivers: water.rivers,
    roads: water.roads,
    towns: water.towns,
    stats: {
      terrainZoom: shade.zoom,
      terrainTiles: shade.tiles,
      vectorZoom: water.zoom,
      vectorTiles: water.tiles,
    },
  };
}

// ── Keeping finished maps ────────────────────────────────────────────────────

/**
 * The revision of what a map is made of. A kept map is used for as long as
 * its key matches, so ANY change to what `makeBaseMap` returns for the same
 * frame (the hillshade, the layers and kinds read, the thinning, the zoom
 * chosen, MAX_VECTOR_ZOOM) must bump this, or old maps are served until the
 * bucket's lifecycle rule deletes them. base-map.test.ts holds a fingerprint
 * of a map made from fixed tiles, and fails when the output moves.
 */
export const BASE_MAP_REV = 1;

/** The key a finished map is kept under: a hash of everything that decides
 * it. It names no comp and no place, only the hash. */
export async function baseMapKey(
  frame: MapFrame,
  source: Pick<BaseMapSource, "maxTerrainZoom" | "maxVectorZoom">,
  opts: Required<BaseMapOptions>,
  build: string
): Promise<string> {
  const what = JSON.stringify([
    BASE_MAP_REV,
    build,
    source.maxTerrainZoom,
    source.maxVectorZoom,
    frame.lat0,
    frame.lon0,
    frame.centre.x,
    frame.centre.y,
    frame.metresPerUnit,
    frame.width,
    frame.height,
    opts.pixelsPerPoint,
    opts.exaggeration,
    opts.shadeStrength,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(what));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A kept map: zlib over [4-byte length][JSON of everything but the
 * hillshade's pixels][the pixels]. */
export async function encodeBaseMap(map: BaseMap): Promise<Uint8Array> {
  const { shade, ...rest } = map;
  const head = new TextEncoder().encode(
    JSON.stringify({ rev: BASE_MAP_REV, ...rest, shade: shade && { width: shade.width, height: shade.height } })
  );
  const pixels = shade?.pixels ?? new Uint8Array();
  const raw = new Uint8Array(4 + head.length + pixels.length);
  new DataView(raw.buffer).setUint32(0, head.length);
  raw.set(head, 4);
  raw.set(pixels, 4 + head.length);
  return deflate(raw);
}

export async function decodeBaseMap(bytes: Uint8Array): Promise<BaseMap> {
  const raw = await inflate(bytes);
  const length = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0);
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + length))) as Omit<BaseMap, "shade"> & {
    rev: number;
    shade: { width: number; height: number } | null;
  };
  if (head.rev !== BASE_MAP_REV) throw new Error(`kept map is revision ${head.rev}, not ${BASE_MAP_REV}`);
  const { rev: _rev, shade, ...rest } = head;
  const pixels = raw.slice(4 + length);
  if (shade && pixels.length !== shade.width * shade.height) throw new Error("kept map's hillshade is short");
  return { ...rest, shade: shade && { ...shade, pixels }, stats: { ...rest.stats, kept: true } };
}

function logStoreFailure(what: string, key: string, err: unknown): void {
  console.error(`base map: kept map ${what} failed`, key, err instanceof Error ? err.message : String(err));
}

/** zlib, by the runtime where it can, as `inflate`. */
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== "function") return zlibSync(data, { level: 4 });
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  return new Uint8Array(await new Response(source.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

// ── Drawing ──────────────────────────────────────────────────────────────────

/** Water's colour: a pale blue that prints as a light, flat grey on a
 * greyscale printer (luminance ≈ 0.88), lighter than any track. */
export const WATER = rgb(0.8, 0.88, 0.95);
const RIVER = rgb(0.62, 0.76, 0.88);

/** Draw the base map into the frame whose top-left is (left, top). The
 * caller has already clipped to the frame. */
export function drawBaseMap(w: PdfWriter, map: BaseMap, left: number, top: number, width: number, height: number): void {
  const page = w.page;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (map.shade) {
    const { width: iw, height: ih, pixels } = map.shade;
    const ctx = w.doc.context;
    const image = ctx.flateStream(pixels, {
      Type: "XObject",
      Subtype: "Image",
      Width: iw,
      Height: ih,
      BitsPerComponent: 8,
      ColorSpace: "DeviceGray",
      Interpolate: true,
    });
    const name = page.node.newXObject("BaseMap", ctx.register(image));
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(width, 0, 0, height, left, top - height),
      drawObject(name),
      popGraphicsState()
    );
  }
  if (map.water.length > 0) {
    const ops: PDFOperator[] = [pushGraphicsState(), setFillingColor(WATER)];
    for (const rings of map.water) {
      for (const ring of rings) {
        if (ring.length < 3) continue;
        ring.forEach((p, i) => {
          const x = r2(left + p.x);
          const y = r2(top - p.y);
          ops.push(i === 0 ? moveTo(x, y) : lineTo(x, y));
        });
        ops.push(closePath());
      }
      // One fill per feature, so its holes stay holes (MVT winding, nonzero).
      ops.push(fill());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
  if (map.rivers.length > 0) {
    const ops: PDFOperator[] = [
      pushGraphicsState(),
      setStrokingColor(RIVER),
      setLineWidth(0.5),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(LineCapStyle.Round),
    ];
    for (const line of map.rivers) {
      line.forEach((p, i) => ops.push(i === 0 ? moveTo(r2(left + p.x), r2(top - p.y)) : lineTo(r2(left + p.x), r2(top - p.y))));
      ops.push(stroke());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
  // Roads over the water (bridges), secondary first so a highway is on top.
  for (const rank of [1, 0] as const) {
    const style = ROAD_STYLE[rank];
    const lines = map.roads.filter((r) => r.rank === rank);
    if (lines.length === 0) continue;
    const ops: PDFOperator[] = [
      pushGraphicsState(),
      setStrokingColor(style.color),
      setLineWidth(style.width),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(LineCapStyle.Round),
    ];
    for (const { line } of lines) {
      line.forEach((p, i) => ops.push(i === 0 ? moveTo(r2(left + p.x), r2(top - p.y)) : lineTo(r2(left + p.x), r2(top - p.y))));
      ops.push(stroke());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
}

/** Roads are wider and paler than any track, and warm, so neither colour nor
 * a greyscale printer confuses the two: a track is 0.4 pt at grey 0.71. */
const ROAD_STYLE = {
  0: { color: rgb(0.96, 0.78, 0.56), width: 1.1 },
  1: { color: rgb(0.97, 0.86, 0.72), width: 0.7 },
} as const;

// ── Towns ────────────────────────────────────────────────────────────────────

/** Points a town is named at, and its dot's radius. */
export const TOWN_PT = 6.5;
const TOWN_DOT = 1.3;

export interface PlacedTown extends Town {
  label: { text: string; x: number; y: number; anchor: LabelAnchor };
  box: Box;
}

/**
 * Name the towns that fit, biggest first: beside the dot, else left of it,
 * above or below. A name never sits on what comes before it (`avoid`), across
 * a line that must stay visible (`lines`), on a mark, or on another town. A
 * town with no room is left out, dot and all: an unnamed dot tells a reader
 * nothing. What comes AFTER the towns (a waypoint's name) gives way to them.
 */
export function placeTownLabels(
  towns: Town[],
  opts: {
    width: number;
    height: number;
    measure: (text: string) => number;
    avoid: Box[];
    lines: Array<[DiagramPoint, DiagramPoint]>;
    marks: DiagramPoint[];
  }
): PlacedTown[] {
  const placed: PlacedTown[] = [];
  const fs = TOWN_PT;
  const gap = TOWN_DOT + 1.5;
  for (const town of towns) {
    const { x, y } = town.at;
    const width = opts.measure(town.name);
    const candidates: Array<PlacedTown["label"]> = [
      { text: town.name, x: x + gap, y: y + fs * 0.3, anchor: "start" },
      { text: town.name, x: x - gap, y: y + fs * 0.3, anchor: "end" },
      { text: town.name, x, y: y - gap - fs * 0.3, anchor: "middle" },
      { text: town.name, x, y: y + gap + fs * 0.8, anchor: "middle" },
    ];
    const dotBox: Box = { x0: x - TOWN_DOT, y0: y - TOWN_DOT, x1: x + TOWN_DOT, y1: y + TOWN_DOT };
    for (const label of candidates) {
      const box = labelBox(label.x, label.y, width, fs, label.anchor);
      const fits =
        box.x0 >= 1 &&
        box.y0 >= 1 &&
        box.x1 <= opts.width - 1 &&
        box.y1 <= opts.height - 1 &&
        ![...opts.avoid, ...placed.flatMap((p) => [p.box, dotOf(p)])].some((b) => overlaps(box, b, 1) || overlaps(dotBox, b, 0.5)) &&
        !opts.lines.some(([a, b]) => crosses(box, a, b)) &&
        !opts.marks.some((m) => covers(box, m, 1.5));
      if (fits) {
        placed.push({ ...town, label, box });
        break;
      }
    }
  }
  return placed;
}

const dotOf = (t: Town): Box => ({ x0: t.at.x - TOWN_DOT, y0: t.at.y - TOWN_DOT, x1: t.at.x + TOWN_DOT, y1: t.at.y + TOWN_DOT });

/** A town is a small open ring, so it is never taken for a pilot's dot or a
 * waypoint's cross; its name is lighter and smaller than a waypoint's. */
export function drawTowns(w: PdfWriter, towns: PlacedTown[], left: number, top: number): void {
  const page = w.page;
  for (const t of towns) {
    page.drawCircle({ x: left + t.at.x, y: top - t.at.y, size: TOWN_DOT, color: rgb(1, 1, 1), borderColor: TOWN_INK, borderWidth: 0.6 });
    const { box, label } = t;
    page.drawRectangle({ x: left + box.x0, y: top - box.y1, width: box.x1 - box.x0, height: box.y1 - box.y0, color: rgb(1, 1, 1), opacity: 0.85 });
    page.drawText(w.clean(label.text), { x: left + box.x0 + TOWN_PT * 0.15, y: top - label.y, size: TOWN_PT, font: w.font(false), color: TOWN_INK });
  }
}
const TOWN_INK = rgb(0.38, 0.36, 0.34);

// ── Attribution ──────────────────────────────────────────────────────────────

/** The credit printed under every map with a base map (owner-approved
 * wording, 2026-12-06). The full notices are on the cover (mapSourceNotices). */
export const BASE_MAP_ATTRIBUTION =
  "Base map: Protomaps © OpenStreetMap contributors · Terrain: USGS (SRTM, GMTED2010), NOAA (ETOPO1), " +
  "© Commonwealth of Australia (Geoscience Australia) 2017 and others";
export const ATTRIBUTION_PT = 5.5;
const ATTRIBUTION_LEADING = ATTRIBUTION_PT + 1.5;

/** The credit's lines at `width`: one under a page-wide map, two under a
 * route diagram. */
export function attributionLines(w: PdfWriter, width: number): string[] {
  return w.wrap(w.clean(BASE_MAP_ATTRIBUTION), ATTRIBUTION_PT, width);
}

/** Points a credit `width` wide takes under its map. */
export function attributionHeight(w: PdfWriter, width: number): number {
  return attributionLines(w, width).length * ATTRIBUTION_LEADING + 2.5;
}

/** The credit, right-aligned under the map whose bottom-right is (right, bottom). */
export function drawAttribution(w: PdfWriter, right: number, bottom: number, width: number): void {
  attributionLines(w, width).forEach((line, i) => {
    const lineWidth = w.width(line, ATTRIBUTION_PT);
    w.page.drawText(line, {
      x: right - lineWidth,
      y: bottom - 1.5 - ATTRIBUTION_PT - i * ATTRIBUTION_LEADING,
      size: ATTRIBUTION_PT,
      font: w.font(false),
      color: TOWN_INK,
    });
  });
}

/**
 * Every source's notice, for the cover. The Terrain Tiles are a composite:
 * each regional elevation model asks to be credited where it is used
 * (tilezen/joerd docs/attribution.md), so a region's notice is listed when
 * any task of the record flew within reach of it. Quoted as the sources give
 * them, so spelt as they spell them.
 */
export function mapSourceNotices(points: Array<{ lat: number; lon: number }>): string[] {
  // A map reaches well past its turnpoints; 1.5° covers a page-wide field.
  const PAD = 1.5;
  const near = (r: TerrainRegion) =>
    points.some(
      (p) =>
        p.lon >= r.west - PAD && p.lon <= r.east + PAD && p.lat >= r.south - PAD && p.lat <= r.north + PAD
    );
  return [
    "Roads, towns and water: Protomaps, © OpenStreetMap contributors, under the Open Database Licence (openstreetmap.org/copyright).",
    "Terrain: the Terrain Tiles on the AWS Open Data registry (registry.opendata.aws/terrain-tiles).",
    "SRTM and GMTED2010 terrain data courtesy of the U.S. Geological Survey.",
    "Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration.",
    ...TERRAIN_REGIONS.filter(near).map((r) => r.notice),
  ];
}

interface TerrainRegion {
  west: number;
  south: number;
  east: number;
  north: number;
  notice: string;
}

/** The regional models in the Terrain Tiles, by a box round each. */
const TERRAIN_REGIONS: TerrainRegion[] = [
  {
    west: 112, south: -44, east: 154, north: -10,
    notice: "Australia terrain data © Commonwealth of Australia (Geoscience Australia) 2017, licensed under CC BY 4.0.",
  },
  {
    west: 166, south: -48, east: 179, north: -34,
    notice:
      "New Zealand terrain data Copyright 2011 Crown copyright (c) Land Information New Zealand and the New Zealand Government. All rights reserved.",
  },
  { west: -180, south: 17, east: -65, north: 72, notice: "United States 3DEP (formerly NED) terrain data courtesy of the U.S. Geological Survey." },
  { west: -141, south: 41, east: -52, north: 84, notice: "Canada: Contains information licensed under the Open Government Licence – Canada." },
  { west: -118, south: 14, east: -86, north: 33, notice: "Mexico: Source: INEGI, Continental relief, 2016." },
  {
    west: -32, south: 27, east: 45, north: 72,
    notice: "Europe: Produced using Copernicus data and information funded by the European Union - EU-DEM layers.",
  },
  { west: 9.5, south: 46.3, east: 17.2, north: 49.1, notice: "Austria: © offene Daten Österreichs – Digitales Geländemodell (DGM) Österreich." },
  { west: 4, south: 57.8, east: 31.5, north: 71.5, notice: "Norway: © Kartverket." },
  {
    west: -8.7, south: 49.8, east: 1.8, north: 60.9,
    notice: "United Kingdom: © Environment Agency copyright and/or database right 2015. All rights reserved.",
  },
  {
    west: -180, south: 60, east: 180, north: 90,
    notice:
      "ArcticDEM: DEM(s) were created from DigitalGlobe, Inc., imagery and funded under National Science Foundation awards 1043681, 1559691, and 1542736.",
  },
];

// ── Where the tiles come from ────────────────────────────────────────────────

const TERRAIN_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

/** Most detailed zoom a map asks the vector set for (the R2 extract is cut
 * here: 345 MB for Australia and New Zealand, against 718 MB at 13). */
export const MAX_VECTOR_ZOOM = 12;

async function fetchTerrain(z: number, x: number, y: number): Promise<Uint8Array | null> {
  const res = await fetch(TERRAIN_URL(z, x, y));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`terrain ${z}/${x}/${y} -> ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Development: terrain from the AWS registry, OSM from a PMTiles URL (the
 * Protomaps daily build). Nothing is cached. */
export async function openDataBaseMapSource(pmtilesUrl: string): Promise<BaseMapSource> {
  const { PMTiles } = await import("pmtiles");
  const pm = new PMTiles(pmtilesUrl);
  const header = await pm.getHeader();
  return {
    maxTerrainZoom: 15,
    maxVectorZoom: Math.min(MAX_VECTOR_ZOOM, header.maxZoom),
    terrain: fetchTerrain,
    async vector(z, x, y) {
      const t = await pm.getZxy(z, x, y);
      return t ? new Uint8Array(t.data) : null;
    },
  };
}

/** The part of an R2 bucket binding this file uses, so it needs no Workers
 * types and a test can stand in for it. */
export interface BucketLike {
  get(
    key: string,
    options?: { range?: { offset: number; length: number } }
  ): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; etag: string } | null>;
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}

/** What `osm/current.json` says: which extract is live. Written by the
 * monthly workflow (.github/workflows/base-map.yml) AFTER the file it names
 * is uploaded, so a reader never sees a half-written extract. */
export interface CurrentExtract {
  key: string;
  build: string;
}

/**
 * Production: both sets from our own R2 bucket (docs/results-record.md, "The
 * base map").
 *
 * - OpenStreetMap: our copy of a Protomaps extract (`osm/<build>.pmtiles`,
 *   named by `osm/current.json`), read by byte range.
 * - Terrain: a read-through cache. A tile is read from `terrain/z/x/y.png`;
 *   on a miss it is fetched from the AWS registry and written back. The
 *   bucket's lifecycle rule deletes it 30 days later, so the cache needs no
 *   code to expire it. A failed write-back is not a failed map.
 */
export async function r2BaseMapSource(bucket: BucketLike): Promise<BaseMapSource> {
  const pointer = await bucket.get("osm/current.json");
  if (!pointer) throw new Error("osm/current.json is missing: run the base-map workflow");
  const current = JSON.parse(new TextDecoder().decode(await pointer.arrayBuffer())) as CurrentExtract;
  const { PMTiles } = await import("pmtiles");
  const pm = new PMTiles({
    getKey: () => current.key,
    async getBytes(offset: number, length: number) {
      const obj = await bucket.get(current.key, { range: { offset, length } });
      if (!obj) throw new Error(`${current.key} is missing`);
      return { data: await obj.arrayBuffer(), etag: obj.etag };
    },
  });
  const header = await pm.getHeader();
  // One record's tasks are mostly flown from one site: each tile is read
  // once per record, however many maps it is under.
  const seen = new Map<string, Promise<Uint8Array | null>>();
  return {
    maxTerrainZoom: 15,
    maxVectorZoom: Math.min(MAX_VECTOR_ZOOM, header.maxZoom),
    maps: r2MapStore(bucket, current.key),
    terrain(z, x, y) {
      const key = `terrain/${z}/${x}/${y}.png`;
      let tile = seen.get(key);
      if (!tile) {
        tile = cachedTerrain(bucket, key, z, x, y);
        seen.set(key, tile);
      }
      return tile;
    },
    async vector(z, x, y) {
      const t = await pm.getZxy(z, x, y);
      return t ? new Uint8Array(t.data) : null;
    },
  };
}

/**
 * Finished maps, under `maps/` in the same bucket. The bucket's lifecycle
 * rule for `maps/` deletes each one 30 days after it was written, so the
 * store needs no code to expire it (docs/results-record.md, "The bucket").
 */
export function r2MapStore(bucket: BucketLike, build: string): BaseMapStore {
  return {
    build,
    async get(key) {
      const obj = await bucket.get(`maps/${key}.bin`);
      return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
    },
    async put(key, bytes) {
      await bucket.put(`maps/${key}.bin`, bytes, { httpMetadata: { contentType: "application/octet-stream" } });
    },
  };
}

export async function cachedTerrain(bucket: BucketLike, key: string, z: number, x: number, y: number) {
  const hit = await bucket.get(key);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await fetchTerrain(z, x, y);
  if (bytes) {
    await bucket.put(key, bytes, { httpMetadata: { contentType: "image/png" } }).catch((err: unknown) => {
      console.error("base map: terrain cache write failed", key, err instanceof Error ? err.message : String(err));
    });
  }
  return bytes;
}
