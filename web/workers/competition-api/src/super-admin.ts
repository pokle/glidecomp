import type { AuthUser } from "./env";
import { SUPER_ADMIN_EMAILS, isSuperAdminEmail } from "@glidecomp/worker-kit/super-admin";

/**
 * The super-admin list lives in @glidecomp/worker-kit, because auth-api's
 * `/me` and the SSR user must agree with this worker about who is on it.
 * Every listed account is treated as an admin of *every* competition — the
 * per-comp `comp_admin` table is not consulted for them.
 */
export { SUPER_ADMIN_EMAILS };

/** True if the user is on the super-admin list. */
export function isSuperAdmin(
  user: Pick<AuthUser, "email"> | null | undefined
): boolean {
  return isSuperAdminEmail(user?.email);
}

/**
 * True if the user may administer the given competition: either a hardcoded
 * super admin (all comps) or the holder of a `comp_admin` row for this comp.
 *
 * This is the single source of truth for comp-admin authorization. Every
 * route that gates on admin access should call this rather than querying
 * `comp_admin` directly, so the super-admin bypass applies uniformly.
 */
export async function isCompAdmin(
  db: D1Database,
  compId: number,
  user: Pick<AuthUser, "id" | "email"> | null | undefined
): Promise<boolean> {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  const row = await db
    .prepare("SELECT 1 FROM comp_admin WHERE comp_id = ? AND user_id = ?")
    .bind(compId, user.id)
    .first();
  return compAdminFrom(user, !!row);
}

/**
 * The same answer as {@link isCompAdmin}, given whether the user holds a
 * `comp_admin` row for the comp — for a caller that read that row in the
 * same query as the comp itself (`readVisibleComp` in comp-visibility.ts).
 * The super-admin bypass is applied here, so it applies the same way on both
 * paths.
 */
export function compAdminFrom(
  user: Pick<AuthUser, "id" | "email"> | null | undefined,
  hasAdminRow: boolean
): boolean {
  if (!user) return false;
  return isSuperAdmin(user) || hasAdminRow;
}
