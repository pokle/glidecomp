/**
 * The link between a roster entry (`comp_pilot`) and a GlideComp account
 * (`pilot`), and what confirms it. Shared by auth-api, which links at sign-in,
 * and competition-api, which links on a profile save, an upload and an
 * organiser's edit, so that the two hold one rule.
 *
 * A link is CONFIRMED when something other than the account's own say-so ties
 * the account to the entry (migration 0047, `comp_pilot.link_basis`):
 *
 *   'email'      its address is the one the organiser entered on the entry
 *   'organiser'  an organiser confirmed it
 *   'self'       the account made the entry, by registering itself
 *
 * Any other link has no basis (NULL) and is not confirmed. A federation ID
 * names a pilot, not an account, so an ID proposes the account and does not
 * confirm it. What an unconfirmed link may do is competition-api's
 * entry-rights.ts.
 *
 * Three rules hold everywhere:
 *
 * - **The address the organiser entered wins.** The account that signs in with
 *   it gets the entry, in place of an account whose link is not confirmed.
 * - **An organiser's unlink stands** (`comp_pilot_unlinked`). Nothing links
 *   that account to that entry again until an organiser enters its address, or
 *   links it again.
 * - **Whatever sets `pilot_id` sets `link_basis` with it.**
 */

export type LinkBasis = "email" | "organiser" | "self";

/** An entry an account may be linked to, as it was when it was looked up. */
export interface EntryLink {
  comp_pilot_id: number;
  comp_id: number;
  /** The name on the roster, for the audit line. */
  registered_pilot_name: string;
  /** The account the entry is linked to now, or null. */
  linked_to: number | null;
  /** What the new link rests on. Null: not confirmed. */
  basis: LinkBasis | null;
}

/** SQL: an organiser has not unlinked this account from the entry `cp`. */
export const notUnlinkedSql = (pilotId: string): string =>
  `NOT EXISTS (SELECT 1 FROM comp_pilot_unlinked un
               WHERE un.comp_pilot_id = cp.comp_pilot_id AND un.pilot_id = ${pilotId})`;

/** SQL: the account has no other entry in the competition of the entry `cp`. */
export const noOtherEntrySql = (pilotId: string): string =>
  `NOT EXISTS (SELECT 1 FROM comp_pilot mine
               WHERE mine.comp_id = cp.comp_id AND mine.pilot_id = ${pilotId}
                 AND mine.comp_pilot_id <> cp.comp_pilot_id)`;

/**
 * The entries that carry this account's address and are not yet linked to it
 * on that basis: nobody's, another account's whose link is not confirmed, or
 * its own from an ID or a choice. In one competition, or in all of them,
 * closed ones included: a link says who somebody is and changes no result.
 *
 * Not in a competition where the account has another entry: it may hold one
 * per competition, and which of the two is its own is the organiser's to say.
 * And not another account's entry when the address is on more than one there
 * (a couple's, a club's): the address does not say which of them is whose.
 *
 * Compared without regard to capitals. An account's address is stored in lower
 * case, and the organiser's copy as it was typed.
 */
export async function entriesByEmail(
  db: D1Database,
  account: { pilot_id: number; email: string },
  compId?: number
): Promise<EntryLink[]> {
  const rows = await db
    .prepare(
      `SELECT cp.comp_pilot_id, cp.comp_id, cp.registered_pilot_name, cp.pilot_id AS linked_to
       FROM comp_pilot cp
       WHERE cp.registered_pilot_email = ?1 COLLATE NOCASE
         AND (cp.pilot_id IS NULL OR cp.link_basis IS NULL)
         AND ${notUnlinkedSql("?2")}
         AND ${noOtherEntrySql("?2")}
         AND (cp.pilot_id IS NULL OR cp.pilot_id = ?2
              OR NOT EXISTS (SELECT 1 FROM comp_pilot other
                             WHERE other.comp_id = cp.comp_id
                               AND other.comp_pilot_id <> cp.comp_pilot_id
                               AND other.registered_pilot_email = ?1 COLLATE NOCASE))
         ${compId === undefined ? "" : "AND cp.comp_id = ?3"}
       ORDER BY cp.comp_pilot_id`
    )
    .bind(account.email, account.pilot_id, ...(compId === undefined ? [] : [compId]))
    .all<Omit<EntryLink, "basis">>();
  return rows.results.map((row) => ({ ...row, basis: "email" }));
}

/**
 * The statement that links the entry to the account, for a write that links as
 * one part of a batch (competition-api's pilot-merge.ts). It changes no row
 * when the entry is no longer as it was looked up, or an organiser has unlinked
 * this account from it. It fails when the account has another entry there.
 */
export function linkEntryStatement(
  db: D1Database,
  pilotId: number,
  link: EntryLink
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE comp_pilot AS cp SET pilot_id = ?1, link_basis = ?2
       WHERE cp.comp_pilot_id = ?3 AND cp.pilot_id IS ?4
         AND (cp.pilot_id IS NULL OR cp.link_basis IS NULL)
         AND ${notUnlinkedSql("?1")}`
    )
    .bind(pilotId, link.basis, link.comp_pilot_id, link.linked_to);
}

/**
 * Link the entry to the account. False when it is no longer as it was looked
 * up: another account has it now, an organiser unlinked this one, or the
 * account got another entry in that competition meanwhile.
 */
export async function linkEntry(
  db: D1Database,
  pilotId: number,
  link: EntryLink
): Promise<boolean> {
  try {
    const res = await linkEntryStatement(db, pilotId, link).run();
    return res.meta.changes > 0;
  } catch (err) {
    console.error("entry not linked", { err, comp_pilot_id: link.comp_pilot_id });
    return false;
  }
}

/**
 * The audit line for a link made from the address on the entry. `when` is how
 * the account came to be looked at ("at sign-in"), or nothing. The log is
 * public: it says that an address matched, and not which.
 */
export function emailLinkSentence(link: EntryLink, pilotId: number, when = ""): string {
  const how = `matched by email${when ? ` ${when}` : ""}`;
  const name = link.registered_pilot_name;
  if (link.linked_to === null) {
    return `Linked pre-registered pilot "${name}" to GlideComp account (${how})`;
  }
  return link.linked_to === pilotId
    ? `Confirmed the GlideComp account linked to "${name}" (${how})`
    : `Linked "${name}" to another GlideComp account, in place of one that was not confirmed (${how})`;
}
