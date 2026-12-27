/**
 * GET /api/comp/:c/task/:t/igc/:p/kml — a pilot's track as a file for Google
 * Earth. What the file holds is the engine's (tests/track-export.test.ts).
 * Here: who may have it, what it is called, and what a track with nothing to
 * show answers.
 */
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  gzipIgc,
  uploadRequest,
} from "./helpers";

beforeEach(clearCompData);

/** A comp with one task and one pilot, and that pilot's track if given one. */
async function compWithPilot(
  track: Uint8Array | null,
  overrides: Record<string, unknown> = {},
  task: Record<string, unknown> = {}
): Promise<{ compId: string; path: string; shareKey: string | null }> {
  const compId = await createComp(overrides);
  const taskId = await createTask(compId, task);
  const pilot = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Zoë & Download",
    pilot_class: "open",
  });
  const { comp_pilot_id } = (await pilot.json()) as { comp_pilot_id: string };
  const base = `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`;
  if (track) {
    const up = await uploadRequest(base, track, { user: "user-1" });
    expect(up.status).toBe(201);
  }
  const comp = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as {
    share_key: string | null;
  };
  return { compId, path: `${base}/kml`, shareKey: comp.share_key };
}

const get = (path: string) => SELF.fetch(`https://test${path}`);

describe("a track for Google Earth", () => {
  test("is a KML file named for the pilot, the task and the day, with no sign-in", async () => {
    const { path } = await compWithPilot(await flightIgcPayload());
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.google-earth.kml+xml");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^inline; filename="zoe-download-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.kml"$/
    );
    const kml = await res.text();
    expect(kml).toContain("<name>Zoë &amp; Download, ");
    // The payload's four fixes, on the equator at 1000 m.
    expect(kml).toMatch(/<coordinates>0\.\d{6},0\.000000,1000( \S+,1000){3}<\/coordinates>/);
  });

  test("holds the climbs and glides in the comp's time, the task's cylinders, and the comp's waypoints and hazards", async () => {
    const files = JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>;
    const { compId, path } = await compWithPilot(
      await gzipIgc(files["durand_45515_050126.igc"]!),
      { timezone: "Australia/Melbourne" },
      { xctsk: JSON.parse(env.SAMPLE_TASK_XCTSK) }
    );
    const before = await (await get(path)).text();
    expect(before).toMatch(/<Folder><name>Glides<\/name>\s*<Placemark><name>Glide 1: /);
    expect(before).toContain("14:29 AEDT");
    expect(before).toMatch(/<Folder><name>Turnpoints<\/name>\s*<Placemark><name>Takeoff: ELLIOT, /);
    // This comp has neither yet, so the file has no folder for them.
    expect(before).not.toContain("<name>Waypoints</name>");
    expect(before).not.toContain("<name>Hazards and areas of interest</name>");

    const put = await authRequest("PUT", `/api/comp/${compId}/waypoints`, {
      waypoints: [{ code: "CORRYO", name: "Corryong", latitude: -36.19, longitude: 147.9, radius: 400 }],
    });
    expect(put.status).toBe(200);
    await put.body?.cancel();
    const hazards = await authRequest("PUT", `/api/comp/${compId}/area-features`, {
      features: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "f1",
            geometry: { type: "LineString", coordinates: [[147.9, -36.19], [147.91, -36.2]] },
            properties: { name: "66 kV line", layer: "Power lines", colour: "#ff5252" },
          },
        ],
      },
      source: null,
    });
    expect(hazards.status).toBe(200);
    await hazards.body?.cancel();
    const after = await (await get(path)).text();
    expect(after).toMatch(/<Folder><name>Waypoints<\/name>\s*<Placemark><name>CORRYO<\/name>/);
    expect(after).toMatch(
      /<name>Hazards and areas of interest<\/name>\s*<Folder><name>Power lines<\/name>\s*<Placemark><name>66 kV line<\/name>/
    );
  });

  test("a hidden comp's track needs the comp's link, as the IGC does", async () => {
    const { compId, path, shareKey } = await compWithPilot(await flightIgcPayload(), { test: true });
    const anonymous = await get(path);
    expect(anonymous.status).toBe(404);
    await anonymous.body?.cancel();

    const keyed = await get(path.replace(compId, `${compId}_${shareKey}`));
    expect(keyed.status).toBe(200);
    expect(keyed.headers.get("Cache-Control")).toContain("no-store");
    expect(await keyed.text()).toContain("<kml");
  });

  test("404 for a pilot with no track, and for a file with no positions", async () => {
    const none = await get((await compWithPilot(null)).path);
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ error: "Track not found" });

    const empty = await get((await compWithPilot(await gzipIgc("AXCT001Test\r\nHFDTE010126\r\n"))).path);
    expect(empty.status).toBe(404);
    expect(await empty.json()).toEqual({ error: "This track has no positions to show" });
  });

  test("404 for a track of another competition's task", async () => {
    const { path } = await compWithPilot(await flightIgcPayload());
    const otherComp = await createComp();
    const res = await get(path.replace(/^\/api\/comp\/[^/]+/, `/api/comp/${otherComp}`));
    expect(res.status).toBe(404);
    await res.body?.cancel();
  });
});
