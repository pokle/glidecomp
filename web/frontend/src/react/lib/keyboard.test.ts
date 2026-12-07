import { describe, expect, it } from "vitest";
import { keyboardIsUp } from "./keyboard";

describe("keyboardIsUp", () => {
  it("is up when the screen shows much less than the page's viewport", () => {
    // An iPhone 14 in Safari: 664 px of page, about 330 of it left above the keyboard.
    expect(keyboardIsUp({ height: 330, scale: 1 }, 664)).toBe(true);
  });

  it("is not up for a browser toolbar that hides and shows", () => {
    expect(keyboardIsUp({ height: 664, scale: 1 }, 750)).toBe(false);
  });

  it("is not up on a desktop, where the two heights agree", () => {
    expect(keyboardIsUp({ height: 800, scale: 1 }, 800)).toBe(false);
  });

  it("is not up for a pinch-zoom, which shrinks the same viewport", () => {
    expect(keyboardIsUp({ height: 330, scale: 2 }, 664)).toBe(false);
  });
});
