import type { XCTask } from "@glidecomp/engine";
import { goalSummary, startConfigSummary } from "./route";

/**
 * Compact start/goal summary, above the turnpoint list on the task page and
 * under the code on its QR page — the XCTrack "FLY tab" header: the
 * speed-section start on the left, the goal on the right, both scannable
 * rather than buried in a sentence. Rendered deterministically
 * (comp-local when a zone is set, UTC otherwise) so the SSR markup matches.
 */
export function TaskSummary({
  xctsk,
  taskDate,
  timezone,
}: {
  xctsk: XCTask;
  taskDate: string;
  timezone: string | null;
}) {
  const goal = xctsk.goal;
  if (!xctsk.sss && !goal) return null;

  return (
    <dl className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(15rem,100%),1fr))] gap-x-6 gap-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      {xctsk.sss ? (
        <div>
          <dt className="text-xs text-muted-foreground">Start of speed section</dt>
          <dd className="font-medium">
            {startConfigSummary(xctsk.sss, { timeZone: timezone, taskDate })}
          </dd>
        </div>
      ) : null}
      {goal ? (
        <div>
          <dt className="text-xs text-muted-foreground">Goal</dt>
          <dd className="font-medium">
            {goalSummary(goal, { timeZone: timezone, taskDate })}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
