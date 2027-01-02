/** The words for a task's provisional or official mark, on the screens
 * (ScoresMark.tsx) and in the results record, which is built with no React. */
import type { ScoresMarkData } from "./types";

export const MARK_LABEL: Record<ScoresMarkData["status"], string> = {
  provisional: "Provisional",
  official: "Official",
};

/** Before the time the scores were given the mark (FAI S7A §5.5.3: the date
 * and time of issue). */
export const ISSUED = "Issued";

/** Before the deadline. True before it passes and after, so the page need not
 * know which. */
export const COMPLAINTS_CLOSE = "Complaints close:";

/**
 * Said of scores that were made official and have moved. It names the classes
 * where the task has more than one. `scoredClasses` are the task's now.
 */
export function changedSinceOfficial(
  changedClasses: readonly string[],
  scoredClasses: readonly string[]
): string | null {
  if (changedClasses.length === 0) return null;
  const several = new Set([...changedClasses, ...scoredClasses]).size > 1;
  const which = several ? `${list(changedClasses)} scores` : "scores";
  return `The ${which} have changed since they were made official.`;
}

const list = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
