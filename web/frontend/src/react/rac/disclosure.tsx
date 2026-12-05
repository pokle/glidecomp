/**
 * React Aria Components Disclosure — collapsible sections with proper
 * button/region semantics. Used for the route editor's Start (SSS) and Goal
 * panels, which are collapsed by default (no `defaultExpanded`) — their
 * defaults suit most competitions, so collapsing them keeps the turnpoint list
 * the focus of the dialog. Pass `defaultExpanded` where a panel should open.
 */
import {
  Disclosure as AriaDisclosure,
  DisclosurePanel as AriaDisclosurePanel,
  Heading,
  Button as AriaButton,
  type DisclosureProps as AriaDisclosureProps,
} from "react-aria-components";

import { cn } from "@/react/lib/utils";
import { ChevronRightIcon } from "lucide-react";

export function Disclosure({
  title,
  badge,
  className,
  headingLevel = 3,
  flush = false,
  children,
  ...props
}: Omit<AriaDisclosureProps, "className" | "children"> & {
  title: React.ReactNode;
  /** Optional inline annotation next to the title (e.g. a summary). */
  badge?: React.ReactNode;
  className?: string;
  /**
   * Where the title sits in the page's heading tree. RAC defaults a
   * Disclosure's Heading to 3, which is right under someone else's h2 — pass 2
   * where the disclosures ARE the page's sections, so the tree does not skip
   * a level.
   */
  headingLevel?: 2 | 3 | 4;
  /**
   * Line the panel up with the title's arrow, where it is otherwise indented
   * under the title's words. For a panel that holds a list: on a phone the
   * 22px are the difference between a name on one line and on two.
   */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <AriaDisclosure
      className={cn("group border-t border-border pt-3", className)}
      {...props}
    >
      <Heading level={headingLevel} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AriaButton
          slot="trigger"
          className="flex items-center gap-1.5 rounded text-left text-sm font-medium outline-none pointer-coarse:min-h-11 data-hovered:text-foreground data-focus-visible:ring-2 data-focus-visible:ring-ring/50"
        >
          <ChevronRightIcon
            aria-hidden
            className="size-4 text-muted-foreground transition-transform group-data-expanded:rotate-90"
          />
          {title}
        </AriaButton>
        {badge}
      </Heading>
      {/* Print shows the panel even when collapsed — paper has no way to
          expand it, and a report that prints only its open drawers is not the
          report. RAC hides the collapsed panel with hidden="until-found"
          (content-visibility in supporting browsers, plain hidden elsewhere),
          so both properties need the override. */}
      <AriaDisclosurePanel
        className={cn(!flush && "pl-5.5", "print:block! print:[content-visibility:visible]!")}
      >
        {children}
      </AriaDisclosurePanel>
    </AriaDisclosure>
  );
}
