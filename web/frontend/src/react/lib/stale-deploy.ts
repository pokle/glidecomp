/**
 * Recovering a tab that outlived a deploy.
 *
 * Every build names its code-split chunks by content hash
 * (`Dashboard-a1b2c3.js`), and a Cloudflare Pages deploy replaces the previous
 * one outright. A tab opened before a deploy is still running the old app, and
 * the first time it asks for a page it has not loaded yet — any `lazy()` route
 * in routes.tsx — it asks for a file that no longer exists. The import
 * rejects, and before AppErrorBoundary that left a blank page until the reader
 * thought to reload.
 *
 * A reload is the whole fix: it fetches the new app, whose chunk names match
 * the deployment. So it is done for the reader, once. A timestamp in
 * sessionStorage stops a loop — if the chunk is still missing straight after
 * a reload, reloading again will not help, and the error screen is shown
 * instead.
 *
 * Once the reload has started, the page is on its way out. Whatever else
 * fails in it before it goes (the same chunk, asked for by AppErrorBoundary or
 * an `await import()`) is part of the same stale tab: the boundary shows
 * "Loading…", and browser-errors.ts reports none of it.
 *
 * A failed import is not always a stale tab. Safari drops the imports still
 * loading when the page starts to leave for another, and they fail with the
 * same words. Reloading then cancels the way out: someone already signed in
 * who opened /signin was sent on, reloaded back to it, and sent on again
 * (issue #1058). So an import that fails as the page leaves reloads nothing.
 *
 * No `window` at module scope: routes.tsx imports the error boundary, which
 * imports this, and routes.tsx runs server-side for the SSR comp pages.
 */

const RELOADED_AT_KEY = "glidecomp:stale-deploy-reload";

/** A second failure within this long of the last reload is not a stale tab. */
const RELOAD_GUARD_MS = 30_000;

/**
 * How long after it starts to leave a page still counts as leaving. It has to
 * end: a download, or a navigation the reader stops, starts the same way and
 * leaves the page where it was.
 */
export const LEAVING_MS = 10_000;

/**
 * The browsers' own words for a dynamic import or CSS preload that failed.
 * Chrome: "Failed to fetch dynamically imported module: …". Firefox: "error
 * loading dynamically imported module: …". Safari: "Importing a module script
 * failed." Vite's CSS preload: "Unable to preload CSS for …".
 */
const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return CHUNK_ERROR.test(message);
}

/** This page load has started a reload for a new deploy. */
let reloading = false;

/**
 * Whether this page has started reloading for a new deploy. An error after
 * that is the stale tab on its way out, not a fault to report.
 */
export function isReloadingForNewDeploy(): boolean {
  return reloading;
}

/** When this page last started to leave for another (epoch ms). */
let leavingAt = -Infinity;

/**
 * Whether this page has just started to leave for another. An import that
 * fails now was dropped by the browser, not removed by a deploy.
 */
export function isLeavingPage(): boolean {
  return Date.now() - leavingAt < LEAVING_MS;
}

/**
 * A navigation has started. Not one within the app (React Router's
 * `pushState`) or a download, which keep the page, nor our own reload.
 *
 * The Navigation API's event, not `beforeunload`, which Safari on iOS has
 * never fired. A browser without the API (Safari before 26.2) reloads as if
 * the tab were stale.
 */
function onNavigate(event: NavigateEvent): void {
  if (reloading || event.destination.sameDocument || event.downloadRequest !== null) return;
  leavingAt = Date.now();
}

/**
 * Reload the page to pick up the new deploy, unless that was already tried in
 * the last RELOAD_GUARD_MS. Returns whether the page is on its way out: a
 * second failure in the same page load, after the reload has started, answers
 * true and does not reload twice, and so does one in a page that is leaving
 * for another. Without sessionStorage (blocked, private mode) there is no loop
 * guard, so it does not reload, and the caller shows the error screen instead.
 */
export function reloadForNewDeploy(
  reload: () => void = () => window.location.reload()
): boolean {
  if (typeof window === "undefined") return false;
  if (reloading || isLeavingPage()) return true;
  try {
    const last = Number(window.sessionStorage.getItem(RELOADED_AT_KEY));
    if (Number.isFinite(last) && Date.now() - last < RELOAD_GUARD_MS) return false;
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
  } catch {
    return false;
  }
  reloading = true;
  reload();
  return true;
}

/** Forget the reload or navigation this page started, as a fresh page load would. */
export function resetStaleDeployForTests(): void {
  reloading = false;
  leavingAt = -Infinity;
}

/**
 * Catch a failed chunk load at its source. Vite dispatches `vite:preloadError`
 * on window when a dynamic import or its CSS fails. Call once, from a client
 * entry.
 *
 * The event is never cancelled. Cancelling it stops the import throwing, but
 * the import then resolves to `undefined` (Vite's preload helper returns what
 * the cancelled handler returned), and the caller fails on that instead:
 * `lazyNamed()` read `undefined.SignIn` and AppErrorBoundary showed its
 * screen while the reload was starting (issue #1019). Left alone, the import
 * rejects with the browser's own chunk error, which AppErrorBoundary and
 * browser-errors.ts know is the reload under way.
 */
export function installStaleDeployReload(
  reload: () => void = () => window.location.reload()
): void {
  window.navigation?.addEventListener("navigate", onNavigate);
  window.addEventListener("vite:preloadError", () => {
    reloadForNewDeploy(reload);
  });
}
