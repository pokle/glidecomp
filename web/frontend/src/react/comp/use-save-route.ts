/**
 * Saving the route editor's draft (comp/RouteEditor.tsx): the waypoints made
 * here first, then the route, through the kit form, and what to say once it
 * is saved.
 */
import { useRef } from "react";
import type { WaypointFileRecord } from "@glidecomp/engine";
import { refusal, type SubmitResponse } from "@/react/rac/form";
import { api } from "../../comp/api";
import { readJson } from "../lib/read-json";
import { toast } from "../lib/toast";
import { fetchWithRetry } from "./types";
import { assembleRouteTask, xctskForPatch } from "./route-editor";
import type { RouteDraft } from "./route-draft";
import type { RouteEditorState } from "./use-route-editor";
import { countOf } from "../lib/format";

/** The whole task the draft describes, or the problems that stop it being one. */
export function assembleDraft(
  editor: Pick<RouteEditorState, "openDistance" | "toUtcTime">,
  d: RouteDraft
) {
  return assembleRouteTask(
    d.rows,
    {
      sssType: d.sssType,
      direction: d.direction,
      gates: d.gates,
      goalType: d.goalType,
      goalDeadline: d.goalDeadline,
      goalElevation: d.goalElevation ?? undefined,
    },
    { openDistance: editor.openDistance, base: d.baseTask, toUtc: editor.toUtcTime }
  );
}

/** What a saved route is said as: how many turnpoints, and any new waypoints. */
export function routeSavedMessage(turnpoints: number, newWaypoints: number): string {
  const wpNote =
    newWaypoints > 0
      ? ` · ${countOf(newWaypoints, "new waypoint")} added to the competition`
      : "";
  return `Route saved: ${countOf(turnpoints, "turnpoint")}${wpNote} — scores will recompute`;
}

/**
 * The route editor's Save. `save` is the kit form's `onSubmit`; `saved` is
 * its `onSuccess`, which forgets the draft and says what was saved (the page
 * then leaves).
 */
export function useSaveRoute(editor: RouteEditorState) {
  const { draft, update, taskId } = editor;
  // The waypoints saved by this Save, for its message.
  const saving = useRef({ turnpoints: 0, newWaypoints: 0 });

  /**
   * Write the waypoints made here to the competition, ahead of the route, so
   * a saved route never names a waypoint that isn't stored. Waypoints are one
   * full-replace set (there's no append endpoint), so re-fetch the freshest
   * set and append these — a waypoint added elsewhere meanwhile isn't
   * clobbered. Audited server-side; not a scoring input.
   */
  async function persistPendingWaypoints(
    pending: WaypointFileRecord[]
  ): Promise<SubmitResponse | null> {
    // No fallback to the list this page loaded: when the freshest set cannot
    // be read, nothing is written. A PUT over a list that failed to arrive
    // replaced the competition's whole set with the new waypoints alone. (A
    // dropped connection throws, which the kit form says in its own words.)
    const res = await fetchWithRetry(() =>
      api.api.comp[":comp_id"].waypoints.$get({ param: { comp_id: editor.compId } })
    );
    if (!res.ok) {
      return refusal(
        "Could not read the competition’s waypoints, so nothing was saved. Try again."
      );
    }
    const base = (await readJson<{ waypoints: WaypointFileRecord[] }>(res))
      .waypoints;
    const put = await api.api.comp[":comp_id"].waypoints.$put({
      param: { comp_id: editor.compId },
      json: { waypoints: [...base, ...pending] },
    });
    if (!put.ok) return put;
    // Stored now: out of the draft's pending list, into the saved set, so a
    // retry after a refused route does not add them twice.
    update((d) => ({ ...d, pendingWaypoints: [] }));
    editor.addSavedWaypoints(pending);
    return null;
  }

  async function save(): Promise<SubmitResponse> {
    const { task, errors: problems } = assembleDraft(editor, draft);
    if (!task) return refusal(problems.join(" "));
    const pending = draft.pendingWaypoints;
    if (pending.length > 0) {
      const refused = await persistPendingWaypoints(pending);
      if (refused) return refused;
    }
    saving.current = { turnpoints: task.turnpoints.length, newWaypoints: pending.length };
    return api.api.comp[":comp_id"].task[":task_id"].$patch({
      param: { comp_id: editor.compId, task_id: taskId },
      json: { xctsk: xctskForPatch(task) },
    });
  }

  function saved() {
    const { turnpoints, newWaypoints } = saving.current;
    editor.markSaved();
    toast.success(routeSavedMessage(turnpoints, newWaypoints));
  }

  return { save, saved };
}
