/**
 * The parts of the submit form that come from the chosen files: the files
 * themselves with what the browser read in each, the reason a task was chosen
 * (or doubted), a card for each file with its own task and pilot when there
 * are several, and the pilot a file's logger proposes.
 *
 * Rendering only. What is shown is decided in submit-files.ts, DOM-free and
 * directly tested, and every sentence here is in submit-strings.ts.
 * docs/track-submission.md, "The file answers first".
 */
import { useId, useState } from "react";
import { FileTrigger } from "react-aria-components";
import { Button } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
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
 * button changes the file. Several are each a card of their own under this
 * step ({@link FileCard}), so all that is left here is the way to add more.
 */
export function IgcFilesField({
  rows,
  rowErrors,
  timezone,
  onReplace,
  onAdd,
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
    <div className="flex flex-col gap-2">
      <div>{fieldButton(S.addAnotherFile, onAdd)}</div>
      {fieldError}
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
 * Several files: the competition they all go to. One line, with a way to
 * change it; a list to choose from when no file's date could name one.
 */
export function CompetitionLine({
  comps,
  comp,
  onCompetition,
}: {
  comps: readonly OpenComp[];
  comp: OpenComp | null;
  onCompetition: (compId: string) => void;
}) {
  const [changing, setChanging] = useState(false);
  if (!comp || changing) {
    return (
      <ChoiceList
        label={S.competitionLabel}
        value={comp?.comp_id ?? ""}
        onChange={(next) => {
          onCompetition(next);
          setChanging(false);
        }}
        options={comps.map((c) => ({ value: c.comp_id, label: c.name }))}
      />
    );
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm">
        <span className="text-muted-foreground">{S.competitionLabel}: </span>
        <span className="font-medium">{comp.name}</span>
      </p>
      {comps.length > 1 ? (
        <Button variant="outline" size="sm" onPress={() => setChanging(true)}>
          {S.changeCompetition}
        </Button>
      ) : null}
    </div>
  );
}

/** One file's pilot, as the form has it. */
export interface FilePilot {
  /** A roster entry's id, the form's "myself" value, or "" when nobody is chosen. */
  value: string;
  /** Set when the file's logger chose the pilot: the name it last flew for. */
  fromLogger: string | null;
}

/**
 * "Task", read out as "Task for day-one.igc": the card's heading already
 * shows the file's name, and a screen reader moving from one control to the
 * next does not have the heading.
 */
function forFile(word: string, fileName: string) {
  return (
    <>
      {word}
      <span className="sr-only">{S.ofFile(fileName)}</span>
    </>
  );
}

/**
 * Several files: one file, with everything the form has to know about it in
 * one card (owner's decision, 5 December 2026). What the browser read in it,
 * the task it goes to, and its pilot when the submitter may submit for other
 * pilots. An organiser who chose a whole day's files answers each file where
 * its flight and the pilot named in it are on screen, and does not match up
 * three lists by file name.
 *
 * The task is one line when the form could choose it, with the reason and a
 * Change. A file it could not place opens its list at once: that is a
 * question, and a closed row would hide that it is being asked.
 *
 * A file whose logger is known arrives with its pilot chosen, and says why;
 * any other is a row to answer. Collapsed, as the one-file picker is (#638):
 * a roster runs to dozens of pilots.
 *
 * Why the server would not take the file is here too, under its facts.
 */
export function FileCard({
  row,
  timezone,
  error,
  onRemove,
  comp,
  taskId,
  note,
  onPickTask,
  pilot,
  pilotOptions,
  onPickPilot,
}: {
  row: FileRow;
  /** The competition's zone, for the flight's day and clock times. */
  timezone: string | null;
  /** Why the server would not take this file. */
  error: string | undefined;
  onRemove: () => void;
  /** The competition the files go to. Null until one is known. */
  comp: OpenComp | null;
  /** "" when the form could not place the file. */
  taskId: string;
  note: TaskNote | null;
  onPickTask: (choice: TaskChoice) => void;
  /** Null when one pilot is asked for all the files, below the cards. */
  pilot: FilePilot | null;
  pilotOptions: Choice[];
  onPickPilot: (value: string) => void;
}) {
  const [taskOpened, setTaskOpened] = useState(false);
  const name = row.file.name;
  const task = comp?.tasks.find((t) => t.task_id === taskId) ?? null;
  const taskOpen = !task || taskOpened;
  const part = "flex flex-col gap-2 border-t border-border pt-4";

  return (
    <Card data-testid="file-card" className={error ? "border-destructive/40" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 text-sm font-semibold break-all">{name}</h2>
        <Button variant="outline" size="sm" aria-label={S.removeFile(name)} onPress={onRemove}>
          {S.remove}
        </Button>
      </div>
      <FlightPreview row={row} timezone={timezone} />
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}

      {comp ? (
        <div className={part}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-medium">{forFile(S.fileTask, name)}</h3>
              {task && !taskOpen ? (
                <p className="text-sm">
                  {taskLabel(task)}
                  <span className="text-muted-foreground"> · {formatTaskDate(task.task_date)}</span>
                </p>
              ) : null}
            </div>
            {task && !taskOpen ? (
              <Button
                variant="outline"
                size="sm"
                aria-label={S.changeTaskForFile(name)}
                onPress={() => setTaskOpened(true)}
              >
                Change
              </Button>
            ) : null}
          </div>
          <TaskNoteLine
            note={note}
            nameOf={(choice) => {
              const named = comp.tasks.find((t) => t.task_id === choice.taskId);
              return named ? taskLabel(named) : null;
            }}
            onSwitch={onPickTask}
          />
          {taskOpen ? (
            <ChoiceList
              ariaLabel={S.taskForFile(name)}
              description={task ? undefined : S.chooseTaskForFile}
              value={taskId}
              onChange={(next) => onPickTask({ compId: comp.comp_id, taskId: next })}
              options={comp.tasks.map((t) => ({
                value: t.task_id,
                label: taskLabel(t),
                description: formatTaskDate(t.task_date),
              }))}
            />
          ) : null}
        </div>
      ) : null}

      {pilot ? (
        <SearchableChoiceList
          className={part}
          label={forFile(S.filePilot, name)}
          description={
            pilot.fromLogger
              ? S.pilotFromLogger(pilot.fromLogger)
              : pilot.value === ""
                ? S.choosePilotForFile
                : undefined
          }
          value={pilot.value}
          onChange={onPickPilot}
          options={pilotOptions}
          searchLabel="Search pilots"
          searchPlaceholder="Type a pilot's name"
          emptyLabel={S.choosePilot}
        />
      ) : null}
    </Card>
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
