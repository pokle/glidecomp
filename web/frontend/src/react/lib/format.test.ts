import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countOf,
  formatDate,
  relativeTime,
  formatRankedScore,
  formatScore,
  formatSigned,
  formatTaskDate,
  formatTaskDateRange,
  type DateParts,
} from "./format";

describe("formatRankedScore", () => {
  it("prints the one-decimal total the ranks are decided on (S7F §15)", () => {
    expect(formatRankedScore(700.4, "gap")).toBe("700.4");
    expect(formatRankedScore(699.6, "gap")).toBe("699.6");
    expect(formatRankedScore(812.44, "gap")).toBe("812.4");
    expect(formatRankedScore(812.46, "gap")).toBe("812.5");
  });

  it("always shows the decimal, with thousands separators", () => {
    expect(formatRankedScore(1000, "gap")).toBe("1,000.0");
    expect(formatRankedScore(0, "gap")).toBe("0.0");
    expect(formatRankedScore(2250.33, "gap")).toBe("2,250.3");
  });

  it("treats a format it does not know as GAP", () => {
    expect(formatRankedScore(1000, undefined)).toBe("1,000.0");
    expect(formatRankedScore(1000, null)).toBe("1,000.0");
  });

  it("prints an open-distance score as whole metres, never with a .0", () => {
    expect(formatRankedScore(12345, "open_distance")).toBe("12,345");
    expect(formatRankedScore(0, "open_distance")).toBe("0");
    expect(formatRankedScore(1234567, "open_distance")).toBe("1,234,567");
    // A penalty can leave a fraction; it still prints whole.
    expect(formatRankedScore(12344.5, "open_distance")).toBe("12,345");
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

  it("reads an instant as the day in a zone, when given one", () => {
    // 09:00 on 18 Sept in Sydney is still 17 Sept in UTC.
    expect(formatDate("2026-09-17T23:00:00Z", "Australia/Sydney")).toBe("18 Sept 2026");
    expect(formatDate("2026-09-17T23:00:00Z")).toBe("17 Sept 2026");
    expect(formatDate("2026-09-18T03:00:00Z", "America/Los_Angeles")).toBe("17 Sept 2026");
    expect(formatDate("2026-09-17T23:00:00Z", "Not/AZone")).toBe("17 Sept 2026");
  });

  it("hands back what it cannot read", () => {
    expect(formatTaskDate("")).toBe("");
    expect(formatTaskDate("soon")).toBe("soon");
    expect(formatDate("soon")).toBe("soon");
  });
});

describe("formatSigned", () => {
  it("signs a reading with a true minus", () => {
    expect(formatSigned(0.79)).toBe("+0.79");
    expect(formatSigned(-0.55)).toBe("−0.55");
    expect(formatSigned(1.25, 1)).toBe("+1.3");
  });

  it("shows a value that rounds to zero without a sign", () => {
    expect(formatSigned(0)).toBe("0.00");
    expect(formatSigned(-0.004)).toBe("0.00");
    expect(formatSigned(0.004)).toBe("0.00");
    expect(formatSigned(-0.04, 1)).toBe("0.0");
  });
});

describe("relativeTime", () => {
  afterEach(() => vi.useRealTimers());
  const now = Date.parse("2026-10-24T12:00:00Z");
  const ago = (ms: number) => now - ms;
  const DAY = 86_400_000;

  it("counts up from just now to years", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(ago(30_000))).toBe("just now");
    expect(relativeTime(ago(5 * 60_000))).toBe("5m ago");
    expect(relativeTime(ago(3 * 3_600_000))).toBe("3h ago");
    expect(relativeTime(ago(12 * DAY))).toBe("12d ago");
    expect(relativeTime(ago(65 * DAY))).toBe("2mo ago");
    expect(relativeTime(ago(400 * DAY))).toBe("1y ago");
  });

  it("gives the date itself from dateAfterDays back", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(ago(29 * DAY), { dateAfterDays: 30 })).toBe("29d ago");
    expect(relativeTime(ago(30 * DAY), { dateAfterDays: 30 })).toBe(
      formatDate("2026-09-24T12:00:00Z")
    );
  });
});

describe("countOf", () => {
  it("puts the noun in the plural for any count but one", () => {
    expect(countOf(1, "pilot")).toBe("1 pilot");
    expect(countOf(0, "pilot")).toBe("0 pilots");
    expect(countOf(3, "tracklog file")).toBe("3 tracklog files");
  });

  it("takes an irregular plural", () => {
    expect(countOf(2, "entry", "entries")).toBe("2 entries");
  });
});
