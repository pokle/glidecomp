/**
 * Reloading a tab that outlived a deploy — once, and never in a loop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installStaleDeployReload,
  isChunkLoadError,
  isLeavingPage,
  isReloadingForNewDeploy,
  LEAVING_MS,
  reloadForNewDeploy,
  resetStaleDeployForTests,
} from "./stale-deploy";

let uninstall = () => {};

/** Install as a page's entry does, and take it out again after the test: a real page never does. */
function install(reload: () => void): void {
  const added = vi.spyOn(window, "addEventListener");
  installStaleDeployReload(reload);
  const calls = [...added.mock.calls];
  added.mockRestore();
  uninstall = () => {
    for (const [type, listener] of calls) window.removeEventListener(type, listener);
  };
}

afterEach(() => {
  uninstall();
  uninstall = () => {};
});

describe("isChunkLoadError", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://glidecomp.com/assets/Dashboard-a1b2.js",
    "error loading dynamically imported module: https://glidecomp.com/assets/Dashboard-a1b2.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/Settings-c3d4.css",
  ])("recognises %s", (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it("leaves every other error alone", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe("reloadForNewDeploy", () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetStaleDeployForTests();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reloads the first time", () => {
    const reload = vi.fn();
    expect(reloadForNewDeploy(reload)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not reload again straight after a reload, so it cannot loop", () => {
    const reload = vi.fn();
    reloadForNewDeploy(reload);
    resetStaleDeployForTests(); // the page that reload loaded
    vi.advanceTimersByTime(5_000);
    expect(reloadForNewDeploy(reload)).toBe(false);
    expect(isReloadingForNewDeploy()).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("answers that the reload is under way to a second failure in the same page, without reloading twice", () => {
    const reload = vi.fn();
    expect(isReloadingForNewDeploy()).toBe(false);
    reloadForNewDeploy(reload);
    expect(isReloadingForNewDeploy()).toBe(true);
    expect(reloadForNewDeploy(reload)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads again for a later deploy", () => {
    const reload = vi.fn();
    reloadForNewDeploy(reload);
    resetStaleDeployForTests();
    vi.advanceTimersByTime(60_000);
    expect(reloadForNewDeploy(reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload when there is nowhere to record the attempt", () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const reload = vi.fn();
    expect(reloadForNewDeploy(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("installStaleDeployReload", () => {
  it("starts the reload but never cancels Vite's event, so the import still rejects", () => {
    sessionStorage.clear();
    resetStaleDeployForTests();
    const reload = vi.fn();
    install(reload);
    // A cancelled event makes Vite's import resolve to undefined (#1019).
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
    expect(isReloadingForNewDeploy()).toBe(true);
    resetStaleDeployForTests();
  });
});

describe("a page leaving for another", () => {
  let reload: ReturnType<typeof vi.fn<() => void>>;

  /** The Navigation API's event, which jsdom does not have. */
  function navigate(
    to: { sameDocument?: boolean; downloadRequest?: string | null } = {}
  ): void {
    const { sameDocument = false, downloadRequest = null } = to;
    window.navigation.dispatchEvent(
      Object.assign(new Event("navigate"), { destination: { sameDocument }, downloadRequest })
    );
  }
  const failImport = () => window.dispatchEvent(new Event("vite:preloadError"));

  beforeEach(() => {
    sessionStorage.clear();
    resetStaleDeployForTests();
    vi.useFakeTimers();
    vi.stubGlobal("navigation", new EventTarget());
    reload = vi.fn<() => void>();
    install(reload);
  });
  afterEach(() => {
    resetStaleDeployForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not reload for an import the browser dropped, which would cancel the way out (#1058)", () => {
    navigate();
    failImport();
    expect(isLeavingPage()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    // On its way out all the same, so the boundary shows Loading.
    expect(reloadForNewDeploy(reload)).toBe(true);
    expect(isReloadingForNewDeploy()).toBe(false);
    // And the next page may still reload once, if it is a stale tab.
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    ["a route change within the app", { sameDocument: true }],
    ["a download", { downloadRequest: "" }],
  ])("still reloads after %s, which keeps the page", (_, to) => {
    navigate(to);
    failImport();
    expect(isLeavingPage()).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("still reloads when the page never left", () => {
    navigate();
    vi.advanceTimersByTime(LEAVING_MS);
    failImport();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not take its own reload for leaving", () => {
    reload.mockImplementation(() => navigate());
    failImport();
    expect(isReloadingForNewDeploy()).toBe(true);
    expect(isLeavingPage()).toBe(false);
  });
});

describe("a browser without the Navigation API", () => {
  it("still installs, and reloads as for a stale tab", () => {
    sessionStorage.clear();
    resetStaleDeployForTests();
    expect(window.navigation).toBeUndefined();
    const reload = vi.fn();
    install(reload);
    window.dispatchEvent(new Event("vite:preloadError"));
    expect(reload).toHaveBeenCalledOnce();
    resetStaleDeployForTests();
  });
});
