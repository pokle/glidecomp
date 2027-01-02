/**
 * A cancelled task: the day was called off after the task was set
 * (`task.cancelled`, migration 0052). It stays in the list with its route and
 * its tracks, scores nobody, and counts for nothing. The server decides that
 * (countedTasksStatement() in competition-api's score-store.ts). This is the
 * badge and the switch, one place for every screen that says a task is one.
 */
import { Badge } from "@/react/rac/badge";
import { SwitchField } from "@/react/rac/switch";
import { CANCELLED_LABEL, CANCELLED_NOT_COUNTED } from "./cancelled-words";

export function CancelledBadge({ className }: { className?: string }) {
  return (
    <Badge variant="destructive" className={className}>
      {CANCELLED_LABEL}
    </Badge>
  );
}

/** The badge and the sentence, at the top of the task's page. */
export function CancelledNote({ className }: { className?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-2 text-sm ${className ?? ""}`}>
      <CancelledBadge />
      <span className="text-muted-foreground">{CANCELLED_NOT_COUNTED}</span>
    </p>
  );
}

/** The setting, in Task settings. */
export function CancelledSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SwitchField
      name="cancelled"
      checked={checked}
      onChange={onChange}
      label={CANCELLED_LABEL}
      hint="For a day that was called off. Nobody is scored, and the task does not count towards the competition. Its tracks are kept, and turning this off scores them again."
    />
  );
}
