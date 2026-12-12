import { useEffect, useState } from "react";

/**
 * Transient "Saved ✓" confirmation for the instant-apply sections (Appearance,
 * Units), sitting in the card's action slot. Those sections persist on every
 * click, but a moved radio pill is quiet feedback — this makes the model
 * legible without a toast per click. `nonce` bumps on each save; the label
 * shows for a moment and fades. The live region stays mounted so screen
 * readers announce the change ("Saved") politely.
 */
export function SavedFlash({ nonce }: { nonce: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (nonce === 0) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 2000);
    return () => clearTimeout(t);
  }, [nonce]);
  return (
    // Content (not just opacity) tracks visibility so each save re-announces
    // in the live region — identical text would only be read out once.
    <span
      role="status"
      className={`text-sm text-muted-foreground transition-opacity duration-300 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      {visible ? "Saved ✓" : ""}
    </span>
  );
}
