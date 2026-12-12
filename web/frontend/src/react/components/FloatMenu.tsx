/**
 * The floating window's grabber, tapped: the moves a drag makes, as a menu
 * (FloatingWindow.tsx). The way to move or hide the window that is not a
 * drag.
 */
import { useEffect, type RefObject } from "react";
import { Menu, MenuItem } from "@/react/rac/menu";
import type { FloatSide, FloatState } from "./floating-window";

/** What the reader chose: a size, hide, the other edge, or a side. */
export type FloatMenuChoice = "size" | "hide" | "edge" | FloatSide;

export function FloatMenu({
  label,
  state,
  small,
  isOpen,
  onOpenChange,
  triggerRef,
  focusAfter,
  onChoose,
}: {
  /** The detail's noun, as FloatingContent's `label`. */
  label: string;
  state: FloatState;
  small: boolean;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** What takes focus when the choice removed the grabber. */
  focusAfter: () => HTMLElement | null | undefined;
  onChoose: (choice: FloatMenuChoice) => void;
}) {
  // Without a MenuTrigger the menu opens with focus on its box, where Enter
  // does nothing until an arrow key has been pressed. Put it on the first
  // row, as the kit's triggered menus do.
  useEffect(() => {
    if (!isOpen) return;
    const id = window.setTimeout(() => {
      const menu = document.activeElement;
      if (menu?.getAttribute("role") !== "menu") return;
      menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, 50);
    return () => window.clearTimeout(id);
  }, [isOpen]);

  return (
    <Menu
      placement="bottom"
      popover={{ triggerRef, isOpen, onOpenChange }}
      autoFocus="first"
      aria-label={`Move or hide ${label}`}
      onAction={(id) => {
        onOpenChange(false);
        // The closing menu hands focus back to the grabber, which the
        // action may have just removed. Once it has finished, put focus
        // on whatever stands in the grabber's place.
        window.setTimeout(() => {
          const a = document.activeElement;
          if (a && a !== document.body && a.isConnected) return;
          focusAfter()?.focus({ preventScroll: true });
        }, 250);
        onChoose(id as FloatMenuChoice);
      }}
    >
      <MenuItem id="size">{small ? "Make larger" : "Make smaller"}</MenuItem>
      <MenuItem id="hide">Hide</MenuItem>
      <MenuItem id="edge">
        {state.edge === "top" ? "Move to the bottom" : "Move to the top"}
      </MenuItem>
      {/* Large, the window is as wide as the screen: it has no side. */}
      {small && state.side !== "left" ? (
        <MenuItem id="left">Move to the left</MenuItem>
      ) : null}
      {small && state.side !== "centre" ? (
        <MenuItem id="centre">Move to the middle</MenuItem>
      ) : null}
      {small && state.side !== "right" ? (
        <MenuItem id="right">Move to the right</MenuItem>
      ) : null}
    </Menu>
  );
}
