import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useCopyFeedback } from "./use-copy-feedback";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let originalClipboard: PropertyDescriptor | undefined;
let api: ReturnType<typeof useCopyFeedback>;

function Probe({ timeoutMs }: { timeoutMs?: number }) {
  api = useCopyFeedback(timeoutMs);
  return createElement("span", null, api.copied ? "Copied!" : "Copy");
}

function setClipboard(value: { writeText: (text: string) => Promise<void> } | undefined) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useCopyFeedback", () => {
  it("copies text, sets copied to true, and resets after the default timeout", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });

    act(() => root.render(createElement(Probe)));
    expect(api.copied).toBe(false);

    let ok = false;
    await act(async () => {
      ok = await api.copy("hello");
    });

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(api.copied).toBe(true);

    act(() => void vi.advanceTimersByTime(1499));
    expect(api.copied).toBe(true);

    act(() => void vi.advanceTimersByTime(1));
    expect(api.copied).toBe(false);
  });

  it("extends the timer on a repeat copy instead of clearing early", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });

    act(() => root.render(createElement(Probe, { timeoutMs: 2000 })));

    await act(async () => {
      await api.copy("first");
    });
    expect(api.copied).toBe(true);

    act(() => void vi.advanceTimersByTime(1200));
    expect(api.copied).toBe(true);

    await act(async () => {
      await api.copy("second");
    });
    expect(api.copied).toBe(true);

    // Past the first timer's deadline (2000ms), still inside the second window.
    act(() => void vi.advanceTimersByTime(1200));
    expect(api.copied).toBe(true);

    act(() => void vi.advanceTimersByTime(800));
    expect(api.copied).toBe(false);
  });

  it("clears the pending timer on unmount", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    act(() => root.render(createElement(Probe)));
    await act(async () => {
      await api.copy("secret");
    });
    expect(api.copied).toBe(true);

    act(() => root.unmount());
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // Advancing past the timeout after unmount must not throw or warn.
    act(() => void vi.advanceTimersByTime(5000));
  });

  it("returns false without setting copied when clipboard write rejects", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    setClipboard({ writeText });

    act(() => root.render(createElement(Probe)));

    let ok = true;
    await act(async () => {
      ok = await api.copy("secret");
    });

    expect(ok).toBe(false);
    expect(api.copied).toBe(false);
  });

  it("returns false without throwing when clipboard API is unavailable", async () => {
    setClipboard(undefined);

    act(() => root.render(createElement(Probe)));

    let ok = true;
    await act(async () => {
      ok = await api.copy("secret");
    });

    expect(ok).toBe(false);
    expect(api.copied).toBe(false);
  });

  it("does not update state or schedule a timer if unmounted while copying", async () => {
    let resolveWrite!: () => void;
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        })
    );
    setClipboard({ writeText });
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    act(() => root.render(createElement(Probe)));

    let pending!: Promise<boolean>;
    act(() => {
      pending = api.copy("late");
    });
    act(() => root.unmount());

    let ok = false;
    await act(async () => {
      resolveWrite();
      ok = await pending;
    });

    expect(ok).toBe(true);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
