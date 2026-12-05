/**
 * The verdict legend quotes three noise floors as plain figures. They are the
 * engine's own values, so this pins the sentence to the function: change the
 * floor and the legend must change with it.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { spearmanNoiseFloor } from "@glidecomp/engine";
import { VerdictLegend } from "./ReadingNotes";

describe("VerdictLegend", () => {
  it("quotes the engine's noise floors for 5, 10 and 30 pilots", () => {
    const text = renderToStaticMarkup(createElement(VerdictLegend));
    // At 5 pilots the floor is exactly 1: only a perfect order clears it.
    expect(spearmanNoiseFloor(5)).toBe(1);
    expect(text).toContain("with 5 pilots only a perfect order clears it");
    expect(text).toContain(`with 10 a ρ of ${spearmanNoiseFloor(10).toFixed(2)}`);
    expect(text).toContain(`with 30 a ρ of ${spearmanNoiseFloor(30).toFixed(2)}`);
  });
});
