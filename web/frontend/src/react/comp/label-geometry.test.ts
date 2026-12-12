import { describe, expect, test } from "vitest";
import { TEXT_EXTENT, crosses, labelBox, segmentsCross } from "./label-geometry";

describe("segmentsCross", () => {
  test("crossing, apart, and meeting at an end", () => {
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBe(false);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 })).toBe(false);
  });
});

describe("crosses", () => {
  const box = { x0: 10, y0: 10, x1: 20, y1: 20 };
  test("a segment through, beside, and ending short of a box", () => {
    expect(crosses(box, { x: 0, y: 15 }, { x: 30, y: 15 })).toBe(true);
    expect(crosses(box, { x: 0, y: 25 }, { x: 30, y: 25 })).toBe(false);
    expect(crosses(box, { x: 0, y: 15 }, { x: 5, y: 15 })).toBe(false);
    expect(crosses(box, { x: 15, y: 0 }, { x: 15, y: 12 })).toBe(true);
  });
});

describe("labelBox", () => {
  test("a label with its halo reaches past its ends, and lower", () => {
    expect(labelBox(100, 50, 40, 10, "middle")).toEqual({ x0: 78.5, x1: 121.5, y0: 42, y1: 52.8 });
  });

  test("the text alone has no padding", () => {
    expect(labelBox(100, 50, 40, 10, "start", TEXT_EXTENT)).toEqual({
      x0: 100,
      x1: 140,
      y0: 41.8,
      y1: 52.6,
    });
    expect(labelBox(100, 50, 40, 10, "end", TEXT_EXTENT).x0).toBe(60);
  });
});
