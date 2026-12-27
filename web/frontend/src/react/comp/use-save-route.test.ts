import { describe, expect, it } from "vitest";
import { routeSavedMessage } from "./use-save-route";

describe("routeSavedMessage", () => {
  it("counts the turnpoints, and the waypoints added only when there are any", () => {
    expect(routeSavedMessage(1, 0)).toBe("Route saved: 1 turnpoint — scores will recompute");
    expect(routeSavedMessage(5, 2)).toBe(
      "Route saved: 5 turnpoints · 2 new waypoints added to the competition — scores will recompute"
    );
    expect(routeSavedMessage(3, 1)).toContain("· 1 new waypoint added");
  });
});
