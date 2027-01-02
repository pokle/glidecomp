import { describe, expect, it } from "vitest";
import { compMainAction, nextRoutelessTask, taskMainAction } from "./organiser-action";
import type { CompDetailData, TaskSummary } from "./types";

const TODAY = "2027-01-02";

function task(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    task_id: "t1",
    name: "Task 1",
    task_date: TODAY,
    has_xctsk: true,
    pilot_classes: ["open"],
    missing_sss: false,
    missing_ess: false,
    line_goal: false,
    ...overrides,
  };
}

/** Everything done: waypoints, pilots, a routed task, public. */
function comp(overrides: Partial<CompDetailData> = {}): CompDetailData {
  return {
    comp_id: "abc",
    name: "Cup",
    category: "hg",
    creation_date: "2026-07-12T00:00:00Z",
    close_date: null,
    test: false,
    pilot_classes: ["open"],
    default_pilot_class: "open",
    gap_params: null,
    scoring_format: "gap",
    series_scoring: "total",
    ftv_factor: null,
    team_best_count: null,
    timezone: null,
    open_igc_upload: true,
    open_registration: true,
    tasks: [task()],
    admins: [],
    pilot_count: 70,
    waypoint_count: 45,
    settings_reviewed: true,
    class_coverage_warnings: [],
    ...overrides,
  };
}

const main = (c: CompDetailData, opts: { guideHidden?: boolean; recordDue?: boolean } = {}) =>
  compMainAction({
    urlId: "abc",
    comp: c,
    today: TODAY,
    guideHidden: false,
    recordDue: false,
    onRecordSaved: () => {},
    ...opts,
  });

describe("taskMainAction", () => {
  const base = { urlId: "abc", compName: "Cup", taskId: "t1", taskName: "Task 1" };

  it("is the route until there is one, then the settings", () => {
    const before = taskMainAction({ ...base, needsRoute: true });
    expect(before.label).toBe("Set route");
    expect(before.to).toMatch(/\/task\/task-1-t1\/route$/);
    const after = taskMainAction({ ...base, needsRoute: false });
    expect(after.label).toBe("Task settings");
    expect(after.to).toMatch(/\/task\/task-1-t1\/settings$/);
  });
});

describe("nextRoutelessTask", () => {
  it("is today's or the soonest after, never a day that has gone", () => {
    const tasks = [
      task({ task_id: "past", task_date: "2027-01-01", has_xctsk: false }),
      task({ task_id: "later", task_date: "2027-01-05", has_xctsk: false }),
      task({ task_id: "sooner", task_date: "2027-01-03", has_xctsk: false }),
      task({ task_id: "routed", task_date: TODAY }),
    ];
    expect(nextRoutelessTask(tasks, TODAY)?.task_id).toBe("sooner");
    expect(nextRoutelessTask(tasks.slice(0, 1), TODAY)).toBeUndefined();
  });
});

describe("compMainAction", () => {
  it("walks an organiser through setting up, one step at a time", () => {
    const c = comp({ test: true, waypoint_count: 0, pilot_count: 0, tasks: [] });
    expect(main(c).id).toBe("waypoints");
    c.waypoint_count = 45;
    expect(main(c).id).toBe("pilots");
    c.pilot_count = 70;
    expect(main(c).id).toBe("new-task");
    c.tasks = [task({ has_xctsk: false })];
    expect(main(c)).toMatchObject({ id: "route", label: "Set route for Task 1", word: "Set route" });
    c.tasks = [task()];
    expect(main(c).id).toBe("public");
    c.test = false;
    expect(main(c).id).toBe("settings");
  });

  it("asks for no route for a cancelled task, today's or the only one", () => {
    const off = task({ cancelled: true, has_xctsk: false });
    expect(nextRoutelessTask([off], TODAY)).toBeUndefined();
    expect(main(comp({ tasks: [off] })).id).toBe("new-task");
    expect(main(comp({ tasks: [off, task({ task_id: "t2", name: "Task 2", has_xctsk: false })] })).label).toBe(
      "Set route for Task 2"
    );
  });

  it("asks for the route of today's practice day, then for a task that counts", () => {
    const practice = task({ name: "Practice", practice: true, has_xctsk: false });
    expect(main(comp({ tasks: [practice] })).label).toBe("Set route for Practice");
    expect(main(comp({ tasks: [{ ...practice, has_xctsk: true }] })).id).toBe("new-task");
    // A practice day that has gone needs no route.
    expect(main(comp({ tasks: [{ ...practice, task_date: "2027-01-01" }] })).id).toBe("new-task");
  });

  it("asks for the first task's route whatever its date, as the guide does", () => {
    const past = task({ task_date: "2026-12-30", has_xctsk: false });
    expect(main(comp({ tasks: [past] })).id).toBe("route");
    // With one task routed, a past day without a route is left alone.
    expect(main(comp({ tasks: [past, task({ task_id: "t2" })] })).id).toBe("settings");
  });

  it("drops the guide's steps once the guide is put away, and keeps the day's route", () => {
    const trial = comp({ test: true, waypoint_count: 0, pilot_count: 0 });
    expect(main(trial, { guideHidden: true }).id).toBe("settings");
    trial.tasks = [task({ has_xctsk: false })];
    expect(main(trial, { guideHidden: true }).id).toBe("route");
  });

  it("offers the results record once it is due", () => {
    const due = main(comp(), { recordDue: true });
    expect(due).toMatchObject({ id: "record", word: "Download", download: true });
  });

  it("puts on the button words its name has (WCAG 2.5.3)", () => {
    for (const a of [
      main(comp({ waypoint_count: 0 })),
      main(comp({ tasks: [task({ has_xctsk: false })] })),
      main(comp(), { recordDue: true }),
      main(comp()),
    ]) {
      expect(a.label).toContain(a.word);
    }
  });
});
