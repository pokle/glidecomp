/**
 * The site's super admins, from the one list every worker reads
 * (`web/workers/shared/src/super-admin.ts`, by relative path because the
 * frontend is not a workspace package of the kit).
 *
 * Used to keep site super admins out of "organised by" credit: they can
 * administer every competition, but they do not organise one unless they are
 * also a real `comp_admin` — and even then the credit line should name the
 * competition's organisers, not the platform operator.
 */
export {
  SUPER_ADMIN_EMAILS,
  isSuperAdminEmail,
} from "../../../../workers/shared/src/super-admin";
