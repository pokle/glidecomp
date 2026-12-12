import { describe, expect, it } from "vitest";
import { TO_SI, type UnitPreferences } from "@glidecomp/engine";
import type { TaskAnalysisReport } from "./types";
import {
  displayReport,
  formatShownRho,
  ringDistanceLabel,
  shortDistanceLabel,
  seriesDistanceLabels,
  shownRho,
  unitDisplay,
  unitWords,
  verdictWords,
} from "./units";

const METRIC: UnitPreferences = {
  speed: "km/h",
  altitude: "m",
  distance: "km",
  climbRate: "m/s",
};
const IMPERIAL: UnitPreferences = {
  speed: "mph",
  altitude: "ft",
  distance: "mi",
  climbRate: "ft/min",
};

describe("unitDisplay", () => {
  it("is the identity under metric preferences", () => {
    for (const u of ["km/h", "m/s", "m", "pct", "min", "ratio"]) {
      expect(unitDisplay(u, METRIC)).toEqual({ unit: u, factor: 1 });
    }
  });
  it("maps km/h by the speed preference", () => {
    // Factors derive from the engine's exact TO_SI table, not hand-typed
    // truncations, so this display can never drift from the engine's own
    // formatting. The closeTo pins catch a wrong derivation (inverted,
    // wrong unit) without re-pinning truncated constants.
    const mph = unitDisplay("km/h", IMPERIAL);
    expect(mph).toEqual({ unit: "mph", factor: TO_SI["km/h"] / TO_SI.mph });
    expect(mph.factor).toBeCloseTo(0.621371, 6);
    expect(unitDisplay("km/h", { ...METRIC, speed: "knots" }).unit).toBe("kts");
  });
  it("maps m/s by the climb preference", () => {
    const fpm = unitDisplay("m/s", IMPERIAL);
    expect(fpm).toEqual({ unit: "fpm", factor: 1 / TO_SI["ft/min"] });
    expect(fpm.factor).toBeCloseTo(196.8504, 4);
    expect(unitDisplay("m/s", { ...METRIC, climbRate: "knots" }).unit).toBe("kts");
  });
  it("maps m by the altitude preference", () => {
    const ft = unitDisplay("m", IMPERIAL);
    expect(ft).toEqual({ unit: "ft", factor: 1 / TO_SI.ft });
    expect(ft.factor).toBeCloseTo(3.28084, 5);
  });
  it("passes dimensionless and time units through untouched", () => {
    for (const u of ["pct", "s", "min", "count", "ratio"]) {
      expect(unitDisplay(u, IMPERIAL)).toEqual({ unit: u, factor: 1 });
    }
  });
});

describe("displayReport", () => {
  const report = {
    metrics: [
      {
        id: "glide.speed",
        unit: "km/h",
        perPilot: [
          { trackFile: "a.igc", value: 60 },
          { trackFile: "b.igc", value: null },
        ],
      },
      {
        id: "race.start_delay",
        unit: "min",
        perPilot: [{ trackFile: "a.igc", value: 12 }],
      },
    ],
  } as unknown as TaskAnalysisReport;

  it("returns the same object when nothing converts", () => {
    expect(displayReport(report, METRIC)).toBe(report);
  });
  it("converts values and unit tokens, leaving nulls and other units alone", () => {
    const out = displayReport(report, IMPERIAL);
    expect(out).not.toBe(report);
    expect(out.metrics[0].unit).toBe("mph");
    expect(out.metrics[0].perPilot[0].value).toBeCloseTo(37.28, 2);
    expect(out.metrics[0].perPilot[1].value).toBeNull();
    // Non-physical metrics keep their identity (memo-friendly).
    expect(out.metrics[1]).toBe(report.metrics[1]);
  });
});

describe("unitWords", () => {
  it("spells out the display tokens for screen readers", () => {
    expect(unitWords("mph")).toBe("miles per hour");
    expect(unitWords("kts")).toBe("knots");
    expect(unitWords("fpm")).toBe("feet per minute");
    expect(unitWords("ft")).toBe("feet");
  });
});

describe("verdictWords", () => {
  it("says what each verdict means rather than how it was reached", () => {
    expect(verdictWords("strong")).toBe("clear pattern");
    expect(verdictWords("moderate")).toBe("some pattern");
    expect(verdictWords("weak")).toBe("faint pattern");
    expect(verdictWords("n too small")).toBe("too few pilots");
  });
  it("turns the statistical 'within noise' into a conclusion", () => {
    // The one that sent a reader to a glossary: it named the test, not the
    // finding.
    expect(verdictWords("within noise")).toBe("could be chance");
  });
});

describe("shownRho", () => {
  // The engine correlates with rank, and rank 1 is best: flying faster came
  // out at -0.79. A reader is shown the correlation with doing well.
  it("turns the engine's sign over", () => {
    expect(shownRho(-0.79)).toBe(0.79);
    expect(shownRho(0.41)).toBe(-0.41);
  });

  it("keeps zero as zero, never minus zero", () => {
    expect(Object.is(shownRho(0), 0)).toBe(true);
  });

  it("prints the sign a reader is shown", () => {
    expect(formatShownRho(-0.79)).toBe("+0.79");
    expect(formatShownRho(0.412)).toBe("−0.41");
    expect(formatShownRho(0)).toBe("0.00");
    expect(formatShownRho(0.004)).toBe("0.00");
  });
});

describe("the units open-distance metrics use", () => {
  it("reads degrees and a rate per hour as words, and converts neither", () => {
    expect(unitWords("deg")).toBe("degrees");
    expect(unitWords("/h")).toBe("per hour");
    for (const u of ["deg", "/h"]) {
      expect(unitDisplay(u, IMPERIAL)).toEqual({ unit: u, factor: 1 });
    }
  });
});

/** The value and its unit are joined by a no-break space; read it as a plain one. */
const plain = (label: string) => label.replace(/\s/g, " ");

describe("ringDistanceLabel", () => {
  it("letters a ring in the reader's unit, without a trailing zero", () => {
    expect(plain(ringDistanceLabel(25_000, METRIC))).toBe("25 km");
    expect(plain(ringDistanceLabel(2_500, METRIC))).toBe("2.5 km");
    expect(plain(ringDistanceLabel(25_000, IMPERIAL))).toBe("15.5 mi");
  });
});

describe("shortDistanceLabel", () => {
  // A thermal's width: a ground distance, in the distance unit, never the
  // altitude unit.
  it("states tens to hundreds of metres in the distance unit", () => {
    expect(shortDistanceLabel(350, METRIC)).toBe("0.35\u00A0km");
    expect(shortDistanceLabel(350, IMPERIAL)).toBe("0.22\u00A0mi");
    expect(shortDistanceLabel(350, { ...METRIC, distance: "nmi" })).toBe("0.19\u00A0NM");
  });

  it("keeps a third decimal under a tenth of the unit", () => {
    expect(shortDistanceLabel(50, METRIC)).toBe("0.050\u00A0km");
    expect(shortDistanceLabel(120, IMPERIAL)).toBe("0.075\u00A0mi");
  });

  it("keeps the sign of an offset west or south", () => {
    // A thermal core's east/north offset can be negative.
    expect(shortDistanceLabel(-120, METRIC)).toBe("-0.12\u00A0km");
    expect(shortDistanceLabel(-50, METRIC)).toBe("-0.050\u00A0km");
  });

  it("follows the distance unit even when altitude is in feet", () => {
    expect(shortDistanceLabel(1200, { ...IMPERIAL, distance: "km" })).toBe("1.20\u00A0km");
  });
});

describe("seriesDistanceLabels", () => {
  const rings = { xLabels: ["10 km", "20 km"], xDistancesMeters: [10_000, 20_000] };
  const bands = {
    xLabels: ["0–10 km", "10–20 km"],
    xDistancesMeters: [0, 10_000, 20_000],
  };

  it("letters one ring per label for a horserace", () => {
    expect(seriesDistanceLabels(rings, METRIC, 0)!.map(plain)).toEqual(["10 km", "20 km"]);
    expect(seriesDistanceLabels(rings, IMPERIAL, 0)!.map(plain)).toEqual(["6.2 mi", "12.4 mi"]);
  });

  it("letters the edges of the bands for a waterfall", () => {
    expect(seriesDistanceLabels(bands, METRIC, 1)!.map(plain)).toEqual(["0 km", "10 km", "20 km"]);
  });

  it("is null for a series of turnpoints, so the engine's labels are drawn", () => {
    expect(seriesDistanceLabels({ xLabels: ["SSS", "TP1"] }, METRIC, 0)).toBeNull();
  });

  it("is null when the distances do not line up with the labels", () => {
    expect(seriesDistanceLabels(rings, METRIC, 1)).toBeNull();
    expect(seriesDistanceLabels(bands, METRIC, 0)).toBeNull();
  });
});
