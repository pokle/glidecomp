import { describe, expect, it } from "vitest";
import { moveEffect, moveTargetLine, moveTargets, removeTrackMessage } from "./track-filing";

const task = (task_id: string, over: object = {}) => ({
  task_id,
  task_date: "2026-01-05",
  has_xctsk: true,
  pilot_classes: ["open"],
  ...over,
});

describe("moveTargets", () => {
  it("offers every other task of the pilot's class, cancelled and practice ones too", () => {
    const tasks = [
      task("here"),
      task("cancelled", { cancelled: true }),
      task("practice", { practice: true }),
      task("sport", { pilot_classes: ["sport"] }),
      task("both", { pilot_classes: ["sport", "open"] }),
    ];
    expect(moveTargets(tasks, "here", "open").map((t) => t.task_id)).toEqual([
      "cancelled",
      "practice",
      "both",
    ]);
    expect(moveTargets([task("here")], "here", "open")).toEqual([]);
  });
});

describe("moveTargetLine", () => {
  it("is the day, and what it means for the score", () => {
    expect(moveTargetLine(task("a"))).toBe("Mon, 5 Jan 2026");
    expect(moveTargetLine(task("a", { cancelled: true, has_xctsk: false }))).toBe(
      "Mon, 5 Jan 2026. Cancelled: the track is kept and not scored."
    );
    expect(moveTargetLine(task("a", { practice: true }))).toBe(
      "Mon, 5 Jan 2026. Practice day. These points do not count towards the competition."
    );
    expect(moveTargetLine(task("a", { has_xctsk: false }))).toBe(
      "Mon, 5 Jan 2026. No route yet, so nothing is scored."
    );
  });
});

describe("moveEffect", () => {
  it("names the penalty that goes along and the ruling that does not", () => {
    const landed = "On that day the pilot becomes Landed, and a manual flight there stops counting.";
    expect(moveEffect({ points: 0 }, false)).toBe(landed);
    expect(moveEffect({ points: 10, quality_override: true }, false)).toBe(
      `${landed} The track takes its penalty (10 points off) with it. ` +
        "An organiser's ruling to score this track despite a failed check does not move with it."
    );
  });
});

describe("removeTrackMessage", () => {
  const end = "This cannot be undone. If it is another pilot's flight, upload it for them first.";
  it("says everything that is deleted", () => {
    expect(removeTrackMessage({ points: 0, earlier: 0 }, false)).toBe(`The file is deleted. ${end}`);
    expect(removeTrackMessage({ points: 0, earlier: 1 }, false)).toBe(
      `The file is deleted, with the earlier track it replaced. ${end}`
    );
    expect(removeTrackMessage({ points: -20, earlier: 2 }, false)).toBe(
      `The file is deleted, with their bonus (20 points added) and the 2 earlier tracks it replaced. ${end}`
    );
    expect(removeTrackMessage({ points: 2000, earlier: 0 }, true)).toBe(
      `The file is deleted, with their penalty (2,000 m off). ${end}`
    );
  });
});
