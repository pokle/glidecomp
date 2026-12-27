import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, vi } from "vitest";

/**
 * Make a request to the worker with optional auth.
 *
 * @param method  HTTP method
 * @param path    URL path (e.g. "/api/comp")
 * @param options.body   JSON body (will be stringified)
 * @param options.user   User ID for auth cookie ("user-1", "user-2"), or null/undefined for anonymous
 */
export async function request(
  method: string,
  path: string,
  options: { body?: unknown; user?: string | null } = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (options.user) {
    headers["Cookie"] = `better-auth.test-user=${options.user}`;
  }

  return SELF.fetch(`https://test${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
}

/** Shorthand for authenticated requests as user-1 (the default test user). */
export function authRequest(
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  return request(method, path, { body, user: "user-1" });
}

/**
 * Create a comp and return its encoded ID.
 *
 * PUBLIC unless overridden. The API starts a comp hidden when `test` is
 * omitted, but most tests here read a comp as someone other than its admin,
 * which a hidden comp would answer with a 404.
 */
export async function createComp(
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const res = await authRequest("POST", "/api/comp", {
    name: "Test Comp",
    category: "hg",
    test: false,
    ...overrides,
  });
  const data = (await res.json()) as { comp_id: string };
  return data.comp_id;
}

/**
 * The day the bundled sample tracks were actually flown — Corryong Cup 2026
 * task 1, which vitest.config.ts loads as SAMPLE_IGC_FILES/SAMPLE_TASK_XCTSK.
 *
 * The default MUST match those tracks' HFDTE. Since track-quality.ts, the task
 * date is a scoring input: a task dated ten days off its own tracklogs is
 * exactly the fault the data-quality checks exist to catch, and every scoring
 * test would score a field of withheld pilots at zero.
 */
export const SAMPLE_TASK_DATE = "2026-01-05";

/** Create a task in a comp and return its encoded ID. */
export async function createTask(
  compId: string,
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const res = await authRequest("POST", `/api/comp/${compId}/task`, {
    name: "Test Task",
    task_date: SAMPLE_TASK_DATE,
    pilot_classes: ["open"],
    ...overrides,
  });
  const data = (await res.json()) as { task_id: string };
  return data.task_id;
}

/**
 * Upload binary data to a path with optional auth.
 * Used for IGC uploads where Content-Type is not JSON.
 */
export async function uploadRequest(
  path: string,
  body: ArrayBuffer | Uint8Array,
  options: { user?: string | null; headers?: Record<string, string> } = {}
): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.user) {
    headers["Cookie"] = `better-auth.test-user=${options.user}`;
  }
  return SELF.fetch(`https://test${path}`, {
    method: "POST",
    headers,
    body,
  });
}

/**
 * Submit a track anonymously — no cookie, identity in the headers.
 *
 * The value is percent-encoded exactly as the browser client encodes it, so a
 * non-ASCII identifier travels the same way here as in production.
 */
export function anonUploadRequest(
  compId: string,
  taskId: string,
  body: ArrayBuffer | Uint8Array,
  identifier: { kind: string; value: string }
): Promise<Response> {
  return uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc/open-submit`,
    body,
    {
      headers: {
        "x-pilot-ident-kind": identifier.kind,
        "x-pilot-ident": encodeURIComponent(identifier.value),
      },
    }
  );
}

/**
 * "None of these — register me as a new pilot", for the self-upload route.
 *
 * Needed whenever a test uploads as somebody who is NOT on the roster while
 * the comp HAS unclaimed registrations: the route refuses to guess in that
 * case (see `findEntry` in roster-entry.ts) and answers 409 identity_ambiguous instead of
 * silently creating a second entry for the same person. A fixture that means
 * "a genuinely different pilot" has to say so.
 */
export const AS_NEW_PILOT = { "x-comp-pilot": "new-pilot" };

/** A YYYY-MM-DD date `n` days from today, for endpoints that key off "now". */
export function isoDaysFromToday(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Run a file's tests, or a describe's, on the afternoon of the sample task.
 *
 * A track from somebody who is not signed in, or for another pilot, is taken
 * for two days after its task (`othersTooLate` in submission-gate.ts), and the
 * sample tracks were flown on one day in January. Only the clock is faked:
 * timers run as they always do.
 */
export function onTheTaskDay(at: string = `${SAMPLE_TASK_DATE}T06:00:00Z`): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(at) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** Clear all competition data between tests. */
export async function clearCompData(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM audit_log"),
    env.DB.prepare("DELETE FROM task_track_version"),
    env.DB.prepare("DELETE FROM task_track"),
    env.DB.prepare("DELETE FROM task_class"),
    env.DB.prepare("DELETE FROM task"),
    env.DB.prepare("DELETE FROM comp_pilot"),
    env.DB.prepare("DELETE FROM comp_admin"),
    env.DB.prepare("DELETE FROM comp_waypoints"),
    env.DB.prepare("DELETE FROM comp_area_features"),
    env.DB.prepare("DELETE FROM comp"),
    // After comp: from 7 January 2027 a trigger writes a row here for each one.
    env.DB.prepare("DELETE FROM comp_deletion"),
    env.DB.prepare("DELETE FROM pilot"),
    // The search index (migration 0026) mostly cascades away with its comps,
    // but the reindex queue is keyed by text and does not — left behind, it
    // makes the next test's first mutation do somebody else's work.
    env.DB.prepare("DELETE FROM search_doc"),
    env.DB.prepare("DELETE FROM search_dirty"),
    env.DB.prepare("DELETE FROM comp_map_dirty"),
    // Anonymous-submission budgets are keyed by comp/pilot/IP, not by comp id
    // alone, so they outlive the rows they were charged against and would make
    // one test's uploads count against the next one's.
    env.DB.prepare(`DELETE FROM "rateLimit"`),
    // Re-seed test users: the Cloudflare vitest pool uses per-test storage
    // isolation, which wipes the `user` table between tests. apply-migrations
    // only seeds at file-load time. INSERT OR REPLACE keeps rows idempotent.
    env.DB.prepare(
      `INSERT OR REPLACE INTO "user" (id, name, email, "createdAt", "updatedAt")
       VALUES (?, ?, ?, ?, ?)`
    ).bind("user-1", "Test Pilot", "pilot@test.com", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
    env.DB.prepare(
      `INSERT OR REPLACE INTO "user" (id, name, email, "createdAt", "updatedAt")
       VALUES (?, ?, ?, ?, ?)`
    ).bind("user-2", "Admin Two", "admin2@test.com", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
    env.DB.prepare(
      `INSERT OR REPLACE INTO "user" (id, name, email, username, "createdAt", "updatedAt")
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      "user-3",
      "Pilot Three",
      "pilot3@test.com",
      "pilot3",
      "2026-01-01T00:00:00Z",
      "2026-01-01T00:00:00Z"
    ),
    // Email is on the hardcoded super-admin allowlist (see src/super-admin.ts).
    env.DB.prepare(
      `INSERT OR REPLACE INTO "user" (id, name, email, "createdAt", "updatedAt")
       VALUES (?, ?, ?, ?, ?)`
    ).bind("user-super", "Super Admin", "tushar.pokle@gmail.com", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
  ]);
}

/**
 * A gzipped IGC that holds a flight — a few fixes at the equator/prime
 * meridian (where the equator test tasks sit) on SAMPLE_TASK_DATE.
 *
 * A file with no B records is a HARD `no-fixes` verdict since review
 * 2026-10-20 (2.2): it holds no flight, so it neither marks the pilot Landed
 * nor supersedes a manual flight. Tests about what an ACCEPTED upload does use
 * this; tests about the upload plumbing alone may still use a header-only file.
 */
export async function flightIgcPayload(
  /** The flight's day, "YYYY-MM-DD". A track is refused on any task of
   * another day, and one file on two tasks (track-day.ts), so a fixture
   * with two tasks needs a file for each. */
  day: string = SAMPLE_TASK_DATE,
  /** Another file of the same day's flight, for a test about replacing one. */
  n = 0
): Promise<Uint8Array> {
  const fixes = ["010000", "010010", "010020", "010030"].map(
    (t, i) => `B${t}0000000N0000${i}000EA0100001000`
  );
  const ddmmyy = `${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(2, 4)}`;
  const extra = n ? [`LGLIDECOMP TEST FLIGHT ${n}`] : [];
  const text = ["AXCT001Test", `HFDTE${ddmmyy}`, ...extra, ...fixes, ""].join("\r\n");
  const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Gzip IGC text, as the browser does before it uploads. */
export async function gzipIgc(text: string): Promise<Uint8Array> {
  const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A header-only IGC whose bytes differ from the `fakeIgcPayload()` the upload
 * tests declare, and from each other by `n` — for a test about REPLACING a
 * track.
 *
 * The same bytes again are not a replacement: the upload path answers them as
 * the submission that already happened and changes nothing
 * (`alreadySubmitted()` in src/track-upload.ts). A test that means "a pilot
 * uploads a corrected file" has to upload a different one.
 */
export function replacementIgcPayload(n = 1): Promise<Uint8Array> {
  return gzipIgc(`AXCT001Test\r\nHFDTE010126\r\nLGLIDECOMP TEST REPLACEMENT ${n}\r\n`);
}

/**
 * Run `fn` and count the D1 round trips made meanwhile: one per statement run
 * on its own (`first`, `all`, `run`, `raw`) and one per `batch()` or `exec()`,
 * however many statements it carries. In production each is a round trip to
 * the D1 primary, which is the cost a read route's latency is made of.
 *
 * Patches the binding's prototypes, which the worker under test shares with
 * this test (SELF runs in the same isolate), and restores them afterwards.
 * Work the request leaves running after its response (`waitUntil`) is
 * counted if it queries before `fn` resolves, so count requests that schedule
 * none.
 */
export async function countD1RoundTrips<T>(
  fn: () => Promise<T>
): Promise<{ result: T; roundTrips: number; log: string[] }> {
  const db = env.DB as unknown as Record<string, unknown>;
  const dbProto = Object.getPrototypeOf(db) as Record<string, unknown>;
  const stmtProto = Object.getPrototypeOf(env.DB.prepare("SELECT 1")) as Record<
    string,
    unknown
  >;
  const log: string[] = [];
  const restore: Array<() => void> = [];
  const wrap = (
    proto: Record<string, unknown>,
    method: string,
    describe: (self: unknown, args: unknown[]) => string
  ) => {
    const original = proto[method] as (...args: unknown[]) => unknown;
    proto[method] = function (this: unknown, ...args: unknown[]) {
      log.push(describe(this, args));
      return original.apply(this, args);
    };
    restore.push(() => {
      proto[method] = original;
    });
  };
  const sql = (self: unknown) =>
    String((self as { statement?: string }).statement ?? "").replace(/\s+/g, " ").slice(0, 60);
  for (const m of ["first", "all", "run", "raw"]) wrap(stmtProto, m, (self) => `${m}: ${sql(self)}`);
  wrap(dbProto, "batch", (_self, args) => {
    const statements = args[0] as unknown[];
    return `batch(${statements.length}): ${statements.map(sql).join(" | ")}`;
  });
  wrap(dbProto, "exec", () => "exec");
  try {
    const result = await fn();
    return { result, roundTrips: log.length, log };
  } finally {
    for (const r of restore) r();
  }
}
