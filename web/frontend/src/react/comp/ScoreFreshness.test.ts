/**
 * The re-score poll when the stale body changes under it: an organiser's
 * second edit refetches the scores, and the page then waits on a new ETag.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ScoreFreshness } from "./ScoreFreshness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const render = (etag: string) =>
  act(async () =>
    root.render(
      createElement(ScoreFreshness, {
        computedAt: "2026-01-01T00:00:00Z",
        stale: true,
        timezone: "UTC",
        etag,
        pollUrl: "/score",
      })
    )
  );

/** In steps, so each answer lands before the next wait is timed. */
async function advance(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    await act(async () => void vi.advanceTimersByTime(1_000));
  }
}

const sentEtag = (call: unknown[] | undefined) =>
  (call?.[1] as { headers: Record<string, string> }).headers["If-None-Match"];

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ScoreFreshness polling", () => {
  it("polls with the new ETag when it changes while the first poll is in flight", async () => {
    let answerFirst!: (res: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    await render("a");
    await advance(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await render("b");
    await act(async () => answerFirst({ ok: true, status: 200 }));
    expect(container.textContent).not.toContain("Re-score finished");

    await advance(4);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentEtag(fetchMock.mock.calls[1])).toBe("b");
    expect(container.textContent).toContain("Re-score finished");
  });

  it("gives a new ETag its own two minutes after the last one gave up", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 304 });
    vi.stubGlobal("fetch", fetchMock);

    await render("a");
    await advance(200);
    const before = fetchMock.mock.calls.length;
    await advance(60);
    expect(fetchMock).toHaveBeenCalledTimes(before);

    await render("b");
    await advance(4);
    expect(fetchMock).toHaveBeenCalledTimes(before + 1);
    expect(sentEtag(fetchMock.mock.calls[before])).toBe("b");
  });
});
