/**
 * The parts of the submit form that come from the chosen files: the button
 * that chooses them, the competition they go to, a card for each file with
 * its flight, its task and its pilot, and the pilot a file's logger proposes.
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
  type TaskSource,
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

/** The kit-form field that says which competition the files are for. */
export const COMPETITION_FIELD = "competition";

/** "Task 3 (sport)": a task's name, with the class its name leaves out. */
function taskLabel(task: OpenTask): string {
  const extra = unnamedClasses(task.name, task.pilot_classes);
  return extra ? `${task.name} (${extra})` : task.name;
}

/**
 * What the browser read in one file: the day it was flown and the flight's
 * outline, so yesterday's file is noticed before it is sent and not on the
 * receipt. The same figures the receipt shows, from the same summary.
 *
 * Nothing for a file that is not a tracklog: its card says so, as the reason
 * the file cannot go.
 */
function FlightPreview({ row, timezone }: { row: FileRow; timezone: string | null }) {
  const units = useUnits();
  const read = row.preflight;
  if (!read) return <Loading className="text-sm">{S.readingFile}</Loading>;
  if (!read.isIgc) return null;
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
 * The button that opens the file picker. The picker takes several files at
 * once, and the button adds to what is chosen: a file is taken away on its
 * own card.
 *
 * Until a file is chosen this is the one thing to do on the page, and Submit
 * in the bar is not live, so it is drawn as the page's main action. With a
 * file chosen, Submit is, and this steps back to an outline.
 *
 * A kit-form field by hand, because a file picker is not one of React Aria's
 * fields: the button carries the field's `name` and is marked invalid, so the
 * kit focuses it, and the message sits under it, wired by `aria-describedby`.
 */
export function IgcFilesField({
  hasFiles,
  onAdd,
}: {
  hasFiles: boolean;
  /** These files, as well as any already chosen. */
  onAdd: (files: File[]) => void;
}) {
  const { fieldErrors, clearFieldError } = useFormState();
  const error = fieldErrors[SUBMIT_FIELD.file];
  const errorId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <FileTrigger
          acceptedFileTypes={[".igc"]}
          allowsMultiple
          onSelect={(files) => {
            clearFieldError(SUBMIT_FIELD.file);
            onAdd(fileList(files));
          }}
        >
          <Button
            variant={hasFiles ? "outline" : "default"}
            size={hasFiles ? "sm" : "default"}
            name={SUBMIT_FIELD.file}
            data-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={error ? "border-destructive" : undefined}
          >
            {hasFiles ? S.addAnotherFile : S.chooseFile}
          </Button>
        </FileTrigger>
      </div>
      {error ? (
        <p id={errorId} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Why a file's task is a question, or why the task shown may be wrong.
 *
 * A task the form chose from the file gets no sentence: the card shows the
 * day the file was flown and the task's date, one over the other, and that is
 * the reason. A task a person named that the file disagrees with is said as a
 * caution, with the switch one press away. Offered, never made: the link may
 * be yesterday's poster or the file yesterday's flight, and only the pilot
 * knows which.
 *
 * A polite live region: it appears once the file has been read, on a part of
 * the page the reader may have moved past.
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
      return null;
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
 * The competition the files go to. One line, with a way to change it; a list
 * to choose from when nothing could name one: no link, no file whose date
 * names exactly one, nowhere the pilot submitted last.
 *
 * A competition a link named need not be among the open ones (a poster
 * outlives them), so its name can come without its entry.
 */
export function CompetitionLine({
  comps,
  comp,
  name,
  onCompetition,
}: {
  /** The open competitions. Null while they are being asked for. */
  comps: readonly OpenComp[] | null;
  comp: OpenComp | null;
  /** The competition's name, when it is known some other way. */
  name: string | null;
  onCompetition: (compId: string) => void;
}) {
  const [changing, setChanging] = useState(false);
  const shown = comp?.name ?? name;
  if (!shown && comps === null) return <Loading className="text-sm">{S.findingCompetitions}</Loading>;
  const open = comps ?? [];
  if (!shown && open.length === 0) {
    return <p className="text-sm text-muted-foreground">{S.noCompetitionsOpen}</p>;
  }
  if (!shown || changing) {
    return (
      <ChoiceList
        label={S.competitionLabel}
        name={COMPETITION_FIELD}
        value={comp?.comp_id ?? ""}
        onChange={(next) => {
          onCompetition(next);
          setChanging(false);
        }}
        options={open.map((c) => ({ value: c.comp_id, label: c.name }))}
      />
    );
  }
  // Somewhere else to go: another open competition, or any at all when the
  // one a link named is not among them.
  const elsewhere = open.some((c) => c.comp_id !== comp?.comp_id);
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm">
        <span className="text-muted-foreground">{S.competitionLabel}: </span>
        <span className="font-medium">{shown}</span>
      </p>
      {elsewhere ? (
        <Button
          variant="outline"
          size="sm"
          aria-label={S.changeCompetition}
          onPress={() => setChanging(true)}
        >
          Change
        </Button>
      ) : null}
    </div>
  );
}

/** One file's pilot, as the form has it. */
export interface FilePilot {
  /** A roster entry's id, the form's "myself" value, or "" when nobody is chosen. */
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
  help?: React.ReactNode;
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
 * Why this file would not go, in the part of its card that can fix it.
 *
 * Marked `data-invalid`, so the kit form moves focus here after a refused
 * Submit (rac/form.tsx, `shownOnPage`): to the control in the part when it
 * has one, else to the reason itself.
 */
function Refused({ refusal, alone }: { refusal: FileRefusal; alone?: boolean }) {
  return (
    <div
      role="alert"
      tabIndex={alone ? -1 : undefined}
      data-invalid={alone ? true : undefined}
      className="text-sm font-medium text-danger outline-none"
    >
      <p>{refusal.message}</p>
      {refusal.help}
    </div>
  );
}

/**
 * One file, with everything the form has to know about it in one card
 * (owner's decision, 5 December 2026): what the browser read in it, the task
 * it goes to, and its pilot when the submitter may submit for other pilots.
 * The same card for a pilot's one file and for each of an organiser's
 * thirty, so an organiser answers each file where its flight and the pilot
 * named in it are on screen, and nobody learns a second form.
 *
 * The task is one line when a person named it or the file's date did, with a
 * Change. A task the form could only guess, and a file it could not place,
 * open the list at once: that is a question, and a closed row would hide
 * that it is being asked.
 *
 * A file whose logger is known arrives with its pilot chosen, and says why;
 * any other is a row to answer. Collapsed (#638): a roster runs to dozens of
 * pilots.
 *
 * Why the file would not go is here too, in the part that can fix it.
 */
export function FileCard({
  row,
  timezone,
  refusal,
  onRemove,
  comp,
  taskId,
  taskSource,
  taskName,
  note,
  onPickTask,
  pilot,
  pilotOptions,
  onPickPilot,
}: {
  row: FileRow;
  /** The competition's zone, for the flight's day and clock times. */
  timezone: string | null;
  refusal: FileRefusal | undefined;
  onRemove: () => void;
  /** The competition the files go to, when it is among the open ones. */
  comp: OpenComp | null;
  /** "" when the form could not place the file. */
  taskId: string;
  taskSource: TaskSource;
  /** The task's name when it is not in `comp`: a link named it. */
  taskName: string | null;
  note: TaskNote | null;
  onPickTask: (choice: TaskChoice) => void;
  /** Null when one pilot is asked for all the files, below the cards. */
  pilot: FilePilot | null;
  pilotOptions: Choice[];
  onPickPilot: (value: string) => void;
}) {
  const [taskOpened, setTaskOpened] = useState(false);
  const name = row.file.name;
  const tasks = comp?.tasks ?? [];
  const task = tasks.find((t) => t.task_id === taskId) ?? null;
  // A file that is not a tracklog cannot go, and says so before Submit does.
  const shown: FileRefusal | undefined =
    refusal ??
    (row.preflight && !row.preflight.isIgc ? { message: S.notATracklog, about: "file" } : undefined);
  const about = refusal?.about;
  // An answer to check is one line. A guess, a question and a refused task
  // are a list.
  const answered = !!taskId && taskSource !== "default" && !taskOpened && about !== "task";
  const taskList = !answered && !!comp && tasks.length > 0;
  const part = "flex flex-col gap-2 border-t border-border pt-4";

  return (
    <Card data-testid="file-card" className={refusal ? "border-destructive/40" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 text-lg leading-snug font-semibold break-all">{name}</h2>
        <Button variant="outline" size="sm" aria-label={S.removeFile(name)} onPress={onRemove}>
          {S.remove}
        </Button>
      </div>
      <FlightPreview row={row} timezone={timezone} />
      {shown?.about === "file" ? <Refused refusal={shown} alone={!!refusal} /> : null}

      {comp || taskId ? (
        <div className={part} data-invalid={about === "task" && taskList ? true : undefined}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-medium">{forFile(S.fileTask, name)}</h3>
              {answered ? (
                <p className="text-sm">
                  {task ? taskLabel(task) : (taskName ?? S.selectedTask)}
                  {task ? (
                    <span className="text-muted-foreground"> · {formatTaskDate(task.task_date)}</span>
                  ) : null}
                </p>
              ) : null}
            </div>
            {answered && tasks.length > 0 ? (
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
              const named = tasks.find((t) => t.task_id === choice.taskId);
              return named ? taskLabel(named) : null;
            }}
            onSwitch={onPickTask}
          />
          {about === "task" && refusal ? <Refused refusal={refusal} alone={!taskList} /> : null}
          {taskList ? (
            <ChoiceList
              ariaLabel={S.taskForFile(name)}
              value={taskId}
              onChange={(next) => {
                // Picking is not finishing: the dates either side are how a
                // pilot confirms the choice, and a change of mind should not
                // cost a Change button. The list stays for as long as the
                // card does.
                setTaskOpened(true);
                onPickTask({ compId: comp!.comp_id, taskId: next });
              }}
              options={tasks.map((t) => ({
                value: t.task_id,
                label: taskLabel(t),
                description: formatTaskDate(t.task_date),
              }))}
            />
          ) : null}
        </div>
      ) : null}

      {pilot ? (
        <div className={part} data-invalid={about === "pilot" ? true : undefined}>
          {about === "pilot" && refusal ? <Refused refusal={refusal} /> : null}
          <SearchableChoiceList
            label={forFile(S.filePilot, name)}
            description={pilot.fromLogger ? S.pilotFromLogger : undefined}
            value={pilot.value}
            onChange={onPickPilot}
            options={pilotOptions}
            searchLabel="Search pilots"
            searchPlaceholder="Type a pilot's name"
            emptyLabel={S.choosePilot}
          />
        </div>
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
