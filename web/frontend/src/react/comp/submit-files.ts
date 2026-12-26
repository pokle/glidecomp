/**
 * What the submit form works out from the files a pilot chose.
 *
 * The file is the first thing the form asks for, because it answers most of
 * the rest (docs/track-submission.md, "The file answers first"):
 *
 *   - its fixes say which day it was flown, and so which task it is for. Of
 *     the tracks pilots had submitted to glidecomp.com by December 2026, the
 *     flight's local date named the right task for every one, and two were
 *     on file against the wrong day because nothing had compared the two;
 *   - its A record says which logger wrote it, and the tracks already filed
 *     say which pilot that logger has flown for.
 *
 * Everything here PROPOSES. A task chosen from the file is shown with its
 * reason and a way to change it; a task a person named — by a link or by
 * hand — is never overruled, only questioned. DOM-free, so the rules are
 * tested directly (submit-files.test.ts) and not through a rendered form.
 */
import type { ReactNode } from "react";
import { todayInZone } from "../lib/format";
import { SUBMIT_STRINGS as S } from "./submit-strings";
import {
  SUBMIT_FIELD,
  type FlightSummaryWire,
  type OpenComp,
  type OpenTask,
  type SubmitError,
  type TaskChoice,
} from "./submit-track";

/** What `preflightIgc()` (submit-preflight.ts) read out of one file. */
export interface FilePreflight {
  /** False for a file that is not a tracklog at all: a photo, a task file. */
  isIgc: boolean;
  /** `MFR:serial`, or null when the file does not name its device. */
  loggerId: string | null;
  /** The pilot the file's own header names. Shown, never matched on. */
  pilotName: string | null;
  /** Null for a file the parser could not read a flight out of. */
  summary: FlightSummaryWire | null;
}

/**
 * The day a flight was flown, on the calendar of the competition it is for.
 *
 * A task's date is a day in the competition's own zone, and a tracklog's
 * fixes are UTC: a flight that took off at 09:30 in Corryong on 5 December
 * was, by its file, still on 4 December. So the instant is read in the
 * competition's zone. Take-off, else the first fix; the header's date (UTC)
 * only when no fix carried a time.
 */
export function flightDayIn(
  summary: FlightSummaryWire | null,
  timeZone: string | null
): string | null {
  if (!summary) return null;
  const at = summary.takeoff_at ?? summary.first_fix_at;
  if (at) {
    const instant = new Date(at);
    if (!Number.isNaN(instant.getTime())) return todayInZone(timeZone ?? "UTC", instant);
  }
  return summary.flight_date;
}

/** Which open tasks a flight could be for. */
export type FlightTaskMatch =
  /** Exactly one open task was flown that day. */
  | { kind: "one"; choice: TaskChoice; day: string }
  /** More than one: two classes flying the same day, or two competitions. */
  | { kind: "several"; choices: TaskChoice[]; day: string }
  /** None. `day` is null when the file carries no date to go on. */
  | { kind: "none"; day: string | null };

const sameDay = (task: OpenTask, day: string) => task.task_date.slice(0, 10) === day;

const flownByClass = (task: OpenTask, pilotClass: string) =>
  task.pilot_classes.some((c) => c.toLowerCase() === pilotClass.toLowerCase());

/**
 * The open tasks flown on the flight's day.
 *
 * `onlyCompId` is a competition somebody NAMED — its link, or a pick by hand
 * — and nothing outside it is considered: a pilot at one competition is not
 * sent to another because the dates coincide. `preferCompId` only breaks a
 * tie between competitions flying the same day (where the pilot submitted
 * last). `pilotClass`, when the pilot is known, settles which of two classes'
 * tasks is theirs.
 */
export function matchTasksToFlight(
  comps: readonly OpenComp[],
  summary: FlightSummaryWire | null,
  opts: {
    onlyCompId?: string | null;
    preferCompId?: string | null;
    pilotClass?: string | null;
  } = {}
): FlightTaskMatch {
  const only = opts.onlyCompId ? comps.filter((c) => c.comp_id === opts.onlyCompId) : null;
  const considered = only ?? comps;
  // The day to speak of when nothing matches: the named competition's, else UTC.
  const spokenDay = flightDayIn(summary, considered.length === 1 ? considered[0].timezone : null);
  if (!summary || spokenDay === null) return { kind: "none", day: null };

  let found = considered.flatMap((comp) => {
    const day = flightDayIn(summary, comp.timezone);
    if (day === null) return [];
    const tasks = comp.tasks.filter((t) => sameDay(t, day));
    const mine = opts.pilotClass ? tasks.filter((t) => flownByClass(t, opts.pilotClass!)) : [];
    // A class that narrows to nothing has told us nothing: keep them all.
    return (mine.length > 0 ? mine : tasks).map((t) => ({
      compId: comp.comp_id,
      taskId: t.task_id,
      day,
    }));
  });

  if (new Set(found.map((f) => f.compId)).size > 1 && opts.preferCompId) {
    const preferred = found.filter((f) => f.compId === opts.preferCompId);
    if (preferred.length > 0) found = preferred;
  }

  if (found.length === 0) return { kind: "none", day: spokenDay };
  const choices = found.map(({ compId, taskId }) => ({ compId, taskId }));
  if (choices.length === 1) return { kind: "one", choice: choices[0], day: found[0].day };
  return { kind: "several", choices, day: found[0].day };
}

/** What named the task a file is set against. */
export type TaskSource =
  /** The URL: a task page's link, a poster, a QR code. */
  | "link"
  /** The pilot picked it in the list. */
  | "hand"
  /** The file's own date. */
  | "file"
  /** The form's guess before any file: where they last submitted, or today's. */
  | "default";

/** What to tell the pilot about a file's task. Worded in submit-strings.ts. */
export type TaskNote =
  /** The file's day names the task. It is a fact on the card, not a choice. */
  | { kind: "from-file"; day: string }
  /** Several tasks were flown that day: the pilot says which of THOSE. */
  | { kind: "pick-one"; day: string; choices: TaskChoice[] }
  /** Nothing open was flown that day: the file has no task here. */
  | { kind: "no-task-that-day"; day: string };

export interface TaskSelection {
  compId: string;
  /** "" when nothing is chosen and the pilot has to choose. */
  taskId: string;
  source: TaskSource;
}

const isChoice = (sel: TaskSelection, c: TaskChoice) =>
  sel.compId === c.compId && sel.taskId === c.taskId;

/**
 * What a file's date does to the task selected for it.
 *
 * The file's day DECIDES. The server refuses a track on any task of another
 * day, for everyone (competition-api `track-day.ts`), so a task a link named
 * or a pilot picked can only be right when it is a task of that day. Until
 * 2026-12 such a task stood and the form offered a switch; that let a pilot
 * keep a choice the server would now refuse.
 *
 * What is left to a person is the one thing a date cannot say: WHICH of two
 * tasks flown that day (two classes). A link or a pick that names one of
 * them stands.
 *
 * A file whose day the browser could not read decides nothing: the task on
 * the form stays, and the server reads the file again.
 */
export function decideTask(
  current: TaskSelection,
  match: FlightTaskMatch
): { selection: TaskSelection; note: TaskNote | null } {
  const named = current.source === "link" || current.source === "hand";

  switch (match.kind) {
    case "one":
      return {
        selection: { ...match.choice, source: "file" },
        note: { kind: "from-file", day: match.day },
      };
    case "several": {
      const note: TaskNote = { kind: "pick-one", day: match.day, choices: match.choices };
      if (named && match.choices.some((c) => isChoice(current, c))) {
        return { selection: current, note };
      }
      // Already on one of them by the form's own guess is not an answer: the
      // guess knew nothing of the pilot's class. They choose.
      const compId = match.choices.every((c) => c.compId === match.choices[0].compId)
        ? match.choices[0].compId
        : current.compId;
      return { selection: { compId, taskId: "", source: "default" }, note };
    }
    case "none":
      if (match.day === null) {
        // Nothing read from the file. A task a person named stands; a guess
        // stays a guess.
        return { selection: named ? current : { ...current, source: "default" }, note: null };
      }
      return {
        // No task of this competition is open for that day, so the file has
        // none: there is nothing for the pilot to choose between.
        selection: { compId: current.compId, taskId: "", source: "default" },
        note: { kind: "no-task-that-day", day: match.day },
      };
  }
}

/**
 * The task a link named, read from the task and competition themselves
 * (`useLinkedNames`), in the shape of the open list.
 */
export interface LinkedTask {
  comp: Omit<OpenComp, "tasks" | "suggested_task_id">;
  task: OpenTask;
  /** The organiser has closed the task for submissions. */
  closed: boolean;
}

/**
 * The open competitions, with the task a link named among them.
 *
 * `GET /api/comp/open-now` lists the tasks of the last two days, and a link
 * outlives that: a task page stays up, and a poster stays on the wall. The
 * server takes a track on an open task of ANY past day, so long as the file
 * was flown that day (competition-api `track-day.ts`). So the linked task is
 * added to the list the file's day is read against, and the file's day then
 * decides as it does for any open task: a file flown that day is that task's,
 * and a file flown another day says the competition has no task open for it.
 *
 * The competition is added even when its task is closed: the card can then
 * say which competition has no task open for the file's day, where without
 * it the card had no task part at all and Submit did nothing a pilot could
 * see.
 */
export function withLinkedTask(
  comps: readonly OpenComp[],
  linked: LinkedTask | null
): readonly OpenComp[] {
  if (!linked) return comps;
  const tasks = linked.closed ? [] : [linked.task];
  const listed = comps.find((c) => c.comp_id === linked.comp.comp_id);
  if (!listed) {
    return [...comps, { ...linked.comp, suggested_task_id: "", tasks }];
  }
  if (listed.tasks.some((t) => t.task_id === linked.task.task_id)) return comps;
  return comps.map((c) => (c === listed ? { ...c, tasks: [...c.tasks, ...tasks] } : c));
}

// ---------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------

/**
 * One chosen file, and what a person has said about it. Everything else the
 * form shows for it — its task, the reason, its pilot — is worked out from
 * these on every render ({@link routeFiles}), so nothing is stored twice and
 * nothing can be left over from a file that has since been changed.
 */
export interface FileRow {
  id: string;
  file: File;
  /** Null while the browser is still reading it. */
  preflight: FilePreflight | null;
  /** The task the pilot picked for this file by hand. Null while its date decides. */
  handTask: TaskChoice | null;
  /**
   * Only when one person is submitting for several pilots: the roster entry
   * they picked for this file by hand. Null while its logger decides.
   */
  handPilot: string | null;
}

/** A file with the task the form has set it against, and why. */
export interface RoutedRow {
  row: FileRow;
  /** "" when the pilot has to choose. */
  taskId: string;
  taskSource: TaskSource;
  note: TaskNote | null;
}

/**
 * A key for "the same file chosen twice": a second pick of it is dropped, as
 * a pilot who adds files a few at a time will pick one of them again.
 */
export function fileKey(file: Pick<File, "name" | "size" | "lastModified">): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

/** `picked` appended to `rows`, without the files already there. */
export function addFiles(rows: readonly FileRow[], picked: readonly File[], nextId: () => string): FileRow[] {
  const have = new Set(rows.map((r) => fileKey(r.file)));
  const added: FileRow[] = [];
  for (const file of picked) {
    const key = fileKey(file);
    if (have.has(key)) continue;
    have.add(key);
    added.push({ id: nextId(), file, preflight: null, handTask: null, handPilot: null });
  }
  return [...rows, ...added];
}

/**
 * The competition the files are for, and each file's task in it.
 *
 * `base` is what the form holds before any file speaks: the task a link
 * named, the one the pilot picked, or the form's own guess. `compNamed` says
 * a person named the COMPETITION (its link, or a pick by hand), which no file
 * may then move.
 *
 * The files all go to one competition: the one named, else the first that a
 * file's date names, else the form's guess. A day that two competitions flew
 * names neither, and the form's guess is no ground to choose between them:
 * the competition is then "", and the form asks.
 *
 * Each file's task is then looked for in that competition alone. ONE file is
 * the pilot who has just landed, and `base` is that file's task, to be kept
 * or questioned by {@link decideTask}. SEVERAL files are several days: `base`
 * names one task, and several files cannot all be for it, so it is not
 * applied. A file no task was flown on the day of is left for the pilot to
 * place.
 *
 * Pure, and the same for the same inputs, so the form calls it on every
 * render and stores none of it.
 */
export function routeFiles(
  comps: readonly OpenComp[],
  rows: readonly FileRow[],
  base: TaskSelection,
  opts: {
    compNamed?: boolean;
    preferCompId?: string | null;
    /** The class of the pilot a file is for, when that is known. */
    pilotClassOf?: (row: FileRow) => string | null;
  } = {}
): { compId: string; rows: RoutedRow[] } {
  const single = rows.length === 1;
  let compId = base.compId;
  if (!opts.compNamed) {
    // A file flown on a day that more than one competition flew, while no
    // file has named exactly one.
    let undecided = false;
    for (const row of rows) {
      const match = matchTasksToFlight(comps, row.preflight?.summary ?? null, {
        preferCompId: opts.preferCompId,
      });
      const named = new Set(
        (match.kind === "one" ? [match.choice] : match.kind === "several" ? match.choices : []).map(
          (c) => c.compId
        )
      );
      // The first file whose day names exactly one competition decides.
      if (named.size === 1) {
        compId = [...named][0];
        undecided = false;
        break;
      }
      if (named.size > 1) undecided = true;
    }
    if (undecided) compId = "";
  }

  const routed = rows.map((row): RoutedRow => {
    // No competition yet: no task either, until the pilot says which.
    if (!compId) return { row, taskId: "", taskSource: "default", note: null };
    const hand: TaskSelection | null =
      row.handTask && row.handTask.compId === compId ? { ...row.handTask, source: "hand" } : null;
    const current: TaskSelection =
      hand ?? (single && base.compId === compId ? base : { compId, taskId: "", source: "default" });
    if (!row.preflight) {
      return { row, taskId: current.taskId, taskSource: current.source, note: null };
    }
    const match = matchTasksToFlight(comps, row.preflight.summary, {
      onlyCompId: compId,
      preferCompId: opts.preferCompId,
      pilotClass: opts.pilotClassOf?.(row) ?? null,
    });
    const { selection, note } = decideTask(current, match);
    return { row, taskId: selection.taskId, taskSource: selection.source, note };
  });
  return { compId, rows: routed };
}

/**
 * Rows that would overwrite each other: set against one task for one pilot,
 * so only the last one sent would stand. Returns the ids of every row in such
 * a group. Usually a logger that split one flight across two files, which the
 * pilot has to settle before either is sent.
 */
export function collidingRows(
  rows: readonly { id: string; taskId: string; pilot: string }[]
): Set<string> {
  const seen = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.taskId) continue;
    const key = `${row.taskId}\u0000${row.pilot}`;
    seen.set(key, [...(seen.get(key) ?? []), row.id]);
  }
  return new Set([...seen.values()].filter((ids) => ids.length > 1).flat());
}

/**
 * Whether a refusal ends a batch of several files, or is only about its own.
 *
 * A refusal about WHO is submitting — an identifier nobody answers to, a
 * sign-in the competition wants, a spent budget, a closed competition — would
 * be given to every file after it, so the batch stops and the form shows it
 * once, where one file's refusal goes. A refusal about the file or its task
 * is that file's alone: it is shown on its row and the rest are still sent.
 */
export function stopsTheBatch(failure: Pick<SubmitError, "code" | "field">): boolean {
  if (failure.field === SUBMIT_FIELD.identifier || failure.field === SUBMIT_FIELD.registration) {
    return true;
  }
  switch (failure.code) {
    case "bad_identifier":
    case "no_pilot_match":
    case "ambiguous_pilot_match":
    case "logger_mismatch":
    case "identity_ambiguous":
    case "claim_rejected":
    case "anonymous_not_permitted":
    case "registration_closed":
    case "comp_full":
    case "comp_closed":
    case "comp_not_found":
    case "rate_limited":
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// The logger's pilot
// ---------------------------------------------------------------------------

/**
 * The pilot a file's logger last flew for, as
 * `POST /api/comp/:comp_id/logger/resolve` answers. A proposal: the form
 * shows the name, and a person confirms it or says otherwise.
 */
export interface LoggerPilot {
  comp_pilot_id: string;
  name: string;
  pilot_class: string;
  via: "comp" | "account";
  last_task?: { task_id: string; name: string; task_date: string };
}

/** At most this many loggers per request (the route's own cap). */
export const MAX_LOGGERS_PER_LOOKUP = 25;

/** The given logger IDs, each once, in lookup-sized groups. */
export function loggerLookups(loggerIds: readonly (string | null | undefined)[]): string[][] {
  const ids = [...new Set(loggerIds.filter((id): id is string => !!id))];
  const groups: string[][] = [];
  for (let i = 0; i < ids.length; i += MAX_LOGGERS_PER_LOOKUP) {
    groups.push(ids.slice(i, i + MAX_LOGGERS_PER_LOOKUP));
  }
  return groups;
}

// ── Who each file is for, and what stops a press before anything is sent

/** The pilot picker's value for the submitter's own entry, "Myself". */
export const SELF = "self";

/** Who a file is for, as its card's pilot picker shows it. */
export interface FilePilot {
  /** A roster entry's id, {@link SELF}, or "" when nobody is chosen. */
  value: string;
  /** True when the file's logger chose the pilot. */
  fromLogger: boolean;
}

/**
 * Why a file would not go: the server's refusal, or the form's own check.
 * `about` is the part of the card that can fix it, where the reason is shown.
 */
export interface FileRefusal {
  message: string;
  about: "file" | "task" | "pilot";
  /** Who to write to, a sign-in, when to try again (RefusalHelp). */
  help?: ReactNode;
}

/**
 * Signed out: the one pilot EVERY chosen file's logger last flew for, to show
 * for the submitter to confirm in place of the fields that ask who the track
 * is for. One file with no logger, or two loggers that flew for two pilots,
 * and nobody is proposed: the fields ask, as they always did.
 */
export function loggerConsensus(
  rows: readonly FileRow[],
  known: Readonly<Record<string, LoggerPilot | null>>
): LoggerPilot | null {
  let found: LoggerPilot | null = null;
  for (const row of rows) {
    const id = row.preflight?.loggerId;
    const pilot = id ? known[id] : null;
    if (!pilot || (found && found.comp_pilot_id !== pilot.comp_pilot_id)) return null;
    found = pilot;
  }
  return found;
}

/**
 * Who a file is for. A pick by hand stands. Otherwise the file's logger
 * chooses, and the picker says so; a logger that last flew for the
 * submitter's own entry is "Myself". A file nothing is known about is the
 * submitter's own — except for an organiser filing several at once, where
 * "Myself" would quietly put a pilot's track under the organiser: those are
 * left to be answered.
 *
 * Someone who may submit only for themselves is always {@link SELF}.
 */
export function filePilot(
  row: FileRow,
  {
    forOthers,
    ownEntry,
    known,
    roster,
    single,
    actsAsAdmin,
  }: {
    /** Whether the submitter may submit for other pilots of the comp. */
    forOthers: boolean;
    /** The roster entry the submitter's account is linked to, if any. */
    ownEntry: string | null;
    known: Readonly<Record<string, LoggerPilot | null>>;
    /** The pilots they may submit for. */
    roster: readonly { comp_pilot_id: string }[];
    /** One file chosen. */
    single: boolean;
    actsAsAdmin: boolean;
  }
): FilePilot {
  if (!forOthers) return { value: SELF, fromLogger: false };
  // The own entry is "Myself", however it was reached: it is not listed
  // twice, so a pick of it made before the registration answered is SELF.
  if (row.handPilot !== null) {
    return { value: row.handPilot === ownEntry ? SELF : row.handPilot, fromLogger: false };
  }
  const id = row.preflight?.loggerId;
  const pilot = id ? known[id] : null;
  if (pilot && roster.some((p) => p.comp_pilot_id === pilot.comp_pilot_id)) {
    return pilot.comp_pilot_id === ownEntry
      ? { value: SELF, fromLogger: false }
      : { value: pilot.comp_pilot_id, fromLogger: true };
  }
  return { value: single || !actsAsAdmin ? SELF : "", fromLogger: false };
}

/**
 * The class of the pilot a file is for ({@link filePilot}'s value), which
 * settles which of two classes' tasks flown the same day is theirs. Null when
 * it is not known.
 */
export function pilotClassFor(
  pilot: string,
  ownClass: string | null,
  roster: readonly { comp_pilot_id: string; pilot_class: string }[]
): string | null {
  if (pilot === SELF) return ownClass;
  return roster.find((p) => p.comp_pilot_id === pilot)?.pilot_class ?? null;
}

/** What stops a press, said where it can be fixed. */
export type BatchProblem =
  /** On the files' own cards. Row id → the reason. */
  | { on: "cards"; refusals: Record<string, FileRefusal> }
  /** About no one file: under the field that can fix it, or the banner. */
  | { on: "form"; message: string; code?: SubmitError["code"] };

/** A file the form knows is not a tracklog: by its contents, or before they are read, its name. */
export function notATracklog(row: FileRow): boolean {
  return row.preflight ? !row.preflight.isIgc : !row.file.name.toLowerCase().endsWith(".igc");
}

/**
 * The form's own checks on the files as they will be sent, before any is:
 * each file has a task and a pilot, someone is named, a signed-in pilot with
 * two possible registrations has said which, and no two files are for one
 * task and one pilot. The first that fails, in that order; null when none.
 */
export function checkBatch(
  files: readonly { row: FileRow; taskId: string; note: TaskNote | null; pilot: string }[],
  {
    signedIn,
    identified,
    registrationUnchosen,
    compName,
  }: {
    signedIn: boolean;
    /** Signed out: a pilot is proposed, or something was typed to say who. */
    identified: boolean;
    /** Signed in: two registrations could be theirs, and they have not said which. */
    registrationUnchosen: boolean;
    compName: string | null;
  }
): BatchProblem | null {
  // A file with no task, or no pilot, says so on its own card.
  const unanswered: Record<string, FileRefusal> = {};
  for (const f of files) {
    if (!f.taskId) {
      // A file whose day has no open task has nothing to choose: the card
      // already says so, and Submit says it again as the refusal.
      unanswered[f.row.id] = {
        message:
          f.note?.kind === "no-task-that-day"
            ? S.noTaskThatDay(f.note.day, compName)
            : S.chooseTask,
        about: "task",
      };
    }
    else if (f.pilot === "") unanswered[f.row.id] = { message: S.choosePilotFirst, about: "pilot" };
  }
  if (Object.keys(unanswered).length > 0) return { on: "cards", refusals: unanswered };
  if (!signedIn && !identified) {
    return { on: "form", message: "Tell us who the track is for.", code: "bad_identifier" };
  }
  // Asked and unanswered. A nicety only — the server refuses to guess either
  // way (409 identity_ambiguous) — but being stopped before the upload beats
  // being stopped after it.
  if (signedIn && registrationUnchosen && files.some((f) => f.pilot === SELF)) {
    return {
      on: "form",
      message:
        "Tell us which registration is yours, so your track is not filed under a second entry.",
      code: "identity_ambiguous",
    };
  }
  // Two files for one task and one pilot: only the last sent would stand.
  const clash = collidingRows(files.map((f) => ({ id: f.row.id, taskId: f.taskId, pilot: f.pilot })));
  if (clash.size > 0) return { on: "form", message: S.sameTaskTwice };
  return null;
}
