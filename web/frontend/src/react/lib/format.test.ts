import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatDate,
  formatRankedScore,
  formatScore,
  formatTaskDate,
  formatTaskDateRange,
  type DateParts,
} from "./format";

describe("formatRankedScore", () => {
  it("prints the one-decimal total the ranks are decided on (S7F §15)", () => {
    expect(formatRankedScore(700.4)).toBe("700.4");
    expect(formatRankedScore(699.6)).toBe("699.6");
    expect(formatRankedScore(812.44)).toBe("812.4");
    expect(formatRankedScore(812.46)).toBe("812.5");
  });

  it("always shows the decimal, with thousands separators", () => {
    expect(formatRankedScore(1000)).toBe("1,000.0");
    expect(formatRankedScore(0)).toBe("0.0");
    expect(formatRankedScore(2250.33)).toBe("2,250.3");
  });

  it("leaves prose on whole points", () => {
    expect(formatScore(700.4)).toBe("700");
  });
});

describe("formatTaskDate", () => {
  afterEach(() => vi.restoreAllMocks());

  const SHAPES: DateParts[] = [
    { weekday: "short", year: "numeric", month: "short", day: "numeric" },
    { year: "numeric", month: "short", day: "numeric" },
    { month: "short", day: "numeric" },
    { weekday: "short", day: "numeric", month: "short" },
    { weekday: "long", year: "numeric", month: "long", day: "numeric" },
  ];

  it("prints each shape the pages ask for", () => {
    expect(formatTaskDate("2026-12-06")).toBe("Sun, 6 Dec 2026");
    expect(formatTaskDate("2026-12-06", SHAPES[1])).toBe("6 Dec 2026");
    expect(formatTaskDate("2026-12-06", SHAPES[2])).toBe("6 Dec");
    expect(formatTaskDate("2026-12-06", SHAPES[3])).toBe("Sun 6 Dec");
    expect(formatTaskDate("2026-12-06", SHAPES[4])).toBe("Sunday, 6 December 2026");
  });

  it("spells September the way the server does (Safari writes 'Sep')", () => {
    expect(formatTaskDate("2026-09-17")).toBe("Thu, 17 Sept 2026");
    expect(formatTaskDateRange("2026-09-17", "2026-10-01")).toBe("17 Sept\u2009–\u20091 Oct 2026");
    expect(formatDate("2026-09-17T23:30:00Z")).toBe("17 Sept 2026");
  });

  it("matches V8's en-GB text on every day of a year, so the change moved nothing", () => {
    // vitest runs on V8, the engine the SSR server (workerd) and Chrome share.
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      for (const shape of SHAPES) {
        const v8 = new Date(t).toLocaleDateString("en-GB", { ...shape, timeZone: "UTC" });
        expect(formatTaskDate(date, shape)).toBe(v8);
      }
      expect(formatDate(`${date}T23:30:00Z`)).toBe(
        new Date(t).toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })
      );
    }
  });

  it("takes no text from the runtime, whose words differ between engines", () => {
    vi.spyOn(Date.prototype, "toLocaleDateString").mockReturnValue("runtime text");
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockReturnValue([]);
    expect(formatTaskDate("2026-09-01")).toBe("Tue, 1 Sept 2026");
    expect(formatTaskDateRange("2026-08-28", "2026-09-03")).toBe("28 Aug\u2009–\u20093 Sept 2026");
    expect(formatDate("2026-09-01T12:00:00Z")).toBe("1 Sept 2026");
  });

  it("hands back what it cannot read", () => {
    expect(formatTaskDate("")).toBe("");
    expect(formatTaskDate("soon")).toBe("soon");
    expect(formatDate("soon")).toBe("soon");
  });
});
