/**
 * The classes a task scores (`task_class`), kept in step with the
 * competition's own list (`comp.pilot_classes`).
 *
 * The two are stored apart, and the scorer reads the task's. So a competition
 * that dropped "floater" went on scoring floater on every task that carried
 * it, and nothing said so: the comp page listed one class, the task list drew
 * a floater row for each day, and the task settings — which offered only the
 * competition's classes — took the class off the task on their next save,
 * whatever that save was for.
 *
 * So a save that states the competition's classes brings its tasks in line
 * with them, here, in the same request. The settings page asks before it
 * sends that save, and the task list's warning sends it for a competition
 * that was already in this state.
 */

/** One task whose classes changed: what the audit line and the bump need. */
export interface TaskClassChange {
  task_id: number;
  name: string;
  /** The task's classes before and after, each sorted. */
  before: string[];
  after: string[];
}

/**
 * Take every class the competition does not list off its tasks.
 *
 * A task whose ONLY classes are dropped ones is left alone: taking them would
 * leave a task that scores nobody, which is a worse record than a task that
 * still says who flew it. It keeps its warning on the task list, and the
 * organiser gives it a class or deletes it.
 *
 * Returns the tasks it changed. The caller audits each one and bumps its
 * scores: the classes a task scores are a scoring input.
 */
export async function removeDroppedTaskClasses(
  db: D1Database,
  compId: number,
  compClasses: readonly string[]
): Promise<TaskClassChange[]> {
  const rows = await db
    .prepare(
      `SELECT t.task_id, t.name, tc.pilot_class
       FROM task t
       JOIN task_class tc ON tc.task_id = t.task_id
       WHERE t.comp_id = ?
       ORDER BY t.task_id, tc.pilot_class`
    )
    .bind(compId)
    .all<{ task_id: number; name: string; pilot_class: string }>();

  const byTask = new Map<number, { name: string; classes: string[] }>();
  for (const row of rows.results) {
    const task = byTask.get(row.task_id) ?? { name: row.name, classes: [] };
    task.classes.push(row.pilot_class);
    byTask.set(row.task_id, task);
  }

  const changes: TaskClassChange[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const [taskId, task] of byTask) {
    const after = task.classes.filter((cls) => compClasses.includes(cls));
    if (after.length === task.classes.length || after.length === 0) continue;
    changes.push({ task_id: taskId, name: task.name, before: task.classes, after });
    for (const cls of task.classes) {
      if (after.includes(cls)) continue;
      statements.push(
        db
          .prepare("DELETE FROM task_class WHERE task_id = ? AND pilot_class = ?")
          .bind(taskId, cls)
      );
    }
  }
  if (statements.length > 0) await db.batch(statements);
  return changes;
}
