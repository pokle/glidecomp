/**
 * The home page, with today's competitions in it.
 *
 * Everything on the page is the prerendered file except the short list of
 * competitions, which this puts into the HTML as it is sent
 * (web/frontend/src/home-comps.ts says how the two fit). It costs no extra
 * request: `/` already came through Functions for the middleware's redirect.
 *
 * The visitor never waits for the list to see the page. Everything above it,
 * the headline and the buttons, is sent at once, and the rest follows when the
 * list is known: straight away from the edge cache, else after one call to
 * competition-api, else after LIST_DEADLINE_MS without it. A page without its
 * list keeps the sentence and the link to every competition.
 *
 * The list is read with no cookie, so it is the one every signed-out visitor
 * gets and a hidden competition is never in it. It is kept for a minute in
 * each Cloudflare location, so a competition that is hidden or deleted is off
 * the page within a minute. A list that could not be read is never kept.
 */
import {
  homeCompsOr,
  loadHomeComps,
  splitHomePage,
  type HomeComp,
} from "../web/frontend/src/home-comps";

interface Env {
  COMPETITION_API: Fetcher;
  ASSETS: Fetcher;
}

const LIST_SECONDS = 60;
const LIST_DEADLINE_MS = 3000;

/** The list from the edge cache, else from competition-api, and then cached. */
async function homeComps(
  env: Env,
  origin: string,
  waitUntil: (p: Promise<unknown>) => void
): Promise<HomeComp[]> {
  // `caches.default` is a Workers extension the DOM lib doesn't declare.
  const cache = (caches as unknown as { default: Cache }).default;
  // Never served: a name for the cache entry. Change it when HomeComp changes.
  const key = new Request(`${origin}/__home-comps/v1`);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit.json();
  const comps = await loadHomeComps((path) =>
    env.COMPETITION_API.fetch(new Request(`https://comp.internal${path}`))
  );
  const entry = Response.json(comps, {
    headers: { "Cache-Control": `public, max-age=${LIST_SECONDS}` },
  });
  waitUntil(cache.put(key, entry).catch(() => {}));
  return comps;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { env } = context;
  const { origin } = new URL(context.request.url);

  const list = homeComps(env, origin, (p) => context.waitUntil(p)).catch((err) => {
    console.error("home page competitions:", err);
    return null;
  });
  // A slow answer misses this page but still fills the cache for the next.
  context.waitUntil(list);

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
      const comps = await Promise.race([list, late]);
      clearTimeout(timer);
      controller.enqueue(encoder.encode(homeCompsOr(page.placeholder, comps) + page.after));
      controller.close();
    },
  });
  return new Response(body, { headers });
};
