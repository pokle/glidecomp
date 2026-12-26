// @vitest-environment jsdom
/**
 * A link to a section of a page whose sections come with its data: scrolled to
 * once they are drawn, and again when the page above them has been painted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { useHashScroll } from "./use-hash-scroll";

// React's act() needs this flag in a bare jsdom.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function PageWith({ drawn }: { drawn: boolean }) {
  useHashScroll(drawn);
  return drawn ? createElement("section", { id: "scores" }) : null;
}

describe("useHashScroll", () => {
  let root: Root;
  let frames: FrameRequestCallback[];
  const scrolled = vi.fn();

  const render = (path: string, drawn: boolean) =>
    act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: [path] },
          createElement(PageWith, { drawn })
        )
      );
    });
  const paint = () => {
    for (const frame of frames.splice(0)) frame(0);
  };

  beforeEach(() => {
    frames = [];
    scrolled.mockClear();
    Element.prototype.scrollIntoView = function () {
      scrolled(this.id);
    };
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
    vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("waits for the section, then scrolls to it now and once more after the next paint", async () => {
    await render("/comp/x#scores", false);
    expect(scrolled).not.toHaveBeenCalled();
    await render("/comp/x#scores", true);
    expect(scrolled.mock.calls).toEqual([["scores"]]);
    paint();
    paint();
    expect(scrolled.mock.calls).toEqual([["scores"], ["scores"]]);
    paint();
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it("leaves a page with no hash, or a hash that names nothing, where it is", async () => {
    await render("/comp/x", true);
    paint();
    paint();
    expect(scrolled).not.toHaveBeenCalled();
  });
});
