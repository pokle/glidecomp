/**
 * The home page, with today's competitions in it, and the map of one task.
 *
 * Everything on the page is the prerendered file except the short list of
 * competitions and the map under it, which this puts into the HTML as it is
 * sent (web/frontend/src/home-comps.ts and home-map.ts say how they fit). It
 * costs no extra request: `/` already came through Functions for the
 * middleware's redirect.
 *
 * The visitor never waits for the list to see the page. Everything above it,
 * the headline and the buttons, is sent at once, and the rest follows when the
 * list is known: straight away from the edge cache, else after one call to
 * competition-api, else after LIST_DEADLINE_MS without it. A page without its
 * list keeps the sentence and the link to every competition. The map is asked
 * for at the same time and has the same deadline, and what is above it does
 * not wait for it. Without it the page is as built, with no gap.
 *
 * The list is read with no cookie, so it is the one every signed-out visitor
 * gets and a hidden competition is never in it. It is kept for a minute in
 * each Cloudflare location, so a competition that is hidden or deleted is off
 * the page within a minute. A list that could not be read is never kept. The
 * map is read and kept the same way.
 */
import {
  cutAtHomeMap,
  homeCompsOr,
  loadHomeComps,
  splitHomePage,
  type HomeComp,
} from "../web/frontend/src/home-comps";
import { HOME_MAP_COMP_ID, loadHomeMap } from "../web/frontend/src/home-map";

interface Env {
  COMPETITION_API: Fetcher;
  ASSETS: Fetcher;
  /** Another competition for the map, where the ids are not production's. */
  HOME_MAP_COMP_ID?: string;
}

const LIST_SECONDS = 60;
const LIST_DEADLINE_MS = 3000;

/** `load`'s answer from the edge cache, else from competition-api, and then
 * cached. `url` is never served: it is a name for the cache entry. Change it
 * when what is kept there changes. */
async function kept<T>(
  { env, url, waitUntil }: { env: Env; url: string; waitUntil: (p: Promise<unknown>) => void },
  load: (f: (path: string) => Promise<Response>) => Promise<T>
): Promise<T> {
  // `caches.default` is a Workers extension the DOM lib doesn't declare.
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit.json();
  const loaded = await load((path) =>
    env.COMPETITION_API.fetch(new Request(`https://comp.internal${path}`))
  );
  const entry = Response.json(loaded, {
    headers: { "Cache-Control": `public, max-age=${LIST_SECONDS}` },
  });
  waitUntil(cache.put(key, entry).catch(() => {}));
  return loaded;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { env } = context;
  const { origin } = new URL(context.request.url);

  const waitUntil = (p: Promise<unknown>) => context.waitUntil(p);
  const list = kept({ env, url: `${origin}/__home-comps/v1`, waitUntil }, loadHomeComps).catch(
    (err) => {
      console.error("home page competitions:", err);
      return null;
    }
  );
  const map = kept({ env, url: `${origin}/__home-map/v1`, waitUntil }, (f) =>
    loadHomeMap(f, env.HOME_MAP_COMP_ID || HOME_MAP_COMP_ID)
  ).catch((err) => {
    console.error("home page map:", err);
    return "";
  });
  // A slow answer misses this page but still fills the cache for the next.
  waitUntil(list);
  waitUntil(map);

  // Asked for afresh, without the visitor's If-None-Match: a 304 here would be
  // about the built file, and this page is not that file.
  const asset = await env.ASSETS.fetch(new Request(`${origin}/`));
  if (!asset.ok) return asset;
  const html = await asset.text();
  const headers = new Headers(asset.headers);
  for (const name of ["ETag", "Last-Modified", "Content-Length", "Content-Encoding"]) {
    headers.delete(name);
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");

  const page = splitHomePage(html);
  if (!page) {
    console.error("home page: no place for the competitions list in the built page");
    return new Response(html, { headers });
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(page.before));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LIST_DEADLINE_MS);
      });
      const comps: HomeComp[] | null = await Promise.race([list, late]);
      const { before, after } = cutAtHomeMap(page.after);
      controller.enqueue(encoder.encode(homeCompsOr(page.placeholder, comps) + before));
      if (after !== null) {
        const band = await Promise.race([map, late]);
        controller.enqueue(encoder.encode((band ?? "") + after));
      }
      clearTimeout(timer);
      controller.close();
    },
  });
  return new Response(body, { headers });
};
