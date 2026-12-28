/**
 * The home page, with today's competitions in it, and the map of one task.
 *
 * Everything on the page is the prerendered file except the map behind the
 * headline and the short list of competitions under it, which this puts into
 * the HTML as it is sent (web/frontend/src/home-map.ts and home-comps.ts say
 * how they fit). It costs no extra request: `/` already came through Functions
 * for the middleware's redirect.
 *
 * The visitor never waits for either to see the page. The headline and the
 * button are sent at once. Then the map, and then the list and the rest, each
 * when it is known: straight away from the edge cache, else after competition-api
 * has answered, else after its deadline without it. A page without its list
 * keeps the sentence and the link to every competition.
 *
 * The headline is a card over the map, or stands on the page by itself when
 * there is no map, and it is sent before this knows which. So a map that is
 * not in the edge cache is promised, and the hero is laid out for it: the
 * headline then stays where it is when the map arrives. Only where a promised
 * map does not come is the hero laid out again. "No map" is an answer too and
 * is kept, so the next visitors have the plain hero from the start.
 *
 * The list is read with no cookie, so it is the one every signed-out visitor
 * gets and a hidden competition is never in it. It is kept for a minute in
 * each Cloudflare location, so a competition that is hidden or deleted is off
 * the page within a minute. A list that could not be read is never kept. The
 * map is read and kept the same way.
 */
import {
  cutAtHomeMap,
  HOME_MAP_NONE,
  homeCompsOr,
  loadHomeComps,
  overHomeMap,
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
/** Shorter, because the list is under the map and waits for it. Both are asked
 * for at once, and in December 2026 the map took 0.2 s. */
const MAP_DEADLINE_MS = 1000;

/** `load`'s answer from the edge cache (`cached`, undefined when it is not
 * there), else from competition-api, and then cached (`value`). `url` is never
 * served: it is a name for the cache entry. Change it when what is kept there
 * changes. */
function kept<T>(
  { env, url, waitUntil }: { env: Env; url: string; waitUntil: (p: Promise<unknown>) => void },
  load: (f: (path: string) => Promise<Response>) => Promise<T>
): { cached: Promise<T | undefined>; value: Promise<T> } {
  // `caches.default` is a Workers extension the DOM lib doesn't declare.
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url);
  const cached = cache
    .match(key)
    .then((hit) => hit?.json() as Promise<T> | undefined)
    .catch(() => undefined);
  const value = cached.then(async (hit) => {
    if (hit !== undefined) return hit;
    const loaded = await load((path) =>
      env.COMPETITION_API.fetch(new Request(`https://comp.internal${path}`))
    );
    const entry = Response.json(loaded, {
      headers: { "Cache-Control": `public, max-age=${LIST_SECONDS}` },
    });
    waitUntil(cache.put(key, entry).catch(() => {}));
    return loaded;
  });
  return { cached, value };
}

/** `answer`, or null when it takes longer than this. */
function within<T>(ms: number, answer: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { env } = context;
  const { origin } = new URL(context.request.url);

  const waitUntil = (p: Promise<unknown>) => context.waitUntil(p);
  const list = kept({ env, url: `${origin}/__home-comps/v1`, waitUntil }, loadHomeComps).value.catch(
    (err) => {
      console.error("home page competitions:", err);
      return null;
    }
  );
  const keptMap = kept({ env, url: `${origin}/__home-map/v2`, waitUntil }, (f) =>
    loadHomeMap(f, env.HOME_MAP_COMP_ID || HOME_MAP_COMP_ID)
  );
  const map = keptMap.value.catch((err) => {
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
      const send = (part: string) => controller.enqueue(encoder.encode(part));
      // Both clocks start now.
      const [inTime, listInTime] = [within(MAP_DEADLINE_MS, map), within(LIST_DEADLINE_MS, list)];
      const hero = cutAtHomeMap(page.before);
      if (!hero) {
        console.error("home page: no place for the map in the built page");
        send(page.before);
      } else if ((await keptMap.cached) === "") {
        send(hero.headline + hero.after);
      } else {
        send(overHomeMap(hero.headline));
        send(((await inTime) || HOME_MAP_NONE) + hero.after);
      }
      const comps: HomeComp[] | null = await listInTime;
      send(homeCompsOr(page.placeholder, comps) + page.after);
      controller.close();
    },
  });
  return new Response(body, { headers });
};
