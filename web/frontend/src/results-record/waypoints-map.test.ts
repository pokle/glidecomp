// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { PDFDict, PDFDocument, PDFHexString, PDFName, rgb } from "pdf-lib";
import type { AreaFeatureCollection, WaypointFileRecord } from "@glidecomp/engine";
import { AREA_FEATURE_DEFAULT_COLOUR, areaFeatureColour } from "./area-features-pdf";
import { overlaps, type Box } from "../react/comp/label-geometry";
import type { BaseMapSource, PlacedTown } from "./base-map";
import { fixture, openDistanceFixture, ORIGIN, readFonts } from "./test-fixture";
import {
  AREA_FEATURES_LINE,
  buildWaypointsMap,
  forThisReader,
  layoutWaypointsMap,
  placeWaypointLabels,
  serveWaypointsMap,
  SUBMIT_LINE,
  WAYPOINTS_MAP_PATTERN,
  type WaypointsMapDrawing,
} from "./waypoints-map";

const NOW = new Date("2020-12-21T01:02:03Z");
const KEY = "7hq2m9xk4rwd";

afterEach(() => vi.restoreAllMocks());

const wp = (code: string, latitude: number, longitude: number, name = code): WaypointFileRecord => ({
  code,
  name,
  latitude,
  longitude,
  radius: 400,
});

/** Big Chip's landmarks: a real spread of 42 places round a take-off. */
const landmarks = () => openDistanceFixture().waypoints!;

/** Panels as the real page sizes them, roughly: a title at the top left, a
 * QR at the bottom right. */
const panels = (width: number, height: number) => ({
  title: { x0: 20, y0: 20, x1: 300, y1: 120 },
  bottom: [{ x0: width - 120, y0: height - 140, x1: width - 20, y1: height - 20 }],
});

const inside = (p: { x: number; y: number }, b: Box) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

describe("layoutWaypointsMap", () => {
  test("every waypoint is on the page and under no panel", () => {
    const layout = layoutWaypointsMap(landmarks(), panels)!;
    expect(layout.points).toHaveLength(landmarks().length);
    for (const p of layout.points) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.y).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(layout.width);
      expect(p.y).toBeLessThan(layout.height);
      for (const b of layout.panels) expect(inside(p, b)).toBe(false);
    }
  });

  test("puts each cross where the base map's plane puts that place", () => {
    const layout = layoutWaypointsMap(landmarks(), panels)!;
    const { frame } = layout;
    landmarks().forEach((w, i) => {
      // The base map's own inverse (base-map.ts planeOf), by hand.
      const mPerDegLat = 111132.92 - 559.82 * Math.cos((2 * frame.lat0 * Math.PI) / 180);
      const lat = frame.lat0 + ((frame.centre.y - layout.points[i].y) * frame.metresPerUnit) / mPerDegLat;
      expect(lat).toBeCloseTo(w.latitude, 2);
    });
  });

  test("a spread taller than wide prints portrait, a wider one landscape", () => {
    const tall = [wp("N", -35, 147), wp("S", -36.5, 147.05)];
    const wide = [wp("W", -35, 146), wp("E", -35.05, 148)];
    expect(layoutWaypointsMap(tall, panels)!.orientation).toBe("portrait");
    expect(layoutWaypointsMap(wide, panels)!.orientation).toBe("landscape");
  });

  test("one waypoint still gets a map round it, not a point", () => {
    const layout = layoutWaypointsMap([wp("ONE", -36.2, 147.9)], panels)!;
    // At least the minimum span (8 km) across the room the panels leave.
    expect(layout.frame.metresPerUnit).toBeGreaterThan(8);
    expect(layout.frame.metresPerUnit).toBeLessThan(30);
  });

  test("nothing to draw without a waypoint that has coordinates", () => {
    expect(layoutWaypointsMap([], panels)).toBeNull();
    expect(layoutWaypointsMap([wp("BAD", Number.NaN, 147)], panels)).toBeNull();
  });
});

describe("placeWaypointLabels", () => {
  const measure = (t: string) => t.length * 4;
  const town = (name: string, x: number, y: number): PlacedTown => ({
    name,
    at: { x, y },
    population: 1000,
    label: { text: name, x: x + 3, y: y + 2, anchor: "start" },
    box: { x0: x + 3, y0: y - 4, x1: x + 3 + measure(name), y1: y + 2 },
  });

  test("a waypoint within 1.5 km of a named town is that town: no second name", () => {
    // 100 m a point: the first waypoint is 1 km from the town, the second 3 km.
    const labels = placeWaypointLabels(
      [
        { x: 210, y: 200 },
        { x: 230, y: 300 },
      ],
      ["Corryong", "Mt Elliot"],
      { width: 600, height: 600, measure, avoid: [], towns: [town("Corryong", 200, 200)], metresPerUnit: 100 }
    );
    expect(labels.map((l) => l.text)).toEqual(["Mt Elliot"]);
  });

  test("a waypoint's name gives way to a town's, a panel, and another name", () => {
    const towns = [town("Towong", 105, 100)];
    const avoid = [{ x0: 0, y0: 0, x1: 600, y1: 80 }];
    const points = [
      { x: 100, y: 100 },
      { x: 100, y: 112 },
      { x: 300, y: 300 },
    ];
    const labels = placeWaypointLabels(points, ["Cliff", "Ridge", "Far"], {
      width: 600,
      height: 600,
      measure,
      avoid,
      towns,
      metresPerUnit: 10_000, // towns too far, in metres, to BE these waypoints
    });
    const boxes = labels.map((l) => l.box);
    for (const b of boxes) {
      for (const t of towns) expect(overlaps(b, t.box)).toBe(false);
      for (const a of avoid) expect(overlaps(b, a)).toBe(false);
    }
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j])).toBe(false);
    expect(labels.map((l) => l.text)).toContain("Far");
  });
});

describe("buildWaypointsMap", () => {
  const data = (overrides: Partial<ReturnType<typeof fixture>["comp"]> = {}) => ({
    comp: { ...fixture().comp, ...overrides },
    waypoints: landmarks(),
  });

  async function build(
    d: ReturnType<typeof data> & { areaFeatures?: AreaFeatureCollection },
    baseMap?: BaseMapSource
  ) {
    let drawing: WaypointsMapDrawing | null = null;
    const bytes = await buildWaypointsMap(d, {
      origin: ORIGIN,
      fonts: readFonts(),
      generatedAt: NOW,
      baseMap,
      onDrawn: (x) => (drawing = x),
    });
    return { bytes: bytes!, drawing: drawing! };
  }

  test("one A4 page, titled with the competition's name", async () => {
    const { bytes, drawing } = await build(data());
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect([Math.round(Math.min(width, height)), Math.round(Math.max(width, height))]).toEqual([595, 842]);
    expect(doc.getTitle()).toContain("Unungra Cup 2020");
    expect(drawing.printed[0]).toBe("Unungra Cup 2020");
  });

  test("prints the notes for every pilot, then how to submit a tracklog", async () => {
    const { drawing } = await build(data({ organiser_notes: "Briefing 9:30 at the launch shelter.\nRetrieve from the pub." }));
    const text = drawing.printed.join("\n");
    expect(text).toContain("Briefing 9:30 at the launch shelter.");
    expect(text).toContain("Retrieve from the pub.");
    expect(text.indexOf("Retrieve")).toBeLessThan(text.indexOf("Submit your tracklog"));
    // Wrapped, but every word of the approved line, in order.
    expect(drawing.printed.join(" ").replace(/\s+/g, " ")).toContain(SUBMIT_LINE);
  });

  test("no notes, no notes block", async () => {
    const { drawing } = await build(data({ organiser_notes: "" }));
    expect(drawing.printed[1]).toMatch(/^Waypoints · 42 waypoints · as published on 21 Dec 2020$/);
    expect(drawing.printed[2]).toMatch(/^Submit your tracklog/);
  });

  test("the QR downloads the SeeYou file", async () => {
    const { drawing } = await build(data());
    expect(drawing.qrUrl).toBe(`${ORIGIN}/api/comp/c1/waypoints/seeyou-cup`);
  });

  test("asks the base map for tile addresses only, and credits it", async () => {
    const asked: string[] = [];
    const source: BaseMapSource = {
      maxTerrainZoom: 15,
      maxVectorZoom: 12,
      terrain: async (z, x, y) => (asked.push(`${z}/${x}/${y}`), null),
      vector: async (z, x, y) => (asked.push(`${z}/${x}/${y}`), null),
    };
    const { drawing } = await build(data(), source);
    expect(asked.length).toBeGreaterThan(0);
    for (const a of asked) expect(a).toMatch(/^\d+\/\d+\/\d+$/);
    const text = drawing.printed.join(" ");
    expect(text).toContain("OpenStreetMap contributors");
    expect(text).toContain("Geoscience Australia");
    expect(drawing.panels).toHaveLength(3);
  });

  test("a base map that fails leaves a white map, not a failed file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: BaseMapSource = {
      maxTerrainZoom: 15,
      maxVectorZoom: 12,
      terrain: async () => {
        throw new Error("down");
      },
      vector: async () => null,
    };
    const { bytes, drawing } = await build(data(), broken);
    expect(bytes.length).toBeGreaterThan(0);
    // No credit for a map that was not drawn.
    expect(drawing.panels).toHaveLength(2);
  });

  describe("hazards and areas of interest", () => {
    // Round the first two landmarks, so they are on the page whatever it is.
    const [a, b] = landmarks();
    const feature = (
      id: string,
      name: string,
      geometry: AreaFeatureCollection["features"][number]["geometry"],
      colour?: string
    ): AreaFeatureCollection["features"][number] => ({
      type: "Feature",
      id,
      geometry,
      properties: { name, ...(colour ? { colour } : {}) },
    });
    const hazards = (): AreaFeatureCollection => ({
      type: "FeatureCollection",
      features: [
        feature("f1", "Pub", { type: "Point", coordinates: [a.longitude, a.latitude] }, "#0288d1"),
        feature("f2", "Powerline", {
          type: "LineString",
          coordinates: [
            [a.longitude, a.latitude],
            [b.longitude, b.latitude],
          ],
        }),
        feature("f3", "No landing", {
          type: "Polygon",
          coordinates: [
            [
              [b.longitude, b.latitude],
              [b.longitude + 0.01, b.latitude],
              [b.longitude + 0.01, b.latitude + 0.01],
              [b.longitude, b.latitude],
            ],
          ],
        }),
        // Another continent: no part of it is on this page.
        feature("f4", "Far away", { type: "Point", coordinates: [a.longitude + 60, a.latitude] }),
      ],
    });

    test("each is drawn where the map puts that place, and one off the page is left out", async () => {
      const { drawing } = await build({ ...data(), areaFeatures: hazards() });
      expect(drawing.areaFeatures.map((f) => f.feature.id)).toEqual(["f1", "f2", "f3"]);
      expect(drawing.areaFeatures.map((f) => f.shape)).toEqual(["point", "line", "area"]);
      // The pub is at the first landmark, and the powerline runs from it to the second.
      const [pub, line] = drawing.areaFeatures;
      expect(pub.paths[0][0].x).toBeCloseTo(drawing.points[0].x, 3);
      expect(pub.paths[0][0].y).toBeCloseTo(drawing.points[0].y, 3);
      expect(line.paths[0][1].x).toBeCloseTo(drawing.points[1].x, 3);
      expect(line.paths[0][1].y).toBeCloseTo(drawing.points[1].y, 3);
    });

    test("they are named, the names clear of the waypoints' names, and the panel says what the colour is", async () => {
      const { drawing } = await build({ ...data(), areaFeatures: hazards() });
      const named = drawing.areaLabels.map((l) => l.text).sort();
      expect(named).toEqual(["No landing", "Powerline", "Pub"]);
      for (const h of drawing.areaLabels) {
        for (const l of drawing.labels) expect(overlaps(h.box, l.box, 0)).toBe(false);
        for (const p of drawing.panels) expect(overlaps(h.box, p, 0)).toBe(false);
      }
      expect(drawing.printed).toContain(AREA_FEATURES_LINE);
    });

    test("a layer the reader hid on the waypoints page is not printed", async () => {
      const layered = hazards();
      layered.features[0].properties.layer = "Pubs";
      layered.features[1].properties.layer = "Districts";
      layered.features[2].properties.layer = "Districts";
      const mine = forThisReader({ ...data(), areaFeatures: layered }, "unungra-cup-2020-c1", ["Districts"]);
      const { drawing } = await build(mine);
      expect(drawing.areaFeatures.map((f) => f.feature.id)).toEqual(["f1"]);
      // Every layer hidden: no colour key either.
      const none = forThisReader({ ...data(), areaFeatures: layered }, "unungra-cup-2020-c1", ["Districts", "Pubs", ""]);
      expect((await build(none)).drawing.printed).not.toContain(AREA_FEATURES_LINE);
    });

    test("a competition with none prints as it always did", async () => {
      const { drawing } = await build(data());
      expect(drawing.areaFeatures).toEqual([]);
      expect(drawing.areaLabels).toEqual([]);
      expect(drawing.printed).not.toContain(AREA_FEATURES_LINE);
    });

    test("a colour the author gave is the colour drawn; without one, the default", () => {
      expect(areaFeatureColour("#ff0000")).toEqual(rgb(1, 0, 0));
      expect(areaFeatureColour(undefined)).toEqual(areaFeatureColour(AREA_FEATURE_DEFAULT_COLOUR));
      expect(areaFeatureColour("red; drop table")).toEqual(areaFeatureColour(AREA_FEATURE_DEFAULT_COLOUR));
    });
  });
});

describe("serveWaypointsMap", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  function fakeApi(comp: ReturnType<typeof fixture>["comp"], waypoints: WaypointFileRecord[], prefix = "/api/comp/c1") {
    const calls: string[] = [];
    const fetch = async (path: string) => {
      calls.push(path);
      if (path === prefix) return json(comp);
      if (path === `${prefix}/waypoints`) return json({ waypoints, updated_at: null });
      if (path === `${prefix}/area-features`) {
        return json({ features: { type: "FeatureCollection", features: [] }, source: null, updated_at: null });
      }
      return json({ error: "Not found" }, 404);
    };
    return { fetch, calls };
  }
  const serve = (api: { fetch: (p: string) => Promise<Response> }, segment = "unungra-cup-2020-c1") =>
    serveWaypointsMap({ fetch: api.fetch, segment, origin: ORIGIN, loadFonts: async () => readFonts(), now: NOW });

  test("serves a dated PDF that no cache keeps", async () => {
    const res = await serve(fakeApi(fixture().comp, landmarks()));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="unungra-cup-2020-waypoints-2020-12-21.pdf"'
    );
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  test("the headers come back before the PDF is built, and the file follows", async () => {
    let fontsAsked = 0;
    let giveFonts!: () => void;
    const fontsReady = new Promise<void>((r) => (giveFonts = r));
    const res = await serveWaypointsMap({
      fetch: fakeApi(fixture().comp, landmarks()).fetch,
      segment: "unungra-cup-2020-c1",
      origin: ORIGIN,
      loadFonts: async () => {
        fontsAsked++;
        await fontsReady;
        return readFonts();
      },
      now: NOW,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("attachment;");
    // Nothing is built until the body is read.
    expect(fontsAsked).toBe(0);
    const bytes = res.arrayBuffer();
    giveFonts();
    expect(new TextDecoder().decode((await bytes).slice(0, 5))).toBe("%PDF-");
    expect(fontsAsked).toBe(1);
  });

  test("a build that fails after the headers have gone breaks the download", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await serveWaypointsMap({
      fetch: fakeApi(fixture().comp, landmarks()).fetch,
      segment: "unungra-cup-2020-c1",
      origin: ORIGIN,
      loadFonts: async () => {
        throw new Error("fonts gone");
      },
      now: NOW,
    });
    expect(res.status).toBe(200);
    // Errored, never closed with partial bytes as if it were the whole file.
    await expect(res.arrayBuffer()).rejects.toThrow("fonts gone");
  });

  test("the URL pattern is the waypoints page's, with .pdf", () => {
    expect("/comp/unungra-cup-2020-c1/waypoints.pdf".match(WAYPOINTS_MAP_PATTERN)?.[1]).toBe("unungra-cup-2020-c1");
    expect("/comp/x-c1/waypoints/map".match(WAYPOINTS_MAP_PATTERN)).toBeNull();
  });

  test("a comp this visitor cannot see is not found", async () => {
    const res = await serve({ fetch: async () => json({ error: "Not found" }, 404) });
    expect(res.status).toBe(404);
  });

  test("hazards that did not load fail the file: a map must not say there are none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi(fixture().comp, landmarks());
    const fetch = async (path: string) =>
      path.endsWith("/area-features") ? json({ error: "boom" }, 500) : api.fetch(path);
    vi.useFakeTimers();
    try {
      const pending = serve({ fetch });
      await vi.runAllTimersAsync();
      expect((await pending).status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a comp with no waypoints has no map", async () => {
    const res = await serve(fakeApi(fixture().comp, []));
    expect(res.status).toBe(404);
    expect(await res.text()).toMatch(/no waypoints/);
  });

  test("a hidden comp's QR carries the reader's share key, and no log line does", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(args.join(" ")));
    const comp = { ...fixture().comp, comp_id: "vzuq", test: true, share_key: KEY };
    const api = fakeApi(comp, landmarks(), `/api/comp/vzuq_${KEY}`);
    const res = await serve(api, `unungra-cup-2020-vzuq_${KEY}`);
    expect(res.status).toBe(200);
    // The QR's URL is in the PDF as a link annotation beside the code.
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    const annots = doc.getPage(0).node.Annots()!;
    expect(annots.size()).toBe(1);
    const action = annots.lookup(0, PDFDict).lookup(PDFName.of("A"), PDFDict);
    const uri = (action.lookup(PDFName.of("URI")) as PDFHexString).decodeText();
    expect(uri).toBe(`${ORIGIN}/api/comp/vzuq_${KEY}/waypoints/seeyou-cup`);

    // And when the API fails, the error names the comp without its key.
    const failing = { fetch: async () => json({ error: "boom" }, 500) };
    vi.useFakeTimers();
    try {
      const pending = serve(failing, `unungra-cup-2020-vzuq_${KEY}`);
      await vi.runAllTimersAsync();
      expect((await pending).status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
    expect(errors.join("\n")).not.toContain(KEY);
  });
});
