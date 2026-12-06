import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { authRequest, clearCompData, createComp, request } from "./helpers";

const PADDOCK = {
  type: "Feature",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [147.9466, -36.2422],
        [147.948, -36.2422],
        [147.948, -36.244],
        [147.9466, -36.2422],
      ],
    ],
  },
  properties: { name: "DO NOT LAND HERE", description: "Horse paddocks", layer: "Horse farm", colour: "#ff5252" },
};
const POWER_LINE = {
  type: "Feature",
  geometry: {
    type: "LineString",
    coordinates: [
      [147.8932, -36.1927],
      [147.91, -36.2],
    ],
  },
  properties: { name: "Power line", layer: "Power lines" },
};
const PUB = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [147.9, -36.19] },
  properties: { name: "The pub" },
};
const SOURCE = {
  kind: "google-my-maps",
  mid: "1EL6-abcDEF_1234567890",
  name: "Hazards & landings",
  layers: ["Horse farm", "Power lines", ""],
};
const body = (features: unknown[], source: unknown = SOURCE) => ({
  features: { type: "FeatureCollection", features },
  source,
});

interface Stored {
  features: { type: string; features: Array<{ id: string; properties: { name: string } }> };
  source: typeof SOURCE | null;
  updated_at: string | null;
}

async function auditLines(): Promise<string[]> {
  const rows = await env.DB.prepare("SELECT description FROM audit_log ORDER BY audit_id").all<{
    description: string;
  }>();
  return rows.results.map((r) => r.description);
}

describe("competition hazards and areas of interest", () => {
  beforeEach(clearCompData);
  afterEach(() => {
    vi.unstubAllGlobals();
    return clearCompData();
  });

  test("a comp with none answers an empty collection", async () => {
    const compId = await createComp();
    const get = await request("GET", `/api/comp/${compId}/area-features`);
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({
      features: { type: "FeatureCollection", features: [] },
      source: null,
      updated_at: null,
    });
  });

  test("admin PUT then public GET round-trips the set, with ids assigned", async () => {
    const compId = await createComp();
    const put = await authRequest("PUT", `/api/comp/${compId}/area-features`, body([PADDOCK, POWER_LINE, PUB]));
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ ok: true, count: 3 });

    const get = await request("GET", `/api/comp/${compId}/area-features`);
    const stored = (await get.json()) as Stored;
    expect(stored.features.features.map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
    expect(stored.features.features[0]).toMatchObject({ ...PADDOCK, id: "f1" });
    expect(stored.source).toEqual(SOURCE);
    expect(stored.updated_at).toBeTruthy();
  });

  test("a save is audited with its source, and bumps no score", async () => {
    const compId = await createComp();
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([PADDOCK]));
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([PADDOCK, PUB], { kind: "file", name: "site.kml", layers: [] }));
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([], null));
    // Removing what is not there writes nothing.
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([], null));
    const lines = (await auditLines()).filter((l) => /hazards/.test(l));
    expect(lines).toEqual([
      'Added hazards and areas of interest (1 feature) from the Google map "Hazards & landings"',
      'Updated the hazards and areas of interest (1 → 2 features) from the file "site.kml"',
      "Removed the hazards and areas of interest (2 features)",
    ]);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM comp_area_features").first<{ n: number }>();
    expect(row?.n).toBe(0);
  });

  test("non-admins cannot PUT, and cannot ask for a Google map", async () => {
    const compId = await createComp(); // owned by user-1
    const put = await request("PUT", `/api/comp/${compId}/area-features`, {
      body: body([PUB]),
      user: "user-2",
    });
    expect(put.status).toBe(403);
    const fetched = await request("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`, {
      user: "user-2",
    });
    expect(fetched.status).toBe(403);
    expect((await request("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`)).status).toBe(401);
  });

  test("refuses shapes that are not shapes", async () => {
    const compId = await createComp();
    const bad = [
      { ...PUB, geometry: { type: "Point", coordinates: [147.9, -136.19] } },
      { ...POWER_LINE, geometry: { type: "LineString", coordinates: [[147.9, -36.19]] } },
      // A ring that does not close.
      { ...PADDOCK, geometry: { type: "Polygon", coordinates: [[[1, 1], [2, 1], [2, 2], [1, 2]]] } },
      { ...PUB, properties: { name: "line\nbreak" } },
      { ...PUB, properties: { name: "Pub", colour: "red" } },
      { ...PUB, geometry: { type: "MultiPoint", coordinates: [[1, 1]] } },
    ];
    for (const feature of bad) {
      const res = await authRequest("PUT", `/api/comp/${compId}/area-features`, body([feature]));
      expect(res.status).toBe(400);
    }
  });

  test("refuses a set with too much outline, and says which input to change", async () => {
    const compId = await createComp();
    // Many short lines: nothing long enough to simplify.
    const lines = Array.from({ length: 300 }, (_, i) => ({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: Array.from({ length: 100 }, (_, j) => [147 + j * 0.001, -36 + i * 0.001 + (j % 2) * 0.0005]),
      },
      properties: { name: `Line ${i}` },
    }));
    const res = await authRequest("PUT", `/api/comp/${compId}/area-features`, body(lines));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: "layers" });
  });

  test("serves the set as KML and as GeoJSON", async () => {
    const compId = await createComp();
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([PADDOCK, POWER_LINE, PUB]));
    const kml = await request("GET", `/api/comp/${compId}/area-features/kml`);
    expect(kml.status).toBe(200);
    expect(kml.headers.get("Content-Type")).toContain("kml");
    const text = await kml.text();
    expect(text).toContain("<Folder><name>Horse farm</name>");
    expect(text).toContain("<name>DO NOT LAND HERE</name>");
    const geojson = await request("GET", `/api/comp/${compId}/area-features/geojson`);
    expect(((await geojson.json()) as { features: unknown[] }).features).toHaveLength(3);
    expect((await request("GET", `/api/comp/${compId}/area-features/openair`)).status).toBe(404);
  });

  test("a hidden comp's set is not found by a stranger", async () => {
    const compId = await createComp({ test: true });
    await authRequest("PUT", `/api/comp/${compId}/area-features`, body([PUB]));
    for (const path of ["area-features", "area-features/kml"]) {
      const res = await request("GET", `/api/comp/${compId}/${path}`, { user: "user-2" });
      expect(res.status).toBe(404);
    }
  });

  describe("removing part of the set", () => {
    const TOWN = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [147.95, -36.2] },
      properties: { name: "Corryong", layer: "Districts" },
    };
    const SHIRE = {
      ...PADDOCK,
      properties: { name: "Towong Shire", layer: "Districts" },
    };
    const seed = async () => {
      const compId = await createComp();
      await authRequest(
        "PUT",
        `/api/comp/${compId}/area-features`,
        body([PADDOCK, POWER_LINE, TOWN, SHIRE, PUB], { ...SOURCE, layers: ["Horse farm", "Power lines", "Districts", ""] })
      );
      return compId;
    };
    const stored = async (compId: string) =>
      (await (await request("GET", `/api/comp/${compId}/area-features`)).json()) as Stored;

    test("one feature goes, the rest keep their ids, and the log names it", async () => {
      const compId = await seed();
      const res = await authRequest("POST", `/api/comp/${compId}/area-features/remove`, { ids: ["f2"] });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, removed: 1 });
      const now = await stored(compId);
      expect(now.features.features.map((f) => f.id)).toEqual(["f1", "f3", "f4", "f5"]);
      // The power line was the only feature on its layer.
      expect(now.source?.layers).toEqual(["Horse farm", "Districts", ""]);
      expect((await auditLines()).at(-1)).toBe(
        'Removed "Power line" (layer "Power lines") from the hazards and areas of interest'
      );
    });

    test("a whole layer goes in one change, and is named as a layer", async () => {
      const compId = await seed();
      const res = await authRequest("POST", `/api/comp/${compId}/area-features/remove`, { ids: ["f3", "f4"] });
      expect(res.status).toBe(200);
      const now = await stored(compId);
      expect(now.features.features.map((f) => f.properties.name)).toEqual([
        "DO NOT LAND HERE",
        "Power line",
        "The pub",
      ]);
      expect(now.source?.layers).toEqual(["Horse farm", "Power lines", ""]);
      expect((await auditLines()).at(-1)).toBe(
        'Removed the layer "Districts" (2 features) from the hazards and areas of interest'
      );
    });

    test("an id that is not there refuses the whole change", async () => {
      const compId = await seed();
      const res = await authRequest("POST", `/api/comp/${compId}/area-features/remove`, { ids: ["f1", "f99"] });
      expect(res.status).toBe(409);
      expect((await stored(compId)).features.features).toHaveLength(5);
    });

    test("removing every feature removes the set", async () => {
      const compId = await seed();
      const res = await authRequest("POST", `/api/comp/${compId}/area-features/remove`, {
        ids: ["f1", "f2", "f3", "f4", "f5"],
      });
      expect(res.status).toBe(200);
      expect(await stored(compId)).toMatchObject({ source: null, updated_at: null });
      const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM comp_area_features").first<{ n: number }>();
      expect(row?.n).toBe(0);
      expect((await auditLines()).at(-1)).toBe(
        'Removed 5 features from the hazards and areas of interest: "DO NOT LAND HERE", "Power line", "Corryong", "Towong Shire", "The pub"'
      );
    });

    test("an organiser can rename one and change its description, and the log says what changed", async () => {
      const compId = await seed();
      const res = await authRequest("PATCH", `/api/comp/${compId}/area-features/f2`, {
        name: "  66 kV power line ",
        description: "Crosses the front face of Mt Elliot",
      });
      expect(res.status).toBe(200);
      const now = await stored(compId);
      expect(now.features.features[1]).toMatchObject({
        id: "f2",
        properties: { name: "66 kV power line", description: "Crosses the front face of Mt Elliot", layer: "Power lines" },
      });
      expect((await auditLines()).at(-1)).toBe(
        'Edited "Power line" in the hazards and areas of interest: changed the name from "Power line" to "66 kV power line"; changed the description from (empty) to "Crosses the front face of Mt Elliot"'
      );
      // An empty description removes it; the same words again log nothing.
      const before = (await auditLines()).length;
      await authRequest("PATCH", `/api/comp/${compId}/area-features/f2`, { name: "66 kV power line", description: "" });
      await authRequest("PATCH", `/api/comp/${compId}/area-features/f2`, { name: "66 kV power line" });
      expect((await stored(compId)).features.features[1]).not.toHaveProperty("properties.description");
      expect((await auditLines()).length).toBe(before + 1);
    });

    test("an edit needs a name, a feature that is there, and an admin", async () => {
      const compId = await seed();
      const blank = await authRequest("PATCH", `/api/comp/${compId}/area-features/f1`, { name: "  " });
      expect(blank.status).toBe(400);
      expect(await blank.json()).toMatchObject({ field: "name" });
      expect((await authRequest("PATCH", `/api/comp/${compId}/area-features/f99`, { name: "X" })).status).toBe(404);
      const other = await request("PATCH", `/api/comp/${compId}/area-features/f1`, {
        body: { name: "X" },
        user: "user-2",
      });
      expect(other.status).toBe(403);
      expect((await stored(compId)).features.features[0].properties.name).toBe("DO NOT LAND HERE");
    });

    test("only an admin may remove", async () => {
      const compId = await seed();
      const other = await request("POST", `/api/comp/${compId}/area-features/remove`, {
        body: { ids: ["f1"] },
        user: "user-2",
      });
      expect(other.status).toBe(403);
      expect((await request("POST", `/api/comp/${compId}/area-features/remove`, { body: { ids: ["f1"] } })).status).toBe(
        401
      );
      const empty = await authRequest("POST", `/api/comp/${compId}/area-features/remove`, { ids: [] });
      expect(empty.status).toBe(400);
      expect((await stored(compId)).features.features).toHaveLength(5);
    });
  });

  describe("the Google map door", () => {
    // The answer is made inside the call: a Response made by the test
    // cannot be read by the request that the Worker is handling.
    const stubGoogle = (answer: () => Response) => {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return answer();
      });
      return calls;
    };

    test("fetches the map's own KML address, built from the id alone", async () => {
      const compId = await createComp();
      const calls = stubGoogle(() => new Response("<kml><Document><name>Map</name></Document></kml>"));
      const res = await authRequest("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<name>Map</name>");
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(`https://www.google.com/maps/d/kml?mid=${SOURCE.mid}&forcekml=1`);
      expect(calls[0].init?.redirect).toBe("manual");
    });

    test("refuses anything that is not a map id, without fetching", async () => {
      const compId = await createComp();
      const calls = stubGoogle(() => new Response("<kml/>"));
      for (const mid of ["", "short", "https://evil.example/", "../../etc/passwd", "a".repeat(101)]) {
        const res = await authRequest(
          "GET",
          `/api/comp/${compId}/area-features/google-map?mid=${encodeURIComponent(mid)}`
        );
        expect(res.status).toBe(400);
      }
      expect(calls).toHaveLength(0);
    });

    test("a map that is not shared is a refusal under the link field, not a page of HTML", async () => {
      const compId = await createComp();
      for (const answer of [
        () => new Response(null, { status: 302, headers: { Location: "https://accounts.google.com/" } }),
        () => new Response("<html>Sign in</html>"),
        () => new Response("nope", { status: 404 }),
      ]) {
        stubGoogle(answer);
        const res = await authRequest("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`);
        expect(res.status).toBe(404);
        expect(await res.json()).toMatchObject({ field: "link" });
      }
    });

    test("a failure to reach Google is not 'no such map'", async () => {
      const compId = await createComp();
      stubGoogle(() => {
        throw new Error("network");
      });
      const dropped = await authRequest("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`);
      expect(dropped.status).toBe(502);
      stubGoogle(() => new Response("busy", { status: 503 }));
      const busy = await authRequest("GET", `/api/comp/${compId}/area-features/google-map?mid=${SOURCE.mid}`);
      expect(busy.status).toBe(502);
    });
  });
});
