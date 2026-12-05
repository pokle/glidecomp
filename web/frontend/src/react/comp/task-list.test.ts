import { describe, expect, it } from "vitest";
import { orderedClasses, tasksByDay } from "./task-list";
import type { TaskSummary } from "./types";

function task(task_id: string, task_date: string, pilot_classes: string[]): TaskSummary {
  return {
    task_id,
    name: `Task ${task_id}`,
    task_date,
    has_xctsk: true,
    pilot_classes,
    missing_sss: false,
    missing_ess: false,
    line_goal: false,
  };
}

const ids = (tasks: TaskSummary[]) => tasks.map((t) => t.task_id);

describe("tasksByDay", () => {
  it("gives a task flown by several classes ONE row", () => {
    // It was a row for each class, both opening the same page, and read as
    // two tasks: the floater row's Delete would have deleted the open task.
    const days = tasksByDay([task("a", "2026-12-05", ["floater", "open"])], ["open", "floater"]);
    expect(days).toEqual([{ date: "2026-12-05", tasks: [expect.objectContaining({ task_id: "a" })] }]);
  });

  it("puts the newest day first", () => {
    const days = tasksByDay(
      [task("a", "2026-12-04", ["open"]), task("b", "2026-12-06", ["open"]), task("c", "2026-12-05", ["open"])],
      ["open"]
    );
    expect(days.map((d) => d.date)).toEqual(["2026-12-06", "2026-12-05", "2026-12-04"]);
  });

  it("orders a day's tasks by the first class each serves, in the comp's order", () => {
    const days = tasksByDay(
      [
        task("floater", "2026-12-05", ["floater"]),
        task("open", "2026-12-05", ["open"]),
        task("sport", "2026-12-05", ["sport"]),
      ],
      ["open", "sport", "floater"]
    );
    expect(ids(days[0].tasks)).toEqual(["open", "sport", "floater"]);
  });

  it("keeps a task with a class the comp dropped, after the ones it lists", () => {
    const days = tasksByDay(
      [task("dropped", "2026-12-05", ["floater"]), task("open", "2026-12-05", ["open"])],
      ["open"]
    );
    expect(ids(days[0].tasks)).toEqual(["open", "dropped"]);
  });

  it("keeps a task with no class at all, last", () => {
    const days = tasksByDay(
      [task("none", "2026-12-05", []), task("dropped", "2026-12-05", ["floater"]), task("open", "2026-12-05", ["open"])],
      ["open"]
    );
    expect(ids(days[0].tasks)).toEqual(["open", "dropped", "none"]);
  });
});

describe("orderedClasses", () => {
  it("follows the comp's order, not the task's or the alphabet's", () => {
    expect(orderedClasses(["floater", "open"], ["open", "floater"])).toEqual(["open", "floater"]);
  });

  it("puts a class the comp dropped after the ones it lists", () => {
    expect(orderedClasses(["floater", "sport", "open"], ["open"])).toEqual(["open", "floater", "sport"]);
  });
});
