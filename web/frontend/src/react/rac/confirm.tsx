/**
 * The app's confirm/alert provider: supplies lib/confirm.tsx's ConfirmContext
 * and ChoiceContext, so every `useConfirm()` and `useChoice()` in the app
 * resolves to this react-aria-components alertdialog. Mounted once, app-wide,
 * by routes.tsx — pages don't wrap themselves (they did while the global
 * provider was still the Base UI one).
 *
 * SSR-safe: renders nothing until a dialog is actually requested.
 */
import { useRef, useState } from "react";
import {
  ChoiceContext,
  ConfirmContext,
  type ChoiceAnswer,
  type ChoiceOptions,
  type ConfirmFn,
  type ConfirmOptions,
} from "../lib/confirm";
import { Button } from "./button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle, Modal } from "./dialog";

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<(ConfirmOptions & Partial<ChoiceOptions>) | null>(null);
  // Counts the questions. One asked straight after another would otherwise
  // change the words of a dialog that is already open, and a screen reader
  // would not say the new ones: each question is a dialog of its own.
  const [asked, setAsked] = useState(0);
  const resolveRef = useRef<(value: ChoiceAnswer) => void>(() => {});

  const ask = (options: ConfirmOptions & Partial<ChoiceOptions>) =>
    new Promise<ChoiceAnswer>((resolve) => {
      resolveRef.current = resolve;
      setOpts(options);
      setAsked((n) => n + 1);
    });
  const confirm: ConfirmFn = async (options) => (await ask(options)) === "confirm";

  function finish(value: ChoiceAnswer) {
    resolveRef.current(value);
    setOpts(null);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      <ChoiceContext.Provider value={ask}>{children}</ChoiceContext.Provider>
      <Modal
        isOpen={opts !== null}
        onOpenChange={(open) => {
          if (!open) finish("cancel");
        }}
        // Alert dialogs are decisions: no click-outside dismissal (Esc works
        // via the dialog's keyboard handling below).
        isDismissable={false}
        isKeyboardDismissDisabled={false}
      >
        <Dialog key={asked} role="alertdialog">
          <DialogHeader>
            <DialogTitle>{opts?.title}</DialogTitle>
            {opts?.message ? (
              <p className="text-sm text-muted-foreground">{opts.message}</p>
            ) : null}
          </DialogHeader>
          <DialogFooter>
            {opts?.alert ? (
              <Button autoFocus onPress={() => finish("confirm")}>
                OK
              </Button>
            ) : (
              <>
                <Button variant="outline" onPress={() => finish("cancel")}>
                  {opts?.cancelLabel ?? "Cancel"}
                </Button>
                {opts?.otherLabel ? (
                  <Button variant="outline" onPress={() => finish("other")}>
                    {opts.otherLabel}
                  </Button>
                ) : null}
                <Button
                  autoFocus
                  variant={opts?.destructive ? "destructive" : "default"}
                  onPress={() => finish("confirm")}
                >
                  {opts?.confirmLabel ?? "Confirm"}
                </Button>
              </>
            )}
          </DialogFooter>
        </Dialog>
      </Modal>
    </ConfirmContext.Provider>
  );
}
