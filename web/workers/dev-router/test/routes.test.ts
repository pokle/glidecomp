/**
 * The dev-router's whole job is a prefix table, and a prefix table is exactly
 * the kind of thing that looks right and silently drops one route. This pins
 * every path the local stack actually serves to the Worker that must answer it.
 *
 * It earns its keep: the first version of the table wrote the public-track
 * prefix as `/api/u/`, which — matched as `prefix + "/"` — could only ever have
 * matched `/api/u//…`. Every public track link 404'd, and it took a full e2e
 * run to notice.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import router from "../src/index";
import { compRefFromUrl } from "../src/comp-import-routes";

/** Stand-in bindings: each records the request and reports which one it was. */
function stubEnv() {
  const seen: Array<{ binding: string; url: string }> = [];
  const make = (binding: string) => ({
    fetch: (request: Request) => {
      seen.push({ binding, url: request.url });
      return Promise.resolve(new Response(binding));
    },
  });
  return {
    seen,
    env: {
      AUTH_API: make("AUTH_API"),
      COMPETITION_API: make("COMPETITION_API"),
      AIRSCORE_API: make("AIRSCORE_API"),
      MCP_API: make("MCP_API"),
      BROWSER_ERRORS: make("BROWSER_ERRORS"),
    },
  };
}

async function routeOf(path: string): Promise<string> {
  const { env } = stubEnv();
  const res = await router.fetch(
    new Request(`http://localhost:8790${path}`),
    env as never
  );
  return res.status === 404 ? "404" : await res.text();
}

describe("dev-router dispatch", () => {
  const cases: Array<[string, string]> = [
    // auth-api
    ["/api/auth/me", "AUTH_API"],
    ["/api/auth/dev-login", "AUTH_API"],
    ["/api/auth/api-key/create", "AUTH_API"],
    // competition-api — comps, tasks, scores
    ["/api/comp", "COMPETITION_API"],
    ["/api/comp/abcd", "COMPETITION_API"],
    ["/api/comp/abcd/task/efgh/score", "COMPETITION_API"],
    // competition-api — the signed-in user's own files
    ["/api/user/tracks", "COMPETITION_API"],
    ["/api/user/tasks/xyz", "COMPETITION_API"],
    // competition-api — public-by-link files. Distinct from /api/user, and the
    // one this table got wrong first time round.
    [`/api/u/some-pilot/track/${"a".repeat(64)}`, "COMPETITION_API"],
    ["/api/u/some-pilot/task/abc", "COMPETITION_API"],
    // competition-api — admin
    ["/api/admin/cache", "COMPETITION_API"],
    // competition-api — the CIVL rankings dump behind /civl-rankings.csv.
    // A whole path, not a prefix, and the only entry with a dot in it.
    ["/api/civl-rankings.csv", "COMPETITION_API"],
    // airscore-api
    ["/api/airscore/task/1/2", "AIRSCORE_API"],
    // auth-api — OAuth discovery at the origin root, for MCP clients
    ["/.well-known/oauth-authorization-server", "AUTH_API"],
    ["/.well-known/oauth-authorization-server/api/auth", "AUTH_API"],
    ["/.well-known/oauth-protected-resource/mcp", "AUTH_API"],
    ["/.well-known/openid-configuration/api/auth", "AUTH_API"],
    // mcp-api — the MCP endpoint
    ["/mcp", "MCP_API"],
    // browser-errors — errors from visitors' browsers
    ["/api/browser-errors", "BROWSER_ERRORS"],
    ["/api/reports", "BROWSER_ERRORS"],
    ["/api/csp-report", "BROWSER_ERRORS"],
  ];

  for (const [path, binding] of cases) {
    it(`${path} → ${binding}`, async () => {
      expect(await routeOf(path)).toBe(binding);
    });
  }

  it("query strings and methods don't affect dispatch", async () => {
    expect(await routeOf("/api/comp?limit=5")).toBe("COMPETITION_API");
  });

  it("passes the request through untouched", async () => {
    const { env, seen } = stubEnv();
    const url = "http://localhost:8790/api/comp/abcd/task/efgh/igc";
    await router.fetch(new Request(url, { method: "POST" }), env as never);
    expect(seen).toEqual([{ binding: "COMPETITION_API", url }]);
  });

  it("404s an unmapped path rather than guessing a worker", async () => {
    expect(await routeOf("/not-an-api-path")).toBe("404");
    expect(await routeOf("/api/unknown")).toBe("404");
  });
});

/**
 * The readiness contract, which the Playwright configs and the serve scripts
 * depend on: 200 ONLY when every Worker answers. A probe that goes green while
 * a sibling is still loading lets a test hit a loading Worker, and that kills
 * `wrangler dev` outright — see the comment on readiness() in src/index.ts.
 */
describe("dev-router readiness", () => {
  /** Bindings where each named worker fails instead of answering. */
  function envWith(broken: string[] = []) {
    const make = (binding: string) => ({
      fetch: () =>
        broken.includes(binding)
          ? Promise.reject(new Error("Network connection lost."))
          : Promise.resolve(new Response("ok")),
    });
    return {
      AUTH_API: make("AUTH_API"),
      COMPETITION_API: make("COMPETITION_API"),
      AIRSCORE_API: make("AIRSCORE_API"),
      MCP_API: make("MCP_API"),
      BROWSER_ERRORS: make("BROWSER_ERRORS"),
    };
  }

  async function probe(broken: string[] = []) {
    const res = await router.fetch(
      new Request("http://localhost:8790/__ready"),
      envWith(broken) as never
    );
    return { status: res.status, body: await res.json() };
  }

  it("200s when every Worker answers", async () => {
    const { status, body } = await probe();
    expect(status).toBe(200);
    expect(body).toEqual({
      ready: true,
      workers: {
        AUTH_API: "ok",
        COMPETITION_API: "ok",
        AIRSCORE_API: "ok",
        MCP_API: "ok",
        BROWSER_ERRORS: "ok",
      },
    });
  });

  it("503s while ANY single Worker is still loading, and names it", async () => {
    for (const worker of ["AUTH_API", "COMPETITION_API", "AIRSCORE_API", "MCP_API", "BROWSER_ERRORS"]) {
      const { status, body } = await probe([worker]);
      // 503 matters specifically: Playwright treats 200–403 as "server is up",
      // so anything in that range would end the wait early.
      expect(status).toBe(503);
      expect((body as { ready: boolean }).ready).toBe(false);
      expect((body as { workers: Record<string, string> }).workers[worker]).toBe(
        "Network connection lost."
      );
    }
  });

  it("treats a Worker's own 4xx as a sign of life, not a failure", async () => {
    // airscore-api 404s its own root; that still proves it is loaded.
    const env = {
      AUTH_API: { fetch: () => Promise.resolve(new Response("ok")) },
      COMPETITION_API: { fetch: () => Promise.resolve(new Response("ok")) },
      AIRSCORE_API: {
        fetch: () => Promise.resolve(new Response("nope", { status: 404 })),
      },
      // mcp-api 401s an unauthenticated probe, which is a sign of life too.
      MCP_API: { fetch: () => Promise.resolve(new Response("", { status: 401 })) },
      // browser-errors 405s a GET.
      BROWSER_ERRORS: { fetch: () => Promise.resolve(new Response(null, { status: 405 })) },
    };
    const res = await router.fetch(
      new Request("http://localhost:8790/__ready"),
      env as never
    );
    expect(res.status).toBe(200);
  });

  it("503s when a Worker answers but is erroring", async () => {
    const env = {
      AUTH_API: { fetch: () => Promise.resolve(new Response("ok")) },
      COMPETITION_API: {
        fetch: () => Promise.resolve(new Response("boom", { status: 500 })),
      },
      AIRSCORE_API: { fetch: () => Promise.resolve(new Response("ok")) },
      MCP_API: { fetch: () => Promise.resolve(new Response("ok")) },
      BROWSER_ERRORS: { fetch: () => Promise.resolve(new Response("ok")) },
    };
    const res = await router.fetch(
      new Request("http://localhost:8790/__ready"),
      env as never
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { workers: Record<string, string> };
    expect(body.workers.COMPETITION_API).toBe("status 500");
  });
});

describe("dev-router arrival lines", () => {
  // wrangler names a request only once it has answered, so the request a crash
  // cuts off is the one its log never shows. These lines are what the session
  // log in web/scripts/dev-workers.sh reads instead.
  const logged: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logged.push(args.join(" "));
  });
  afterEach(() => {
    logged.length = 0;
    spy.mockClear();
  });

  it("names a request on arrival, before any Worker sees it", async () => {
    const order: string[] = [];
    const env = {
      ...stubEnv().env,
      COMPETITION_API: {
        fetch: () => {
          order.push(`dispatched after ${logged.length} line(s)`);
          return Promise.resolve(new Response("ok"));
        },
      },
      DEV_ROUTER_LOG_ARRIVALS: "1",
    };
    await router.fetch(
      new Request("http://localhost:8790/api/comp/wuhu/task/wuhu/igc/dwnx?force=1", {
        method: "POST",
      }),
      env as never
    );
    // wrangler adds "[dev-router] " in front; dev-workers.sh matches the two.
    expect(logged).toEqual(["→ POST /api/comp/wuhu/task/wuhu/igc/dwnx?force=1"]);
    expect(order).toEqual(["dispatched after 1 line(s)"]);
  });

  it("says nothing unless dev-workers.sh asked for the lines", async () => {
    const { env } = stubEnv();
    await router.fetch(new Request("http://localhost:8790/api/comp"), env as never);
    expect(logged).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});

/**
 * Copying a competition in (docs/comp-transfer.md) is the one thing this
 * Worker does itself, with its own database and bucket bindings.
 */
describe("dev-router comp import", () => {
  const post = (path: string, env: unknown, init: RequestInit = {}) =>
    router.fetch(
      new Request(`http://localhost:8790${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        ...init,
      }),
      env as never
    );

  /** Bindings where auth-api says who is signed in. */
  function envSignedInAs(user: { id: string } | null) {
    const { env, seen } = stubEnv();
    return {
      seen,
      env: { ...env, AUTH_API: { fetch: () => Promise.resolve(Response.json({ user })) } },
    };
  }

  it("answers its own steps and passes none of them to a Worker", async () => {
    const { env, seen } = envSignedInAs(null);
    const res = await post("/api/dev/comp-import/connect", env);
    expect(res.status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("404s a step it does not have", async () => {
    const { env } = envSignedInAs({ id: "u1" });
    expect((await post("/api/dev/comp-import/nope", env)).status).toBe(404);
    expect((await post("/api/dev/comp-import/constructor", env)).status).toBe(404);
  });

  it("takes only a JSON POST, so no other site's form can start a copy", async () => {
    const { env } = envSignedInAs({ id: "u1" });
    const get = await router.fetch(
      new Request("http://localhost:8790/api/dev/comp-import/connect"),
      env as never
    );
    expect(get.status).toBe(405);
    const form = await post("/api/dev/comp-import/connect", env, {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "source_url=x",
    });
    expect(form.status).toBe(415);
  });

  it("refuses an address that is not a competition page, and names the field", async () => {
    const { env } = envSignedInAs({ id: "u1" });
    for (const source_url of ["not a url", "http://example.com/comp/a-kxue", "https://example.com/about"]) {
      const res = await post("/api/dev/comp-import/connect", env, {
        body: JSON.stringify({ source_url, redirect_uri: "http://localhost:3000/dev/import-comp" }),
      });
      expect(res.status, source_url).toBe(400);
      expect(((await res.json()) as { field?: string }).field, source_url).toBe("source_url");
    }
  });

  it("reads the competition out of a page address", () => {
    const ref = (url: string) => compRefFromUrl(new URL(url));
    expect(ref("https://glidecomp.com/comp/big-k-2026-kxue")).toBe("kxue");
    expect(ref("https://glidecomp.com/comp/kxue")).toBe("kxue");
    expect(ref("https://glidecomp.com/comp/big-k-2026-kxue/task/day-1-abcd")).toBe("kxue");
    expect(ref("https://glidecomp.com/comp/draft-vzuq_7hq2m9xk4rwd/scores")).toBe("vzuq_7hq2m9xk4rwd");
    expect(ref("https://glidecomp.com/comp/")).toBeNull();
    expect(ref("https://glidecomp.com/scoring/gap")).toBeNull();
    expect(ref("https://glidecomp.com/comp/Big-K-2026")).toBeNull();
  });

  it("declares the database, bucket and id alphabet competition-api declares", () => {
    const toml = (worker: string) =>
      readFileSync(join(import.meta.dir, "..", "..", worker, "wrangler.toml"), "utf8");
    const pick = (source: string, pattern: RegExp) => source.match(pattern)?.[1];
    const mine = toml("dev-router");
    const theirs = toml("competition-api");
    for (const pattern of [
      /^database_id = "(.+)"$/m,
      /^database_name = "(.+)"$/m,
      /^bucket_name = "(.+)"$/m,
      /^SQIDS_ALPHABET = "(.+)"$/m,
    ]) {
      expect(pick(theirs, pattern), String(pattern)).toBeDefined();
      expect(pick(mine, pattern), String(pattern)).toBe(pick(theirs, pattern));
    }
  });
});
