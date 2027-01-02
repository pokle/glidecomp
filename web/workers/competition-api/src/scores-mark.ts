/**
 * The mark an organiser puts on a task's scores: provisional, with the time
 * complaints close if there is one, or official (`task.scores_mark`,
 * migration 0053, pokle/glidecomp#1052). See docs/scores-mark.md.
 *
 * The scores stay live. A late track, a penalty or a new scoring engine still
 * moves them after they were made official, and the page then says so. How
 * that is known: making them official stores a digest of each class's places
 * and points, and a read compares it with the scores it is about to serve
 * (`scoresMarkWire`). So the question is never "did something happen?" but "are
 * these the scores that were made official?". It has one answer whatever moved
 * them, a rescore that moved nothing does not raise it, and a change that is
 * undone takes it away again. Nothing is computed on a read: the digest is of
 * the stored body the read is serving.
 *
 * The mark is not a scoring input. A change is audited and bumps nothing.
 */
import { zoneOffsetMs } from "@glidecomp/engine";
import type { z } from "zod";
import { shortHash, type ClassScore } from "./scoring";
import { formatCalendarDay } from "./track-day";
import type { scoresMarkSchema } from "./validators";

/** `task.scores_mark`, as stored. */
interface StoredScoresMark {
  status: "provisional" | "official";
  marked_at: string;
  complaints_close_at: string | null;
  /** Pilot class to digest. Set when the status is official. */
  digests?: Record<string, string>;
}

/** The mark as the task and its scores carry it. */
export interface ScoresMarkWire {
  status: "provisional" | "official";
  marked_at: string;
  complaints_close_at: string | null;
}

/** As the scores carry it: with what has moved since they were made official. */
export interface ScoresMarkOnScoresWire extends ScoresMarkWire {
  /** The classes whose places or points are not what was made official. */
  changed_classes: string[];
}

type MarkedClass = Pick<ClassScore, "pilot_class"> & {
  pilots: ReadonlyArray<Pick<ClassScore["pilots"][number], "comp_pilot_id" | "rank" | "total_score">>;
};

function parseMark(raw: string | null): StoredScoresMark | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredScoresMark;
  } catch (err) {
    console.error("unreadable task.scores_mark", err);
    return null;
  }
}

/**
 * Each class's digest: who is on the list, in which place, with how many
 * points. The points are to one decimal place, as they are published (S7F
 * §15), so a new engine that differs in the twelfth decimal has moved nothing.
 * A corrected name moves nothing either. A class with nobody in it has no
 * scores to change, so it has no digest.
 */
async function classDigests(classes: readonly MarkedClass[]): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const cls of classes) {
    if (cls.pilots.length === 0) continue;
    const lines = cls.pilots.map((p) => `${p.comp_pilot_id} ${p.rank} ${p.total_score.toFixed(1)}`);
    // By pilot: the order of two who share a place says nothing.
    digests[cls.pilot_class] = await shortHash(lines.sort().join("\n"));
  }
  return digests;
}

/** The mark as the task's own routes send it. */
export function taskMarkWire(raw: string | null): ScoresMarkWire | null {
  const mark = parseMark(raw);
  return (
    mark && {
      status: mark.status,
      marked_at: mark.marked_at,
      complaints_close_at: mark.complaints_close_at,
    }
  );
}

/** The mark to send with these scores, or null for a task with none. */
export async function scoresMarkWire(
  raw: string | null,
  classes: readonly MarkedClass[]
): Promise<ScoresMarkOnScoresWire | null> {
  const wire = taskMarkWire(raw);
  if (!wire) return null;
  const was = parseMark(raw)?.digests;
  return { ...wire, changed_classes: was ? changedClasses(was, await classDigests(classes)) : [] };
}

function changedClasses(was: Record<string, string>, now: Record<string, string>): string[] {
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((cls) => was[cls] !== now[cls]);
}

/** What a request to change the mark comes to. */
export type ScoresMarkChange =
  | { kind: "none" }
  | { kind: "write"; stored: string | null; audit: string }
  | { kind: "refused"; status: 400 | 409; error: string; rescoring?: true };

/**
 * Decide a change to the mark, without writing it. `scored` says what the task
 * is once the rest of the same save is in. `scores` is asked for only when the
 * scores are to be made official: the stored ones, or null while they are
 * being worked out again.
 */
export async function planScoresMark(
  requested: z.infer<typeof scoresMarkSchema>,
  raw: string | null,
  {
    timezone,
    unscored,
    movesScores,
    scores,
    now = new Date(),
  }: {
    timezone: string | null;
    /** The task has no scores to mark: it has no route, or was cancelled. */
    unscored: "no-route" | "cancelled" | null;
    /** The same save changes a scoring input. */
    movesScores: boolean;
    scores: () => Promise<readonly MarkedClass[] | null>;
    now?: Date;
  }
): Promise<ScoresMarkChange> {
  const current = parseMark(raw);
  if (requested === null) {
    if (!current) return { kind: "none" };
    return { kind: "write", stored: null, audit: `Took the ${current.status} mark off the scores` };
  }

  const sameStatus = current?.status === requested.status;
  const closes =
    requested.status === "provisional" && requested.complaints_close_at
      ? new Date(requested.complaints_close_at).toISOString()
      : null;
  if (sameStatus) {
    const unchanged =
      requested.status === "provisional" ? current.complaints_close_at === closes : !requested.again;
    if (unchanged) return { kind: "none" };
  }

  if (unscored) {
    return {
      kind: "refused",
      status: 400,
      error:
        unscored === "cancelled"
          ? "A cancelled task has no scores to mark"
          : "This task has no route, so it has no scores to mark",
    };
  }

  if (requested.status === "provisional") {
    const when = closes ? zonedMinute(closes, timezone) : null;
    return {
      kind: "write",
      stored: JSON.stringify({
        status: "provisional",
        // A new deadline is not a new issue of the scores.
        marked_at: sameStatus ? current.marked_at : now.toISOString(),
        complaints_close_at: closes,
      } satisfies StoredScoresMark),
      audit: sameStatus
        ? describeDeadline(current.complaints_close_at, when, timezone)
        : (current ? "Made the official scores provisional again" : "Marked the scores provisional") +
          (when ? ` — complaints close ${when}` : " — no time set for complaints to close"),
    };
  }

  if (movesScores) {
    return {
      kind: "refused",
      status: 409,
      error: "These changes will move the scores. Save them first, then make the scores official",
    };
  }
  const classes = await scores();
  if (!classes) {
    return {
      kind: "refused",
      status: 409,
      error: "The scores are being worked out again. Check them, then make them official",
      rescoring: true,
    };
  }
  const digests = await classDigests(classes);
  if (sameStatus && changedClasses(current.digests ?? {}, digests).length === 0) return { kind: "none" };
  return {
    kind: "write",
    stored: JSON.stringify({
      status: "official",
      marked_at: now.toISOString(),
      complaints_close_at: null,
      digests,
    } satisfies StoredScoresMark),
    audit: sameStatus
      ? "Made the scores official again, as they are now — they had changed since they were made official"
      : current
        ? "Made the scores official — they were provisional"
        : "Made the scores official",
  };
}

function describeDeadline(was: string | null, now: string | null, timezone: string | null): string {
  if (!was) return `Set the time complaints about the scores close to ${now}`;
  const before = zonedMinute(was, timezone);
  return now
    ? `Changed the time complaints about the scores close from ${before} to ${now}`
    : `Removed the time complaints about the scores close — it was ${before}`;
}

/**
 * "Mon 30 Nov 2026, 18:00 (Australia/Melbourne)": an instant on the
 * competition's clock, for the activity log. In UTC where the competition has
 * no zone, or one this runtime does not know.
 */
function zonedMinute(iso: string, timezone: string | null): string {
  const ms = Date.parse(iso);
  let offset = 0;
  let zone = "UTC";
  if (timezone) {
    try {
      offset = zoneOffsetMs(ms, timezone);
      zone = timezone;
    } catch {
      // Left in UTC, and it says so.
    }
  }
  const local = new Date(ms + offset).toISOString();
  return `${formatCalendarDay(local)}, ${local.slice(11, 16)} (${zone})`;
}
