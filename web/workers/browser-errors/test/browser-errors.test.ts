import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { handle, readCapped, type Env } from "../src/handler";
import { MAX_BODY_BYTES, MAX_REPORTS, logTitle, readBody, readReport } from "../src/report";

const URL_ = "https://glidecomp.com/api/browser-errors";

function limiter(allow = true): RateLimit & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    limit: ({ key }: RateLimitOptions) => {
      keys.push(key);
      return Promise.resolve({ success: allow });
    },
  };
}

function env(perVisitor = limiter(), allVisitors = limiter()): Env {
  return { PER_VISITOR: perVisitor, ALL_VISITORS: allVisitors };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_, {
    method: "POST",
    headers: {
      Origin: "https://glidecomp.com",
      "CF-Connecting-IP": "203.0.113.7",
      "User-Agent": "Mozilla/5.0 (iPhone) Safari",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const report = {
  kind: "error",
  name: "TypeError",
  message: "Cannot read properties of undefined (reading 'x')",
  stack: "TypeError: Cannot read…\n    at f (https://glidecomp.com/assets/app-a1.js:1:200)",
  source: "https://glidecomp.com/assets/app-a1.js:1:200",
  page: "/comp/cup-vzuq_7hq2m9xk4rwd/task/t-1",
  entry: "app",
  build: "abc1234",
  count: 3,
  firstSeen: Date.UTC(2026, 11, 12, 1, 2, 3),
  lastSeen: Date.UTC(2026, 11, 12, 1, 2, 9),
};

let errors: unknown[][];
let spy: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = [];
  spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args);
  });
});
afterEach(() => spy.mockRestore());

describe("POST /api/browser-errors", () => {
  test("writes one line per report and answers 204", async () => {
    const res = await handle(post({ reports: [report, { ...report, kind: "rejection" }] }), env());
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(errors).toHaveLength(2);
    const [title, json] = errors[0] as [string, string];
    expect(title).toBe("[browser-error] error TypeError: Cannot read properties of undefined (reading 'x')");
    const logged = JSON.parse(json);
    expect(logged).toMatchObject({
      kind: "error",
      page: "/comp/cup-vzuq_[key]/task/t-1",
      entry: "app",
      build: "abc1234",
      count: 3,
      firstSeen: "2026-12-12T01:02:03.000Z",
      userAgent: "Mozilla/5.0 (iPhone) Safari",
    });
  });

  test("masks share keys and URL queries in every field", async () => {
    await handle(
      post({
        reports: [
          {
            ...report,
            message: "Failed https://glidecomp.com/api/comp/vzuq_7hq2m9xk4rwd?code=secret",
            stack: "at x (https://glidecomp.com/comp/vzuq_7hq2m9xk4rwd/a.js?v=1:2:3)",
            page: "/comp/vzuq_7hq2m9xk4rwd?token=abc#top",
          },
        ],
      }),
      env()
    );
    const text = errors.flat().join("\n");
    expect(text).not.toContain("7hq2m9xk4rwd");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("token=abc");
    expect(JSON.parse((errors[0] as string[])[1]).page).toBe("/comp/vzuq_[key]");
  });

  test("skips entries that are not reports, keeps the rest", async () => {
    const res = await handle(post({ reports: [report, { kind: "nonsense", message: "x" }, 42, { kind: "error" }] }), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(1);
  });

  test.each([
    ["not JSON", "{"],
    ["an array", "[]"],
    ["no reports", { reports: [] }],
    ["too many reports", { reports: Array.from({ length: MAX_REPORTS + 1 }, () => report) }],
  ])("refuses %s with 400 and logs nothing", async (_, body) => {
    const res = await handle(post(body), env());
    expect(res.status).toBe(400);
    expect(errors).toHaveLength(0);
  });

  test("refuses a body over the cap with 413, without logging", async () => {
    const big = JSON.stringify({ reports: [{ ...report, stack: "x".repeat(MAX_BODY_BYTES) }] });
    const res = await handle(post(big), env());
    expect(res.status).toBe(413);
    expect(errors).toHaveLength(0);
  });

  test("a sendBeacon body (text/plain) is read the same", async () => {
    const res = await handle(post({ reports: [report] }, { "Content-Type": "text/plain;charset=UTF-8" }), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(1);
  });

  test("only POST, only at its path", async () => {
    expect((await handle(new Request(URL_), env())).status).toBe(405);
    expect((await handle(new Request("https://glidecomp.com/api/browser-errors/x", { method: "POST" }), env())).status).toBe(404);
  });
});

describe("who may send", () => {
  test.each([
    ["production", { Origin: "https://glidecomp.com" }],
    ["a branch preview", { Origin: "https://my-branch.glidecomp.pages.dev" }],
    ["localhost", { Origin: "http://localhost:3000" }],
    ["a dev tunnel", { Origin: "https://kestrel.glidecomp.com" }],
    ["a Referer when there is no Origin", { Origin: "", Referer: "https://glidecomp.com/comp/x" }],
  ])("accepts %s", async (_, headers) => {
    const res = await handle(post({ reports: [report] }, headers), env());
    expect(res.status).toBe(204);
  });

  test.each([
    ["another site", { Origin: "https://example.com" }],
    ["a look-alike", { Origin: "https://glidecomp.com.example.com" }],
    ["plain http on a subdomain", { Origin: "http://kestrel.glidecomp.com" }],
    ["no Origin and no Referer", { Origin: "" }],
  ])("refuses %s with 403", async (_, headers) => {
    const res = await handle(post({ reports: [report] }, headers), env());
    expect(res.status).toBe(403);
    expect(errors).toHaveLength(0);
  });
});

describe("flood limits", () => {
  test("counts each visitor by IP, then everyone together", async () => {
    const perVisitor = limiter();
    const allVisitors = limiter();
    await handle(post({ reports: [report] }), env(perVisitor, allVisitors));
    expect(perVisitor.keys).toEqual(["203.0.113.7"]);
    expect(allVisitors.keys).toEqual(["all"]);
  });

  test("a visitor over their limit gets 429 and spends nobody else's", async () => {
    const allVisitors = limiter();
    const res = await handle(post({ reports: [report] }), env(limiter(false), allVisitors));
    expect(res.status).toBe(429);
    expect(allVisitors.keys).toEqual([]);
    expect(errors).toHaveLength(0);
  });

  test("everyone over the ceiling gets 429", async () => {
    const res = await handle(post({ reports: [report] }), env(limiter(), limiter(false)));
    expect(res.status).toBe(429);
    expect(errors).toHaveLength(0);
  });

  test("a refused origin spends no allowance", async () => {
    const perVisitor = limiter();
    await handle(post({ reports: [report] }, { Origin: "https://example.com" }), env(perVisitor));
    expect(perVisitor.keys).toEqual([]);
  });
});

describe("readReport", () => {
  test("cuts every field to length", () => {
    const r = readReport({ ...report, message: "m".repeat(5000), stack: "s".repeat(50_000), name: "n".repeat(500) })!;
    expect(r.message).toHaveLength(500);
    expect(r.stack).toHaveLength(3000);
    expect(r.name).toHaveLength(100);
  });

  test("a count that is not a positive whole number is 1", () => {
    for (const count of [0, -4, 1.5, "7", null]) expect(readReport({ ...report, count })!.count).toBe(1);
    expect(readReport({ ...report, count: 1e12 })!.count).toBe(1_000_000);
  });

  test("a page that is not a path is dropped", () => {
    expect(readReport({ ...report, page: "https://evil.example/" })!.page).toBeNull();
  });

  test("unknown entries and bad times become null", () => {
    const r = readReport({ ...report, entry: "admin", firstSeen: "yesterday", lastSeen: 1e20 })!;
    expect(r.entry).toBeNull();
    expect(r.firstSeen).toBeNull();
    expect(r.lastSeen).toBeNull();
  });

  test("drops fields it does not know", () => {
    expect(readReport({ ...report, password: "hunter2" })).not.toHaveProperty("password");
  });
});

describe("logTitle", () => {
  test("names the error, so Issues groups one bug as one Issue", () => {
    const [a] = readBody(JSON.stringify({ reports: [report] }))!;
    const b = { ...a, message: "Something else" };
    expect(logTitle(a)).not.toBe(logTitle(b));
  });

  test("is short", () => {
    const [a] = readBody(JSON.stringify({ reports: [{ ...report, message: "x".repeat(500) }] }))!;
    expect(logTitle(a).length).toBeLessThan(260);
  });
});

describe("readCapped", () => {
  test("stops at the cap even without a Content-Length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const req = new Request(URL_, { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect(await readCapped(req, 4096)).toBeNull();
  });
});
