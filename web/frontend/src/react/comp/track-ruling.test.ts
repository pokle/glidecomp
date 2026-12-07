import { describe, expect, it } from "vitest";
import { RULING_STRINGS as S, penaltyAmount } from "./ruling-strings";
import { penaltyRowWords, trackRuling } from "./track-ruling";

describe("penaltyAmount", () => {
  it("counts points and groups metres", () => {
    expect(penaltyAmount(10, false)).toBe("10 points");
    expect(penaltyAmount(1, false)).toBe("1 point");
    expect(penaltyAmount(2.5, false)).toBe("2.5 points");
    expect(penaltyAmount(2000, true)).toBe("2,000 m");
  });
});

describe("penaltyRowWords", () => {
  it("offers to add one when there is none", () => {
    expect(penaltyRowWords(0, null, false)).toEqual({
      label: S.addPenalty,
      description: S.addPenaltyLine(false),
    });
    expect(penaltyRowWords(0, null, true).description).toBe(S.addPenaltyLine(true));
  });

  it("says what it is now, the amount first", () => {
    expect(penaltyRowWords(10, "Entered restricted airspace", false)).toEqual({
      label: S.changePenalty,
      description: "10 points off: Entered restricted airspace",
    });
    expect(penaltyRowWords(2000, "Late", true).description).toBe("2,000 m off: Late");
    expect(penaltyRowWords(5, null, false).description).toBe("5 points off");
  });
});

describe("trackRuling", () => {
  const base = { hasTrack: true, overruled: false, excluded: null, justWithheld: false, reasons: [] };

  it("offers nothing for a track no check withholds", () => {
    expect(trackRuling(base)).toBeNull();
  });

  it("offers to score a withheld track, saying why it is withheld and what the press does", () => {
    const r = trackRuling({ ...base, excluded: { reasons: ["Not flown on the task's day"] } });
    expect(r?.kind).toBe("withheld");
    expect(r?.label).toBe(S.scoreAnyway);
    expect(r?.description).toBe(
      "Withheld from scoring: Not flown on the task's day. Overruling the check scores it normally (FAI S7A §4.4.6)."
    );
  });

  it("offers to withhold an overruled track again, even while the score is a rescore behind", () => {
    const r = trackRuling({ ...base, overruled: true, excluded: { reasons: ["x"] } });
    expect(r).toEqual({ kind: "overruled", label: S.withholdAgain, description: S.overruledLine });
  });

  it("keeps the row after withholding again, before the rescore lands", () => {
    const r = trackRuling({ ...base, justWithheld: true, reasons: ["Far from the task"] });
    expect(r?.kind).toBe("withheld");
    expect(r?.description).toBe(S.withheldLine(["Far from the task"]));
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
