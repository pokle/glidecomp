import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { XCTask } from "@glidecomp/engine";
import { TurnpointsTable } from "./TurnpointsTable";
import type { TaskWind } from "./task-wind";

const wind: TaskWind = {
  fromDeg: 312,
  speedKmh: 15.6,
  hours: 10,
  fromMs: Date.UTC(2027, 0, 2, 0),
  toMs: Date.UTC(2027, 0, 2, 10),
  level: "flying",
  heightM: 1457,
};

function tp(name: string, lat: number, lon: number, radius: number, type?: "TAKEOFF" | "SSS" | "ESS") {
  return { type, radius, waypoint: { name, lat, lon } };
}

const ELLIOT = [-36.185833, 147.976667] as const;
const L01 = [-36.161463, 147.954483] as const;

function race(turnpoints: XCTask["turnpoints"]): XCTask {
  return { taskType: "CLASSIC", version: 1, turnpoints, sss: { type: "RACE", direction: "EXIT" } };
}

/** The Corryong practice route: the ESS is 39 m past the start, and the goal
 *  is the ESS's own cylinder. */
const practice = race([
  tp("ELLIOT", ...ELLIOT, 1000, "TAKEOFF"),
  tp("ELLIOT", ...ELLIOT, 3000, "SSS"),
  tp("L01", ...L01, 400, "ESS"),
  tp("L01", ...L01, 400),
]);

const text = (task: XCTask, w: TaskWind | null = wind) =>
  renderToStaticMarkup(createElement(TurnpointsTable, { xctsk: task, wind: w, timezone: "Australia/Melbourne" }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

const readings = (s: string) => s.match(/headwind head|tailwind tail|crosswind cross/g) ?? [];

describe("TurnpointsTable's leg wind", () => {
  it("states no wind for a leg too short to have a direction", () => {
    const out = text(practice);
    // The one real leg. The 39 m step back to the ESS read "tail", and the
    // zero-length leg to the goal "cross".
    expect(readings(out)).toEqual(["headwind head"]);
    expect(out).toContain("Legs under 0.5 km show none.");
  });

  it("says what the wind is, once, and nothing about short legs when there are none", () => {
    const out = text(race([tp("ELLIOT", ...ELLIOT, 400, "TAKEOFF"), tp("L01", ...L01, 400)]));
    expect(readings(out)).toEqual(["headwind head"]);
    expect(out).toContain("One modelled wind for 11:00–21:00 GMT+11: 16 km/h from 312°, at about 1457 m. Each leg");
    expect(out).not.toContain("show none");
  });

  it("drops the column when every leg is too short", () => {
    const out = text(race([tp("L01", ...L01, 400, "TAKEOFF"), tp("L01", ...L01, 400)]));
    expect(out).not.toContain("Leg Wind");
    expect(out).not.toContain("modelled wind");
  });
});
