/**
 * Where the gap came from: the start, the climbs and everything between the
 * climbs, adding up to the time behind exactly as printed.
 */
import { Card } from "@/react/rac/card";
import { GapBar, gapDomain } from "../charts/GapBar";
import { GapKey } from "./LegComparison";
import {
  behindWords,
  clock,
  lostWords,
  signedClock,
  type GapPart,
  type RaceComparison,
} from "./flight-comparison";

const LABELS: Record<GapPart["id"], string> = {
  start: "Crossing the start",
  climbs: "Time in climbs",
  between: "Time between climbs",
};

/** "1:50 against 0:11"; a crossing before the clock started is said so. */
function against(part: GapPart): string {
  const one = (s: number) => (s < 0 ? `${clock(s)} early` : clock(s));
  return `${one(part.mine)} against ${one(part.theirs)}`;
}

export function GapBreakdown({
  comparison,
  parts,
  theirName,
}: {
  comparison: RaceComparison;
  parts: GapPart[];
  theirName: string;
}) {
  const { behind, endsAt } = comparison;
  const domain = gapDomain(parts.map((p) => p.behind));
  // The largest part on the side the pilot ended up on.
  const sign = behind < 0 ? -1 : 1;
  const biggest = parts.reduce((a, b) => (b.lost * sign > a.lost * sign ? b : a));
  const row =
    "grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 text-sm @lg:grid-cols-[11.5rem_1fr_7rem]";
  const bar = "order-last col-span-2 @lg:order-none @lg:col-span-1";
  return (
    <Card data-chart="gap">
      <div>
        <h2 className="font-semibold">Where the gap came from</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {behind === 0
            ? `Level with ${theirName} at ${endsAt}.`
            : `Most of it: ${LABELS[biggest.id].toLowerCase()}, ${lostWords(biggest.lost)} ${biggest.lost < 0 ? "on" : "to"} ${theirName}.`}
        </p>
      </div>
      <div className="@container">
        <ul>
          {parts.map((part, i) => (
            <li key={part.id} className={row}>
              <span className="min-w-0">
                <span className="block font-medium">{LABELS[part.id]}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {against(part)}
                </span>
              </span>
              <GapBar
                domain={domain}
                before={i === 0 ? 0 : parts[i - 1].behind}
                after={part.behind}
                className={bar}
              />
              <span className="text-right">
                <span className="block font-medium tabular-nums">{signedClock(part.lost)}</span>
                <span className="block text-xs text-muted-foreground">
                  {part.lost === 0 ? "level" : part.lost > 0 ? "lost" : "gained"}
                </span>
              </span>
            </li>
          ))}
          <li className={`${row} border-t border-border`}>
            <span className="font-semibold">
              {behind < 0 ? "Ahead" : "Behind"} at {endsAt}
            </span>
            <GapBar domain={domain} before={0} after={behind} whole className={bar} />
            <span className="text-right font-semibold tabular-nums">
              {signedClock(behind)}
              <span className="sr-only"> {behindWords(behind)}</span>
            </span>
          </li>
        </ul>
        <GapKey />
        <p className="mt-1 text-xs text-muted-foreground">
          The clock starts at the gate, or at the start crossing on a task with no gates. Between
          climbs is all the time not spent in a climb: gliding, searching and turning points.
        </p>
      </div>
    </Card>
  );
}
