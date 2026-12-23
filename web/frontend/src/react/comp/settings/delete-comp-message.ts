/**
 * The day GlideComp starts recording who deletes a competition: when the
 * privacy policy that says so takes effect (/legal, sections 8 and 9). The
 * recording itself is gated by the same date in the database trigger, in
 * web/db/migrations/0045_comp_deletion.sql. UTC in both places.
 */
export const DELETIONS_RECORDED_FROM = Date.UTC(2027, 0, 7);

/** What the "Delete this competition?" dialog says. */
export function deleteCompMessage(now: number): string {
  const lost = "All its tasks and tracks will be deleted. This cannot be undone.";
  return now >= DELETIONS_RECORDED_FROM
    ? `${lost} GlideComp keeps a private record of who deleted it.`
    : lost;
}
