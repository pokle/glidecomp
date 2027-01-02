/**
 * "Scores status" in Task settings: no mark, provisional with the time
 * complaints close, or official. What the mark is, and what moves it, is in
 * docs/scores-mark.md.
 */
import { useId } from "react";
import { ChoiceList } from "@/react/rac/choice-list";
import { DatePicker, TimePicker } from "@/react/rac/date-picker";
import { Description, Label } from "@/react/rac/field";
import { SwitchField, SwitchList } from "@/react/rac/switch";
import { zoneLabel } from "@/react/lib/time";
import { MARK_LABEL } from "../scores-mark-words";
import { deadlineOf, type ScoresMarkDraft } from "./scores-mark-form";

export function ScoresMarkField({
  draft,
  onChange,
  timezone,
  changed,
}: {
  draft: ScoresMarkDraft;
  onChange: (draft: ScoresMarkDraft) => void;
  timezone: string | null;
  /** Said when the scores have changed since they were made official. */
  changed: string | null;
}) {
  const dateId = useId();
  const timeId = useId();
  const set = (part: Partial<ScoresMarkDraft>) => onChange({ ...draft, ...part });
  const deadline = deadlineOf(draft, timezone);

  return (
    <div className="flex flex-col gap-4">
      <ChoiceList
        label="Scores status"
        name="scores_mark"
        value={draft.status}
        onChange={(status) => set({ status: status as ScoresMarkDraft["status"], again: false })}
        options={[
          { value: "none", label: "No mark", description: "Nothing is shown above the scores." },
          {
            value: "provisional",
            label: MARK_LABEL.provisional,
            description: "Pilots can still complain about them.",
          },
          {
            value: "official",
            label: MARK_LABEL.official,
            description:
              "This does not lock the scores. If a track, a penalty or GlideComp's scoring changes them later, the page says they have changed.",
          },
        ]}
      />

      {draft.status === "provisional" ? (
        <div className="flex flex-col gap-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label id={dateId}>Complaints close on</Label>
              <DatePicker
                name="complaints_close_date"
                aria-labelledby={dateId}
                value={draft.closeDate}
                onChange={(closeDate) => set({ closeDate })}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label id={timeId}>
                At ({zoneLabel(new Date(deadline ?? `${draft.closeDate || "2026-01-01"}T12:00:00Z`), timezone ?? "UTC")})
              </Label>
              <TimePicker
                clearable
                name="complaints_close_time"
                aria-labelledby={timeId}
                value={draft.closeTime}
                onChange={(closeTime) => set({ closeTime })}
              />
            </div>
          </div>
          <Description>Leave the time empty if none is set.</Description>
          {/* Always mounted, so a screen reader hears the message arrive. */}
          <div role="status">
            {deadline && Date.parse(deadline) < Date.now() ? (
              <p className="text-sm text-caution">⚠ That time has passed.</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {draft.status === "official" && changed ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-caution">⚠ {changed}</p>
          <SwitchList>
            <SwitchField
              checked={draft.again}
              onChange={(again) => set({ again })}
              label="Make the scores official as they are now"
              hint="They are issued again when you save, and the page no longer says that they have changed."
            />
          </SwitchList>
        </div>
      ) : null}
    </div>
  );
}
