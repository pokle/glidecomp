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

  it("says only whose a cancelled task was: no route, no tracks and no scoring fallback to wait for", () => {
    const off = { ...task, cancelled: true, has_xctsk: false, missing_sss: true, has_tracks: false };
    expect(taskRowSummary(off, ["open", "sport"])).toEqual({ text: "All pilot classes", badges: ["cancelled"] });
    expect(taskRowSummary({ ...off, practice: true }, ["open", "sport"])?.badges).toEqual(["cancelled", "practice"]);
  });

  it("is a badge alone when there are no facts", () => {
    expect(taskRowSummary({ ...task, pilot_classes: [], missing_ess: true }, [])).toEqual({
      text: "",
      badges: ["no-ess"],
    });
  });

  describe("who flew", () => {
    const text = (
      counts: Partial<{ pilots: number; flew: number; dnf: number; absent: number }>,
      over: { has_tracks?: boolean; has_xctsk?: boolean } = {}
    ) =>
      taskRowSummary(
        {
          ...task,
          pilot_classes: [],
          turnout: { pilots: 12, flew: 0, dnf: 0, absent: 0, ...counts },
          ...over,
        },
        []
      )?.text.replaceAll("\u00a0", " ") ?? null;

    it("says first how many tracks are missing", () => {
      expect(text({ flew: 5, dnf: 3, absent: 2 })).toBe(
        "2 of 12 tracks missing · 5 flew, 3 DNF, 2 Absent"
      );
    });

    it("keeps a number on the line of what it counts", () => {
      const turnout = { pilots: 12, flew: 5, dnf: 3, absent: 2 };
      expect(taskRowSummary({ ...task, pilot_classes: [], turnout }, [])?.text).toBe(
        "2\u00a0of\u00a012 tracks missing · 5\u00a0flew, 3\u00a0DNF, 2\u00a0Absent"
      );
    });

    it("counts each outcome, out of every pilot, once all are heard from", () => {
      expect(text({ flew: 7, dnf: 3, absent: 2 })).toBe("7 flew, 3 DNF, 2 Absent out of 12");
    });

    it("leaves out an outcome nobody had", () => {
      expect(text({ flew: 5 })).toBe("7 of 12 tracks missing · 5 flew");
      expect(text({ flew: 11, absent: 1 })).toBe("11 flew, 1 Absent out of 12");
    });

    it("is one phrase when every pilot did the same", () => {
      expect(text({ flew: 12 })).toBe("All pilots flew");
      expect(text({ dnf: 12 })).toBe("All pilots DNF");
      expect(text({ absent: 12 })).toBe("All pilots Absent");
      expect(text({})).toBe("No tracks submitted yet");
    });

    it("does not say there are no tracks when one is on file", () => {
      expect(text({}, { has_tracks: true })).toBe("12 of 12 tracks missing");
    });

    it("says nothing with no pilots to count", () => {
      expect(text({ pilots: 0 })).toBeNull();
    });

    it("comes after the classes and a missing route", () => {
      expect(
        taskRowSummary(
          {
            ...task,
            has_xctsk: false,
            turnout: { pilots: 2, flew: 1, dnf: 0, absent: 0 },
          },
          ["open", "sport"]
        )?.text.replaceAll("\u00a0", " ")
      ).toBe("All pilot classes · Route not set yet · 1 of 2 tracks missing · 1 flew");
    });
  });

  it("is null with nothing to say", () => {
    expect(taskRowSummary({ ...task, pilot_classes: [] }, [])).toBeNull();
  });
});
