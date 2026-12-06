import { describe, expect, it } from "vitest";
import { localEastNorth, type XCTask } from "@glidecomp/engine";
import {
  bearingDifference,
  buildOpenDistanceDiagram,
  type OpenDistanceDiagramOptions,
  type OpenDistanceFlight,
  type OpenDistanceWaypoint,
} from "./open-distance-diagram-layout";
import { crosses, labelBox } from "./label-geometry";

const BOX: OpenDistanceDiagramOptions = {
  width: 540,
  height: 380,
  padding: 34,
  labelFontSize: 13,
  dotRadius: 3.4,
  ringUnitMetres: 1000,
  ringLabel: (value) => `${value} km`,
  flightLabel: (flight) => `${flight.name} · ${(flight.distanceM / 1000).toFixed(1)} km`,
};

const LAUNCH = { lat: -35.86, lon: 142.89 };

function task(radius = 5000): XCTask {
  return {
    taskType: "OPEN-DISTANCE",
    version: 1,
    turnpoints: [{ type: "TAKEOFF", radius, waypoint: { name: "JILJIL", ...LAUNCH } }],
  } as unknown as XCTask;
}

/** A point `km` from the launch on `bearing`, near enough for a layout test. */
function at(name: string, bearing: number, km: number): OpenDistanceWaypoint {
  const rad = (bearing * Math.PI) / 180;
  return {
    name,
    lat: LAUNCH.lat + (Math.cos(rad) * km) / 110.95,
    lon: LAUNCH.lon + (Math.sin(rad) * km) / 90.3,
  };
}

/** Twelve landmarks all round the launch, the furthest 140 km to the north-east. */
const AROUND: OpenDistanceWaypoint[] = [
  at("North", 0, 60),
  at("Farthest", 45, 140),
  at("NorthEast", 50, 80),
  at("East", 90, 100),
  at("EastNear", 80, 30),
  at("SouthEast", 135, 90),
  at("South", 180, 70),
  at("SouthWest", 225, 110),
  at("West", 270, 80),
  at("NorthWest", 315, 100),
  at("NNE", 20, 120),
  at("ENE", 70, 125),
];

/** A track given as [lat, lon, …], in metres east and north of the launch. */
function metres(latLon: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < latLon.length; i += 2) {
    const { east, north } = localEastNorth(LAUNCH.lat, LAUNCH.lon, latLon[i], latLon[i + 1]);
    out.push(east, north);
  }
  return out;
}

function flight(id: string, bearing: number, km: number): OpenDistanceFlight {
  const p = at(id, bearing, km + 5);
  return { id, name: id, distanceM: km * 1000, lat: p.lat, lon: p.lon };
}

describe("buildOpenDistanceDiagram", () => {
  it("returns null without a usable take-off", () => {
    expect(
      buildOpenDistanceDiagram(
        { task: { turnpoints: [] } as unknown as XCTask, waypoints: [], windFromDeg: null, flights: [] },
        BOX
      )
    ).toBeNull();
  });

  it("shows the full circle, and every waypoint, with no wind and no flights", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: null, flights: [] },
      BOX
    )!;
    expect(layout.view).toBe("full");
    expect(layout.waypoints).toHaveLength(AROUND.length);
    expect(layout.flights).toHaveLength(0);
    expect(layout.bestLabel).toBeNull();
  });

  it("runs the rings out to the furthest waypoint, measured from the cylinder edge", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: null, flights: [] },
      BOX
    )!;
    const majors = layout.rings.filter((r) => r.major);
    // 140 km from the centre is 135 km from the edge of a 5 km cylinder.
    expect(layout.reach).toBeGreaterThanOrEqual(135);
    expect(layout.reach - majors[majors.length - 1].value).toBe(0);
    expect(layout.reach).toBeLessThan(135 + (majors[1].value - majors[0].value));
    // A ring's radius is the cylinder's plus its distance: a line of equal score.
    const first = majors[0];
    expect(first.radius).toBeCloseTo((5000 + first.value * 1000) / layout.metresPerUnit, 1);
  });

  it("opens downwind: the launch sits on the upwind side of the frame", () => {
    // Wind from the south-west, so the day goes north-east.
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [] },
      BOX
    )!;
    expect(layout.view).toBe("downwind");
    expect(layout.launch.center.x).toBeLessThan(BOX.width / 2);
    expect(layout.launch.center.y).toBeGreaterThan(BOX.height / 2);
    // Every landmark within 45° of downwind is in view; the upwind ones are not.
    const names = layout.waypoints.map((w) => w.name);
    for (const name of ["Farthest", "NorthEast", "NNE", "ENE", "North", "East", "EastNear"]) {
      expect(names).toContain(name);
    }
    expect(names).not.toContain("SouthWest");
  });

  it("is drawn at a larger scale downwind than all round", () => {
    const full = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: null, flights: [] },
      BOX
    )!;
    const downwind = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [] },
      BOX
    )!;
    expect(downwind.metresPerUnit).toBeLessThan(full.metresPerUnit * 0.75);
  });

  it("falls back to the full circle when no landmark lies downwind", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: [at("South", 180, 70), at("SouthWest", 225, 60)], windFromDeg: 180, flights: [] },
      BOX
    )!;
    expect(layout.view).toBe("full");
    expect(layout.waypoints).toHaveLength(2);
  });

  it("draws each flight from the cylinder edge, the furthest first and named", () => {
    const flights = [flight("Short", 40, 30), flight("Long", 50, 89.2), flight("Middle", 45, 60)];
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights },
      BOX
    )!;
    expect(layout.flights.map((f) => f.id)).toEqual(["Long", "Middle", "Short"]);
    expect(layout.flights[0].best).toBe(true);
    expect(layout.flights.filter((f) => f.best)).toHaveLength(1);
    expect(layout.bestLabel?.text).toBe("Long · 89.2 km");
    // The line starts one cylinder radius out from the launch, not at it.
    for (const f of layout.flights) {
      const fromCentre = Math.hypot(f.from.x - layout.launch.center.x, f.from.y - layout.launch.center.y);
      expect(fromCentre).toBeCloseTo(layout.launch.radius, 0);
    }
  });

  it("with flights, zooms in to the first ring past the furthest flight", () => {
    // The landmarks reach 140 km; the field got 42 km.
    const flights = [flight("Short", 40, 12), flight("Long", 50, 42), flight("Middle", 45, 30)];
    const before = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [] },
      BOX
    )!;
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights },
      BOX
    )!;
    expect(layout.metresPerUnit).toBeLessThan(before.metresPerUnit * 0.6);
    // The rings stop at the first one past the furthest flight.
    const majors = layout.rings.filter((r) => r.major);
    const step = majors[0].value;
    expect(layout.reach).toBe(majors[majors.length - 1].value);
    expect(layout.reach).toBeGreaterThan(42);
    expect(layout.reach - step).toBeLessThanOrEqual(42);
    // That ring is in sight past the furthest flight: the point on it along
    // the flight's bearing is inside the frame.
    const { center } = layout.launch;
    const end = layout.flights[0].to;
    const length = Math.hypot(end.x - center.x, end.y - center.y);
    const outer = majors[majors.length - 1].radius;
    const x = center.x + ((end.x - center.x) / length) * outer;
    const y = center.y + ((end.y - center.y) / length) * outer;
    expect(outer).toBeGreaterThan(length);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(BOX.width);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(BOX.height);
    // Landmarks far past the field are out of the frame, and not drawn.
    expect(layout.waypoints.map((w) => w.name)).not.toContain("Farthest");
  });

  it("a flight exactly on a ring still gets the next ring as its margin", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [flight("OnRing", 45, 50)] },
      BOX
    )!;
    expect(layout.reach).toBeGreaterThan(50);
  });

  it("runs the rings past the furthest flight, at a coarser step when there are too many", () => {
    // A page-wide map in small type has room to letter a ring every 5 km, and
    // the field got 143 km: that is 29 rings, too many to read as a scale.
    const wide = { ...BOX, width: 1500, height: 900, padding: 18, labelFontSize: 7.5 };
    const flights = [flight("Far", 135, 143.4), flight("Near", 140, 60)];
    const input = { task: task(), waypoints: [], windFromDeg: null, flights };
    const majorsOf = (options: OpenDistanceDiagramOptions) =>
      buildOpenDistanceDiagram(input, options)!.rings.filter((r) => r.major).map((r) => r.value);

    // The default: at most 12 rings, and still out past the furthest flight.
    const coarse = majorsOf(wide);
    expect(coarse.length).toBeLessThanOrEqual(12);
    expect(coarse[coarse.length - 1]).toBeGreaterThan(143.4);
    expect(coarse[0]).toBe(25);

    // Asked for up to 18, the same map rings every 10 km, out to 150.
    const fine = majorsOf({ ...wide, maxRings: 18 });
    expect(fine[0]).toBe(10);
    expect(fine[fine.length - 1]).toBe(150);
  });

  it("fits a flight that went outside the downwind sector", () => {
    const stray = flight("Stray", 200, 50);
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [stray] },
      BOX
    )!;
    const end = layout.flights[0].to;
    expect(end.x).toBeGreaterThan(0);
    expect(end.x).toBeLessThan(BOX.width);
    expect(end.y).toBeGreaterThan(0);
    expect(end.y).toBeLessThan(BOX.height);
  });

  it("with flights and no wind, opens the way the field went", () => {
    const flights = [flight("A", 130, 60), flight("B", 140, 80)];
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: null, flights },
      BOX
    )!;
    expect(layout.view).toBe("field");
    const names = layout.waypoints.map((w) => w.name);
    expect(names).toContain("SouthEast");
    expect(names).not.toContain("NorthWest");
  });

  it("leaves out a flight that never left the cylinder, and one with no end point", () => {
    const layout = buildOpenDistanceDiagram(
      {
        task: task(),
        waypoints: AROUND,
        windFromDeg: null,
        flights: [
          { id: "zero", name: "Zero", distanceM: 0, ...LAUNCH },
          { id: "nan", name: "NaN", distanceM: 1000, lat: Number.NaN, lon: 1 },
        ],
      },
      BOX
    )!;
    expect(layout.flights).toHaveLength(0);
    expect(layout.view).toBe("full");
  });

  it("does not draw the launch as one of its own landmarks", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: [{ name: "JILJIL", ...LAUNCH }, ...AROUND], windFromDeg: null, flights: [] },
      BOX
    )!;
    expect(layout.waypoints.map((w) => w.name)).not.toContain("JILJIL");
    expect(layout.launch.label?.text).toBe("JILJIL");
  });

  it("with flights, letters each ring beside the field, where the ring leaves it", () => {
    // A field strung out between 40° and 50°, the furthest 89 km.
    const flights = [40, 42, 44, 46, 48, 50].map((bearing, i) => flight(`F${i}`, bearing, 30 + i * 11.8));
    const layout = buildOpenDistanceDiagram({ task: task(), waypoints: AROUND, windFromDeg: null, flights }, BOX)!;
    const majors = layout.rings.filter((r) => r.major);
    const lettered = majors.filter((r) => r.label);
    expect(lettered.length).toBe(majors.length);
    const { center } = layout.launch;
    const bearingOf = (p: { x: number; y: number }) =>
      ((Math.atan2(p.x - center.x, -(p.y - center.y)) * 180) / Math.PI + 360) % 360;
    for (const ring of lettered) {
      // The figure sits across its ring...
      const label = ring.label!;
      const across = { x: label.x, y: label.y - BOX.labelFontSize * 0.34 };
      expect(Math.hypot(across.x - center.x, across.y - center.y)).toBeCloseTo(ring.radius, 0);
      // ...close beside the field, not round on a bearing of its own: its
      // middle within half its width and a font size of the field's edge.
      const bearing = bearingOf(across);
      const offField = Math.max(0, 40 - bearing, bearing - 50);
      const arc = (offField * Math.PI * ring.radius) / 180;
      expect(arc).toBeLessThan(label.text.length * 0.58 * BOX.labelFontSize * 0.5 + BOX.labelFontSize);
    }
  });

  it("leaves the figures to a caller that letters them round its own drawing", () => {
    const flights = [flight("Short", 40, 30), flight("Long", 50, 89.2)];
    const caller = { ...BOX, ringFiguresWithFlights: "caller" as const };
    const withFlights = buildOpenDistanceDiagram({ task: task(), waypoints: AROUND, windFromDeg: null, flights }, caller)!;
    expect(withFlights.rings.some((r) => r.major)).toBe(true);
    expect(withFlights.rings.filter((r) => r.label)).toHaveLength(0);
    // With no flights there is nothing to letter round, and the ruler stays.
    const none = buildOpenDistanceDiagram({ task: task(), waypoints: AROUND, windFromDeg: null, flights: [] }, caller)!;
    expect(none.rings.filter((r) => r.label).length).toBeGreaterThan(0);
  });

  it("projects each tracklog onto the frame the flights chose, thinned, the furthest last", () => {
    const flights = [flight("Short", 40, 30), flight("Long", 50, 89.2)];
    // Each track a straight run of fixes out to its flight's end, fix by
    // fix: thinning keeps its two ends and drops the rest.
    const run = (f: OpenDistanceFlight, n = 400) =>
      Array.from({ length: n + 1 }, (_, i) => [
        LAUNCH.lat + ((f.lat - LAUNCH.lat) * i) / n,
        LAUNCH.lon + ((f.lon - LAUNCH.lon) * i) / n,
      ]).flat();
    const tracks = flights.map((f) => ({ id: f.id, metres: metres(run(f)) }));
    const input = { task: task(), waypoints: AROUND, windFromDeg: null, flights };
    const plain = buildOpenDistanceDiagram(input, BOX)!;
    const traced = buildOpenDistanceDiagram({ ...input, tracks }, BOX)!;

    // The same frame, rings and landmarks as without the tracks.
    expect(traced.rings.map((r) => r.radius)).toEqual(plain.rings.map((r) => r.radius));
    expect(traced.waypoints.map((w) => [w.x, w.y])).toEqual(plain.waypoints.map((w) => [w.x, w.y]));
    expect(traced.launch.center).toEqual(plain.launch.center);
    expect(plain.tracks).toEqual([]);

    // Each track from the launch to its flight's dot, two points left of 401.
    expect(traced.tracks.map((t) => [t.id, t.best])).toEqual([
      ["Short", false],
      ["Long", true],
    ]);
    for (const t of traced.tracks) {
      const f = traced.flights.find((x) => x.id === t.id)!;
      expect(t.points).toHaveLength(2);
      expect(t.points[0].x).toBeCloseTo(traced.launch.center.x, 1);
      expect(t.points[0].y).toBeCloseTo(traced.launch.center.y, 1);
      expect(t.points[1].x).toBeCloseTo(f.to.x, 1);
      expect(t.points[1].y).toBeCloseTo(f.to.y, 1);
    }
  });

  it("letters the rings beside the tracklogs, not across them", () => {
    // Straight scored lines to the north-east, but every track swings out to
    // the east on the way, so the field as drawn is wider than its lines.
    const flights = [44, 46, 48, 50].map((bearing, i) => flight(`F${i}`, bearing, 50 + i * 12));
    const swing = (f: OpenDistanceFlight) => {
      const out = at("swing", 95, 60);
      const pts: number[] = [];
      for (let i = 0; i <= 50; i++) pts.push(LAUNCH.lat + ((out.lat - LAUNCH.lat) * i) / 50, LAUNCH.lon + ((out.lon - LAUNCH.lon) * i) / 50);
      for (let i = 1; i <= 50; i++) pts.push(out.lat + ((f.lat - out.lat) * i) / 50, out.lon + ((f.lon - out.lon) * i) / 50);
      return pts;
    };
    const tracks = flights.map((f) => ({ id: f.id, metres: metres(swing(f)) }));
    const layout = buildOpenDistanceDiagram({ task: task(), waypoints: [], windFromDeg: null, flights, tracks }, BOX)!;
    const lettered = layout.rings.filter((r) => r.label);
    expect(lettered.length).toBeGreaterThan(0);
    for (const ring of lettered) {
      const l = ring.label!;
      const box = labelBox(l.x, l.y, l.text.length * 0.58 * BOX.labelFontSize, BOX.labelFontSize, l.anchor);
      for (const t of layout.tracks) {
        for (let i = 1; i < t.points.length; i++) expect(crosses(box, t.points[i - 1], t.points[i])).toBe(false);
      }
    }
  });

  it("never letters one name over another, over a mark, or off the frame", () => {
    // A crowd: fifty landmarks in a narrow band, far more than can be named.
    const crowd = Array.from({ length: 50 }, (_, i) => at(`Landmark ${i}`, 30 + (i % 10) * 3, 20 + i * 2));
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: crowd, windFromDeg: 225, flights: [flight("Best", 45, 70)] },
      BOX
    )!;
    const size = BOX.labelFontSize;
    const box = (l: { text: string; x: number; y: number; anchor: string }) => {
      const w = l.text.length * 0.58 * size;
      const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
      return { x0, x1: x0 + w, y0: l.y - size * 0.82, y1: l.y + size * 0.26 };
    };
    const labels = [
      ...layout.waypoints.flatMap((w) => (w.label ? [w.label] : [])),
      ...layout.rings.flatMap((r) => (r.label ? [r.label] : [])),
      ...(layout.launch.label ? [layout.launch.label] : []),
      ...(layout.bestLabel ? [layout.bestLabel] : []),
    ].map(box);
    expect(labels.length).toBeGreaterThan(5);
    // Every waypoint in view has its mark, named or not.
    expect(layout.waypoints.length).toBeGreaterThan(labels.length - 3);
    for (const b of labels) {
      expect(b.x0).toBeGreaterThanOrEqual(0);
      expect(b.x1).toBeLessThanOrEqual(BOX.width);
      expect(b.y0).toBeGreaterThanOrEqual(0);
      expect(b.y1).toBeLessThanOrEqual(BOX.height);
    }
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i];
        const b = labels[j];
        const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
        expect(apart).toBe(true);
      }
    }
  });

  it("names fewer waypoints when the type is larger, and keeps every mark", () => {
    const input = { task: task(), waypoints: AROUND, windFromDeg: null, flights: [] };
    const desktop = buildOpenDistanceDiagram(input, BOX)!;
    // A phone draws the same viewBox narrower, so 13px type is more units.
    const phone = buildOpenDistanceDiagram(input, { ...BOX, labelFontSize: 21 })!;
    const named = (l: typeof desktop) => l.waypoints.filter((w) => w.label).length;
    expect(named(phone)).toBeLessThanOrEqual(named(desktop));
    expect(phone.waypoints).toHaveLength(desktop.waypoints.length);
  });

  it("counts rings in the reader's unit", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: AROUND, windFromDeg: null, flights: [] },
      { ...BOX, ringUnitMetres: 1609.344, ringLabel: (value) => `${value} mi` }
    )!;
    const labelled = layout.rings.filter((r) => r.label);
    expect(labelled.length).toBeGreaterThan(0);
    expect(labelled.every((r) => r.label!.text.endsWith(" mi"))).toBe(true);
    // 135 km from the edge is 84 miles.
    expect(layout.reach).toBeGreaterThanOrEqual(84);
  });

  it("with nothing but the launch, shows its cylinder", () => {
    const layout = buildOpenDistanceDiagram(
      { task: task(), waypoints: [], windFromDeg: 225, flights: [] },
      BOX
    )!;
    expect(layout.view).toBe("full");
    expect(layout.launch.showCylinder).toBe(true);
    expect(layout.rings).toHaveLength(0);
    expect(layout.launch.label?.text).toBe("JILJIL");
  });

  it("gives the same numbers twice", () => {
    const input = { task: task(), waypoints: AROUND, windFromDeg: 225, flights: [flight("A", 45, 60), flight("B", 50, 60)] };
    expect(buildOpenDistanceDiagram(input, BOX)).toEqual(
      buildOpenDistanceDiagram({ ...input, flights: [...input.flights].reverse() }, BOX)
    );
  });
});

describe("bearingDifference", () => {
  it("takes the short way round north", () => {
    expect(bearingDifference(350, 10)).toBe(20);
    expect(bearingDifference(10, 350)).toBe(20);
    expect(bearingDifference(45, 225)).toBe(180);
  });
});
