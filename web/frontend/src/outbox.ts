/**
 * Tracks that were submitted and got no answer, kept to be sent later.
 *
 * A pilot who has just landed is often somewhere with one bar of signal. When
 * Submit gets NO ANSWER — the request was dropped, timed out, or the server
 * answered 5xx — the request is kept here, on the device, and sent again when
 * GlideComp is next open with a connection (docs/track-submission.md, "When
 * there is no signal").
 *
 * Three rules hold it together.
 *
 * - **Only "no answer" is kept.** A 4xx is a real answer and is shown as it
 *   always was (CLAUDE.md, "A failure to ask is not an answer"). A kept
 *   track that later gets a 4xx is not thrown away: it stays, marked with the
 *   server's reason, for the pilot to look at.
 * - **What is kept is the request, as it was made**: its path, its headers
 *   and its gzipped body. Sending it later is sending it again, and the
 *   server answers a file it already holds without changing anything
 *   (`duplicate: true`), so a request that did arrive, and whose answer was
 *   the part that got lost, is safe to repeat.
 * - **A track is sent only as the person who submitted it.** A request made
 *   signed in rides on that account's session, so it waits until that
 *   account is signed in again. A signed-out request carries its own
 *   identifier and goes whoever is signed in.
 *
 * The store is a Cache Storage bucket: the one place that holds a megabyte of
 * bytes, survives a reload, and exists in every browser the form runs in. It
 * is the device's own storage, so a track kept here is as private as the file
 * it came from.
 *
 * Free of DOM and React, like share-target.ts, so it is unit-testable against
 * a fake CacheStorage and usable from any page.
 */

/** The Cache Storage bucket the kept tracks are in. */
export const OUTBOX_CACHE = "submit-outbox";

/** How long one attempt to send may take before it counts as no answer. */
export const SEND_TIMEOUT_MS = 30_000;

/** The server's refusal of a kept track, in its own words. */
export interface OutboxRefusal {
  error: string;
  code?: string;
}

/** What is known about a track when it is kept. */
export interface OutboxDraft {
  /** The upload route, exactly as the form would have called it. */
  path: string;
  /** The request's own headers (who the track is for travels here). */
  headers: Record<string, string>;
  fileName: string;
  compId: string;
  taskId: string;
  /** For the list and the receipt: nothing here is sent anywhere. */
  compName: string | null;
  taskName: string | null;
  timezone: string | null;
  /** The account the request was made under; null when signed out. */
  ownerUserId: string | null;
}

/** A kept track. */
export interface OutboxItem extends OutboxDraft {
  id: string;
  /** When it was kept, ISO 8601. */
  savedAt: string;
  /** Set once the server has refused it: it is no longer sent by itself. */
  refused: OutboxRefusal | null;
}

/** What became of one attempt to send a kept track. */
export type SendOutcome =
  | { kind: "sent"; item: OutboxItem; data: unknown }
  | { kind: "refused"; item: OutboxItem }
  | { kind: "no-answer"; item: OutboxItem }
  /** Removed, or sent by another tab, before this attempt reached it. */
  | { kind: "gone" };

/** What a listener is told. */
export type OutboxEvent =
  | { type: "changed" }
  | { type: "sent"; item: OutboxItem; data: unknown }
  | { type: "refused"; item: OutboxItem };

const META_HEADER = "X-Outbox-Meta";
const keyOf = (id: string) => `/outbox/${encodeURIComponent(id)}`;

type Storage = CacheStorage | undefined;
/** As much of `fetch` as sending a track uses, so a test can stand in for it. */
export type SendFetch = (path: string, init: RequestInit) => Promise<Response>;
const defaultStorage = (): Storage => globalThis.caches;

// ── Listeners ────────────────────────────────────────────────────────────────

const listeners = new Set<(event: OutboxEvent) => void>();

/** Be told when the outbox changes. Returns the way to stop being told. */
export function subscribeOutbox(listener: (event: OutboxEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tell(event: OutboxEvent) {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // One listener's failure is not another's.
    }
  }
}

// ── The store ────────────────────────────────────────────────────────────────

function readMeta(response: Response): OutboxItem | null {
  try {
    const raw = response.headers.get(META_HEADER);
    if (!raw) return null;
    const meta = JSON.parse(decodeURIComponent(raw)) as OutboxItem;
    return typeof meta.id === "string" && typeof meta.path === "string" ? meta : null;
  } catch {
    return null;
  }
}

function entryFor(item: OutboxItem, body: ArrayBuffer | Blob): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "application/gzip",
      // Percent-encoded: a header holds bytes, and a file or task name holds
      // whatever a person typed.
      [META_HEADER]: encodeURIComponent(JSON.stringify(item)),
    },
  });
}

/**
 * The kept tracks, oldest first. Empty when there are none, when Cache
 * Storage is unavailable (a private window, an old browser), or when reading
 * fails: an outbox that cannot be read is an empty one, not an error.
 */
export async function listOutbox(storage: Storage = defaultStorage()): Promise<OutboxItem[]> {
  if (!storage) return [];
  try {
    if (!(await storage.has(OUTBOX_CACHE))) return [];
    const cache = await storage.open(OUTBOX_CACHE);
    const items: OutboxItem[] = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      const item = response ? readMeta(response) : null;
      if (item) items.push(item);
    }
    return items.sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  } catch {
    return [];
  }
}

/** Two requests that would put a track in the same place, for the same pilot. */
const sameSlot = (a: OutboxDraft, b: OutboxDraft) =>
  a.path === b.path &&
  a.ownerUserId === b.ownerUserId &&
  JSON.stringify(Object.entries(a.headers).sort()) ===
    JSON.stringify(Object.entries(b.headers).sort());

/**
 * Keep a track that got no answer. Null when it could not be kept (no Cache
 * Storage, or no room): the caller must then say the track is NOT saved.
 *
 * One pilot has one track for a task, so a second file kept for the same
 * request takes the place of the first, as it would on the server.
 */
export async function saveToOutbox(
  draft: OutboxDraft,
  body: ArrayBuffer,
  opts: { storage?: Storage; now?: () => Date; newId?: () => string } = {}
): Promise<OutboxItem | null> {
  const storage = "storage" in opts ? opts.storage : defaultStorage();
  if (!storage) return null;
  try {
    const cache = await storage.open(OUTBOX_CACHE);
    for (const earlier of await listOutbox(storage)) {
      if (sameSlot(earlier, draft)) await cache.delete(keyOf(earlier.id));
    }
    const item: OutboxItem = {
      ...draft,
      id: (opts.newId ?? randomId)(),
      savedAt: (opts.now ?? (() => new Date()))().toISOString(),
      refused: null,
    };
    await cache.put(keyOf(item.id), entryFor(item, body));
    if (!("storage" in opts)) askToPersist();
    tell({ type: "changed" });
    return item;
  } catch {
    return null;
  }
}

/**
 * Ask the browser not to clear this site's storage while a track waits in
 * it. A browser clears storage when the device runs short of room, and
 * Safari clears a site it has not seen opened for a week. Best effort: the
 * browser may say no, and the track is kept either way.
 */
function askToPersist(): void {
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    // No such API here.
  }
}

function randomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Forget a kept track. */
export async function removeFromOutbox(
  id: string,
  storage: Storage = defaultStorage()
): Promise<void> {
  try {
    const cache = await storage?.open(OUTBOX_CACHE);
    await cache?.delete(keyOf(id));
  } catch {
    // Nothing to do: it is listed again, and can be removed again.
  }
  tell({ type: "changed" });
}

/** A kept track's gzipped body, or null when it is no longer there. */
async function readBody(id: string, storage: Storage): Promise<ArrayBuffer | null> {
  try {
    const cache = await storage?.open(OUTBOX_CACHE);
    const response = await cache?.match(keyOf(id));
    return response ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/**
 * A kept track as the file it was, to put back in the form: the pilot can
 * then change what the server refused and submit it again, without finding
 * the file a second time.
 */
export async function readOutboxFile(
  item: OutboxItem,
  storage: Storage = defaultStorage()
): Promise<File | null> {
  const body = await readBody(item.id, storage);
  if (!body) return null;
  try {
    const plain = new Response(body).body!.pipeThrough(new DecompressionStream("gzip"));
    return new File([await new Response(plain).blob()], item.fileName);
  } catch {
    return null;
  }
}

// ── Sending ──────────────────────────────────────────────────────────────────

/**
 * POST a track, and say whether an answer came back. Null is "no answer": the
 * request threw, ran out of time, or met a 5xx. Anything else is the server's
 * answer, 4xx included.
 *
 * `attempts` is for the form, where one quick retry absorbs a blip before the
 * pilot is told the track is only saved. Sending the same bytes twice is safe
 * (see the top of this file).
 */
export async function postTrack(
  request: { path: string; headers: Record<string, string> },
  body: ArrayBuffer,
  opts: { fetch?: SendFetch; timeoutMs?: number; attempts?: number; pauseMs?: number } = {}
): Promise<Response | null> {
  const send: SendFetch = opts.fetch ?? ((path, init) => fetch(path, init));
  const deadline = Date.now() + (opts.timeoutMs ?? SEND_TIMEOUT_MS);
  const attempts = opts.attempts ?? 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), left);
    try {
      const res = await send(request.path, {
        method: "POST",
        credentials: "include",
        headers: request.headers,
        body,
        signal: abort.signal,
      });
      if (res.status < 500) return res;
    } catch {
      // Dropped, or out of time: no answer.
    } finally {
      clearTimeout(timer);
    }
    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, opts.pauseMs ?? 400));
    }
  }
  return null;
}

/** The words of a refusal, read from whatever the server sent. */
async function refusalFrom(res: Response): Promise<OutboxRefusal> {
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    if (typeof body.error === "string" && body.error) {
      return { error: body.error, code: typeof body.code === "string" ? body.code : undefined };
    }
  } catch {
    // Not JSON.
  }
  return { error: `The server answered ${res.status}.` };
}

/**
 * May this track be sent without the pilot asking? Not once the server has
 * refused it, and not under an account other than the one it was made under.
 */
export function mayAutoSend(item: OutboxItem, userId: string | null): boolean {
  return item.refused === null && mayBeSentBy(item, userId);
}

/** A signed-in request goes only under its own account. */
export function mayBeSentBy(item: OutboxItem, userId: string | null): boolean {
  return item.ownerUserId === null || item.ownerUserId === userId;
}

/** The sends in flight, by track: a second send of one joins the first. */
const sending = new Map<string, Promise<SendOutcome>>();

/**
 * Send one kept track. Sent: it leaves the outbox. Refused: it stays, with
 * the server's reason. No answer: it stays as it was.
 *
 * One send of a track at a time. "Send now" pressed while the app is already
 * sending that track gets the same outcome, and not a second receipt.
 */
export function sendOutboxItem(
  item: OutboxItem,
  opts: { storage?: Storage; fetch?: SendFetch; timeoutMs?: number } = {}
): Promise<SendOutcome> {
  const inFlight = sending.get(item.id);
  if (inFlight) return inFlight;
  const outcome = sendOnce(item, opts).finally(() => sending.delete(item.id));
  sending.set(item.id, outcome);
  return outcome;
}

async function sendOnce(
  item: OutboxItem,
  opts: { storage?: Storage; fetch?: SendFetch; timeoutMs?: number }
): Promise<SendOutcome> {
  const storage = "storage" in opts ? opts.storage : defaultStorage();
  const body = await readBody(item.id, storage);
  if (!body) return { kind: "gone" };
  const res = await postTrack(item, body, { fetch: opts.fetch, timeoutMs: opts.timeoutMs });
  if (!res) return { kind: "no-answer", item };
  if (res.ok) {
    const data: unknown = await res.json().catch(() => null);
    try {
      const cache = await storage?.open(OUTBOX_CACHE);
      await cache?.delete(keyOf(item.id));
    } catch {
      // It went; a copy left behind is answered as a duplicate next time.
    }
    tell({ type: "sent", item, data });
    return { kind: "sent", item, data };
  }
  const refused: OutboxItem = { ...item, refused: await refusalFrom(res) };
  try {
    const cache = await storage?.open(OUTBOX_CACHE);
    await cache?.put(keyOf(item.id), entryFor(refused, body));
  } catch {
    // Still listed as waiting; the next attempt is refused the same way.
  }
  tell({ type: "refused", item: refused });
  return { kind: "refused", item: refused };
}

let flushing: Promise<SendOutcome[]> | null = null;

/**
 * Send every kept track that may go by itself, oldest first. Stops at the
 * first that gets no answer: with no connection the rest would only wait
 * their turn to fail.
 *
 * One flush at a time in a tab; a second call joins the first. Two tabs may
 * still both send a track, and the second is answered as a duplicate.
 */
export function flushOutbox(
  userId: string | null,
  opts: { storage?: Storage; fetch?: SendFetch; timeoutMs?: number } = {}
): Promise<SendOutcome[]> {
  if (flushing) return flushing;
  const storage = "storage" in opts ? opts.storage : defaultStorage();
  flushing = (async () => {
    const outcomes: SendOutcome[] = [];
    for (const item of await listOutbox(storage)) {
      if (!mayAutoSend(item, userId)) continue;
      const outcome = await sendOutboxItem(item, { ...opts, storage });
      outcomes.push(outcome);
      if (outcome.kind === "no-answer") break;
    }
    return outcomes;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}
