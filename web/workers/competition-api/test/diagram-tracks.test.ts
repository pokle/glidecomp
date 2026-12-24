/**
 * GET /api/comp/:comp_id/task/:task_id/diagram-tracks: every pilot's track,
 * thinned on the server for the task page's open-distance diagram
 * (routes/visualization.ts, engine track-traces.ts).
 *
 * The route is the 3D replay bundle cut down, so it must answer exactly as
 * the bundle does about WHICH tracks and WHO may see them, and only differ in
 * size: the same pilots under the same public ids, the same 404 when there is
 * nothing to draw, the same hidden-comp gate.
 */
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import { authRequest, clearCompData, createComp, createTask, request, uploadRequest } from "./helpers";

beforeEach(async () => {
  await clearCompData();
});

async function compressText(text: string): Promise<Uint8Array> {
  const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const USERS = ["user-1", "user-2", "user-3"];

/** A task with `count` of the bundled sample tracks on it. */
async function seedTask(count: number, compOverrides: Record<string, unknown> = {}) {
  const compId = await createComp({ category: "hg", ...compOverrides });
  const taskId = await createTask(compId, {
    xctsk: JSON.parse(env.SAMPLE_TASK_XCTSK),
    pilot_classes: ["open"],
  });
  const files = Object.entries(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  for (let i = 0; i < count; i++) {
    const res = await uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, await compressText(files[i][1]), {
      user: USERS[i],
    });
    expect(res.status).toBe(201);
  }
  return { compId, taskId };
}

interface Body {
  grid_m: number;
  tolerance_m: number;
  tracks: Array<{ id: string; name: string; steps: number[] }>;
}

describe("diagram-tracks", () => {
  test("every track in the bundle, under the same ids, thinned", async () => {
    const { compId, taskId } = await seedTask(3);
    const bundle = await request("GET", `/api/comp/${compId}/task/${taskId}/3dvis`);
    expect(bundle.status).toBe(200);
    const raw = await bundle.arrayBuffer();
    const len = new DataView(raw).getUint32(0, true);
    const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, len))) as {
      vertexCount: number;
      pilots: Array<{ id: string; name: string }>;
    };

    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/diagram-tracks`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("X-Cache")).toBe("MISS");
    const text = await res.text();
    const body = JSON.parse(text) as Body;
    // A thousandth of how far the field went, never coarser than 250 m, on
    // a grid a fifth of that.
    expect(body.tolerance_m).toBeGreaterThanOrEqual(5);
    expect(body.tolerance_m).toBeLessThanOrEqual(250);
    expect(body.grid_m).toBeCloseTo(body.tolerance_m / 5, 6);
    expect(body.tracks.map((t) => [t.id, t.name]).sort()).toEqual(
      manifest.pilots.map((p) => [p.id, p.name]).sort()
    );
    for (const t of body.tracks) {
      expect(t.steps.length % 2).toBe(0);
      expect(t.steps.every((n) => Number.isInteger(n))).toBe(true);
    }
    // Thousands of fixes in, a small fraction of them out. These are race
    // tracks that stay within a few tens of kilometres of the launch, so the
    // thinning is a few tens of metres, finer than an open-distance field's.
    const kept = body.tracks.reduce((n, t) => n + t.steps.length / 2, 0);
    expect(kept).toBeLessThan(manifest.vertexCount / 5);
    expect(text.length).toBeLessThan(raw.byteLength / 5);
  });

  test("is kept in KV, and a matching ETag is a 304", async () => {
    const { compId, taskId } = await seedTask(1);
    const path = `/api/comp/${compId}/task/${taskId}/diagram-tracks`;
    const first = await request("GET", path);
    expect(first.status).toBe(200);
    const etag = first.headers.get("ETag")!;
    expect(etag).toMatch(/^"diagram-tracks:/);
    const again = await request("GET", path);
    expect(again.headers.get("X-Cache")).toBe("HIT");
    expect(await again.text()).toBe(await first.text());
    const revalidated = await SELF.fetch(`https://test${path}`, { headers: { "If-None-Match": etag } });
    expect(revalidated.status).toBe(304);
  });

  test("?detail=overview is the same tracks, smaller, under its own ETag", async () => {
    const { compId, taskId } = await seedTask(2);
    const path = `/api/comp/${compId}/task/${taskId}/diagram-tracks`;
    // Asked for first, so it is made from tracks nobody has cached.
    const small = await request("GET", `${path}?detail=overview`);
    expect(small.status).toBe(200);
    const smallText = await small.text();
    const full = await request("GET", path);
    expect(full.headers.get("X-Cache")).toBe("HIT");
    const fullText = await full.text();
    expect(smallText.length).toBeLessThan(fullText.length / 2);
    const a = JSON.parse(smallText) as Body;
    const b = JSON.parse(fullText) as Body;
    expect(a.tracks.map((t) => t.id)).toEqual(b.tracks.map((t) => t.id));
    expect(a.tolerance_m).toBeGreaterThan(b.tolerance_m);
    expect(Object.keys(a.tracks[0]).sort()).toEqual(["id", "steps"]);
    expect(small.headers.get("ETag")).not.toBe(full.headers.get("ETag"));
    const again = await request("GET", `${path}?detail=overview`);
    expect(await again.text()).toBe(smallText);
  });

  test("a task with no track answers 404, as the bundle does", async () => {
    const { compId, taskId } = await seedTask(0);
    const res = await request("GET", `/api/comp/${compId}/task/${taskId}/diagram-tracks`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No tracks to draw" });
  });

  test("a hidden comp's tracks are for its admins and its share link only", async () => {
    const { compId, taskId } = await seedTask(1, { test: true });
    const path = (id: string) => `/api/comp/${id}/task/${taskId}/diagram-tracks`;
    expect((await request("GET", path(compId))).status).toBe(404);
    const admin = await authRequest("GET", path(compId));
    expect(admin.status).toBe(200);
    // Never shared-cached for a signed-in viewer.
    expect(admin.headers.get("Cache-Control")).toMatch(/^private/);
    const { share_key } = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as { share_key: string };
    expect((await request("GET", path(`${compId}_${share_key}`))).status).toBe(200);
  });
});
