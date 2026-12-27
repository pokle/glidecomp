/**
 * GET /api/comp/:c/task/:t/igc/:p/download — the tracklog the report card
 * draws its map and its data-cleaning chart from.
 *
 * - One gzip layer. The file is stored gzipped and served with
 *   `Content-Encoding: gzip`; until 2026-12 the runtime gzipped it again.
 *   SELF.fetch shows the difference: with the stored bytes sent as they are
 *   (`encodeBody: "manual"`) it decodes the one layer and the body reads as
 *   the IGC text; without it, the body still holds a gzip layer.
 * - An ETag from the stored object, and a 304 for a matching If-None-Match,
 *   so a repeat visit does not download the file again.
 * - Cache-Control by the score responses' rule: anonymous readers may keep it
 *   and revalidate, signed-in readers keep nothing, and a hidden comp's track
 *   is never public.
 */
import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  flightIgcPayload,
  uploadRequest,
} from "./helpers";

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
});

/** A comp (public unless `test` is set) with one task and one pilot's track. */
async function compWithTrack(
  overrides: Record<string, unknown> = {}
): Promise<{ compId: string; path: string; shareKey: string | null }> {
  const compId = await createComp(overrides);
  const taskId = await createTask(compId);
  const pilot = await authRequest("POST", `/api/comp/${compId}/pilot`, {
    registered_pilot_name: "Dana Download",
    pilot_class: "open",
  });
  const { comp_pilot_id } = (await pilot.json()) as { comp_pilot_id: string };
  const up = await uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}`,
    await flightIgcPayload(),
    { user: "user-1" }
  );
  expect(up.status).toBe(201);
  const comp = (await (await authRequest("GET", `/api/comp/${compId}`)).json()) as {
    share_key: string | null;
  };
  return {
    compId,
    path: `/api/comp/${compId}/task/${taskId}/igc/${comp_pilot_id}/download`,
    shareKey: comp.share_key,
  };
}

function get(path: string, headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch(`https://test${path}`, { headers });
}

const signedIn = { Cookie: "better-auth.test-user=user-1" };

/** How many gzip layers wrap `bytes`, and the text inside them. */
async function unwrap(bytes: Uint8Array): Promise<{ layers: number; text: string }> {
  let layers = 0;
  while (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    layers++;
  }
  return { layers, text: new TextDecoder().decode(bytes) };
}

describe("the tracklog download", () => {
  test("is the stored file with one gzip layer, named by Content-Encoding", async () => {
    const { path } = await compWithTrack();
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
    const { layers, text } = await unwrap(new Uint8Array(await res.arrayBuffer()));
    expect(layers).toBe(0);
    expect(text).toContain("HFDTE");
  });

  test("a share-link request is one gzip layer too (sqidsMiddleware copies the response)", async () => {
    const { compId, path, shareKey } = await compWithTrack({ test: true });
    const res = await get(path.replace(compId, `${compId}_${shareKey}`));
    expect(res.status).toBe(200);
    const { layers, text } = await unwrap(new Uint8Array(await res.arrayBuffer()));
    expect(layers).toBe(0);
    expect(text).toContain("HFDTE");
  });

  test("carries the stored object's ETag and answers a matching If-None-Match with 304", async () => {
    const { path } = await compWithTrack();
    const first = await get(path);
    const etag = first.headers.get("ETag");
    const object = (await env.R2.list()).objects[0]!;
    expect(etag).toBe(object.httpEtag);
    await first.arrayBuffer();

    const again = await get(path, { "If-None-Match": etag! });
    expect(again.status).toBe(304);
    expect(again.headers.get("ETag")).toBe(etag);
    expect(again.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    expect(await again.text()).toBe("");

    const stale = await get(path, { "If-None-Match": '"not-the-tag"' });
    expect(stale.status).toBe(200);
    await stale.arrayBuffer();
  });

  test("a replacement changes the ETag, so a reader's kept copy is not reused", async () => {
    const { path } = await compWithTrack();
    const first = await get(path);
    const etag = first.headers.get("ETag")!;
    await first.arrayBuffer();

    const upload = path.replace(/\/download$/, "");
    const replaced = await uploadRequest(upload, await flightIgcPayload(undefined, 1), {
      user: "user-1",
    });
    expect(replaced.status).toBe(200);
    expect(((await replaced.json()) as { replaced: boolean }).replaced).toBe(true);
    // The track it replaced is kept beside it (track-restore.test.ts).
    expect((await env.R2.list()).objects).toHaveLength(2);

    const after = await get(path, { "If-None-Match": etag });
    expect(after.status).toBe(200);
    expect(after.headers.get("ETag")).not.toBe(etag);
    expect((await unwrap(new Uint8Array(await after.arrayBuffer()))).text).toContain("FLIGHT 1");
  });

  test("Cache-Control: anonymous readers revalidate, signed-in readers keep nothing", async () => {
    const { path } = await compWithTrack();
    const anon = await get(path);
    expect(anon.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    await anon.arrayBuffer();

    const admin = await get(path, signedIn);
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Cache-Control")).toBe("private, no-store");
    await admin.arrayBuffer();
  });

  test("a hidden comp's track is never public: 404 without the key, private with it", async () => {
    const { compId, path, shareKey } = await compWithTrack({ test: true });
    expect(shareKey).toBeTruthy();

    const anon = await get(path);
    expect(anon.status).toBe(404);
    // A tag does not get round the gate.
    const tagged = await get(path, { "If-None-Match": "*" });
    expect(tagged.status).toBe(404);

    const keyed = await get(path.replace(compId, `${compId}_${shareKey}`));
    expect(keyed.status).toBe(200);
    expect(keyed.headers.get("Cache-Control")).toBe("private, no-store");
    const etag = keyed.headers.get("ETag")!;
    await keyed.arrayBuffer();

    const keyed304 = await get(path.replace(compId, `${compId}_${shareKey}`), {
      "If-None-Match": etag,
    });
    expect(keyed304.status).toBe(304);
    expect(keyed304.headers.get("Cache-Control")).toBe("private, no-store");

    const admin = await get(path, signedIn);
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Cache-Control")).toBe("private, no-store");
    await admin.arrayBuffer();
  });
});
