import { countOf } from "@/react/lib/format";

/**
 * What "Delete this task?" says. Its tracks go with it, so it says how many,
 * and names the setting that keeps them (comp/CancelledTask.tsx) unless it is
 * already on.
 */
export function deleteTaskMessage(task: { track_count: number; cancelled?: boolean }): string {
  if (task.track_count === 0) return "This cannot be undone.";
  const one = task.track_count === 1;
  return (
    `Its ${countOf(task.track_count, "track")} will be deleted too. This cannot be undone.` +
    (task.cancelled ? "" : ` To keep the ${one ? "track" : "tracks"}, turn on Cancelled instead.`)
  );
}
