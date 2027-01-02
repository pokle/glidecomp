/**
 * A task's scores are provisional or official: the organiser's mark
 * (`task.scores_mark`, migration 0053, docs/scores-mark.md), above the scores
 * wherever one task's are shown. The scores stay live, so an official mark also
 * says when they have moved since. The server works that out
 * (competition-api's scores-mark.ts). A task with no mark shows nothing.
 *
 * Server-rendered: the times go through `Timestamp`, and nothing here asks what
 * the time is now.
 */
import { Badge } from "@/react/rac/badge";
import { Timestamp } from "../components/Timestamp";
import { changedSinceOfficial, COMPLAINTS_CLOSE, ISSUED, MARK_LABEL } from "./scores-mark-words";
import type { TaskScoreData } from "./types";

export function ScoresMarkNote({
  score,
  timezone,
  className,
}: {
  score: TaskScoreData;
  /** Comp-local IANA zone. */
  timezone: string | null;
  className?: string;
}) {
  const mark = score.scores_mark;
  if (!mark) return null;
  const changed = changedSinceOfficial(
    mark.changed_classes,
    score.class_scores.map((c) => c.pilot_class)
  );
  return (
    <div className={`text-sm ${className ?? ""}`}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant={mark.status === "official" ? "default" : "secondary"}>
          {MARK_LABEL[mark.status]}
        </Badge>
        <span className="text-muted-foreground">
          {ISSUED} <Timestamp value={mark.marked_at} compTimezone={timezone} />
        </span>
        {mark.complaints_close_at ? (
          <span>
            {COMPLAINTS_CLOSE} <Timestamp value={mark.complaints_close_at} compTimezone={timezone} />
          </span>
        ) : null}
      </p>
      {changed ? (
        <p className="mt-1 text-caution">⚠ {changed} These are the scores as they are now.</p>
      ) : null}
    </div>
  );
}
