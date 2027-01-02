import { describe, expect, test } from "vitest";
import { taskDateMessage } from "./task-date-message";

const task = (track_count: number) => ({ task_date: "2027-01-02", track_count });

describe("taskDateMessage", () => {
  test("warns when the day moves under tracks, and names the new day", () => {
    expect(taskDateMessage(task(3), "2027-01-03")).toBe(
      "This task has 3 tracks on file. Any not flown on Sun, 3 Jan 2027 will score 0. " +
        "To set up another day, use Clone task in the task page’s ⋯ menu instead."
    );
    expect(taskDateMessage(task(1), "2027-01-03")).toContain(
      "This task has 1 track on file. Unless it was flown on Sun, 3 Jan 2027, it will score 0."
    );
  });

  test("says nothing with no tracks, on the saved day, or with no day picked", () => {
    expect(taskDateMessage(task(0), "2027-01-03")).toBeNull();
    expect(taskDateMessage(task(3), "2027-01-02")).toBeNull();
    expect(taskDateMessage(task(3), "")).toBeNull();
  });
});
