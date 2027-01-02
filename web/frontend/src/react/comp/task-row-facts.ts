/**
 * A task row's second line on the comp page (TasksList.tsx): the classes it
 * serves, what its setup lacks, who flew it, then its badges. Pure, so it is tested
 * (task-row-facts.test.ts).
 */
import type { TaskSummary } from "./types";
import { orderedClasses } from "./task-list";

/** A badge after the facts: a cancelled task, a practice day, a scoring fallback, or a goal line. */
export type TaskRowBadge = "cancelled" | "practice" | "no-sss" | "no-ess" | "goal-line";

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

/** Kept on one line: a phone wraps this text, and "3" at the end of a line
 * with "DNF" on the next is not read at a glance. */
const unbroken = (text: string) => text.replaceAll(" ", "\u00a0");

/**
 * Whose track is missing, then who flew the task: "2 of 12 tracks missing ·
 * 5 flew, 3 DNF, 2 Absent". A pilot and an organiser both read it to see at a
 * glance that somebody has not been heard from, so that is said outright and
 * first, and never left as a sum. With everybody heard from it is the counts
 * alone: "7 flew, 3 DNF, 2 Absent out of 12". When every pilot did the same it
 * is said once, without the numbers. Null when there is nobody to count.
 *
 * "DNF" and not the "Did Not Fly" the pilot's own row says: the line has to
 * fit a phone. (Owner's wording, 2 January 2027.)
 */
function turnoutText({
  turnout,
  has_tracks,
}: Pick<TaskSummary, "turnout" | "has_tracks">): string | null {
  if (!turnout || turnout.pilots === 0) return null;
  const { pilots } = turnout;
  const counts = [
    { n: turnout.flew, word: "flew" },
    { n: turnout.dnf, word: "DNF" },
    { n: turnout.absent, word: "Absent" },
  ].filter(({ n }) => n > 0);
  // A track can be on file and count for nobody here (set aside, or its pilot
  // has since changed class). Then "no tracks" would be untrue.
  if (counts.length === 0 && !has_tracks) return "No tracks submitted yet";
  if (counts[0]?.n === pilots) return `All pilots ${counts[0].word}`;
  const outcomes = counts.map(({ n, word }) => unbroken(`${n} ${word}`)).join(", ");
  const missing = pilots - turnout.flew - turnout.dnf - turnout.absent;
  if (missing === 0) return `${outcomes} out of ${pilots}`;
  return [`${unbroken(`${missing} of ${pilots}`)} tracks missing`, outcomes].filter(Boolean).join(" · ");
}

/** The row's second line, or null when it has nothing to say. */
export function taskRowSummary(
  task: Pick<
    TaskSummary,
    | "pilot_classes"
    | "has_xctsk"
    | "practice"
    | "cancelled"
    | "missing_sss"
    | "missing_ess"
    | "line_goal"
    | "turnout"
    | "has_tracks"
  >,
  pilotClasses: string[]
): { text: string; badges: TaskRowBadge[] } | null {
  const classes = classesText(task.pilot_classes, pilotClasses);
  const badges: TaskRowBadge[] = [];
  // Nobody is waiting for a cancelled task's route, its tracks or its start:
  // the row says only whose it was and that it is off.
  if (task.cancelled) {
    badges.push("cancelled");
    if (task.practice) badges.push("practice");
    return { text: classes, badges };
  }
  // A practice day may never get a route, so it is not said to lack one.
  const routeless = task.has_xctsk || task.practice ? null : "Route not set yet";
  const facts = [classes || null, routeless, turnoutText(task)].filter((fact): fact is string => fact != null);
  if (task.practice) badges.push("practice");
  if (task.missing_sss) badges.push("no-sss");
  if (task.missing_ess) badges.push("no-ess");
  if (task.line_goal) badges.push("goal-line");
  if (facts.length === 0 && badges.length === 0) return null;
  return { text: facts.join(" · "), badges };
}
