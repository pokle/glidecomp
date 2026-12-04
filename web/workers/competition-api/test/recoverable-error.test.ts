/**
 * POST /api/comp/recoverable-error — the browser's report of an error React
 * recovered from (a failed hydration above all). One log line, nothing
 * stored, and a hidden comp's share key never reaches the log.
 */
import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, test, vi } from "vitest";

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch("https://test/api/comp/recoverable-error", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/comp/recoverable-error", () => {
  afterEach(() => vi.restoreAllMocks());

  test("logs one line, with the share key masked and the query dropped", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post(
      {
        message: "Minified React error #418; visit https://react.dev/errors/418?args[]=text&args[]=",
        page: "/comp/draft-vzuq_7hq2m9xk4rwd/scores?class=open",
        componentStack: "\n    at time\n    at ScoreFreshness",
        build: "ceb0629",
      },
      { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari/604.1" }
    );
    expect(res.status).toBe(204);
    const lines = log.mock.calls.filter((c) => String(c[0]).startsWith("[recoverable-error]"));
    expect(lines).toHaveLength(1);
    const logged = JSON.parse(String(lines[0][1]));
    expect(logged).toMatchObject({
      message: expect.stringContaining("#418"),
      page: "/comp/draft-vzuq_[key]/scores",
      componentStack: expect.stringContaining("ScoreFreshness"),
      build: "ceb0629",
      userAgent: expect.stringContaining("iPhone"),
    });
    expect(String(lines[0][1])).not.toContain("7hq2m9xk4rwd");
  });

  test("refuses a report with no message, a body that is not an object, and a long body", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await post({ page: "/comp" })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect((await post([1, 2])).status).toBe(400);
    expect((await post({ message: "x".repeat(9000) })).status).toBe(413);
  });

  test("is not mistaken for a competition id", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Mounted ahead of /api/comp/:comp_id, which would answer 400 or 404.
    expect((await post({ message: "boom" })).status).toBe(204);
  });
});
