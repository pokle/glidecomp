import { describe, expect, it } from "vitest";
import type { ThermalShapeSummary } from "@glidecomp/engine";
import { ROSE_R, angDiff, meanClimb, roseGeometry, shapeLocation } from "./thermal-geometry";

const band = (meanVario: number, sampleCount: number, coreRadius: number, extentRadius: number) => ({
  meanVario,
  sampleCount,
  coreRadius,
  extentRadius,
  core: { lat: -36 - sampleCount / 100, lon: 147, east: 0, north: 0 },
});
const shape = (bands: ReturnType<typeof band>[]) =>
  ({ bands, origin: { lat: -35, lon: 146 } }) as unknown as ThermalShapeSummary;

describe("thermal geometry", () => {
  it("weights the mean climb by samples", () => {
    expect(meanClimb(shape([band(1, 1, 0, 0), band(3, 3, 0, 0)]))).toBe(2.5);
    expect(meanClimb(shape([]))).toBe(0);
  });

  it("scales the rose to the widest of the extent and the core", () => {
    const g = roseGeometry(shape([band(1, 1, 100, 300), band(1, 3, 200, 250)]));
    expect(g.coreRadius).toBe(175);
    expect(g.extent).toBe(300);
    expect(g.metresPerPx).toBe(300 / ROSE_R);
    // Never smaller than 100 m across the rose's radius.
    expect(roseGeometry(shape([band(1, 1, 10, 20)])).metresPerPx).toBe(100 / ROSE_R);
  });

  it("places the column at the weighted core, or the origin without samples", () => {
    expect(shapeLocation(shape([band(1, 1, 0, 0), band(1, 3, 0, 0)])).lon).toBe(147);
    expect(shapeLocation(shape([]))).toEqual({ lat: -35, lon: 146 });
  });

  it("measures the smaller angle between two bearings", () => {
    expect(angDiff(350, 10)).toBe(20);
    expect(angDiff(90, 270)).toBe(180);
  });
});
