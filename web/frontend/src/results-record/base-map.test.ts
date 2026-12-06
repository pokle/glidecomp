import { afterEach, describe, expect, it, vi } from "vitest";
import { zlibSync } from "fflate";
import { metresPerDegree } from "@glidecomp/engine";
import {
  cachedTerrain,
  loadBaseMap,
  mapSourceNotices,
  placeTownLabels,
  r2BaseMapSource,
  type BaseMapSource,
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
