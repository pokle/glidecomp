/**
 * What the screens do with a practice day and with a task that has no route
 * (PracticeDay.tsx). Which tasks count is the server's to decide, and is
 * tested there (competition-api test/practice-day.test.ts).
 */
import { describe, expect, it } from "vitest";
import { hasPracticeScores } from "./CompScoresSection";
import { resultFromAccepted } from "./submit-track";
import { outcomeOf, tracksAcceptedFoot } from "./SubmitTrackSteps";
import { flightsOf } from "./TaskFlights";
import type { TaskSummary, TrackInfo } from "./types";

const ABOUT = {
  compId: "vzuq_key",
  taskId: "t1",
  compName: "Corryong Cup",
  taskName: "Practice day 1",
  timezone: "Australia/Melbourne",
};

describe("the receipt of a track", () => {
  const receipt = (task_has_route?: boolean) =>
    resultFromAccepted({ comp_pilot_id: "p1", pilot_name: "Jo Smith", task_has_route }, ABOUT);

  it("leads to the flight where the task has no route, share key and all", () => {
    expect(outcomeOf(receipt(false))).toMatchObject({
      label: "Climbs and glides",
      to: "/analysis?compId=vzuq_key&taskId=t1&pilotId=p1",
    });
  });

  it("leads to the score card otherwise, and for an answer that does not say", () => {
    for (const r of [receipt(true), receipt(undefined)]) {
      expect(r.unscored).toBe(false);
      expect(outcomeOf(r)).toMatchObject({
        label: "View provisional score card",
        to: "/comp/corryong-cup-vzuq_key/task/practice-day-1-t1/pilot/jo-smith-p1",
      });
    }
  });

  it("puts one track's outcome first at the foot of the page", () => {
    const foot = tracksAcceptedFoot({ results: [receipt(false)], onAnother: () => {}, signedIn: false });
    expect(foot[0]).toMatchObject({ label: "Climbs and glides" });
  });
});

describe("the flights of a task with no route", () => {
  const track = (pilot_name: string, active = true) =>
    ({ comp_pilot_id: pilot_name, pilot_name, active }) as TrackInfo;

  it("are by name, without a track that no longer counts for its pilot", () => {
    expect(flightsOf([track("Zoe"), track("Ann"), track("Mia", false)]).map((t) => t.pilot_name)).toEqual([
      "Ann",
      "Zoe",
    ]);
  });
});

describe("hasPracticeScores", () => {
  const task = (over: Partial<TaskSummary>) =>
    ({ practice: true, has_xctsk: true, has_tracks: true, ...over }) as TaskSummary;

  it("needs a practice day with a route and a track", () => {
    expect(hasPracticeScores([task({})])).toBe(true);
    expect(hasPracticeScores([task({ practice: false })])).toBe(false);
    expect(hasPracticeScores([task({ has_xctsk: false })])).toBe(false);
    expect(hasPracticeScores([task({ has_tracks: false })])).toBe(false);
  });
});
