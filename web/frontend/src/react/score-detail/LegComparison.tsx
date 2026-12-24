/**
 * The race against the leader, leg by leg: two bars, then the running gap at
 * each turnpoint. The list is the control as well as the reading. Picking a
 * leg marks it on every chart that follows.
 */
import { ToggleButton, ToggleButtonGroup, type Key } from "react-aria-components";
import { Card } from "@/react/rac/card";
import { cn } from "@/react/lib/utils";
import { GapBar, gapDomain } from "../charts/GapBar";
import { LegBars } from "../charts/LegBars";
import { formatTimeInZone } from "../lib/time";
import {
  behindWords,
  clock,
  lostWords,
  signedClock,
  type ComparedLeg,
  type RaceComparison,
} from "./flight-comparison";

/** When each pilot's clock started, and why it can differ. */
export function clockSentence(
  cmp: RaceComparison,
  mineName: string,
  theirName: string,
  timezone: string | null,
): string {
  const at = (ms: number) => formatTimeInZone(ms, timezone ?? undefined);
  const { mine, theirs } = cmp;
  if (mine.gated && theirs.gated) {
    return mine.clockMs === theirs.clockMs
      ? `Both raced from the ${at(mine.clockMs)} start gate.`
      : `Different start gates: ${mineName} raced from ${at(mine.clockMs)}, ${theirName} from ${at(
          theirs.clockMs,
        )}. Each pilot's time runs from their own gate.`;
  }
  return `Each pilot's time runs from their own start: ${mineName} at ${at(
    mine.clockMs,
  )}, ${theirName} at ${at(theirs.clockMs)}.`;
}

/** What the picked leg cost, in a sentence. */
export function legSentence(leg: ComparedLeg): string {
  const change =
    leg.lost === 0 ? "level" : `${clock(leg.lost)} ${leg.lost > 0 ? "lost" : "gained"}`;
  return `Leg ${leg.number}, ${leg.from} to ${leg.to}: ${clock(leg.mine.seconds)} against ${clock(
    leg.theirs.seconds,
  )}, ${change}.`;
}

export function LegComparison({
  comparison,
  mineName,
  theirName,
  timezone,
  selected,
  onSelect,
}: {
  comparison: RaceComparison;
  mineName: string;
  theirName: string;
  timezone: string | null;
  selected: ComparedLeg;
  onSelect: (leg: number) => void;
}) {
  const { legs, behind, endsAt, finished } = comparison;
  const domain = gapDomain(legs.map((l) => l.behind));
  const waited = comparison.mine.gated && comparison.theirs.gated;
  return (
    <Card data-chart="legs">
      <div>
        <h2 className="font-semibold">Leg by leg against {theirName}</h2>
        <p className="mt-1 text-sm">
          <span className="font-medium">
            {behindWords(behind)} at {endsAt}
          </span>
          {finished ? "." : ", the last turnpoint both reached."}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {clockSentence(comparison, mineName, theirName, timezone)}
        </p>
      </div>

      <div>
        {/* Two lines held, so the bars do not move as the leg changes. */}
        <p className="mb-2 min-h-10 text-sm font-medium sm:min-h-5" data-leg-sentence>
          {legSentence(selected)}
        </p>
        <LegBars
          comparison={comparison}
          mineName={mineName}
          theirName={theirName}
          selected={selected.number}
          onSelect={onSelect}
        />
      </div>

      <div className="@container">
        <h3 className="text-sm font-medium">Time {behind < 0 ? "ahead or behind" : "behind"} at each turnpoint</h3>
        <ToggleButtonGroup
          aria-label="Leg to mark on the charts"
          orientation="vertical"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[String(selected.number)]}
          onSelectionChange={(keys: Set<Key>) => {
            const [next] = keys;
            if (next !== undefined) onSelect(Number(next));
          }}
          className="-mx-2 mt-1 flex flex-col gap-0.5"
        >
          {legs.map((leg, i) => (
            <ToggleButton
              key={leg.number}
              id={String(leg.number)}
              className={cn(
                "group grid cursor-default grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1 rounded-md px-2 py-2 text-left text-sm outline-none",
                "@lg:grid-cols-[auto_9rem_1fr_7rem]",
                "data-hovered:bg-muted/60 data-selected:bg-muted data-focus-visible:focus-ring",
              )}
            >
              <span
                className={cn(
                  "row-span-2 flex size-6 items-center justify-center self-start rounded-full border border-muted-foreground text-xs tabular-nums @lg:row-span-1 @lg:self-center",
                  "group-data-selected:border-primary group-data-selected:bg-primary group-data-selected:text-primary-foreground",
                )}
              >
                <span className="sr-only">Leg </span>
                {leg.number}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{leg.to}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {clock(leg.mine.seconds)} against {clock(leg.theirs.seconds)}
                </span>
              </span>
              <GapBar
                domain={domain}
                before={i === 0 ? 0 : legs[i - 1].behind}
                after={leg.behind}
                className="order-last col-span-2 col-start-2 @lg:order-none @lg:col-span-1 @lg:col-start-auto"
              />
              <span className="text-right">
                <span className="block font-medium tabular-nums">
                  {signedClock(leg.behind)}
                  <span className="sr-only"> {leg.behind < 0 ? "ahead" : "behind"}</span>
                </span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {lostWords(leg.lost)}
                </span>
              </span>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <GapKey />
        {waited ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Leg 1 runs from the gate, so it includes the time taken to cross the start.
          </p>
        ) : null}
      </div>
    </Card>
  );
}

/** What the marks in a {@link GapBar} column mean. */
export function GapKey() {
  const item = "inline-flex items-center gap-1.5";
  return (
    <div
      aria-hidden
      className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      <span className={item}>
        <span className="h-3 w-4 rounded-[2px] border border-primary bg-primary" />
        lost
      </span>
      <span className={item}>
        <span className="h-3 w-4 rounded-[2px] border border-primary" />
        gained
      </span>
      <span className={item}>
        <span className="h-1 w-4 bg-muted-foreground/60" />
        gap before
      </span>
    </div>
  );
}
