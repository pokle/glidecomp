/**
 * Deleting a competition, and the private record that it happened
 * (`comp_deletion`, migration 0045).
 *
 * A database trigger writes the record as part of the DELETE itself: which
 * competition, when, and how many tasks, pilots and tracks it had. It writes
 * nothing before 7 January 2027, when the privacy policy that describes the
 * record takes effect. What SQL cannot know is who asked, so that is added
 * here, in the same batch. D1 runs a batch as a transaction, so a competition
 * is never deleted without its record. Unlike audit(), a failure is thrown.
 */
import type { AuthUser } from "./env";

/** The statements that delete a competition and record who did it. */
export function deleteCompStatements(
  db: D1Database,
  user: AuthUser,
  compId: number
): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM comp WHERE comp_id = ?").bind(compId),
    // `in_app = 0`: if two organisers delete at once, the second finds the row
    // already claimed and the first keeps it. The id is looked up rather than
    // bound because a cached session can outlive its account, and a foreign
    // key error here would block the delete.
    db
      .prepare(
        `UPDATE comp_deletion
            SET in_app = 1,
                actor_user_id = (SELECT id FROM "user" WHERE id = ?),
                actor_name = ?
          WHERE comp_id = ? AND in_app = 0`
      )
      .bind(user.id, user.name, compId),
  ];
}

/**
 * Remove a competition whose copy failed part-way. Nobody ever opened it, so
 * the record the trigger wrote goes too.
 */
export async function discardFailedCopy(db: D1Database, compId: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM comp WHERE comp_id = ?").bind(compId),
    db.prepare("DELETE FROM comp_deletion WHERE comp_id = ?").bind(compId),
  ]);
}
