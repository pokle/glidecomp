/**
 * The verdict legend says in plain words what 5 pilots need. That is the
 * engine's own noise floor, so this pins the sentence to the function: change
 * the floor and the legend must change with it.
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
  it("says what the engine's noise floor asks of 5 pilots", () => {
    const text = renderToStaticMarkup(createElement(VerdictLegend));
    // At 5 pilots the floor is exactly 1: only a perfect order clears it
    // ("almost" covers a tie, which the tie-aware floor judges).
    expect(spearmanNoiseFloor(5)).toBe(1);
    expect(text).toContain(
      "with 5 pilots, their order on the behaviour must match their order in the results almost exactly"
    );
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
