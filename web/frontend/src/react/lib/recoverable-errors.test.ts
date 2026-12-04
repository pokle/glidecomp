import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReport, reportRecoverableError, resetReportCount } from "./recoverable-errors";

describe("buildReport", () => {
  it("masks share keys and keeps only the path", () => {
    const report = buildReport(
      new Error("Minified React error #418 at /comp/draft-vzuq_7hq2m9xk4rwd"),
      "\n    at time",
      "/comp/draft-vzuq_7hq2m9xk4rwd/scores",
      "ceb0629"
    );
    expect(report).toEqual({
      message: "Minified React error #418 at /comp/draft-vzuq_[key]",
      page: "/comp/draft-vzuq_[key]/scores",
      componentStack: "\n    at time",
      build: "ceb0629",
    });
  });

  it("takes a thrown value that is not an Error", () => {
    expect(buildReport("boom", undefined, "/comp", "x").message).toBe("boom");
  });
});

describe("reportRecoverableError", () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));

  beforeEach(() => {
    resetReportCount();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("reportError", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockClear();
  });

  it("still hands the error to the console, as React's default does", () => {
    const error = new Error("#418");
    reportRecoverableError(error, {}, "x");
    expect(reportError).toHaveBeenCalledWith(error);
  });

  it("posts the report, and stops after three in one page load", () => {
    for (let i = 0; i < 5; i++) reportRecoverableError(new Error(`#${i}`), {}, "x");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/comp/recoverable-error");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(String(init.body))).toMatchObject({ message: "#0", build: "x" });
  });

  it("never throws, even when fetch does", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("offline");
    });
    expect(() => reportRecoverableError(new Error("#418"), {}, "x")).not.toThrow();
  });
});
