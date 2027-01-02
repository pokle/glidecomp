/** The mark on a task's scores as Task settings edits it (ScoresMarkField.tsx),
 * and what a save sends for it. Pure, so it is tested without rendering. */
import { utcISOToZonedDateTimeLocal, zonedDateTimeLocalToUtcISO } from "@/react/lib/time";
import type { ScoresMarkData } from "../types";

export interface ScoresMarkDraft {
  status: "none" | ScoresMarkData["status"];
  /** When complaints close, on the competition's clock. No time is no deadline. */
  closeDate: string;
  closeTime: string;
  /** Make official scores that have changed official again, as they are now. */
  again: boolean;
}

/** The deadline's day starts as the task's: most close the same evening. */
export function markDraft(
  mark: ScoresMarkData | null | undefined,
  taskDate: string,
  timezone: string | null
): ScoresMarkDraft {
  const local = mark?.complaints_close_at
    ? utcISOToZonedDateTimeLocal(mark.complaints_close_at, timezone)
    : null;
  return {
    status: mark?.status ?? "none",
    closeDate: local?.slice(0, 10) ?? taskDate,
    closeTime: local?.slice(11, 16) ?? "",
    again: false,
  };
}

/** The deadline as a UTC instant, or null for none or one that is not valid. */
export function deadlineOf(draft: ScoresMarkDraft, timezone: string | null): string | null {
  if (draft.status !== "provisional" || !draft.closeTime || !draft.closeDate) return null;
  return zonedDateTimeLocalToUtcISO(`${draft.closeDate}T${draft.closeTime}`, timezone);
}

export function markDirty(draft: ScoresMarkDraft, saved: ScoresMarkDraft): boolean {
  if (draft.status !== saved.status) return true;
  if (draft.status === "official") return draft.again;
  if (draft.status === "none") return false;
  // The day means nothing without a time.
  return (
    draft.closeTime !== saved.closeTime ||
    (draft.closeTime !== "" && draft.closeDate !== saved.closeDate)
  );
}

/** What to send: only a mark that was changed, so a save of the task's name
 * never puts back a mark that another organiser has just taken off. */
export function markPayload(draft: ScoresMarkDraft, saved: ScoresMarkDraft, timezone: string | null) {
  if (!markDirty(draft, saved)) return {};
  switch (draft.status) {
    case "none":
      return { scores_mark: null };
    case "official":
      return { scores_mark: { status: "official" as const, again: draft.again } };
    case "provisional":
      return {
        scores_mark: {
          status: "provisional" as const,
          complaints_close_at: deadlineOf(draft, timezone),
        },
      };
  }
}
