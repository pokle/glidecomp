/**
 * The parts of the submit form that come from the chosen files: the button
 * that chooses them, the competition they go to, a card for each file with
 * its flight, its task and its pilot, and the pilot a file's logger proposes.
 *
 * Rendering only. What is shown is decided in submit-files.ts, DOM-free and
 * directly tested, and every sentence here is in submit-strings.ts.
 * docs/track-submission.md, "The file answers first".
 */
import { useEffect, useId, useRef, useState } from "react";
import { FileTrigger } from "react-aria-components";
import { cn } from "@/react/lib/utils";
import { Button } from "@/react/rac/button";
import { Badge } from "@/react/rac/badge";
import { Card, cardSurface } from "@/react/rac/card";
import {
  ChoiceList,
  ChoiceRow,
  SearchableChoiceList,
  type Choice,
} from "@/react/rac/choice-list";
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

const fileList = (files: FileList | null): File[] => (files ? Array.from(files) : []);

/** The kit-form field that says which competition the files are for. */
export const COMPETITION_FIELD = "competition";

/** The kit-form fields that say who a file's pilot is, on the file's card. */
const WHO_FIELDS = [SUBMIT_FIELD.identifier, SUBMIT_FIELD.registration] as const;

/** "Task 3 (sport)": a task's name, with the class its name leaves out. */
function taskLabel(task: OpenTask): string {
  const extra = unnamedClasses(task.name, task.pilot_classes);
  return extra ? `${task.name} (${extra})` : task.name;
}

/** One figure of a flight, on a line with the others: its name, then it. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <dt>{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  );
}

/**
 * What the browser read in one file: the day it was flown and the flight's
 * outline, so yesterday's file is noticed before it is sent and not on the
 * receipt. The same figures the receipt shows, from the same summary.
 *
 * Small and quiet, straight under the file's name. These are what the file
 * says, for the reader to hold the task and the pilot below against; they
 * are not what the reader is asked to check. As a grid of four readings
 * across the card they were its largest part (owner's review, 5 December
 * 2026). The day keeps its weight: it is what the task is checked against.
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
    <div className="flex flex-col gap-1 text-sm text-muted-foreground">
      {day ? <p className="font-medium text-foreground">{S.flownOn(day)}</p> : null}
      <dl className="flex flex-wrap gap-x-4 gap-y-0.5">
        <Figure label="Take off" value={formatClockInZone(s.takeoff_at, timezone)} />
        <Figure label="Landing" value={formatClockInZone(s.landing_at, timezone)} />
        <Figure label="Airborne" value={formatDuration(s.duration_seconds)} />
        <Figure label="Track length" value={formatTrackDistance(s.track_length_m, units)} />
      </dl>
      {read.pilotName ? (
        <p>
          Pilot named in the file: <strong className="text-foreground">{read.pilotName}</strong>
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
 * What the file's day says about its task, when that is not a task: how many
 * tasks were flown that day, or that none is open for it. A task the day
 * names needs no sentence. It is the line above.
 *
 * A polite live region: it appears once the file has been read, on a part of
 * the page the reader may have moved past.
 */
export function TaskNoteLine({
  note,
  compName,
}: {
  note: TaskNote | null;
  /** The competition the files go to, when the form knows its name. */
  compName: string | null;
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
          {S.noTaskThatDay(note.day, compName)}
        </p>
      );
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
 * it goes to and the pilot it is for.
 * The same card for a pilot's one file and for each of an organiser's
 * thirty, so an organiser answers each file where its flight and the pilot
 * named in it are on screen, and nobody learns a second form.
 *
 * The card is in two parts, and they are drawn apart (owner's review, 5
 * December 2026). Under the name, small: what the FILE says. Under a rule:
 * what the FORM chose from it, the task and the pilot, which is what the
 * reader is here to check before Submit. The two are the same control, a
 * label over a row that holds the choice and opens (`ChoiceRow`), so they
 * read as two answers of one kind. They were a line of text with a Change
 * button and a select, each under its own rule, beside a grid of flight
 * figures larger than either.
 *
 * The task is that row when a person named it or the file's date did. A task
 * the form could only guess, and a file it could not place, open the list at
 * once: that is a question, and a closed row would hide that it is being
 * asked. Opened, the list stays (it is how a pilot checks a choice against
 * the dates either side).
 *
 * A file whose logger is known arrives with its pilot chosen, and says why;
 * any other is a row to answer. Collapsed (#638): a roster runs to dozens of
 * pilots. A submitter who can only submit for themselves has no row to
 * open: the pilot is a line.
 *
 * Everything about the file's pilot is here, and nowhere else on the page
 * (owner's decision, 5 December 2026): which roster entry a signed-in
 * submitter is, who a signed-out one is, the pilot the file's logger
 * proposes. Those were a card of their own under the files, "Who is the
 * track for?", so a reader checking one file looked in two places.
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
  canChoosePilot,
  pilotOptions,
  pilotBody,
  asksWho,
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
  /** Null signed out, where `pilotBody` is all there is to say of the pilot. */
  pilot: FilePilot | null;
  /** False for a submitter who can only submit for themselves. */
  canChoosePilot: boolean;
  pilotOptions: Choice[];
  /**
   * Under the pilot: what the page knows of their registration, or what it
   * has to ask. Something asked once for all the files is asked on the
   * first card it is about, and the other cards point at that one.
   */
  pilotBody: React.ReactNode;
  /** True on the card that holds what is asked once: who the pilot is. */
  asksWho: boolean;
  onPickPilot: (value: string) => void;
}) {
  const { fieldErrors } = useFormState();
  const [taskOpened, setTaskOpened] = useState(false);
  const taskLabelId = useId();
  const taskPart = useRef<HTMLDivElement>(null);
  const name = row.file.name;
  const tasks = comp?.tasks ?? [];
  const task = tasks.find((t) => t.task_id === taskId) ?? null;
  // A file that is not a tracklog cannot go, and says so before Submit does.
  const shown: FileRefusal | undefined =
    refusal ??
    (row.preflight && !row.preflight.isIgc ? { message: S.notATracklog, about: "file" } : undefined);
  const about = refusal?.about;
  // The file's day decides its task (submit-files.ts `decideTask`), and the
  // server refuses any other. So once the day is read there is no list of
  // the competition's tasks: the task is a line, a choice between the tasks
  // flown THAT day, or a sentence saying no task is open for it.
  const dayKnown = !!note;
  const dayChoices =
    note?.kind === "pick-one"
      ? tasks.filter((t) => note.choices.some((c) => c.taskId === t.task_id))
      : null;
  const listed = dayChoices ?? tasks;
  // With no day read from the file: an answer to check is one row, and a
  // guess, a question and a refused task are a list.
  const answered =
    !dayKnown && !!taskId && taskSource !== "default" && !taskOpened && about !== "task";
  const fixed = dayKnown && !dayChoices && !!taskId;
  const taskList = (dayKnown ? !!dayChoices : !answered) && !!comp && listed.length > 0;
  // A note or a refusal about the task always has a place to be said: a card
  // with neither a competition nor a task once drew no task part at all, and
  // Submit's "no task open for that day" then went nowhere on screen.
  const hasTask = !!comp || !!taskId || !!note || about === "task";
  // A refusal under one of this card's own fields marks the card as well.
  const whoRefused = asksWho && WHO_FIELDS.some((f) => fieldErrors[f]);

  // The row that was pressed is gone once the list is open, and focus with
  // it: put it on the list, at the task that is chosen. Only for a press of
  // the row: a pick in a list that was already open has focus where it was.
  const openedByRow = useRef(false);
  useEffect(() => {
    if (!taskOpened || !openedByRow.current) return;
    openedByRow.current = false;
    const radios = taskPart.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    const chosen = [...(radios ?? [])].find((r) => r.checked) ?? radios?.[0];
    chosen?.focus();
  }, [taskOpened]);

  return (
    <Card
      data-testid="file-card"
      className={refusal || whoRefused ? "border-destructive/40" : undefined}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 text-lg leading-snug font-semibold break-all">{name}</h2>
            {/* Every card on the form is a file that has not gone: one that
                has leaves the form for the list of what was sent. */}
            <Badge variant="outline" data-testid="file-not-sent">
              {S.notSent}
            </Badge>
          </div>
          <Button variant="outline" size="sm" aria-label={S.removeFile(name)} onPress={onRemove}>
            {S.remove}
          </Button>
        </div>
        <FlightPreview row={row} timezone={timezone} />
      </div>
      {shown?.about === "file" ? <Refused refusal={shown} alone={!!refusal} /> : null}

      {hasTask || pilot || pilotBody ? (
        <div className="flex flex-col gap-4 border-t border-border pt-4">
          {hasTask ? (
            <div
              ref={taskPart}
              className="flex flex-col gap-2"
              data-invalid={about === "task" && taskList ? true : undefined}
            >
              <h3 id={taskLabelId} className="text-sm font-medium">
                {forFile(S.fileTask, name)}
              </h3>
              {fixed ? (
                // The task of the day the file was flown: a fact to read.
                <p className="text-sm font-medium">
                  {task ? S.taskOfTheDay(taskLabel(task), task.task_date) : (taskName ?? S.selectedTask)}
                </p>
              ) : !answered ? null : tasks.length > 0 ? (
                <div className={cn(cardSurface, "overflow-hidden")}>
                  <ChoiceRow
                    labelledBy={taskLabelId}
                    value={task ? taskLabel(task) : (taskName ?? S.selectedTask)}
                    detail={task ? formatTaskDate(task.task_date) : undefined}
                    isExpanded={false}
                    onPress={() => {
                      openedByRow.current = true;
                      setTaskOpened(true);
                    }}
                  />
                </div>
              ) : (
                // A task a link named, in a competition with no list to
                // open: a line, and no chevron on a row that opens nothing.
                <p className="text-sm font-medium">{taskName ?? S.selectedTask}</p>
              )}
              {/* Once Submit has refused the file for having no task, the
                  refusal below is the same sentence: say it once. */}
              {about === "task" && note?.kind === "no-task-that-day" ? null : (
                <TaskNoteLine note={note} compName={comp?.name ?? null} />
              )}
              {about === "task" && refusal ? <Refused refusal={refusal} alone={!taskList} /> : null}
              {taskList ? (
                <ChoiceList
                  ariaLabel={S.taskForFile(name)}
                  value={taskId}
                  onChange={(next) => {
                    // Picking is not finishing: the dates either side are how
                    // a pilot confirms the choice, and a change of mind should
                    // not cost another press. The list stays for as long as
                    // the card does.
                    setTaskOpened(true);
                    onPickTask({ compId: comp!.comp_id, taskId: next });
                  }}
                  options={listed.map((t) => ({
                    value: t.task_id,
                    label: taskLabel(t),
                    description: formatTaskDate(t.task_date),
                  }))}
                />
              ) : null}
            </div>
          ) : null}

          {pilot || pilotBody ? (
            <div
              className="flex flex-col gap-2"
              data-invalid={about === "pilot" ? true : undefined}
            >
              {pilot && canChoosePilot ? (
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
              ) : (
                <>
                  <h3 className="text-sm font-medium">{forFile(S.filePilot, name)}</h3>
                  {pilot ? (
                    <p className="text-sm font-medium">
                      {pilotOptions.find((o) => o.value === pilot.value)?.label}
                    </p>
                  ) : null}
                </>
              )}
              {/* Under the row it is about, as a field's error is. */}
              {about === "pilot" && refusal ? <Refused refusal={refusal} /> : null}
              {pilotBody}
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Signed out, and the file's logger has flown for a pilot of this
 * competition: the name, shown for the submitter to confirm by submitting.
 * It is the pilot of the file's card, under the card's "Pilot".
 *
 * A proposal, said with its reason. Nothing is filed under it unless the
 * person presses Submit with the name on screen, and "Not …?" puts back the
 * fields that ask who the track is for (docs/track-submission.md, "Which
 * logger is this?").
 */
export function LoggerProposal({
  pilot,
  onDismiss,
}: {
  pilot: LoggerPilot;
  onDismiss: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2" data-testid="logger-proposal">
      <p className="text-sm font-medium">
        {pilot.name} ({pilot.pilot_class})
      </p>
      <p className="text-sm text-muted-foreground">{S.loggerReason(pilot.name)}</p>
      <Button variant="outline" size="sm" onPress={onDismiss}>
        {S.notThisPilot(pilot.name)}
      </Button>
    </div>
  );
}
