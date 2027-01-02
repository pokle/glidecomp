import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { BAIDU_LANGUAGES } from "../src/crawler";
import { MAX_LINES_PER_REQUEST, handle, readCapped, type Env } from "../src/handler";
import { MAX_BODY_BYTES, MAX_REPORTS, logTitle, readBody, readReport } from "../src/report";
import { MAX_BROWSER_REPORTS } from "../src/browser-reports";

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

describe("a file that did not load", () => {
  const notLoaded = {
    ...report,
    kind: "resource",
    name: "ResourceError",
    message: "Failed to load link /assets/app-jM3k4Yn3.css",
  };
  /** The request as Cloudflare hands it over, with what it knows of the sender. */
  function withCf(request: Request, cf: Record<string, unknown>): Request {
    Object.defineProperty(request, "cf", { value: cf });
    return request;
  }

  test("is logged from a person's browser", async () => {
    for (const language of ["en-AU,en;q=0.9", "zh-CN,zh;q=0.9,en;q=0.8"]) {
      const request = post({ reports: [notLoaded] }, { "Accept-Language": language });
      expect((await handle(withCf(request, { verifiedBotCategory: "" }), env())).status).toBe(204);
    }
    expect(errors).toHaveLength(2);
  });

  test("is not logged from a crawler Cloudflare has verified", async () => {
    const request = post({ reports: [notLoaded] });
    const res = await handle(withCf(request, { verifiedBotCategory: "Search Engine Crawler" }), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(0);
  });

  test("is not logged from Baidu's renderer when it calls itself Chrome 99", async () => {
    const request = post(
      { reports: [notLoaded] },
      {
        "Accept-Language": BAIDU_LANGUAGES,
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.51 Safari/537.36",
      }
    );
    const res = await handle(withCf(request, { verifiedBotCategory: "" }), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(0);
  });

  test("does not take a crawler's other errors with it, or their place in the batch", async () => {
    const batch = [notLoaded, notLoaded, notLoaded, report];
    await handle(post({ reports: batch }, { "Accept-Language": BAIDU_LANGUAGES }), env());
    expect(errors).toHaveLength(1);
    expect((errors[0] as string[])[0]).toStartWith("[browser-error] error TypeError");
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

  test("counts an IPv6 visitor by its /64, so rotating addresses in it shares one allowance", async () => {
    const perVisitor = limiter();
    for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:ffff:0:0:9", "2001:0db8:0001:0002:abcd::"]) {
      await handle(post({ reports: [report] }, { "CF-Connecting-IP": ip }), env(perVisitor));
    }
    expect(new Set(perVisitor.keys)).toEqual(new Set(["2001:db8:1:2::/64"]));
  });

  test("writes at most MAX_LINES_PER_REQUEST lines from a full batch of our own reports", async () => {
    const batch = Array.from({ length: MAX_REPORTS }, (_, i) => ({ ...report, message: `error ${i}` }));
    const res = await handle(post({ reports: batch }), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(MAX_LINES_PER_REQUEST);
    expect((errors[0] as string[])[0]).toContain("error 0");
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

  const titleOf = (message: string) => {
    const [r] = readBody(JSON.stringify({ reports: [{ kind: "resource", name: "ResourceError", message }] }))!;
    return logTitle(r);
  };

  test("leaves out a built file's hash, so a new build is not a new Issue", () => {
    const title = "[browser-error] resource ResourceError: Failed to load link /assets/app-*.css";
    expect(titleOf("Failed to load link /assets/app-BFrp-HbB.css")).toBe(title);
    expect(titleOf("Failed to load link /assets/app--x_9ZkQa.css")).toBe(title);
    expect(titleOf("Failed to load link /_astro/Base.CvppkQhU.css")).toContain("/_astro/Base.*.css");
    expect(
      titleOf("Failed to fetch dynamically imported module: https://glidecomp.com/assets/pilot-score-DltMy06e.js"),
    ).toContain("https://glidecomp.com/assets/pilot-score-*.js");
  });

  test("keeps different files apart, and leaves other paths alone", () => {
    expect(titleOf("Failed to load script /assets/app-DltMy06e.js")).not.toBe(
      titleOf("Failed to load script /assets/replay-DltMy06e.js"),
    );
    expect(titleOf("Failed to load script /vendor/app-DltMy06e.js")).toContain("/vendor/app-DltMy06e.js");
  });

  test("the log line's JSON keeps the full file name", () => {
    const message = "Failed to load link /assets/app-BFrp-HbB.css";
    const [r] = readBody(JSON.stringify({ reports: [{ kind: "resource", message }] }))!;
    logTitle(r);
    expect(r.message).toBe(message);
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

// ── The browser's own reports ────────────────────────────────────────────────

describe("POST /api/reports", () => {
  let warnings: unknown[][];
  let warnSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    warnings = [];
    warnSpy = spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args);
    });
  });
  afterEach(() => warnSpy.mockRestore());

  /** A Reporting API delivery, which may carry no Origin at all. */
  function deliver(reports: unknown, path = "/api/reports", headers: Record<string, string> = {}): Request {
    return new Request(`https://glidecomp.com${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/reports+json", "CF-Connecting-IP": "203.0.113.7", ...headers },
      body: typeof reports === "string" ? reports : JSON.stringify(reports),
    });
  }

  const cspViolation = {
    type: "csp-violation",
    url: "https://glidecomp.com/comp/cup-vzuq_7hq2m9xk4rwd/scores?tab=1",
    age: 10,
    user_agent: "Mozilla/5.0 Chrome",
    body: {
      documentURL: "https://glidecomp.com/comp/cup-vzuq_7hq2m9xk4rwd/scores?tab=1",
      blockedURL: "https://tiles.example.net/1/2/3.png?key=secret",
      effectiveDirective: "img-src",
      disposition: "enforce",
      sourceFile: "https://glidecomp.com/assets/app-a1.js",
      lineNumber: 1,
      statusCode: 200,
      originalPolicy: "default-src 'self'",
    },
  };

  test("logs an enforced CSP violation as an error, named by directive and blocked origin", async () => {
    const res = await handle(deliver([cspViolation]), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(1);
    const [title, json] = errors[0] as [string, string];
    expect(title).toBe("[browser-report] csp-violation img-src https://tiles.example.net");
    const logged = JSON.parse(json);
    expect(logged).toMatchObject({
      type: "csp-violation",
      page: "/comp/cup-vzuq_[key]/scores",
      effectiveDirective: "img-src",
      lineNumber: 1,
      userAgent: "Mozilla/5.0 Chrome",
    });
    expect(json).not.toContain("secret");
    expect(json).not.toContain("7hq2m9xk4rwd");
    expect(logged).not.toHaveProperty("documentURL");
  });

  test("logs a report-only violation (Trusted Types) as a warning", async () => {
    const tt = {
      ...cspViolation,
      body: { ...cspViolation.body, effectiveDirective: "require-trusted-types-for", blockedURL: "trusted-types-sink", disposition: "report", sample: "Element innerHTML|<span>" },
    };
    await handle(deliver([tt]), env());
    expect(errors).toHaveLength(0);
    expect(warnings).toHaveLength(1);
    expect((warnings[0] as string[])[0]).toBe(
      "[browser-report] csp-violation (report-only) require-trusted-types-for trusted-types-sink"
    );
  });

  test("logs a crash and a Permissions-Policy violation, in Chrome's field names", async () => {
    await handle(
      deliver([
        { type: "crash", url: "https://glidecomp.com/replay", body: { reason: "oom", is_top_level: true, visibility_state: "visible" } },
        { type: "permissions-policy-violation", url: "https://glidecomp.com/analysis", body: { policyId: "camera", disposition: "enforce", message: "camera is not allowed" } },
      ]),
      env()
    );
    expect(errors.map((e) => (e as string[])[0])).toEqual([
      "[browser-report] crash oom",
      "[browser-report] permissions-policy-violation camera",
    ]);
    expect(JSON.parse((errors[0] as string[])[1])).toMatchObject({ page: "/replay", reason: "oom", is_top_level: true });
  });

  test("skips notices, other sites' pages and browser extensions", async () => {
    const res = await handle(
      deliver([
        { type: "deprecation", url: "https://glidecomp.com/", body: { id: "x", message: "old" } },
        { type: "intervention", url: "https://glidecomp.com/", body: { id: "y" } },
        { ...cspViolation, url: "https://evil.example/page" },
        { ...cspViolation, body: { ...cspViolation.body, blockedURL: "chrome-extension://abc/inject.js" } },
        { ...cspViolation, body: { ...cspViolation.body, sourceFile: "moz-extension://abc/content.js" } },
        "not a report",
      ]),
      env()
    );
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  test("skips code put into the page from outside, which names no file of ours", async () => {
    const res = await handle(
      deliver([
        // A tool driving an old Chrome ran `eval` from a script with no file (#1016).
        {
          ...cspViolation,
          body: { effectiveDirective: "script-src", blockedURL: "eval", disposition: "enforce", lineNumber: 4, columnNumber: 70 },
        },
        // The same script, seen by the report-only Trusted Types policy (#1018).
        {
          ...cspViolation,
          url: "https://glidecomp.com/analysis",
          body: {
            effectiveDirective: "require-trusted-types-for",
            blockedURL: "trusted-types-sink",
            disposition: "report",
            sample: "eval|() => {\n  utils.preloadCache()\n}",
            lineNumber: 4,
          },
        },
      ]),
      env()
    );
    expect(res.status).toBe(204);
    // A Firefox extension or userscript adding an inline script (#1017).
    await handle(
      deliver(
        {
          "csp-report": {
            "document-uri": "https://glidecomp.com/about/",
            "blocked-uri": "inline",
            "violated-directive": "script-src-elem",
            "source-file": "sandbox eval code",
            "line-number": 1060,
            disposition: "enforce",
          },
        },
        "/api/reports",
        { "Content-Type": "application/csp-report" }
      ),
      env()
    );
    expect(errors).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  test("still logs an eval refused in a file of ours, and an image with no file", async () => {
    await handle(
      deliver([
        { ...cspViolation, body: { ...cspViolation.body, effectiveDirective: "script-src", blockedURL: "eval" } },
        // Markup, not script, asked for this image: the browser names no file.
        { ...cspViolation, body: { ...cspViolation.body, sourceFile: undefined } },
      ]),
      env()
    );
    expect(errors.map((e) => (e as string[])[0])).toEqual([
      "[browser-report] csp-violation script-src eval",
      "[browser-report] csp-violation img-src https://tiles.example.net",
    ]);
  });

  test("reads CSP's older report-uri shape, as Firefox sends it", async () => {
    const res = await handle(
      deliver(
        {
          "csp-report": {
            "document-uri": "https://glidecomp.com/about?x=1",
            "blocked-uri": "inline",
            "violated-directive": "script-src-elem",
            "source-file": "https://glidecomp.com/about",
            "line-number": 12,
            disposition: "enforce",
          },
        },
        "/api/reports",
        { "Content-Type": "application/csp-report", "User-Agent": "Mozilla/5.0 Firefox/150.0" }
      ),
      env()
    );
    expect(res.status).toBe(204);
    const [title, json] = errors[0] as [string, string];
    expect(title).toBe("[browser-report] csp-violation script-src-elem inline");
    expect(JSON.parse(json)).toMatchObject({ page: "/about", lineNumber: 12, userAgent: "Mozilla/5.0 Firefox/150.0" });
  });

  test("still reads reports sent to the old /api/csp-report", async () => {
    const res = await handle(deliver([cspViolation], "/api/csp-report"), env());
    expect(res.status).toBe(204);
    expect(errors).toHaveLength(1);
  });

  test("merges the same fault into one line, counting at most MAX_BROWSER_REPORTS", async () => {
    await handle(deliver(Array.from({ length: MAX_BROWSER_REPORTS + 5 }, () => cspViolation)), env());
    expect(errors).toHaveLength(1);
    expect(JSON.parse((errors[0] as string[])[1]).count).toBe(MAX_BROWSER_REPORTS);
  });

  test("writes at most MAX_LINES_PER_REQUEST lines from a delivery of different faults", async () => {
    const faults = Array.from({ length: MAX_BROWSER_REPORTS }, (_, i) => ({
      ...cspViolation,
      body: { ...cspViolation.body, blockedURL: `https://host${i}.example/x.png` },
    }));
    await handle(deliver(faults), env());
    expect(errors).toHaveLength(MAX_LINES_PER_REQUEST);
    expect((errors[0] as string[])[0]).toBe("[browser-report] csp-violation img-src https://host0.example");
    expect(JSON.parse((errors[0] as string[])[1]).count).toBe(1);
  });

  test("keeps the body's fields to a few, each cut to length", async () => {
    const body: Record<string, string> = { effectiveDirective: "img-src", blockedURL: "x".repeat(5000) };
    for (let i = 0; i < 40; i++) body[`extra${i}`] = "y";
    await handle(deliver([{ ...cspViolation, body }]), env());
    const logged = JSON.parse((errors[0] as string[])[1]);
    expect(Object.keys(logged).length).toBeLessThanOrEqual(16 + 4);
    expect(logged.blockedURL.length).toBeLessThanOrEqual(301);
  });

  test("refuses another site's Origin, but not a delivery with none", async () => {
    expect((await handle(deliver([cspViolation], "/api/reports", { Origin: "https://evil.example" }), env())).status).toBe(403);
    expect((await handle(deliver([cspViolation], "/api/reports", { Origin: "https://glidecomp.com" }), env())).status).toBe(204);
    expect((await handle(deliver([cspViolation]), env())).status).toBe(204);
  });

  test("refuses a body that is neither shape with 400", async () => {
    expect((await handle(deliver({ hello: 1 }), env())).status).toBe(400);
    expect((await handle(deliver("{"), env())).status).toBe(400);
  });

  test("is rate-limited like our own reports", async () => {
    expect((await handle(deliver([cspViolation]), env(limiter(false)))).status).toBe(429);
    expect(errors).toHaveLength(0);
  });

  test("allows a larger body than our own reports, still capped", async () => {
    const big = JSON.stringify([{ ...cspViolation, body: { ...cspViolation.body, sample: "s".repeat(40_000) } }]);
    expect((await handle(deliver(big), env())).status).toBe(204);
    const huge = JSON.stringify([{ ...cspViolation, body: { ...cspViolation.body, sample: "s".repeat(70_000) } }]);
    expect((await handle(deliver(huge), env())).status).toBe(413);
  });
});

describe("readCapped, counted in bytes", () => {
  test("refuses a declared length over the cap without reading", async () => {
    const req = new Request(URL_, { method: "POST", body: "x".repeat(100), headers: { "content-length": "100" } });
    expect(await readCapped(req, 64)).toBeNull();
    expect(req.bodyUsed).toBe(false);
  });

  test("counts bytes, not characters", async () => {
    // 40 three-byte characters: 40 characters, 120 bytes.
    const req = new Request(URL_, { method: "POST", body: "€".repeat(40) });
    expect(await readCapped(req, 64)).toBeNull();
  });
});
