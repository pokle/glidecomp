import { describe, expect, it } from "vitest";
import { classAddition, saveAdditionQuestion } from "./added-classes";

const task = (...pilot_classes: string[]) => ({ pilot_classes });

describe("classAddition", () => {
  it("is null when no class is new", () => {
    expect(classAddition([task("open")], ["open", "floater"], ["open"])).toBeNull();
    expect(classAddition([task("open")], ["open"], ["open"])).toBeNull();
  });

  it("is null when the competition has no tasks", () => {
    expect(classAddition([], ["open"], ["open", "floater"])).toBeNull();
  });

  it("counts the tasks that score every class the competition had", () => {
    expect(
      classAddition([task("open"), task("open")], ["open"], ["open", "floater"])
    ).toEqual({ classes: ["floater"], taskCount: 2, leftCount: 0 });
  });

  it("leaves a task that is only for some classes as it is, and counts it", () => {
    const tasks = [task("open", "sport"), task("sport")];
    expect(
      classAddition(tasks, ["open", "sport"], ["open", "sport", "floater"])
    ).toEqual({ classes: ["floater"], taskCount: 1, leftCount: 1 });
  });

  it("is null when every task is only for some classes", () => {
    const tasks = [task("open"), task("sport")];
    expect(
      classAddition(tasks, ["open", "sport"], ["open", "sport", "floater"])
    ).toBeNull();
  });

  it("does not count a task that scores the new class already", () => {
    // A task can still carry a class the competition dropped and now lists again.
    const tasks = [task("open", "floater"), task("floater"), task("open")];
    expect(classAddition(tasks, ["open"], ["open", "floater"])).toEqual({
      classes: ["floater"],
      taskCount: 1,
      leftCount: 0,
    });
  });
});

describe("the words", () => {
  it("one class, several tasks", () => {
    expect(
      saveAdditionQuestion({ classes: ["floater"], taskCount: 6, leftCount: 0 })
    ).toEqual({
      title: "Score floater on 6 existing tasks too?",
      message:
        "Pilots in floater have no scores on these tasks until you do. " +
        "You can change this later in each task's settings.",
      confirmLabel: "Add to tasks",
      otherLabel: "Only add class",
    });
  });

  it("several classes, one task, and the tasks left as they are", () => {
    expect(
      saveAdditionQuestion({ classes: ["floater", "sport"], taskCount: 1, leftCount: 2 })
    ).toEqual({
      title: "Score floater and sport on 1 existing task too?",
      message:
        "Pilots in floater and sport have no scores on this task until you do. " +
        "2 other tasks are only for some classes and stay as they are. " +
        "You can change this later in each task's settings.",
      confirmLabel: "Add to tasks",
      otherLabel: "Only add classes",
    });
  });

  it("one task left as it is", () => {
    expect(
      saveAdditionQuestion({ classes: ["floater"], taskCount: 3, leftCount: 1 }).message
    ).toContain(" 1 other task is only for some classes and stays as it is. ");
  });
});
