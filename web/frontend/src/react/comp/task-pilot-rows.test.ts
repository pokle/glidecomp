import { describe, expect, test } from "vitest";
import { buildClassRows } from "./task-pilot-rows";
import type {
  EarlierTrack,
  ManualFlightEntry,
  PilotScoreEntry,
  PilotStatusEntry,
  TaskScoreData,
  TrackInfo,
} from "./types";

// Only the fields the rows read; the rest of each record is noise here.
const scored = (id: string, name: string) =>
  ({ comp_pilot_id: id, pilot_name: name }) as PilotScoreEntry;
const status = (id: string, status_key: string) =>
  ({ comp_pilot_id: id, status_key }) as PilotStatusEntry;
const track = (id: string, active: boolean) => ({ comp_pilot_id: id, active }) as TrackInfo;
const manual = (id: string, active: boolean) =>
  ({ comp_pilot_id: id, active }) as ManualFlightEntry;
const rostered = (id: string, name: string, pilot_class = "open") => ({
  comp_pilot_id: id,
  name,
  linked_email: null,
  pilot_class,
});

const score = (pilot_class: string, pilots: PilotScoreEntry[]) =>
  ({ class_scores: [{ pilot_class, pilots }] }) as Pick<TaskScoreData, "class_scores">;

/** Nothing fetched yet: the score alone. */
const none = { roster: [], statuses: new Map(), tracks: null, manualFlights: null };

describe("buildClassRows", () => {
  test("the ranked keep the score's order; a fresh DNF drops to the tail", () => {
    const [open] = buildClassRows(
      score("open", [scored("a", "Ann"), scored("b", "Bo"), scored("c", "Cy")]),
      { ...none, statuses: new Map([["b", status("b", "dnf")]]) }
    );
    expect(open.rows.map((r) => [r.compPilotId, r.outcome])).toEqual([
      ["a", "landed"],
      ["c", "landed"],
      ["b", "dnf"],
    ]);
  });

  test("the roster's unscored pilots join the tail: present, then DNF, then absent, each by name", () => {
    const [open] = buildClassRows(
      score("open", [scored("a", "Ann")]),
      {
        ...none,
        roster: [
          rostered("a", "Ann"),
          rostered("z", "Zed"),
          rostered("e", "Éva"),
          rostered("x", "Xu"),
          rostered("d", "Dee"),
          rostered("s", "Sam", "sport"),
        ],
        statuses: new Map([
          ["x", status("x", "absent")],
          ["d", status("d", "dnf")],
        ]),
      }
    );
    expect(open.rows.map((r) => r.name)).toEqual(["Ann", "Éva", "Zed", "Dee", "Xu"]);
  });

  test("evidence and the superseded flags come from the tracks and manual flights", () => {
    const [open] = buildClassRows(
      score("open", []),
      {
        ...none,
        roster: [rostered("t", "Tia"), rostered("m", "Mo"), rostered("n", "Ned")],
        tracks: [track("t", true), track("m", false)],
        manualFlights: [manual("m", true)],
      }
    );
    const by = Object.fromEntries(open.rows.map((r) => [r.compPilotId, r]));
    expect(by.t).toMatchObject({ outcome: "landed", evidence: "track", supersededTrack: false });
    expect(by.m).toMatchObject({ outcome: "landed", evidence: "manual", supersededTrack: true });
    expect(by.m.activeManual?.comp_pilot_id).toBe("m");
    // A track that no longer counts is still on file.
    expect(by.m.trackOnFile?.active).toBe(false);
    expect(by.n.trackOnFile).toBeNull();
    expect(by.n).toMatchObject({ outcome: "present", evidence: null, activeTrack: null });
  });

  test("once the evidence is fetched, a scored pilot with none left is Present, not Landed", () => {
    // Their track was just removed or moved, and the rescore has not landed.
    const ranked = score("open", [scored("a", "Ann"), scored("b", "Bo"), scored("c", "Cy")]);
    const [open] = buildClassRows(ranked, {
      ...none,
      tracks: [track("b", true), track("c", false)],
      manualFlights: [manual("c", true)],
    });
    expect(open.rows.map((r) => [r.compPilotId, r.outcome])).toEqual([
      ["b", "landed"],
      ["c", "landed"],
      ["a", "present"],
    ]);
    // Half of it is not enough to say so.
    const [half] = buildClassRows(ranked, { ...none, tracks: [track("b", true)] });
    expect(half.rows.map((r) => r.outcome)).toEqual(["landed", "landed", "landed"]);
  });

  test("a pilot's replaced tracks are theirs, whether or not the one on file counts", () => {
    const earlier: EarlierTrack = {
      version_id: "v1",
      uploaded_at: "2026-01-05T06:00:00.000Z",
      uploaded_by_name: "Tia",
      file_size: 1,
      replaced_at: "2026-01-05T07:00:00.000Z",
      kept_until: "2026-02-04T07:00:00.000Z",
    };
    const [open] = buildClassRows(score("open", []), {
      ...none,
      roster: [rostered("t", "Tia"), rostered("m", "Mo"), rostered("n", "Ned")],
      tracks: [
        { ...track("t", true), earlier_tracks: [earlier] },
        { ...track("m", false), earlier_tracks: [earlier] },
        track("n", true),
      ],
    });
    const by = Object.fromEntries(open.rows.map((r) => [r.compPilotId, r]));
    expect(by.t.earlierTracks).toEqual([earlier]);
    expect(by.m.earlierTracks).toEqual([earlier]);
    expect(by.n.earlierTracks).toEqual([]);
  });
});
