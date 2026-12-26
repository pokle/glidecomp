/**
 * Sign-in pilot bootstrap.
 *
 * Lazily ensure every signed-in account has a `pilot` row, then link it to the
 * comp_pilot entries that carry the account's email.
 * Runs from the Better Auth session-create hook (see auth.ts), i.e. on
 * every sign-in — OAuth, email OTP, and dev-login alike.
 *
 * Why: `pilot` rows used to be created only on profile save or IGC upload,
 * so an account that had done neither was invisible to the competition
 * API's `resolvePilotId` — an admin adding that pilot's email to a comp
 * roster linked nothing, silently. Creating the row at sign-in makes every
 * account resolvable from its first session, and the email claim pass
 * links pre-registrations made BEFORE the account ever existed.
 *
 * The address is the only identity available here (federation IDs live on the
 * pilot profile, which is empty at bootstrap); matching by ID stays with
 * competition-api's pilot-linker, which runs on profile saves. The address is
 * also the one match that confirms a link, so an entry whose link is not
 * confirmed passes to the account that signs in with the address on it. The
 * rule is worker-kit's entry-links.ts, which competition-api uses too.
 *
 * Best-effort throughout: a bootstrap failure must never fail the sign-in.
 */

import { emailLinkSentence, entriesByEmail, linkEntry } from "@glidecomp/worker-kit/entry-links";

export async function bootstrapPilotForUser(
  db: D1Database,
  userId: string
): Promise<void> {
  try {
    // 1) Ensure the pilot row (INSERT OR IGNORE — user_id is UNIQUE).
    await db
      .prepare(
        `INSERT OR IGNORE INTO pilot (user_id, name)
         SELECT id, name FROM "user" WHERE id = ?`
      )
      .bind(userId)
      .run();

    const pilot = await db
      .prepare(
        `SELECT p.pilot_id, u.email, u.name
         FROM pilot p JOIN "user" u ON u.id = p.user_id
         WHERE p.user_id = ?`
      )
      .bind(userId)
      .first<{ pilot_id: number; email: string | null; name: string }>();
    if (!pilot?.email) return;

    // 2) Link the entries that carry this account's address, in every
    //    competition.
    const account = { pilot_id: pilot.pilot_id, email: pilot.email };
    for (const link of await entriesByEmail(db, account)) {
      if (!(await linkEntry(db, pilot.pilot_id, link))) continue;
      // The transparency record, in the words the profile-save linker uses
      // (competition-api's audit()).
      try {
        await db
          .prepare(
            `INSERT INTO audit_log (
               comp_id, timestamp, actor_user_id, actor_name,
               subject_type, subject_id, subject_name, description
             ) VALUES (?, ?, ?, ?, 'pilot', ?, ?, ?)`
          )
          .bind(
            link.comp_id,
            new Date().toISOString(),
            userId,
            pilot.name,
            link.comp_pilot_id,
            link.registered_pilot_name,
            emailLinkSentence(link, pilot.pilot_id, "at sign-in")
          )
          .run();
      } catch (err) {
        console.error("[auth-api] pilot bootstrap audit failed", { err, link });
      }
    }
  } catch (err) {
    console.error("[auth-api] pilot bootstrap failed", { err, userId });
  }
}
