/**
 * The tasks a map of a whole competition draws, each with its colour. The
 * competition page and the home page show the same map, so they ask the same
 * question here. No React.
 */
import type { XCTask } from "@glidecomp/engine";
import type { TaskSummary } from "../react/comp/types";

/** `--map-1` to `--map-10` in comp-map.css. */
export const TONES = 10;

export type FlownTask = TaskSummary & {
  route: XCTask;
  /** Its place among the competition's tasks, 0 to 9: which colour it has. It
   * stays the same whatever else is shown. */
  toneIndex: number;
  /** That colour, for CSS. */
  tone: string;
};

/** The tasks with a route, and with tracks as far as we know. */
export function flownTasks(tasks: TaskSummary[]): FlownTask[] {
  return tasks
    .map((t, i) => ({ ...t, toneIndex: i % TONES, tone: `var(--map-${(i % TONES) + 1})` }))
    .filter((t): t is FlownTask => !!t.route && t.route.turnpoints.length > 0 && t.has_tracks !== false);
}
