import { describe, expect, it } from "vitest";
import {
  classRemoval,
  droppedClassTasks,
  droppedClassWarning,
  droppedClasses,
  removalLabel,
  removalMessage,
  saveRemovalQuestion,
} from "./dropped-classes";

const task = (task_id: string, name: string, pilot_classes: string[]) => ({
  task_id,
  name,
  pilot_classes,
});

describe("droppedClasses", () => {
  it("names the classes a task carries that the competition does not list", () => {
    expect(droppedClasses(["open", "floater"], ["open"])).toEqual(["floater"]);
  });

  it("is empty when every class is still the competition's", () => {
    expect(droppedClasses(["open"], ["open", "floater"])).toEqual([]);
  });
});

describe("droppedClassTasks", () => {
  it("lists only the tasks that carry a dropped class, in the tasks' order", () => {
    const tasks = [
      task("a", "Day 1", ["open"]),
      task("b", "Day 2", ["floater", "open"]),
      task("c", "Day 3", ["open", "floater", "sport"]),
    ];
    expect(droppedClassTasks(tasks, ["open"])).toEqual([
      { task_id: "b", name: "Day 2", dropped: ["floater"], removable: true },
      { task_id: "c", name: "Day 3", dropped: ["floater", "sport"], removable: true },
    ]);
  });

  it("marks a task with no other class as not removable", () => {
    // Taking its one class would leave a task that scores nobody, so the
    // server leaves it alone and the warning stays.
    expect(droppedClassTasks([task("a", "Floater day", ["floater"])], ["open"])).toEqual([
      { task_id: "a", name: "Floater day", dropped: ["floater"], removable: false },
    ]);
  });
});

describe("classRemoval", () => {
  it("is null when the save takes nothing off any task", () => {
    expect(classRemoval([task("a", "Day 1", ["open"])], ["open"])).toBeNull();
  });

  it("is null when the only tasks with a dropped class have no other class", () => {
    expect(classRemoval([task("a", "Floater day", ["floater"])], ["open"])).toBeNull();
  });

  it("counts the tasks that change, and names each class once", () => {
    const tasks = [
      task("a", "Day 1", ["open", "floater"]),
      task("b", "Day 2", ["open", "floater", "sport"]),
      task("c", "Floater day", ["floater"]),
      task("d", "Day 4", ["open"]),
    ];
    expect(classRemoval(tasks, ["open"])).toEqual({
      classes: ["floater", "sport"],
      taskCount: 2,
    });
  });
});

describe("the words", () => {
  it("the warning names the class, singular and plural", () => {
    expect(droppedClassWarning(["floater"])).toBe(
      "scores a class this competition no longer has: floater"
    );
    expect(droppedClassWarning(["floater", "sport"])).toBe(
      "scores classes this competition no longer has: floater, sport"
    );
  });

  it("the button and its question", () => {
    const removal = { classes: ["floater"], taskCount: 6 };
    expect(removalLabel(removal)).toBe("Remove floater from 6 tasks");
    expect(removalMessage(removal)).toBe(
      "Pilots in floater will no longer be scored on these tasks. Their tracks are kept."
    );
  });

  it("the button for one task", () => {
    const removal = { classes: ["floater"], taskCount: 1 };
    expect(removalLabel(removal)).toBe("Remove floater from 1 task");
    expect(removalMessage(removal)).toBe(
      "Pilots in floater will no longer be scored on this task. Their tracks are kept."
    );
  });

  it("the question before a save", () => {
    expect(saveRemovalQuestion({ classes: ["floater"], taskCount: 7 })).toEqual({
      title: "Remove floater?",
      message:
        "floater is scored on 7 tasks. Removing it also removes it from those tasks. " +
        "Pilots in floater will no longer be scored on them. Their tracks are kept.",
    });
  });

  it("the question before a save, for several classes and one task", () => {
    expect(saveRemovalQuestion({ classes: ["floater", "sport"], taskCount: 1 })).toEqual({
      title: "Remove floater and sport?",
      message:
        "floater and sport are scored on 1 task. Removing them also removes them from that task. " +
        "Pilots in floater and sport will no longer be scored on it. Their tracks are kept.",
    });
  });
});
