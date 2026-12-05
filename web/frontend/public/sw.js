/**
 * GlideComp Service Worker
 *
 * Handles the Web Share Target API so that IGC / XCTSK files shared from other
 * apps on Android (XCTrack, SeeYou Navigator, the Files app) reach the page
 * that wants them. iOS Safari cannot be a share target.
 *
 * Flow:
 *  1. Android POSTs the shared files to /share-target (manifest.webmanifest).
 *     Nothing on the server answers that path — Pages says 405 — so this
 *     worker must be registered before the first share. Both the SPA
 *     (src/react/entry-client.tsx) and the analysis page register it, so it
 *     is in place on whichever page GlideComp was installed from.
 *  2. This worker stashes the files in a dedicated Cache Storage bucket and
 *     redirects:
 *       - ONE file that is not a task -> /submit?shared=1, where the Submit
 *         track form opens with that file already chosen (issue #800). This
 *         is the pilot who has just landed, and /submit works signed out.
 *       - a task (.xctsk) or several files -> /analysis.html?shared=1.
 *  3. The page reads the files from the cache (src/share-target.ts). /submit
 *     empties the bucket once the track is submitted; the next share empties
 *     it too.
 *
 * It also keeps ONE page usable with no connection: /submit, the form a pilot
 * opens where they have landed (docs/track-submission.md, "When there is no
 * signal"). The page tells this worker which files it loaded
 * (src/submit-shell.ts) and they are kept in SHELL_CACHE with the page itself
 * and the last list of open competitions. With no connection the form then
 * opens, reads the chosen file and keeps the track to send later
 * (src/outbox.ts).
 *
 * Nothing else is cached, and nothing is served from the cache while the
 * network answers, except the build's own files under /assets/: their names
 * carry a content hash, so a cached one is the same bytes for good.
 */

const SHARE_CACHE = 'share-target-files';
/** What /submit needs to open with no connection. Replaced whole, each visit. */
const SHELL_CACHE = 'submit-shell';
const SUBMIT_PATH = '/submit';
const OPEN_COMPS_PATH = '/api/comp/open-now';
/** How long a page load waits on a slow network before the kept copy is used. */
const SLOW_NETWORK_MS = 6000;
/** Marks an answer served from SHELL_CACHE, so the page knows it may be old. */
const KEPT_HEADER = 'X-GlideComp-Kept';

self.addEventListener('install', (event) => {
  // Every request this worker has no part in goes straight to the network
  // without waking it (the Service Worker static routing API, Chrome 123+).
  // Without that, every page load in every tab would start the worker only
  // for it to do nothing. The first rule that matches wins, so the three it
  // does have a part in come first:
  //
  //  - /submit and the list of open competitions reach the fetch handler,
  //    which asks the network and falls back to the kept copy;
  //  - a build file under /assets/ is read from the kept copies with no
  //    worker at all, and from the network when it is not among them.
  //
  // Where the API is missing or refuses a rule, the fetch handler below does
  // the same work and lets everything else through.
  try {
    if (event.addRoutes) {
      event.waitUntil(
        event
          .addRoutes([
            { condition: { urlPattern: SUBMIT_PATH, requestMethod: 'GET' }, source: 'fetch-event' },
            { condition: { urlPattern: OPEN_COMPS_PATH, requestMethod: 'GET' }, source: 'fetch-event' },
            {
              condition: { urlPattern: '/assets/*', requestMethod: 'GET' },
              source: { cacheName: SHELL_CACHE },
            },
            { condition: { requestMethod: 'GET' }, source: 'network' },
            { condition: { urlPattern: '/api/*' }, source: 'network' },
          ])
          .catch(() => {})
      );
    }
  } catch {
    // An unsupported condition throws synchronously in some versions.
  }
  // Activate immediately: nothing is cached until a page asks for it.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (url.pathname === '/share-target' && event.request.method === 'POST') {
    event.respondWith(handleShareTarget(event.request));
    return;
  }
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname === SUBMIT_PATH && event.request.mode === 'navigate') {
    // Kept under the bare path: the page is the same whatever its query says.
    // The page is NOT kept from here. It names the build files it runs on, so
    // it is only ever kept together with them (keepSubmitShell): a newer page
    // beside older files is a page that cannot start with no connection.
    event.respondWith(networkThenKept(event.request, SUBMIT_PATH, false));
  } else if (url.pathname === OPEN_COMPS_PATH) {
    // Data, tied to no build: the newest good answer is the one to keep.
    event.respondWith(networkThenKept(event.request, OPEN_COMPS_PATH, true));
  } else if (url.pathname.startsWith('/assets/')) {
    // Only where the static routes above are missing.
    event.respondWith(keptThenNetwork(event.request));
  }

  // All other requests fall through to the network (no offline caching).
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'keep-submit-shell' && Array.isArray(data.urls)) {
    event.waitUntil(keepSubmitShell(data.urls));
  }
});

/**
 * Ask the network, and use the kept copy only when no answer comes: the
 * request fails, the server answers 5xx, or SLOW_NETWORK_MS passes with a
 * kept copy to hand. With `keepAnswer`, a good answer is kept for next time.
 * Any failure of the cache itself is the network's answer, untouched.
 */
async function networkThenKept(request, key, keepAnswer) {
  let cache = null;
  let kept;
  try {
    cache = await caches.open(SHELL_CACHE);
    kept = await cache.match(key);
  } catch {
    // No cache: behave as though this worker were not here.
  }
  if (!cache) return fetch(request);

  const fromNetwork = fetch(request).then((response) => {
    // A redirect followed on the way cannot be handed to a later page load.
    if (keepAnswer && response.ok && !response.redirected && response.type === 'basic') {
      cache.put(key, response.clone()).catch(() => {});
    }
    return response;
  });
  if (!kept) return fromNetwork;

  // Made once: a response's body can be handed over only once.
  let keptAnswer = null;
  const asKept = () => (keptAnswer ??= markKept(kept));
  let timer;
  const tooSlow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(asKept()), SLOW_NETWORK_MS);
  });
  const answered = fromNetwork.then(
    (response) => {
      clearTimeout(timer);
      return response.status >= 500 ? asKept() : response;
    },
    () => {
      clearTimeout(timer);
      return asKept();
    }
  );
  return Promise.race([answered, tooSlow]);
}

/** A kept answer, saying that it is one. */
function markKept(response) {
  const headers = new Headers(response.headers);
  headers.set(KEPT_HEADER, '1');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** A build file: the kept copy if there is one, else the network. */
async function keptThenNetwork(request) {
  try {
    const cache = await caches.open(SHELL_CACHE);
    const kept = await cache.match(request);
    if (kept) return kept;
  } catch {
    // Fall through to the network.
  }
  return fetch(request);
}

/**
 * Keep what /submit loaded, in place of whatever was kept before: the page,
 * the build files it named, and the list of open competitions. Only this
 * site's own /assets/ files are taken from the page's list; the rest are
 * fixed here, so a page cannot ask for anything else to be kept.
 *
 * Fetched first and swapped in after, so a visit that loses its connection
 * part-way leaves the last complete copy as it was.
 */
async function keepSubmitShell(urls) {
  const wanted = new Set([SUBMIT_PATH, OPEN_COMPS_PATH]);
  for (const raw of urls) {
    try {
      const url = new URL(raw, self.location.origin);
      if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
        wanted.add(url.pathname);
      }
    } catch {
      // Not a URL: not kept.
    }
  }
  try {
    const fetched = await Promise.all(
      [...wanted].map(async (path) => {
        const response = await fetch(path);
        if (!response.ok || response.redirected) throw new Error(`cannot keep ${path}`);
        return [path, response];
      })
    );
    // The page names the scripts and styles of the build it belongs to. One
    // the running page did not report means the two are from different
    // builds: a deploy landed between that page's load and this fetch. Kept
    // together they would be a page that cannot start, so nothing is kept
    // this time and the next visit, on one build, replaces the copy.
    const page = fetched.find(([path]) => path === SUBMIT_PATH)[1];
    const html = await page.clone().text();
    for (const [, path] of html.matchAll(/["'](\/assets\/[^"'?#\s]+\.(?:js|css))["']/g)) {
      if (!wanted.has(path)) throw new Error(`the page names ${path}, which it did not load`);
    }
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(fetched.map(([path, response]) => cache.put(path, response)));
    for (const request of await cache.keys()) {
      if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
    }
  } catch {
    // Not kept this time. The last complete copy, if any, still stands.
  }
}

/**
 * Extract shared files from the POST body, stash them in Cache Storage,
 * and redirect to the page that takes them.
 */
async function handleShareTarget(request) {
  let files = [];
  try {
    const formData = await request.formData();
    files = formData.getAll('files').filter((f) => typeof f === 'object');
  } catch {
    // An unreadable share still opens the submit form, where the pilot can
    // choose the file by hand.
    return Response.redirect('/submit', 303);
  }

  const cache = await caches.open(SHARE_CACHE);

  // Clear any leftover shared files from a previous share.
  const existingKeys = await cache.keys();
  for (const key of existingKeys) {
    await cache.delete(key);
  }

  // Store each shared file as a cached response keyed by filename.
  // SEC-13: file.name comes from another app on the device via the Web Share
  // Target API. Strip CR/LF and other control chars before putting it in a
  // response header (would otherwise break header parsing), and URL-encode
  // the cache key so names with `?`, `#`, `..`, etc. round-trip safely.
  const names = [];
  for (const file of files) {
    const rawName = typeof file.name === 'string' ? file.name : 'shared-file';
    const safeName = rawName.replace(/[\x00-\x1f\x7f]/g, '') || 'shared-file';
    names.push(safeName);
    const response = new Response(file, {
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': safeName,
      },
    });
    await cache.put(`/shared-file/${encodeURIComponent(safeName)}`, response);
  }

  return Response.redirect(shareDestination(names), 303);
}

/**
 * Where a share goes, by what it carries. One track is a submission; a task
 * or a handful of tracks is something to look at. A single file with some
 * other name still goes to /submit: the form says plainly when a file is not
 * an IGC, and the pilot can choose another there.
 */
function shareDestination(names) {
  if (names.length === 0) return '/submit';
  if (names.length === 1 && !names[0].toLowerCase().endsWith('.xctsk')) {
    return '/submit?shared=1';
  }
  return '/analysis.html?shared=1';
}
