/**
 * A class the competition gains, and the tasks that already exist.
 *
 * A task keeps its own list of the classes it scores (`task_class`), so a
 * class added to the competition is on none of them, and its pilots have no
 * scores until it is. The Pilot classes settings ask whether to add it, and
 * this module is that question: which tasks it is about, and its words. The
 * server makes the same choice of tasks (`competition-api/src/task-classes.ts`),
 * so the question describes the save.
 *
 * The other direction, a class that comes off, is `dropped-classes.ts`.
 *
 * Pure, and free of the DOM.
 */
import { listed } from "./dropped-classes";
import type { TaskSummary } from "./types";

/** What a save can add to the tasks: the classes, and how many tasks take them. */
export interface ClassAddition {
  /** The classes the competition gains, in the order the organiser gave them. */
  classes: string[];
  /** Tasks that score every class the competition had: they can take the new ones. */
  taskCount: number;
  /** Tasks that score only some of them, which stay as they are. */
  leftCount: number;
}

/**
 * What changing the competition's classes from `before` to `after` can add to
 * its tasks, or null when there is nothing to ask: no class is new, or no task
 * scores every class the competition had.
 */
export function classAddition(
  tasks: readonly Pick<TaskSummary, "pilot_classes">[],
  before: readonly string[],
  after: readonly string[]
): ClassAddition | null {
  const classes = after.filter((cls) => !before.includes(cls));
  const lacking = tasks.filter((task) =>
    classes.some((cls) => !task.pilot_classes.includes(cls))
  );
  const taking = lacking.filter((task) =>
    before.every((cls) => task.pilot_classes.includes(cls))
  );
  if (taking.length === 0) return null;
  return {
    classes,
    taskCount: taking.length,
    leftCount: lacking.length - taking.length,
  };
}

/** The question the Pilot classes settings ask before a save that adds a class. */
export function saveAdditionQuestion(addition: ClassAddition): {
  title: string;
  message: string;
  confirmLabel: string;
  otherLabel: string;
} {
  const names = listed(addition.classes);
  const many = addition.classes.length > 1;
  const { taskCount, leftCount } = addition;
  const left =
    leftCount === 0
      ? ""
      : ` ${leftCount} other ${leftCount === 1 ? "task" : "tasks"} ${
          leftCount === 1 ? "is only for some classes and stays" : "are only for some classes and stay"
        } as ${leftCount === 1 ? "it is" : "they are"}.`;
  return {
    title: `Score ${names} on ${taskCount} existing ${taskCount === 1 ? "task" : "tasks"} too?`,
    message:
      `Pilots in ${names} have no scores on ${
        taskCount === 1 ? "this task" : "these tasks"
      } until you do.${left} ` + `You can change this later in each task's settings.`,
    confirmLabel: "Add to tasks",
    otherLabel: many ? "Only add classes" : "Only add class",
  };
}
