/**
 * `/home-tracks.svg`: the tracks on the home page's map, as an image
 * (web/frontend/src/home-map.ts). Of one task of a fixed competition, read
 * with no cookie. Kept in each Cloudflare location for as long as a browser
 * may keep it, because drawing it reads every track of the task.
 */
import { homeTracksResponse } from "../web/frontend/src/home-map";

interface Env {
  COMPETITION_API: Fetcher;
  HOME_MAP_COMP_ID?: string;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  const { searchParams: asked } = url;
  // `caches.default` is a Workers extension the DOM lib doesn't declare.
  const cache = (caches as unknown as { default: Cache }).default;
  // Only what the image depends on, so nothing else in an address can fill
  // the cache.
  const of = new URLSearchParams(["map", "winner", "scheme"].map((name) => [name, asked.get(name) ?? ""]));
  const key = new Request(`${url.origin}/__home-tracks/v1?${of}`);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit;
  const res = await homeTracksResponse(
    (path) => env.COMPETITION_API.fetch(new Request(`https://comp.internal${path}`)),
    asked,
    env.HOME_MAP_COMP_ID
  );
  if (res.ok) waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return res;
};
