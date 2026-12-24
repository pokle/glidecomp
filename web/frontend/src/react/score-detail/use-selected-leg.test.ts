import { describe, expect, it } from "vitest";
import type { FlightLeg } from "./flight-comparison";
import { legFromParam } from "./use-selected-leg";

const legs = [1, 2, 3].map((number) => ({ number }) as FlightLeg);

describe("legFromParam", () => {
  it("reads a leg the pilot flew, and nothing else", () => {
    expect(legFromParam("2", legs)?.number).toBe(2);
    for (const bad of [null, "", "0", "4", "-1", "2.0", "two"]) {
      expect(legFromParam(bad, legs)).toBeNull();
    }
  });
});
