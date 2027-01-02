/**
 * Which competitions a caller may see: as a SQL fragment for a search, and as
 * a yes/no for a route handed one competition's id.
 *
 * A hidden (`test`) comp is never DISCOVERABLE except by its own admins (and
 * super admins): every endpoint that can name a competition it was not given
 * the id of — the comp list, the 404 page's lookup, the search box, the
 * sitemap — applies `visibleCompsFilter` or `test = 0`, or it becomes the way
 * to find a hidden competition.
 *
 * Given the id, a hidden comp can be READ by its admins and by anyone whose
 * link carries its share key (`hiddenFromViewer`, see share-key.ts). The id
 * alone opens nothing — ids are sequential in a public encoding, so knowing
 * one proves nothing. WRITES stay admin-only (`hiddenFromCaller`): a shared
 * link is for looking at a draft, not for changing it.
 */
import type { AuthUser } from "./env";
import { compAdminFrom, isCompAdmin, isSuperAdmin } from "./super-admin";
import { shareKeyMatches } from "./share-key";

/**
 * Whether a READ of a hidden competition must answer this caller as a missing
 * one: true unless the caller administers it or presented its share key.
 *
 * Every read route handed a comp id goes through this, so the rule cannot
 * drift between them. `key` is `c.var.ids.comp_key`, which `sqidsMiddleware`
 * splits off the comp-id segment; `comp.share_key` is the comp's own.
 *
 * `comp.is_admin`, when present, is the caller's admin flag already read with
 * the row (`readVisibleComp` below), and no query runs. Without it the flag
 * is looked up, and only for a hidden comp without a matching key.
 *
 * A wrong key is no worse than none: 404 in the route's own not-found wording,
 * exactly as for a comp that does not exist.
 */
export async function hiddenFromViewer(
  db: D1Database,
  compId: number,
  comp: { test: number | boolean; share_key?: string | null; is_admin?: boolean },
  user: Pick<AuthUser, "id" | "email"> | null | undefined,
  key: string | undefined
): Promise<boolean> {
  if (!comp.test) return false;
  if (shareKeyMatches(key, comp.share_key)) return false;
  if (comp.is_admin !== undefined) return !comp.is_admin;
  return !(await isCompAdmin(db, compId, user));
}

/** What a read route needs to apply `hiddenFromViewer` for its caller. */
type ReadContext = {
  env: { DB: D1Database };
  var: { user: Pick<AuthUser, "id" | "email"> | null; ids: { comp_key?: string } };
};

/**
 * One comp row with the caller's `comp_admin` row folded in as
 * `caller_has_admin_row`, so the visibility check and the admin check are one
 * query. `columns` are the comp columns the route needs, unqualified; `test`
 * and `share_key` are always read after them, because the gate needs them.
 * (Naming either in `columns` too is harmless, and keeps it in that place in
 * the row, which is the order a route that echoes the row serialises.)
 */
export function compRowStatement(
  db: D1Database,
  compId: number,
  user: Pick<AuthUser, "id"> | null | undefined,
  columns: string
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT ${columns}, test, share_key,
              EXISTS(SELECT 1 FROM comp_admin ca
                     WHERE ca.comp_id = c.comp_id AND ca.user_id = ?) AS caller_has_admin_row
       FROM comp c WHERE c.comp_id = ?`
    )
    .bind(user?.id ?? null, compId);
}

/**
 * Loads a competition for a READ route, applies `hiddenFromViewer`, and runs
 * the route's other reads in the same D1 round trip.
 *
 * Returns null when the comp does not exist, or when it is hidden and the
 * caller is neither an admin nor holding its share key; the route answers 404
 * for null, in its own wording. Otherwise returns the comp's `columns` plus
 * `test`, `share_key` and `is_admin` (the caller's admin flag, super admins
 * included, as `isCompAdmin` would answer it), and one result per statement in
 * `reads`, in order.
 *
 * `reads` must depend on nothing but the ids in the URL. They run in the same
 * `db.batch()` as the gate, so their rows are read before the gate has
 * decided — and are dropped, never returned, when it refuses. A read that
 * needs something only known after the gate belongs after this call.
 *
 * A route that reads nothing else still goes through here (with no `reads`),
 * so none of them can leave out the share key or the admin check.
 */
export async function readVisibleComp<C extends object = Record<string, unknown>>(
  c: ReadContext,
  compId: number,
  columns: string,
  ...reads: D1PreparedStatement[]
): Promise<{
  comp: C & { test: number; share_key: string | null; is_admin: boolean };
  rows: D1Result[];
} | null> {
  const [head, ...rows] = await c.env.DB.batch([
    compRowStatement(c.env.DB, compId, c.var.user, columns),
    ...reads,
  ]);
  const row = head.results[0] as
    | (Record<string, unknown> & { caller_has_admin_row: number })
    | undefined;
  if (!row) return null;
  const { caller_has_admin_row, ...fields } = row;
  const comp = {
    ...fields,
    is_admin: compAdminFrom(c.var.user, !!caller_has_admin_row),
  } as C & { test: number; share_key: string | null; is_admin: boolean };
  if (await hiddenFromViewer(c.env.DB, compId, comp, c.var.user, c.var.ids.comp_key)) {
    return null;
  }
  return { comp, rows };
}

/**
 * `readVisibleComp` for a route that needs only the comp's name, the
 * caller's admin flag and whether the comp is hidden: null when the caller
 * may not see the comp.
 */
export async function visibleComp(
  c: ReadContext,
  compId: number
): Promise<{ name: string; is_admin: boolean; hidden: boolean } | null> {
  const read = await readVisibleComp<{ name: string }>(c, compId, "name");
  return read && { name: read.comp.name, is_admin: read.comp.is_admin, hidden: !!read.comp.test };
}

/** The first row of one statement's result in a batch, or null. */
export function firstRow<T>(result: D1Result): T | null {
  return (result.results[0] as T | undefined) ?? null;
}

/** Every row of one statement's result in a batch. */
export function allRows<T>(result: D1Result): T[] {
  return result.results as T[];
}

/**
 * Whether a WRITE to a hidden `test` competition must answer this caller as a
 * missing one. Reads use `hiddenFromViewer` above, which also honours the
 * share key; this deliberately does not. A `test` comp is the organiser's own
 * staging area — a pre-publish rehearsal, a draft shared for feedback, or one
 * of the synthetic fixtures `docs/sample-data.md` seeds.
 *
 * The read routes have always gated on the flag, and so has the anonymous
 * submit; the WRITE routes did not (SEC-37/38), so any account that knew or
 * guessed the id could read a hidden roster through `registration/resolve` and
 * write a track, a manual flight or a pilot status into a hidden competition.
 * Being signed in is not a claim to a competition.
 *
 * A caller who fails this gets a 404 in the route's own not-found wording
 * rather than a 403, because "you may not" still says the competition exists.
 * `test` is precisely the flag that says it does not — to you.
 *
 * Admins are the exception the flag is for: an organiser rehearsing a
 * competition has to be able to run it, or the rehearsal proves nothing.
 */
export async function hiddenFromCaller(
  db: D1Database,
  compId: number,
  test: number | boolean,
  user: Pick<AuthUser, "id" | "email"> | null | undefined
): Promise<boolean> {
  if (!test) return false;
  return !(await isCompAdmin(db, compId, user));
}

/**
 * Whether this caller may write to the competition at all: it exists, and it
 * is not hidden from them (`hiddenFromCaller`). A route answers both failures
 * with the same 404, so a refusal does not say which it was.
 *
 * For a write route that needs nothing else from the comp's row. Whether the
 * caller may make this particular change is a separate question
 * (entry-rights.ts).
 */
export async function compOpenToWriter(
  db: D1Database,
  compId: number,
  user: Pick<AuthUser, "id" | "email">
): Promise<boolean> {
  const comp = await db
    .prepare("SELECT test FROM comp WHERE comp_id = ?")
    .bind(compId)
    .first<{ test: number }>();
  return !!comp && !(await hiddenFromCaller(db, compId, comp.test, user));
}

/**
 * SQL restricting a query to the comps this caller may see, plus its binds.
 * `compAlias` is the alias the `comp` table has in the caller's query.
 *
 * Mirrors the comp routes: everything non-`test`, plus the `test` comps the
 * caller administers (all of them, for a super admin).
 */
export async function visibleCompsFilter(
  db: D1Database,
  user: AuthUser | null,
  compAlias: string
): Promise<{ sql: string; binds: unknown[] }> {
  if (isSuperAdmin(user)) return { sql: "1 = 1", binds: [] };
  if (!user) return { sql: `${compAlias}.test = 0`, binds: [] };
  const rows = await db
    .prepare("SELECT comp_id FROM comp_admin WHERE user_id = ?")
    .bind(user.id)
    .all<{ comp_id: number }>();
  const ids = rows.results.map((r) => r.comp_id);
  if (ids.length === 0) return { sql: `${compAlias}.test = 0`, binds: [] };
  const placeholders = ids.map(() => "?").join(",");
  return {
    sql: `(${compAlias}.test = 0 OR ${compAlias}.comp_id IN (${placeholders}))`,
    binds: ids,
  };
}
