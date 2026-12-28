import { describe, expect, it } from "vitest";
import type { FlightEventType, IGCFix, XCTask } from "@glidecomp/engine";
import type { Bounds } from "@glidecomp/base-map/frame";
import { emphasisOf, flightGround, mapSteps } from "./flight-map";
import type { FlightLeg } from "./flight-comparison";
import type { ReportCard } from "./report-card";

const point = (name: string, lat: number, lon: number) => ({
  radius: 1000,
  waypoint: { name, lat, lon },
});
const mapTask = {
  turnpoints: [point("LAUNCH", -36, 147), point("ELM", -36.2, 147.2), point("  ", -36.4, 147)],
} as unknown as XCTask;

function card(
  items: Array<[id: string, type: FlightEventType, emphasis?: "muted"]>,
  hasTrack = true,
): Parameters<typeof mapSteps>[0] {
  return {
    mapTask,
    hasTrack,
    explanation: {
      sections: [{ items: items.map(([id, , emphasis]) => ({ id, text: id, emphasis })) }],
    } as unknown as ReportCard["explanation"],
    eventsByItem: new Map(
      items
        .filter(([, type]) => type)
        .map(([id, type]) => [
          id,
          { id, type, time: new Date(hasTrack ? 1000 : 0), latitude: -36, longitude: 147, altitude: 0, description: "" },
        ]),
    ),
  };
}

const names = (c: Parameters<typeof mapSteps>[0]) => mapSteps(c).map((s) => s.name);

describe("mapSteps", () => {
  it("names each step in a word or two, and marks what did not count as minor", () => {
    const c = card([
      ["start-crossing-0", "start_crossing", "muted"],
      ["start-crossing-1", "start_reaching"],
      ["reaching-1", "turnpoint_reaching"],
      ["reaching-2", "goal_reaching"],
      ["altitude-rejected-0", "turnpoint_reaching", "muted"],
      ["best-progress", "landing"],
    ]);
    expect(names(c)).toEqual(["Not the start", "Start", "ELM", "Goal", "Not counted", "Best distance"]);
    expect(mapSteps(c).map((s) => s.minor)).toEqual([true, false, false, false, true, false]);
  });

  it("a manual flight's best distance is where it landed, at no known time", () => {
    const [step] = mapSteps(card([["best-progress", "landing"]], false));
    expect(step).toMatchObject({ name: "Landing", timeMs: null });
  });

  it("a turnpoint with no name still has a word for it", () => {
    expect(names(card([["reaching-2", "ess_reaching"]]))[0]).toMatch(/\S/);
  });
});

describe("flightGround", () => {
  const plain = { mapTask, openDistanceLine: null, bestProgressRoute: null, steps: [] };
  const near: Bounds = { south: -36.45, north: -35.9, west: 146.9, east: 147.3 };
  const alone = flightGround(plain, null, null).bounds!;

  it("widens for a flight that leaves the task's ground, and only then", () => {
    const { bounds, flightIsFarOff } = flightGround(plain, null, near);
    expect(flightIsFarOff).toBe(false);
    expect(bounds!.south).toBeLessThanOrEqual(near.south);
    expect(bounds!.north).toBeGreaterThanOrEqual(alone.north);
    const inside = { south: -36.3, north: -36.1, west: 147.05, east: 147.1 };
    expect(flightGround(plain, null, inside).bounds).toEqual(alone);
  });

  it("stays on the task for a flight that was somewhere else", () => {
    const away = { south: -33.4, north: -33.1, west: 147.9, east: 148.3 };
    expect(flightGround(plain, null, away)).toEqual({ bounds: alone, flightIsFarOff: true });
  });

  it("holds the whole of the line an open distance is measured by", () => {
    const end = { lat: -35.2, lon: 147.9 };
    const line = { pilotName: "", origin: { lat: -36, lon: 147 }, end, distance: 1 };
    const { bounds } = flightGround({ ...plain, openDistanceLine: line }, null, null);
    expect(bounds!.north).toBeGreaterThanOrEqual(end.lat);
    expect(bounds!.east).toBeGreaterThanOrEqual(end.lon);
  });
});

describe("emphasisOf", () => {
  const fixes = Array.from({ length: 11 }, (_, i) => ({ time: i * 1000 })) as unknown as IGCFix[];
  const leg = { number: 2, fromMs: 3000, toMs: 6000 } as FlightLeg;
  const nothing = { leg: null, moment: null, tracing: false };

  it("nothing chosen brings out nothing", () => {
    expect(emphasisOf(fixes, nothing)).toBeNull();
    expect(emphasisOf(null, { ...nothing, leg })).toBeNull();
  });

  it("a leg picked is brought out, and a moment on a chart does not undo it", () => {
    const out = { from: 3, to: 6, leg };
    expect(emphasisOf(fixes, { ...nothing, leg })).toEqual(out);
    expect(emphasisOf(fixes, { leg, moment: 9, tracing: false })).toEqual(out);
  });

  it("after a step or the slider, it is the flight up to that moment", () => {
    expect(emphasisOf(fixes, { leg, moment: 9, tracing: true })).toEqual({ from: 0, to: 9, leg: null });
    expect(emphasisOf(fixes, { ...nothing, moment: 4 })).toEqual({ from: 0, to: 4, leg: null });
  });
});
