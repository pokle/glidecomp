import { describe, expect, it } from "vitest";
import { penaltyRowWords, trackRuling } from "./track-ruling";

describe("penaltyRowWords", () => {
  it("offers to add one when there is none", () => {
    expect(penaltyRowWords(0, null, false)).toEqual({
      label: "Add penalty",
      description: "Points taken off this pilot's score, with the reason",
    });
    expect(penaltyRowWords(0, null, true).description).toBe(
      "Metres taken off this pilot's score, with the reason"
    );
  });

  it("says what it is now", () => {
    expect(penaltyRowWords(10, "Entered restricted airspace", false)).toEqual({
      label: "Change penalty",
      description: "10 points off: Entered restricted airspace",
    });
    expect(penaltyRowWords(1, "Late", false).description).toBe("1 point off: Late");
    expect(penaltyRowWords(2000, "Late", true).description).toBe("2,000 m off: Late");
  });
});

describe("trackRuling", () => {
  const base = { hasTrack: true, overruled: false, excluded: null, justWithheld: false, reasons: [] };

  it("offers nothing for a track no check withholds", () => {
    expect(trackRuling(base)).toBeNull();
  });

  it("offers to score a withheld track, naming why", () => {
    const r = trackRuling({ ...base, excluded: { reasons: ["Not flown on the task's day"] } });
    expect(r?.kind).toBe("withheld");
    expect(r?.label).toBe("Score this track anyway");
    expect(r?.description).toBe(
      "Withheld: Not flown on the task's day. You can overrule the check (FAI S7A §4.4.6)."
    );
  });

  it("offers to withhold an overruled track again, even while the score is a rescore behind", () => {
    const r = trackRuling({ ...base, overruled: true, excluded: { reasons: ["x"] } });
    expect(r?.kind).toBe("overruled");
    expect(r?.label).toBe("Withhold this track again");
  });

  it("keeps the row after withholding again, before the rescore lands", () => {
    const r = trackRuling({ ...base, justWithheld: true, reasons: ["Far from the task"] });
    expect(r?.kind).toBe("withheld");
    expect(r?.description).toContain("Withheld: Far from the task.");
  });

  it("offers no ruling on a file that holds no flight", () => {
    expect(
      trackRuling({ ...base, excluded: { reasons: ["Track holds no flight"], overrulable: false } })
    ).toBeNull();
  });

  it("offers nothing without an active track", () => {
    expect(trackRuling({ ...base, hasTrack: false, overruled: true })).toBeNull();
  });
});
