import { describe, expect, test } from "vitest";
import { crosses, labelBox, overlaps } from "./label-geometry";
import { placeRingLabels, type RingLabelOptions, type RingLabelRequest } from "./open-distance-ring-labels";

const FS = 7.5;
const CENTRE = { x: 100, y: 300 };
const ring = (value: number): RingLabelRequest => {
  const text = `${value} km`;
  return { value, radius: value * 4, text, width: text.length * FS * 0.55 };
};
/** A point `distance` from the launch, `degrees` clockwise of east (y is down). */
const out = (degrees: number, distance: number) => ({
  x: CENTRE.x + Math.cos((degrees * Math.PI) / 180) * distance,
  y: CENTRE.y + Math.sin((degrees * Math.PI) / 180) * distance,
});
/** Two straight flights east and north-east of the launch, 300 and 200 out. */
const EAST = [CENTRE, out(0, 300)];
const NORTH_EAST = [CENTRE, out(-30, 200)];
const options = (over: Partial<RingLabelOptions> = {}): RingLabelOptions => ({
  width: 600,
  height: 600,
  fontSize: FS,
  centre: CENTRE,
  field: [EAST, NORTH_EAST],
  ends: [EAST[1], NORTH_EAST[1]],
  marks: [CENTRE],
  avoid: [],
  ...over,
});
/** A figure's angle from the launch, clockwise of east. */
const angleOf = (label: { x: number; y: number }) =>
  (Math.atan2(label.y - FS * 0.34 - CENTRE.y, label.x - CENTRE.x) * 180) / Math.PI;

describe("placeRingLabels", () => {
  test("a ring's figure sits on the ring, just outside the field, and every figure on the same side", () => {
    const rings = [10, 20, 30, 40].map(ring);
    const labels = placeRingLabels(rings, options());
    expect(labels.every((l) => l != null)).toBe(true);
    const angles = labels.map((l) => angleOf(l!));
    // Every figure is outside the field (east to 30° north of it), all on
    // one side of it.
    const south = angles.every((a) => a > 0);
    const north = angles.every((a) => a < -30);
    expect(south || north).toBe(true);
    for (const [i, l] of labels.entries()) {
      // On its own ring: the baseline sits across it.
      expect(Math.hypot(l!.x - CENTRE.x, l!.y - FS * 0.34 - CENTRE.y)).toBeCloseTo(rings[i].radius, 5);
      // Clear of both flights, and close beside the nearer one: no further
      // round the ring than its own width and a little.
      for (const line of [EAST, NORTH_EAST]) expect(crosses(l!.box, line[0], line[1])).toBe(false);
      const edge = south ? 0 : -30;
      const arc = (Math.abs(angles[i] - edge) * Math.PI * rings[i].radius) / 180;
      expect(arc).toBeLessThan(rings[i].width / 2 + FS * 2);
    }
    // No two figures over each other.
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) expect(overlaps(a!.box, b!.box)).toBe(false);
    }
  });

  test("a ring no flight reaches has its figure on the field's line", () => {
    // Both flights stop short of 100 (radius 400); the field points 15° north of east.
    const [label] = placeRingLabels([ring(100)], options());
    expect(angleOf(label!)).toBeCloseTo(-15, 0);
  });

  test("a figure keeps clear of what is already lettered, and does not sit across a leader", () => {
    const rings = [20, 30].map(ring);
    const free = placeRingLabels(rings, options());
    // A pilot's name where the 20 km figure went, and a leader through where
    // the 30 km figure went.
    const name = labelBox(free[0]!.x - 10, free[0]!.y, 60, FS, "start");
    const leader = [
      { x: free[1]!.x - 30, y: free[1]!.y - 3 },
      { x: free[1]!.x + 30, y: free[1]!.y - 3 },
    ];
    const moved = placeRingLabels(rings, options({ avoid: [name], lines: [leader] }));
    expect(moved[0]).not.toBeNull();
    expect(overlaps(moved[0]!.box, name)).toBe(false);
    expect(moved[1]).not.toBeNull();
    expect(crosses(moved[1]!.box, leader[0], leader[1])).toBe(false);
  });

  test("a leader is not the field's edge: a figure stays by the tracks, not out along a long leader", () => {
    // A leader from a dot on the east flight, inside the 30 km ring, out to a
    // name at the foot of the frame: it crosses that ring far round to the south.
    const leader = [out(0, 80), { x: 120, y: 590 }];
    const near = placeRingLabels([ring(30)], options());
    const withLeader = placeRingLabels([ring(30)], options({ lines: [leader] }));
    expect(withLeader[0]).toEqual(near[0]);
  });

  test("with no flights there is no field to be beside, and nothing is placed", () => {
    expect(placeRingLabels([ring(10), ring(20)], options({ field: [], ends: [] }))).toEqual([null, null]);
  });
});
