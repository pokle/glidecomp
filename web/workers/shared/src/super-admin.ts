/**
 * The site's super admins: accounts that administer every competition.
 *
 * Here because three places must give the same answer — competition-api's
 * admin checks, auth-api's `/api/auth/me` (`is_super_admin`, which shows the
 * "Preview as" control) and the SSR user the comp pages are rendered for. A
 * list copied by hand into each would let them disagree about who is a super
 * admin, and nothing would catch it.
 *
 * A small compiled-in list rather than a table or an environment variable:
 * the capability is privileged and rarely changes, and keeping it in source
 * keeps every change to it in git history. Matched case-insensitively.
 */
export const SUPER_ADMIN_EMAILS: readonly string[] = ["tushar.pokle@gmail.com"];

/** True when the address is on the super-admin list. */
export function isSuperAdminEmail(email: string | null | undefined): boolean {
  const normalised = email?.trim().toLowerCase();
  if (!normalised) return false;
  return SUPER_ADMIN_EMAILS.includes(normalised);
}
