/**
 * Who flew each task of a competition, as counts for the task list: of the
 * pilots in the task's classes, how many flew, did not fly, or were absent.
 * The rest have not been heard from.
 *
 * It sorts a pilot as the task page's own list does (`buildClassRows()`,
 * web/frontend/src/react/comp/task-pilot-rows.ts): Absent and Did Not Fly as
 * marked, and flew with an active track or an active manual flight. A record
 * that was set aside (`active = 0`) is no evidence of a flight.
 */
export interface TaskTurnout {
  /** Every pilot in the task's classes, heard from or not. */
  pilots: number;
  flew: number;
  dnf: number;
  absent: number;
}

/** One row for each task that has a pilot in its classes; no row otherwise. */
export function turnoutStatement(db: D1Database, compId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT task_id, COUNT(*) AS pilots,
              COUNT(*) FILTER (WHERE outcome = 'flew') AS flew,
              COUNT(*) FILTER (WHERE outcome = 'dnf') AS dnf,
              COUNT(*) FILTER (WHERE outcome = 'absent') AS absent
       FROM (
         SELECT t.task_id,
                CASE
                  WHEN tps.status_key IN ('dnf', 'absent') THEN tps.status_key
                  WHEN EXISTS (SELECT 1 FROM task_track tt
                               WHERE tt.task_id = t.task_id
                                 AND tt.comp_pilot_id = cp.comp_pilot_id AND tt.active = 1)
                    OR EXISTS (SELECT 1 FROM task_manual_flight mf
                               WHERE mf.task_id = t.task_id
                                 AND mf.comp_pilot_id = cp.comp_pilot_id AND mf.active = 1)
                  THEN 'flew'
                END AS outcome
         FROM task t
         JOIN task_class tc ON tc.task_id = t.task_id
         JOIN comp_pilot cp ON cp.comp_id = t.comp_id AND cp.pilot_class = tc.pilot_class
         LEFT JOIN task_pilot_status tps
           ON tps.task_id = t.task_id AND tps.comp_pilot_id = cp.comp_pilot_id
         WHERE t.comp_id = ?
       )
       GROUP BY task_id`
    )
    .bind(compId);
}

/** The statement's rows by task. */
export function turnoutByTask(
  rows: ReadonlyArray<TaskTurnout & { task_id: number }>
): Map<number, TaskTurnout> {
  return new Map(rows.map(({ task_id, ...turnout }) => [task_id, turnout]));
}
