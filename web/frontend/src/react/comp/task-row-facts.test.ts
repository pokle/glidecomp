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
    expect(taskRowSummary(task, ["open", "sport"])).toEqual({ text: "open, sport", badges: [] });
  });

  it("says a route is not set, and badges what scoring falls back on", () => {
    expect(
      taskRowSummary(
        { ...task, pilot_classes: [], has_xctsk: false, missing_sss: true, line_goal: true },
        []
      )
    ).toEqual({ text: "Route not set yet", badges: ["no-sss", "goal-line"] });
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
