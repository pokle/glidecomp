/**
 * A competition's map picture (src/comp-map.ts, docs/comp-map.md): when it is
 * painted, that a page never waits for it, and who may fetch it.
 *
 * The tiles come from a source made here, so nothing reads the network. The
 * WebP encoder is the real one: running it inside workerd is the part that
 * could only fail there.
 */
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import type { BaseMapSource } from "@glidecomp/base-map/tiles";
import type { GroundFrame } from "@glidecomp/base-map/frame";
import { groundOf, mapPainter, mapPictureObject, paintDueMaps, recordTaskReach, sweepCompMaps, type CompMap, type MapPainter } from "../src/comp-map";
import { encodeWebp } from "../src/map-picture-webp";
import { decodeId } from "../src/sqids";
import { authRequest, clearCompData, createComp, createTask, request } from "./helpers";

const bucket = (env as unknown as { BASE_MAP: R2Bucket }).BASE_MAP;

/** No terrain and no OpenStreetMap: flat, empty ground. */
const NOWHERE: BaseMapSource = {
  maxTerrainZoom: 15,
  maxVectorZoom: 11,
  terrain: async () => null,
  vector: async () => null,
} as unknown as BaseMapSource;

const painter = (over: Partial<MapPainter> = {}): MapPainter => ({
  bucket,
  source: NOWHERE,
  build: "test",
  encode: encodeWebp,
  ...over,
});
const paint = (over?: Partial<MapPainter>, limit = 10) => paintDueMaps(env.DB, async () => painter(over), { limit });

const point = (name: string, lat: number, lon: number, type?: string) => ({
  ...(type ? { type } : {}),
  radius: 1000,
  waypoint: { name, lat, lon },
});
const route = (lat: number, lon: number) => ({
  taskType: "CLASSIC",
  version: 1,
  earthModel: "WGS84",
  turnpoints: [point("SSS", lat, lon, "SSS"), point("TP1", lat - 0.1, lon + 0.1), point("GOAL", lat, lon + 0.2, "ESS")],
  sss: { type: "RACE", direction: "EXIT" },
  goal: { type: "CYLINDER" },
});

const mapOf = async (compId: string, admin = false) => {
  const res = admin ? await authRequest("GET", `/api/comp/${compId}`) : await request("GET", `/api/comp/${compId}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { map: CompMap | null }).map;
};
const queued = async () =>
  (await env.DB.prepare("SELECT comp_id, marked, not_before, tries FROM comp_map_dirty ORDER BY comp_id").all<{
    comp_id: number;
    marked: number;
    not_before: number;
    tries: number;
  }>()).results;
const rowId = (id: string) => decodeId(env.SQIDS_ALPHABET, id)!;

beforeEach(async () => {
  await clearCompData();
  for (const o of (await bucket.list()).objects) await bucket.delete(o.key);
});

describe("painting", () => {
  test("a route queues its competition, and the picture is served once painted", async () => {
    const compId = await createComp();
    expect(await queued()).toEqual([]);
    await createTask(compId, { xctsk: route(-36.2, 147.9) });
    expect((await queued()).map((q) => q.comp_id)).toEqual([rowId(compId)]);
    expect(await mapOf(compId)).toBeNull();

    expect(await paint()).toBe(1);
    expect(await queued()).toEqual([]);
    const map = (await mapOf(compId))!;
    expect(map.frame.lat0).toBeCloseTo(-36.25, 1);
    expect(map.frame.lon0).toBeCloseTo(148, 1);
    expect(map.towns).toEqual([]);

    const sizes: Record<string, [number, number]> = {};
    for (const size of ["large", "small"]) {
      const res = await SELF.fetch(`https://test/api/comp/${compId}/map/${map.picture}-${size}.webp`);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/webp");
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
      const bytes = new Uint8Array(await res.arrayBuffer());
      const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
      expect([ascii(0), ascii(8)]).toEqual(["RIFF", "WEBP"]);
      // The size, from the lossy bitstream's header.
      expect(ascii(12)).toBe("VP8 ");
      const at = (i: number) => (bytes[i] | (bytes[i + 1] << 8)) & 0x3fff;
      sizes[size] = [at(26), at(28)];
    }
    expect(sizes.large).toEqual([map.frame.width, map.frame.height]);
    expect(sizes.small).toEqual([map.frame.width / 2, map.frame.height / 2]);
  });

  test("a small move keeps the picture, a far one paints another", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: route(-36.2, 147.9) });
    await paint();
    const first = (await mapOf(compId))!;

    const move = (lat: number) => authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, { xctsk: route(lat, 147.9) });
    expect((await move(-36.2001)).status).toBe(200);
    expect(await queued()).toHaveLength(1);
    expect(await paint()).toBe(0);
    expect(await queued()).toEqual([]);
    expect((await mapOf(compId))!.picture).toBe(first.picture);

    expect((await move(-35)).status).toBe(200);
    expect(await paint()).toBe(1);
    const second = (await mapOf(compId))!;
    expect(second.picture).not.toBe(first.picture);
    // Only the comp's own current picture is served.
    expect((await request("GET", `/api/comp/${compId}/map/${first.picture}-large.webp`)).status).toBe(404);
  });

  test("a failure is tried again later, not at once, and loses nothing", async () => {
    const compId = await createComp();
    await createTask(compId, { xctsk: route(-36.2, 147.9) });
    const broken = { encode: () => Promise.reject(new Error("no memory")) };
    expect(await paint(broken)).toBe(0);
    const [job] = await queued();
    expect(job.tries).toBe(1);
    expect(job.not_before).toBeGreaterThan(Date.now() / 1000 + 60);
    // Not due, so the next painter passes over it.
    expect(await paint()).toBe(0);
    await env.DB.prepare("UPDATE comp_map_dirty SET not_before = 0").run();
    expect(await paint()).toBe(1);
  });

  test("a change made while painting is painted next", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: route(-36.2, 147.9) });
    let changed = false;
    await paint(
      {
        encode: async (pixels) => {
          if (!changed) {
            changed = true;
            await env.DB.prepare("UPDATE task SET xctsk = ? WHERE task_id = ?")
              .bind(JSON.stringify(route(-35, 147.9)), rowId(taskId))
              .run();
          }
          return encodeWebp(pixels);
        },
      },
      1
    );
    expect(await queued()).toEqual([expect.objectContaining({ not_before: 0, tries: 0 })]);
    expect(await paint()).toBe(1);
    expect((await mapOf(compId))!.frame.lat0).toBeCloseTo(-35.05, 1);
  });

  test("nothing is taken where there are no tiles to paint from", async () => {
    const compId = await createComp();
    await createTask(compId, { xctsk: route(-36.2, 147.9) });
    expect(await mapPainter(env as never)).toBeNull();
    expect(await paintDueMaps(env.DB, async () => null, { limit: 5 })).toBe(0);
    expect(await queued()).toEqual([expect.objectContaining({ tries: 0, not_before: 0 })]);
    expect(await mapOf(compId)).toBeNull();
  });
});

describe("who may see it", () => {
  test("a hidden comp's picture is for its admins and its share link", async () => {
    const compId = await createComp({ test: true });
    await createTask(compId, { xctsk: route(-36.2, 147.9) });
    await paint();
    const map = (await mapOf(compId, true))!;
    const path = (id: string) => `/api/comp/${id}/map/${map.picture}-small.webp`;
    expect((await request("GET", path(compId))).status).toBe(404);

    const admin = await authRequest("GET", path(compId));
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Cache-Control")).toMatch(/^private/);
    await admin.arrayBuffer();

    const { share_key } = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as { share_key: string };
    const linked = await request("GET", path(`${compId}_${share_key}`));
    expect(linked.status).toBe(200);
    expect(linked.headers.get("Cache-Control")).toBe("private, no-store");
    await linked.arrayBuffer();

    // Nor through another competition that can be seen.
    const open = await createComp({ name: "Open comp" });
    expect((await request("GET", path(open))).status).toBe(404);
  });
});

describe("the ground", () => {
  const none = { south: null, west: null, north: null, east: null };

  test("is the routes and the flights, and the waypoints only without a route", () => {
    const task = { xctsk: JSON.stringify(route(-36.2, 147.9)), ...none };
    const far = [{ lat: -34, lon: 146 }];
    const routes = groundOf([task], far, false)!;
    expect(routes.north).toBeLessThan(-36);
    expect(groundOf([{ xctsk: null, ...none }], far, false)).toEqual({ south: -34, north: -34, west: 146, east: 146 });
    expect(groundOf([task], far, true)!.north).toBe(-34);
    const flown = groundOf([{ ...task, south: -37, west: 147, north: -36, east: 149 }], far, false)!;
    expect([flown.south, flown.east]).toEqual([-37, 149]);
    expect(groundOf([], [], false)).toBeNull();
  });

  test("leaves out a place typed wrongly on the other side of the world", () => {
    const xctsk = route(-36.2, 147.9);
    xctsk.turnpoints[1].waypoint.lat = 36.2;
    const ground = groundOf([{ xctsk: JSON.stringify(xctsk), ...none }], [], false)!;
    expect(ground.north).toBeLessThan(-36);
  });

  test("flights that went off the picture queue it, and ones that did not leave it", async () => {
    const compId = await createComp();
    const taskId = await createTask(compId, { xctsk: route(-36.2, 147.9) });
    await paint();
    await recordTaskReach(env.DB, rowId(compId), rowId(taskId), [{ lat: -36.25, lon: 148 }]);
    expect(await queued()).toEqual([]);
    await recordTaskReach(env.DB, rowId(compId), rowId(taskId), [
      { lat: -36.25, lon: 148 },
      { lat: -35.2, lon: 148.4 },
    ]);
    expect(await queued()).toHaveLength(1);
    expect(await paint()).toBe(1);
    const frame = (await mapOf(compId))!.frame as GroundFrame;
    expect(frame.lat0).toBeGreaterThan(-36);
  });
});

test("the nightly sweep queues an older painter's pictures and deletes the unused files", async () => {
  const compId = await createComp();
  await createTask(compId, { xctsk: route(-36.2, 147.9) });
  await paint();
  const { picture } = (await mapOf(compId))!;
  await env.DB.prepare("UPDATE comp_map SET rev = 0").run();
  // A file written a moment ago is left: its row may be on the way.
  await bucket.put(mapPictureObject("0123456789abcdef", "large"), "x");
  expect(await sweepCompMaps(env.DB, bucket)).toEqual({ queued: 1, deleted: 0 });
  expect(await queued()).toHaveLength(1);

  const old = {
    list: async (o: R2ListOptions) => {
      const page = await bucket.list(o);
      return { ...page, objects: page.objects.map((x) => ({ key: x.key, uploaded: new Date(0) })) };
    },
    delete: (keys: string[]) => bucket.delete(keys),
  } as unknown as R2Bucket;
  expect(await sweepCompMaps(env.DB, old)).toEqual({ queued: 0, deleted: 1 });
  expect((await bucket.list()).objects.map((o) => o.key).sort()).toEqual([
    mapPictureObject(picture, "large"),
    mapPictureObject(picture, "small"),
  ]);
});
