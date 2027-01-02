/**
 * The provisional or official mark on a task's scores: what the screens and
 * the results record say, and what Task settings sends. When scores count as
 * changed is the server's rule, tested there (competition-api
 * test/scores-mark.test.ts).
 */
import { describe, expect, it } from "vitest";
import { changedSinceOfficial } from "./scores-mark-words";
import { deadlineOf, markDirty, markDraft, markPayload } from "./settings/scores-mark-form";
import type { ScoresMarkData } from "./types";

const ZONE = "Australia/Melbourne";
const PROVISIONAL: ScoresMarkData = {
  status: "provisional",
  marked_at: "2026-01-05T08:00:00.000Z",
  complaints_close_at: "2026-01-05T21:30:00.000Z",
};
const OFFICIAL: ScoresMarkData = {
  status: "official",
  marked_at: "2026-01-05T22:00:00.000Z",
  complaints_close_at: null,
};

describe("scores that have changed since they were made official", () => {
  it("are not mentioned when nothing has", () => {
    expect(changedSinceOfficial([], ["open", "sport"])).toBeNull();
  });
  it("are named by class only where there is more than one", () => {
    expect(changedSinceOfficial(["open"], ["open"])).toBe(
      "The scores have changed since they were made official."
    );
    expect(changedSinceOfficial(["open"], ["open", "sport"])).toBe(
      "The open scores have changed since they were made official."
    );
    expect(changedSinceOfficial(["open", "sport", "floater"], ["open", "sport", "floater"])).toBe(
      "The open, sport and floater scores have changed since they were made official."
    );
    // A class that was scored then and is not now.
    expect(changedSinceOfficial(["sport"], ["open"])).toContain("The sport scores");
  });
});

describe("the mark in Task settings", () => {
  it("opens on what is saved, with the deadline on the competition's clock", () => {
    expect(markDraft(PROVISIONAL, "2026-01-05", ZONE)).toEqual({
      status: "provisional",
      closeDate: "2026-01-06",
      closeTime: "08:30",
      again: false,
    });
    expect(markDraft(undefined, "2026-01-05", ZONE)).toEqual({
      status: "none",
      closeDate: "2026-01-05",
      closeTime: "",
      again: false,
    });
  });

  it("sends nothing that was not changed", () => {
    for (const mark of [null, PROVISIONAL, OFFICIAL]) {
      const saved = markDraft(mark, "2026-01-05", ZONE);
      expect(markDirty(saved, saved)).toBe(false);
      expect(markPayload(saved, saved, ZONE)).toEqual({});
    }
    // A day with no time is no deadline, so another day is no change.
    const saved = markDraft({ ...PROVISIONAL, complaints_close_at: null }, "2026-01-05", ZONE);
    expect(markDirty({ ...saved, closeDate: "2026-01-06" }, saved)).toBe(false);
  });

  it("sends the deadline as an instant, and none when the time is empty", () => {
    const saved = markDraft(null, "2026-01-05", ZONE);
    const draft = { ...saved, status: "provisional" as const, closeTime: "20:30" };
    expect(markPayload(draft, saved, ZONE)).toEqual({
      scores_mark: { status: "provisional", complaints_close_at: "2026-01-05T09:30:00.000Z" },
    });
    expect(deadlineOf({ ...draft, closeTime: "" }, ZONE)).toBeNull();
    expect(markPayload({ ...draft, closeTime: "" }, saved, ZONE)).toEqual({
      scores_mark: { status: "provisional", complaints_close_at: null },
    });
  });

  it("makes scores official, official again, and takes the mark off", () => {
    const provisional = markDraft(PROVISIONAL, "2026-01-05", ZONE);
    expect(markPayload({ ...provisional, status: "official" }, provisional, ZONE)).toEqual({
      scores_mark: { status: "official", again: false },
    });
    const official = markDraft(OFFICIAL, "2026-01-05", ZONE);
    expect(markPayload({ ...official, again: true }, official, ZONE)).toEqual({
      scores_mark: { status: "official", again: true },
    });
    expect(markPayload({ ...official, status: "none" }, official, ZONE)).toEqual({ scores_mark: null });
  });
});
