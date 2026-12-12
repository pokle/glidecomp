import { describe, expect, it } from "vitest";
import { createRowKeys } from "./row-keys";

describe("createRowKeys", () => {
  it("keeps a row's key when a row before it is removed", () => {
    const k = createRowKeys();
    expect(k.sync(3)).toEqual([0, 1, 2]);
    k.remove(1);
    expect(k.sync(2)).toEqual([0, 2]);
  });

  it("gives a new row a key never used before", () => {
    const k = createRowKeys();
    k.sync(2);
    k.remove(1);
    expect(k.sync(2)).toEqual([0, 2]);
  });

  it("drops the keys past the end of a list cut short from outside", () => {
    const k = createRowKeys();
    k.sync(4);
    expect(k.sync(2)).toEqual([0, 1]);
    expect(k.sync(3)).toEqual([0, 1, 4]);
  });

  it("returns the same keys for the same list, render after render", () => {
    const k = createRowKeys();
    expect(k.sync(2)).toEqual(k.sync(2));
  });
});
