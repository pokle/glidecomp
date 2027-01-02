/**
 * The words and the choices for taking a track off a task, from the
 * organiser's page for one pilot on one task (pages/TaskPilotPage.tsx):
 * moving it to another day (pages/TaskPilotMovePage.tsx) and removing it
 * (issue #1047).
 *
 * DOM-free, so the rules are unit-tested (track-filing.test.ts). Whether a
 * track may sit on a day is the server's ruling and nobody else's
 * (competition-api src/track-day.ts): the page offers the tasks, and shows
 * the refusal under them.
 */
import { formatTaskDate } from "../lib/format";
import { CANCELLED_LABEL } from "./cancelled-words";
import { PRACTICE_LABEL, PRACTICE_NOT_COUNTED } from "./practice-words";
import { penaltyEffect, penaltyKind, type PenaltyAmounts } from "./ruling-strings";
import type { TaskSummary } from "./types";

export const FILING_STRINGS = {
  // ── The pilot's page ──────────────────────────────────────────────────────
  move: "Move to another day",
  moveLine: "For a track filed on the wrong task",
  remove: "Remove track",
  removeLine: "For a track uploaded to the wrong pilot. The file is deleted.",
  removeTitle: (name: string) => `Remove ${name}'s track?`,
  removeConfirm: "Remove",
  removing: (name: string) => `Removing ${name}'s track`,
  removed: (name: string) => `Track removed for ${name}`,

  // ── The page that moves it ────────────────────────────────────────────────
  moveIntro:
    "A track can only be filed on the day it was flown. If this task's date is wrong, " +
    "correct the date in Task settings instead.",
  taskLabel: "Move the track to",
  moved: (name: string, task: string) => `${name}'s track moved to ${task}`,
  unsaved: (name: string) => `${name}'s track has not been moved.`,
  noOtherTask: (pilotClass: string) =>
    `There is no other task for the ${pilotClass} class. If this task's date is wrong, ` +
    "correct the date in Task settings.",
  closed: "This competition is closed, so its tracks no longer change.",
} as const;

/**
 * The tasks a pilot's track can be offered to: every other task that their
 * class flies. On a task of another class it would be on file where no list
 * shows it. A cancelled task and a practice day are offered like any other,
 * because a track belongs on the day it was flown whether or not it counts.
 */
export function moveTargets<T extends Pick<TaskSummary, "task_id" | "pilot_classes">>(
  tasks: readonly T[],
  fromTaskId: string,
  pilotClass: string
): T[] {
  return tasks.filter((t) => t.task_id !== fromTaskId && t.pilot_classes.includes(pilotClass));
}

/** A task's line in the list: its day, and what it means for the track's score. */
export function moveTargetLine(
  task: Pick<TaskSummary, "task_date" | "has_xctsk" | "cancelled" | "practice">
): string {
  const day = formatTaskDate(task.task_date);
  if (task.cancelled) return `${day}. ${CANCELLED_LABEL}: the track is kept and not scored.`;
  const notes = [
    task.practice ? `${PRACTICE_LABEL}. ${PRACTICE_NOT_COUNTED}` : null,
    task.has_xctsk ? null : "No route yet, so nothing is scored.",
  ].filter((n) => n !== null);
  return notes.length ? `${day}. ${notes.join(" ")}` : day;
}

/** What goes with the track when it moves, and what does not. */
export function moveEffect(
  track: PenaltyAmounts & { quality_override?: boolean },
  isOpenDistance: boolean
): string {
  const penalty = penaltyWords(track, isOpenDistance);
  return [
    "On that day the pilot becomes Landed, and a manual flight there stops counting.",
    penalty ? `The track takes its ${penalty} with it.` : null,
    track.quality_override
      ? "An organiser's ruling to score this track despite a failed check does not move with it."
      : null,
  ]
    .filter((s) => s !== null)
    .join(" ");
}

/**
 * What "Remove Jane Smith's track?" says: everything that is deleted with the
 * file. The server deletes the row, which holds the penalty, and the earlier
 * tracks it replaced (they cascade), so none of it can be put back.
 */
export function removeTrackMessage(
  track: PenaltyAmounts & { earlier: number },
  isOpenDistance: boolean
): string {
  const penalty = penaltyWords(track, isOpenDistance);
  const gone = [
    penalty ? `their ${penalty}` : null,
    track.earlier > 0 ? `the ${track.earlier === 1 ? "earlier track" : `${track.earlier} earlier tracks`} it replaced` : null,
  ].filter((s) => s !== null);
  return (
    `The file is deleted${gone.length ? `, with ${gone.join(" and ")}` : ""}. ` +
    "This cannot be undone. If it is another pilot's flight, upload it for them first."
  );
}

/** "penalty (10 points off)", "bonus (20 points added)", or null for none. */
function penaltyWords(v: PenaltyAmounts, isOpenDistance: boolean): string | null {
  const kind = penaltyKind(v);
  if (!kind) return null;
  return `${kind === "mixed" ? "penalty and bonus" : kind} (${penaltyEffect(v, isOpenDistance)})`;
}
