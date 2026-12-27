/**
 * PageFoot — the buttons a page ends in: what its reader most likely wants
 * next (docs/interaction-guide.md 5.4, owner's decision, 25 December 2026).
 *
 * One main button and up to three quieter ones. On a phone each is the full
 * width of the page, one under the other; from `sm` they are a row. They are
 * in the page's flow, after everything on it, and never stuck to the screen.
 *
 * `Page` draws it from its `foot` prop (rac/page-bar.tsx), so the row has the
 * same column and the same space above it on every page. A page passes the
 * actions and nothing else. The bar reads the same list and puts it in ⋯, for
 * a reader who is not at the foot of a long page and does not want to scroll
 * there (owner's decision, 27 December 2026). The plain-HTML twin, for the prerendered content
 * pages, is `static/src/components/PageFoot.astro`.
 *
 * Kit file — see docs/2026-07-18-rac-adoption-guide.md.
 */
import type { LucideIcon } from "lucide-react";
import { cn } from "@/react/lib/utils";
import { Button, LinkButton } from "./button";
import { useTabsCollectionPass } from "./tabs";

/** One button. It goes somewhere (`to`, a real link) or does something. */
export type FootAction = {
  /** What it does, in words. The same words as its ⋯ row, where it has one. */
  label: string;
  /** Its icon in ⋯ (the guide's 5.5). The button has none. */
  icon: LucideIcon;
} & (
  | {
      to: string;
      /** The link is a file to keep: `""`, or the name to save it under. */
      download?: boolean | string;
      target?: "_blank";
      onAction?: never;
    }
  | { onAction: () => void; to?: never; download?: never; target?: never }
);

/** The most buttons a foot holds. More than this is a menu, and ⋯ is one. */
export const FOOT_MAX = 4;

/**
 * The first action is the main button. An action this reader may not use is
 * left out by passing `false`, `null` or `undefined` in its place, so a page
 * can write its conditions inline; the first one left is then the main one.
 */
export type FootActions = readonly (FootAction | false | null | undefined)[];

export function PageFoot({
  actions,
  className,
}: {
  actions: FootActions;
  className?: string;
}) {
  // Inside the kit `Tabs`, RAC renders the page once only to collect the
  // tabs. The bar draws its strip alone in that pass, and this draws nothing.
  const collecting = useTabsCollectionPass();
  const shown = actions.filter((a): a is FootAction => !!a).slice(0, FOOT_MAX);
  if (collecting || shown.length === 0) return null;

  return (
    <nav aria-label="Next steps" className={cn("print:hidden", className)}>
      <ul className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {shown.map((action, i) => {
          const look = {
            variant: i === 0 ? ("default" as const) : ("outline" as const),
            size: "lg" as const,
            // A name can be long (a pilot's, a task's), so it wraps rather
            // than widening a 320px page. 44px at every width, not only on a
            // coarse pointer: these are the page's largest targets.
            className: cn(
              "h-auto min-h-11 w-full py-2 text-center whitespace-normal pointer-coarse:h-auto",
              // Not under the page's sticky bar when reached by keyboard
              // (WCAG 2.4.11).
              "scroll-mt-32"
            ),
          };
          return (
            // The label is a page's own and never repeats in one row.
            <li key={action.label} className="min-w-0 sm:max-w-full">
              {action.to !== undefined ? (
                <LinkButton
                  {...look}
                  href={action.to}
                  download={action.download}
                  target={action.target}
                  rel={action.target ? "noopener" : undefined}
                >
                  {action.label}
                </LinkButton>
              ) : (
                <Button {...look} onPress={action.onAction}>
                  {action.label}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
