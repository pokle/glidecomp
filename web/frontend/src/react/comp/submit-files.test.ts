import { describe, expect, test } from "vitest";
import {
  MAX_LOGGERS_PER_LOOKUP,
  addFiles,
  collidingRows,
  decideTask,
  fileKey,
  flightDayIn,
  loggerLookups,
  matchTasksToFlight,
  type FilePreflight,
  type FileRow,
  type TaskSelection,
} from "./submit-files";
import { submissionRequest, type FlightSummaryWire, type OpenComp } from "./submit-track";

/** A flight that took off at this instant. */
function flight(takeoffAt: string | null, extra: Partial<FlightSummaryWire> = {}): FlightSummaryWire {
  return {
    flight_date: takeoffAt ? takeoffAt.slice(0, 10) : null,
    takeoff_at: takeoffAt,
    landing_at: null,
    duration_seconds: null,
    first_fix_at: takeoffAt,
    last_fix_at: null,
    track_length_m: null,
    track_length_airborne_only: false,
    max_altitude_m: null,
    max_altitude_above_takeoff_m: null,
    fix_count: 100,
    median_fix_interval_seconds: 1,
    header_pilot_name: null,
    header_glider_type: null,
    header_glider_id: null,
    header_competition_id: null,
    ...extra,
  };
}

function comp(
  compId: string,
  tasks: { id: string; date: string; classes?: string[] }[],
  timezone: string | null = "Australia/Melbourne"
): OpenComp {
  return {
    comp_id: compId,
    name: `Comp ${compId}`,
    category: "hg",
    timezone,
    close_date: null,
    suggested_task_id: tasks[tasks.length - 1]?.id ?? "",
    tasks: tasks.map((t) => ({
      task_id: t.id,
      name: `Task ${t.id}`,
      task_date: t.date,
      pilot_classes: t.classes ?? ["open"],
      has_xctsk: true,
    })),
  };
}

/** 10:30 on 5 December in Corryong, which a tracklog dates 4 December. */
const MORNING_OF_THE_5TH = "2026-12-04T23:30:00.000Z";

describe("flightDayIn", () => {
  test("reads the take-off on the competition's calendar, not UTC's", () => {
    expect(flightDayIn(flight(MORNING_OF_THE_5TH), "Australia/Melbourne")).toBe("2026-12-05");
    expect(flightDayIn(flight(MORNING_OF_THE_5TH), "UTC")).toBe("2026-12-04");
    // No zone on the competition yet: UTC, as the server falls back.
    expect(flightDayIn(flight(MORNING_OF_THE_5TH), null)).toBe("2026-12-04");
  });

  test("falls back to the first fix, then to the header's date", () => {
    expect(
      flightDayIn(flight(null, { first_fix_at: MORNING_OF_THE_5TH }), "Australia/Melbourne")
    ).toBe("2026-12-05");
    expect(
      flightDayIn(flight(null, { first_fix_at: null, flight_date: "2026-12-04" }), "Australia/Melbourne")
    ).toBe("2026-12-04");
  });

  test("a file with no flight has no day", () => {
    expect(flightDayIn(null, "Australia/Melbourne")).toBeNull();
    expect(flightDayIn(flight(null, { first_fix_at: null, flight_date: null }), null)).toBeNull();
  });
});

describe("matchTasksToFlight", () => {
  const week = comp("big", [
    { id: "d3", date: "2026-12-03" },
    { id: "d4", date: "2026-12-04" },
    { id: "d5", date: "2026-12-05" },
  ]);

  test("finds the one task flown on the flight's local day", () => {
    expect(matchTasksToFlight([week], flight(MORNING_OF_THE_5TH))).toEqual({
      kind: "one",
      choice: { compId: "big", taskId: "d5" },
      day: "2026-12-05",
    });
  });

  test("says the flight's day when nothing open was flown on it", () => {
    expect(matchTasksToFlight([week], flight("2026-11-20T01:00:00.000Z"))).toEqual({
      kind: "none",
      day: "2026-11-20",
    });
  });

  test("has nothing to say about a file with no flight in it", () => {
    expect(matchTasksToFlight([week], null)).toEqual({ kind: "none", day: null });
  });

  test("two classes flying the same day are both candidates", () => {
    const twoClasses = comp("c", [
      { id: "open5", date: "2026-12-05", classes: ["open"] },
      { id: "sport5", date: "2026-12-05", classes: ["sport"] },
    ]);
    const match = matchTasksToFlight([twoClasses], flight(MORNING_OF_THE_5TH));
    expect(match).toMatchObject({ kind: "several", day: "2026-12-05" });
    expect(match.kind === "several" && match.choices.map((c) => c.taskId)).toEqual([
      "open5",
      "sport5",
    ]);
  });

  test("the pilot's class settles which of them it is", () => {
    const twoClasses = comp("c", [
      { id: "open5", date: "2026-12-05", classes: ["open"] },
      { id: "sport5", date: "2026-12-05", classes: ["Sport"] },
    ]);
    expect(
      matchTasksToFlight([twoClasses], flight(MORNING_OF_THE_5TH), { pilotClass: "sport" })
    ).toMatchObject({ kind: "one", choice: { taskId: "sport5" } });
    // A class no task names has told us nothing, so nothing is ruled out.
    expect(
      matchTasksToFlight([twoClasses], flight(MORNING_OF_THE_5TH), { pilotClass: "floater" })
    ).toMatchObject({ kind: "several" });
  });

  test("a named competition is the only one considered", () => {
    const other = comp("other", [{ id: "o5", date: "2026-12-05" }]);
    const mine = comp("mine", [{ id: "m4", date: "2026-12-04" }]);
    // The date fits the other competition. The pilot followed this one's link.
    expect(
      matchTasksToFlight([other, mine], flight(MORNING_OF_THE_5TH), { onlyCompId: "mine" })
    ).toEqual({ kind: "none", day: "2026-12-05" });
  });

  test("two competitions flying the same day: where they last submitted wins", () => {
    const a = comp("a", [{ id: "a5", date: "2026-12-05" }]);
    const b = comp("b", [{ id: "b5", date: "2026-12-05" }]);
    expect(matchTasksToFlight([a, b], flight(MORNING_OF_THE_5TH))).toMatchObject({
      kind: "several",
    });
    expect(
      matchTasksToFlight([a, b], flight(MORNING_OF_THE_5TH), { preferCompId: "b" })
    ).toMatchObject({ kind: "one", choice: { compId: "b", taskId: "b5" } });
    // A preference for a competition the flight does not fit changes nothing.
    const c = comp("c", [{ id: "c1", date: "2026-11-01" }]);
    expect(
      matchTasksToFlight([a, c], flight(MORNING_OF_THE_5TH), { preferCompId: "c" })
    ).toMatchObject({ kind: "one", choice: { compId: "a" } });
  });

  test("each competition reads the instant on its own calendar", () => {
    // 23:30 UTC on the 4th is the 5th in Corryong and still the 4th in Brazil.
    const corryong = comp("au", [{ id: "au5", date: "2026-12-05" }], "Australia/Melbourne");
    const brazil = comp("br", [{ id: "br4", date: "2026-12-04" }], "America/Sao_Paulo");
    const match = matchTasksToFlight([corryong, brazil], flight(MORNING_OF_THE_5TH));
    expect(match.kind === "several" && match.choices).toEqual([
      { compId: "au", taskId: "au5" },
      { compId: "br", taskId: "br4" },
    ]);
  });
});

describe("decideTask", () => {
  const guess: TaskSelection = { compId: "big", taskId: "d5", source: "default" };
  const one = (taskId: string) =>
    ({ kind: "one", choice: { compId: "big", taskId }, day: "2026-12-04" }) as const;

  test("the form's guess gives way to the file, and says so", () => {
    expect(decideTask(guess, one("d4"))).toEqual({
      selection: { compId: "big", taskId: "d4", source: "file" },
      note: { kind: "from-file", day: "2026-12-04" },
    });
  });

  test("a file may move the form to another competition", () => {
    const match = { kind: "one", choice: { compId: "other", taskId: "o4" }, day: "2026-12-04" } as const;
    expect(decideTask(guess, match).selection).toEqual({
      compId: "other",
      taskId: "o4",
      source: "file",
    });
  });

  test.each(["link", "hand"] as const)(
    "a task named by %s stands, and the file's disagreement is offered",
    (source) => {
      const named: TaskSelection = { compId: "big", taskId: "d5", source };
      expect(decideTask(named, one("d4"))).toEqual({
        selection: named,
        note: {
          kind: "disagrees",
          day: "2026-12-04",
          suggestion: { compId: "big", taskId: "d4" },
        },
      });
    }
  );

  test("a named task the file agrees with gets no note", () => {
    const named: TaskSelection = { compId: "big", taskId: "d4", source: "link" };
    expect(decideTask(named, one("d4"))).toEqual({ selection: named, note: null });
  });

  test("a named task on a day nothing was flown is questioned, with nothing to offer", () => {
    const named: TaskSelection = { compId: "big", taskId: "d5", source: "hand" };
    expect(decideTask(named, { kind: "none", day: "2026-11-20" }).note).toEqual({
      kind: "disagrees",
      day: "2026-11-20",
      suggestion: null,
    });
  });

  test("a file with no date questions nothing", () => {
    const named: TaskSelection = { compId: "big", taskId: "d5", source: "hand" };
    expect(decideTask(named, { kind: "none", day: null })).toEqual({ selection: named, note: null });
    expect(decideTask(guess, { kind: "none", day: null })).toEqual({ selection: guess, note: null });
  });

  test("several tasks that day: the guess is withdrawn and the pilot chooses", () => {
    const choices = [
      { compId: "big", taskId: "open5" },
      { compId: "big", taskId: "sport5" },
    ];
    const decided = decideTask(
      { compId: "big", taskId: "open5", source: "default" },
      { kind: "several", choices, day: "2026-12-05" }
    );
    // Even though the guess was one of them: it knew nothing of their class.
    expect(decided.selection).toEqual({ compId: "big", taskId: "", source: "default" });
    expect(decided.note).toEqual({ kind: "pick-one", day: "2026-12-05", choices });
  });

  test("a pilot who then picks one of the several is not questioned", () => {
    const choices = [
      { compId: "big", taskId: "open5" },
      { compId: "big", taskId: "sport5" },
    ];
    const picked: TaskSelection = { compId: "big", taskId: "sport5", source: "hand" };
    expect(decideTask(picked, { kind: "several", choices, day: "2026-12-05" })).toEqual({
      selection: picked,
      note: null,
    });
  });

  test("nothing flown that day: the guess stays, with the reason it may be wrong", () => {
    expect(decideTask(guess, { kind: "none", day: "2026-11-20" })).toEqual({
      selection: guess,
      note: { kind: "no-task-that-day", day: "2026-11-20" },
    });
  });

  test("deciding twice changes nothing: it is safe to run on every change", () => {
    const first = decideTask(guess, one("d4"));
    expect(decideTask(first.selection, one("d4"))).toEqual(first);
  });
});

/** A stand-in for a File: the rules read only these three. */
const file = (name: string, size = 1000, lastModified = 1) =>
  ({ name, size, lastModified }) as File;

const ids = () => {
  let n = 0;
  return () => `row-${++n}`;
};

describe("the chosen files", () => {
  test("a file picked a second time is not added twice", () => {
    const nextId = ids();
    const first = addFiles([], [file("day1.igc"), file("day2.igc")], nextId);
    expect(first.map((r) => r.id)).toEqual(["row-1", "row-2"]);
    const again = addFiles(first, [file("day2.igc"), file("day3.igc")], nextId);
    expect(again.map((r) => r.file.name)).toEqual(["day1.igc", "day2.igc", "day3.igc"]);
    // The rows already there are the same rows: nothing worked out is lost.
    expect(again[0]).toBe(first[0]);
  });

  test("two different files may share a name", () => {
    expect(fileKey(file("track.igc", 1000))).not.toBe(fileKey(file("track.igc", 2000)));
  });

  test("two files set for one task collide; a file with no task does not", () => {
    const rows = [
      { id: "a", taskId: "d5", pilot: "" },
      { id: "b", taskId: "d5", pilot: "" },
      { id: "c", taskId: "d4", pilot: "" },
      { id: "d", taskId: "", pilot: "" },
      { id: "e", taskId: "", pilot: "" },
    ];
    expect([...collidingRows(rows)].sort()).toEqual(["a", "b"]);
  });

  test("one task for two different pilots is not a collision", () => {
    // An organiser filing a whole day at once.
    const rows = [
      { id: "a", taskId: "d5", pilot: "jane" },
      { id: "b", taskId: "d5", pilot: "bob" },
    ];
    expect(collidingRows(rows).size).toBe(0);
  });
});

describe("loggerLookups", () => {
  const read = (loggerId: string | null): Pick<FileRow, "preflight"> => ({
    preflight: { isIgc: true, loggerId, pilotName: null, summary: null } satisfies FilePreflight,
  });

  test("asks about each logger once, and about nothing for files with none", () => {
    expect(
      loggerLookups([read("XCT:a1"), read(null), read("XCT:a1"), read("XFM:123"), { preflight: null }])
    ).toEqual([["XCT:a1", "XFM:123"]]);
    expect(loggerLookups([read(null)])).toEqual([]);
  });

  test("splits a big drop into requests the route accepts", () => {
    const rows = Array.from({ length: MAX_LOGGERS_PER_LOOKUP + 3 }, (_, i) => read(`XFM:${1000 + i}`));
    const groups = loggerLookups(rows);
    expect(groups.map((g) => g.length)).toEqual([MAX_LOGGERS_PER_LOOKUP, 3]);
  });
});

describe("submitting by the file's logger", () => {
  test("names the logger and the pilot the submitter confirmed", () => {
    expect(
      submissionRequest("c1", "t1", {
        kind: "anonymous-logger",
        loggerId: "XCT:1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
        compPilotId: "abcd",
      })
    ).toEqual({
      path: "/api/comp/c1/task/t1/igc/open-submit",
      headers: {
        "x-pilot-ident-kind": "logger_id",
        "x-pilot-ident": "XCT%3A1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
        "x-comp-pilot": "abcd",
      },
    });
  });
});
