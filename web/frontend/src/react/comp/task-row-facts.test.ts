import { describe, expect, it } from "vitest";
import { taskRowSummary } from "./task-row-facts";

const task = {
  pilot_classes: ["sport", "open"],
  has_xctsk: true,
  missing_sss: false,
  missing_ess: false,
  line_goal: false,
};

describe("taskRowSummary", () => {
  it("lists the classes in the comp's order", () => {
    expect(taskRowSummary(task, ["open", "sport", "floater"])).toEqual({
      text: "open, sport",
      badges: [],
    });
  });

  it("says a task is for all pilot classes instead of naming every one", () => {
    expect(taskRowSummary(task, ["open", "sport"])).toEqual({
      text: "All pilot classes",
      badges: [],
    });
  });

  it("names the class of a comp that has only one", () => {
    expect(taskRowSummary({ ...task, pilot_classes: ["open"] }, ["open"])).toEqual({
      text: "open",
      badges: [],
    });
  });

  it("names the classes when the task carries one the comp dropped", () => {
    // Every comp class plus a dropped one, and the same count with one swapped.
    const withDropped = { ...task, pilot_classes: ["floater", "sport", "open"] };
    expect(taskRowSummary(withDropped, ["open", "sport"])?.text).toBe("open, sport, floater");
    expect(taskRowSummary(task, ["open", "floater"])?.text).toBe("open, sport");
  });

  it("says a route is not set, and badges what scoring falls back on", () => {
    expect(
      taskRowSummary(
        { ...task, pilot_classes: [], has_xctsk: false, missing_sss: true, line_goal: true },
        []
      )
    ).toEqual({ text: "Route not set yet", badges: ["no-sss", "goal-line"] });
  });

  it("badges a practice day, and does not say it lacks a route", () => {
    expect(taskRowSummary({ ...task, practice: true, has_xctsk: false }, ["open", "sport"])).toEqual({
      text: "All pilot classes",
      badges: ["practice"],
    });
  });

  it("is a badge alone when there are no facts", () => {
    expect(taskRowSummary({ ...task, pilot_classes: [], missing_ess: true }, [])).toEqual({
      text: "",
      badges: ["no-ess"],
    });
  });

  it("is null with nothing to say", () => {
    expect(taskRowSummary({ ...task, pilot_classes: [] }, [])).toBeNull();
  });
});
