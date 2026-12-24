import { describe, expect, it } from "vitest";
import type { TurnpointSequenceResult, XCTask } from "@glidecomp/engine";
import type { PilotScoreEntry } from "../comp/types";
import {
  agreesWithScores,
  behindWords,
  climbsInRace,
  clock,
  compareRaces,
  gapParts,
  lostWords,
  noComparisonReason,
  pickRival,
  pilotRace,
  signedClock,
  summariseClimbs,
  tellingLeg,
} from "./flight-comparison";

/** Corryong Cup 2026, Task 1 (Open): the route's names and roles. */
function corryong(): XCTask {
  const tp = (name: string, type?: string) => ({
    ...(type ? { type } : {}),
    radius: 1000,
    waypoint: { name, lat: -36.2, lon: 147.9 },
  });
  return {
    taskType: "CLASSIC",
    version: 1,
    earthModel: "WGS84",
    turnpoints: [
      tp("ELLIOT", "TAKEOFF"),
      tp("ELLIOT", "SSS"),
      tp("HALFWY"),
      tp("CUDGWE"),
      tp("TINTAL"),
      tp("KANGCK"),
      tp("CUDG"),
      tp("NCORGL", "ESS"),
    ],
  } as unknown as XCTask;
}

function flown(
  gate: string | null,
  crossing: string,
  reachings: string[],
): TurnpointSequenceResult {
  const at = (t: string) => new Date(`2026-01-05T${t}Z`);
  return {
    sssReaching: { taskIndex: 1, time: at(crossing) },
    ...(gate ? { startGate: { time: at(gate), index: 0 } } : {}),
    sequence: [
      { taskIndex: 1, time: at(crossing) },
      ...reachings.map((t, i) => ({ taskIndex: i + 2, time: at(t) })),
    ],
  } as unknown as TurnpointSequenceResult;
}

// The scorer's own reachings for the two pilots.
const holtkamp = flown("03:45:00", "03:46:50.426", [
  "03:54:39.042",
  "04:20:48.931",
  "04:47:31.050",
  "05:14:39.933",
  "05:26:39.584",
  "05:32:55.974",
]);
const durand = flown("04:30:00", "04:30:11.487", [
  "04:36:51.620",
  "05:00:56.790",
  "05:26:48.455",
  "05:53:56.572",
  "06:03:03.392",
  "06:07:55.133",
]);

const task = corryong();
const race = (r: TurnpointSequenceResult) => pilotRace(task, r)!;
const compared = () => compareRaces(task, race(holtkamp), race(durand))!;

const entry = (over: Partial<PilotScoreEntry>): PilotScoreEntry =>
  ({ rank: 1, comp_pilot_id: "a", pilot_name: "A", ...over }) as PilotScoreEntry;

describe("the comparison, on published scores", () => {
  it("ends on the difference between the two published times", () => {
    const cmp = compared();
    expect(cmp.behind).toBe(601);
    expect(behindWords(cmp.behind)).toBe("10:01 behind");
    expect(cmp.endsAt).toBe("goal");
    expect(
      agreesWithScores(cmp, { speed_section_time: 6476 }, { speed_section_time: 5875 }),
    ).toBe(true);
    expect(
      agreesWithScores(cmp, { speed_section_time: 6476 }, { speed_section_time: 5874 }),
    ).toBe(false);
  });

  it("runs the gap turnpoint by turnpoint, and the legs add up to it", () => {
    const cmp = compared();
    expect(cmp.legs.map((l) => [l.to, signedClock(l.behind)])).toEqual([
      ["HALFWY", "+2:47"],
      ["CUDGWE", "+4:52"],
      ["TINTAL", "+5:43"],
      ["KANGCK", "+5:43"],
      ["CUDG", "+8:37"],
      ["NCORGL", "+10:01"],
    ]);
    expect(cmp.legs.reduce((sum, l) => sum + l.lost, 0)).toBe(cmp.behind);
    expect(tellingLeg(cmp).to).toBe("CUDG");
  });

  it("is the same gap the other way round for the winner", () => {
    const cmp = compareRaces(task, race(durand), race(holtkamp))!;
    expect(cmp.behind).toBe(-601);
    expect(behindWords(cmp.behind)).toBe("10:01 ahead");
    // Nothing was lost, so it opens on the leg that gained the most.
    expect(lostWords(tellingLeg(cmp).lost)).toBe("2:54 gained");
  });

  it("stops at the last turnpoint both pilots reached", () => {
    const short = race(flown("03:45:00", "03:46:50", ["03:54:39", "04:20:49"]));
    const cmp = compareRaces(task, short, race(durand))!;
    expect(cmp.legs).toHaveLength(2);
    expect(cmp.finished).toBe(false);
    expect(cmp.endsAt).toBe("CUDGWE");
    // A published time says nothing about a pilot who did not finish.
    expect(agreesWithScores(cmp, { speed_section_time: null }, { speed_section_time: 5875 })).toBe(
      true,
    );
  });

  it("has nothing to compare before a leg was completed by both", () => {
    expect(compareRaces(task, race(flown("03:45:00", "03:46:50", [])), race(durand))).toBeNull();
    expect(pilotRace(task, { sequence: [] } as unknown as TurnpointSequenceResult)).toBeNull();
  });

  it("starts the clock at the crossing where there is no gate", () => {
    const r = race(flown(null, "03:46:50.426", ["03:54:39.042"]));
    expect(r.gated).toBe(false);
    expect(r.legs[0].seconds).toBe(469);
  });

  it("names a turnpoint the race visits twice by its place too", () => {
    const loop = corryong();
    loop.turnpoints[4].waypoint.name = "HALFWY";
    const legs = pilotRace(loop, holtkamp)!.legs;
    expect(legs[0]).toMatchObject({ from: "ELLIOT", to: "HALFWY (TP3)" });
    expect(legs[2].to).toBe("HALFWY (TP5)");
  });
});

describe("where the gap came from", () => {
  const t = (s: string) => Date.parse(`2026-01-05T${s}Z`);
  const climb = (from: string, to: string, climbRate = 2) => ({
    fromMs: t(from),
    toMs: t(to),
    gainMeters: 0,
    climbRate,
  });

  it("adds up to the gap exactly, whatever the climbs", () => {
    const cmp = compared();
    const mine = climbsInRace(cmp, "mine", [
      climb("03:46:00.2", "03:50:10.7"),
      climb("05:31:00.9", "05:40:00"),
    ]);
    const theirs = climbsInRace(cmp, "theirs", [climb("04:40:00.4", "04:55:13.5")]);
    // Cut at the crossing (03:46:50) and at goal (05:32:56).
    expect(mine.map((c) => c.seconds)).toEqual([201, 115]);
    const parts = gapParts(cmp, mine, theirs);
    expect(parts.map((p) => p.id)).toEqual(["start", "climbs", "between"]);
    expect(parts[0].lost).toBe(99);
    expect(parts.reduce((sum, p) => sum + p.lost, 0)).toBe(601);
    expect(parts[2].behind).toBe(601);
  });

  it("has no start part on a task without gates", () => {
    const a = race(flown(null, "03:46:50", ["03:54:39"]));
    const b = race(flown(null, "04:30:11", ["04:36:52"]));
    const cmp = compareRaces(task, a, b)!;
    const parts = gapParts(cmp, [], []);
    expect(parts.map((p) => p.id)).toEqual(["climbs", "between"]);
    expect(parts[1].behind).toBe(cmp.behind);
  });

  it("counts an early start as time ahead", () => {
    const early = race(flown("03:45:00", "03:44:30", ["03:54:39"]));
    const cmp = compareRaces(task, early, race(durand))!;
    const parts = gapParts(cmp, [], []);
    expect(parts[0].mine).toBe(-30);
    expect(parts[parts.length - 1].behind).toBe(cmp.behind);
  });

  it("averages climb rate over the time spent climbing", () => {
    expect(summariseClimbs([])).toEqual({ count: 0, seconds: 0, climbRate: null });
    const two = [
      { fromMs: 0, toMs: 100_000, seconds: 100, climbRate: 1 },
      { fromMs: 0, toMs: 300_000, seconds: 300, climbRate: 3 },
    ];
    expect(summariseClimbs(two).climbRate).toBe(2.5);
  });
});

describe("who is compared with whom", () => {
  const field = [
    entry({ rank: 1, comp_pilot_id: "a" }),
    entry({ rank: 2, comp_pilot_id: "b" }),
    entry({ rank: 3, comp_pilot_id: "c" }),
  ];
  it("is the winner for everyone else, and second place for the winner", () => {
    expect(pickRival(field, "c")?.comp_pilot_id).toBe("a");
    expect(pickRival(field, "a")?.comp_pilot_id).toBe("b");
    expect(pickRival([field[0]], "a")).toBeNull();
  });
  it("is never a pilot whose track was withheld", () => {
    const excluded = entry({ rank: 2, comp_pilot_id: "x", track_excluded: {} as never });
    expect(pickRival([field[0], excluded], "a")).toBeNull();
  });

  it("says why there is no comparison", () => {
    const card = { flight: holtkamp, entry: entry({ pilot_name: "Rohan" }) };
    const r = race(holtkamp);
    expect(noComparisonReason(card, r, field[0])).toBeNull();
    expect(noComparisonReason(card, null, field[0])).toContain("no valid start");
    expect(noComparisonReason(card, r, null)).toContain("nobody to compare with");
    expect(
      noComparisonReason(
        { ...card, entry: entry({ early_start_outcome: "hg_min_distance" }) },
        r,
        field[0],
      ),
    ).toContain("started too early");
    expect(noComparisonReason({ ...card, flight: null }, null, field[0])).toBeNull();
  });
});

describe("times in words", () => {
  it("prints hours only when there are some", () => {
    expect(clock(59)).toBe("0:59");
    expect(clock(6476)).toBe("1:47:56");
    expect(signedClock(-30)).toBe("−0:30");
    expect(signedClock(0)).toBe("0:00");
    expect(lostWords(0)).toBe("level");
  });
});
