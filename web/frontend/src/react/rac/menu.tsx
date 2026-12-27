/**
 * React Aria Components Menu, styled to match the shadcn kit it replaced. MenuItems
 * accept `href` (+ download/target) so "download in format X" entries are real
 * links with menu keyboard semantics.
 *
 * On a coarse pointer every row is 44 px and body size (issue #863): a 28 px
 * row is two rows to a fingertip. A second menu behind a row is RAC's
 * `SubmenuTrigger`, re-exported here; open it BELOW its row
 * (`placement="bottom end"`), because a phone has no room beside one.
 */
import { useEffect } from "react";
import {
  MenuTrigger,
  SubmenuTrigger,
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuSection as AriaMenuSection,
  Header as AriaHeader,
  Separator as AriaSeparator,
  Popover,
  type MenuProps as AriaMenuProps,
  type MenuItemProps,
  type MenuSectionProps,
  type PopoverProps,
  type SeparatorProps,
} from "react-aria-components";

import { cn } from "@/react/lib/utils";
import { popoverClass } from "./select";

export function Menu<T extends object>({
  className,
  placement,
  popover,
  ...props
}: Omit<AriaMenuProps<T>, "className"> & {
  className?: string;
  /** Forwarded to the wrapping Popover — e.g. "bottom end" to right-align. */
  placement?: PopoverProps["placement"];
  /**
   * For a menu with no `MenuTrigger`: the caller holds whether it is open and
   * names the element it hangs from. Only for a trigger that cannot be a kit
   * button because a press on it means something else as well: the
   * floating window's grabber, which is dragged, and a pin on a map. Close
   * it in `onAction`.
   */
  popover?: Pick<PopoverProps, "triggerRef" | "isOpen" | "onOpenChange">;
}) {
  // Without a MenuTrigger the menu opens with focus on its box: a screen
  // reader does not say the first row, and Enter does nothing until an arrow
  // key has been pressed. Put it on the first row, as a triggered menu does.
  const heldOpen = popover?.isOpen ?? false;
  useEffect(() => {
    if (!heldOpen) return;
    const id = window.setTimeout(() => {
      const menu = document.activeElement;
      if (menu?.getAttribute("role") !== "menu") return;
      menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, 50);
    return () => window.clearTimeout(id);
  }, [heldOpen]);

  return (
    <Popover className={cn(popoverClass, "min-w-44")} placement={placement} {...popover}>
      <AriaMenu className={cn("outline-none", className)} {...props} />
    </Popover>
  );
}

export function MenuItem({
  className,
  ...props
}: Omit<MenuItemProps, "className"> & { className?: string }) {
  return (
    <AriaMenuItem
      className={cn(
        "flex w-full cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-none select-none",
        "pointer-coarse:min-h-11 pointer-coarse:gap-3 pointer-coarse:px-3 pointer-coarse:py-2 pointer-coarse:text-base",
        "data-focused:bg-accent data-focused:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

/**
 * A labelled group of items. RAC needs the `Header` to sit inside a
 * `MenuSection` for it to be wired up as the group's accessible name — a bare
 * Header in the Menu is just text (the same trap Base UI's GroupLabel had).
 */
export function MenuSection<T extends object>({
  className,
  ...props
}: Omit<MenuSectionProps<T>, "className"> & { className?: string }) {
  return <AriaMenuSection className={cn("outline-none", className)} {...props} />;
}

export function MenuHeader({
  className,
  ...props
}: React.ComponentProps<typeof AriaHeader>) {
  return (
    <AriaHeader
      className={cn(
        "px-1.5 py-1 text-xs font-medium text-muted-foreground pointer-coarse:px-3 pointer-coarse:pt-2",
        className
      )}
      {...props}
    />
  );
}

export function MenuSeparator({
  className,
  ...props
}: Omit<SeparatorProps, "className"> & { className?: string }) {
  return <AriaSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}

export { MenuTrigger, SubmenuTrigger };
