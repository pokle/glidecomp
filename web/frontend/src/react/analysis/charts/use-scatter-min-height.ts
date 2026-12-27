/**
 * The viewBox height to ask RankScatter for, so the plot fills the height a
 * page wants it to have. The plot is always SCATTER_WIDTH units wide and
 * scales to its CSS width, so its aspect decides how tall it is drawn.
 *
 * The page says how tall the plot should be in CSS pixels (`plotPx`), given
 * the measured box and its width; this hook keeps the answer current as the
 * box, the window and print change. Undefined in print, and until mounted:
 * the observer is an effect, so the server and the first client paint agree.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { SCATTER_WIDTH } from "./RankScatter";

export function useScatterMinHeight(
  plotPx: (box: HTMLDivElement, width: number) => number,
  { enabled = true, maxWidth = Infinity }: { enabled?: boolean; maxWidth?: number } = {}
): { boxRef: RefObject<HTMLDivElement | null>; minHeight: number | undefined } {
  const boxRef = useRef<HTMLDivElement>(null);
  const [minHeight, setMinHeight] = useState<number | undefined>();
  // The page's rule, as it stands at the last render.
  const plotPxRef = useRef(plotPx);
  plotPxRef.current = plotPx;

  useEffect(() => {
    if (!enabled) return;
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const update = () => {
      if (window.matchMedia("print").matches) {
        setMinHeight(undefined);
        return;
      }
      const width = Math.min(el.clientWidth, maxWidth);
      if (width <= 0) return;
      setMinHeight((SCATTER_WIDTH * plotPxRef.current(el, width)) / width);
    };

    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener("resize", update);
    const printMq = window.matchMedia("print");
    printMq.addEventListener("change", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      printMq.removeEventListener("change", update);
    };
  }, [enabled, maxWidth]);

  return { boxRef, minHeight };
}
