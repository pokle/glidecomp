import { describe, expect, it } from "vitest";
import { censusIntro, signedClimb } from "./thermal-text";

const text = (ms: number) => `${ms.toFixed(1)} m/s`;

describe("signedClimb", () => {
  it("always shows the sign, and never -0.0", () => {
    expect(signedClimb(1.24, text)).toBe("+1.2 m/s");
    expect(signedClimb(-0.6, text)).toBe("-0.6 m/s");
    expect(signedClimb(-0.04, text)).toBe("+0.0 m/s");
  });
});

describe("censusIntro", () => {
  it("says how many of the day's thermals it shows", () => {
    expect(censusIntro(10, 40)).toMatch(/^The 10 most-shared of the 40 thermals/);
    expect(censusIntro(1, 1)).toMatch(/^1 thermal that two or more pilots used, rebuilt/);
    expect(censusIntro(7, 7)).toMatch(/^7 thermals that two or more pilots used, each/);
  });
});
