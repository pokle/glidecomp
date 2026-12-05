// @vitest-environment node
/**
 * The outbox keeps a submission that got no answer, and sends it again
 * (docs/track-submission.md, "When there is no signal"). What must hold: only
 * "no answer" keeps a track waiting, a refusal is kept with its reason and not
 * sent again by itself, and a track goes only as the person who submitted it.
 */
import { describe, expect, test } from "vitest";
import {
  OUTBOX_CACHE,
  flushOutbox,
  listOutbox,
  mayAutoSend,
  postTrack,
  readOutboxFile,
  removeFromOutbox,
  saveToOutbox,
  sendOutboxItem,
  subscribeOutbox,
  type OutboxDraft,
  type OutboxEvent,
  type SendFetch,
} from "./outbox";

const ORIGIN = "https://glidecomp.test";
const pathOf = (key: string | Request) =>
  new URL(typeof key === "string" ? key : key.url, ORIGIN).pathname;

/** Just enough CacheStorage for the outbox. `full` makes every write fail. */
function fakeStorage(opts: { full?: boolean } = {}) {
  const buckets = new Map<string, Map<string, Response>>();
  const storage = {
    has: async (name: string) => buckets.has(name),
    open: async (name: string) => {
      const bucket = buckets.get(name) ?? new Map<string, Response>();
      buckets.set(name, bucket);
      return {
        keys: async () => [...bucket.keys()].map((path) => new Request(ORIGIN + path)),
        match: async (key: string | Request) => bucket.get(pathOf(key))?.clone(),
        put: async (key: string | Request, response: Response) => {
          if (opts.full) throw new DOMException("no room", "QuotaExceededError");
          bucket.set(pathOf(key), response);
        },
        delete: async (key: string | Request) => bucket.delete(pathOf(key)),
      };
    },
    delete: async (name: string) => buckets.delete(name),
  };
  return { storage: storage as unknown as CacheStorage, buckets };
}

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

const draft = (over: Partial<OutboxDraft> = {}): OutboxDraft => ({
  path: "/api/comp/c1/task/t1/igc/open-submit",
  headers: { "x-pilot-ident-kind": "email", "x-pilot-ident": "jane%40example.test" },
  fileName: "2026-12-05-XCT-JAN-01.igc",
  compId: "c1",
  taskId: "t1",
  compName: "Corryong Cup",
  taskName: "Task 1",
  timezone: "Australia/Melbourne",
  ownerUserId: null,
  ...over,
});

/** Ids and times that count up, so the order kept is the order asked for. */
function counters() {
  let n = 0;
  return {
    newId: () => `id-${++n}`,
    now: () => new Date(Date.UTC(2026, 11, 5, 3, 0, n)),
  };
}

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const refusedWith = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("keeping a track", () => {
  test("a kept track is listed with what the form knew about it", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("AXCT\n"), { storage, ...counters() });
    expect(kept).toMatchObject({ id: "id-1", refused: null, taskName: "Task 1" });
    expect(await listOutbox(storage)).toEqual([kept]);
  });

  test("names a person typed survive the round trip", async () => {
    const { storage } = fakeStorage();
    const odd = draft({ fileName: "vol à Annecy — 日本.igc", taskName: "Tâche 1\r\nX-Evil: 1" });
    await saveToOutbox(odd, await gzip("A\n"), { storage, ...counters() });
    const [item] = await listOutbox(storage);
    expect(item.fileName).toBe(odd.fileName);
    expect(item.taskName).toBe(odd.taskName);
  });

  test("a second file for the same pilot and task takes the place of the first", async () => {
    const { storage } = fakeStorage();
    const c = counters();
    await saveToOutbox(draft({ fileName: "wrong.igc" }), await gzip("A1\n"), { storage, ...c });
    await saveToOutbox(draft({ fileName: "right.igc" }), await gzip("A2\n"), { storage, ...c });
    expect((await listOutbox(storage)).map((i) => i.fileName)).toEqual(["right.igc"]);
  });

  test("another task, or another pilot, is another track", async () => {
    const { storage } = fakeStorage();
    const c = counters();
    await saveToOutbox(draft(), await gzip("A\n"), { storage, ...c });
    await saveToOutbox(draft({ path: "/api/comp/c1/task/t2/igc/open-submit", taskId: "t2" }), await gzip("B\n"), { storage, ...c });
    await saveToOutbox(draft({ headers: { "x-pilot-ident-kind": "email", "x-pilot-ident": "sam%40example.test" } }), await gzip("C\n"), { storage, ...c });
    expect(await listOutbox(storage)).toHaveLength(3);
  });

  test("says so when the track could not be kept", async () => {
    expect(await saveToOutbox(draft(), await gzip("A\n"), { storage: undefined })).toBeNull();
    const { storage } = fakeStorage({ full: true });
    expect(await saveToOutbox(draft(), await gzip("A\n"), { storage })).toBeNull();
  });

  test("an outbox that cannot be read is an empty one", async () => {
    expect(await listOutbox(undefined)).toEqual([]);
    expect(await listOutbox(fakeStorage().storage)).toEqual([]);
  });

  test("a kept track comes back as the file it was", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("AXCT123\nB0000\n"), { storage, ...counters() });
    const file = await readOutboxFile(kept!, storage);
    expect(file?.name).toBe("2026-12-05-XCT-JAN-01.igc");
    expect(await file?.text()).toBe("AXCT123\nB0000\n");
  });

  test("removing a track forgets it", async () => {
    const { storage, buckets } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    await removeFromOutbox(kept!.id, storage);
    expect(await listOutbox(storage)).toEqual([]);
    expect(buckets.get(OUTBOX_CACHE)?.size).toBe(0);
  });
});

describe("asking the server", () => {
  const request = { path: "/api/x", headers: {} };

  test("an answer is an answer, a refusal included", async () => {
    const res = await postTrack(request, new ArrayBuffer(1), {
      fetch: async () => refusedWith(404, { error: "no" }),
    });
    expect(res?.status).toBe(404);
  });

  test("a dropped request and a 5xx are both no answer", async () => {
    expect(
      await postTrack(request, new ArrayBuffer(1), {
        fetch: async () => {
          throw new TypeError("Failed to fetch");
        },
      })
    ).toBeNull();
    expect(
      await postTrack(request, new ArrayBuffer(1), { fetch: async () => new Response("", { status: 503 }) })
    ).toBeNull();
  });

  test("a request that takes too long is no answer", async () => {
    const never: SendFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    expect(await postTrack(request, new ArrayBuffer(1), { fetch: never, timeoutMs: 20 })).toBeNull();
  });

  test("the form's retry absorbs one blip", async () => {
    let calls = 0;
    const res = await postTrack(request, new ArrayBuffer(1), {
      attempts: 2,
      pauseMs: 0,
      fetch: async () => {
        if (++calls === 1) throw new TypeError("Failed to fetch");
        return ok({});
      },
    });
    expect(res?.ok).toBe(true);
    expect(calls).toBe(2);
  });

  test("the request is sent as it was made", async () => {
    const { storage } = fakeStorage();
    const body = await gzip("AXCT\n");
    const kept = await saveToOutbox(draft(), body, { storage, ...counters() });
    const seen: { url: string; init: RequestInit }[] = [];
    await sendOutboxItem(kept!, {
      storage,
      fetch: async (url, init) => {
        seen.push({ url, init });
        return ok({ comp_pilot_id: "p1" });
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("/api/comp/c1/task/t1/igc/open-submit");
    expect(seen[0].init.method).toBe("POST");
    expect(seen[0].init.credentials).toBe("include");
    expect(seen[0].init.headers).toEqual(draft().headers);
    expect(new Uint8Array(seen[0].init.body as ArrayBuffer)).toEqual(new Uint8Array(body));
  });
});

describe("sending a kept track", () => {
  test("a track that goes leaves the outbox, and its answer is handed on", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    const outcome = await sendOutboxItem(kept!, { storage, fetch: async () => ok({ comp_pilot_id: "p1" }) });
    stop();
    expect(outcome).toEqual({ kind: "sent", item: kept, data: { comp_pilot_id: "p1" } });
    expect(await listOutbox(storage)).toEqual([]);
    expect(events).toEqual([{ type: "sent", item: kept, data: { comp_pilot_id: "p1" } }]);
  });

  test("no answer leaves it exactly as it was", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    const outcome = await sendOutboxItem(kept!, {
      storage,
      fetch: async () => new Response("", { status: 502 }),
    });
    expect(outcome.kind).toBe("no-answer");
    expect(await listOutbox(storage)).toEqual([kept]);
  });

  test("a refusal keeps the track, with the server's reason", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    const outcome = await sendOutboxItem(kept!, {
      storage,
      fetch: async () => refusedWith(404, { error: "We could not find you on the roster.", code: "no_pilot_match" }),
    });
    expect(outcome.kind).toBe("refused");
    const [item] = await listOutbox(storage);
    expect(item.refused).toEqual({ error: "We could not find you on the roster.", code: "no_pilot_match" });
    // The file is still there to put back in the form.
    expect(await (await readOutboxFile(item, storage))?.text()).toBe("A\n");
  });

  test("a refusal with no words still says something", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    await sendOutboxItem(kept!, { storage, fetch: async () => new Response("nope", { status: 418 }) });
    expect((await listOutbox(storage))[0].refused?.error).toBe("The server answered 418.");
  });

  test("two sends of one track at once are one send", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    let calls = 0;
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    const fetch: SendFetch = async () => {
      calls++;
      return ok({ comp_pilot_id: "p1" });
    };
    const [first, second] = await Promise.all([
      sendOutboxItem(kept!, { storage, fetch }),
      sendOutboxItem(kept!, { storage, fetch }),
    ]);
    stop();
    expect(calls).toBe(1);
    expect(second).toBe(first);
    expect(events.filter((e) => e.type === "sent")).toHaveLength(1);
  });

  test("a track removed in the meantime is not sent", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    await removeFromOutbox(kept!.id, storage);
    let called = false;
    const outcome = await sendOutboxItem(kept!, {
      storage,
      fetch: async () => {
        called = true;
        return ok({});
      },
    });
    expect(outcome).toEqual({ kind: "gone" });
    expect(called).toBe(false);
  });
});

describe("sending by itself", () => {
  test("a signed-out track goes whoever is signed in", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    expect(mayAutoSend(kept!, null)).toBe(true);
    expect(mayAutoSend(kept!, "user-9")).toBe(true);
  });

  test("a signed-in track waits for its own account", async () => {
    const { storage } = fakeStorage();
    const kept = await saveToOutbox(draft({ ownerUserId: "user-1", headers: {} }), await gzip("A\n"), {
      storage,
      ...counters(),
    });
    expect(mayAutoSend(kept!, "user-1")).toBe(true);
    expect(mayAutoSend(kept!, null)).toBe(false);
    expect(mayAutoSend(kept!, "user-2")).toBe(false);

    let calls = 0;
    const fetch = async () => {
      calls++;
      return ok({});
    };
    await flushOutbox("user-2", { storage, fetch });
    expect(calls).toBe(0);
    await flushOutbox("user-1", { storage, fetch });
    expect(calls).toBe(1);
    expect(await listOutbox(storage)).toEqual([]);
  });

  test("a refused track is not sent again until the pilot has looked at it", async () => {
    const { storage } = fakeStorage();
    await saveToOutbox(draft(), await gzip("A\n"), { storage, ...counters() });
    let calls = 0;
    const fetch = async () => {
      calls++;
      return refusedWith(403, { error: "Uploads are closed.", code: "comp_closed" });
    };
    await flushOutbox(null, { storage, fetch });
    await flushOutbox(null, { storage, fetch });
    expect(calls).toBe(1);
    expect(await listOutbox(storage)).toHaveLength(1);
  });

  test("stops at the first track that gets no answer", async () => {
    const { storage } = fakeStorage();
    const c = counters();
    await saveToOutbox(draft(), await gzip("A\n"), { storage, ...c });
    await saveToOutbox(draft({ path: "/api/comp/c1/task/t2/igc/open-submit", taskId: "t2" }), await gzip("B\n"), { storage, ...c });
    let calls = 0;
    const outcomes = await flushOutbox(null, {
      storage,
      fetch: async () => {
        calls++;
        throw new TypeError("Failed to fetch");
      },
    });
    expect(calls).toBe(1);
    expect(outcomes.map((o) => o.kind)).toEqual(["no-answer"]);
    expect(await listOutbox(storage)).toHaveLength(2);
  });

  test("sends the oldest first, and two calls at once are one flush", async () => {
    const { storage } = fakeStorage();
    const c = counters();
    await saveToOutbox(draft(), await gzip("A\n"), { storage, ...c });
    await saveToOutbox(draft({ path: "/api/comp/c1/task/t2/igc/open-submit", taskId: "t2" }), await gzip("B\n"), { storage, ...c });
    const sent: string[] = [];
    const fetch: SendFetch = async (url) => {
      sent.push(url);
      return ok({});
    };
    const [first, second] = await Promise.all([
      flushOutbox(null, { storage, fetch }),
      flushOutbox(null, { storage, fetch }),
    ]);
    expect(second).toBe(first);
    expect(sent).toEqual([
      "/api/comp/c1/task/t1/igc/open-submit",
      "/api/comp/c1/task/t2/igc/open-submit",
    ]);
  });
});
