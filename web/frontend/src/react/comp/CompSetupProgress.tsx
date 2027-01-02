/**
 * Competition setup guide (docs/2026-07-12-comp-setup-progress-plan.md): an
 * admin-only checklist card near the top of /comp/:id showing the six setup
 * steps, each linked to the surface where it's done. Condition-based, not
 * stored — every signal comes from the already-fetched comp payload, and the
 * card disappears on the refresh after the last step completes. "Hide guide"
 * sets a per-comp localStorage key, which the page holds
 * (`useSetupGuideHidden`), because the bar's main button follows the guide
 * and stops with it (comp/organiser-action.ts).
 */
import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Circle } from "lucide-react";
import { Button } from "@/react/rac/button";
import { ProgressBar } from "@/react/rac/progress";
import { useFocusRescue } from "../lib/route-focus";
import type { CompDetailData } from "./types";
import {
  bareCompId,
  compNewTaskPath,
  compPilotsPath,
  compSettingsPath,
  compWaypointsPath,
  taskRoutePath,
} from "../lib/slug";

export interface SetupStep {
  key: "create" | "settings" | "waypoints" | "pilots" | "task" | "public";
  label: string;
  complete: boolean;
  /**
   * A nice-to-have step that doesn't gate completion — it still shows in the
   * checklist, but the guide's progress count and its auto-hide ignore it.
   * "Review settings" is optional because a new comp already starts from the
   * official CIVL GAP defaults for its category (issue #343).
   */
  optional?: boolean;
  /** Step-5 variant: a task exists but has no route — deep-link its editor. */
  routeTaskId?: string;
}

/**
 * Pure step derivation so completion logic unit-tests without rendering.
 * Steps can be done out of order; the checklist only reflects state.
 */
export function deriveSetupSteps(comp: CompDetailData): SetupStep[] {
  // Step 5 needs a task *with a route* — a shell task can't be flown or
  // scored. While one exists route-less, the step adapts to point at it.
  // A practice day is neither: it may never have a route, and it does not
  // count towards the competition. A cancelled task was set up, and needs no
  // route now.
  const counted = comp.tasks.filter((t) => !t.practice);
  const routedTask = counted.some((t) => t.has_xctsk);
  const routelessTask = counted.find((t) => !t.has_xctsk && !t.cancelled);
  const taskStep: SetupStep =
    !routedTask && routelessTask
      ? {
          key: "task",
          label: `Set the route for ${routelessTask.name}`,
          complete: false,
          routeTaskId: routelessTask.task_id,
        }
      : { key: "task", label: "Create the first task", complete: routedTask };

  return [
    // Shown pre-checked rather than omitted: the list reads as the complete
    // recipe, and "1 of 5" is honest momentum right after creation.
    { key: "create", label: "Create the competition", complete: true },
    {
      key: "settings",
      label: "Review settings",
      complete: comp.settings_reviewed,
      optional: true,
    },
    { key: "waypoints", label: "Add waypoints", complete: comp.waypoint_count > 0 },
    { key: "pilots", label: "Add pilots", complete: comp.pilot_count > 0 },
    taskStep,
    // Last, and required: a new comp starts hidden, so going public is the
    // deliberate act that ends setup. A comp kept hidden for good (a trial
    // run) keeps the guide until "Hide guide".
    { key: "public", label: "Make public", complete: !comp.test },
  ];
}

/**
 * Where a step is done, built from the comp's URL id (`compUrlId`, so a hidden
 * comp's share key goes with it), or null for the step that has nowhere to go.
 */
export function setupStepHref(
  step: SetupStep,
  urlId: string,
  comp: Pick<CompDetailData, "name" | "tasks">
): string | null {
  switch (step.key) {
    case "create":
      return null;
    case "settings":
      return compSettingsPath(urlId, comp.name);
    case "waypoints":
      return compWaypointsPath(urlId, comp.name);
    case "pilots":
      // The pilots page IS the roster editor — a list with a + — so there
      // is no dialog to open on arrival any more. This was
      // `/pilots#edit-pilots`, a hash the page watched for while the editor
      // was a grid behind an Edit button.
      return compPilotsPath(urlId, comp.name);
    case "task": {
      // Straight to the route editor's own URL (#637). This used to be
      // `/task/:id#edit-route`, a hash the task page watched for; the task
      // page still redirects that hash for anyone holding an old link, but
      // there is no reason to send someone through it from here.
      if (!step.routeTaskId) return compNewTaskPath(urlId, comp.name); // No task yet (#819).
      const task = comp.tasks.find((t) => t.task_id === step.routeTaskId);
      return taskRoutePath(urlId, comp.name, step.routeTaskId, task?.name);
    }
    case "public":
      // The "Hidden?" switch lives on the Access settings page.
      return compSettingsPath(urlId, comp.name, "access");
  }
}

function hideKey(compId: string): string {
  // The bare id: a hidden comp's URL id carries its share key, which a reset
  // changes, and the reader's choice must outlive that.
  return `glidecomp:setup-guide-hidden:${bareCompId(compId)}`;
}

function readHidden(compId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(hideKey(compId)) === "1";
  } catch {
    return false;
  }
}

/** Whether this reader has hidden the guide on this competition, and the way to.
 * Always false on the server: show nothing that follows from it before mount. */
export function useSetupGuideHidden(compId: string): [hidden: boolean, hide: () => void] {
  // Kept with the competition it was read for: the page stays mounted when
  // only the id in its URL changes.
  const id = bareCompId(compId);
  const [pressedOn, setPressedOn] = useState<string | null>(null);
  const stored = useMemo(() => readHidden(id), [id]);
  const hide = () => {
    try {
      window.localStorage.setItem(hideKey(id), "1");
    } catch {
      // Private mode etc. — the guide still hides for this visit.
    }
    setPressedOn(id);
  };
  return [stored || pressedOn === id, hide];
}

export function CompSetupProgress({
  urlId,
  comp,
  hidden,
  onHide,
}: {
  /** The comp's URL id (`compUrlId`): a hidden comp's share key goes with it. */
  urlId: string;
  comp: CompDetailData;
  /** From `useSetupGuideHidden`, called by the page. */
  hidden: boolean;
  onHide: () => void;
}) {
  const headingId = useId();

  const steps = deriveSetupSteps(comp);
  // Progress and auto-hide track the *required* steps only; optional steps
  // (e.g. "Review settings") still render but never keep the guide open.
  const requiredSteps = steps.filter((s) => !s.optional);
  const done = requiredSteps.filter((s) => s.complete).length;
  const shown = !hidden && done < requiredSteps.length;
  // Hide takes its own button away with the card.
  useFocusRescue(shown);
  if (!shown) return null;

  const next =
    steps.find((s) => !s.complete && !s.optional) ?? steps.find((s) => !s.complete);

  /** The row's control: takes the admin to where the step is done. */
  function stepControl(step: SetupStep) {
    const isNext = step === next;
    const linkClass = isNext
      ? "font-medium underline underline-offset-4 hover:text-foreground"
      : "underline-offset-4 hover:underline";
    const href = setupStepHref(step, urlId, comp);
    if (!href) return <span>{step.label}</span>;
    return (
      <Link className={linkClass} to={href}>
        {step.label}
      </Link>
    );
  }

  return (
    <section aria-labelledby={headingId} className="mt-6">
      <div className="rounded-xl bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10">
        <ProgressBar
          value={Math.round((done / requiredSteps.length) * 100)}
          aria-labelledby={headingId}
          label={
            <h2 id={headingId} className="text-base font-bold">
              Set up your competition
            </h2>
          }
          valueText={`${done} of ${requiredSteps.length} steps`}
        />
        {/* No `text-sm`: the checklist is the card's content, not a note
            beside it (issue #704). */}
        <ol className="mt-3 space-y-1.5">
          {steps.map((step) => (
            <li key={step.key} className="flex items-center gap-2">
              {step.complete ? (
                <Check aria-hidden className="size-4 shrink-0 text-link" />
              ) : (
                <Circle
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className={step.complete ? "text-muted-foreground" : ""}>
                {step.complete ? (
                  <span className="sr-only">Completed: </span>
                ) : null}
                {stepControl(step)}
                {step.optional ? (
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    (optional)
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" onPress={onHide}>
            Hide guide
          </Button>
        </div>
      </div>
    </section>
  );
}
