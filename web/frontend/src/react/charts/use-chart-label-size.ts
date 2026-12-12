/**
 * Chart label sizing that survives being scaled into a phone-width box.
 *
 * Every chart in this app is an inline `<svg viewBox="0 0 W H" class="h-auto
 * w-full">`, so its text is measured in VIEWBOX UNITS and the browser scales
 * it by `cssWidth / W`. A `text-[10px]` tick label is therefore 10px only when
 * the chart happens to be drawn W px wide. It never is on a phone: a 560-unit
 * chart inside a card inside a 393px viewport draws about 319px wide, a factor
 * of 0.57, and the label lands at **5.7px**. Measured on the report card
 * (issue #704): the "0.0 km" tick painted at 6.1px and a pilot's name at
 * 5.8px. That is the single worst legibility bug in the app, and it is
 * invisible to code review because the source says `10px`.
 *
 * So the size cannot be a constant. It has to be derived from how wide the
 * chart is ACTUALLY drawn, which only the browser knows:
 *
 *     fontSize = targetPx x (rootPx / 16) x viewBoxWidth / cssWidth
 *
 * — a viewBox size that renders at `targetPx` whatever the chart's width, and
 * that still grows when the reader has asked their browser for larger text.
 *
 * `RankScatter` worked this out first (its copy carried the "~6px —
 * unreadable" note); this is that hook promoted, with a target instead of a
 * hardcoded 1rem, and every chart, `RankScatter` included, now uses it.
 *
 * **SSR-safe by construction.** The initial value is computed with no
 * measurement at all, so the server's markup and the browser's first render
 * agree and React reports no mismatch; the observer corrects it after mount.
 * That matters because these charts are in the SSR bundle deliberately — the
 * report card's charts must be in the first paint, not swapped in later.
 *
 * **Margins have to grow with it.** A chart whose bottom margin was cut for
 * 10-unit type will clip 26-unit type straight off the frame. Every caller
 * derives its plot margins from the returned `fontSize` rather than from a
 * constant; see the call sites for the shape.
 */
import { useEffect, useState } from "react";

/**
 * Target sizes, in CSS px, named for the iOS type styles they correspond to
 * (docs/interaction-guide.md 3.13, and the HIG review in issue #704).
 *
 * `body` is for a chart that is the point of the section it sits in — the
 * reader is looking AT it, and its labels should read like the prose around
 * them. `footnote` is for a dense chart with many labels, or a small one
 * inline under prose that already states the numbers: 13px is the smallest
 * size the HIG has a name for, and it is still more than twice what these
 * charts were painting.
 *
 * There is deliberately nothing smaller. A chart label below Footnote is not
 * a design choice, it is the bug this module exists to fix.
 */
export const CHART_LABEL_PX = {
  body: 16,
  footnote: 13,
} as const;

/**
 * The narrowest drawn width, in CSS px, that is taken as the chart's layout.
 *
 * A chart briefly drawn a few px wide — a collapsed flex parent, a
 * `display: none` ancestor being measured on the way in, a sheet mid-open —
 * asks for a font size in the thousands, and paints one enormous glyph when
 * it widens before the next measurement. A measurement this narrow is
 * ignored, and the label keeps the size it had. No chart is laid out this
 * narrow.
 *
 * This is a floor on the width, not a cap on the size: a cap on the label
 * (it was 6% of the viewBox width) shrank the labels of a reader who has
 * asked for larger text, below the size of the text around the chart
 * (WCAG 1.4.4). With a 24 px root font, a 360 px chart capped a body label
 * at 21.6 px.
 */
const MIN_DRAWN_PX = 64;

/**
 * The label size in viewBox units that paints at `targetPx`, scaled by the
 * root font, on a chart `viewBoxWidth` units wide drawn `drawnPx` CSS px
 * wide. Null when the drawn width is too narrow to be the chart's layout
 * ({@link MIN_DRAWN_PX}). A `body` label therefore always paints at the root
 * font size.
 */
export function chartLabelFontSize(
  targetPx: number,
  rootPx: number,
  viewBoxWidth: number,
  drawnPx: number
): number | null {
  if (!(drawnPx >= MIN_DRAWN_PX)) return null;
  return (targetPx * (rootPx / 16) * viewBoxWidth) / drawnPx;
}

export interface ChartLabelSize {
  /** Attach to the `<svg>` whose `viewBox` width was passed in. */
  svgRef: (el: SVGSVGElement | null) => void;
  /** Label size in VIEWBOX UNITS — `fontSize={...}`, never a `text-[Npx]`. */
  fontSize: number;
}

export function useChartLabelSize(
  viewBoxWidth: number,
  targetPx: number = CHART_LABEL_PX.footnote
): ChartLabelSize {
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  // Before measurement, assume the chart is drawn at its natural width, which
  // is what a desktop layout gives it and what the SSR render has to assume.
  // Erring here errs SMALL on a phone for one frame, never large.
  const [fontSize, setFontSize] = useState(targetPx);

  useEffect(() => {
    if (!svgEl || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rootPx =
        parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const size = chartLabelFontSize(
        targetPx,
        rootPx,
        viewBoxWidth,
        svgEl.getBoundingClientRect().width
      );
      if (size != null) setFontSize(size);
    };
    const observer = new ResizeObserver(update);
    observer.observe(svgEl);
    update();
    return () => observer.disconnect();
  }, [svgEl, viewBoxWidth, targetPx]);

  return { svgRef: setSvgEl, fontSize };
}
