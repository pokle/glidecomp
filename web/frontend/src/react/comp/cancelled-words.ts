/** The words for a cancelled task, on the screens (CancelledTask.tsx) and in
 * the results record, which is built with no React, and the one reading of
 * whether a task is scored at all. */
export const CANCELLED_LABEL = "Cancelled";

/** Beside the badge. */
export const CANCELLED_NOT_COUNTED =
  "This task is not scored and does not count towards the competition.";

/** Why nothing on a task is scored. */
export type Unscored = "no-route" | "cancelled";

/** Why nothing on this task is scored, or null when it is. Cancelled comes
 * first: setting a route would not change it. */
export function unscoredReason(hasRoute: boolean, cancelled: boolean | undefined): Unscored | null {
  if (cancelled) return "cancelled";
  return hasRoute ? null : "no-route";
}

/** A task in the competition's list that has scores, or will. */
export const isScoredTask = (task: { has_xctsk: boolean; cancelled?: boolean }): boolean =>
  unscoredReason(task.has_xctsk, task.cancelled) === null;
