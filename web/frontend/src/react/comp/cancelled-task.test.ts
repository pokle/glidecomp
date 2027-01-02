/**
 * What the screens do with a cancelled task (CancelledTask.tsx). That nobody
 * is scored is the server's rule, and is tested there (competition-api
 * test/cancelled-task.test.ts).
 */
import { describe, expect, it } from "vitest";
import { unscoredReason } from "./cancelled-words";
import { hasPracticeScores } from "./CompScoresSection";
import { deleteTaskMessage } from "./settings/delete-task-message";
import { resultFromAccepted } from "./submit-track";
import { outcomeOf } from "./SubmitTrackSteps";
import type { TaskSummary } from "./types";

describe("unscoredReason", () => {
  it("says cancelled before it says there is no route", () => {
    expect(unscoredReason(true, false)).toBeNull();
    expect(unscoredReason(true, undefined)).toBeNull();
    expect(unscoredReason(false, false)).toBe("no-route");
    expect(unscoredReason(true, true)).toBe("cancelled");
    expect(unscoredReason(false, true)).toBe("cancelled");
  });
});

describe("the question before a task is deleted", () => {
  it("says how many tracks go with it, and what keeps them", () => {
    expect(deleteTaskMessage({ track_count: 0 })).toBe("This cannot be undone.");
    expect(deleteTaskMessage({ track_count: 1 })).toBe(
      "Its 1 track will be deleted too. This cannot be undone. To keep the track, turn on Cancelled instead."
    );
    expect(deleteTaskMessage({ track_count: 42 })).toBe(
      "Its 42 tracks will be deleted too. This cannot be undone. To keep the tracks, turn on Cancelled instead."
    );
  });

  it("does not offer the setting to a task that has it on", () => {
    expect(deleteTaskMessage({ track_count: 2, cancelled: true })).toBe(
      "Its 2 tracks will be deleted too. This cannot be undone."
    );
  });
});

describe("the receipt of a track", () => {
  it("leads to the flight, not to a score card that is not there", () => {
    const receipt = resultFromAccepted(
      { comp_pilot_id: "p1", pilot_name: "Jo Smith", task_has_route: true, task_cancelled: true },
      { compId: "vzuq", taskId: "t1", compName: "Corryong Cup", taskName: "Task 1", timezone: "Australia/Melbourne" }
    );
    expect(receipt.unscored).toBe("cancelled");
    expect(outcomeOf(receipt).label).toBe("Climbs and glides");
  });
});

describe("the practice-day scores", () => {
  it("are not there for a practice day that was cancelled", () => {
    const day = { practice: true, has_xctsk: true, has_tracks: true } as TaskSummary;
    expect(hasPracticeScores([day])).toBe(true);
    expect(hasPracticeScores([{ ...day, cancelled: true }])).toBe(false);
  });
});
