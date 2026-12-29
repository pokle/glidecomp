/**
 * Browser errors: buffered in localStorage, sent when they can be, and never
 * a flood.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAILY_SEND_LIMIT,
  ENDPOINT,
  FIRST_BACKOFF_MS,
  MAX_AGE_MS,
  MAX_BATCH,
  MAX_BUFFERED,
  MAX_CAPTURES_PER_PAGE_LOAD,
  MIN_SEND_INTERVAL_MS,
  PAUSE_AFTER_429_MS,
  SEND_DELAY_MS,
  STARTUP_DELAY_MS,
  STORAGE_KEY,
  installBrowserErrorReporting,
  isNoise,
  reactRootErrorOptions,
  reportBrowserError,
  resetBrowserErrorsForTests,
  type BrowserErrorReport,
} from "./browser-errors";
import {
  installStaleDeployReload,
  LEAVING_MS,
  reloadForNewDeploy,
  resetStaleDeployForTests,
} from "./react/lib/stale-deploy";

type Sent = { reports: Omit<BrowserErrorReport, "id">[] };

let fetchMock: ReturnType<typeof vi.fn>;
let sent: Sent[];
let answer: () => Promise<Response>;

function buffered(): BrowserErrorReport[] {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{"reports":[]}').reports;
}

function stored(): { sentToday: number; pausedUntil: number; day: string } {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

function throwUncaught(error: unknown, filename = "https://glidecomp.com/assets/app-a1.js"): void {
  window.dispatchEvent(
    new ErrorEvent("error", {
      error,
      message: error instanceof Error ? error.message : String(error),
      filename,
      lineno: 1,
      colno: 200,
    })
  );
}

function rejectUnhandled(reason: unknown): void {
  const event = new Event("unhandledrejection") as Event & { reason: unknown };
  event.reason = reason;
  window.dispatchEvent(event);
}

function stubBeacon(fn: (url: string, body: string) => boolean): void {
  Object.defineProperty(navigator, "sendBeacon", { value: fn, configurable: true, writable: true });
}

function install(entry: "app" | "content" = "app"): void {
  installBrowserErrorReporting({ entry, build: "abc1234def" });
}

/** A new page load: module state gone, localStorage kept. */
function reload(): void {
  resetBrowserErrorsForTests();
  install();
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 12, 1, 0, 0) });
  localStorage.clear();
  window.history.replaceState(null, "", "/comp/cup-vzuq_7hq2m9xk4rwd/task/t-1?tab=scores");
  sent = [];
  answer = () => Promise.resolve(new Response(null, { status: 204 }));
  fetchMock = vi.fn((url: string, init: RequestInit) => {
    expect(url).toBe(ENDPOINT);
    sent.push(JSON.parse(init.body as string));
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  resetBrowserErrorsForTests();
  resetStaleDeployForTests();
  sessionStorage.clear();
  delete (navigator as { sendBeacon?: unknown }).sendBeacon;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("capturing", () => {
  it("buffers an uncaught error before anything is sent", () => {
    install();
    throwUncaught(new TypeError("x is undefined"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(buffered()).toEqual([
      expect.objectContaining({
        kind: "error",
        name: "TypeError",
        message: "x is undefined",
        source: "https://glidecomp.com/assets/app-a1.js:1:200",
        entry: "app",
        build: "abc1234def",
        count: 1,
      }),
    ]);
  });

  it("keeps the page's path without its query, and masks share keys", () => {
    install();
    throwUncaught(new Error("Failed /api/comp/vzuq_7hq2m9xk4rwd"));
    const [r] = buffered();
    expect(r.page).toBe("/comp/cup-vzuq_[key]/task/t-1");
    expect(r.message).toBe("Failed /api/comp/vzuq_[key]");
  });

  it("captures unhandled rejections, Error or not", () => {
    install();
    rejectUnhandled(new Error("load failed"));
    rejectUnhandled("plain string");
    rejectUnhandled({ code: 7 });
    expect(buffered().map((r) => [r.kind, r.message])).toEqual([
      ["rejection", "load failed"],
      ["rejection", "plain string"],
      ["rejection", 'Non-Error thrown: {"code":7}'],
    ]);
  });

  it("captures our own script failing to load, not someone else's", () => {
    install();
    const ours = document.createElement("script");
    ours.src = "/assets/Dashboard-a1b2.js";
    document.head.appendChild(ours);
    ours.dispatchEvent(new Event("error"));
    const theirs = document.createElement("script");
    theirs.src = "https://static.cloudflareinsights.com/beacon.min.js";
    document.head.appendChild(theirs);
    theirs.dispatchEvent(new Event("error"));
    expect(buffered().map((r) => [r.kind, r.message])).toEqual([
      ["resource", "Failed to load script /assets/Dashboard-a1b2.js"],
    ]);
  });

  it("reports by hand", () => {
    install();
    reportBrowserError(new Error("shown to the user, still a bug"));
    expect(buffered()).toHaveLength(1);
  });

  it("does nothing before it is installed", () => {
    // Handled here, so the test runner does not take it for a real one.
    const handled = (e: Event) => e.preventDefault();
    window.addEventListener("error", handled);
    throwUncaught(new Error("too early"));
    window.removeEventListener("error", handled);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("React's errors", () => {
  it("reports each kind with its component stack", () => {
    install();
    const options = reactRootErrorOptions();
    options.onCaughtError(new Error("caught"), { componentStack: "\n    at Page" });
    options.onUncaughtError(new Error("uncaught"), { componentStack: "\n    at Shell" });
    options.onRecoverableError(new Error("Minified React error #418"), { componentStack: "\n    at Scores" });
    expect(buffered().map((r) => [r.kind, r.message, r.componentStack])).toEqual([
      ["react-caught", "caught", "\n    at Page"],
      ["react-uncaught", "uncaught", "\n    at Shell"],
      ["react-recoverable", "Minified React error #418", "\n    at Scores"],
    ]);
  });

  it("does not report an error twice when React hands it on to window", () => {
    install();
    const error = new Error("#418");
    reactRootErrorOptions().onRecoverableError(error, {});
    throwUncaught(error);
    expect(buffered()).toHaveLength(1);
    expect(buffered()[0].count).toBe(1);
  });

  it("still shows the error in the console", () => {
    install();
    reactRootErrorOptions().onCaughtError(new Error("caught"), {});
    expect(console.error).toHaveBeenCalled();
  });
});

describe("noise", () => {
  it.each([
    ["a cross-origin script error", { message: "Script error." }],
    ["an extension's error", { message: "x", stack: "at y (chrome-extension://abc/content.js:1:1)" }],
    ["an extension's file", { message: "x", source: "moz-extension://abc/content.js:1:1" }],
    ["the ResizeObserver warning", { message: "ResizeObserver loop completed with undelivered notifications." }],
    ["an aborted fetch", { name: "AbortError", message: "The user aborted a request." }],
  ])("drops %s", (_, r) => {
    expect(isNoise(r)).toBe(true);
  });

  it("keeps a failed chunk load: once a reload has not fixed it, it is a fault", () => {
    expect(isNoise({ name: "TypeError", message: "Failed to fetch dynamically imported module: /assets/x.js" })).toBe(false);
  });

  it("drops everything once the page has started reloading for a new deploy", () => {
    install();
    expect(reloadForNewDeploy(() => {})).toBe(true);
    // The stale tab on its way out (#1019): the chunk, and what fails after it.
    reactRootErrorOptions().onCaughtError(
      new TypeError("Failed to fetch dynamically imported module: /assets/SignIn-a1.js"),
      {}
    );
    throwUncaught(new TypeError("Cannot read properties of undefined (reading 'SignIn')"));
    expect(buffered()).toHaveLength(0);
  });

  it("drops an import that failed as the page left for another, and nothing else", () => {
    vi.stubGlobal("navigation", new EventTarget());
    install();
    installStaleDeployReload(() => {});
    window.navigation.dispatchEvent(
      Object.assign(new Event("navigate"), {
        destination: { sameDocument: false },
        downloadRequest: null,
      })
    );
    // Safari drops the imports still loading (#1058).
    rejectUnhandled(new TypeError("Importing a module script failed."));
    expect(buffered()).toHaveLength(0);
    rejectUnhandled(new TypeError("x is undefined"));
    expect(buffered()).toHaveLength(1);
    // Still here: the page did not leave, so the file really is missing.
    vi.advanceTimersByTime(LEAVING_MS);
    rejectUnhandled(new TypeError("Importing a module script failed."));
    expect(buffered().map((r) => r.message)).toContain("Importing a module script failed.");
  });

  it("is not buffered", () => {
    install();
    throwUncaught("Script error.", "");
    expect(buffered()).toHaveLength(0);
  });
});

describe("sending", () => {
  it("sends after a short wait, then forgets what was sent", async () => {
    install();
    throwUncaught(new TypeError("a"));
    throwUncaught(new TypeError("b"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].reports.map((r) => r.message)).toEqual(["a", "b"]);
    expect(sent[0].reports[0]).not.toHaveProperty("id");
    expect(buffered()).toHaveLength(0);
    expect(stored().sentToday).toBe(2);
  });

  it("sends without cookies", async () => {
    install();
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST", credentials: "omit" });
  });

  it("keeps reports through a dropped connection, and tries again later", async () => {
    install();
    answer = () => Promise.reject(new TypeError("Load failed"));
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(buffered()).toHaveLength(1);

    answer = () => Promise.resolve(new Response(null, { status: 204 }));
    await vi.advanceTimersByTimeAsync(FIRST_BACKOFF_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(buffered()).toHaveLength(0);
  });

  it("keeps reports through a 5xx, and backs off further each time", async () => {
    install();
    answer = () => Promise.resolve(new Response(null, { status: 503 }));
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    await vi.advanceTimersByTimeAsync(FIRST_BACKOFF_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The next wait is twice the first.
    await vi.advanceTimersByTimeAsync(FIRST_BACKOFF_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(FIRST_BACKOFF_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(buffered()).toHaveLength(1);
  });

  it("drops a batch the server refuses (a 4xx is an answer)", async () => {
    install();
    answer = () => Promise.resolve(new Response(null, { status: 400 }));
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(buffered()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10 * FIRST_BACKOFF_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits while offline, and sends when the connection is back", async () => {
    install();
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(10 * SEND_DELAY_MS);
    expect(fetchMock).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(buffered()).toHaveLength(0);
  });

  it("sends what an earlier page load left, after this one has started", async () => {
    install();
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    throwUncaught(new Error("from the last page"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    onLine.mockRestore();

    reload();
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS);
    expect(sent[0].reports[0]).toMatchObject({ message: "from the last page", build: "abc1234def" });
  });

  it("hands what is waiting to sendBeacon when the page is hidden", () => {
    install();
    const beacon = vi.fn(() => true);
    stubBeacon(beacon);
    throwUncaught(new Error("a"));
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledWith(ENDPOINT, expect.stringContaining('"message":"a"'));
    expect(buffered()).toHaveLength(0);
  });

  it("keeps them for the next page load when the browser refuses the beacon", () => {
    install();
    stubBeacon(() => false);
    throwUncaught(new Error("a"));
    window.dispatchEvent(new Event("pagehide"));
    expect(buffered()).toHaveLength(1);
  });
});

describe("floods", () => {
  it("counts the same error again rather than adding it", async () => {
    install();
    const error = () => new TypeError("in a loop");
    for (let i = 0; i < 20; i++) throwUncaught(error());
    expect(buffered()).toHaveLength(1);
    expect(buffered()[0].count).toBe(20);
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(sent[0].reports[0].count).toBe(20);
  });

  it("stops capturing after MAX_CAPTURES_PER_PAGE_LOAD in one page load", () => {
    install();
    for (let i = 0; i < MAX_CAPTURES_PER_PAGE_LOAD + 100; i++) throwUncaught(new TypeError("loop"));
    expect(buffered()[0].count).toBe(MAX_CAPTURES_PER_PAGE_LOAD);
  });

  it("buffers at most MAX_BUFFERED reports, keeping the first", () => {
    install();
    for (let i = 0; i < MAX_BUFFERED + 10; i++) throwUncaught(new Error(`error ${i}`));
    const reports = buffered();
    expect(reports).toHaveLength(MAX_BUFFERED);
    expect(reports[0].message).toBe("error 0");
  });

  it("sends at most MAX_BATCH at a time, at most once every MIN_SEND_INTERVAL_MS", async () => {
    install();
    for (let i = 0; i < MAX_BUFFERED; i++) throwUncaught(new Error(`error ${i}`));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(sent).toHaveLength(1);
    expect(sent[0].reports).toHaveLength(MAX_BATCH);
    await vi.advanceTimersByTimeAsync(MIN_SEND_INTERVAL_MS - 1);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(2);
    // The rest go one batch per interval until the buffer is empty.
    const batches = Math.ceil(MAX_BUFFERED / MAX_BATCH);
    await vi.advanceTimersByTimeAsync(MIN_SEND_INTERVAL_MS * (batches - 2));
    expect(sent).toHaveLength(batches);
    expect(buffered()).toHaveLength(0);
  });

  it("sends no more than DAILY_SEND_LIMIT a day, and the rest the next day", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ reports: [], day: "2026-12-12", sentToday: DAILY_SEND_LIMIT - 1, pausedUntil: 0 })
    );
    install();
    throwUncaught(new Error("a"));
    throwUncaught(new Error("b"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(sent[0].reports.map((r) => r.message)).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(sent).toHaveLength(1);

    vi.setSystemTime(Date.UTC(2026, 11, 13, 0, 1));
    reload();
    await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS);
    expect(sent[1].reports.map((r) => r.message)).toEqual(["b"]);
  });

  it("goes quiet for a while when the server says 429, across page loads", async () => {
    install();
    answer = () => Promise.resolve(new Response(null, { status: 429 }));
    throwUncaught(new Error("a"));
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(buffered()).toHaveLength(0);

    answer = () => Promise.resolve(new Response(null, { status: 204 }));
    reload();
    throwUncaught(new Error("b"));
    await vi.advanceTimersByTimeAsync(PAUSE_AFTER_429_MS - SEND_DELAY_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS + 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent[1].reports.map((r) => r.message)).toEqual(["b"]);
  });

  it("forgets reports older than MAX_AGE_MS", () => {
    install();
    throwUncaught(new Error("old"));
    vi.setSystemTime(Date.now() + MAX_AGE_MS + 1);
    throwUncaught(new Error("new"));
    expect(buffered().map((r) => r.message)).toEqual(["new"]);
  });
});

describe("never breaks the page", () => {
  it("keeps reports in memory when localStorage refuses", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    install();
    expect(() => throwUncaught(new Error("a"))).not.toThrow();
    await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
    expect(sent[0].reports[0].message).toBe("a");
  });

  it("survives a buffer that is not what it expects", async () => {
    localStorage.setItem(STORAGE_KEY, '{"reports":[null, 7, {"id": 3}], "day": 9}');
    install();
    expect(() => throwUncaught(new Error("a"))).not.toThrow();
    expect(buffered().map((r) => r.message)).toEqual(["a"]);
  });
});
