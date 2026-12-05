import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskAnalysisBasis, UnitPreferences } from "@glidecomp/engine";
import { AnalysisBasis } from "./AnalysisBasis";
import { OpenDistanceNote } from "./Footnotes";

/** A basis with neither airtime field — what a stored v12-or-earlier report gives us. */
const OLD_BASIS: TaskAnalysisBasis = {
  pilotCount: 37,
  gridStepSeconds: 10,
  sharedThermalCount: 182,
  multiPilotThermalCount: 51,
  workingBandFloor: 894,
  workingBandCeiling: 2575,
  workingBandFallback: false,
};

const SPLIT = { climbPct: 37.6, glidePct: 23.4, searchPct: 39.0, airborneSeconds: 294_840 };

function html(
  basis: TaskAnalysisBasis,
  excluded: { pilot_name: string; reason: string }[] = [],
  extra: { excludedHref?: string; units?: UnitPreferences } = {}
): string {
  return renderToStaticMarkup(
    createElement(AnalysisBasis, { basis, excluded, ...extra })
  );
}

describe("AnalysisBasis", () => {
  /**
   * The readings a section owns went to that section's box (basis-facts.ts).
   * What is left here belongs to no section — repeating any of them would put
   * the row of tiles back one fact at a time.
   */
  it("states neither the field nor the thermals nor the band", () => {
    const out = html({ ...OLD_BASIS, airtimeSplit: SPLIT });
    expect(out).not.toContain("Pilots");
    expect(out).not.toContain("Thermals");
    expect(out).not.toContain("Working band");
    expect(out).not.toContain("894");
  });

  /** The 10 s grid is constant across every task and comp, so it lives in the
   * method page's note rather than in a tile here. */
  it("does not spend a tile on the resampling grid", () => {
    expect(html({ ...OLD_BASIS, airtimeSplit: SPLIT })).not.toContain("Sampling");
  });

  it("renders the split as time, in gerunds, when present", () => {
    const out = html({ ...OLD_BASIS, airtimeSplit: SPLIT });
    // "Airtime", not "Phase": the label has to say the percentages are of time.
    expect(out).toContain("Airtime split");
    expect(out).toContain("climbing");
    expect(out).toContain("gliding");
    expect(out).toContain("searching");
    // Largest-remainder rounding — naive rounding would render 38/23/40 = 101%.
    expect(out).toContain("38%");
    expect(out).toContain("23%");
    expect(out).toContain("39%");
  });

  /**
   * Reading order, worst to best use of the air — not the order the fields sit
   * in on `FieldAirtimeSplit`. The rounding still runs in field order, so which
   * phase collects the largest remainder does not depend on the layout: 37.6 /
   * 23.4 / 39.0 rounds to 38 / 23 / 39 either way.
   */
  it("orders the phases searching, climbing, gliding", () => {
    const out = html({ ...OLD_BASIS, airtimeSplit: SPLIT });
    expect(out.indexOf("searching")).toBeLessThan(out.indexOf("climbing"));
    expect(out.indexOf("climbing")).toBeLessThan(out.indexOf("gliding"));
    // Each row is a label at the bar's start and the percentage at its end.
    expect(out.indexOf("climbing")).toBeLessThan(out.indexOf("38%"));
  });

  /**
   * The version bump makes stored reports stale, but a stale row is SERVED
   * while it revalidates — so the box meets bases with no split at all. With
   * nothing else to say it must render nothing, not an empty card.
   */
  it("renders nothing when a stale row has no split and no one was excluded", () => {
    expect(html(OLD_BASIS)).toBe("");
  });

  it("still renders the exclusion note when that is all it has", () => {
    const out = html(OLD_BASIS, [{ pilot_name: "A", reason: "no tracklog" }]);
    expect(out).toContain("in the scores but not in this analysis");
    expect(out).not.toContain("Airtime split");
  });
});

describe("AnalysisBasis excluded pilots", () => {
  const EIGHT = Array.from({ length: 8 }, (_, i) => ({
    pilot_name: `Pilot ${i}`,
    reason: "scored from a manual flight report — no tracklog to analyse",
  }));

  /**
   * Eight names and their reasons ran longer than every fact that used to sit
   * above them put together, which is how the caveats came to be the first
   * thing a reader met.
   */
  it("keeps the count but sends the names to the footnote", () => {
    const out = html(OLD_BASIS, EIGHT);
    expect(out).toContain("8");
    expect(out).toContain("in the scores but not in this analysis");
    expect(out).not.toContain("Pilot 0");
    expect(out).not.toContain("no tracklog to analyse");
    // ...via a link that lands on the footnote's heading.
    expect(out).toContain('href="#excluded-pilots"');
  });

  /** The list is on another page now, so the anchor alone would scroll
   * nowhere — the caller says where it went. */
  it("follows the caller's link to wherever the list lives", () => {
    const out = html(OLD_BASIS, EIGHT, { excludedHref: "/x/method#excluded-pilots" });
    expect(out).toContain('href="/x/method#excluded-pilots"');
  });

  it("says nothing at all when every pilot was analysed", () => {
    const out = html({ ...OLD_BASIS, airtimeSplit: SPLIT }, []);
    expect(out).not.toContain("in the scores");
    expect(out).not.toContain("excluded-pilots");
  });

  it("keeps the singular readable for one pilot", () => {
    expect(html(OLD_BASIS, EIGHT.slice(0, 1))).toContain("pilot is in the scores");
  });
});

/**
 * How hard the day was — the fact the rest of the page has to be read
 * against. Since v27 the engine's own `glide.extra_distance` explanation tells
 * the reader to read it "against how many pilots made goal" (#683), and until
 * this line the page never said what that number was.
 *
 * The denominator is the analysed `pilotCount`: see
 * TaskAnalysisBasis.goalCount.
 */
describe("AnalysisBasis goal share", () => {
  it("states the count, the field it is out of, and the share", () => {
    const out = html({ ...OLD_BASIS, goalCount: 14, pilotCount: 32 });
    expect(out).toContain("14 of 32");
    expect(out).toContain("made goal");
    expect(out).toContain("(44%)");
  });

  /** The denominator is the analysed field — the same population behind
   * every correlation on the page, so the share stays checkable against the
   * tables that follow it. */
  it("counts out of the analysed pilot count", () => {
    const out = html({ ...OLD_BASIS, goalCount: 14, pilotCount: 29 });
    expect(out).toContain("14 of 29");
    // 14/29 = 48%.
    expect(out).toContain("(48%)");
  });

  /**
   * Zero is the loudest reading the basis has — nobody completed the task —
   * and it is also falsy. A box that tested truthiness would drop the fact on
   * exactly the days that have one.
   */
  it("renders the hardest day of all rather than treating 0 as absent", () => {
    const out = html({ ...OLD_BASIS, goalCount: 0, pilotCount: 32 });
    expect(out).toContain("0 of 32");
    expect(out).toContain("(0%)");
  });

  it("renders a whole field into goal", () => {
    const out = html({ ...OLD_BASIS, goalCount: 32, pilotCount: 32 });
    expect(out).toContain("32 of 32");
    expect(out).toContain("(100%)");
  });

  /**
   * The version bump makes stored reports stale, but a stale row is SERVED
   * while it revalidates — so the box meets bases with no count and must say
   * nothing rather than print "undefined" or invent a 0% day.
   */
  it("says nothing when a v27-or-earlier row carries no count", () => {
    const out = html({ ...OLD_BASIS, airtimeSplit: SPLIT });
    expect(out).not.toContain("made goal");
    expect(out).not.toContain("undefined");
  });

  /** With no counts, no split and nobody excluded there is still nothing to
   * say — the goal share must not resurrect the empty card. */
  it("still renders nothing when the count is all that is missing", () => {
    expect(html(OLD_BASIS)).toBe("");
  });

  /** "0 of 0 made goal" is a degenerate report, not a difficult day. */
  it("says nothing for a field of no pilots", () => {
    expect(html({ ...OLD_BASIS, goalCount: 0, pilotCount: 0 })).toBe("");
  });

  /** It leads: it is context for the rest, not one more reading among them. */
  it("comes before the airtime split", () => {
    const out = html({
      ...OLD_BASIS,
      goalCount: 14,
      pilotCount: 32,
      airtimeSplit: SPLIT,
    });
    expect(out.indexOf("made goal")).toBeLessThan(out.indexOf("Airtime split"));
  });

  /** The share alone is enough to earn the card, on a stale row with no split. */
  it("carries the card on its own", () => {
    const out = html({ ...OLD_BASIS, goalCount: 14, pilotCount: 32 });
    expect(out).not.toBe("");
    expect(out).not.toContain("Airtime split");
  });
});

/**
 * The field mix grouped by whether the pilot made goal. Each column is that
 * group's own airborne time; the field-wide bar is dropped because it is a
 * weighted average of the two, and on an easy day it duplicates the left one.
 */
describe("AnalysisBasis airtime split by goal", () => {
  const GOAL_SPLIT = {
    climbPct: 42,
    glidePct: 31,
    searchPct: 27,
    airborneSeconds: 252_000,
  };
  const OUT_SPLIT = {
    climbPct: 38,
    glidePct: 17,
    searchPct: 45,
    airborneSeconds: 64_800,
  };
  const GROUPED: TaskAnalysisBasis = {
    ...OLD_BASIS,
    goalCount: 28,
    airtimeSplit: SPLIT,
    airtimeSplitByGoal: { madeGoal: GOAL_SPLIT, didNotMakeGoal: OUT_SPLIT },
  };

  it("gives each group a column of the same bars", () => {
    const out = html(GROUPED);
    expect(out).toContain("Made goal");
    expect(out).toContain("Didn&#x27;t make goal");
    expect(out).toContain("28 pilots · 70h");
    expect(out).toContain("9 pilots · 18h");
    expect(out).toContain("27%");
    expect(out).toContain("45%");
  });

  it("drops the field-wide mix when both groups flew", () => {
    const out = html(GROUPED);
    // The field-wide 38/23/39 must not appear as a third reading beside
    // the two columns. 23% is only in the field mix.
    expect(out).not.toContain("23%");
  });

  it("falls back to the single split when everyone made goal", () => {
    const out = html({
      ...OLD_BASIS,
      goalCount: 37,
      airtimeSplit: SPLIT,
      airtimeSplitByGoal: { madeGoal: GOAL_SPLIT, didNotMakeGoal: OUT_SPLIT },
    });
    expect(out).not.toContain("Didn&#x27;t make goal");
    expect(out).toContain("38%");
  });

  it("falls back to the single split when nobody made goal", () => {
    const out = html({
      ...OLD_BASIS,
      goalCount: 0,
      airtimeSplit: SPLIT,
      airtimeSplitByGoal: { madeGoal: GOAL_SPLIT, didNotMakeGoal: OUT_SPLIT },
    });
    expect(out).not.toContain("Didn&#x27;t make goal");
    expect(out).toContain("38%");
  });

  it("falls back when a stale row has no pair", () => {
    const out = html({ ...OLD_BASIS, goalCount: 14, airtimeSplit: SPLIT });
    expect(out).not.toContain("Didn&#x27;t make goal");
    expect(out).toContain("Airtime split");
    expect(out).toContain("38%");
  });

  it("keeps the singular readable for one pilot", () => {
    const out = html({
      ...OLD_BASIS,
      goalCount: 36,
      airtimeSplit: SPLIT,
      airtimeSplitByGoal: {
        madeGoal: { ...GOAL_SPLIT, airborneSeconds: 8_640 },
        didNotMakeGoal: { ...OUT_SPLIT, airborneSeconds: 8_640 },
      },
    });
    expect(out).toContain("36 pilots");
    expect(out).toContain("1 pilot · 2.4h");
    expect(out).not.toContain("1 pilots");
  });
});

/**
 * An open-distance task has no goal, so its report carries no goal count
 * (analysis v33) and states how far the field went instead. "0 of 5 made
 * goal (0%)" on a task nobody could make goal on told the reader the day was
 * the hardest there is, when it had no goal at all.
 */
describe("AnalysisBasis open distance", () => {
  const OPEN: TaskAnalysisBasis = {
    ...OLD_BASIS,
    pilotCount: 5,
    distance: { furthestMeters: 133_405, medianMeters: 66_156 },
  };
  /** The unit and its number are joined by a no-break space. */
  const NBSP = "\u00a0";

  it("states the furthest and the median distance, and no goal share", () => {
    const out = html(OPEN);
    expect(out).toContain(`133.4${NBSP}km`);
    expect(out).toContain("furthest");
    expect(out).toContain(`(median 66.2${NBSP}km)`);
    expect(out).not.toContain("made goal");
  });

  it("prints the distances in the reader's units", () => {
    const out = html(OPEN, [], {
      units: { speed: "mph", altitude: "ft", distance: "mi", climbRate: "ft/min" },
    });
    expect(out).toContain(`82.9${NBSP}mi`);
    expect(out).toContain(`(median 41.1${NBSP}mi)`);
    expect(out).not.toContain("km");
  });

  /** It leads, as the goal share does: the rest is read against it. */
  it("comes before the airtime split, which keeps its rule above it", () => {
    const out = html({ ...OPEN, airtimeSplit: SPLIT });
    expect(out.indexOf("furthest")).toBeLessThan(out.indexOf("Airtime split"));
    expect(out).toContain("border-t");
    // No goal, so never the made-goal / did-not-make-goal pair.
    expect(out).not.toContain("Made goal");
  });

  it("carries the card on its own", () => {
    expect(html(OPEN)).not.toBe("");
  });

  it("says nothing for a field of no pilots", () => {
    expect(html({ ...OPEN, pilotCount: 0 })).toBe("");
  });
});

describe("OpenDistanceNote", () => {
  it("says which part of the flight is measured, and what is left out", () => {
    const out = renderToStaticMarkup(createElement(OpenDistanceNote, { level: 2 }));
    expect(out).toContain('<h2 id="open-distance-note"');
    expect(out).toContain("last time they left the take-off cylinder");
    expect(out).toContain("furthest point");
    expect(out).toContain("A pilot who took off outside the cylinder is measured from take-off.");
    expect(out).toContain("are not in this report");
  });
});
