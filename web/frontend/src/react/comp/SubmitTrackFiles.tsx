/**
 * The parts of the submit form that come from the chosen files: the files
 * themselves with what the browser read in each, the reason a task was chosen
 * (or doubted), each file's own task and pilot when there are several, and
 * the pilot a file's logger proposes.
 *
 * Rendering only. What is shown is decided in submit-files.ts, DOM-free and
 * directly tested, and every sentence here is in submit-strings.ts.
 * docs/track-submission.md, "The file answers first".
 */
import { useId, useState } from "react";
import { FileTrigger } from "react-aria-components";
import { Button } from "@/react/rac/button";
import { ChoiceList, SearchableChoiceList, type Choice } from "@/react/rac/choice-list";
import { Label } from "@/react/rac/field";
import { useFormState } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { formatTaskDate } from "../lib/format";
import { useUnits } from "../lib/units";
import {
  flightDayIn,
  type FileRow,
  type LoggerPilot,
  type RoutedRow,
  type TaskNote,
} from "./submit-files";
import { SUBMIT_STRINGS as S } from "./submit-strings";
import {
  formatClockInZone,
  formatDuration,
  formatTrackDistance,
  unnamedClasses,
  SUBMIT_FIELD,
  type OpenComp,
  type OpenTask,
  type TaskChoice,
} from "./submit-track";
import { Fact } from "./SubmitTrackSteps";

const fileList = (files: FileList | null): File[] => (files ? Array.from(files) : []);

/** "Task 3 (sport)": a task's name, with the class its name leaves out. */
function taskLabel(task: OpenTask): string {
  const extra = unnamedClasses(task.name, task.pilot_classes);
  return extra ? `${task.name} (${extra})` : task.name;
}

/**
 * What the browser read in one file: the day it was flown and the flight's
 * outline, so yesterday's file is noticed before it is sent and not on the
 * receipt. The same figures the receipt shows, from the same summary.
 */
function FlightPreview({ row, timezone }: { row: FileRow; timezone: string | null }) {
  const units = useUnits();
  const read = row.preflight;
  if (!read) return <Loading className="text-sm">{S.readingFile}</Loading>;
  if (!read.isIgc) return <p className="text-sm font-medium text-danger">{S.notATracklog}</p>;
  const s = read.summary;
  if (!s) return <p className="text-sm text-muted-foreground">{S.noFlightInFile}</p>;
  const day = flightDayIn(s, timezone);
  return (
    <div className="flex flex-col gap-2">
      {day ? <p className="text-sm font-medium">{S.flownOn(day)}</p> : null}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-6 gap-y-2 text-sm">
        <Fact label="Take off" value={formatClockInZone(s.takeoff_at, timezone)} />
        <Fact label="Landing" value={formatClockInZone(s.landing_at, timezone)} />
        <Fact label="Airborne" value={formatDuration(s.duration_seconds)} />
        <Fact label="Track length" value={formatTrackDistance(s.track_length_m, units)} />
      </dl>
      {read.pilotName ? (
        <p className="text-sm text-muted-foreground">
          Pilot named in the file: <strong>{read.pilotName}</strong>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The IGC files: the button that opens the file picker, and each file chosen
 * with what was read in it.
 *
 * A kit-form field by hand, because a file picker is not one of React Aria's
 * fields: the button carries the field's `name`, so a refusal naming the file
 * lands here, and it is marked invalid, so the kit focuses it; the message
 * sits under it, wired by `aria-describedby`. Choosing a file clears it.
 *
 * One file is the pilot who has just landed, and reads as it always did: the
 * button changes the file. Several are several days, each on its own row with
 * its own Remove, and its own refusal when the server would not take it.
 */
export function IgcFilesField({
  rows,
  rowErrors,
  timezone,
  onReplace,
  onAdd,
  onRemove,
}: {
  rows: readonly FileRow[];
  /** Row id → why the server would not take that file. */
  rowErrors: Record<string, string>;
  /** The competition's zone, for the flight's day and clock times. */
  timezone: string | null;
  /** These files, in place of the ones chosen. */
  onReplace: (files: File[]) => void;
  /** These files as well. */
  onAdd: (files: File[]) => void;
  onRemove: (rowId: string) => void;
}) {
  const { fieldErrors, clearFieldError } = useFormState();
  const error = fieldErrors[SUBMIT_FIELD.file];
  const errorId = useId();
  const several = rows.length > 1;
  const first = rows[0];

  // The field's own button: the first choice, then a change of the one file.
  // With several files there is nothing for one button to change, so the
  // field's name moves to "Add another file…".
  const fieldButton = (label: string, onSelect: (files: File[]) => void) => (
    <FileTrigger
      acceptedFileTypes={[".igc"]}
      allowsMultiple
      onSelect={(files) => {
        clearFieldError(SUBMIT_FIELD.file);
        onSelect(fileList(files));
      }}
    >
      <Button
        variant="outline"
        size="sm"
        name={SUBMIT_FIELD.file}
        data-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={error ? "border-destructive" : undefined}
      >
        {label}
      </Button>
    </FileTrigger>
  );
  const fieldError = error ? (
    <p id={errorId} className="text-xs font-medium text-danger">
      {error}
    </p>
  ) : null;

  if (!several) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {fieldButton(first ? "Change file…" : "Choose IGC file…", onReplace)}
            {first ? (
              <span className="truncate text-sm text-muted-foreground">{first.file.name}</span>
            ) : null}
          </div>
          {fieldError}
        </div>
        {first ? (
          <>
            <FlightPreview row={first} timezone={timezone} />
            {/* The one file left of several, which the server would not take. */}
            {rowErrors[first.id] ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {rowErrors[first.id]}
              </p>
            ) : null}
            <FileTrigger
              acceptedFileTypes={[".igc"]}
              allowsMultiple
              onSelect={(files) => onAdd(fileList(files))}
            >
              <Button variant="outline" size="sm" className="self-start">
                {S.addAnotherFile}
              </Button>
            </FileTrigger>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{S.severalFilesHint}</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-2 py-3 first:pt-0">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium">{row.file.name}</span>
              <Button
                variant="outline"
                size="sm"
                aria-label={S.removeFile(row.file.name)}
                onPress={() => onRemove(row.id)}
              >
                {S.remove}
              </Button>
            </div>
            <FlightPreview row={row} timezone={timezone} />
            {rowErrors[row.id] ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {rowErrors[row.id]}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2">
        <div>{fieldButton(S.addAnotherFile, onAdd)}</div>
        {fieldError}
      </div>
    </div>
  );
}

/**
 * Why the task shown was chosen, or why it may be wrong.
 *
 * A task the form chose from the file says so, plainly. A task a person named
 * that the file disagrees with is said as a caution, with the switch one press
 * away — offered, never made: the link may be yesterday's poster or the file
 * yesterday's flight, and only the pilot knows which.
 *
 * A polite live region: it appears after a file is chosen, on a part of the
 * page the reader has moved past.
 */
export function TaskNoteLine({
  note,
  nameOf,
  onSwitch,
}: {
  note: TaskNote | null;
  /** The name of a task the note points at, when the form knows it. */
  nameOf: (choice: TaskChoice) => string | null;
  onSwitch: (choice: TaskChoice) => void;
}) {
  if (!note) return null;
  const caution = "rounded-md border border-warning/50 bg-warning/10 p-3 text-sm";
  switch (note.kind) {
    case "from-file":
      return (
        <p role="status" className="text-sm text-muted-foreground">
          {S.taskFromFile(note.day)}
        </p>
      );
    case "pick-one":
      return (
        <p role="status" className="text-sm">
          {S.taskPickOne(note.day, note.choices.length)}
        </p>
      );
    case "no-task-that-day":
      return (
        <p role="status" className={caution}>
          {S.noTaskThatDay(note.day)}
        </p>
      );
    case "disagrees": {
      const suggestion = note.suggestion;
      const name = suggestion ? nameOf(suggestion) : null;
      return (
        <div role="status" className={`${caution} flex flex-col items-start gap-2`}>
          <p>{S.taskDisagrees(note.day, name)}</p>
          {suggestion && name ? (
            <Button variant="outline" size="sm" onPress={() => onSwitch(suggestion)}>
              {S.switchTask(name)}
            </Button>
          ) : null}
        </div>
      );
    }
  }
}

/**
 * Several files: the competition they all go to, and each file's task in it.
 *
 * A file's task is one line when the form could choose it, with the reason
 * and a Change. A file it could not place opens its list at once: that is a
 * question, and a closed row would hide that it is being asked.
 *
 * Why the server would not take a file is on its row in the file step, with
 * the file's facts: one place, whichever of the two the refusal was about.
 */
export function FileTaskList({
  comps,
  comp,
  routed,
  onPick,
  onCompetition,
}: {
  comps: readonly OpenComp[];
  comp: OpenComp | null;
  routed: readonly RoutedRow[];
  onPick: (rowId: string, choice: TaskChoice) => void;
  onCompetition: (compId: string) => void;
}) {
  const [changingComp, setChangingComp] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  if (!comp) {
    // Nothing the files could be for: say which competitions there are.
    return (
      <ChoiceList
        label={S.competitionLabel}
        value=""
        onChange={onCompetition}
        options={comps.map((c) => ({ value: c.comp_id, label: c.name }))}
      />
    );
  }

  const options: Choice[] = comp.tasks.map((task) => ({
    value: task.task_id,
    label: taskLabel(task),
    description: formatTaskDate(task.task_date),
  }));
  const nameOf = (choice: TaskChoice) => {
    const task = comp.tasks.find((t) => t.task_id === choice.taskId);
    return task ? taskLabel(task) : null;
  };

  return (
    <div className="flex flex-col gap-4">
      {changingComp ? (
        <ChoiceList
          label={S.competitionLabel}
          value={comp.comp_id}
          onChange={(next) => {
            onCompetition(next);
            setChangingComp(false);
          }}
          options={comps.map((c) => ({ value: c.comp_id, label: c.name }))}
        />
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm">
            <span className="text-muted-foreground">{S.competitionLabel}: </span>
            <span className="font-medium">{comp.name}</span>
          </p>
          {comps.length > 1 ? (
            <Button variant="outline" size="sm" onPress={() => setChangingComp(true)}>
              {S.changeCompetition}
            </Button>
          ) : null}
        </div>
      )}

      <ul className="flex flex-col divide-y divide-border">
        {routed.map(({ row, taskId, note }) => {
          const task = comp.tasks.find((t) => t.task_id === taskId) ?? null;
          const open = !task || opened.has(row.id);
          return (
            <li key={row.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 text-sm">
                  <span className="block truncate text-muted-foreground">{row.file.name}</span>
                  {task && !open ? (
                    <span className="font-medium">
                      {taskLabel(task)}
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        · {formatTaskDate(task.task_date)}
                      </span>
                    </span>
                  ) : null}
                </p>
                {task && !open ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={S.changeTaskForFile(row.file.name)}
                    onPress={() => setOpened((prev) => new Set(prev).add(row.id))}
                  >
                    Change
                  </Button>
                ) : null}
              </div>
              <TaskNoteLine
                note={note}
                nameOf={nameOf}
                onSwitch={(choice) => onPick(row.id, choice)}
              />
              {open ? (
                <ChoiceList
                  ariaLabel={S.taskForFile(row.file.name)}
                  description={task ? undefined : S.chooseTaskForFile}
                  value={taskId}
                  onChange={(next) => onPick(row.id, { compId: comp.comp_id, taskId: next })}
                  options={options}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Signed out, and the file's logger has flown for a pilot of this
 * competition: the name, shown for the submitter to confirm by submitting.
 *
 * A proposal, said with its reason. Nothing is filed under it unless the
 * person presses Submit with the name on screen, and "Not …?" puts back the
 * fields that ask who the track is for (docs/track-submission.md, "Which
 * logger is this?").
 */
export function LoggerProposal({
  pilot,
  fileCount,
  onDismiss,
}: {
  pilot: LoggerPilot;
  /** How many files the proposal speaks for, so the sentence can say so. */
  fileCount: number;
  onDismiss: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2" data-testid="logger-proposal">
      <Label>{S.submittingFor}</Label>
      <p className="text-sm">
        <strong>{pilot.name}</strong> ({pilot.pilot_class})
      </p>
      <p className="text-sm text-muted-foreground">{S.loggerReason(pilot.name, fileCount)}</p>
      <Button variant="outline" size="sm" onPress={onDismiss}>
        {S.notThisPilot(pilot.name)}
      </Button>
    </div>
  );
}

/** One file's pilot, as the form has it. */
export interface FilePilot {
  rowId: string;
  fileName: string;
  /** A roster entry's id, the form's "myself" value, or "" when nobody is chosen. */
  value: string;
  /** Set when the file's logger chose the pilot: the name it last flew for. */
  fromLogger: string | null;
}

/**
 * Several files, sent by somebody who may submit for other pilots: each
 * file's pilot. A file whose logger is known arrives with its pilot chosen,
 * and says why; any other is a row to answer.
 *
 * Collapsed rows, as the one-file picker is (#638): a roster runs to dozens
 * of pilots, and a list of them per file would bury the form.
 */
export function FilePilotList({
  files,
  options,
  onPick,
}: {
  files: readonly FilePilot[];
  options: Choice[];
  onPick: (rowId: string, value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {files.map((f) => (
        <SearchableChoiceList
          key={f.rowId}
          label={S.pilotForFile(f.fileName)}
          description={
            f.fromLogger
              ? S.pilotFromLogger(f.fromLogger)
              : f.value === ""
                ? S.choosePilotForFile
                : undefined
          }
          value={f.value}
          onChange={(next) => onPick(f.rowId, next)}
          options={options}
          searchLabel="Search pilots"
          searchPlaceholder="Type a pilot's name"
          emptyLabel={S.choosePilot}
        />
      ))}
    </div>
  );
}
