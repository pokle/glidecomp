/**
 * The buttons a page ends in (docs/interaction-guide.md 5.4): which is the
 * main one once the reader's own are left out, that a place to go is a real
 * link and an act is a button, that the row is drawn once, by `Page`, and that
 * the bar's ⋯ has the same actions.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ListIcon, SettingsIcon } from "lucide-react";
import { Page, PageBar } from "./page-bar";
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
  { label: "Next pilot: Ada", icon: ListIcon, to: "/comp/a/scores/b" },
  { label: "Scores", icon: ListIcon, to: "/comp/a/scores" },
  { label: "Comp analysis", icon: ListIcon, to: "/comp/a/analysis" },
];

describe("PageFoot", () => {
  it("draws a place to go as a link and an act as a button", () => {
    const onAction = vi.fn();
    const el = render(
      createElement(PageFoot, {
        actions: [
          { label: "Browse competitions", icon: ListIcon, to: "/comp" },
          { label: "Import CSV…", icon: ListIcon, onAction },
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
    const many = Array.from({ length: 6 }, (_, i) => ({ label: `Page ${i}`, icon: ListIcon, to: `/${i}` }));
    expect(labels(render(createElement(PageFoot, { actions: many })))).toHaveLength(FOOT_MAX);
  });

  it("gives a file its download, and a new tab its opener rule", () => {
    const el = render(
      createElement(PageFoot, {
        actions: [
          { label: "Area map (PDF)", icon: ListIcon, to: "/map.pdf", download: "" },
          { label: "Task file (.xctsk)", icon: ListIcon, to: "/task.xctsk", target: "_blank" },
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

describe("the foot in the bar's ⋯", () => {
  // An open menu asks for it, and the test DOM has none.
  beforeAll(() => vi.stubGlobal("CSS", { escape: (s: string) => s }));
  afterAll(() => vi.unstubAllGlobals());

  const TRAIL = [{ label: "Competitions", to: "/comp" }];
  type Bar = Parameters<typeof PageBar>[0];
  const page = (bar: Partial<Bar>, foot: FootActions = THREE) =>
    createElement(Page, {
      bar: createElement(PageBar, { title: "Ada", trail: TRAIL, ...bar }),
      foot,
      children: "The page",
    });
  const more = (el: Element) => el.querySelector<HTMLButtonElement>('[aria-label="More actions"]');
  /** Opens ⋯ and reads its rows, with "—" for a rule between groups. */
  const rows = (el: Element) => {
    act(() => more(el)!.click());
    return [...document.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent
    );
  };
  /** The closed menus' links, for a crawler and a screen reader. */
  const hidden = (el: Element) =>
    [...el.querySelectorAll('nav[aria-label="Page actions"] a')].map((a) => a.textContent);

  it("is there with no actions of the page's own", () => {
    const el = render(page({}));
    expect(rows(el)).toEqual(["Next pilot: Ada", "Scores", "Comp analysis"]);
  });

  it("is the first group, above the page's own", () => {
    const el = render(
      page({ actions: [{ id: "s", label: "Settings", icon: SettingsIcon, to: "/settings" }] })
    );
    expect(rows(el)).toEqual(["Next pilot: Ada", "Scores", "Comp analysis", "—", "Settings"]);
  });

  it("brings up a row the page has already, and keeps the rule it stood under", () => {
    const row = (label: string, to: string, group = false) => ({ id: to, label, icon: ListIcon, to, group });
    const el = render(
      page({
        actions: [
          row("Share", "/share"),
          row("Scores", "/comp/a/scores", true),
          row("Settings", "/settings"),
        ],
      })
    );
    expect(rows(el)).toEqual([
      "Next pilot: Ada", "Scores", "Comp analysis", "—", "Share", "—", "Settings",
    ]);
  });

  it("does not repeat a button of the bar, or a row of a second menu", () => {
    const el = render(
      page({
        add: { label: "Next pilot: Ada", to: "/comp/a/scores/b" },
        primary: { label: "Comp analysis", word: "Analysis", to: "/comp/a/analysis", icon: ListIcon },
        actions: [
          {
            id: "more",
            label: "Look at",
            children: [{ id: "scores", label: "Scores", to: "/comp/a/scores" }],
          },
        ],
      })
    );
    expect(rows(el)).toEqual(["Look at"]);
  });

  it("does what the button at the foot does", () => {
    const onAction = vi.fn();
    const el = render(page({}, [{ label: "QR code", icon: ListIcon, onAction }]));
    rows(el);
    act(() => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("does not put a link in the page's markup twice", () => {
    const el = render(
      page({
        actions: [
          { id: "scores", label: "Scores", to: "/comp/a/scores" },
          { id: "row", label: "Google Earth", to: "/kml", onPage: true },
          { id: "s", label: "Settings", to: "/settings" },
        ],
      })
    );
    expect(hidden(el)).toEqual(["Settings"]);
  });

  it("is not on a top-level page, whose ☰ is the way on", () => {
    const el = render(page({ trail: [] }));
    expect(more(el)).toBeNull();
    expect(labels(el)).toHaveLength(3);
  });

  it("goes with the foot when the page has none to draw", () => {
    expect(more(render(page({}, [false, undefined])))).toBeNull();
  });
});
