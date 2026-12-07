/**
 * One pilot's penalty on one task, for the organiser
 * (/comp/:compId/task/:taskId/pilot/:pilotId/penalty) — ADMIN-ONLY and NOT
 * SSR'd (comp-routes.ts serves it a noindex shell). Issue #799.
 *
 * Opened from the "Add penalty" / "Change penalty" row of the organiser's
 * page for the pilot (pages/TaskPilotPage.tsx), and a page of its own because
 * it is a form: the points and the reason, Save in the bar, and Remove at the
 * foot once there is a penalty to remove.
 *
 * The penalty belongs to the pilot's ACTIVE track (`task_track.penalty_*`),
 * so a pilot with no track, or with a manual flight, has none to set. FAI
 * S7F §13.5: it is taken off the total after scoring, and a score never goes
 * below zero. On an open-distance task it is metres off the distance.
 *
 * Only a penalty, and only a positive one. A bonus and a percentage penalty
 * are #265; they would be one more choice above the number, and the server
 * route and the report card already carry a negative value.
 *
 * The route (routes/igc.ts PATCH …/igc/:comp_pilot_id) writes the audit line
 * and bumps the scores; a save that changes nothing does neither.
 */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Trash2Icon } from "lucide-react";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { SettingsForm } from "@/react/components/SettingsForm";
import { SettingsPage } from "@/react/components/SettingsPage";
import { Button } from "@/react/rac/button";
import { TextField } from "@/react/rac/field";
import { useFormAction, useFormState, type SubmitResponse } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { fetchWithRetry, type CompDetailData, type TaskDetailData, type TrackInfo } from "../comp/types";
import { underTaskPilot } from "../lib/crumbs";
import { useLeave } from "../lib/leave";
import {
  compUrlId,
  idFromSegment,
  taskPath,
  taskPilotPath,
  taskPilotPenaltyPath,
} from "../lib/slug";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { useSeededResource } from "../lib/use-seeded-resource";
import { useAdminView, useUser } from "../lib/user";
import { parsePenaltyDraft } from "../comp/penalty-draft";

export function TaskPilotPenaltyPage() {
  const {
    compId: compParam,
    taskId: taskParam,
    pilotId: pilotParam,
  } = useParams<{ compId: string; taskId: string; pilotId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const taskId = idFromSegment(taskParam ?? "");
  const compPilotId = idFromSegment(pilotParam ?? "");
  const { loading } = useUser();

  const { data: comp, notFound: compNotFound, current: compCurrent } =
    useSeededResource<CompDetailData>({
      ids: [compId],
      seed: null,
      load: ([comp_id]) => api.api.comp[":comp_id"].$get({ param: { comp_id } }),
    });
  const { data: task, notFound: taskNotFound, current: taskCurrent } =
    useSeededResource<TaskDetailData>({
      ids: [compId, taskId],
      seed: null,
      load: ([comp_id, task_id]) =>
        api.api.comp[":comp_id"].task[":task_id"].$get({ param: { comp_id, task_id } }),
    });

  // The pilot's active track: the penalty is on it. A dropped request is not
  // "no track" (#481), so it goes through fetchWithRetry and a failure says so.
  const [track, setTrack] = useState<TrackInfo | null>(null);
  const [trackState, setTrackState] = useState<"loading" | "ok" | "error">("loading");
  useEffect(() => {
    if (!compId || !taskId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithRetry(() =>
          api.api.comp[":comp_id"].task[":task_id"].igc.$get({
            param: { comp_id: compId, task_id: taskId },
          })
        );
        if (cancelled) return;
        if (!res.ok) {
          setTrackState("error");
          return;
        }
        const { tracks } = (await res.json()) as unknown as { tracks: TrackInfo[] };
        setTrack(tracks.find((t) => t.comp_pilot_id === compPilotId && t.active) ?? null);
        setTrackState("ok");
      } catch {
        if (!cancelled) setTrackState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compId, taskId, compPilotId]);

  useCanonicalPath(
    comp && task && track && compCurrent && taskCurrent
      ? taskPilotPenaltyPath(compUrlId(comp, compId), comp.name, taskId, task.name, compPilotId, track.pilot_name)
      : null
  );

  const isAdmin = useAdminView(!!comp?.is_admin);

  if (compNotFound || taskNotFound || !compId || !taskId || !compPilotId) {
    return <NotFound title="Task not found" />;
  }

  const crumbs = underTaskPilot(compId, comp?.name, taskId, task?.name, compPilotId, track?.pilot_name);

  if (!comp || !task || loading || trackState === "loading") {
    return (
      <SettingsPage crumbs={crumbs} title="Penalty">
        <Loading>Loading…</Loading>
      </SettingsPage>
    );
  }

  if (!isAdmin) {
    return <OrganisersOnly to={taskPath(compUrlId(comp, compId), comp.name, taskId, task.name)} />;
  }
  if (trackState === "error") {
    return (
      <SettingsPage crumbs={crumbs} title="Penalty">
        <p className="text-muted-foreground">Pilot management not available</p>
      </SettingsPage>
    );
  }
  // No active track to carry a penalty: the pilot has none, or flew a manual
  // flight, or the link is to a pilot on another task.
  if (!track) return <NotFound title="Track not found" />;

  return (
    <PenaltyForm
      // A fresh form per pilot: one pilot's draft never carries to another.
      key={compPilotId}
      compId={compId}
      compName={comp.name}
      taskId={taskId}
      taskName={task.name}
      track={track}
      isOpenDistance={comp.scoring_format === "open_distance"}
    />
  );
}

function PenaltyForm({
  compId,
  compName,
  taskId,
  taskName,
  track,
  isOpenDistance,
}: {
  compId: string;
  compName: string;
  taskId: string;
  taskName: string;
  track: TrackInfo;
  isOpenDistance: boolean;
}) {
  const leave = useLeave();
  const start = {
    points: track.penalty_points ? String(track.penalty_points) : "",
    reason: track.penalty_points ? (track.penalty_reason ?? "") : "",
  };
  const [points, setPoints] = useState(start.points);
  const [reason, setReason] = useState(start.reason);
  // Set the moment a save or a removal lands, so the guard stands down
  // before the page leaves.
  const [finished, setFinished] = useState(false);

  const dirty = points.trim() !== start.points || reason.trim() !== start.reason.trim();
  const crumbs = underTaskPilot(compId, compName, taskId, taskName, track.comp_pilot_id, track.pilot_name);
  const back = taskPilotPath(compId, compName, taskId, taskName, track.comp_pilot_id, track.pilot_name);
  const endpoint = api.api.comp[":comp_id"].task[":task_id"].igc[":comp_pilot_id"];
  const param = { comp_id: compId, task_id: taskId, comp_pilot_id: track.comp_pilot_id };

  const finish = () => {
    setFinished(true);
    leave(back);
  };

  return (
    <SettingsForm
      crumbs={crumbs}
      title="Penalty"
      leaveTo={back}
      dirty={dirty && !finished}
      canCommit={dirty}
      validate={() => parsePenaltyDraft(points, reason, isOpenDistance).problems}
      onSubmit={async () => {
        const parsed = parsePenaltyDraft(points, reason, isOpenDistance);
        if (!parsed.value) return undefined;
        return endpoint.$patch({
          param,
          json: { penalty_points: parsed.value.points, penalty_reason: parsed.value.reason },
        });
      }}
      onSuccess={finish}
      fieldNames={{ penalty_points: "points", penalty_reason: "reason" }}
      guard={{
        title: "Discard changes?",
        message: `Your changes to ${track.pilot_name}'s penalty are not saved.`,
      }}
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={isOpenDistance ? "Metres" : "Points"}
          name="points"
          inputMode="decimal"
          autoComplete="off"
          value={points}
          onChange={setPoints}
          description="Taken off the pilot's total for this task. A score never goes below zero."
        />
        <TextField
          label="Reason"
          name="reason"
          autoComplete="off"
          value={reason}
          onChange={setReason}
          description="Shown to everyone on the pilot's report card and in the public activity log."
        />
      </div>
      {track.penalty_points ? (
        <RemovePenalty
          onRemove={() => endpoint.$patch({ param, json: { penalty_points: 0, penalty_reason: null } })}
          onRemoved={finish}
        />
      ) : null}
    </SettingsForm>
  );
}

/** The one destructive action, at the foot of the form, away from Save. */
function RemovePenalty({
  onRemove,
  onRemoved,
}: {
  onRemove: () => Promise<SubmitResponse>;
  onRemoved: () => void;
}) {
  const { pending } = useFormState();
  // Its refusal goes in the form's banner, focused, like a failed Save.
  const removal = useFormAction();
  return (
    <div className="mt-2 border-t border-border pt-4">
      <Button
        variant="destructive"
        isPending={removal.pending}
        pendingLabel="Removing"
        isDisabled={pending}
        onPress={async () => {
          const res = await removal.run(onRemove);
          if (res) onRemoved();
        }}
      >
        <Trash2Icon className="size-4" aria-hidden="true" />
        Remove penalty
      </Button>
    </div>
  );
}
