import { describe, expect, test } from "bun:test";
import { findMisfiled, type FiledTrack } from "./lib/misfiled-tracks";

const TASKS = [
  { taskId: "d1", taskName: "Day 1", taskDay: "2026-01-05" },
  { taskId: "d2", taskName: "Day 2", taskDay: "2026-01-06" },
  { taskId: "d4", taskName: "Day 4", taskDay: "2026-01-08" },
];

function track(taskId: string, pilot: string, sha: string, day: FiledTrack["day"] = { kind: "ok" }): FiledTrack {
  const task = TASKS.find((t) => t.taskId === taskId)!;
  return { ...task, compPilotId: pilot, pilotName: pilot, sha256: sha, day };
}

describe("findMisfiled", () => {
  test("a competition filed on its own days has nothing to report", () => {
    expect(findMisfiled([track("d1", "jane", "a"), track("d2", "jane", "b")], TASKS)).toEqual([]);
  });

  test("the Big K case: a Day 1 flight also on Day 4 is deleted, not moved", () => {
    const found = findMisfiled(
      [
        track("d1", "jane", "a"),
        track("d4", "jane", "a", { kind: "wrong-day", flightDay: "2026-01-05" }),
      ],
      TASKS
    );
    expect(found).toHaveLength(1);
    expect(found[0].track.taskId).toBe("d4");
    expect(found[0].belongsOn?.taskId).toBe("d1");
    expect(found[0].belongsOnOccupied).toBe(true);
  });

  test("a flight only on the wrong day can move to its own, even to a task with no tracks", () => {
    const found = findMisfiled(
      [track("d4", "jane", "a", { kind: "wrong-day", flightDay: "2026-01-06" })],
      TASKS
    );
    expect(found[0].belongsOn?.taskId).toBe("d2");
    expect(found[0].belongsOnOccupied).toBe(false);
  });

  test("a flight from a day with no task belongs nowhere", () => {
    const found = findMisfiled(
      [track("d4", "jane", "a", { kind: "wrong-day", flightDay: "2026-01-20" })],
      TASKS
    );
    expect(found[0].belongsOn).toBeNull();
  });

  test("a file that names no day is reported", () => {
    const found = findMisfiled([track("d1", "jane", "a", { kind: "no-date", flightDay: null })], TASKS);
    expect(found[0].reasons[0]).toContain("does not say which day");
  });
});
