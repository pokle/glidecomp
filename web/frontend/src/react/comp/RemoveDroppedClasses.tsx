/**
 * "Remove floater from 6 tasks" — the button under the task list's warning
 * that a task scores a class the competition no longer has.
 *
 * It is on the page, not under ⋯, because its place says what it acts on: it
 * sits under the lines that name the tasks (docs/interaction-guide.md 5.4;
 * owner's decision, 5 December 2026). It asks first, then sends the
 * competition's classes as they stand: a save that states the class list is
 * what brings the tasks in line with it (competition-api task-classes.ts),
 * so this is the Pilot classes settings' own save with nothing changed.
 *
 * Organisers only, and never server-rendered: the caller mounts it after the
 * admin check.
 */
import { api } from "../../comp/api";
import { Button } from "@/react/rac/button";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { useConfirm } from "@/react/lib/confirm";
import {
  removalLabel,
  removalMessage,
  type ClassRemoval,
} from "./dropped-classes";

export function RemoveDroppedClasses({
  compId,
  compClasses,
  removal,
  onRemoved,
}: {
  compId: string;
  /** The competition's classes as they stand: what the tasks are brought in line with. */
  compClasses: string[];
  removal: ClassRemoval;
  /** Reloads the competition. Awaited, so the button is busy until the list is right. */
  onRemoved: () => Promise<void>;
}) {
  const confirm = useConfirm();
  const action = useAction();
  const label = removalLabel(removal);

  async function remove() {
    const confirmed = await confirm({
      title: `${label}?`,
      message: removalMessage(removal),
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!confirmed) return;
    await action.run(
      async () => {
        const res = await api.api.comp[":comp_id"].$patch({
          param: { comp_id: compId },
          json: { pilot_classes: compClasses },
        });
        if (res.ok) await onRemoved();
        return res;
      },
      { fallback: "Could not remove the class from the tasks." }
    );
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      <ActionErrorBanner action={action} />
      <div>
        <Button
          variant="outline"
          isPending={action.pending}
          onPress={() => void remove()}
        >
          {label}
        </Button>
      </div>
    </div>
  );
}
