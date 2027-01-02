/**
 * Moving one pilot's track to another day, for the organiser
 * (/comp/:compId/task/:taskId/pilot/:pilotId/move) — ADMIN-ONLY and NOT
 * SSR'd (comp-routes.ts serves it a noindex shell). Issue #1047.
 *
 * Opened from the "Move to another day" row of the organiser's page for the
 * pilot (pages/TaskPilotPage.tsx), and a page of its own because it is a
 * form: one choice, which of the competition's other tasks.
 *
 * The page offers the tasks and decides nothing. Whether the track may sit on
 * one is the server's (competition-api routes/igc.ts POST …/move, and
 * track-day.ts): it must have been flown on that day, and the pilot must have
 * no track there. The refusal lands under the list, which is where the
 * organiser chooses again. The words are in comp/track-filing.ts.
 */
import { useState } from "react";
import { useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { SettingsPage } from "@/react/components/SettingsPage";
import { ChoiceList } from "@/react/rac/choice-list";
import { FormPage } from "@/react/rac/form-page";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import {
  FILING_STRINGS as S,
  moveEffect,
  moveTargetLine,
  moveTargets,
} from "../comp/track-filing";
import { isPastCloseDate, type TaskSummary, type TrackInfo } from "../comp/types";
import { useTrackOnFile } from "../comp/use-track-on-file";
import { underTaskPilot } from "../lib/crumbs";
import { useLeave } from "../lib/leave";
import { idFromSegment, taskPath, taskPilotMovePath, taskPilotPath } from "../lib/slug";
import { toast } from "../lib/toast";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { useTaskPage } from "../lib/use-task-page";
import { useAdminView, useUser } from "../lib/user";

export function TaskPilotMovePage() {
  const {
    compId: compParam,
    taskId: taskParam,
    pilotId: pilotParam,
  } = useParams<{ compId: string; taskId: string; pilotId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const taskId = idFromSegment(taskParam ?? "");
  const compPilotId = idFromSegment(pilotParam ?? "");
  const { loading } = useUser();

  // No `path`: the canonical path needs the pilot's name, settled below.
  const { comp, task, urlId, notFound, current } = useTaskPage({ compId, taskId });
  const { track, state } = useTrackOnFile({ compId, taskId, compPilotId });

  useCanonicalPath(
    comp && task && track && current
      ? taskPilotMovePath(urlId, comp.name, taskId, task.name, compPilotId, track.pilot_name)
      : null
  );

  const isAdmin = useAdminView(!!comp?.is_admin);

  if (notFound || !compPilotId) {
    return <NotFound title="Task not found" />;
  }

  const crumbs = underTaskPilot(compId, comp?.name, taskId, task?.name, compPilotId, track?.pilot_name);

  if (!comp || !task || loading || state === "loading") {
    return (
      <SettingsPage crumbs={crumbs} title={S.move}>
        <Loading>Loading…</Loading>
      </SettingsPage>
    );
  }

  if (!isAdmin) {
    return <OrganisersOnly to={taskPath(urlId, comp.name, taskId, task.name)} />;
  }
  if (state === "error") {
    return (
      <SettingsPage crumbs={crumbs} title={S.move}>
        <p className="text-muted-foreground">Pilot management not available</p>
      </SettingsPage>
    );
  }
  if (!track) return <NotFound title="Track not found" />;

  const targets = moveTargets(comp.tasks, taskId, track.pilot_class);
  const nothingToDo = isPastCloseDate(comp.close_date)
    ? S.closed
    : targets.length === 0
      ? S.noOtherTask(track.pilot_class)
      : null;
  if (nothingToDo) {
    return (
      <SettingsPage crumbs={crumbs} title={S.move}>
        <p className="text-muted-foreground">{nothingToDo}</p>
      </SettingsPage>
    );
  }

  return (
    <MoveForm
      // A fresh form per pilot: one pilot's choice never carries to another.
      key={compPilotId}
      compId={compId}
      compName={comp.name}
      taskId={taskId}
      taskName={task.name}
      track={track}
      targets={targets}
      isOpenDistance={comp.scoring_format === "open_distance"}
    />
  );
}

function MoveForm({
  compId,
  compName,
  taskId,
  taskName,
  track,
  targets,
  isOpenDistance,
}: {
  compId: string;
  compName: string;
  taskId: string;
  taskName: string;
  track: TrackInfo;
  targets: TaskSummary[];
  isOpenDistance: boolean;
}) {
  const leave = useLeave();
  const [to, setTo] = useState("");
  // Set the moment the move lands, so the guard stands down before the page
  // leaves.
  const [finished, setFinished] = useState(false);
  const back = taskPilotPath(compId, compName, taskId, taskName, track.comp_pilot_id, track.pilot_name);
  const dirty = to !== "" && !finished;

  return (
    <FormPage
      crumbs={underTaskPilot(compId, compName, taskId, taskName, track.comp_pilot_id, track.pilot_name)}
      title={S.move}
      description={S.moveIntro}
      leaveTo={back}
      dirty={dirty}
      canCommit={to !== ""}
      fieldNames={{ to_task_id: "task" }}
      fallback="Could not move the track."
      onSubmit={() =>
        api.api.comp[":comp_id"].task[":task_id"].igc[":comp_pilot_id"].move.$post({
          param: { comp_id: compId, task_id: taskId, comp_pilot_id: track.comp_pilot_id },
          json: { to_task_id: to },
        })
      }
      onSuccess={() => {
        setFinished(true);
        const target = targets.find((t) => t.task_id === to);
        toast.success(S.moved(track.pilot_name, target?.name ?? "the other task"));
        leave(back);
      }}
      guard={{ title: "Discard changes?", message: S.unsaved(track.pilot_name) }}
    >
      <ChoiceList
        label={S.taskLabel}
        name="task"
        value={to}
        onChange={setTo}
        options={targets.map((t) => ({
          value: t.task_id,
          label: t.name,
          description: moveTargetLine(t),
        }))}
        description={moveEffect(
          {
            points: track.penalty_points,
            percent: track.penalty_percent,
            quality_override: track.quality_override,
          },
          isOpenDistance
        )}
      />
    </FormPage>
  );
}
