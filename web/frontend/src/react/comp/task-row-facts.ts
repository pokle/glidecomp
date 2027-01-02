/**
 * A task row's second line on the comp page (TasksList.tsx): the classes it
 * serves, then what its setup lacks, then its badges. Pure, so it is tested
 * (task-row-facts.test.ts).
 */
import type { TaskSummary } from "./types";
import { orderedClasses } from "./task-list";

/** A badge after the facts: a practice day, a scoring fallback, or a goal line. */
export type TaskRowBadge = "practice" | "no-sss" | "no-ess" | "goal-line";

/**
 * The classes a task serves, in the comp's order. A task for every class says
 * so instead of naming them: a comp with five classes filled two lines on
 * every row. Two cases keep the names. A comp with one class has nothing to
 * shorten, and a task that also carries a class the comp dropped is for more
 * than "all" of them, so hiding the names would hide the dropped one.
 */
function classesText(taskClasses: string[], compClasses: string[]): string {
  const isEveryClass =
    compClasses.length > 1 &&
    taskClasses.length === compClasses.length &&
    compClasses.every((cls) => taskClasses.includes(cls));
  return isEveryClass ? "All pilot classes" : orderedClasses(taskClasses, compClasses).join(", ");
}

/** The row's second line, or null when it has nothing to say. */
export function taskRowSummary(
  task: Pick<
    TaskSummary,
    "pilot_classes" | "has_xctsk" | "practice" | "missing_sss" | "missing_ess" | "line_goal"
  >,
  pilotClasses: string[]
): { text: string; badges: TaskRowBadge[] } | null {
  const classes = classesText(task.pilot_classes, pilotClasses);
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
