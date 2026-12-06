// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildResultsRecord } from "./build";
import { drawOpenDistanceDiagram, type OpenDistanceDrawing } from "./open-distance-diagram-pdf";
import { CONTENT_WIDTH } from "./pdf-writer";
import { drawTaskDiagram } from "./task-diagram-pdf";
import { PdfWriter } from "./pdf-writer";
import { fixture, NAMES, OPEN_DISTANCE_BEST, openDistanceFixture, ORIGIN, readFonts } from "./test-fixture";

// Both diagrams still draw; the wrappers only count who asked.
vi.mock("./open-distance-diagram-pdf", async (actual) => {
  const mod = await actual<typeof import("./open-distance-diagram-pdf")>();
  return { ...mod, drawOpenDistanceDiagram: vi.fn(mod.drawOpenDistanceDiagram) };
});
vi.mock("./task-diagram-pdf", async (actual) => {
  const mod = await actual<typeof import("./task-diagram-pdf")>();
  return { ...mod, drawTaskDiagram: vi.fn(mod.drawTaskDiagram) };
});

const build = (data: ReturnType<typeof fixture>) =>
  buildResultsRecord(data, { origin: ORIGIN, generatedAt: new Date("2020-12-21T01:02:03Z"), fonts: readFonts() });

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("an open-distance task in the results record", () => {
  test("draws the task page's diagram of the country round the launch, not one cylinder and a QR", async () => {
    const qr = vi.spyOn(PdfWriter.prototype, "qr");
    await build(openDistanceFixture());

    expect(drawTaskDiagram).not.toHaveBeenCalled();
    expect(qr).not.toHaveBeenCalled();
    expect(drawOpenDistanceDiagram).toHaveBeenCalledTimes(1);
    const input = vi.mocked(drawOpenDistanceDiagram).mock.calls[0][1];
    // The comp's landmarks, by name, as the task page shows them.
    expect(input.waypoints.map((w) => w.name)).toContain("Swan Hill");
    // Every pilot who left the cylinder; the one who never left it has no line.
    expect(input.flights.map((f) => f.name)).toEqual([OPEN_DISTANCE_BEST.name, NAMES.polish, NAMES.czech]);
    // The map is the width of the page.
    expect(vi.mocked(drawOpenDistanceDiagram).mock.calls[0][4]).toBe(CONTENT_WIDTH);

    const drawn = vi.mocked(drawOpenDistanceDiagram).mock.results[0].value as OpenDistanceDrawing;
    // Each tracklog drawn, the never-left-the-cylinder pilot's included; the
    // manual flight, which has none, is its scored straight line.
    expect(drawn.traced).toEqual(["p1", "p2", "p4"]);
    expect(drawn.straight).toEqual(["p3"]);
    // Every flight named with its distance.
    expect(drawn.labels.map((l) => l.text)).toEqual([
      `${OPEN_DISTANCE_BEST.name} · 84.3 km`,
      `${NAMES.polish} · 52.6 km`,
      `${NAMES.czech} · 18.9 km`,
    ]);
    // Every ring lettered, out to the first one past the furthest flight.
    expect(drawn.rings).toEqual(Array.from({ length: 17 }, (_, i) => `${(i + 1) * 5} km`));
  });

  test("with no tracklogs, each flight is its scored line", async () => {
    const data = openDistanceFixture();
    delete data.tasks[0].traces;
    await build(data);
    const drawn = vi.mocked(drawOpenDistanceDiagram).mock.results[0].value as OpenDistanceDrawing;
    expect(drawn.traced).toEqual([]);
    expect(drawn.straight).toEqual(["p1", "p2", "p3"]);
    expect(drawn.labels).toHaveLength(3);
  });

  test("a race task keeps its route diagram and its QR", async () => {
    const qr = vi.spyOn(PdfWriter.prototype, "qr");
    await build(fixture());
    expect(drawOpenDistanceDiagram).not.toHaveBeenCalled();
    expect(drawTaskDiagram).toHaveBeenCalledTimes(1);
    expect(qr).toHaveBeenCalledTimes(1);
  });
});

describe("drawOpenDistanceDiagram", () => {
  test("draws round a take-off, and nothing without one", async () => {
    const w = await PdfWriter.create(readFonts());
    const task = openDistanceFixture().tasks[0].task.xctsk!;
    expect(drawOpenDistanceDiagram(w, { task, waypoints: [], flights: [] }, 40, 500, 760, 400)).not.toBeNull();
    expect(
      drawOpenDistanceDiagram(w, { task: { ...task, turnpoints: [] }, waypoints: [], flights: [] }, 40, 500, 760, 400)
    ).toBeNull();
  });

  test("the font can draw the ellipsis a long name is cut short with", async () => {
    const w = await PdfWriter.create(readFonts());
    expect(w.clean("Lake Tyrrell Salt…")).toBe("Lake Tyrrell Salt…");
  });
});
