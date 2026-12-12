import { afterEach, describe, expect, test } from "vitest";
import {
  buildZoneCycle,
  formatInstant,
  formatTimeInZone,
  formatTimeOfDay,
  utcToZonedHHMM,
  zoneAbbrev,
  zonedToUtcHHMM,
  zoneLabel,
  zoneNameWithOffset,
} from "./time";

const MEL = "Australia/Melbourne";

describe("utcToZonedHHMM", () => {
  test("converts UTC gates to the comp wall clock (AEDT, +11)", () => {
    // Feb = southern summer → AEDT (UTC+11)
    expect(utcToZonedHHMM("2026-02-07", "01:30", MEL)).toBe("12:30");
  });

  test("uses the DST offset in force on the task date (AEST, +10)", () => {
    // July = southern winter → AEST (UTC+10)
    expect(utcToZonedHHMM("2026-07-07", "01:30", MEL)).toBe("11:30");
  });

  test("wraps across the date line without losing the time of day", () => {
    expect(utcToZonedHHMM("2026-02-07", "22:00", MEL)).toBe("09:00");
  });

  test("rejects malformed input and unknown zones", () => {
    expect(utcToZonedHHMM("2026-02-07", "25:99", MEL)).toBeNull();
    expect(utcToZonedHHMM("2026-02-07", "", MEL)).toBeNull();
    expect(utcToZonedHHMM("2026-02-07", "01:30", "Not/AZone")).toBeNull();
  });
});

describe("zonedToUtcHHMM", () => {
  test("is the inverse of utcToZonedHHMM", () => {
    expect(zonedToUtcHHMM("2026-02-07", "12:30", MEL)).toBe("01:30");
    expect(zonedToUtcHHMM("2026-07-07", "11:30", MEL)).toBe("01:30");
    // Morning gate in Melbourne is the previous UTC evening
    expect(zonedToUtcHHMM("2026-02-07", "09:00", MEL)).toBe("22:00");
  });

  test("round-trips every gate-plausible time on a DST-transition day", () => {
    // AEDT ends 2026-04-05 03:00 (clocks go back to 02:00 AEST). Hours
    // before the transition are inherently ambiguous when only a time of
    // day is stored (the xctsk format's own limitation) — flying gates
    // (04:00 onward) all round-trip exactly.
    for (let h = 4; h < 24; h++) {
      const wall = `${String(h).padStart(2, "0")}:15`;
      const utc = zonedToUtcHHMM("2026-04-05", wall, MEL);
      expect(utc).not.toBeNull();
      expect(utcToZonedHHMM("2026-04-05", utc!, MEL)).toBe(wall);
    }
  });

  test("rejects malformed input and unknown zones", () => {
    expect(zonedToUtcHHMM("2026-02-07", "9am", MEL)).toBeNull();
    expect(zonedToUtcHHMM("2026-02-07", "12:30", "Not/AZone")).toBeNull();
  });
});

describe("zoneNameWithOffset", () => {
  test("shows the zone name with the offset in force at the reference date", () => {
    expect(zoneNameWithOffset(new Date("2026-07-07T00:00:00Z"), MEL)).toBe(
      "Australia/Melbourne (GMT+10)"
    );
    expect(zoneNameWithOffset(new Date("2026-02-07T00:00:00Z"), MEL)).toBe(
      "Australia/Melbourne (GMT+11)"
    );
  });

  test("uses the viewer's zone when none is given", () => {
    const label = zoneNameWithOffset(new Date("2026-02-07T00:00:00Z"));
    expect(label).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(label).toMatch(/\(GMT[+-]?[\d:]*\)$/);
  });

  test("falls back to the bare name for unknown zones", () => {
    expect(zoneNameWithOffset(new Date(), "Not/AZone")).toBe("Not/AZone");
  });
});

describe("formatTimeInZone", () => {
  test("formats an instant in the given zone", () => {
    expect(formatTimeInZone(new Date("2026-02-07T01:30:05Z"), MEL)).toBe(
      "12:30:05"
    );
  });

  test("reads a comp with no zone, or an unknown one, in UTC, and says so", () => {
    // Never the viewer's zone: the server does not know it, and a page that
    // printed it would not hydrate. The label tells it from the viewer-zone
    // times the comp's other pages show.
    const d = new Date("2026-02-07T01:30:05Z");
    expect(formatTimeInZone(d)).toBe("01:30:05 UTC");
    expect(formatTimeInZone(d, "Not/AZone")).toBe("01:30:05 UTC");
  });

  test("gives a comp zone no label", () => {
    expect(formatTimeInZone(new Date("2026-02-07T01:30:05Z"), "UTC")).toBe("01:30:05");
  });

  test("is 24-hour with two-digit fields at midnight", () => {
    expect(formatTimeInZone(new Date("2026-02-06T13:00:00Z"), MEL)).toBe("00:00:00");
  });
});

describe("zoneAbbrev", () => {
  const summer = new Date("2026-02-07T01:30:00Z");

  test("names the zone once mounted", () => {
    expect(zoneAbbrev(summer, MEL)).toBe("AEDT");
  });

  test("prints the offset alone before mount, as the server does", () => {
    expect(zoneAbbrev(summer, MEL, false)).toBe("GMT+11");
    expect(zoneAbbrev(summer, "UTC", false)).toBe("UTC");
    expect(formatTimeOfDay(summer.toISOString(), MEL, false)).toBe("12:30 GMT+11");
  });
});

describe("zoneLabel", () => {
  // Winter in the southern hemisphere (AEST, no DST), summer in the north.
  const winter = new Date("2026-07-07T14:32:00Z");
  // Southern summer (AEDT), northern winter (PST).
  const summer = new Date("2026-01-15T14:32:00Z");

  test("names + numeric offset when an abbreviation is available", () => {
    expect(zoneLabel(winter, MEL)).toBe("AEST (GMT+10)");
    expect(zoneLabel(summer, MEL)).toBe("AEDT (GMT+11)");
    expect(zoneLabel(winter, "America/Los_Angeles")).toBe("PDT (GMT-7)");
    expect(zoneLabel(summer, "America/Los_Angeles")).toBe("PST (GMT-8)");
    expect(zoneLabel(winter, "Europe/London")).toBe("BST (GMT+1)");
  });

  test("bare offset when the zone has no named abbreviation", () => {
    expect(zoneLabel(winter, "Asia/Kolkata")).toBe("GMT+5:30");
    expect(zoneLabel(winter, "Africa/Nairobi")).toBe("GMT+3");
  });

  test("renders a zero offset as UTC", () => {
    expect(zoneLabel(winter, "UTC")).toBe("UTC");
    expect(zoneLabel(winter, "Etc/UTC")).toBe("UTC");
  });

  // The `enriched=false` path is the SSR / first-client-render contract: it must
  // NEVER emit the ICU `short` abbreviation, because that value differs between
  // the workerd SSR runtime and the browser (e.g. Europe/Bucharest is "EEST" on
  // workerd but "GMT+3" in some browsers) and would cause a hydration mismatch.
  // Only the tzdata-derived numeric offset — identical everywhere — is allowed.
  test("unenriched (SSR) renders the numeric offset alone, never an abbreviation", () => {
    expect(zoneLabel(winter, MEL, false)).toBe("GMT+10");
    expect(zoneLabel(summer, MEL, false)).toBe("GMT+11");
    expect(zoneLabel(winter, "America/Los_Angeles", false)).toBe("GMT-7");
    expect(zoneLabel(winter, "Europe/London", false)).toBe("GMT+1");
    // The reported bug's zone: enriched diverges across runtimes, unenriched
    // is the stable offset both sides agree on.
    expect(zoneLabel(winter, "Europe/Bucharest", false)).toBe("GMT+3");
    // Zero offset still collapses to UTC.
    expect(zoneLabel(winter, "UTC", false)).toBe("UTC");
  });
});

describe("formatInstant", () => {
  const d = new Date("2026-07-07T14:32:00Z");

  test("fixed en-GB 24h date/time plus the zone label", () => {
    expect(formatInstant(d, "UTC")).toBe("7 Jul 2026, 14:32 UTC");
    // 14:32 UTC = 00:32 the next day in AEST.
    expect(formatInstant(d, MEL)).toBe("8 Jul 2026, 00:32 AEST (GMT+10)");
  });

  test("unenriched (SSR) keeps the date/time but drops the abbreviation", () => {
    // Date/time is deterministic already; only the zone suffix defers to the
    // offset so the server markup and first client render match exactly.
    expect(formatInstant(d, MEL, false)).toBe("8 Jul 2026, 00:32 GMT+10");
  });

  test("spells September the en-GB way, and midnight as 00", () => {
    expect(formatInstant(new Date("2026-09-03T00:05:00Z"), "UTC")).toBe("3 Sept 2026, 00:05 UTC");
  });

  describe("a runtime with its own date pattern", () => {
    const proto = Intl.DateTimeFormat.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, "format")!;
    afterEach(() => Object.defineProperty(proto, "format", original));

    test("does not change the text (Safari on an iPhone writes 'at')", () => {
      // What Safari's en-GB pattern gives where workerd writes ", ". The
      // server-rendered text must not depend on it, or hydration fails.
      Object.defineProperty(proto, "format", {
        configurable: true,
        get(this: Intl.DateTimeFormat) {
          const format = original.get!.call(this) as (date?: Date | number) => string;
          return (date?: Date | number) =>
            format(date).replace(/(\d{4}), (\d{2}:\d{2})/, "$1 at $2");
        },
      });
      expect(new Intl.DateTimeFormat("en-GB", { year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d)).toContain(" at ");
      expect(formatInstant(d, MEL, false)).toBe("8 Jul 2026, 00:32 GMT+10");
    });
  });
});

describe("buildZoneCycle", () => {
  const d = new Date("2026-07-07T14:32:00Z");

  test("empty for an invalid date", () => {
    expect(buildZoneCycle(new Date("nope"), MEL)).toEqual([]);
  });

  test("comp zone leads, is de-duplicated, and every rendering is unique", () => {
    const choices = buildZoneCycle(d, MEL);
    expect(choices[0].kind).toBe("comp");
    expect(choices[0].timeZone).toBe(MEL);
    expect(choices[0].text).toBe("8 Jul 2026, 00:32 AEST (GMT+10)");
    // UTC is always reachable, and no two choices render the same string
    // (true regardless of the machine's local zone).
    expect(choices.some((c) => c.text === "7 Jul 2026, 14:32 UTC")).toBe(true);
    expect(new Set(choices.map((c) => c.text)).size).toBe(choices.length);
  });

  test("an invalid comp zone is dropped, defaulting to the local zone", () => {
    const choices = buildZoneCycle(d, "Not/AZone");
    expect(choices.every((c) => c.kind !== "comp")).toBe(true);
    expect(choices[0].kind).toBe("local");
  });

  test("a comp zone that renders as UTC absorbs the separate UTC choice", () => {
    // Whatever the machine's local zone, the UTC candidate collapses into the
    // identical comp rendering, so no standalone "utc" choice remains.
    const choices = buildZoneCycle(d, "UTC");
    expect(choices[0].kind).toBe("comp");
    expect(choices[0].text).toBe("7 Jul 2026, 14:32 UTC");
    expect(choices.every((c) => c.kind !== "utc")).toBe(true);
  });

  // This is exactly the render the Timestamp component emits during SSR and its
  // first client render (mounted=false). It must be abbreviation-free and must
  // NOT include the viewer's local zone — the two things that differ between the
  // server and the browser. This is the direct regression guard for the reported
  // Europe/Bucharest "EEST (GMT+3)" vs "GMT+3" hydration mismatch.
  test("unmounted (SSR) omits the local zone and any zone abbreviation", () => {
    const choices = buildZoneCycle(d, "Europe/Bucharest", false);
    expect(choices.every((c) => c.kind !== "local")).toBe(true);
    expect(choices[0].kind).toBe("comp");
    expect(choices[0].text).toBe("7 Jul 2026, 17:32 GMT+3");
    // The named abbreviation ("EEST") — the token that diverges across runtimes
    // — appears in no choice.
    expect(choices.some((c) => c.text.includes("EEST"))).toBe(false);
  });
});
