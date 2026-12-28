// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MAP_COLOURS } from "./colours";

it("are the style sheet's, on light ground and on dark", () => {
  const css = readFileSync(join(__dirname, "comp-map.css"), "utf8");
  const all = (name: string) => [...css.matchAll(new RegExp(`--map-${name}: ([^;]+);`, "g"))].map((m) => m[1]);
  const { light, dark } = MAP_COLOURS;
  expect(all("ink")).toEqual([light.ink, dark.ink]);
  expect(all("halo")).toEqual([light.halo, dark.halo]);
  expect(all("1")).toEqual([light.track, dark.track]);
  expect(all("2")).toEqual([light.measured, dark.measured]);
});
