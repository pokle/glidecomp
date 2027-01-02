/**
 * A competition's admin list: the accounts that hold a `comp_admin` row, in
 * the order the organiser typed them (`position`, migration 0050).
 *
 * A site super admin can administer without a row and is not on this list
 * unless an organiser put them there (super-admin.ts). One who IS on it is an
 * organiser like any other, and is credited and contacted as one.
 */

export interface CompAdmin {
  email: string;
  name: string;
}

/**
 * The read of a competition's admins, as a statement so that the comp page
 * can put it in its one batch. Every read of the list comes through here, so
 * that they all give the same order. The tie-break is for the rows written
 * before `position`, which all hold 0.
 */
export function adminsStatement(db: D1Database, compId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT u.email, u.name FROM comp_admin ca
       JOIN "user" u ON ca.user_id = u.id
       WHERE ca.comp_id = ?
       ORDER BY ca.position, ca.user_id`
    )
    .bind(compId);
}

/**
 * The accounts an admin list names, in the order it names them, and the
 * addresses that are nobody's account. The caller refuses a list with any
 * `unknown`, before it writes anything: left out without a word, a mistyped
 * co-admin looked like a successful save. An address typed twice counts once.
 */
export async function resolveAdmins(
  db: D1Database,
  emails: string[]
): Promise<{ ids: string[]; unknown: string[] }> {
  // Whatever their capitals: an account's address is stored lower-case.
  const typed = [...new Set(emails.map((e) => e.toLowerCase()))];
  const users = await db
    .prepare(
      `SELECT id, email FROM "user" WHERE email COLLATE NOCASE IN (${typed.map(() => "?").join(",")})`
    )
    .bind(...typed)
    .all<{ id: string; email: string }>();
  const idOf = new Map(users.results.map((u) => [u.email.toLowerCase(), u.id]));
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const email of typed) {
    const id = idOf.get(email);
    if (id === undefined) unknown.push(email);
    else ids.push(id);
  }
  return { ids, unknown };
}

/**
 * What an organiser reads when their admin list names addresses with no
 * account: which ones, and the two ways to put it right. The address is
 * mistyped, or its owner has never signed in, which is what makes an account.
 */
export function unknownAdminsError(unknown: string[]): string {
  const named =
    unknown.length === 1
      ? unknown[0]
      : `${unknown.slice(0, -1).join(", ")} or ${unknown[unknown.length - 1]}`;
  return `No GlideComp account uses ${named}. Check the spelling, or ask them to sign in to GlideComp once, then save again.`;
}

/** The rows for these accounts as a competition's admins, in this order. */
export function insertAdmins(
  db: D1Database,
  compId: number,
  userIds: string[]
): D1PreparedStatement[] {
  return userIds.map((userId, position) =>
    db
      .prepare("INSERT INTO comp_admin (comp_id, user_id, position) VALUES (?, ?, ?)")
      .bind(compId, userId, position)
  );
}

/**
 * Replace a comp's admins with these accounts, in ONE batch. D1 runs a batch
 * as a transaction, so the comp is never left between the DELETE and the
 * INSERTs — with no admins at all — if one of them fails.
 */
export async function replaceAdmins(
  db: D1Database,
  compId: number,
  userIds: string[]
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM comp_admin WHERE comp_id = ?").bind(compId),
    ...insertAdmins(db, compId, userIds),
  ]);
}
