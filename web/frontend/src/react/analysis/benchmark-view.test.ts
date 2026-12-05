/**
 * Every pilot against the furthest flight: who is in the view, and the words
 * and figures the list and one pilot's page read from the stored benchmark.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SAME_TIME,
  benchmarkEntries,
  benchmarkPilot,
  entryDetail,
  formatStretchTime,
  listOfNames,
  sharedTimeHow,
  stretchFigures,
  tiedNames,
  timeDifferenceWords,
  type ComparedRow,
} from "./benchmark-view";
import { FurthestFlightComparison, FurthestFlightList } from "./FurthestFlight";
import { isEmptySection } from "./TaskAnalysisFrame";
import type { BenchmarkStretch, TaskAnalysisReport, TaskBenchmark } from "./types";

type Units = Parameters<typeof stretchFigures>[2];
const METRIC: Units = { altitude: "m", speed: "km/h", climbRate: "m/s", distance: "km" };
const IMPERIAL: Units = { altitude: "ft", speed: "mph", climbRate: "ft/min", distance: "mi" };

const stretch = (over: Partial<BenchmarkStretch> = {}): BenchmarkStretch => ({
  seconds: 6_288,
  thermals: 37,
  climbSeconds: 2_244,
  glideSeconds: 1_770,
  searchSeconds: 2_274,
  climbRate: 1.52,
  glideSpeed: 55.04,
  lowestBandPct: -31.4,
  ...over,
});

const pilot = (trackFile: string, pilotName: string, rank: number) =>
  ({ trackFile, pilotName, rank }) as TaskAnalysisReport["pilots"][number];

const BENCHMARK: TaskBenchmark = {
  kind: "furthest",
  trackFile: "a.igc",
  scoredMeters: 133_400,
  whole: { ...stretch({ seconds: 10_254, thermals: 58 }), meters: 133_400 },
  rows: [
    {
      trackFile: "b.igc",
      fromMeters: 0,
      toMeters: 66_200,
      pilot: stretch(),
      benchmark: stretch({ seconds: 5_370, thermals: 31, climbRate: 2.2, glideSpeed: 79.6, lowestBandPct: 29 }),
      meanSeparationMeters: 2_000,
      beyond: { meters: 67_200, seconds: 4_860 },
    },
    { trackFile: "c.igc", reason: "no-window" },
    { trackFile: "d.igc", reason: "no-shared-distance" },
  ],
};

const REPORT = {
  pilots: [
    pilot("a.igc", "Ada First", 1),
    pilot("b.igc", "Bo Second", 2),
    pilot("c.igc", "Cy Third", 3),
    pilot("d.igc", "Di Fourth", 4),
    // In the report, and in no row of the benchmark: left out of the view.
    pilot("e.igc", "Ed Fifth", 5),
  ],
  benchmark: BENCHMARK,
};

/** A value and its unit are joined by a no-break space; read it as a space. */
const plain = (s: string) => s.replace(/\u00a0/g, " ");

const text = (el: React.ReactElement) =>
  renderToStaticMarkup(el)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("benchmarkEntries", () => {
  it("places every pilot the benchmark holds, in the report's order", () => {
    expect(benchmarkEntries(REPORT).map((e) => [e.pilotName, e.kind])).toEqual([
      ["Ada First", "benchmark"],
      ["Bo Second", "compared"],
      ["Cy Third", "no-window"],
      ["Di Fourth", "no-shared-distance"],
    ]);
    expect(benchmarkPilot(REPORT)?.pilotName).toBe("Ada First");
  });

  it("is empty for a report with no benchmark: a race, or a report stored before v38", () => {
    expect(benchmarkEntries({ pilots: REPORT.pilots })).toEqual([]);
    expect(benchmarkPilot({ pilots: REPORT.pilots })).toBeNull();
  });

  it("names the pilots tied with the benchmark", () => {
    const tied = { ...REPORT, benchmark: { ...BENCHMARK, tiedWith: ["b.igc", "d.igc", "gone.igc"] } };
    expect(tiedNames(tied)).toEqual(["Bo Second", "Di Fourth"]);
    expect(listOfNames(["A", "B", "C"])).toBe("A, B and C");
    expect(listOfNames(["A"])).toBe("A");
  });
});

describe("the times", () => {
  it("reads a stretch in minutes, and in hours past sixty of them", () => {
    expect(formatStretchTime(20)).toBe("under 1 min");
    expect(formatStretchTime(725)).toBe("12 min");
    expect(formatStretchTime(3_600)).toBe("1h 00m");
    expect(formatStretchTime(10_254)).toBe("2h 51m");
    // 59 min 40 s rounds to the hour, never to "60 min".
    expect(formatStretchTime(3_580)).toBe("1h 00m");
  });

  it("says who was faster over the shared distance, or that a minute cannot tell", () => {
    expect(timeDifferenceWords(6_288, 5_370)).toBe("15 min slower");
    expect(timeDifferenceWords(3_642, 3_810)).toBe("3 min faster");
    expect(timeDifferenceWords(10_188, 10_218)).toBe(SAME_TIME);
  });
});

describe("stretchFigures", () => {
  const row = BENCHMARK.rows[0] as ComparedRow;

  it("gives each figure for both flights, the pilot first", () => {
    const figures = stretchFigures([row.pilot, row.benchmark], sharedTimeHow(row, METRIC), METRIC);
    const byId = Object.fromEntries(figures.map((f) => [f.id, f.values]));
    expect(byId).toEqual({
      time: ["1h 45m", "1h 30m"],
      thermals: ["37", "31"],
      climbing: ["37 min", "37 min"],
      gliding: ["30 min", "30 min"],
      searching: ["38 min", "38 min"],
      "climb-rate": ["1.5 m/s", "2.2 m/s"],
      "glide-speed": ["55.0 km/h", "79.6 km/h"],
      lowest: ["-31%", "29%"],
    });
    // Every figure says how it was worked out.
    for (const f of figures) expect(f.how.length, f.id).toBeGreaterThan(20);
  });

  it("converts the rates to the reader's units, and says none where there was no climb or glide", () => {
    const figures = stretchFigures([stretch({ climbRate: 2, glideSpeed: null })], "how", IMPERIAL);
    const byId = Object.fromEntries(figures.map((f) => [f.id, f.values[0]]));
    expect(byId["climb-rate"]).toBe("394 fpm");
    expect(byId["glide-speed"]).toBe("none");
  });

  it("names both ends of the stretch in how the time was measured", () => {
    expect(plain(sharedTimeHow(row, METRIC))).toContain("66.2 km from the edge of the take-off cylinder");
    expect(sharedTimeHow(row, METRIC)).toContain("by distance and not by the clock");
    // One of the two took off outside the cylinder: the stretch starts there.
    const outside = plain(sharedTimeHow({ ...row, fromMeters: 2_800 }, METRIC));
    expect(outside).toContain("2.8 km");
    expect(outside).toContain("took off outside the cylinder");
  });
});

describe("the list", () => {
  const entries = benchmarkEntries(REPORT);

  it("gives each row one line under the name", () => {
    expect(entries.map((e) => plain(entryDetail(e, BENCHMARK, METRIC)))).toEqual([
      "The furthest flight · 133.4 km",
      "66.2 km in common · 15 min slower",
      "No time on task to compare",
      "Under 1 km in common",
    ]);
    expect(plain(entryDetail(entries[1], BENCHMARK, IMPERIAL))).toBe("41.1 mi in common · 15 min slower");
  });

  it("links the pilots who have a page, and no other", () => {
    const html = renderToStaticMarkup(
      createElement(FurthestFlightList, {
        report: REPORT,
        units: METRIC,
        hrefFor: (name: string) => `/p?pilot=${encodeURIComponent(name)}`,
      })
    );
    expect(html).toContain('href="/p?pilot=Ada%20First"');
    expect(html).toContain('href="/p?pilot=Bo%20Second"');
    expect(html).not.toContain("Cy%20Third");
    expect(html).not.toContain("Di%20Fourth");
    expect(html).toContain("15 min slower");
    // The furthest flight in a sentence, above the rows.
    expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain(
      "Ada First flew furthest: 133.4 km, in 2h 51m on task."
    );
  });

  it("says so when the furthest measured flight is not ranked first, and when it is tied", () => {
    const report = {
      pilots: [pilot("m.igc", "Manual Mo", 1), ...REPORT.pilots.map((p) => ({ ...p, rank: p.rank + 1 }))],
      benchmark: { ...BENCHMARK, tiedWith: ["b.igc"] },
    };
    const out = text(
      createElement(FurthestFlightList, { report, units: METRIC, hrefFor: () => "/p" })
    );
    expect(out).toContain("Ada First is ranked 2nd on this task.");
    expect(out).toContain("the furthest flight with a tracklog that could be measured");
    expect(out).toContain("Bo Second was scored the same distance.");
  });

  it("says why on a report with no benchmark", () => {
    const out = text(
      createElement(FurthestFlightList, { report: { pilots: [] }, units: METRIC, hrefFor: () => "/p" })
    );
    expect(out).toContain("There is no furthest flight to compare with on this task.");
  });
});

describe("one pilot's page", () => {
  const entries = benchmarkEntries(REPORT);
  const page = (i: number) =>
    text(createElement(FurthestFlightComparison, { report: REPORT, entry: entries[i], units: METRIC }));

  it("sets the two flights side by side over the shared distance, then what came after", () => {
    const out = page(1);
    expect(out).toContain("Over the 66.2 km both flew");
    expect(out).toContain("Both pilots flew at least 66.2 km from the edge of the take-off cylinder.");
    expect(out).toContain("Over it, Bo Second was 15 min slower , and the two flew 2.0 km apart on average.");
    expect(out).toContain("Ada First flew on for another 67.2 km , in 1h 21m .");
    expect(out).toContain("How each figure is worked out");
    expect(out).toContain("How far apart they flew");
  });

  it("is a table a screen reader can read by row and column", () => {
    const html = renderToStaticMarkup(
      createElement(FurthestFlightComparison, { report: REPORT, entry: entries[1], units: METRIC })
    );
    expect(html).toContain("<caption");
    expect(html.match(/<th scope="col"/g)).toHaveLength(3);
    expect(html.match(/<th scope="row"/g)).toHaveLength(8);
  });

  it("shows the furthest flight's own figures on its own page", () => {
    const out = page(0);
    expect(out).toContain("Every other pilot of this task is compared with this flight.");
    expect(out).toContain("2h 51m");
    expect(out).not.toContain("After that");
  });

  it("says why there is no comparison", () => {
    expect(page(2)).toContain("Cy Third has no time on task that could be measured");
    expect(page(3)).toContain("Di Fourth and Ada First flew less than 1 km of the same distance");
  });
});

describe("the section's box", () => {
  const bundle = {
    styleClusters: null,
    hasWeatherSection: true,
    hasThermalsSection: true,
    hasBenchmarkSection: false,
  };
  it("is left out where the report has no benchmark, and kept where it has", () => {
    expect(isEmptySection(bundle, "furthest")).toBe(true);
    expect(isEmptySection({ ...bundle, hasBenchmarkSection: true }, "furthest")).toBe(false);
  });
});
