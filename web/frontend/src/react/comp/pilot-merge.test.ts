import { describe, expect, it } from "vitest";
import type { CompPilot } from "./csv";
import {
  detailsOutcome,
  likeness,
  lookAlikes,
  notChosenWords,
  resultDetail,
  resultWords,
  unscoredClassWarning,
  type MergeEntry,
  type MergeRecord,
  type MergeTask,
} from "./pilot-merge";

const pilot = (name: string, over: Partial<CompPilot> = {}) =>
  ({ comp_pilot_id: name, name, pilot_class: "open", email: null, civl_id: null, ...over }) as CompPilot;

const record = (over: Partial<MergeRecord> = {}): MergeRecord => ({
  track: null,
  manual_flight: null,
  status_key: null,
  status_note: null,
  ...over,
});
const track = (over: Partial<NonNullable<MergeRecord["track"]>> = {}) => ({
  active: true,
  uploaded_at: "2026-01-05T06:00:00Z",
  uploaded_by_name: "Ann",
  igc_pilot_name: null,
  penalty: null,
  penalty_reason: null,
  earlier_tracks: 0,
  ...over,
});

describe("likeness", () => {
  it.each([
    ["Tom", "Tom Smith"],
    ["SMITH, Jane", "Jane Smith"],
    ["J Smith", "Jane Smith"],
    ["Müller Anna", "anna muller"],
  ])("%s and %s may be one pilot", (a, b) => {
    expect(likeness(pilot(a), pilot(b))).toBe("Similar name");
    expect(likeness(pilot(b), pilot(a))).toBe("Similar name");
  });

  it.each([
    ["Tom Smith", "Tim Smith"],
    ["Tom Smith", "Tom Jones"],
    ["T", "Tom Smith"],
    ["---", "Tom Smith"],
  ])("%s and %s are not pointed out", (a, b) => {
    expect(likeness(pilot(a), pilot(b))).toBeNull();
  });

  it("says an email or an ID ahead of a name", () => {
    expect(likeness(pilot("A", { email: "x@y.z" }), pilot("B", { email: "X@Y.z" }))).toBe("Same email");
    expect(likeness(pilot("A", { civl_id: "7" }), pilot("B", { civl_id: "7" }))).toBe("Same CIVL ID");
  });

  it("does not list a pilot as like themselves", () => {
    const tom = pilot("Tom");
    const smith = pilot("Tom Smith");
    expect(lookAlikes(tom, [tom, smith, pilot("Ann")])).toEqual([{ pilot: smith, why: "Similar name" }]);
  });
});

describe("what the page says", () => {
  const entry = (name: string, over: Partial<MergeEntry> = {}) =>
    ({ ...pilot(name), linked: false, if_kept: { filled: [], lost: ["name"] }, ...over }) as MergeEntry;

  it("names what is filled, what is lost and the account", () => {
    expect(
      detailsOutcome(
        entry("Tom Smith", { if_kept: { filled: ["email"], lost: ["name", "glider"] } }),
        entry("Tom", { linked: true, link_state: "unconfirmed" })
      )
    ).toEqual([
      "Tom Smith stays on the list, and Tom is removed.",
      "Filled in from Tom: email.",
      "Not kept from Tom: glider.",
      "The GlideComp account linked to Tom moves to Tom Smith, and is still not confirmed.",
    ]);
  });

  it("names a result by what counts", () => {
    expect(resultWords(record({ track: track(), status_key: "landed" }))).toBe("Track");
    expect(resultWords(record({ track: track({ active: false }), status_key: "dnf" }))).toBe("Did Not Fly");
    expect(resultWords(record({ track: track({ active: false }) }))).toBe("Present");
    expect(
      resultDetail(
        record({ track: track({ penalty: "penalty of 10 points", penalty_reason: "Late" }) }),
        () => "5 Jan"
      )
    ).toBe("Submitted by Ann, 5 Jan · Penalty of 10 points: Late");
  });

  it("says where the other result goes", () => {
    const flown = record({ track: track({ penalty: "penalty of 10 points" }), status_key: "landed" });
    const dnf = record({ status_key: "dnf" });
    expect(notChosenWords("Tom", flown, record({ track: track() }))).toBe(
      "Tom’s track is kept for 30 days, under Earlier tracks on the pilot’s page for this task. " +
        "Its penalty of 10 points does not move."
    );
    expect(notChosenWords("Tom", flown, dnf)).toBe("Tom’s track stays on file and does not count.");
    expect(notChosenWords("Tom", dnf, flown)).toBe("Tom’s Did Not Fly is removed.");
  });

  it("warns when the kept entry's class takes a flight out of the scores", () => {
    const task = { name: "Task 1", pilot_classes: ["open"] } as MergeTask;
    const flown = record({ track: track() });
    expect(unscoredClassWarning(task, entry("Tom"), flown)).toBeNull();
    const floater = entry("Tom", { pilot_class: "floater" });
    expect(unscoredClassWarning(task, floater, flown)).toContain("will not be scored");
    expect(unscoredClassWarning(task, floater, record({ status_key: "dnf" }))).toBeNull();
  });
});
