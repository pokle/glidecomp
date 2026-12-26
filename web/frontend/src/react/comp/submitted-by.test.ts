import { describe, expect, test } from "vitest";
import { submittedBy } from "./submitted-by";

describe("submittedBy", () => {
  test("names who filed a track, and says when nobody signed in", () => {
    expect(submittedBy("Jane Smith")).toBe("Submitted by Jane Smith");
    expect(submittedBy("anonymous submission")).toBe("Submitted without signing in");
  });
});
