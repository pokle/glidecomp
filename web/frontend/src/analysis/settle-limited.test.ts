import { describe, expect, test } from "bun:test";
import { settleLimited } from "./settle-limited";

describe("settleLimited", () => {
  test("never has more than `limit` calls in flight", async () => {
    let inFlight = 0;
    let most = 0;
    await settleLimited([...Array(20).keys()], 4, async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
    });
    expect(most).toBe(4);
  });

  test("keeps the order of the items, failures included", async () => {
    const out = await settleLimited([3, 1, 2], 2, async (n) => {
      await new Promise((r) => setTimeout(r, n));
      if (n === 1) throw new Error("one");
      return n * 10;
    });
    expect(out[0]).toEqual({ status: "fulfilled", value: 30 });
    expect(out[1]).toMatchObject({ status: "rejected" });
    expect(out[2]).toEqual({ status: "fulfilled", value: 20 });
  });

  test("an empty list settles at once", async () => {
    expect(await settleLimited([], 6, async () => 1)).toEqual([]);
  });
});
