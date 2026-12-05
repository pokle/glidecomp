import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { XCTask } from "@glidecomp/engine";
import { OpenDistanceDiagram } from "./OpenDistanceDiagram";

const task = {
  taskType: "OPEN-DISTANCE",
  version: 1,
  turnpoints: [
    { type: "TAKEOFF", radius: 5000, waypoint: { name: "JILJIL", lat: -35.86, lon: 142.89 } },
  ],
} as unknown as XCTask;

const waypoints = [
  { name: "Sea Lake", lat: -35.5, lon: 142.85 },
  { name: "Swan Hill", lat: -35.34, lon: 143.55 },
  { name: "Donald", lat: -36.37, lon: 142.98 },
];

const flights = [
  { id: "a", name: "Ada Farflight", distanceM: 89200, lat: -35.33, lon: 143.62 },
  { id: "b", name: "Ben Nearby", distanceM: 30000, lat: -35.65, lon: 143.15 },
];

/**
 * The task page is server-rendered, so the diagram has to draw with no
 * browser at all, and draw the same thing twice.
 */
describe("OpenDistanceDiagram on the server", () => {
  it("renders the launch, the landmarks and the rings with nothing measured", () => {
    const html = renderToString(createElement(OpenDistanceDiagram, { task, waypoints }));
    expect(html).toContain('data-view="full"');
    expect(html).toContain("Sea Lake");
    expect(html).toContain("JILJIL");
    expect(html).toMatch(/aria-label="Open distance from JILJIL: fly in any direction, as far as you can\. 3 waypoints shown, with rings out to \d+ km\."/);
  });

  it("states the wind and the furthest flight in its name", () => {
    const html = renderToString(
      createElement(OpenDistanceDiagram, { task, waypoints, wind: { fromDeg: 225, speedKmh: 24 }, flights })
    );
    expect(html).toContain('data-view="downwind"');
    expect(html).toContain("Wind 24 km/h from 225°.");
    expect(html).toContain("2 flights drawn; the furthest is Ada Farflight, 89.2 km.");
    // The landmark upwind of the launch is out of the frame.
    expect(html).not.toContain("Donald");
  });

  it("gives the same markup twice", () => {
    const render = () =>
      renderToString(
        createElement(OpenDistanceDiagram, { task, waypoints, wind: { fromDeg: 225, speedKmh: 24 }, flights })
      );
    expect(render()).toBe(render());
  });
});
