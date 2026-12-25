import { describe, expect, it } from "vitest";
import type { IGCFix } from "@glidecomp/engine";
import { placeMarks } from "../charts/FlightProfile";
import { gapDomain } from "../charts/GapBar";
import { clockTicks, flightProfile, groundAt, groundRuns, heights } from "./flight-profile";

const T0 = Date.parse("2026-01-05T03:00:00Z");

/** A glide east from 2000 m at 12 m/s, one fix every `interval` seconds. */
function glide(count: number, interval: number): IGCFix[] {
  return Array.from({ length: count }, (_, i) => ({
    time: T0 + i * interval * 1000,
    latitude: -36.2,
    longitude: 147.9 + (i * interval * 12) / 90_000,
    pressureAltitude: 2000 - i * interval,
    gnssAltitude: 2000 - i * interval,
    valid: true,
  })) as unknown as IGCFix[];
}

describe("flightProfile", () => {
  it("runs from take-off to landing with the ground sampled between", () => {
    const fixes = glide(600, 1);
    const p = flightProfile(fixes)!;
    expect(p.coarseSeconds).toBeNull();
    expect(p.ground[0].ms).toBe(fixes[p.fromIndex].time);
    expect(p.ground[p.ground.length - 1].ms).toBe(fixes[p.toIndex].time);
    expect(p.topIndex).toBe(p.fromIndex);
    expect(heights(fixes, 0, 1)).toEqual([
      [T0, 2000],
      [T0 + 1000, 1999],
    ]);
  });

  it("claims no climbs from a logger that records too seldom", () => {
    const p = flightProfile(glide(120, 10))!;
    expect(p.coarseSeconds).toBe(10);
    expect(p.climbs).toEqual([]);
  });

  it("draws nothing for a track with nothing in it", () => {
    expect(flightProfile([])).toBeNull();
    expect(flightProfile(glide(1, 1))).toBeNull();
  });
});

describe("the ground", () => {
  const samples = [0, 10, 20, 30, 40].map((ms) => ({ ms, lat: 0, lon: 0 }));

  it("breaks where a height is unknown, and never where it is zero", () => {
    const runs = groundRuns(samples, [0, 100, null, 50, 0]);
    expect(runs).toEqual([
      [
        [0, 0],
        [10, 100],
      ],
      [
        [30, 50],
        [40, 0],
      ],
    ]);
    expect(groundAt(runs, 5)).toBe(50);
    expect(groundAt(runs, 0)).toBe(0);
    expect(groundAt(runs, 20)).toBeNull();
  });

  it("is absent when no tile answered", () => {
    expect(groundRuns(samples, samples.map(() => null))).toEqual([]);
  });
});

describe("clockTicks", () => {
  const minutes = (n: number) => n * 60_000;
  it("takes the finest round step that fits", () => {
    expect(clockTicks([T0, T0 + minutes(120)], 5)).toHaveLength(5);
    expect(clockTicks([T0 + 1, T0 + minutes(9)], 1)).toEqual([T0 + minutes(5)]);
    expect(clockTicks([T0, T0 + minutes(120)], 5)[1]).toBe(T0 + minutes(30));
  });
});

describe("placeMarks", () => {
  it("keeps the last turnpoint, and leaves out a name with no room", () => {
    const at = (x: number, label: string) => ({ x, label });
    const placed = placeMarks(
      [at(100, "Start"), at(102, "ALPHA"), at(104, "BRAVO"), at(106, "GOAL")],
      13,
      [40, 320],
    );
    expect(placed.map((m) => m.row)).toEqual([1, null, null, 0]);
  });
  it("copes with one mark and none", () => {
    expect(placeMarks([], 13, [0, 100])).toEqual([]);
    expect(placeMarks([{ x: 0, label: "Start" }], 13, [0, 100])[0]).toMatchObject({
      row: 0,
      textX: 0,
    });
  });
});

describe("gapDomain", () => {
  it("always holds zero, and is never empty", () => {
    expect(gapDomain([99, 601])).toEqual([0, 601]);
    expect(gapDomain([-54, 448])).toEqual([-54, 448]);
    expect(gapDomain([0, 0])).toEqual([0, 1]);
  });
});
