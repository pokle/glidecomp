/**
 * Scroll to the section the URL's hash names, once it is on the page. The
 * browser does this by itself only for a section that is there when the
 * document loads, and ours come with the data.
 *
 * Keyed on the history entry as well as the hash, so pressing a link to the
 * section a second time scrolls again even though the hash has not changed.
 * Back or Forward to an entry the reader has already been on is the scroll
 * restorer's (lib/scroll-restoration.ts): they return to where they were, not
 * to the top of the section.
 *
 * It scrolls twice. The parts of the page above the section measure themselves
 * as they arrive, so the first scroll was 500 px short on the task page. The
 * second is after they are painted. What grows later than that, the browser's
 * scroll anchoring keeps out of view.
 */
import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { isBackOrForward } from "./scroll-restoration";

/** `drawn` is what the sections are drawn from: falsy until they are there. */
export function useHashScroll(drawn: unknown): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (!drawn || !location.hash) return;
    if (isBackOrForward(navigationType)) return;
    const go = () => document.getElementById(location.hash.slice(1))?.scrollIntoView();
    go();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(go);
    });
    return () => cancelAnimationFrame(frame);
  }, [drawn, location.hash, location.key, navigationType]);
}
