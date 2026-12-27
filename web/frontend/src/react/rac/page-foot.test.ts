/**
 * The buttons a page ends in (docs/interaction-guide.md 5.4): which is the
 * main one once the reader's own are left out, that a place to go is a real
 * link and an act is a button, and that the row is drawn once, by `Page`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { Page } from "./page-bar";
import { FOOT_MAX, PageFoot, type FootActions } from "./page-foot";
import { Tab, TabList, TabPanel, Tabs } from "./tabs";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(MemoryRouter, null, node)));
  return container;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

const labels = (el: Element) =>
  [...el.querySelectorAll('nav[aria-label="Next steps"] li')].map((li) => li.textContent);
/** The filled button carries the primary colour; the rest are outlined. */
const filled = (el: Element) =>
  [...el.querySelectorAll(".bg-primary")].map((button) => button.textContent);

const THREE: FootActions = [
  { label: "Next pilot: Ada", to: "/comp/a/scores/b" },
  { label: "Scores", to: "/comp/a/scores" },
  { label: "Comp analysis", to: "/comp/a/analysis" },
];

describe("PageFoot", () => {
  it("draws a place to go as a link and an act as a button", () => {
    const onAction = vi.fn();
    const el = render(
      createElement(PageFoot, {
        actions: [
          { label: "Browse competitions", to: "/comp" },
          { label: "Import CSV…", onAction },
        ],
      })
    );
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/comp");
    expect(el.querySelector("a")?.textContent).toBe("Browse competitions");
    const button = el.querySelector("button")!;
    expect(button.textContent).toBe("Import CSV…");
    act(() => button.click());
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("fills the first button alone", () => {
    expect(filled(render(createElement(PageFoot, { actions: THREE })))).toEqual([
      "Next pilot: Ada",
    ]);
  });

  it("makes the first one LEFT the main one, when this reader may not use the first", () => {
    const el = render(createElement(PageFoot, { actions: [false, null, undefined, ...THREE.slice(1)] }));
    expect(labels(el)).toEqual(["Scores", "Comp analysis"]);
    expect(filled(el)).toEqual(["Scores"]);
  });

  it("draws nothing at all for no buttons: an empty landmark is noise", () => {
    expect(render(createElement(PageFoot, { actions: [false, undefined] })).innerHTML).toBe("");
  });

  it(`stops at ${FOOT_MAX}`, () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ label: `Page ${i}`, to: `/${i}` }));
    expect(labels(render(createElement(PageFoot, { actions: many })))).toHaveLength(FOOT_MAX);
  });

  it("gives a file its download, and a new tab its opener rule", () => {
    const el = render(
      createElement(PageFoot, {
        actions: [
          { label: "Area map (PDF)", to: "/map.pdf", download: "" },
          { label: "Task file (.xctsk)", to: "/task.xctsk", target: "_blank" },
        ],
      })
    );
    const [saved, opened] = el.querySelectorAll("a");
    expect(saved!.hasAttribute("download")).toBe(true);
    expect(opened!.getAttribute("target")).toBe("_blank");
    expect(opened!.getAttribute("rel")).toBe("noopener");
  });
});

describe("Page foot", () => {
  const page = (props: { foot?: FootActions; fill?: boolean }) =>
    createElement(Page, { bar: null, children: "The page", ...props });

  it("is after everything on the page", () => {
    const el = render(page({ foot: THREE }));
    expect(el.textContent!.startsWith("The page")).toBe(true);
    expect(labels(el)).toHaveLength(3);
  });

  it("is not on a page with the screen to itself", () => {
    expect(labels(render(page({ foot: THREE, fill: true })))).toEqual([]);
  });

  it("is drawn once inside the kit's tabs, which render the page twice", () => {
    const el = render(
      createElement(Tabs, {
        children: createElement(Page, {
          bar: createElement(TabList, {
            "aria-label": "Lists",
            children: createElement(Tab, { id: "a", children: "Tracks" }),
          }),
          foot: THREE,
          children: createElement(TabPanel, { id: "a", children: "The page" }),
        }),
      })
    );
    expect(el.querySelectorAll('nav[aria-label="Next steps"]')).toHaveLength(1);
    // The collection pass is real markup on the server, in a <template>.
    expect([...el.querySelectorAll("template")].some((t) => t.innerHTML.includes("Next steps"))).toBe(false);
  });
});
