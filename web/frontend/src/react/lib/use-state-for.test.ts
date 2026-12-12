import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStateFor } from "./use-state-for";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let painted: string[] = [];
let set: (v: string) => void = () => {};

function Probe({ id }: { id: string }) {
  const [value, setValue] = useStateFor(id, `fresh ${id}`);
  set = setValue;
  painted.push(value);
  return null;
}

const show = (id: string) => act(() => root.render(createElement(Probe, { id })));

beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
  painted = [];
});

afterEach(() => act(() => root.unmount()));

describe("useStateFor", () => {
  it("keeps what was set while the key stays", () => {
    show("a");
    act(() => set("edited"));
    show("a");
    expect(painted.at(-1)).toBe("edited");
  });

  it("starts again when the key changes, without a render of the old value", () => {
    show("a");
    act(() => set("edited"));
    painted = [];
    show("b");
    expect(painted).not.toContain("edited");
    expect(painted.at(-1)).toBe("fresh b");
  });
});
