/**
 * The map time scrubber and the fix lookup that drives it.
 *
 * Split out of PilotScoreDetail, which had grown past 1,400 lines with every
 * one of its sub-components inlined below the page itself.
 */
import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import type { IGCFix } from "@glidecomp/engine";
import { Button } from "@/react/rac/button";
import { cn } from "@/react/lib/utils";
import { nearestFixIndexByTime } from "../../analysis/map-geometry";
import { formatTimeInZone } from "../lib/time";

export { nearestFixIndexByTime };

/**
 * Map time scrubber: drag to draw the track only up to a moment — when a
 * pilot crosses the same cylinder repeatedly, the clipped track is what
 * makes the sequence readable. At the right end the scrub clears and the
 * whole flight shows again, as it does from the button beside it, which is
 * there whenever the map shows less than the whole flight.
 *
 * A native range input (not a kit slider) on purpose: it lets us set
 * aria-valuetext to the wall-clock flight time, where the RAC/shadcn
 * sliders would announce a meaningless fix index.
 */
export function TrackScrubber({
  fixes,
  scrubIndex,
  timezone,
  onScrub,
  leg = null,
  onWhole,
}: {
  fixes: IGCFix[];
  scrubIndex: number | null;
  timezone: string | null;
  onScrub: (index: number | null) => void;
  /** The number of the leg the map brings out instead of a moment. */
  leg?: number | null;
  onWhole: () => void;
}) {
  const max = fixes.length - 1;
  const value = Math.min(scrubIndex ?? max, max);
  const time = formatTimeInZone(fixes[value].time, timezone ?? undefined);
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={value}
        aria-label="Flight time"
        aria-valuetext={time}
        onChange={(e) => {
          const v = Number(e.currentTarget.value);
          onScrub(v >= max ? null : v);
        }}
        // 44px tall under a finger: a range input cannot carry the
        // `touch-target` pseudo-element, so the input itself grows. The track
        // is drawn in its middle, so nothing looks different.
        className="h-6 min-w-0 flex-1 accent-primary pointer-coarse:h-11"
      />
      {/* Its room is always held: the slider must not change length under the
          finger that is on it. */}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Show the whole flight"
        onPress={onWhole}
        className={cn(
          "size-6 shrink-0 text-muted-foreground touch-target",
          leg === null && scrubIndex === null && "invisible"
        )}
      >
        <XIcon aria-hidden className="size-4" />
      </Button>
      <span className="w-22 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {leg !== null
          ? scrubIndex === null
            ? `Leg ${leg}`
            : time
          : scrubIndex === null
            ? "Whole flight"
            : `Until ${time}`}
      </span>
    </div>
  );
}

/** In the slider's place, and as tall, where there is no track to move
 * along: why not. */
export function TrackNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3 text-xs text-muted-foreground pointer-coarse:min-h-11">
      <p role="status">{children}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onPress={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
