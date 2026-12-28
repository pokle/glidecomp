import { describe, expect, it } from "vitest";
import type { IGCFix } from "@glidecomp/engine";
import { flightEnds, flightLine as lineOf } from "./flight-line";
import { frameFor } from "./layout";

const frame = frameFor({ south: -36.3, west: 147.8, north: -36.0, east: 148.1 });
const T0 = Date.UTC(2026, 0, 5, 3);
const fix = (second: number, lat: number, lon: number, altitude: number) =>
  ({ time: T0 + second * 1000, latitude: lat, longitude: lon, gnssAltitude: altitude, pressureAltitude: altitude, valid: true }) as IGCFix;

const flightLine = (on: typeof frame, fixes: IGCFix[], detail: number) => lineOf(on, fixes, flightEnds(fixes), detail);

/** East along a line, one fix every ten seconds, a kilometre or so apart. */
const flight = Array.from({ length: 20 }, (_, i) => fix(i * 10, -36.15, 147.85 + i * 0.01, 1500 + i * 10));
const corners = (d: string) => d.split(/[ML]/).filter(Boolean).map((p) => p.split(" ").map(Number));

describe("flightLine", () => {
  const line = flightLine(frame, flight, 0.5)!;

  it("draws the whole flight, and any part of it between exact ends", () => {
    expect([line.first, line.last]).toEqual([0, 19]);
    const whole = corners(line.path(0, 19));
    const part = corners(line.path(5, 9));
    expect(whole[0][0]).toBeCloseTo(line.at(0).x, 0);
    expect(whole.at(-1)![0]).toBeCloseTo(line.at(19).x, 0);
    expect(part[0][0]).toBeCloseTo(line.at(5).x, 0);
    expect(part.at(-1)![0]).toBeCloseTo(line.at(9).x, 0);
    // Every corner between, and none twice as far or outside.
    const xs = part.map(([px]) => px);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(5);
  });

  it("keeps a part's ends exact where the line itself was thinned", () => {
    const coarse = flightLine(frame, flight, 100)!;
    const part = corners(coarse.path(7, 8));
    expect(part[0][0]).toBeCloseTo(coarse.at(7).x, 0);
    expect(part.at(-1)![0]).toBeCloseTo(coarse.at(8).x, 0);
  });

  it("makes a dot of one moment, and nothing of a part outside the flight", () => {
    expect(corners(line.path(4, 4))).toHaveLength(2);
    expect(line.path(30, 40)).toBe("");
    expect(line.path(9, 5)).toBe("");
  });

  it("finds the nearest moment, within a stretch when one is given", () => {
    const at = line.at(12);
    expect(line.nearest({ x: at.x, y: at.y + 3 })).toEqual({ index: 12, distance: 3 });
    expect(line.nearest(at, 2, 6).index).toBe(6);
  });

  it("leaves out the drive home", () => {
    const parked = Array.from({ length: 40 }, (_, i) => fix(200 + i * 10, -36.15, 148.04, 300));
    const drive = Array.from({ length: 10 }, (_, i) => fix(610 + i * 10, -36.15 - i * 0.01, 148.04, 300));
    const all = flightLine(frame, [...flight, ...parked, ...drive], 0.5)!;
    expect(all.last).toBeLessThan(25);
    // A moment in the car is shown where the flight ended.
    expect(all.at(65)).toEqual(all.at(all.last));
  });

  it("is null for a tracklog with nothing to draw", () => {
    expect(flightLine(frame, flight.slice(0, 1), 0.5)).toBeNull();
  });
});
