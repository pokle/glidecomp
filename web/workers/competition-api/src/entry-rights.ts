/**
 * What the account linked to a roster entry may change on it.
 *
 * A pilot changes their own status and manual flight, and an organiser
 * anybody's. Nobody else does: another pilot may submit a TRACK for them
 * (routes/igc.ts), which the pilot is emailed about and can undo, and there
 * is no such email for a status.
 *
 * An account whose link is not CONFIRMED (worker-kit's entry-links.ts) has
 * less. It may set a status or a manual flight only where nobody else has
 * entered a result and there is no track (`unconfirmedRefusal`). It may submit
 * a track over somebody else's for as long as anybody's track is taken for the
 * pilot (`othersTooLate`), because then any other account could file it; after
 * that, only where what counts is its own (`enteredByOthers`).
 */

import type { AuthUser } from "./env";
import {
  isCompClosed,
  organisersOf,
  submissionsClosedBody,
  taskSubmissionsClosed,
  type GateRefusal,
} from "./submission-gate";
import { isCompAdmin } from "./super-admin";

/**
 * Is any of what counts for this pilot on this task somebody else's entry: the
 * track, the manual flight, or a status? Something an organiser entered, a
 * track filed without signing in, and the entry of an account since deleted
 * are all somebody else's.
 *
 * "Landed" is not asked about. It follows from the track or the manual flight,
 * which is.
 */
export async function enteredByOthers(
  db: D1Database,
  taskId: number,
  compPilotId: number,
  userId: string
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM task_track
                      WHERE task_id = ?1 AND comp_pilot_id = ?2 AND active = 1
                        AND uploaded_by_user_id IS NOT ?3)
           OR EXISTS (SELECT 1 FROM task_manual_flight
                      WHERE task_id = ?1 AND comp_pilot_id = ?2 AND active = 1
                        AND set_by_user_id IS NOT ?3)
           OR EXISTS (SELECT 1 FROM task_pilot_status
                      WHERE task_id = ?1 AND comp_pilot_id = ?2 AND status_key <> 'landed'
                        AND set_by_user_id IS NOT ?3) AS others`
    )
    .bind(taskId, compPilotId, userId)
    .first<{ others: number }>();
  return !!row?.others;
}

/** What an unconfirmed account is told when it may not change a result. */
export const notConfirmedMessage = (pilotName: string, taskName: string): string =>
  `Somebody else entered ${pilotName}'s result for ${taskName}. An organiser has to confirm ` +
  `that this entry is yours before you can change it.`;

/**
 * Why an account whose link is not confirmed may not set this pilot's status
 * or manual flight, or null when it may.
 *
 * Unlike `enteredByOthers()`, this looks past what counts now. A track makes
 * the pilot Landed and puts a manual flight aside, whoever entered them, so
 * once there is a track the status row cannot say whose result stood before
 * it. Hence no status over a track, the account's own included, and none where
 * somebody else's manual flight or track was ever on file.
 */
async function unconfirmedRefusal(
  db: D1Database,
  taskId: number,
  compPilotId: number,
  userId: string,
  pilotName: string,
  taskName: string
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM task_track
                      WHERE task_id = ?1 AND comp_pilot_id = ?2) AS track,
              EXISTS (SELECT 1 FROM task_track
                      WHERE task_id = ?1 AND comp_pilot_id = ?2
                        AND uploaded_by_user_id IS NOT ?3)
           OR EXISTS (SELECT 1 FROM task_manual_flight
                      WHERE task_id = ?1 AND comp_pilot_id = ?2
                        AND set_by_user_id IS NOT ?3)
           OR EXISTS (SELECT 1 FROM task_pilot_status
                      WHERE task_id = ?1 AND comp_pilot_id = ?2
                        AND set_by_user_id IS NOT ?3) AS others`
    )
    .bind(taskId, compPilotId, userId)
    .first<{ track: number; others: number }>();
  if (row?.others) return notConfirmedMessage(pilotName, taskName);
  if (row?.track) {
    return (
      `${pilotName} has a track for ${taskName}. An organiser has to confirm that this entry is ` +
      `yours before you can set a status or a manual flight.`
    );
  }
  return null;
}

/**
 * Why the caller may not change this pilot's status or manual flight on a
 * task, or null when they may.
 *
 * A closed task and a closed competition are the organisers' alone: they mark
 * the day's absentees after closing it, and nobody else changes a result once
 * it is settled.
 *
 * The caller has checked that the task and the entry are this competition's.
 */
export async function authorizeStatusMutation(
  db: D1Database,
  compId: number,
  taskId: number,
  compPilotId: number,
  user: AuthUser
): Promise<GateRefusal | null> {
  if (await isCompAdmin(db, compId, user)) return null;

  const row = await db
    .prepare(
      `SELECT cp.registered_pilot_name, cp.link_basis, p.user_id,
              t.name AS task_name, c.name AS comp_name, c.close_date, c.timezone
       FROM comp_pilot cp
       JOIN comp c ON c.comp_id = cp.comp_id
       JOIN task t ON t.comp_id = c.comp_id AND t.task_id = ?
       LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id
       WHERE cp.comp_pilot_id = ? AND cp.comp_id = ?`
    )
    .bind(taskId, compPilotId, compId)
    .first<{
      registered_pilot_name: string;
      link_basis: string | null;
      user_id: string | null;
      task_name: string;
      comp_name: string;
      close_date: string | null;
      timezone: string | null;
    }>();
  if (row?.user_id !== user.id) {
    return {
      status: 403,
      body: { error: "Only the pilot or an organiser can change this.", code: "not_your_result" },
    };
  }

  if (isCompClosed(row.close_date, row.timezone)) {
    return {
      status: 403,
      body: {
        error: `${row.comp_name} has closed. Only an organiser can change this now.`,
        code: "comp_closed",
        organisers: await organisersOf(db, compId),
      },
    };
  }
  if (await taskSubmissionsClosed(db, taskId)) {
    return { status: 403, body: await submissionsClosedBody(db, compId, taskId) };
  }

  const unconfirmed =
    row.link_basis === null
      ? await unconfirmedRefusal(
          db,
          taskId,
          compPilotId,
          user.id,
          row.registered_pilot_name,
          row.task_name
        )
      : null;
  if (unconfirmed) {
    return {
      status: 403,
      body: {
        error: unconfirmed,
        code: "link_not_confirmed",
        organisers: await organisersOf(db, compId),
      },
    };
  }
  return null;
}
