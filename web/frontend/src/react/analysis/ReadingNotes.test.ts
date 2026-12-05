/**
 * The verdict legend quotes three noise floors as plain figures. They are the
 * engine's own values, so this pins the sentence to the function: change the
 * floor and the legend must change with it.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { spearmanNoiseFloor } from "@glidecomp/engine";
import {
  OutcomeChecksNote,
  VerdictLegend,
  outcomeHeading,
  outcomeIntro,
} from "./ReadingNotes";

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

/**
 * A race's outcome rows are a sanity check: they must follow the ranks. An
 * open-distance report's are the two factors of the score, and neither has
 * to follow the ranks alone, so the race sentence would be false there.
 */
describe("the outcome rows of an open-distance report", () => {
  it("keeps the race wording on a race", () => {
    expect(outcomeHeading(false)).toBe("Outcome checks");
    expect(outcomeIntro(false)).toContain("always follow the ranks");
    const text = renderToStaticMarkup(createElement(OutcomeChecksNote));
    expect(text).toContain("A sanity check");
  });

  it("says they are the parts of the score, and promises no sanity check", () => {
    expect(outcomeHeading(true)).toBe("The score taken apart");
    expect(outcomeIntro(true)).not.toContain("always follow the ranks");
    const text = renderToStaticMarkup(
      createElement(OutcomeChecksNote, { openDistance: true })
    );
    expect(text).toContain("speed made good multiplied by time on task");
    expect(text).not.toContain("sanity check");
  });
});
