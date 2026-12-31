/**
 * A task row's second line on the comp page (TasksList.tsx): the classes it
 * serves, then what its setup lacks, then its badges. Pure, so it is tested
 * (task-row-facts.test.ts).
 */
import type { TaskSummary } from "./types";
import { orderedClasses } from "./task-list";

/** A badge after the facts: a practice day, a scoring fallback, or a goal line. */
export type TaskRowBadge = "practice" | "no-sss" | "no-ess" | "goal-line";

/** The row's second line, or null when it has nothing to say. */
export function taskRowSummary(
  task: Pick<
    TaskSummary,
    "pilot_classes" | "has_xctsk" | "practice" | "missing_sss" | "missing_ess" | "line_goal"
  >,
  pilotClasses: string[]
): { text: string; badges: TaskRowBadge[] } | null {
  const classes = orderedClasses(task.pilot_classes, pilotClasses).join(", ");
  // A practice day may never get a route, so it is not said to lack one.
  const routeless = task.has_xctsk || task.practice ? null : "Route not set yet";
  const facts = [classes || null, routeless].filter((fact): fact is string => fact != null);
  const badges: TaskRowBadge[] = [];
  if (task.practice) badges.push("practice");
  if (task.missing_sss) badges.push("no-sss");
  if (task.missing_ess) badges.push("no-ess");
  if (task.line_goal) badges.push("goal-line");
  if (facts.length === 0 && badges.length === 0) return null;
  return { text: facts.join(" · "), badges };
}
