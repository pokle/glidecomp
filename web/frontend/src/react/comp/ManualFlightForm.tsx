/**
 * Record a manual flight for a track-less pilot (issue #306, FAI S7F §9.2.2).
 *
 * A routed page since #637 (/comp/:c/task/:t/pilot/:p/manual-flight), not a
 * dialog over the admin scores grid. It is the dialog gotcha #22 in the RAC
 * adoption guide was written about: its turnpoint Select sat ~2,500 px down a
 * scrolled task page, and a popover positioned against the wrong containing
 * block opened off-screen while reporting aria-expanded="true". With the form
 * on its own page AND the Select replaced by a list in flow, that geometry has
 * no way left to go wrong here.
 *
 * RAC (see docs/2026-07-18-rac-adoption-guide.md): the kit `Form`
 * (rac/form.tsx) with TextField/NumberField/ChoiceList. The landing point is
 * the shared CoordsField — Latitude and Longitude, either of which takes a
 * pasted "lat, lon" — and a malformed half shows inline as it is typed.
 * Save with no landing point, and every refusal the server gives,
 * lands under the field it is about — the server's `landing_lat` under
 * Latitude, `landing_lon` under Longitude — or in the banner at the top of
 * the column when it is about no field. Cancel and Save are in the
 * bar (issue #863); Save is live once there is a landing point, or,
 * for a flight already recorded, a change to it. Never a toast: toasts are for "recorded".
 *
 * Pre-scoped to one pilot (unlike SubmitTrackForm, which picks the pilot
 * inside). The made-good distance is computed live by the SAME engine helpers
 * the server scores with, so the number shown before saving is the number that
 * will be scored.
 *
 * The form differs by scoring format — they are fundamentally different models:
 * - GAP: pick the last turnpoint reached + the landing point; a finish-time
 *   field appears when the last turnpoint is Goal (for time/speed points).
 * - Open distance: just the landing point — the score is the straight-line
 *   distance from the take-off cylinder exit, with no turnpoints or finish time.
 *
 * This is the accessible, non-map path required by docs/interaction-guide.md 3.13
 * (a "lat, lon" field). A map picker is a planned follow-up.
 */
import { useMemo, useState } from "react";
import type { XCTask } from "@glidecomp/engine";
import {
  taskForDistanceOrigin,
  distanceMadeGoodTo,
  manualOpenDistanceGeometry,
} from "@glidecomp/engine";
import { NumberField } from "@/react/rac/field";
import { CoordsField, coordsProblems, lonFieldName } from "./fields";
import { ChoiceList } from "@/react/rac/choice-list";
import { FormPage } from "@/react/rac/form-page";
import { underPilot } from "../lib/crumbs";
import { taskPath } from "../lib/slug";
import { api } from "../../comp/api";
import { toast } from "../lib/toast";
import { formatDistance, useUnits } from "../lib/units";
import { parseCoords, formatCoords } from "./route-editor";
import type { DistanceOriginValue } from "./types";
import type { ManualFlightEntry } from "./types";

/** Human label for a turnpoint dropdown option. */
function turnpointLabel(task: XCTask, i: number): string {
  const tp = task.turnpoints[i];
  const isGoal = i === task.turnpoints.length - 1;
  const name = tp.waypoint.name || `TP${i + 1}`;
  if (isGoal) return `Goal — ${name}`;
  if (tp.type === "SSS") return `Start / SSS — ${name}`;
  if (tp.type === "TAKEOFF") return `Take-off — ${name}`;
  if (tp.type === "ESS") return `ESS — ${name}`;
  return `${i + 1}. ${name}`;
}

export function ManualFlightForm({
  compId,
  compName,
  taskId,
  taskName,
  compPilotId,
  pilotName,
  task,
  distanceOrigin,
  openDistance,
  existing,
  onSaved,
}: {
  compId: string;
  /** For the breadcrumb trail's canonical links. */
  compName: string | null;
  taskId: string;
  taskName: string;
  compPilotId: string;
  pilotName: string;
  /** The task route (turnpoints drive the dropdown + the made-good geometry). */
  task: XCTask;
  /** Comp distance origin — mirrors the server so the preview matches the score. */
  distanceOrigin: DistanceOriginValue;
  /** True for an open-distance comp — swaps to the take-off-exit distance form. */
  openDistance: boolean;
  /** Prefill for editing an existing manual flight. */
  existing?: ManualFlightEntry | null;
  onSaved: () => void;
}) {
  const units = useUnits();
  const goalIdx = task.turnpoints.length - 1;
  // Default: the last reached is the previous report's, else the start (SSS or
  // first turnpoint) — the minimum for a pilot who launched.
  const startIdx = Math.max(
    0,
    task.turnpoints.findIndex((tp) => tp.type === "SSS"),
  );
  const initialLastIdx = existing ? existing.last_reached_tp_index : startIdx;
  const [lastIdx, setLastIdx] = useState<number>(initialLastIdx);
  // A single "lat, lon" field — the format Google Maps copies to the clipboard,
  // and the same one the route editor uses (a map picker can fill it later).
  const initialCoords = existing
    ? formatCoords(existing.landing_lat, existing.landing_lon)
    : "";
  const [coords, setCoords] = useState(initialCoords);
  // Minutes:seconds is fiddly — collect whole minutes, the common granularity.
  const initialDurationMin =
    existing?.duration_seconds != null
      ? Math.round(existing.duration_seconds / 60)
      : NaN;
  const [durationMin, setDurationMin] = useState<number>(initialDurationMin);
  // Object.is: a blank duration is NaN, and NaN !== NaN.
  const dirty =
    lastIdx !== initialLastIdx ||
    coords !== initialCoords ||
    !Object.is(durationMin, initialDurationMin);
  // GAP only: in goal when the last reached turnpoint is the goal.
  const madeGoal = !openDistance && lastIdx === goalIdx;

  // Live made-good, computed exactly as the server does. GAP trims the task to
  // the distance origin and measures along the course from the last turnpoint;
  // open distance measures the straight line from the take-off cylinder exit.
  const scoringTask = useMemo(
    () => taskForDistanceOrigin(task, distanceOrigin),
    [task, distanceOrigin],
  );
  const offset = task.turnpoints.length - scoringTask.turnpoints.length;

  // Memoised on the text: a new object each render would recompute the
  // made-good distance below on every render, defeating its memo.
  const landing = useMemo(() => parseCoords(coords), [coords]);

  const madeGood = useMemo(() => {
    if (!landing) return null;
    return openDistance
      ? manualOpenDistanceGeometry(task, landing).distance
      : distanceMadeGoodTo(scoringTask, lastIdx - offset, landing);
  }, [openDistance, task, scoringTask, offset, lastIdx, landing]);

  /** Send it: the kit form reads a refusal and puts it where it belongs. */
  function save() {
    // `validate` has already refused a missing landing point.
    const at = landing!;
    const durationSeconds =
      madeGoal && Number.isFinite(durationMin)
        ? Math.round(durationMin * 60)
        : null;
    return api.api.comp[":comp_id"].task[":task_id"]["manual-flight"][
      ":comp_pilot_id"
    ].$put({
      param: { comp_id: compId, task_id: taskId, comp_pilot_id: compPilotId },
      json: {
        // Open distance has no turnpoints or finish time — the server ignores
        // the index and computes distance from the take-off exit.
        last_reached_tp_index: openDistance ? 0 : lastIdx,
        landing_lat: at.lat,
        landing_lon: at.lon,
        duration_seconds: openDistance ? null : durationSeconds,
      },
    });
  }

  return (
    <FormPage
      crumbs={underPilot(
        compId,
        compName,
        taskId,
        taskName,
        compPilotId,
        pilotName,
      )}
      // The bar has one line: the short name there, the sentence in its menu.
      title="Manual flight"
      fullTitle="Record manual flight"
      // Cancel leaves for the task, where the flight is recorded from.
      leaveTo={taskPath(compId, compName, taskId, taskName)}
      dirty={dirty}
      // A first record needs a landing point; an edit needs a change.
      canCommit={existing ? dirty : coords.trim() !== ""}
      submitLabel="Save"
      validate={() => coordsProblems("landing", coords, true)}
      onSubmit={save}
      onSuccess={() => {
        toast.success(`Manual flight recorded for ${pilotName}`);
        onSaved();
      }}
      // The server's names for the two halves of the Landing point.
      fieldNames={{
        landing_lat: "landing",
        landing_lon: lonFieldName("landing"),
        duration_seconds: "duration",
      }}
      description={
        <>
          {pilotName} — for a pilot who flew but has no tracklog.{" "}
          {openDistance
            ? "Scored as open distance from the take-off cylinder to where they landed."
            : "Scored from the last turnpoint they reached and where they landed."}
        </>
      }
    >
      {!openDistance ? (
        // A list in flow, not a Select: this is the control gotcha #22
        // was diagnosed on. A turnpoint list is also read in ROUTE ORDER,
        // which a collapsed select shows one entry of.
        <ChoiceList
          label="Last turnpoint reached"
          name="last_reached_tp_index"
          description="The furthest turnpoint the pilot legally tagged, in order."
          value={String(lastIdx)}
          onChange={(v) => setLastIdx(Number(v))}
          options={task.turnpoints.map((_, i) => ({
            value: String(i),
            label: turnpointLabel(task, i),
          }))}
        />
      ) : null}

      <CoordsField
        label="Landing point"
        name="landing"
        value={coords}
        onChange={setCoords}
      />

      {madeGoal ? (
        <NumberField
          label="Finish time (minutes)"
          name="duration"
          description="Speed-section time, for time and speed points. Optional."
          placeholder="e.g. 92"
          minValue={1}
          step={1}
          value={durationMin}
          onChange={setDurationMin}
        />
      ) : null}

      <div
        className="rounded-md border border-border bg-muted/40 p-3 text-sm"
        aria-live="polite"
      >
        {madeGood !== null ? (
          <>
            <span className="font-medium">
              {
                formatDistance(madeGood, { decimals: 1, prefs: units })
                  .withUnit
              }{" "}
              {openDistance ? "open distance" : "made good"}
            </span>
            {madeGoal ? (
              <span className="text-muted-foreground"> · in goal</span>
            ) : null}
          </>
        ) : (
          <span className="text-muted-foreground">
            Enter a landing point to see the{" "}
            {openDistance ? "open distance" : "made-good distance"}.
          </span>
        )}
      </div>
    </FormPage>
  );
}
