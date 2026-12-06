// @vitest-environment node
import { describe, expect, test } from "vitest";
import type { TrackFix } from "@glidecomp/engine";
import { readTraces, simplifyLine, traceToleranceMetres } from "./open-distance-traces";
import { bundleOf } from "../../results-record/test-fixture";

/** A climb in circles over the launch, then a straight glide north-east. */
function flight(lat0: number, lon0: number): TrackFix[] {
  const fixes: TrackFix[] = [];
  let t = 1_700_000_000;
  for (let i = 0; i < 360; i++) {
    const a = (i / 30) * 2 * Math.PI;
    fixes.push({ lat: lat0 + 0.001 * Math.sin(a), lon: lon0 + 0.001 * Math.cos(a), alt: 500 + i, t: t++ });
  }
  for (let i = 0; i < 1800; i++) {
    fixes.push({ lat: lat0 + i * 0.0002, lon: lon0 + i * 0.0002, alt: 860, t: t++ });
  }
  return fixes;
}

describe("readTraces", () => {
  test("gives each pilot's track back in degrees, under their public id", async () => {
    const a = flight(-35.86, 142.89);
    const b = flight(-35.9, 142.8);
    const traces = await readTraces(
      await bundleOf([
        { id: "p1", name: "Ada Farflight", fixes: a },
        { id: "p2", name: "Ben Nearby", fixes: b },
      ]),
      5
    );
    expect(traces.map((t) => [t.id, t.name])).toEqual([
      ["p1", "Ada Farflight"],
      ["p2", "Ben Nearby"],
    ]);
    const [p1] = traces;
    // The ends survive exactly (to float32 on a plane a few km across).
    expect(p1.points[0]).toBeCloseTo(a[0].lat, 6);
    expect(p1.points[1]).toBeCloseTo(a[0].lon, 6);
    expect(p1.points.at(-2)).toBeCloseTo(a.at(-1)!.lat, 6);
    expect(p1.points.at(-1)).toBeCloseTo(a.at(-1)!.lon, 6);
    // The straight glide is one segment; the circles keep their shape.
    expect(p1.points.length / 2).toBeLessThan(a.length / 10);
    expect(p1.points.length / 2).toBeGreaterThan(20);
  });
});

describe("simplifyLine", () => {
  test("keeps the ends, drops what lies on a straight line, keeps a turn back", () => {
    expect(simplifyLine([0, 0, 1, 0, 2, 0, 3, 0, 10, 0], 0.5)).toEqual([0, 0, 10, 0]);
    // Out and back: the far end is the point a reader must see.
    expect(simplifyLine([0, 0, 5, 0, 10, 0, 5, 0, 0, 0], 0.5)).toEqual([0, 0, 10, 0, 0, 0]);
    expect(simplifyLine([0, 0], 1)).toEqual([0, 0]);
  });

  test("a tolerance never below what a GPS fix means", () => {
    expect(traceToleranceMetres(0)).toBe(5);
    expect(traceToleranceMetres(100_000)).toBe(50);
  });
});
