/**
 * A practice day: a task that is scored like any other and never counts
 * towards its competition (`task.practice`, migration 0050). What does not
 * count is decided once, on the server (countedTasksStatement() in
 * competition-api's score-store.ts), so nothing here filters a total. This is
 * the badge, the switch and the words, one place for every screen that says
 * a task is one.
 */
import { Badge } from "@/react/rac/badge";
import { SwitchField } from "@/react/rac/switch";
import { PRACTICE_LABEL, PRACTICE_NOT_COUNTED } from "./practice-words";

export function PracticeBadge({ className }: { className?: string }) {
  return (
    <Badge variant="secondary" className={className}>
      {PRACTICE_LABEL}
    </Badge>
  );
}

/** The badge and the sentence, where a page shows a practice day's points. */
export function PracticeNote({
  children = PRACTICE_NOT_COUNTED,
  className,
}: {
  children?: string;
  className?: string;
}) {
  return (
    <p className={`flex flex-wrap items-center gap-2 text-sm ${className ?? ""}`}>
      <PracticeBadge />
      <span className="text-muted-foreground">{children}</span>
    </p>
  );
}

/** The setting, on the page that makes a task and on the one that changes it. */
export function PracticeSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SwitchField
      name="practice"
      checked={checked}
      onChange={onChange}
      label={PRACTICE_LABEL}
      hint="Scored like any task, but the points do not count towards the competition. With no route it is not scored, and pilots can still submit tracks."
    />
  );
}
