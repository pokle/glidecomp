import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Copy text to the clipboard and hold `copied` true briefly as confirmation.
 *
 * A repeat copy clears the previous timer before starting a new one so rapid
 * clicks extend the confirmation window rather than clearing it early. Unmount
 * clears any pending timer and suppresses state updates if a clipboard write
 * settles late. Clipboard failures resolve to `false` rather than rejecting.
 */
export function useCopyFeedback(timeoutMs = 1500): {
  copied: boolean;
  copy: (text: string) => Promise<boolean>;
} {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        return false;
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return false;
      }
      if (!mountedRef.current) return true;
      setCopied(true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, timeoutMs);
      return true;
    },
    [timeoutMs]
  );

  return { copied, copy };
}
