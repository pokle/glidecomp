import { afterEach, describe, expect, it, vi } from "vitest";
import { zlibSync } from "fflate";
import Pbf from "pbf";
import { metresPerDegree } from "@glidecomp/engine";
import {
  BASE_MAP_REV,
  baseMapKey,
  cachedTerrain,
  loadBaseMap,
  mapSourceNotices,
  placeTownLabels,
  r2BaseMapSource,
  r2MapStore,
  type BaseMap,
  type BaseMapSource,
  type BaseMapStore,
  type BucketLike,
  type MapFrame,
} from "./base-map";

// Big Chip's take-off, at about the record's scale.
const frame: MapFrame = {
  lat0: -35.86,
  lon0: 142.89,
  centre: { x: 160, y: 40 },
  metresPerUnit: 260,
  width: 762,
  height: 470,
};

/** A source with no tiles at all: the sea, or a set that has nothing here. */
const empty: BaseMapSource = {
  maxTerrainZoom: 15,
  maxVectorZoom: 15,
  terrain: async () => null,
  vector: async () => null,
};

describe("loadBaseMap", () => {
  it("asks for tiles by address only, never anything about the comp", async () => {
    const asked: string[] = [];
    await loadBaseMap(frame, {
      ...empty,
      terrain: async (z, x, y) => (asked.push(`t/${z}/${x}/${y}`), null),
      vector: async (z, x, y) => (asked.push(`v/${z}/${x}/${y}`), null),
    });
    expect(asked.length).toBeGreaterThan(0);
    for (const a of asked) expect(a).toMatch(/^[tv]\/\d+\/\d+\/\d+$/);
  });

  it("covers the whole frame with the tiles it asks for", async () => {
    const xs = new Set<number>();
    const ys = new Set<number>();
    let zoom = 0;
    await loadBaseMap(frame, {
      ...empty,
      terrain: async (z, x, y) => ((zoom = z), xs.add(x), ys.add(y), null),
    });
    // The frame's corners, through the record's own projection inverted.
    const n = 2 ** zoom;
    const tileOf = (lat: number, lon: number) => {
      const φ = (lat * Math.PI) / 180;
      return {
        x: Math.floor(((lon + 180) / 360) * n),
        y: Math.floor(((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * n),
      };
    };
    // The frame's top-left corner, through the inverse of the record's own
    // plane (localEastNorth round the take-off).
    const { mPerDegLat, mPerDegLon } = metresPerDegree(frame.lat0);
    const nw = tileOf(
      frame.lat0 + (frame.centre.y * frame.metresPerUnit) / mPerDegLat,
      frame.lon0 - (frame.centre.x * frame.metresPerUnit) / mPerDegLon
    );
    const se = tileOf(
      frame.lat0 - ((frame.height - frame.centre.y) * frame.metresPerUnit) / mPerDegLat,
      frame.lon0 + ((frame.width - frame.centre.x) * frame.metresPerUnit) / mPerDegLon
    );
    expect(xs.has(se.x)).toBe(true);
    expect(ys.has(se.y)).toBe(true);
    expect(xs.has(nw.x)).toBe(true);
    expect(ys.has(nw.y)).toBe(true);
  });

  it("prints flat ground as paper", async () => {
    const map = await loadBaseMap(frame, empty, { pixelsPerPoint: 0.5 });
    expect(map.shade).not.toBeNull();
    expect(map.shade!.pixels.every((p) => p === 255)).toBe(true);
    expect(map.water).toEqual([]);
    expect(map.rivers).toEqual([]);
  });

  it("shades one even slope evenly, across every seam between tiles", async () => {
    // A plane rising to the north-west, so it faces away from the light,
    // with each tile cut from it at its place. Its slope is measured in
    // zoom-0 pixels (about 127 km here), whatever zoom the map asks for.
    const map = await loadBaseMap(
      frame,
      {
        ...empty,
        terrain: async (z, x, y) =>
          terrariumPng((col, row) => {
            const east = (x * 256 + col) / 2 ** z - 229.6;
            const south = (y * 256 + row) / 2 ** z - 155.4;
            return -7000 * east - 7000 * south;
          }),
      },
      { pixelsPerPoint: 0.5 }
    );
    const { width, height, pixels } = map.shade!;
    expect(map.stats.terrainTiles).toBeGreaterThan(1);
    // The outermost ring takes its slope from beyond the tiles asked for.
    const inner: number[] = [];
    for (let j = 1; j < height - 1; j++) for (let i = 1; i < width - 1; i++) inner.push(pixels[j * width + i]);
    expect(Math.min(...inner)).toBeGreaterThan(200);
    expect(Math.max(...inner)).toBeLessThan(250);
    // Mercator stretches north-south across the frame; nothing else varies.
    expect(Math.max(...inner) - Math.min(...inner)).toBeLessThanOrEqual(2);
  });

  it("fails loudly when a tile cannot be fetched, so the caller decides", async () => {
    await expect(
      loadBaseMap(frame, {
        ...empty,
        terrain: async () => {
          throw new Error("terrain 10/1/1 -> 503");
        },
      })
    ).rejects.toThrow("503");
  });
});

/** A 256 px terrarium tile (the AWS Terrain Tiles' encoding) whose
 * elevation at each pixel is `metres(col, row)`. */
function terrariumPng(metres: (col: number, row: number) => number): Uint8Array {
  const raw = new Uint8Array(256 * (1 + 256 * 3));
  for (let row = 0; row < 256; row++) {
    // Filter byte 0 (none), then the row's samples.
    for (let col = 0; col < 256; col++) {
      const v = metres(col, row) + 32768;
      const o = row * (1 + 256 * 3) + 1 + col * 3;
      raw[o] = Math.floor(v / 256);
      raw[o + 1] = Math.floor(v) % 256;
      raw[o + 2] = Math.floor((v % 1) * 256);
    }
  }
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length);
    new DataView(out.buffer).setUint32(0, body.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(body, 8);
    // The CRC is left zero: the decoder does not check it.
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 256);
  new DataView(ihdr.buffer).setUint32(4, 256);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibSync(raw)),
    chunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) png.set(p, (at += p.length) - p.length);
  return png;
}

// ── Kept maps ────────────────────────────────────────────────────────────────

/** Web Mercator tile coordinates (fractional) at zoom z. */
const mercator = (lat: number, lon: number, z: number) => {
  const φ = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * 2 ** z,
    y: ((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * 2 ** z,
  };
};

/** A source with real content round the take-off: the even slope in every
 * terrain tile, and in the vector tile under the take-off a town, a highway,
 * a river and a lake. Counts every tile asked for. */
function fixedSource() {
  const asked = { terrain: 0, vector: 0 };
  const source: BaseMapSource = {
    maxTerrainZoom: 15,
    maxVectorZoom: 15,
    terrain: async (z, x, y) => {
      asked.terrain++;
      return terrariumPng((col, row) => {
        const east = (x * 256 + col) / 2 ** z - 229.6;
        const south = (y * 256 + row) / 2 ** z - 155.4;
        return -7000 * east - 7000 * south;
      });
    },
    vector: async (z, x, y) => {
      asked.vector++;
      const t = mercator(frame.lat0, frame.lon0, z);
      if (x !== Math.floor(t.x) || y !== Math.floor(t.y)) return null;
      // The take-off, in the tile's own units (extent 4096).
      const tx = Math.round((t.x - x) * 4096);
      const ty = Math.round((t.y - y) * 4096);
      // A line that wanders by 0 to 6 units (a unit is about 0.06 pt here),
      // so how finely lines are thinned shows in the result.
      const wander = (x0: number, y0: number, dx: number, dy: number): Array<[number, number]> =>
        Array.from({ length: 40 }, (_, i) => [x0 + i * dx + ((i * 5) % 7) - 3, y0 + i * dy + ((i * 3) % 7) - 3]);
      const line = (kind: string, kind_detail: string, dy: number) => ({
        type: 2 as const,
        props: { kind, kind_detail },
        points: wander(tx, ty + dy, 25, 2),
      });
      // Each kind a map draws, and one beside it that it leaves out.
      return mvt([
        {
          name: "places",
          features: [
            { type: 1, props: { kind: "locality", kind_detail: "town", name: "Charlton", population: 1000 }, points: [[tx, ty]] },
            { type: 1, props: { kind: "locality", kind_detail: "city", name: "Bigcity", population: 90000 }, points: [[tx + 600, ty + 600]] },
            { type: 1, props: { kind: "locality", kind_detail: "hamlet", name: "Nowhere", population: 20 }, points: [[tx + 300, ty - 300]] },
          ],
        },
        {
          name: "roads",
          features: [
            line("highway", "motorway", 0),
            line("major_road", "primary", 100),
            line("major_road", "secondary", 200),
            line("highway", "motorway_link", 300),
            line("minor_road", "tertiary", 400),
          ],
        },
        {
          name: "water",
          features: [
            { type: 2, props: { kind: "river" }, points: wander(tx - 50, ty, 2, 25) },
            { type: 2, props: { kind: "canal" }, points: wander(tx - 250, ty, 3, 25) },
            { type: 2, props: { kind: "stream" }, points: wander(tx - 450, ty, 2, 25) },
            { type: 3, props: { kind: "lake" }, points: [[tx + 100, ty + 200], [tx + 400, ty + 200], [tx + 400, ty + 500], [tx + 100, ty + 500]] },
            // Under a point across: says nothing on paper.
            { type: 3, props: { kind: "pond" }, points: [[tx + 700, ty], [tx + 703, ty], [tx + 703, ty + 3], [tx + 700, ty + 3]] },
          ],
        },
      ]);
    },
  };
  return { source, asked };
}

/** A store in memory, counting what was asked of it. */
function memoryStore(build = "osm/20261201-z12.pmtiles") {
  const kept = new Map<string, Uint8Array>();
  const log = { gets: 0, puts: 0 };
  const store: BaseMapStore = {
    build,
    async get(key) {
      log.gets++;
      return kept.get(key) ?? null;
    },
    async put(key, bytes) {
      log.puts++;
      kept.set(key, bytes);
    },
  };
  return { store, kept, log };
}

/** Everything a map draws, as one hash: what the store must give back. */
async function fingerprint(map: BaseMap): Promise<string> {
  const { stats: _stats, shade, ...rest } = map;
  const head = new TextEncoder().encode(JSON.stringify({ ...rest, shade: shade && [shade.width, shade.height] }));
  const all = new Uint8Array(head.length + (shade?.pixels.length ?? 0));
  all.set(head);
  if (shade) all.set(shade.pixels, head.length);
  const digest = await crypto.subtle.digest("SHA-256", all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

describe("kept maps", () => {
  afterEach(() => vi.restoreAllMocks());
  const small = { pixelsPerPoint: 0.5 };

  it("keeps a map it made, and gives it back whole without reading a tile", async () => {
    const { source, asked } = fixedSource();
    const { store, log } = memoryStore();
    const made = await loadBaseMap(frame, { ...source, maps: store }, small);
    expect(made.stats.kept).toBeUndefined();
    expect(made.towns.map((t) => t.name)).toEqual(["Bigcity", "Charlton"]);
    expect(made.roads.map((r) => r.rank)).toEqual([0, 0, 1]);
    expect(made.rivers.length).toBe(2);
    expect(made.water.length).toBe(1);
    expect(log.puts).toBe(1);

    const tilesBefore = { ...asked };
    const kept = await loadBaseMap(frame, { ...source, maps: store }, small);
    expect(asked).toEqual(tilesBefore);
    expect(kept.stats.kept).toBe(true);
    expect(await fingerprint(kept)).toBe(await fingerprint(made));
    expect(log.puts).toBe(1);
  });

  it("makes the map from its tiles when the store fails, in every way it can", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { source } = fixedSource();
    const want = await fingerprint(await loadBaseMap(frame, source, small));
    const broken: BaseMapStore[] = [
      { build: "b", get: async () => { throw new Error("R2 down"); }, put: async () => {} },
      { build: "b", get: async () => null, put: async () => { throw new Error("R2 down"); } },
      { build: "b", get: async () => new Uint8Array([1, 2, 3]), put: async () => {} },
      { build: "b", get: async () => zlibSync(new Uint8Array(8)), put: async () => {} },
    ];
    for (const maps of broken) {
      const map = await loadBaseMap(frame, { ...source, maps }, small);
      expect(map.stats.kept).toBeUndefined();
      expect(await fingerprint(map)).toBe(want);
    }
  });

  it("keeps nothing when a tile fails: a map with a hole in it is not kept", async () => {
    const { source } = fixedSource();
    const { store, log } = memoryStore();
    const failing = { ...source, maps: store, terrain: async () => { throw new Error("terrain -> 503"); } };
    await expect(loadBaseMap(frame, failing, small)).rejects.toThrow("503");
    expect(log.puts).toBe(0);
  });

  it("keys a map by everything that decides it, and by nothing about the comp", async () => {
    const opts = { pixelsPerPoint: 2, exaggeration: 2, shadeStrength: 0.45 };
    const zooms = { maxTerrainZoom: 15, maxVectorZoom: 12 };
    const key = await baseMapKey(frame, zooms, opts, "osm/a.pmtiles");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await baseMapKey({ ...frame }, zooms, opts, "osm/a.pmtiles")).toBe(key);
    const others = [
      await baseMapKey(frame, zooms, opts, "osm/b.pmtiles"),
      await baseMapKey({ ...frame, metresPerUnit: 261 }, zooms, opts, "osm/a.pmtiles"),
      await baseMapKey({ ...frame, centre: { x: 161, y: 40 } }, zooms, opts, "osm/a.pmtiles"),
      await baseMapKey({ ...frame, width: 763 }, zooms, opts, "osm/a.pmtiles"),
      await baseMapKey(frame, { ...zooms, maxVectorZoom: 13 }, opts, "osm/a.pmtiles"),
      await baseMapKey(frame, zooms, { ...opts, pixelsPerPoint: 1 }, "osm/a.pmtiles"),
    ];
    expect(new Set([key, ...others]).size).toBe(others.length + 1);
  });

  it("holds what a map is made of still: a change here bumps BASE_MAP_REV", async () => {
    // This fingerprint is of a map made from fixed tiles. When it moves, a
    // kept map no longer matches one made today: bump BASE_MAP_REV in
    // base-map.ts (so the old ones are never served) and record the new
    // fingerprint here, in the same commit.
    const map = await loadBaseMap(frame, fixedSource().source, small);
    expect({ rev: BASE_MAP_REV, fingerprint: await fingerprint(map) }).toEqual({ rev: 1, fingerprint: "eba736d346478e1c" });
  });
});

/** A Mapbox Vector Tile (spec 2.1) with these layers, extent 4096. */
function mvt(
  layers: Array<{
    name: string;
    features: Array<{ type: 1 | 2 | 3; props: Record<string, string | number>; points: Array<[number, number]> }>;
  }>
): Uint8Array {
  const zigzag = (n: number) => (n << 1) ^ (n >> 31);
  const geometry = (type: 1 | 2 | 3, points: Array<[number, number]>) => {
    const out = [(1 | (1 << 3)), zigzag(points[0][0]), zigzag(points[0][1])];
    if (type === 1) return out;
    out.push(2 | ((points.length - 1) << 3));
    for (let i = 1; i < points.length; i++) {
      out.push(zigzag(points[i][0] - points[i - 1][0]), zigzag(points[i][1] - points[i - 1][1]));
    }
    if (type === 3) out.push(7 | (1 << 3));
    return out;
  };
  const pbf = new Pbf();
  for (const layer of layers) {
    const keys: string[] = [];
    const values: Array<string | number> = [];
    const index = <T>(list: T[], v: T) => (list.includes(v) ? list.indexOf(v) : list.push(v) - 1);
    const features = layer.features.map((f) => ({
      ...f,
      tags: Object.entries(f.props).flatMap(([k, v]) => [index(keys, k), index(values, v)]),
    }));
    pbf.writeMessage(3, (_: unknown, w: Pbf) => {
      w.writeVarintField(15, 2);
      w.writeStringField(1, layer.name);
      for (const f of features) {
        w.writeMessage(2, (_f: unknown, fw: Pbf) => {
          fw.writePackedVarint(2, f.tags);
          fw.writeVarintField(3, f.type);
          fw.writePackedVarint(4, geometry(f.type, f.points));
        }, null);
      }
      for (const k of keys) w.writeStringField(3, k);
      for (const v of values) {
        w.writeMessage(4, (_v: unknown, vw: Pbf) => {
          if (typeof v === "string") vw.writeStringField(1, v);
          else vw.writeDoubleField(3, v);
        }, null);
      }
      w.writeVarintField(5, 4096);
    }, null);
  }
  return pbf.finish();
}

describe("placeTownLabels", () => {
  const measure = (text: string) => text.length * 3.5;
  const opts = { width: 300, height: 200, measure, avoid: [], lines: [], marks: [] };

  it("names the biggest town first, and leaves out one with no room", () => {
    const placed = placeTownLabels(
      [
        { name: "Bigtown", at: { x: 100, y: 100 }, population: 5000 },
        // Right on top of Bigtown: no room for its name anywhere.
        { name: "Smallton", at: { x: 101, y: 100 }, population: 50 },
      ],
      opts
    );
    expect(placed.map((t) => t.name)).toEqual(["Bigtown"]);
  });

  it("goes round what comes first: a pilot's name, a track", () => {
    const town = { name: "Charlton", at: { x: 100, y: 100 }, population: 1000 };
    const free = placeTownLabels([town], opts)[0];
    expect(free.label.anchor).toBe("start");
    // The place it would have taken is now a pilot's name; it moves.
    const moved = placeTownLabels([town], { ...opts, avoid: [free.box] })[0];
    expect(moved.label.anchor).not.toBe("start");
    // A track through every place it could go: it is left out.
    const lines: Array<[{ x: number; y: number }, { x: number; y: number }]> = [
      [{ x: 0, y: 97 }, { x: 300, y: 97 }],
      [{ x: 0, y: 104 }, { x: 300, y: 104 }],
      [{ x: 0, y: 90 }, { x: 300, y: 90 }],
      [{ x: 0, y: 110 }, { x: 300, y: 110 }],
    ];
    expect(placeTownLabels([town], { ...opts, lines })).toEqual([]);
  });
});

/** An R2 bucket in memory, counting what was asked of it. */
function memoryBucket(seed: Record<string, Uint8Array> = {}) {
  const store = new Map(Object.entries(seed));
  const log = { gets: [] as string[], puts: [] as string[] };
  const bucket: BucketLike = {
    async get(key) {
      log.gets.push(key);
      const v = store.get(key);
      return v ? { etag: "e", arrayBuffer: async () => v.slice().buffer } : null;
    },
    async put(key, value) {
      log.puts.push(key);
      store.set(key, value);
    },
  };
  return { bucket, store, log };
}

describe("the R2 base map source", () => {
  afterEach(() => vi.restoreAllMocks());
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  it("fetches a terrain tile it does not hold, and keeps it", async () => {
    const { bucket, store, log } = memoryBucket();
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(PNG));
    expect(await cachedTerrain(bucket, "terrain/10/1/2.png", 10, 1, 2)).toEqual(PNG);
    expect(fetched).toHaveBeenCalledWith("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/1/2.png");
    expect(log.puts).toEqual(["terrain/10/1/2.png"]);
    expect(store.get("terrain/10/1/2.png")).toEqual(PNG);
  });

  it("serves a tile it holds without going out", async () => {
    const { bucket, log } = memoryBucket({ "terrain/10/1/2.png": PNG });
    const fetched = vi.spyOn(globalThis, "fetch");
    expect(await cachedTerrain(bucket, "terrain/10/1/2.png", 10, 1, 2)).toEqual(PNG);
    expect(fetched).not.toHaveBeenCalled();
    expect(log.puts).toEqual([]);
  });

  it("still draws when the cache cannot be written", async () => {
    const { bucket } = memoryBucket();
    bucket.put = async () => {
      throw new Error("R2 down");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(PNG));
    expect(await cachedTerrain(bucket, "terrain/1/0/0.png", 1, 0, 0)).toEqual(PNG);
  });

  it("keeps finished maps under maps/, apart from the tiles", async () => {
    const { bucket, store, log } = memoryBucket();
    const maps = r2MapStore(bucket, "osm/20261201-z12.pmtiles");
    expect(maps.build).toBe("osm/20261201-z12.pmtiles");
    expect(await maps.get("abc")).toBeNull();
    await maps.put("abc", new Uint8Array([7]));
    expect(log.puts).toEqual(["maps/abc.bin"]);
    expect(store.get("maps/abc.bin")).toEqual(new Uint8Array([7]));
    expect(await maps.get("abc")).toEqual(new Uint8Array([7]));
  });

  it("refuses to start without the extract's pointer", async () => {
    await expect(r2BaseMapSource(memoryBucket().bucket)).rejects.toThrow("osm/current.json");
  });
});

describe("mapSourceNotices", () => {
  it("names the global sources always, and a region's only where a task flew", () => {
    const corryong = mapSourceNotices([{ lat: -36.2, lon: 147.9 }]);
    expect(corryong.some((n) => n.includes("OpenStreetMap contributors"))).toBe(true);
    expect(corryong.some((n) => n.includes("U.S. Geological Survey"))).toBe(true);
    expect(corryong.some((n) => n.includes("Geoscience Australia"))).toBe(true);
    expect(corryong.some((n) => n.includes("Canada"))).toBe(false);
    const annecy = mapSourceNotices([{ lat: 45.9, lon: 6.1 }]);
    expect(annecy.some((n) => n.includes("EU-DEM"))).toBe(true);
    expect(annecy.some((n) => n.includes("Geoscience Australia"))).toBe(false);
  });
});
