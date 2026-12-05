/**
 * The competition page's task list: the flying day, and under it ONE row for
 * each task (owner's decision, 5 December 2026; docs/interaction-guide.md 5.7).
 *
 * It used to be one row for each class of each task, so a task flown by open
 * and floater was two rows, both opening the same page. A reader took them
 * for two tasks: an organiser who opened "the floater task" and pressed
 * Delete would have deleted the open task with it. A row is one task now, and
 * its classes are a fact on its second line.
 *
 * Pure, and free of the DOM: the comp page is server-rendered.
 */
import type { TaskSummary } from "./types";

export interface TaskDay {
  date: string;
  /** The day's tasks, one entry each, ordered as {@link tasksByDay} says. */
  tasks: TaskSummary[];
}

/**
 * A task's classes in the order the competition declares them (an organiser's
 * order carries meaning that alphabetical does not). A class the competition
 * no longer lists still shows, after the ones it does, alphabetically.
 */
export function orderedClasses(
  taskClasses: readonly string[],
  compClasses: readonly string[]
): string[] {
  const rank = (cls: string) => {
    const i = compClasses.indexOf(cls);
    return i === -1 ? compClasses.length : i;
  };
  return [...taskClasses].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Newest day first: the current one is what a returning visitor came for, so
 * it lands at the top without being dressed up differently from the rest.
 *
 * Within a day, tasks run in the order of the first class each one serves:
 * two classes routinely fly different tasks on the same day (an imported
 * AirScore comp scores them as separate comps entirely, as the Corryong
 * sample does), and the open class's task comes before the floater's because
 * the competition lists open first. Tasks that tie keep the order they came
 * in, and a task with no class at all goes last: an odd record is a reason to
 * show a task plainly, never to drop it off the page.
 */
export function tasksByDay(
  tasks: readonly TaskSummary[],
  compClasses: readonly string[]
): TaskDay[] {
  const firstClassRank = (task: TaskSummary) => {
    const ranks = task.pilot_classes.map((cls) => {
      const i = compClasses.indexOf(cls);
      return i === -1 ? compClasses.length : i;
    });
    return ranks.length === 0 ? compClasses.length + 1 : Math.min(...ranks);
  };

  const byDate = new Map<string, TaskSummary[]>();
  for (const task of tasks) {
    const list = byDate.get(task.task_date) ?? [];
    list.push(task);
    byDate.set(task.task_date, list);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, dayTasks]) => ({
      date,
      // Array.prototype.sort is stable, so ties keep the tasks' own order.
      tasks: [...dayTasks].sort((a, b) => firstClassRank(a) - firstClassRank(b)),
    }));
}
