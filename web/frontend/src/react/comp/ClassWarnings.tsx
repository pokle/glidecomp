/**
 * The comp page's warnings about its classes and its tasks' setup: a task
 * scored by a fallback (no SSS, no ESS), and a class no task serves, with
 * the way for an organiser to remove a dropped class.
 */
import { formatTaskDate } from "../lib/format";
import { Disclosure } from "@/react/rac/disclosure";
import type { CompDetailData, TaskSummary } from "./types";
import { classRemoval, droppedClassTasks, droppedClassWarning } from "./dropped-classes";
import { RemoveDroppedClasses } from "./RemoveDroppedClasses";

export function ClassWarnings({
  warnings,
  tasks,
  compId,
  pilotClasses,
  isAdmin,
  onChanged,
}: {
  warnings: CompDetailData["class_coverage_warnings"];
  tasks: TaskSummary[];
  compId: string;
  pilotClasses: string[];
  isAdmin: boolean;
  onChanged: () => Promise<void>;
}) {
  // Task-setup warnings: GAP tasks defined without SSS/ESS turnpoint types
  // still score via engine fallbacks, but it's almost always a mistake.
  // (LINE goals are scored natively against the goal line, so they get an
  // informational badge on the task list rather than a warning here.)
  // A cancelled task is not scored at all.
  const setupWarnings = tasks
    .filter((t) => !t.cancelled)
    .map((t) => {
      const parts: string[] = [];
      if (t.missing_sss) {
        parts.push("no Start (SSS) turnpoint — scoring treats the first turnpoint as the start");
      }
      if (t.missing_ess) {
        parts.push("no ESS turnpoint — the speed section ends at goal");
      }
      return parts.length > 0 ? { name: t.name, text: parts.join("; ") } : null;
    })
    .filter((w): w is { name: string; text: string } => w !== null);

  // A task that still scores a class the competition dropped (see
  // comp/dropped-classes.ts). The scorer reads the task's classes, so these
  // pilots are still scored and still published: a reader is owed the reason
  // a class the competition does not list is in its results.
  const droppedWarnings = droppedClassTasks(tasks, pilotClasses);
  // What the organiser's button would take off: nothing, when every such task
  // has no other class to fall back on.
  const removal = classRemoval(tasks, pilotClasses);

  if (warnings.length === 0 && setupWarnings.length === 0 && droppedWarnings.length === 0) {
    return null;
  }
  const count = warnings.length + setupWarnings.length + droppedWarnings.length;
  return (
    // Collapsed by default inside the Tasks section: the count in the trigger
    // is the signage; the detail is a drawer, not a section competing with the
    // task list. (Print expands it — the Disclosure component handles that.)
    <Disclosure
      className="mt-3 border-t-0 pt-0"
      title={
        <span className="text-caution">
          Task warnings ({count})
        </span>
      }
    >
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {warnings.map((w) => {
          const parts: string[] = [];
          if (w.missing_classes && w.missing_classes.length > 0) {
            parts.push(`missing classes: ${w.missing_classes.join(", ")}`);
          }
          if (w.inconsistent_groupings) {
            parts.push("inconsistent task-class groupings");
          }
          return (
            <li key={w.date}>
              <strong>{formatTaskDate(w.date, { month: "short", day: "numeric" })}</strong> —{" "}
              {parts.join("; ")}
            </li>
          );
        })}
        {setupWarnings.map((w) => (
          <li key={w.name} className="text-caution">
            <strong>{w.name}</strong> — {w.text}
          </li>
        ))}
        {droppedWarnings.map((w) => (
          <li key={`dropped:${w.task_id}`} className="text-caution">
            <strong>{w.name}</strong> — {droppedClassWarning(w.dropped)}
          </li>
        ))}
      </ul>
      {/* Under the lines it settles, and only for an organiser. */}
      {isAdmin && removal ? (
        <RemoveDroppedClasses
          compId={compId}
          compClasses={pilotClasses}
          removal={removal}
          onRemoved={onChanged}
        />
      ) : null}
    </Disclosure>
  );
}
