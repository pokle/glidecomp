/**
 * Runs background work for one task under a lock, so that two requests
 * cannot do the same work at the same time. The scores, task analysis and
 * weather stores all use it.
 *
 * The lock is a timestamp column on the task's row. Taking it sets the
 * column to a time in the future, and only succeeds when the column holds a
 * time in the past. If the UPDATE changes no row, another request holds the
 * lock or the task has no row, and the work does not run.
 *
 * The lock is released when the work ends, whether it returned or threw, so
 * the next request can try again straight away. An error from `work` is
 * logged and not rethrown.
 */
export interface TaskLease {
  /** The table and column that hold the lock. They are written into the SQL
   * as text, so the types allow only these fixed names. */
  table: "task_scores" | "task_analysis" | "task_weather";
  column: "revalidating_until" | "fetching_until";
  taskId: number;
  leaseMs: number;
  /** A name for the work. It starts the log line when the work fails. */
  label: string;
  nowMs?: number;
}

export async function withTaskLease(
  db: D1Database,
  { table, column, taskId, leaseMs, label, nowMs = Date.now() }: TaskLease,
  work: () => Promise<void>
): Promise<void> {
  const lease = new Date(nowMs + leaseMs).toISOString();
  const lock = await db
    .prepare(
      `UPDATE ${table} SET ${column} = ?
       WHERE task_id = ? AND ${column} < ?`
    )
    .bind(lease, taskId, new Date(nowMs).toISOString())
    .run();
  if (lock.meta.changes === 0) return;

  try {
    await work();
  } catch (err) {
    console.error(`${label} failed`, err, { taskId });
  } finally {
    // Clear the lock only if it still holds the time we set. When the work
    // stored a result, that write has already cleared it.
    try {
      await db
        .prepare(
          `UPDATE ${table} SET ${column} = ''
           WHERE task_id = ? AND ${column} = ?`
        )
        .bind(taskId, lease)
        .run();
    } catch (err) {
      console.error(`${label} lock release failed`, err, { taskId });
    }
  }
}
