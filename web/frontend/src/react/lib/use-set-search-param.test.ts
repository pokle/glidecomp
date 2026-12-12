import { describe, expect, it } from "vitest";
import { withParams } from "./use-set-search-param";

describe("withParams", () => {
  it("sets and removes the parameters named, and keeps the rest", () => {
    const before = new URLSearchParams("class=open&pilot=Ann&q=x");
    const after = withParams(before, { class: "sport", pilot: null });
    expect(after.toString()).toBe("class=sport&q=x");
    expect(before.toString()).toBe("class=open&pilot=Ann&q=x");
  });

  it("adds a parameter that was not there", () => {
    expect(withParams(new URLSearchParams(""), { q: "corryong" }).toString()).toBe("q=corryong");
  });
});
