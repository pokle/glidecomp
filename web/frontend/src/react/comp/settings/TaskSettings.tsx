/**
 * Task settings — the routed replacement for the "Task Settings" dialog that
 * used to open over the task page (issue #637). Every field came across, and
 * the copy with it — bar the submissions switch, since reworded and flipped to
 * read positively (#649).
 *
 * FLAT, where the competition's settings are an index of grouped sub-pages
 * (comp/settings/CompSettingsIndex.tsx): a task has eight settings, which is a
 * form and not a hierarchy — an index of two rows would be a tap that buys
 * nothing. The `NavList` at the foot is therefore not a group index; it holds
 * the destructive action alone, at the foot of the column under the fields
 * (issue #863): it is an action, not a setting, and Save is in the bar, a
 * screen away from it.
 *
 * The controls are the settings-page family rather than the dialog one:
 * `DatePicker inline` (a calendar in flow, nothing for a phone keyboard to
 * cover), `CheckList` for the classes and `SwitchList` for the boolean.
 */
import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FormPage } from "@/react/rac/form-page";
import { NavActionRow, NavList } from "@/react/rac/nav-list";
import { CheckList } from "@/react/rac/choice-list";
import { SwitchField, SwitchList } from "@/react/rac/switch";
import { TextField, Description, Label } from "@/react/rac/field";
import { DatePicker, TimePicker } from "@/react/rac/date-picker";
import { Explain } from "@/react/rac/explain";
import { api } from "@/comp/api";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { useConfirm } from "@/react/lib/confirm";
import { underTask } from "@/react/lib/crumbs";
import { compPath } from "@/react/lib/slug";
import {
  utcISOToZonedDateTimeLocal,
  zonedDateTimeLocalToUtcISO,
  zoneLabel,
} from "@/react/lib/time";
import type { CompDetailData, TaskDetailData } from "../types";
import { droppedClasses } from "../dropped-classes";
import { CancelledSwitch } from "../CancelledTask";
import { PracticeSwitch } from "../PracticeDay";
import { unscoredReason } from "../cancelled-words";
import { changedSinceOfficial } from "../scores-mark-words";
import { useTaskScore } from "../use-task-score";
import { ScoresMarkField } from "./ScoresMarkField";
import { markDirty, markDraft, markPayload } from "./scores-mark-form";
import { deleteTaskMessage } from "./delete-task-message";
import { taskDateMessage } from "./task-date-message";

interface TaskSettingsProps {
  compId: string;
  taskId: string;
  comp: CompDetailData;
  task: TaskDetailData;
  /** Called after a successful save; the caller refreshes and goes up. */
  onSaved: () => void;
}

export function TaskSettings({
  compId,
  taskId,
  comp,
  task,
  onSaved,
}: TaskSettingsProps) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const dateId = useId();
  const stopId = useId();
  const timezone = comp.timezone ?? null;
  const compPilotClasses = comp.pilot_classes;
  // A class this task still carries after the competition dropped it. It is
  // listed, ticked, after the competition's own: the scorer reads the task's
  // classes, so the task scores it until the organiser unticks it. Hidden, it
  // made a task that scores two classes look like a task that scores one, and
  // the next save took it off without a word.
  const dropped = droppedClasses(task.pilot_classes, compPilotClasses);

  const savedClasses = [
    ...compPilotClasses.filter((cls) => task.pilot_classes.includes(cls)),
    ...dropped,
  ];
  // The stop is edited as a comp-local wall-clock time of day ("" = task not
  // stopped) — the stop is always on the task date, so only the time is
  // editable. Recombined with taskDate on save and stored/scored as a UTC
  // instant.
  const savedStopTime = task.stop_announcement_time
    ? (utcISOToZonedDateTimeLocal(task.stop_announcement_time, timezone)?.slice(
        11,
        16
      ) ?? "")
    : "";

  const [name, setName] = useState(task.name);
  const [taskDate, setTaskDate] = useState(task.task_date);
  const [selectedClasses, setSelectedClasses] = useState<string[]>(savedClasses);
  const [stopTime, setStopTime] = useState(savedStopTime);
  // Held POSITIVELY, against a column that is stored negatively
  // (`submissions_closed`, migration 0028). A switch reads as "turn this on to
  // get it" and a negative one inverts that: off-means-open had organisers
  // reading the row as the opposite of what it did (#649). The column keeps
  // its name — its default of 0 is what makes a new task open — and the
  // inversion happens here, at the two edges of this component.
  const [submissionsOpen, setSubmissionsOpen] = useState(
    !task.submissions_closed
  );
  const [practice, setPractice] = useState(!!task.practice);

  const [cancelled, setCancelled] = useState(!!task.cancelled);

  // A task that is not scored has no scores to mark. A mark made before it was
  // cancelled is kept, and comes back with the scores.
  const savedMark = markDraft(task.scores_mark, task.task_date, timezone);
  const [mark, setMark] = useState(savedMark);
  const canMark = unscoredReason(!!task.xctsk, cancelled) === null;
  // Only the scores know whether they have moved since they were made official.
  const { score } = useTaskScore({ compId, taskId, enabled: task.scores_mark?.status === "official" });
  const changedSince = changedSinceOfficial(
    score?.scores_mark?.changed_classes ?? [],
    score?.class_scores.map((c) => c.pilot_class) ?? []
  );

  const dirty =
    name !== task.name ||
    taskDate !== task.task_date ||
    stopTime !== savedStopTime ||
    submissionsOpen !== !task.submissions_closed ||
    practice !== !!task.practice ||
    cancelled !== !!task.cancelled ||
    (canMark && markDirty(mark, savedMark)) ||
    selectedClasses.length !== savedClasses.length ||
    selectedClasses.some((cls) => !savedClasses.includes(cls));

  // The stop is on the task date; combine it with the comp-local stop time.
  const stopIso =
    stopTime && taskDate
      ? zonedDateTimeLocalToUtcISO(`${taskDate}T${stopTime}`, timezone)
      : null;

  const dateMessage = taskDateMessage(task, taskDate);

  const deletion = useAction();

  async function deleteTask() {
    const confirmed = await confirm({
      title: "Delete this task?",
      message: deleteTaskMessage(task),
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    const res = await deletion.run(
      () =>
        api.api.comp[":comp_id"].task[":task_id"].$delete({
          param: { comp_id: compId, task_id: taskId },
        }),
      { fallback: "Failed to delete the task." }
    );
    // A replace: the settings of a task that no longer exists must not be
    // the page behind the competition.
    if (res) navigate(compPath(compId, comp.name), { replace: true });
  }

  return (
    <FormPage
      crumbs={underTask(compId, comp.name, taskId, task.name)}
      title="Settings"
      dirty={dirty}
      validate={() => ({
        name: !name.trim() && "Enter a task name",
        task_date: !taskDate && "Enter a task date",
        pilot_classes: selectedClasses.length === 0 && "Select at least one pilot class",
        stop_announcement_time: !!stopTime && !stopIso && "Enter a valid stop time",
        complaints_close_date:
          canMark &&
          mark.status === "provisional" &&
          !!mark.closeTime &&
          !mark.closeDate &&
          "Enter the day complaints close",
      })}
      onSubmit={() =>
        api.api.comp[":comp_id"].task[":task_id"].$patch({
          param: { comp_id: compId, task_id: taskId },
          json: {
            name: name.trim(),
            task_date: taskDate,
            pilot_classes: selectedClasses,
            stop_announcement_time: stopIso,
            submissions_closed: !submissionsOpen,
            practice,
            cancelled,
            ...(canMark ? markPayload(mark, savedMark, timezone) : {}),
          },
        })
      }
      onSuccess={onSaved}
    >
      {/* Named as the API names them, so a refusal lands under its field. */}
      <TextField
        label="Name"
        name="name"
        isRequired
        maxLength={128}
        value={name}
        onChange={setName}
      />

      <div className="flex flex-col gap-2">
        <Label id={dateId}>Date</Label>
        <DatePicker
          inline
          required
          name="task_date"
          aria-labelledby={dateId}
          value={taskDate}
          onChange={setTaskDate}
        />
        {/* Always mounted, so a screen reader hears the message arrive. */}
        <div role="status" className="-mt-2">
          {dateMessage ? (
            <p className="mt-2 text-sm text-caution">⚠ {dateMessage}</p>
          ) : null}
        </div>
      </div>

      <CheckList
        label="Pilot classes"
        name="pilot_classes"
        value={selectedClasses}
        onChange={setSelectedClasses}
        options={[
          ...compPilotClasses.map((cls) => ({ value: cls, label: cls })),
          ...dropped.map((cls) => ({
            value: cls,
            label: cls,
            description:
              "This competition no longer has this class. Untick it to stop scoring it on this task.",
          })),
        ]}
      />

      <div className="flex flex-col gap-2">
        <Label id={stopId}>
          Task stop (
          {zoneLabel(new Date(`${taskDate}T12:00:00Z`), timezone ?? "UTC")})
        </Label>
        {/* A segmented time field, not a popover — nothing to convert here,
            and nothing that opens over the description below it. */}
        <TimePicker
          clearable
          name="stop_announcement_time"
          aria-labelledby={stopId}
          value={stopTime}
          onChange={setStopTime}
        />
        <Description>
          Only for a task stopped mid-flight. For a day that was called off, turn
          on Cancelled below.{" "}
          <Explain label="Stopped tasks" className="align-middle">
            <p>
              Scores are recomputed under the stopped-task rules (FAI S7F
              §13.4): a scored-back stop time, a clipped scoring window, and
              an altitude bonus for pilots still flying.
            </p>
          </Explain>
        </Description>
      </div>

      <SwitchList>
        <PracticeSwitch checked={practice} onChange={setPractice} />
        <SwitchField
          name="submissions_closed"
          checked={submissionsOpen}
          onChange={setSubmissionsOpen}
          label="Open for track submissions"
          hint="When off, only organisers can add tracks or manual flights."
        />
        <CancelledSwitch checked={cancelled} onChange={setCancelled} />
      </SwitchList>

      {canMark ? (
        <ScoresMarkField draft={mark} onChange={setMark} timezone={timezone} changed={changedSince} />
      ) : null}

      {/* No nav rows for the route or the weather notes, though both are
          routed editors of this task. Each is reached from the task page.
          Listing them here as well would duplicate those entry points and,
          worse, frame content as settings. */}
      <NavList label="Danger zone">
        <NavActionRow
          destructive
          label="Delete task"
          isPending={deletion.pending}
          pendingLabel="Deleting the task"
          onPress={() => void deleteTask()}
        />
      </NavList>
      <ActionErrorBanner action={deletion} />
    </FormPage>
  );
}
