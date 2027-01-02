/**
 * A class a task still scores after the competition dropped it.
 *
 * The competition's classes (`comp.pilot_classes`) and a task's
 * (`task_class`) are stored apart, and the scorer reads the task's. So a
 * competition that dropped "floater" went on scoring floater on every task
 * that carried it, and nothing said so. This module is how the three places
 * that now say it agree with each other and with the server
 * (`competition-api/src/task-classes.ts`): the task list's warning and its
 * button, the question the Pilot classes settings ask before a save, and the
 * task settings' own list of classes.
 *
 * Pure, and free of the DOM: the comp page that draws the warning is
 * server-rendered.
 */
import type { TaskSummary } from "./types";

type TaskClasses = Pick<TaskSummary, "task_id" | "name" | "pilot_classes">;

/** The classes of a task that the competition no longer lists, in the task's order. */
export function droppedClasses(
  taskClasses: readonly string[],
  compClasses: readonly string[]
): string[] {
  return taskClasses.filter((cls) => !compClasses.includes(cls));
}

export interface DroppedClassTask {
  task_id: string;
  name: string;
  /** The classes this task carries that the competition does not list. */
  dropped: string[];
  /**
   * False when EVERY class of the task is a dropped one. The server leaves
   * such a task alone rather than leave it scoring nobody, so it keeps its
   * warning and is not counted by the button or the question.
   */
  removable: boolean;
}

/** Each task that carries a dropped class, in the tasks' own order. */
export function droppedClassTasks(
  tasks: readonly TaskClasses[],
  compClasses: readonly string[]
): DroppedClassTask[] {
  return tasks.flatMap((task) => {
    const dropped = droppedClasses(task.pilot_classes, compClasses);
    if (dropped.length === 0) return [];
    return [
      {
        task_id: task.task_id,
        name: task.name,
        dropped,
        removable: dropped.length < task.pilot_classes.length,
      },
    ];
  });
}

/** What a save of `compClasses` takes off the tasks: the classes, and how many tasks. */
export interface ClassRemoval {
  /** The classes that come off, in the order the tasks first name them. */
  classes: string[];
  taskCount: number;
}

/**
 * What saving `compClasses` as the competition's classes will take off its
 * tasks, or null when it takes nothing. Mirrors `bringTaskClassesInLine` on
 * the server, so the question asked before the save describes the save.
 */
export function classRemoval(
  tasks: readonly TaskClasses[],
  compClasses: readonly string[]
): ClassRemoval | null {
  const removable = droppedClassTasks(tasks, compClasses).filter((t) => t.removable);
  if (removable.length === 0) return null;
  const classes: string[] = [];
  for (const task of removable) {
    for (const cls of task.dropped) if (!classes.includes(cls)) classes.push(cls);
  }
  return { classes, taskCount: removable.length };
}

/** `a`, `a and b`, `a, b and c`. */
export function listed(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const tasksCounted = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** The task list's warning, after the task's name and a dash. */
export function droppedClassWarning(dropped: readonly string[]): string {
  return `${dropped.length === 1 ? "scores a class" : "scores classes"} this competition no longer has: ${dropped.join(", ")}`;
}

/** The button under the warning, and the title of the question it asks. */
export function removalLabel(removal: ClassRemoval): string {
  return `Remove ${listed(removal.classes)} from ${tasksCounted(removal.taskCount)}`;
}

/** What the button's question says under its title. */
export function removalMessage(removal: ClassRemoval): string {
  return `Pilots in ${listed(removal.classes)} will no longer be scored on ${
    removal.taskCount === 1 ? "this task" : "these tasks"
  }. Their tracks are kept.`;
}

/** The question the Pilot classes settings ask before a save that removes a class. */
export function saveRemovalQuestion(removal: ClassRemoval): { title: string; message: string } {
  const names = listed(removal.classes);
  const many = removal.classes.length > 1;
  const one = removal.taskCount === 1;
  return {
    title: `Remove ${names}?`,
    message:
      `${names} ${many ? "are" : "is"} scored on ${tasksCounted(removal.taskCount)}. ` +
      `Removing ${many ? "them" : "it"} also removes ${many ? "them" : "it"} from ${
        one ? "that task" : "those tasks"
      }. ` +
      `Pilots in ${names} will no longer be scored on ${one ? "it" : "them"}. ` +
      `Their tracks are kept.`,
  };
}
