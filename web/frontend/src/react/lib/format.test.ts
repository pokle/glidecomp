import { describe, expect, it } from "vitest";
import { formatRankedScore, formatScore } from "./format";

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
