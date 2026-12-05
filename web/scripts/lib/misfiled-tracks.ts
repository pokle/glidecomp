/**
 * Which of a competition's tracks are on the wrong task. Pure: the script
 * `find-misfiled-tracks.ts` does the reading, and this decides.
 *
 * Two signals, the same two the server refuses an upload on
 * (competition-api `track-day.ts`): the track was not flown on its task's
 * day, and one file is on file for more than one task.
 */

export interface FiledTrack {
  taskId: string;
  taskName: string;
  /** The task's day, "YYYY-MM-DD". */
  taskDay: string;
  compPilotId: string;
  pilotName: string;
  /** SHA-256 of the IGC text; null when the file could not be read. */
  sha256: string | null;
  /** What the engine's `judgeTrackDay` said of this track on this task. */
  day:
    | { kind: "ok" }
    | { kind: "wrong-day" | "no-date"; flightDay: string | null }
    | { kind: "unread"; reason: string };
}

export interface Misfiled {
  track: FiledTrack;
  reasons: string[];
  /** The task of the day the track was flown, when the competition has
   * exactly one. */
  belongsOn: { taskId: string; taskName: string } | null;
  /** True when that task already holds a track for this pilot. */
  belongsOnOccupied: boolean;
}

export function findMisfiled(
  tracks: readonly FiledTrack[],
  /** Every task of the competition, with or without tracks. */
  tasks: readonly { taskId: string; taskName: string; taskDay: string }[]
): Misfiled[] {
  const out: Misfiled[] = [];
  for (const track of tracks) {
    const reasons: string[] = [];
    let flightDay: string | null = null;

    if (track.day.kind === "wrong-day") {
      flightDay = track.day.flightDay;
      reasons.push(`Flown on ${flightDay}; the task's day is ${track.taskDay}.`);
    } else if (track.day.kind === "no-date") {
      reasons.push("The file does not say which day it was flown.");
    }

    // The same file on another task. Only the copies on the WRONG day are
    // misfiled; the one on its own day is where the flight belongs.
    const copies = track.sha256
      ? tracks.filter((t) => t !== track && t.sha256 === track.sha256 && t.taskId !== track.taskId)
      : [];
    if (copies.length > 0 && track.day.kind !== "ok") {
      reasons.push(`The same file is also on ${copies.map((c) => c.taskName).join(", ")}.`);
    } else if (copies.length > 0 && copies.every((c) => c.day.kind === "ok")) {
      // Two tasks on one day (two classes) both holding one flight.
      reasons.push(
        `The same file is also on ${copies.map((c) => c.taskName).join(", ")}: one flight is one task's.`
      );
    }
    if (reasons.length === 0) continue;

    const sameDay = flightDay ? tasks.filter((t) => t.taskDay === flightDay) : [];
    const target = sameDay.length === 1 ? sameDay[0] : null;
    out.push({
      track,
      reasons,
      belongsOn: target ? { taskId: target.taskId, taskName: target.taskName } : null,
      belongsOnOccupied: target
        ? tracks.some((t) => t.taskId === target.taskId && t.compPilotId === track.compPilotId)
        : false,
    });
  }
  return out;
}
