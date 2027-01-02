/**
 * Promise-based confirm/alert dialogs — the React equivalent of feedback.ts's
 * confirmDialog()/alertDialog(). Pages call `const confirm = useConfirm()` and
 * `await confirm({...})`. A question with two ways to go on, and Cancel, is
 * `useChoice()`.
 *
 * This module is the CONTEXT only, deliberately free of any UI imports: the
 * provider that renders the dialog lives in `rac/confirm.tsx` (mounted once,
 * app-wide, by routes.tsx). Keeping the two apart is what lets the provider be
 * a react-aria-components alertdialog without every `useConfirm()` caller —
 * including plain non-RAC pages — importing the kit.
 */
import { createContext, useContext } from "react";

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Alert mode: single OK button, always resolves true. */
  alert?: boolean;
}

export type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

/** A question with a second way to go on: its button sits between Cancel and the confirm. */
export interface ChoiceOptions extends Omit<ConfirmOptions, "alert"> {
  otherLabel: string;
}

/** Which button was pressed. Escape and Back are "cancel", as Cancel is. */
export type ChoiceAnswer = "confirm" | "other" | "cancel";

export type ChoiceFn = (opts: ChoiceOptions) => Promise<ChoiceAnswer>;

/** Supplied by rac/confirm.tsx's ConfirmProvider. */
export const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false));

/** Supplied by rac/confirm.tsx's ConfirmProvider. */
export const ChoiceContext = createContext<ChoiceFn>(() => Promise.resolve("cancel"));

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}

export function useChoice(): ChoiceFn {
  return useContext(ChoiceContext);
}
