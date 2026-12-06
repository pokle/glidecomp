import { describe, expect, test } from "vitest";
import { crosses, labelBox, overlaps, placeFlightLabels, segmentsCross, type FlightLabelRequest } from "./flight-labels";

const FS = 7;
/** A label's width at FS: a fixed advance per character is enough here. */
const request = (id: string, x: number, y: number, text = `Pilot ${id} · 12.3 km`): FlightLabelRequest => ({
  id,
  text,
  width: text.length * FS * 0.55,
  point: { x, y },
});
const options = (marks: Array<{ x: number; y: number }>) => ({
  width: 600,
  height: 400,
  fontSize: FS,
  origin: { x: 300, y: 200 },
  avoid: [],
  marks,
  gap: 4,
});

describe("placeFlightLabels", () => {
  test("a lone flight is named beside its dot, on the side away from the launch", () => {
    const [label] = placeFlightLabels([request("a", 450, 200)], options([{ x: 450, y: 200 }]));
    expect(label.leader).toBeNull();
    expect(label.anchor).toBe("start");
    expect(label.x).toBeGreaterThan(450);
    expect(label.box.x0).toBeGreaterThan(450);

    const [west] = placeFlightLabels([request("b", 150, 200)], options([{ x: 150, y: 200 }]));
    expect(west.anchor).toBe("end");
    expect(west.box.x1).toBeLessThan(150);
  });

  test("every flight of a crowded field is named, none over another", () => {
    // Twenty dots in a tight clump: nowhere near room beside each one.
    const requests = Array.from({ length: 20 }, (_, i) => request(`p${i}`, 400 + (i % 5) * 3, 180 + Math.floor(i / 5) * 3));
    const labels = placeFlightLabels(requests, options(requests.map((r) => r.point)));
    expect(labels.map((l) => l.id)).toEqual(requests.map((r) => r.id));
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) expect(overlaps(a.box, b.box)).toBe(false);
      // Inside the frame.
      expect(a.box.x0).toBeGreaterThanOrEqual(0);
      expect(a.box.x1).toBeLessThanOrEqual(600);
      expect(a.box.y0).toBeGreaterThanOrEqual(0);
      expect(a.box.y1).toBeLessThanOrEqual(400);
    }
    // Most went to a column at the edge, each with a leader to its own dot.
    const led = labels.filter((l) => l.leader);
    expect(led.length).toBeGreaterThan(10);
    for (const l of led) expect(l.leader!.to).toEqual(requests.find((r) => r.id === l.id)!.point);
  });

  test("a leader to a place near its dot crosses no other leader and no other name", () => {
    // Two strings of dots from the launch, close enough to need leaders.
    const requests = Array.from({ length: 24 }, (_, i) =>
      request(`p${i}`, 320 + (i >> 1) * 9 + (i % 2) * 6, 190 - (i >> 1) * 7 + (i % 2) * 5)
    );
    const labels = placeFlightLabels(requests, options(requests.map((r) => r.point)));
    // An edge column is the last resort, and its leaders may have to cross.
    const near = labels.filter((l) => l.leader && l.box.x0 > 4 && l.box.x1 < 596);
    expect(near.length).toBeGreaterThan(8);
    // Short of the last few points, where the dots are drawn over it.
    const trimmed = (l: (typeof labels)[number]) => {
      const { from, to } = l.leader!;
      const t = 3 / Math.hypot(from.x - to.x, from.y - to.y);
      return { from, to: { x: to.x + (from.x - to.x) * t, y: to.y + (from.y - to.y) * t } };
    };
    for (const [i, a] of near.entries()) {
      const la = trimmed(a);
      for (const b of near.slice(i + 1)) {
        const lb = trimmed(b);
        expect(segmentsCross(la.from, la.to, lb.from, lb.to)).toBe(false);
      }
      for (const other of labels) {
        if (other.id !== a.id) expect(crosses(other.box, la.from, la.to)).toBe(false);
      }
    }
  });

  test("a crowd's names go round the crowd before out to the edge", () => {
    // A line of dots strung out from the launch, as a field is.
    const requests = Array.from({ length: 12 }, (_, i) => request(`p${i}`, 320 + i * 8, 190 - i * 6));
    const labels = placeFlightLabels(requests, options(requests.map((r) => r.point)));
    for (const l of labels) {
      const p = requests.find((r) => r.id === l.id)!.point;
      // Nobody is sent to a column at the frame's edge.
      expect(l.box.x0 > 4 && l.box.x1 < 596).toBe(true);
      if (l.leader) expect(Math.hypot(l.leader.from.x - p.x, l.leader.from.y - p.y)).toBeLessThan(120);
    }
  });

  test("a label covers no other flight's dot when it has a choice", () => {
    // B sits just east of A, so A's label goes another way.
    const a = request("a", 400, 200);
    const b = request("b", 412, 200);
    const labels = placeFlightLabels([a, b], options([a.point, b.point]));
    const boxA = labels[0].box;
    expect(b.point.x > boxA.x0 && b.point.x < boxA.x1 && b.point.y > boxA.y0 && b.point.y < boxA.y1).toBe(false);
  });

  test("keeps clear of what is already lettered", () => {
    const avoid = [labelBox(406, 202, 80, FS, "start")];
    const [label] = placeFlightLabels([request("a", 400, 200)], { ...options([{ x: 400, y: 200 }]), avoid });
    expect(overlaps(label.box, avoid[0])).toBe(false);
  });
});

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
