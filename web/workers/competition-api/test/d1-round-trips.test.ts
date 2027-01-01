/**
 * How many D1 round trips each public read route makes.
 *
 * Every query is a round trip to the D1 primary in Oceania. From a US data
 * centre one costs about 0.25 s, so a route's latency is roughly its round
 * trips times that (docs/2026-12-10-api-efficiency-review.md §2.1). The read
 * routes send the visibility gate and their other reads in one `db.batch()`
 * (`readVisibleComp` in src/comp-visibility.ts); these counts hold them to it.
 *
 * A count going UP is a latency regression for every reader outside Oceania.
 * If a route genuinely needs another dependent read, change the number here
 * on purpose and say why in the PR.
 */
import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  countD1RoundTrips,
  createComp,
  createTask,
  flightIgcPayload,
  request,
  uploadRequest,
} from "./helpers";

/** A straight west→east race along the equator, where flightIgcPayload flies. */
const TASK_XCTSK = {
  taskType: "CLASSIC",
  version: 1,
  earthModel: "WGS84",
  turnpoints: [
    { type: "SSS", radius: 1000, waypoint: { name: "SSS", lat: 0, lon: 0.0 } },
    { radius: 400, waypoint: { name: "TP1", lat: 0, lon: 0.1 } },
    { type: "ESS", radius: 400, waypoint: { name: "GOAL", lat: 0, lon: 0.2 } },
  ],
  sss: { type: "RACE", direction: "EXIT" },
  goal: { type: "CYLINDER" },
};

/** The round trips one request makes, with its status. */
async function trips(
  path: string,
  options: { user?: string | null } = {}
): Promise<{ status: number; roundTrips: number; log: string[]; etag: string | null }> {
  const { result, roundTrips, log } = await countD1RoundTrips(async () => {
    const res = await request("GET", path, { user: options.user });
    await res.arrayBuffer();
    return res;
  });
  return { status: result.status, roundTrips, log, etag: result.headers.get("ETag") };
}

async function registerPilot(compId: string, name: string): Promise<string> {
  const res = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: name,
    pilot_class: "open",
  });
  return ((await res.json()) as { comp_pilot_id: string }).comp_pilot_id;
}

/** A public comp with two tasks (one routed), a pilot and a track. */
async function populatedComp() {
  const compId = await createComp();
  const routed = await createTask(compId, { xctsk: TASK_XCTSK });
  const unrouted = await createTask(compId, { name: "Day 2" });
  const pilot = await registerPilot(compId, "Alice Lander");
  const up = await uploadRequest(
    `/api/comp/${compId}/task/${routed}/igc/${pilot}`,
    await flightIgcPayload(),
    { user: "user-1" }
  );
  expect(up.status).toBe(201);
  // The upload re-scores the task in the background; let it finish, or its
  // queries land in the next request's count.
  await settle(`/api/comp/${compId}/task/${routed}/score`);
  return { compId, routed, unrouted, pilot };
}

/** Poll a stale-first route until it serves a fresh body, so the next read
 * schedules no background work that the counter would see. */
async function settle(path: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const res = await request("GET", path);
    const body = (await res.json()) as { stale?: boolean };
    if (res.status === 200 && body.stale === false) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${path} still stale after polling`);
}

beforeEach(async () => {
  await clearCompData();
});

describe("GET /api/comp/:comp_id", () => {
  test("one round trip, anonymous or signed in", async () => {
    const { compId } = await populatedComp();
    for (const user of [null, "user-2", "user-1"]) {
      const r = await trips(`/api/comp/${compId}`, { user });
      expect(r.status).toBe(200);
      expect(r.roundTrips, r.log.join("\n")).toBe(1);
    }
  });

  test("a hidden comp: one round trip for its admin, a key holder and a refusal", async () => {
    const compId = await createComp({ name: "Draft Cup", test: true });
    const admin = await trips(`/api/comp/${compId}`, { user: "user-1" });
    expect(admin.status).toBe(200);
    expect(admin.roundTrips, admin.log.join("\n")).toBe(1);

    const { share_key } = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as {
      share_key: string;
    };
    const keyed = await trips(`/api/comp/${compId}_${share_key}`);
    expect(keyed.status).toBe(200);
    expect(keyed.roundTrips).toBe(1);

    const refused = await trips(`/api/comp/${compId}`, { user: "user-2" });
    expect(refused.status).toBe(404);
    expect(refused.roundTrips).toBe(1);
  });
});

describe("task routes", () => {
  test("GET task: one round trip", async () => {
    const { compId, routed } = await populatedComp();
    const r = await trips(`/api/comp/${compId}/task/${routed}`);
    expect(r.status).toBe(200);
    expect(r.roundTrips, r.log.join("\n")).toBe(1);
  });

  test("GET task score: one round trip for a stored score, and for its 304", async () => {
    const { compId, routed } = await populatedComp();
    const path = `/api/comp/${compId}/task/${routed}/score`;
    await settle(path);
    const r = await trips(path);
    expect(r.status).toBe(200);
    expect(r.roundTrips, r.log.join("\n")).toBe(1);

    // The freshness poll's revalidation: answered 304 from the same reads.
    const revalidated = await countD1RoundTrips(() =>
      SELF.fetch(`https://test${path}`, { headers: { "If-None-Match": r.etag! } })
    );
    expect(revalidated.result.status).toBe(304);
    expect(revalidated.roundTrips).toBe(1);
  });

  test("GET task score: an unrouted task is refused in one round trip", async () => {
    const { compId, unrouted } = await populatedComp();
    const r = await trips(`/api/comp/${compId}/task/${unrouted}/score`);
    expect(r.status).toBe(422);
    expect(r.roundTrips).toBe(1);
  });

  test("GET task analysis: an unrouted task is refused in one round trip", async () => {
    const { compId, unrouted } = await populatedComp();
    const r = await trips(`/api/comp/${compId}/task/${unrouted}/analysis`);
    expect(r.status).toBe(422);
    expect(r.roundTrips).toBe(1);
  });

  test("GET task analysis thermals and climbs: an unrouted task is refused in one round trip", async () => {
    const { compId, unrouted } = await populatedComp();
    for (const part of ["thermals", "climbs"]) {
      const r = await trips(`/api/comp/${compId}/task/${unrouted}/analysis/${part}`);
      expect(r.status).toBe(422);
      expect(r.roundTrips).toBe(1);
    }
  });

  test("3dvis and diagram-tracks gate in one round trip", async () => {
    const { compId, unrouted } = await populatedComp();
    const elsewhere = await createTask(await createComp());
    for (const kind of ["3dvis", "diagram-tracks"]) {
      const r = await trips(`/api/comp/${compId}/task/${elsewhere}/${kind}`);
      expect(r.status).toBe(404);
      expect(r.roundTrips).toBe(1);
    }
    // The thinned tracks are written from the take-off, which a route names.
    const r = await trips(`/api/comp/${compId}/task/${unrouted}/diagram-tracks`);
    expect(r.status).toBe(422);
    expect(r.roundTrips).toBe(1);
  });
});

describe("GET /api/comp/:comp_id/scores", () => {
  test("one round trip once every task's score is stored", async () => {
    const { compId, routed } = await populatedComp();
    await settle(`/api/comp/${compId}/task/${routed}/score`);
    await settle(`/api/comp/${compId}/scores`);
    const r = await trips(`/api/comp/${compId}/scores`);
    expect(r.status).toBe(200);
    expect(r.roundTrips, r.log.join("\n")).toBe(1);
  });
});

describe("GET /api/comp/:comp_id/analysis", () => {
  test("one round trip for a comp with nothing to analyse", async () => {
    const compId = await createComp();
    await createTask(compId);
    const r = await trips(`/api/comp/${compId}/analysis`);
    expect(r.status).toBe(200);
    expect(r.roundTrips, r.log.join("\n")).toBe(1);
  });
});

describe("GET …/pilot/:comp_pilot_id/analysis", () => {
  test("one round trip once the pilot's analysis is stored, and the same body", async () => {
    const { compId, routed, pilot } = await populatedComp();
    const path = `/api/comp/${compId}/task/${routed}/pilot/${pilot}/analysis`;

    const first = await request("GET", path);
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const stored = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM track_analysis WHERE variant = 'pilot-detail'"
    ).first<{ n: number }>();
    expect(stored!.n).toBe(1);

    const { result, roundTrips, log } = await countD1RoundTrips(async () => {
      const res = await request("GET", path);
      return { status: res.status, body: await res.json() };
    });
    expect(result.status).toBe(200);
    expect(result.body).toEqual(firstBody);
    expect(roundTrips, log.join("\n")).toBe(1);
  });

  test("a stored analysis made for another route is not served", async () => {
    const { compId, routed, pilot } = await populatedComp();
    const path = `/api/comp/${compId}/task/${routed}/pilot/${pilot}/analysis`;
    const first = await (await request("GET", path)).json();

    // A geometry hash no route produces, over a payload no compute produces:
    // serving it would show the bogus payload.
    await env.DB.prepare(
      `UPDATE track_analysis SET geom_hash = 'stale', payload_json = '{"turnpoint_result":null}'
       WHERE variant = 'pilot-detail'`
    ).run();
    const res = await request("GET", path);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(first);
  });

  test("an unknown pilot is refused in one round trip", async () => {
    const { compId, routed } = await populatedComp();
    const other = await createComp({ name: "Elsewhere" });
    const stranger = await registerPilot(other, "Not Here");
    const r = await trips(`/api/comp/${compId}/task/${routed}/pilot/${stranger}/analysis`);
    expect(r.status).toBe(404);
    expect(r.roundTrips).toBe(1);
  });
});

describe("the comp's other read routes", () => {
  test("pilots, waypoints, area features and audit: one round trip each", async () => {
    const { compId, routed } = await populatedComp();
    for (const path of [
      `/api/comp/${compId}/pilot`,
      `/api/comp/${compId}/waypoints`,
      `/api/comp/${compId}/waypoints/gpx`,
      `/api/comp/${compId}/task/${routed}/waypoints/xctsk`,
      `/api/comp/${compId}/area-features`,
      `/api/comp/${compId}/audit`,
    ]) {
      const r = await trips(path);
      expect(r.status, path).toBe(200);
      expect(r.roundTrips, `${path}\n${r.log.join("\n")}`).toBe(1);
    }
  });
});
