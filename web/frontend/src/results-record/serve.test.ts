// @vitest-environment node
import { describe, expect, test } from "vitest";
import { loadResultsRecord } from "../react/loaders";
import { serveResultsRecord } from "./serve";
import { readRecord, readZip } from "./read-pdf";
import {
  bundleOf,
  fixture,
  openDistanceFixture,
  openDistanceTracks,
  ORIGIN,
  readFonts,
} from "./test-fixture";

const NOW = new Date("2020-12-21T01:02:03Z");

/** The competition API as the loader sees it, from the fixture, recording
 * every path asked for. `override` answers a path first. */
function fakeApi(
  override: (path: string) => Response | null = () => null,
  data = fixture(),
  /** Each task's 3D replay bundle; a task with none answers 404. */
  bundles: Record<string, ArrayBuffer> = {}
) {
  const calls: string[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetch = async (path: string) => {
    calls.push(path);
    const o = override(path);
    if (o) return o;
    if (path === "/api/comp/c1") return json(data.comp);
    if (path === "/api/comp/c1/scores") return json(data.scores);
    if (path.startsWith("/api/comp/c1/audit")) return json({ entries: data.audit, has_more: false, next_before: null });
    // As the route answers: an empty list for a comp with no waypoint set.
    if (path === "/api/comp/c1/waypoints") return json({ waypoints: data.waypoints ?? [], updated_at: null });
    const replay = path.match(/^\/api\/comp\/c1\/task\/(t\d)\/3dvis$/);
    if (replay) {
      const bundle = bundles[replay[1]];
      return bundle ? new Response(bundle) : json({ error: "No tracks to draw" }, 404);
    }
    const m = path.match(/^\/api\/comp\/c1\/task\/(t\d)(\/score)?$/);
    if (m) {
      const t = data.tasks.find((x) => x.task.task_id === m[1])!;
      if (!m[2]) return json(t.task);
      return t.score ? json(t.score) : json({ error: "no route" }, 422);
    }
    return json({ error: "Not found" }, 404);
  };
  return { fetch, calls, data };
}

function serve(
  api: ReturnType<typeof fakeApi>,
  segment = "unungra-cup-2020-c1",
  format: "pdf" | "zip" = "pdf"
) {
  return serveResultsRecord({
    fetch: api.fetch,
    segment,
    format,
    origin: ORIGIN,
    loadFonts: async () => readFonts(),
    now: NOW,
  });
}

describe("serveResultsRecord", () => {
  test("an admin gets the PDF as a dated download", async () => {
    const res = await serve(fakeApi());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="unungra-cup-2020-results-2020-12-21.pdf"'
    );
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    const head = new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5));
    expect(head).toBe("%PDF-");
  });

  test("the headers come back before the PDF is built, and the file follows", async () => {
    let fontsAsked = 0;
    let giveFonts!: () => void;
    const fontsReady = new Promise<void>((r) => (giveFonts = r));
    const res = await serveResultsRecord({
      fetch: fakeApi().fetch,
      segment: "unungra-cup-2020-c1",
      format: "pdf",
      origin: ORIGIN,
      loadFonts: async () => {
        fontsAsked++;
        await fontsReady;
        return readFonts();
      },
      now: NOW,
    });
    // The browser has its download already: status, type and filename.
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain("attachment;");
    // Nothing has been built yet: the build waits for the body to be read.
    expect(fontsAsked).toBe(0);

    const bytes = res.arrayBuffer();
    giveFonts();
    expect(new TextDecoder().decode((await bytes).slice(0, 5))).toBe("%PDF-");
    expect(fontsAsked).toBe(1);
  });

  test("a build that fails after the headers have gone breaks the download", async () => {
    const res = await serveResultsRecord({
      fetch: fakeApi().fetch,
      segment: "unungra-cup-2020-c1",
      format: "pdf",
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

  test("any visitor gets it, not only the comp's admins", async () => {
    const api = fakeApi((path) =>
      path === "/api/comp/c1"
        ? new Response(JSON.stringify({ ...fixture().comp, is_admin: false }), { status: 200 })
        : null
    );
    const res = await serve(api);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
  });

  test("the ZIP holds the PDF's attachments, in one folder named like it", async () => {
    let fontsLoaded = false;
    const res = await serveResultsRecord({
      fetch: fakeApi().fetch,
      segment: "unungra-cup-2020-c1",
      format: "zip",
      origin: ORIGIN,
      loadFonts: async () => {
        fontsLoaded = true;
        return readFonts();
      },
      now: NOW,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="unungra-cup-2020-results-2020-12-21.zip"'
    );
    // Nothing in a ZIP is drawn, so the fonts are never fetched.
    expect(fontsLoaded).toBe(false);

    const zipped = readZip(new Uint8Array(await res.arrayBuffer()));
    const pdf = await readRecord(
      new Uint8Array(await (await serve(fakeApi())).arrayBuffer())
    );
    const folder = "unungra-cup-2020-results-2020-12-21/";
    expect([...zipped.keys()].sort()).toEqual([...pdf.attachments.keys()].map((n) => folder + n).sort());
    for (const [name, file] of pdf.attachments) expect(zipped.get(folder + name)).toBe(file.text);
  });

  test("a comp that does not exist — or is hidden from this visitor — is a 404", async () => {
    const res = await serve(fakeApi(), "nope-zz");
    expect(res.status).toBe(404);
    // Answered before any download begins: a message, not a stream.
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(await res.text()).toBe("Competition not found\n");
  });

  test(
    "a task whose scores will not load fails the export rather than leave a day out",
    async () => {
      const api = fakeApi((path) =>
        path === "/api/comp/c1/task/t1/score" ? new Response("boom", { status: 500 }) : null
      );
      const res = await serve(api);
      expect(res.status).toBe(503);
      expect(res.headers.get("Content-Disposition")).toBeNull();
      expect(await res.text()).toMatch(/could not be made right now/);
      // Retried before giving up (issue #481).
      expect(api.calls.filter((p) => p === "/api/comp/c1/task/t1/score")).toHaveLength(3);
    },
    10_000
  );

  test("a task with no route is fetched once and not scored", async () => {
    const api = fakeApi();
    await serve(api);
    expect(api.calls).toContain("/api/comp/c1/task/t2");
    expect(api.calls).not.toContain("/api/comp/c1/task/t2/score");
  });
});

describe("loadResultsRecord", () => {
  test("pages through the whole audit log", async () => {
    const entry = (id: number) => ({ ...fixture().audit[0], audit_id: id });
    const api = fakeApi((path) => {
      if (path === "/api/comp/c1/audit?limit=200")
        return new Response(JSON.stringify({ entries: [entry(3), entry(2)], has_more: true, next_before: 2 }));
      if (path === "/api/comp/c1/audit?limit=200&before=2")
        return new Response(JSON.stringify({ entries: [entry(1)], has_more: false, next_before: null }));
      return null;
    });
    const data = await loadResultsRecord(api.fetch, "c1");
    expect(data.audit.map((e) => e.audit_id)).toEqual([3, 2, 1]);
    expect(data.auditTruncated).toBe(false);
    // Tasks come back in the comp's own order.
    expect(data.tasks.map((t) => t.task.task_id)).toEqual(["t1", "t2"]);
  });

  test("an open-distance comp brings its waypoints for the diagram, and no other comp asks", async () => {
    const open = fakeApi(undefined, openDistanceFixture());
    const data = await loadResultsRecord(open.fetch, "c1");
    expect(data.waypoints?.map((w) => w.name)).toContain("Swan Hill");

    const gap = fakeApi();
    expect((await loadResultsRecord(gap.fetch, "c1")).waypoints).toBeUndefined();
    expect(gap.calls).not.toContain("/api/comp/c1/waypoints");
  });

  test("an open-distance PDF brings every pilot's tracklog, under their public id", async () => {
    const api = fakeApi(undefined, openDistanceFixture(), { t1: await bundleOf(openDistanceTracks()) });
    const data = await loadResultsRecord(api.fetch, "c1", { traces: true });
    const traces = data.tasks[0].traces!;
    expect(traces.map((t) => t.id)).toEqual(["p1", "p2", "p4"]);
    // Thinned: the circles and the bowed glides keep their shape, the
    // straight runs of 1 s fixes do not survive as thousands of points.
    const raw = openDistanceTracks()[0].fixes.length;
    expect(traces[0].points.length / 2).toBeLessThan(raw / 2);
    expect(traces[0].points.length / 2).toBeGreaterThan(30);
  });

  test("only an open-distance PDF asks for tracklogs", async () => {
    const zip = fakeApi(undefined, openDistanceFixture());
    await serve(zip, "unungra-cup-2020-c1", "zip");
    expect(zip.calls.some((p) => p.endsWith("/3dvis"))).toBe(false);

    const gap = fakeApi();
    await loadResultsRecord(gap.fetch, "c1", { traces: true });
    expect(gap.calls.some((p) => p.endsWith("/3dvis"))).toBe(false);
  });

  test("a task with no track to draw is an answer, and the record is still made", async () => {
    const api = fakeApi(undefined, openDistanceFixture());
    const data = await loadResultsRecord(api.fetch, "c1", { traces: true });
    expect(data.tasks[0].traces).toEqual([]);
    expect((await serve(api)).status).toBe(200);
  });

  test(
    "tracklogs that will not load fail the export rather than leave the field out",
    async () => {
      const api = fakeApi(
        (path) => (path.endsWith("/3dvis") ? new Response("boom", { status: 500 }) : null),
        openDistanceFixture()
      );
      const res = await serve(api);
      expect(res.status).toBe(503);
      expect(api.calls.filter((p) => p === "/api/comp/c1/task/t1/3dvis")).toHaveLength(3);
    },
    10_000
  );

  test(
    "an open-distance comp whose waypoints will not load fails the export",
    async () => {
      const api = fakeApi(
        (path) => (path === "/api/comp/c1/waypoints" ? new Response("boom", { status: 500 }) : null),
        openDistanceFixture()
      );
      const res = await serve(api);
      expect(res.status).toBe(503);
      expect(api.calls.filter((p) => p === "/api/comp/c1/waypoints")).toHaveLength(3);
    },
    10_000
  );
});
