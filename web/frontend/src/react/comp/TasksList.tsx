import { LinkButton } from "@/react/rac/button";
import { cn } from "@/react/lib/utils";
import { formatTaskDate } from "../lib/format";
import { NavList, NavRow } from "@/react/rac/nav-list";
import { taskPath } from "../lib/slug";
import { TaskDiagram } from "./TaskDiagram";
import type { TaskSummary } from "./types";
import { tasksByDay } from "./task-list";
import { CancelledBadge } from "./CancelledTask";
import { PracticeBadge } from "./PracticeDay";
import { taskRowSummary } from "./task-row-facts";

/**
 * The tasks of a competition, grouped by flying day, with ONE row for each
 * task (comp/task-list.ts). Every task is presented alike — whichever one is
 * today's is not singled out, because on a hub a pilot bookmarks and returns
 * to, "which day am I looking at?" is the question the page should answer,
 * not "which day does the page think I want?".
 *
 * The classes a task serves are on its second line, or "All pilot classes"
 * when it is for every one (comp/task-row-facts.ts). Two classes routinely fly
 * different tasks on the same day, and then the day has a row for each task;
 * a task flown by several classes is still one row, because it is one task.
 * It was a row per class until 5 December 2026, and two rows that opened the
 * same page read as two tasks.
 *
 * Each day is the kit's NavList — the grouped list a phone uses for its
 * settings, and the shape the comp settings index already has: the date is
 * the group's heading and every task under it is ONE row that is the link,
 * edge to edge and at least 44px tall. The rows used to be text links 32px
 * tall in a row twice that height, with the route glyph as a second target
 * beside them and the day's fold chevron as a third; on a phone a reader had
 * to aim at the words.
 *
 * It is NOT a RAC Tree, which was the first cut and fit badly: a `treegrid`
 * is one tab stop, so Tab skipped every task on the page, and its rows read
 * as data cells rather than as navigation. These are links with headings over
 * them, so each is in the tab order where a reader expects to find it. And a
 * day does not fold: every day was open anyway, and a control that hides two
 * rows costs more than scrolling past them.
 *
 * The route glyph is the row's picture, not a link of its own — enough to
 * tell one day's task from another's at a glance. The readable route is on
 * the task page the row opens, with every other action (submit, share,
 * replay, map).
 */
export function TasksList({
  tasks,
  pilotClasses,
  compId,
  compName,
  isAdmin,
  newTaskHref,
}: {
  tasks: TaskSummary[];
  /** The comp's declared classes, in the order the organizers listed them —
   *  used to order a day's tasks, and each task's classes. */
  pilotClasses: string[];
  compId: string;
  compName: string;
  isAdmin: boolean;
  /** Where "New task" goes: the page that creates one. */
  newTaskHref: string;
}) {
  if (tasks.length === 0) {
    // Role-aware empty state: visitors get an explanation, admins also get
    // the section's CTA in the body (not just the header corner).
    return (
      <div className="mt-2 text-muted-foreground">
        <p>The organisers haven't published any tasks yet.</p>
        {isAdmin ? (
          <LinkButton variant="outline" size="sm" className="mt-3" href={newTaskHref}>
            New task
          </LinkButton>
        ) : null}
      </div>
    );
  }

  const days = tasksByDay(tasks, pilotClasses);
  // The glyph column is reserved only when some task has a route to draw. A
  // task without one then keeps an empty frame, so the names still line up;
  // a comp with no routes at all (or a comp-api that predates the `route`
  // field) gets no column, which would otherwise be dead space on every row.
  const showGlyphs = tasks.some((task) => task.route);

  return (
    <div className="flex flex-col gap-5">
      {days.map((day) => (
        <NavList key={day.date} label={formatTaskDate(day.date)} labelAs="h3">
          {day.tasks.map((task) => (
            <NavRow
              key={task.task_id}
              to={taskPath(compId, compName, task.task_id, task.name)}
              label={task.name}
              icon={showGlyphs ? <TaskGlyph task={task} /> : undefined}
              description={taskRowFacts(task, pilotClasses)}
            />
          ))}
        </NavList>
      ))}
    </div>
  );
}

/**
 * The route, as the row's picture. Decorative: the row's link already names
 * the task, and at this size the shape is all the drawing can carry.
 */
function TaskGlyph({ task }: { task: TaskSummary }) {
  return (
    // `text-foreground`: the row's icon slot is muted, which suits an icon and
    // would grey out a drawing whose lines are already hairlines.
    <span className="flex h-11 w-14 items-center justify-center text-foreground">
      {task.route ? (
        <TaskDiagram task={task.route} size="xs" label={null} className="h-auto w-full" />
      ) : (
        <span className="size-full rounded-md border border-dashed" />
      )}
    </span>
  );
}

const taskBadgeClass =
  "ml-1.5 inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium";

/** The row's second line: the classes, anything the task's setup lacks, and who flew it. */
function taskRowFacts(task: TaskSummary, pilotClasses: string[]) {
  const summary = taskRowSummary(task, pilotClasses);
  if (!summary) return null;
  const { text, badges } = summary;
  return (
    <>
      {text}
      {badges.includes("cancelled") ? <CancelledBadge className={text ? "ml-1.5" : undefined} /> : null}
      {badges.includes("practice") ? <PracticeBadge className={text ? "ml-1.5" : undefined} /> : null}
      {badges.includes("no-sss") ? (
        <span
          className={cn(taskBadgeClass, "bg-warning/10 text-caution")}
          title="Scoring falls back — see Task warnings above"
        >
          No SSS
        </span>
      ) : null}
      {badges.includes("no-ess") ? (
        <span
          className={cn(taskBadgeClass, "bg-warning/10 text-caution")}
          title="Scoring falls back — see Task warnings above"
        >
          No ESS
        </span>
      ) : null}
      {badges.includes("goal-line") ? (
        <span
          className={cn(taskBadgeClass, "bg-primary/10 text-link")}
          title="This task ends at a goal line perpendicular to the final leg"
        >
          Goal line
        </span>
      ) : null}
    </>
  );
}
