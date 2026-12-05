/**
 * Keeping `/submit` usable with no connection.
 *
 * The form a pilot opens where they have landed must still open when the
 * signal has gone: to read their file, and to keep the track to send later
 * (src/outbox.ts). The service worker (`public/sw.js`) keeps the page, the
 * list of open competitions and the build files the page runs on. It cannot
 * know which build files those are, so the page tells it, here, once it has
 * loaded them.
 *
 * Only this site's own `/assets/` files are named. Their names carry a
 * content hash, so a kept one is the same bytes for good; the worker ignores
 * anything else it is sent.
 *
 * Browser-only. Free of React, so a test can drive it.
 */

/** The message `public/sw.js` listens for. */
export const KEEP_SUBMIT_SHELL = "keep-submit-shell";

/** The header `public/sw.js` puts on an answer it served from what it kept. */
export const KEPT_HEADER = "X-GlideComp-Kept";

/**
 * The build files this page has loaded: what the browser fetched, and what
 * the document links to. Both are read because neither is complete alone — a
 * lazily loaded chunk is only in the first, and a long visit can fill the
 * browser's list of fetches before this page's files are added to it.
 */
export function loadedAssets(
  entries: readonly { name: string }[],
  linked: readonly string[],
  origin: string
): string[] {
  const paths = new Set<string>();
  for (const raw of [...entries.map((e) => e.name), ...linked]) {
    try {
      const url = new URL(raw, origin);
      if (url.origin === origin && url.pathname.startsWith("/assets/")) paths.add(url.pathname);
    } catch {
      // Not a URL: not kept.
    }
  }
  return [...paths].sort();
}

/**
 * Tell the service worker what `/submit` runs on, so it can keep it. Does
 * nothing with no service worker, and nothing offline: a page that was itself
 * served from the kept copy has nothing new to say.
 */
export function keepSubmitShell(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (navigator.onLine === false) return;
  void navigator.serviceWorker.ready
    .then((registration) => {
      const linked = [
        ...document.querySelectorAll<HTMLScriptElement>("script[src]"),
      ].map((el) => el.src);
      for (const el of document.querySelectorAll<HTMLLinkElement>(
        'link[rel="stylesheet"][href], link[rel="modulepreload"][href], link[rel="preload"][href]'
      )) {
        linked.push(el.href);
      }
      const urls = loadedAssets(
        performance.getEntriesByType("resource"),
        linked,
        window.location.origin
      );
      registration.active?.postMessage({ type: KEEP_SUBMIT_SHELL, urls });
    })
    .catch(() => {
      // No worker: the page still works wherever there is a connection.
    });
}
