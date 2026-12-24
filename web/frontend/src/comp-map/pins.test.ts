import { describe, expect, test } from "vitest";
import { nearestPin, PIN_PX, placePins, type Landing } from "./pins";

const at = (rank: number, x: number, y: number): Landing => ({ id: `p${rank}`, rank, name: `Pilot ${rank}`, x, y });
const labels = (pins: ReturnType<typeof placePins>) => pins.map((p) => p.label);

describe("placePins", () => {
  test("a pin for each pilot with room, in the order of their places", () => {
    const pins = placePins({ landings: [at(2, 100, 0), at(1, 0, 0)], goal: null, pxPerUnit: 1 });
    expect(labels(pins)).toEqual(["1", "2"]);
  });

  test("pilots too near each other are one pin, named by the best placed", () => {
    const pins = placePins({ landings: [at(9, 4, 0), at(3, 0, 0), at(5, 200, 0)], goal: null, pxPerUnit: 1 });
    expect(labels(pins)).toEqual(["3 +1", "5"]);
    expect(pins[0].pilots.map((p) => p.rank)).toEqual([3, 9]);
    // On a wider screen they come apart.
    expect(placePins({ landings: [at(9, 4, 0), at(3, 0, 0)], goal: null, pxPerUnit: 10 })).toHaveLength(2);
  });

  test("no two pins are left touching, however they join", () => {
    const row = Array.from({ length: 60 }, (_, i) => at(i + 1, (i * 37) % 300, (i * 53) % 200));
    const pins = placePins({ landings: row, goal: null, pxPerUnit: 1 });
    expect(pins.flatMap((p) => p.pilots)).toHaveLength(60);
    for (const a of pins)
      for (const b of pins)
        if (a !== b) expect(Math.abs(a.x - b.x) >= PIN_PX || Math.abs(a.y - b.y) >= PIN_PX).toBe(true);
  });

  test("goal is one pin, and a pilot who landed just short is not in it", () => {
    const goal = { x: 50, y: 50, ids: new Set(["p1", "p2"]) };
    const pins = placePins({ landings: [at(1, 51, 50), at(2, 0, 0), at(3, 52, 50)], goal, pxPerUnit: 1 });
    expect(labels(pins)).toEqual(["2 in goal", "3"]);
    expect(pins[0]).toMatchObject({ kind: "goal", x: 50, y: 50 });
  });

  test("goal's flag goes under its place when a pin is in the way above", () => {
    const goal = { x: 50, y: 50, ids: new Set(["p1"]) };
    expect(placePins({ landings: [at(1, 0, 0)], goal, pxPerUnit: 1 })[0].drop).toBeLessThan(0);
    expect(placePins({ landings: [at(1, 0, 0), at(2, 50, 20)], goal, pxPerUnit: 1 })[0].drop).toBeGreaterThan(0);
  });

  test("the chosen pilot stands alone, last, so on top", () => {
    const pins = placePins({ landings: [at(3, 0, 0), at(5, 2, 0), at(9, 4, 0)], goal: null, selectedId: "p5", pxPerUnit: 1 });
    expect(labels(pins)).toEqual(["3 +1", "5"]);
    const goal = { x: 50, y: 50, ids: new Set(["p3"]) };
    const home = placePins({ landings: [at(3, 0, 0)], goal, selectedId: "p3", pxPerUnit: 1 });
    expect(labels(home)).toEqual(["1 in goal", "3"]);
    expect(home[1]).toMatchObject({ x: 50, y: 50 });
  });
});

test("nearestPin", () => {
  const pins = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  expect(nearestPin(pins, { x: 60, y: 0 }, Infinity)).toBe(1);
  expect(nearestPin(pins, { x: 60, y: 0 }, 32)).toBeNull();
  expect(nearestPin([], { x: 0, y: 0 }, Infinity)).toBeNull();
});
