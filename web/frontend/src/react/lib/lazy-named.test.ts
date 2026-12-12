import { describe, expect, it } from "vitest";
import { Suspense, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { lazyNamed } from "./lazy-named";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("lazyNamed", () => {
  it("renders the module's named export once it has loaded", async () => {
    const Greeting = lazyNamed(
      async () => ({ Greeting: ({ name }: { name: string }) => createElement("p", null, `Hello ${name}`) }),
      "Greeting"
    );
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(Suspense, { fallback: "Loading" }, createElement(Greeting, { name: "Ann" })));
    });
    expect(container.textContent).toBe("Hello Ann");
    act(() => root.unmount());
  });
});
