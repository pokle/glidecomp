import { describe, expect, test } from "vitest";
import { addDays, cloneTaskName, rebaseXctskTimes } from "../src/task-clone";

describe("cloneTaskName", () => {
  test("moves the last number on by one", () => {
    expect(cloneTaskName("Day 1", ["Day 1"])).toEqual({ name: "Day 2", steps: 1 });
  });

  test("skips names already taken, counting the steps", () => {
    expect(cloneTaskName("Day 1", ["Day 1", "Day 2", "day  3"])).toEqual({
      name: "Day 4",
      steps: 3,
    });
  });

  test("moves only the last number, wherever it is", () => {
    expect(cloneTaskName("2026 Day 3 (reserve)", [])).toEqual({
      name: "2026 Day 4 (reserve)",
      steps: 1,
    });
    expect(cloneTaskName("T1", [])).toEqual({ name: "T2", steps: 1 });
  });

  test("keeps a leading zero's width", () => {
    expect(cloneTaskName("Task 09", [])).toEqual({ name: "Task 10", steps: 1 });
    expect(cloneTaskName("Task 007", [])).toEqual({ name: "Task 008", steps: 1 });
  });

  test("a name with no number is the first of a series", () => {
    expect(cloneTaskName("Practice", ["Practice"])).toEqual({ name: "Practice 2", steps: 1 });
    expect(cloneTaskName("Practice", ["Practice", "Practice 2"])).toEqual({
      name: "Practice 3",
      steps: 2,
    });
  });

  test("never longer than the server accepts", () => {
    const long = `${"x".repeat(127)}9`;
    const { name } = cloneTaskName(long, []);
    expect(name.length).toBeLessThanOrEqual(128);
    expect(name.endsWith("10")).toBe(true);
  });
});

describe("addDays", () => {
  test("moves a date on, across a month and a year", () => {
    expect(addDays("2026-01-20", 1)).toBe("2026-01-21");
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("rebaseXctskTimes", () => {
  const route = {
    taskType: "CLASSIC",
    turnpoints: [],
    sss: { type: "RACE", direction: "EXIT", timeGates: ["01:30:00Z", "02:00:00Z"] },
    goal: { type: "CYLINDER", deadline: "07:00:00Z" },
    takeoff: { timeOpen: "00:00:00Z", timeClose: "03:00:00Z" },
  };

  test("keeps the local time across the end of daylight saving", () => {
    // Melbourne leaves daylight saving on Sunday 5 April 2026: 12:30 local
    // is 01:30 UTC on the 4th and 02:30 UTC on the 6th.
    const moved = rebaseXctskTimes(route, "2026-04-04", "2026-04-06", "Australia/Melbourne");
    expect(moved.sss).toEqual({ ...route.sss, timeGates: ["02:30:00Z", "03:00:00Z"] });
    expect(moved.goal).toEqual({ type: "CYLINDER", deadline: "08:00:00Z" });
    expect(moved.takeoff).toEqual({ timeOpen: "01:00:00Z", timeClose: "04:00:00Z" });
    expect(moved.turnpoints).toBe(route.turnpoints);
  });

  test("leaves the route alone when the offset does not change", () => {
    const moved = rebaseXctskTimes(route, "2026-01-20", "2026-01-21", "Australia/Melbourne");
    expect(moved).toEqual(route);
  });

  test("leaves the route alone with no zone", () => {
    expect(rebaseXctskTimes(route, "2026-04-04", "2026-04-06", null)).toBe(route);
  });

  test("leaves a time it cannot read as it was", () => {
    const odd = { ...route, goal: { deadline: "late" } };
    const moved = rebaseXctskTimes(odd, "2026-04-04", "2026-04-06", "Australia/Melbourne");
    expect(moved.goal).toEqual({ deadline: "late" });
  });
});
