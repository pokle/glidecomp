import type { SessionUser } from "@glidecomp/worker-kit/session-cookie";
import type { EmailSendBinding } from "./track-notice-email";

export type Env = {
  DB: D1Database;
  R2: R2Bucket;
  AUTH_API: Fetcher;
  AIRSCORE_API: Fetcher;
  SQIDS_ALPHABET: string;
  glidecomp_scores_cache: KVNamespace;
  /**
   * The base map bucket: the map tiles a competition's map picture is painted
   * from, and the pictures (comp-map.ts). The results record's own bucket.
   * Optional: with none, or an empty one, no picture is painted.
   */
  BASE_MAP?: R2Bucket;
  /** Local development only (.dev.vars): a PMTiles address to paint map
   * pictures from, with terrain from the AWS registry. Production reads its
   * own copies out of BASE_MAP. */
  COMP_MAP_PMTILES?: string;
  /**
   * Cloudflare Email Service, for the "your track was replaced" notice.
   * Optional: absent in local dev and in the worker tests, where sending
   * no-ops rather than needing a mail mock.
   */
  EMAIL?: EmailSendBinding;
  /** The canonical site origin, used to build links inside emails. */
  SITE_ORIGIN?: string;
};

/** Who is signed in — the same shape whether the session cookie cache or the
 * `/me` hop answered (see toSessionUser). `via` is set when the request came
 * from an organiser's connected assistant rather than the organiser's own
 * session: the client's name, which audit() adds to the public log line
 * (docs/2026-10-24-mcp-oauth-plan.md §4). */
export type AuthUser = SessionUser & { via?: string };

/**
 * The route-parameter ids `sqidsMiddleware` decodes off the path.
 *
 * All optional because one shape covers every route: a handler reads the ids
 * its own path actually declares (`c.var.ids.comp_id!`), and narrowing the
 * type per route bought nothing except twenty near-identical declarations.
 */
export interface RouteIds {
  comp_id?: number;
  task_id?: number;
  comp_pilot_id?: number;
  /** A hidden comp's share key, when the `comp_id` segment carried one
   * (`vzuq_7hq2m9xk4rwd`, see share-key.ts). Read only by
   * `hiddenFromViewer()`. */
  comp_key?: string;
}

/**
 * A route's Hono environment, named by its AUTH POSTURE.
 *
 * Every route file used to declare its own `type Variables` / `type HonoEnv`
 * pair — 41 of them across 20 files, mostly identical. Collapsing them to one
 * type would have been wrong: the differences that DID exist were real, and
 * all of them were about whether `c.var.user` can be null. So there are three
 * names instead of one, and which one a file picks says what middleware it
 * runs, rather than restating a bag of fields.
 */
export type AuthedEnv = {
  Bindings: Env;
  Variables: { user: AuthUser; ids: RouteIds };
};

/** Behind `optionalAuth`: signed in and signed out are both real answers. */
export type PublicEnv = {
  Bindings: Env;
  Variables: { user: AuthUser | null; ids: RouteIds };
};

/**
 * No auth middleware at all — a cookie must not change the answer, or the
 * route's behaviour becomes two routes. `c.var.user` is not readable here.
 */
export type AnonEnv = {
  Bindings: Env;
  Variables: { ids: RouteIds };
};

/**
 * No auth and no decoded path ids — a public route that reads only its own
 * query string.
 */
export type BareEnv = { Bindings: Env };
