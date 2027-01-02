/**
 * Moving from one competition's analysis to another's while the first answer
 * is still being read: the page belongs to the comp in the address bar.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { useCompAnalysis } from "./use-comp-analysis";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("drops an answer whose body arrives after the reader moved to another comp", async () => {
  const body = (name: string) => ({ comp_name: name, pending_task_count: 0 });
  const answer = (name: string, json: () => Promise<unknown>) => ({
    ok: true,
    status: 200,
    headers: new Headers({ ETag: name }),
    json,
  });
  // The first comp's response has arrived; its body has not.
  let finishFirst!: (b: unknown) => void;
  const readFirst = vi.fn(() => new Promise((resolve) => (finishFirst = resolve)));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("/comp/aaaa/analysis")) return answer("First", readFirst);
      if (url.endsWith("/comp/bbbb/analysis")) return answer("Second", async () => body("Second"));
      return new Response("{}", { status: 404 });
    })
  );

  let page!: ReturnType<typeof useCompAnalysis>;
  let navigate!: ReturnType<typeof useNavigate>;
  function Probe() {
    page = useCompAnalysis();
    navigate = useNavigate();
    return null;
  }
  await act(async () =>
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/comp/aaaa/analysis"] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: "/comp/:compId/analysis", element: createElement(Probe) })
        )
      )
    )
  );
  await vi.waitFor(() => expect(readFirst).toHaveBeenCalled());

  await act(async () => void navigate("/comp/bbbb/analysis"));
  await vi.waitFor(() => expect(page.data?.comp_name).toBe("Second"));

  await act(async () => finishFirst(body("First")));
  expect(page.data?.comp_name).toBe("Second");
  expect(page.etag).toBe("Second");
  expect(document.title).toContain("Second");
});
