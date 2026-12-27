import { describe, expect, it } from "vitest";
import { CHART_LABEL_PX, chartLabelFontSize } from "./use-chart-label-size";

/** The CSS px a viewBox size paints at on a chart drawn `drawnPx` wide. */
const painted = (size: number, viewBoxWidth: number, drawnPx: number) =>
  (size * drawnPx) / viewBoxWidth;

describe("chartLabelFontSize", () => {
  it("paints a body label at the root font size, whatever the chart's width", () => {
    for (const rootPx of [16, 24, 32]) {
      for (const drawnPx of [200, 360, 560, 900]) {
        const size = chartLabelFontSize(CHART_LABEL_PX.body, rootPx, 560, drawnPx)!;
        expect(painted(size, 560, drawnPx)).toBeCloseTo(rootPx);
      }
    }
  });

  it("never shrinks enlarged text: 24 px root, 360 px chart, 24 px labels", () => {
    const size = chartLabelFontSize(CHART_LABEL_PX.body, 24, 560, 360)!;
    expect(painted(size, 560, 360)).toBeCloseTo(24);
  });

  it("scales a footnote label with the root font", () => {
    const size = chartLabelFontSize(CHART_LABEL_PX.footnote, 32, 560, 393)!;
    expect(painted(size, 560, 393)).toBeCloseTo(26);
  });

  it("ignores a chart drawn too narrow to be its layout", () => {
    expect(chartLabelFontSize(CHART_LABEL_PX.body, 16, 560, 0)).toBeNull();
    expect(chartLabelFontSize(CHART_LABEL_PX.body, 16, 560, 1)).toBeNull();
    expect(chartLabelFontSize(CHART_LABEL_PX.body, 16, 560, 63)).toBeNull();
  });
});
