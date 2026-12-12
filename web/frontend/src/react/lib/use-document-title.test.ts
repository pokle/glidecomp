import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useDocumentTitle } from "./use-document-title";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Page({ title }: { title: string | null }) {
  useDocumentTitle(title);
  return null;
}

const show = (title: string | null) => act(() => root.render(createElement(Page, { title })));

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  document.title = "Before";
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("useDocumentTitle", () => {
  it("names the tab after the page", () => {
    show("Competitions");
    expect(document.title).toBe("GlideComp - Competitions");
    show("Settings");
    expect(document.title).toBe("GlideComp - Settings");
  });

  it("leaves the tab's name alone until there is a title", () => {
    show(null);
    expect(document.title).toBe("Before");
  });
});
