import { describe, expect, test } from "vitest";
import {
  MAX_LOGGERS_PER_LOOKUP,
  SELF,
  addFiles,
  checkBatch,
  filePilot,
  loggerConsensus,
  notATracklog,
  pilotClassFor,
  collidingRows,
  decideTask,
  fileKey,
  flightDayIn,
  loggerLookups,
  matchTasksToFlight,
  routeFiles,
  stopsTheBatch,
  withLinkedTask,
  type FileRow,
  type LinkedTask,
  type LoggerPilot,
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

  // The server refuses a track on any task of another day, for everyone, so
  // a task a person named cannot stand against the file's day.
  test.each(["link", "hand"] as const)(
    "a task named by %s gives way to the task of the file's day",
    (source) => {
      const named: TaskSelection = { compId: "big", taskId: "d5", source };
      expect(decideTask(named, one("d4"))).toEqual({
        selection: { compId: "big", taskId: "d4", source: "file" },
        note: { kind: "from-file", day: "2026-12-04" },
      });
    }
  );

  test("a named task on a day nothing was flown is dropped: the file has no task", () => {
    const named: TaskSelection = { compId: "big", taskId: "d5", source: "hand" };
    expect(decideTask(named, { kind: "none", day: "2026-11-20" })).toEqual({
      selection: { compId: "big", taskId: "", source: "default" },
      note: { kind: "no-task-that-day", day: "2026-11-20" },
    });
  });

  test("two tasks that day: a named one of them stands, any other is a question", () => {
    const both = {
      kind: "several" as const,
      day: "2026-12-04",
      choices: [
        { compId: "big", taskId: "d4" },
        { compId: "big", taskId: "d4b" },
      ],
    };
    const picked: TaskSelection = { compId: "big", taskId: "d4b", source: "hand" };
    expect(decideTask(picked, both).selection).toEqual(picked);
    const elsewhere: TaskSelection = { compId: "big", taskId: "d5", source: "link" };
    expect(decideTask(elsewhere, both).selection).toEqual({
      compId: "big",
      taskId: "",
      source: "default",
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

  test("a pilot who picks one of the several keeps it, with the day's tasks still to choose from", () => {
    const choices = [
      { compId: "big", taskId: "open5" },
      { compId: "big", taskId: "sport5" },
    ];
    const picked: TaskSelection = { compId: "big", taskId: "sport5", source: "hand" };
    expect(decideTask(picked, { kind: "several", choices, day: "2026-12-05" })).toEqual({
      selection: picked,
      note: { kind: "pick-one", day: "2026-12-05", choices },
    });
  });

  test("nothing flown that day: the guess is withdrawn, and the file has no task", () => {
    expect(decideTask(guess, { kind: "none", day: "2026-11-20" })).toEqual({
      selection: { compId: guess.compId, taskId: "", source: "default" },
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
    // The rows already there are the same rows: nothing said of them is lost.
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

describe("routeFiles", () => {
  const week = comp("big", [
    { id: "d3", date: "2026-12-03" },
    { id: "d4", date: "2026-12-04" },
    { id: "d5", date: "2026-12-05" },
  ]);
  const elsewhere = comp("other", [{ id: "o4", date: "2026-12-04" }]);
  const guess: TaskSelection = { compId: "big", taskId: "d5", source: "default" };

  /** A row whose file was flown at this instant; null for one still being read. */
  const row = (id: string, takeoffAt: string | null, extra: Partial<FileRow> = {}): FileRow => ({
    id,
    file: file(`${id}.igc`),
    preflight:
      takeoffAt === null
        ? null
        : { isIgc: true, loggerId: null, pilotName: null, summary: flight(takeoffAt) },
    handTask: null,
    handPilot: null,
    ...extra,
  });
  const ON_THE_3RD = "2026-12-03T01:00:00.000Z";
  const ON_THE_4TH = "2026-12-04T01:00:00.000Z";
  const ON_THE_5TH = "2026-12-05T01:00:00.000Z";
  const tasks = (routed: { rows: { taskId: string }[] }) => routed.rows.map((r) => r.taskId);

  test("no file: the form's own selection, untouched", () => {
    expect(routeFiles([week], [], guess)).toEqual({ compId: "big", rows: [] });
  });

  test("one file takes the guessed task's place, and says why", () => {
    const routed = routeFiles([week], [row("a", ON_THE_4TH)], guess);
    expect(routed.compId).toBe("big");
    expect(routed.rows[0]).toMatchObject({
      taskId: "d4",
      taskSource: "file",
      note: { kind: "from-file", day: "2026-12-04" },
    });
  });

  test("a file still being read keeps what the form had", () => {
    expect(routeFiles([week], [row("a", null)], guess).rows[0]).toMatchObject({
      taskId: "d5",
      taskSource: "default",
      note: null,
    });
  });

  test("one file may move the form to the competition it was flown in", () => {
    const fromOther: TaskSelection = { compId: "other", taskId: "o4", source: "default" };
    const routed = routeFiles([elsewhere, week], [row("a", ON_THE_5TH)], fromOther);
    expect(routed.compId).toBe("big");
    expect(tasks(routed)).toEqual(["d5"]);
  });

  test("a competition somebody named is never left, whatever the file's date", () => {
    const linked: TaskSelection = { compId: "other", taskId: "o4", source: "link" };
    const routed = routeFiles([elsewhere, week], [row("a", ON_THE_5TH)], linked, {
      compNamed: true,
    });
    expect(routed.compId).toBe("other");
    // The competition stands. The linked task does not: the file was flown
    // on a day that competition has no task for.
    expect(routed.rows[0]).toMatchObject({
      taskId: "",
      note: { kind: "no-task-that-day", day: "2026-12-05" },
    });
  });

  test("a task picked by hand does not stand over the file's date", () => {
    const picked = row("a", ON_THE_4TH, { handTask: { compId: "big", taskId: "d5" } });
    expect(routeFiles([week], [picked], guess).rows[0]).toMatchObject({
      taskId: "d4",
      taskSource: "file",
      note: { kind: "from-file" },
    });
  });

  test("two competitions flying that day: the form asks which, and guesses neither", () => {
    const routed = routeFiles([elsewhere, week], [row("a", ON_THE_4TH)], guess);
    expect(routed.compId).toBe("");
    expect(routed.rows[0]).toMatchObject({ taskId: "", taskSource: "default", note: null });
    // Several files the same: none of them names one competition.
    expect(
      routeFiles([elsewhere, week], [row("a", ON_THE_4TH), row("b", ON_THE_4TH)], guess).compId
    ).toBe("");
  });

  test("two competitions flying that day: where they last submitted settles it", () => {
    const routed = routeFiles([elsewhere, week], [row("a", ON_THE_4TH)], guess, {
      preferCompId: "other",
    });
    expect(routed.compId).toBe("other");
    expect(tasks(routed)).toEqual(["o4"]);
  });

  test("two competitions flying that day: the one somebody named is kept", () => {
    const routed = routeFiles([elsewhere, week], [row("a", ON_THE_4TH)], guess, {
      compNamed: true,
    });
    expect(routed.compId).toBe("big");
    expect(tasks(routed)).toEqual(["d4"]);
  });

  test("several files are each set against the task of their own day", () => {
    const routed = routeFiles(
      [week],
      [row("a", ON_THE_3RD), row("b", ON_THE_4TH), row("c", ON_THE_5TH)],
      guess
    );
    expect(tasks(routed)).toEqual(["d3", "d4", "d5"]);
    expect(routed.rows.every((r) => r.taskSource === "file")).toBe(true);
  });

  test("several files: a linked task is not handed to every one of them", () => {
    const linked: TaskSelection = { compId: "big", taskId: "d5", source: "link" };
    const routed = routeFiles([week], [row("a", ON_THE_4TH), row("b", ON_THE_5TH)], linked, {
      compNamed: true,
    });
    // Had the link stood for both, they would collide and neither could go.
    expect(tasks(routed)).toEqual(["d4", "d5"]);
  });

  test("several files: one from a day nothing was flown is left for the pilot", () => {
    const routed = routeFiles([week], [row("a", ON_THE_5TH), row("b", "2026-11-20T01:00:00.000Z")], guess);
    expect(routed.rows[1]).toMatchObject({
      taskId: "",
      note: { kind: "no-task-that-day", day: "2026-11-20" },
    });
  });

  test("several files all go to the competition the first datable one names", () => {
    const fromOther: TaskSelection = { compId: "other", taskId: "o4", source: "default" };
    const routed = routeFiles(
      [elsewhere, week],
      // The first is flown on a day both competitions flew, so it cannot say.
      [row("a", ON_THE_4TH), row("b", ON_THE_5TH)],
      fromOther
    );
    expect(routed.compId).toBe("big");
    expect(tasks(routed)).toEqual(["d4", "d5"]);
  });

  test("a hand pick made for another competition is dropped, not carried over", () => {
    const stale = row("a", ON_THE_4TH, { handTask: { compId: "other", taskId: "o4" } });
    const routed = routeFiles([elsewhere, week], [stale, row("b", ON_THE_5TH)], guess, {
      compNamed: true,
    });
    expect(tasks(routed)).toEqual(["d4", "d5"]);
  });

  test("the pilot's class picks between two classes' tasks, per file", () => {
    const twoClasses = comp("c", [
      { id: "open5", date: "2026-12-05", classes: ["open"] },
      { id: "sport5", date: "2026-12-05", classes: ["sport"] },
    ]);
    const base: TaskSelection = { compId: "c", taskId: "open5", source: "default" };
    const rows = [row("a", ON_THE_5TH)];
    expect(tasks(routeFiles([twoClasses], rows, base))).toEqual([""]);
    expect(tasks(routeFiles([twoClasses], rows, base, { pilotClassOf: () => "sport" }))).toEqual([
      "sport5",
    ]);
  });

  test("routing what was routed changes nothing", () => {
    const rows = [row("a", ON_THE_3RD), row("b", ON_THE_4TH)];
    const once = routeFiles([week], rows, guess);
    expect(routeFiles([week], rows, guess)).toEqual(once);
  });
});

describe("withLinkedTask", () => {
  // The task a link named, flown long before the open list's two days.
  const linked: LinkedTask = {
    comp: {
      comp_id: "old",
      name: "Unungra Cup",
      category: "hg",
      timezone: "Australia/Sydney",
      close_date: null,
    },
    task: {
      task_id: "t4",
      name: "Task 4",
      task_date: "2020-12-12",
      pilot_classes: ["open"],
      has_xctsk: true,
    },
    closed: false,
  };
  const link: TaskSelection = { compId: "old", taskId: "t4", source: "link" };
  const flown = (takeoffAt: string): FileRow => ({
    id: "a",
    file: file("a.igc"),
    preflight: { isIgc: true, loggerId: null, pilotName: null, summary: flight(takeoffAt) },
    handTask: null,
    handPilot: null,
  });
  const today = comp("now", [{ id: "n1", date: "2026-12-07" }]);

  test("nothing linked: the open list as it is", () => {
    const comps = [today];
    expect(withLinkedTask(comps, null)).toBe(comps);
  });

  test("a linked task outside the open list stands for a file flown on its day", () => {
    const comps = withLinkedTask([today], linked);
    expect(comps.map((c) => c.comp_id)).toEqual(["now", "old"]);
    const routed = routeFiles(comps, [flown("2020-12-12T01:30:00.000Z")], link, {
      compNamed: true,
    });
    expect(routed.rows[0]).toMatchObject({
      taskId: "t4",
      taskSource: "file",
      note: { kind: "from-file", day: "2020-12-12" },
    });
  });

  test("a file flown on another day has no task, and the card is told so", () => {
    const routed = routeFiles(
      withLinkedTask([today], linked),
      [flown("2020-12-14T01:30:00.000Z")],
      link,
      { compNamed: true }
    );
    expect(routed.rows[0]).toMatchObject({
      taskId: "",
      note: { kind: "no-task-that-day", day: "2020-12-14" },
    });
  });

  test("a closed task is not offered, but its competition is named", () => {
    const comps = withLinkedTask([today], { ...linked, closed: true });
    expect(comps.find((c) => c.comp_id === "old")).toMatchObject({
      name: "Unungra Cup",
      tasks: [],
    });
  });

  test("joins its competition when that is already listed for a newer task", () => {
    const listed = comp("old", [{ id: "t9", date: "2026-12-07" }], "Australia/Sydney");
    const comps = withLinkedTask([listed], linked);
    expect(comps).toHaveLength(1);
    expect(comps[0].tasks.map((t) => t.task_id)).toEqual(["t9", "t4"]);
    // Already there: nothing added twice.
    expect(withLinkedTask(comps, linked)).toBe(comps);
  });
});

describe("stopsTheBatch", () => {
  test("a refusal about who is submitting ends the batch", () => {
    expect(stopsTheBatch({ code: "no_pilot_match" })).toBe(true);
    expect(stopsTheBatch({ code: "rate_limited" })).toBe(true);
    expect(stopsTheBatch({ code: "anonymous_not_permitted" })).toBe(true);
    expect(stopsTheBatch({ code: "comp_full" })).toBe(true);
    // Whatever the code, the server said which field: the identifier's.
    expect(stopsTheBatch({ field: "identifier" })).toBe(true);
  });

  test("a refusal about one file or its task is that file's alone", () => {
    expect(stopsTheBatch({ code: "invalid_file" })).toBe(false);
    expect(stopsTheBatch({ code: "submissions_closed", field: "task" })).toBe(false);
    expect(stopsTheBatch({ code: "task_pilot_limit" })).toBe(false);
    // Monday's task is closed to a pilot with no sign-in; Thursday's is not.
    expect(stopsTheBatch({ code: "anonymous_too_late" })).toBe(false);
    expect(stopsTheBatch({ code: "replace_needs_sign_in" })).toBe(false);
    expect(stopsTheBatch({ code: "link_not_confirmed" })).toBe(false);
    expect(stopsTheBatch({})).toBe(false);
  });
});

describe("loggerLookups", () => {
  test("asks about each logger once, and about nothing for files with none", () => {
    expect(loggerLookups(["XCT:a1", null, "XCT:a1", "XFM:123", undefined])).toEqual([
      ["XCT:a1", "XFM:123"],
    ]);
    expect(loggerLookups([null])).toEqual([]);
  });

  test("splits a big drop into requests the route accepts", () => {
    const many = Array.from({ length: MAX_LOGGERS_PER_LOOKUP + 3 }, (_, i) => `XFM:${1000 + i}`);
    expect(loggerLookups(many).map((g) => g.length)).toEqual([MAX_LOGGERS_PER_LOOKUP, 3]);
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

describe("who each file is for", () => {
  /** A file read, with this logger in its A record. */
  const logged = (id: string, loggerId: string | null, extra: Partial<FileRow> = {}): FileRow => ({
    id,
    file: file(`${id}.igc`),
    preflight: { isIgc: true, loggerId, pilotName: null, summary: null },
    handTask: null,
    handPilot: null,
    ...extra,
  });
  const jane: LoggerPilot = { comp_pilot_id: "p-jane", name: "Jane", pilot_class: "open", via: "comp" };
  const bob: LoggerPilot = { comp_pilot_id: "p-bob", name: "Bob", pilot_class: "sport", via: "comp" };
  const known = { L1: jane, L2: jane, L3: bob, L4: null };
  const roster = [
    { comp_pilot_id: "p-jane", pilot_class: "open" },
    { comp_pilot_id: "p-bob", pilot_class: "sport" },
  ];

  test("a signed-out pilot is proposed only when every file's logger flew for them", () => {
    expect(loggerConsensus([logged("a", "L1"), logged("b", "L2")], known)).toBe(jane);
    expect(loggerConsensus([logged("a", "L1"), logged("b", "L3")], known)).toBeNull();
    expect(loggerConsensus([logged("a", "L1"), logged("b", null)], known)).toBeNull();
    expect(loggerConsensus([logged("a", "L4")], known)).toBeNull();
    expect(loggerConsensus([], known)).toBeNull();
  });

  const ctx = {
    forOthers: true,
    ownEntry: "p-me",
    known,
    roster,
    single: false,
    actsAsAdmin: true,
  };

  test("someone who submits only for themselves is always Myself", () => {
    expect(filePilot(logged("a", "L3"), { ...ctx, forOthers: false })).toEqual({
      value: SELF,
      fromLogger: false,
    });
  });

  test("a pick by hand stands; a pick of the own entry is Myself", () => {
    expect(filePilot(logged("a", "L1", { handPilot: "p-bob" }), ctx)).toEqual({
      value: "p-bob",
      fromLogger: false,
    });
    expect(filePilot(logged("a", "L1", { handPilot: "p-me" }), ctx).value).toBe(SELF);
  });

  test("otherwise the logger chooses, among the pilots on offer", () => {
    expect(filePilot(logged("a", "L3"), ctx)).toEqual({ value: "p-bob", fromLogger: true });
    expect(filePilot(logged("a", "L1"), { ...ctx, ownEntry: "p-jane" })).toEqual({
      value: SELF,
      fromLogger: false,
    });
    expect(filePilot(logged("a", "L3"), { ...ctx, roster: roster.slice(0, 1) }).value).toBe("");
  });

  test("a file nothing is known about is Myself, unless an organiser files several", () => {
    expect(filePilot(logged("a", null), ctx).value).toBe("");
    expect(filePilot(logged("a", null), { ...ctx, single: true }).value).toBe(SELF);
    expect(filePilot(logged("a", null), { ...ctx, actsAsAdmin: false }).value).toBe(SELF);
  });

  test("the class is the own entry's for Myself, the roster's for anyone else", () => {
    expect(pilotClassFor(SELF, "floater", roster)).toBe("floater");
    expect(pilotClassFor("p-bob", "floater", roster)).toBe("sport");
    expect(pilotClassFor("p-nobody", "floater", roster)).toBeNull();
  });
});

describe("the form's own checks before a press sends anything", () => {
  const read = (id: string, isIgc: boolean): FileRow => ({
    id,
    file: file(`${id}.txt`),
    preflight: { isIgc, loggerId: null, pilotName: null, summary: null },
    handTask: null,
    handPilot: null,
  });
  const unread = (name: string): FileRow => ({
    id: name,
    file: file(name),
    preflight: null,
    handTask: null,
    handPilot: null,
  });

  test("a tracklog is known by its contents, or until they are read, its name", () => {
    expect(notATracklog(read("a", true))).toBe(false);
    expect(notATracklog(read("a", false))).toBe(true);
    expect(notATracklog(unread("day1.IGC"))).toBe(false);
    expect(notATracklog(unread("notes.txt"))).toBe(true);
  });

  const f = (id: string, taskId: string, pilot = SELF) => ({
    row: read(id, true),
    taskId,
    note: null,
    pilot,
  });
  const ok = { signedIn: true, identified: false, registrationUnchosen: false, compName: "Bright" };

  test("a file with no task or no pilot is said on its own card", () => {
    const problem = checkBatch(
      [f("a", ""), f("b", "t1", ""), f("c", "t2"), { ...f("d", ""), note: { kind: "no-task-that-day", day: "2026-12-05" } as const }],
      ok
    );
    expect(problem?.on).toBe("cards");
    const refusals = problem?.on === "cards" ? problem.refusals : {};
    expect(Object.keys(refusals)).toEqual(["a", "b", "d"]);
    expect(refusals.a).toEqual({ message: "Choose a task.", about: "task" });
    expect(refusals.b).toEqual({ message: "Choose a pilot.", about: "pilot" });
    expect(refusals.d.about).toBe("task");
  });

  test("a signed-out pilot must say who the track is for", () => {
    expect(checkBatch([f("a", "t1")], { ...ok, signedIn: false })).toEqual({
      on: "form",
      message: "Tell us who the track is for.",
      code: "bad_identifier",
    });
    expect(checkBatch([f("a", "t1")], { ...ok, signedIn: false, identified: true })).toBeNull();
  });

  test("two registrations that could be theirs, for a file of their own", () => {
    expect(checkBatch([f("a", "t1")], { ...ok, registrationUnchosen: true })).toMatchObject({
      on: "form",
      code: "identity_ambiguous",
    });
    expect(checkBatch([f("a", "t1", "p-bob")], { ...ok, registrationUnchosen: true })).toBeNull();
  });

  test("two files for one task and one pilot", () => {
    const problem = checkBatch([f("a", "t1"), f("b", "t1")], ok);
    expect(problem?.on).toBe("form");
    expect(problem && "code" in problem ? problem.code : undefined).toBeUndefined();
    expect(checkBatch([f("a", "t1"), f("b", "t2")], ok)).toBeNull();
  });
});
