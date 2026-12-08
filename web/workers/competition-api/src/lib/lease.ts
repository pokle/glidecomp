/**
 * The lease lock the stale-first stores share: one task's background work
 * runs exactly once however many requests schedule it.
 *
 * The lock is a conditional UPDATE on a timestamp column. Zero rows changed
 * means another worker holds a live lease, or the task has no row, and the
 * work is skipped. The lease is released on every way out, so the next
 * trigger can retry at once and no early return can forget it. A failure in
 * `work` is logged, never thrown.
 */
export interface TaskLease {
  /** Table and column holding the lease. Compile-time literals only: they
   * are interpolated into the SQL. */
  table: "task_scores" | "task_analysis" | "task_weather";
  column: "revalidating_until" | "fetching_until";
  taskId: number;
  leaseMs: number;
  /** What the work is, for the log line when it fails. */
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
    // Only our own lease: a store write that landed has already cleared it.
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
