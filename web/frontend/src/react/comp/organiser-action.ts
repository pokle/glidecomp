/**
 * What an ORGANISER most likely wants next on a competition's page and on a
 * task's: the bar's main button (`primary` on the page bar), where a pilot has
 * "Submit your track" (owner's decision, 2 January 2027; interaction guide
 * 5.4). Pure, so the order is tested without rendering.
 *
 * Nothing here is stored. Each answer is read from the competition or the
 * task as it stands, so the button moves on as the work is done.
 */
import {
  CalendarPlusIcon,
  EyeIcon,
  FileTextIcon,
  MapPinIcon,
  RouteIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import type { BarPrimaryLink } from "@/react/rac/page-bar";
import {
  compNewTaskPath,
  compPilotsPath,
  compScoresPdfPath,
  compSettingsPath,
  compWaypointsPath,
  taskRoutePath,
  taskSettingsPath,
} from "../lib/slug";
import { deriveSetupSteps } from "./CompSetupProgress";
import type { CompDetailData, TaskSummary } from "./types";

/** A task with no route needs one before anything else, unless it was
 * cancelled. Then, its settings. */
export function taskMainAction({
  urlId,
  compName,
  taskId,
  taskName,
  needsRoute,
}: {
  urlId: string;
  compName: string;
  taskId: string;
  taskName: string;
  /** No route yet, and not cancelled. */
  needsRoute: boolean;
}): BarPrimaryLink {
  return needsRoute
    ? {
        label: "Set route",
        word: "Set route",
        icon: RouteIcon,
        to: taskRoutePath(urlId, compName, taskId, taskName),
      }
    : {
        label: "Task settings",
        word: "Settings",
        icon: SettingsIcon,
        to: taskSettingsPath(urlId, compName, taskId, taskName),
      };
}

/** The next task to be flown that needs a route: today's, or the soonest after. */
export function nextRoutelessTask(
  tasks: readonly TaskSummary[],
  today: string
): TaskSummary | undefined {
  return tasks
    .filter((t) => !t.has_xctsk && !t.cancelled && t.task_date >= today)
    .sort((a, b) => a.task_date.localeCompare(b.task_date))[0];
}

/**
 * The competition's: the setup guide's next step, a route for the day, the
 * results record once it has closed, and its settings when nothing is left.
 * `id` says which, for the page: "New task" takes the place of the bar's +.
 */
export function compMainAction({
  urlId,
  comp,
  today,
  guideHidden,
  recordDue,
  onRecordSaved,
}: {
  urlId: string;
  comp: CompDetailData;
  /** Today in the competition's zone, YYYY-MM-DD. */
  today: string;
  /** The reader put the setup guide away, so its steps are not offered here
   * either: a trial run stays hidden for good. */
  guideHidden: boolean;
  /** `wrapUpDue()`. */
  recordDue: boolean;
  onRecordSaved: () => void;
}): BarPrimaryLink & { id: string } {
  const todo = new Set(
    guideHidden
      ? []
      : deriveSetupSteps(comp)
          .filter((s) => !s.complete && !s.optional)
          .map((s) => s.key)
  );
  if (todo.has("waypoints")) {
    return {
      id: "waypoints",
      label: "Add waypoints",
      word: "Add waypoints",
      short: "Waypoints",
      icon: MapPinIcon,
      to: compWaypointsPath(urlId, comp.name),
    };
  }
  if (todo.has("pilots")) {
    return {
      id: "pilots",
      label: "Add pilots",
      word: "Add pilots",
      short: "Pilots",
      icon: UsersIcon,
      to: compPilotsPath(urlId, comp.name),
    };
  }
  // Every day of the competition, and not only while it is being set up. A
  // practice day too, on its own day or before it. While no task that counts
  // has a route the guide asks for the first one's, whatever its date.
  const routeless =
    nextRoutelessTask(comp.tasks, today) ??
    (todo.has("task") ? comp.tasks.find((t) => !t.practice && !t.cancelled && !t.has_xctsk) : undefined);
  if (routeless) {
    return {
      id: "route",
      label: `Set route for ${routeless.name}`,
      word: "Set route",
      icon: RouteIcon,
      to: taskRoutePath(urlId, comp.name, routeless.task_id, routeless.name),
    };
  }
  if (todo.has("task")) {
    return {
      id: "new-task",
      label: "New task",
      word: "New task",
      icon: CalendarPlusIcon,
      to: compNewTaskPath(urlId, comp.name),
    };
  }
  if (todo.has("public")) {
    return {
      id: "public",
      label: "Make public",
      word: "Make public",
      icon: EyeIcon,
      to: compSettingsPath(urlId, comp.name, "access"),
    };
  }
  if (recordDue) {
    return {
      id: "record",
      label: "Download the results record (PDF)",
      word: "Download",
      icon: FileTextIcon,
      to: compScoresPdfPath(urlId, comp.name),
      download: true,
      onPress: onRecordSaved,
    };
  }
  return {
    id: "settings",
    label: "Settings",
    word: "Settings",
    icon: SettingsIcon,
    to: compSettingsPath(urlId, comp.name),
  };
}
