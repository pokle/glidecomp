/**
 * Reloading a tab that outlived a deploy — once, and never in a loop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installStaleDeployReload,
  isChunkLoadError,
  isReloadingForNewDeploy,
  reloadForNewDeploy,
  resetStaleDeployForTests,
} from "./stale-deploy";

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
    installStaleDeployReload(reload);
    // A cancelled event makes Vite's import resolve to undefined (#1019).
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
    expect(isReloadingForNewDeploy()).toBe(true);
    resetStaleDeployForTests();
  });
});
