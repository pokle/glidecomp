import { countOf, formatTaskDate } from "@/react/lib/format";

/**
 * What Task settings says under the date when the organiser picks another day
 * for a task that has tracks, or null when there is nothing to say.
 *
 * The change is allowed: a mistyped date has to be correctable, and the old
 * date puts the scores back. But a track is scored only on the day it was
 * flown (`judgeTrackDay()` in the engine), so moving a task along a day at a
 * time sets the earlier days' tracks to 0. The message names the day and the
 * way to get what that organiser wanted. It does not say how many tracks will
 * score 0: the page knows how many there are, not when each was flown.
 */
export function taskDateMessage(
  task: { task_date: string; track_count: number },
  newDate: string
): string | null {
  if (!newDate || newDate === task.task_date || task.track_count === 0) return null;
  const day = formatTaskDate(newDate);
  const effect =
    task.track_count === 1
      ? `Unless it was flown on ${day}, it will score 0.`
      : `Any not flown on ${day} will score 0.`;
  return (
    `This task has ${countOf(task.track_count, "track")} on file. ${effect} ` +
    "To set up another day, use Clone task in the task page’s ⋯ menu instead."
  );
}
