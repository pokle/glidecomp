/**
 * The pages of the app the organiser guide (`/organisers`) sends a reader to.
 *
 * Most of them belong to one competition, or to one task of it, and the guide
 * is prerendered: it does not know which one the reader means. So it links to
 * an address with the ids left out, `/organise/settings/access`, and
 * pages/OrganiserPlacePage.tsx asks which competition, and which task, and
 * opens the page.
 *
 * One table for both: the guide's component (static/src/components/
 * AppPlace.astro) reads the words and the address, the page reads where to go.
 * A key is the address under `/organise/`.
 */
import { tasksByDay } from "../comp/task-list";
import type { TaskSummary } from "../comp/types";
import {
  compCopyPath,
  compNewTaskPath,
  compPilotsPath,
  compScoresPath,
  compSettingsPath,
  compWaypointsPath,
  newCompPath,
  taskPath,
  taskRoutePath,
  taskSettingsPath,
  taskTestIgcPath,
} from "./slug";

interface Words {
  /** What the reader presses to get there, as the guide prints it. */
  label: string;
  /** What they press next on that page, printed after the link. */
  then?: string;
}
/** A page that belongs to no competition. The guide links straight to it. */
interface DirectPlace extends Words {
  to: string;
}
/** A page of one competition. */
export interface CompPlace extends Words {
  comp: (compId: string, compName: string) => string;
}
/** A page of one task. */
export interface TaskPlace extends Words {
  task: (compId: string, compName: string, taskId: string, taskName: string) => string;
}
export type OrganiserPlace = DirectPlace | CompPlace | TaskPlace;

const PLACES = {
  "comp/new": { label: "Competitions → +", to: newCompPath() },
  submit: { label: "Submit track", to: "/submit" },

  settings: { label: "competition → Settings", comp: compSettingsPath },
  "settings/general": {
    label: "competition → Settings → General",
    comp: (id, name) => compSettingsPath(id, name, "general"),
  },
  "settings/access": {
    label: "competition → Settings → Access",
    comp: (id, name) => compSettingsPath(id, name, "access"),
  },
  waypoints: { label: "competition → Waypoints", comp: compWaypointsPath },
  pilots: { label: "competition → Pilots", comp: compPilotsPath },
  scores: { label: "competition → Scores", comp: compScoresPath },
  copy: { label: "competition → Settings → Copy to a new competition", comp: compCopyPath },
  "task/new": { label: "competition → New task", comp: compNewTaskPath },

  task: { label: "competition → the task", task: taskPath },
  "task/route": { label: "task → Edit route", task: taskRoutePath },
  "task/settings": { label: "task → Task settings", task: taskSettingsPath },
  "task/test-igc": { label: "task → Create test IGC", task: taskTestIgcPath },
  "task/pilots": {
    label: "task → Manage pilots & tracks",
    then: "the pilot",
    task: (...ids) => `${taskPath(...ids)}#manage-pilots`,
  },
} satisfies Record<string, OrganiserPlace>;

export type OrganiserPlaceKey = keyof typeof PLACES;
export const ORGANISER_PLACES: Record<OrganiserPlaceKey, OrganiserPlace> = PLACES;

/** The place an address under `/organise/` names, if it names one. */
export function organiserPlace(key: string): OrganiserPlace | null {
  return Object.hasOwn(PLACES, key) ? PLACES[key as OrganiserPlaceKey] : null;
}

/** Where the guide links to for a place. */
export function organiserPlaceHref(key: OrganiserPlaceKey): string {
  const place = ORGANISER_PLACES[key];
  return "to" in place ? place.to : `/organise/${key}`;
}

/**
 * A competition's tasks to choose from: today's first, because that is the
 * one an organiser is most often working on, then the newest day first.
 */
export function tasksToChoose(
  tasks: readonly TaskSummary[],
  compClasses: readonly string[],
  today: string
): TaskSummary[] {
  const newestFirst = tasksByDay(tasks, compClasses).flatMap((day) => day.tasks);
  return [
    ...newestFirst.filter((t) => t.task_date === today),
    ...newestFirst.filter((t) => t.task_date !== today),
  ];
}
