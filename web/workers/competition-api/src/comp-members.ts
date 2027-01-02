/**
 * Whether a task or an entry belongs to the competition in the URL.
 *
 * Ids are sequential in a public encoding, and a route's visibility check
 * answers only for the comp. Without these, a visible comp's id in front of
 * another comp's task or pilot id would reach that comp's data.
 */

/** Whether the task exists and is this competition's. */
export async function taskInComp(
  db: D1Database,
  compId: number,
  taskId: number
): Promise<boolean> {
  const row = await db
    .prepare("SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?")
    .bind(taskId, compId)
    .first();
  return row !== null;
}

/** The entry with its display name, or null when it is not this competition's. */
export async function entryInComp(
  db: D1Database,
  compId: number,
  compPilotId: number
): Promise<{ comp_pilot_id: number; registered_pilot_name: string } | null> {
  return db
    .prepare(
      "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
    )
    .bind(compPilotId, compId)
    .first();
}
