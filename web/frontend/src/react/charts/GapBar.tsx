/**
 * One step of a running gap, drawn along a line: where the gap stood, and
 * what this step did to it. A column of them, on one `domain`, is a
 * waterfall lying on its side, which is the way up that fits a phone.
 *
 * Right of the zero line is behind, left of it is ahead. Time lost is solid
 * and time gained is an outline, so neither needs its colour; the row the
 * bar sits in prints both in words, so the bar itself is `aria-hidden`.
 */
import { cn } from "@/react/lib/utils";

export type GapDomain = [number, number];

/** The span every bar of one column is drawn on: all the gaps, and zero. */
export function gapDomain(gaps: number[]): GapDomain {
  const lo = Math.min(0, ...gaps);
  const hi = Math.max(0, ...gaps);
  return lo === hi ? [0, 1] : [lo, hi];
}

export function GapBar({
  domain: [lo, hi],
  before,
  after,
  whole = false,
  className,
}: {
  domain: GapDomain;
  /** The gap before this step, and after it. Positive is behind. */
  before: number;
  after: number;
  /** The total: one solid bar from zero to `after`, in plain ink. */
  whole?: boolean;
  className?: string;
}) {
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const box = (a: number, b: number) => ({
    left: `${at(Math.min(a, b))}%`,
    width: `${Math.abs(at(a) - at(b))}%`,
  });
  // The part of the gap this step left alone: none when it crossed zero.
  const kept = before * after > 0 ? (Math.abs(before) < Math.abs(after) ? before : after) : 0;
  return (
    <div aria-hidden className={cn("relative h-3 w-full", className)}>
      {whole ? (
        <div className="absolute inset-y-0 rounded-[2px] bg-foreground" style={box(0, after)} />
      ) : (
        <>
          {kept !== 0 ? (
            <div
              className="absolute inset-y-1 bg-muted-foreground/60"
              style={box(0, kept)}
            />
          ) : null}
          {after !== before ? (
            <div
              className={cn(
                "absolute inset-y-0 min-w-0.5 rounded-[2px] border border-primary",
                after > before && "bg-primary",
              )}
              style={box(before, after)}
            />
          ) : null}
        </>
      )}
      <div
        className="absolute -inset-y-0.5 w-px bg-muted-foreground"
        style={{ left: `${at(0)}%` }}
      />
    </div>
  );
}
