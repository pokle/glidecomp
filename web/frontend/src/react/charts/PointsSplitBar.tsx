/**
 * What a pilot earned for each part of the score, and what they lost, as one
 * bar. The rows under it carry the figures, and each leads to the section
 * below that works that part out.
 *
 * The first thing under the headline, so it is in the server's HTML: plain
 * elements, sized by the published points, with nothing to measure.
 *
 * Earned is solid and lost is an outline, so the two are told apart without
 * colour. One accent, as on every report card chart (docs/rules.md): the
 * parts are told apart by their order, their gap and their names.
 */
import type { MouseEvent } from "react";
import { cn } from "@/react/lib/utils";
import { fmtPoints, type PointsSplit } from "../score-detail/points-split";

/**
 * Go to a section of this page. The link's own `#` would do it with no
 * script, and does in the server's HTML; but the router takes a new hash for
 * Back, and its scroll restoration then holds the page where it was
 * (lib/scroll-restoration.ts). Focus goes along, so Tab carries on from there.
 */
function goToSection(e: MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const target = document.getElementById(e.currentTarget.hash.slice(1));
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView();
  target.focus({ preventScroll: true });
}

/** A segment narrower than this share of the bar cannot hold its name. */
const NAME_SHARE = 0.22;

export function PointsSplitBar({
  split,
  sectionHref,
}: {
  split: PointsSplit;
  /** Where on the page a part is worked out; null when it has no section. */
  sectionHref: (part: string) => string | null;
}) {
  const { parts, penalty } = split;
  const whole = parts.reduce((sum, p) => sum + p.available, 0);
  const share = (points: number) => `${(points / whole) * 100}%`;
  const rows = parts.map((p) => ({
    id: p.id as string,
    label: p.label,
    value: `${fmtPoints(p.earned)} of ${fmtPoints(p.available)}`,
    change: p.lost > 0 ? `${fmtPoints(p.lost)} lost` : "full points",
    muted: p.lost <= 0,
  }));
  if (penalty !== 0) {
    rows.push({
      id: "penalty",
      label: penalty > 0 ? "Penalties" : "Bonus",
      value: "",
      change: `${fmtPoints(Math.abs(penalty))} ${penalty > 0 ? "lost" : "added"}`,
      muted: false,
    });
  }

  return (
    <figure className="mt-3 max-w-2xl" data-chart="points-split">
      <div
        role="img"
        aria-label={`Points earned and lost: ${parts
          .map((p) => `${p.label.toLowerCase()} ${fmtPoints(p.earned)} of ${fmtPoints(p.available)}`)
          .join(", ")}.`}
        className="flex h-8 w-full gap-0.5"
      >
        {parts.map((p) =>
          p.earned > 0 ? (
            <div
              key={p.id}
              style={{ flexBasis: share(p.earned) }}
              className="flex min-w-0.5 items-center justify-center overflow-hidden rounded-sm bg-primary px-1 text-xs font-medium whitespace-nowrap text-primary-foreground"
            >
              {p.earned / whole >= NAME_SHARE ? p.label : null}
            </div>
          ) : null,
        )}
        {parts.map((p) =>
          p.lost > 0 ? (
            <div
              key={`${p.id}-lost`}
              style={{ flexBasis: share(p.lost) }}
              className="flex min-w-0.5 items-center justify-center overflow-hidden rounded-sm border border-dashed border-muted-foreground px-1 text-xs whitespace-nowrap text-muted-foreground"
            >
              {p.lost / whole >= NAME_SHARE ? `${p.label} lost` : null}
            </div>
          ) : null,
        )}
      </div>
      <ul className="mt-1">
        {rows.map((row) => {
          const href = sectionHref(row.id);
          const body = (
            <>
              <span className={cn("min-w-20", href && "underline underline-offset-4")}>
                {row.label}
              </span>
              <span className="flex-1 tabular-nums">{row.value}</span>
              <span
                className={cn("tabular-nums", row.muted ? "text-muted-foreground" : "font-medium")}
              >
                {row.change}
              </span>
            </>
          );
          const rowClass = "flex min-h-8 items-center gap-3 rounded-md text-sm pointer-coarse:min-h-11";
          return (
            <li key={row.id}>
              {href ? (
                <a
                  href={href}
                  onClick={goToSection}
                  className={cn(rowClass, "outline-none hover:bg-muted/60 focus-visible:focus-ring")}
                >
                  {body}
                </a>
              ) : (
                <div className={rowClass}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
