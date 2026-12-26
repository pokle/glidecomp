/**
 * The pages that fill the screen take the height the reader can see.
 *
 * On an iPhone `100vh` is the height with Safari's toolbar collapsed. These
 * pages do not scroll, so it never collapses, and what sat at the foot of the
 * analysis page (the altitude scrubber) was behind it. `dvh` is the height on
 * show. No browser the e2e drives has such a toolbar, so there the two units
 * are equal and only the source can be checked.
 */
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FULL_SCREEN_PAGES = ["analysis.html", "analysis.css", "replay.html", "replay.css"];

describe("full-screen pages", () => {
  for (const file of FULL_SCREEN_PAGES) {
    test(`${file} never sizes to 100vh`, () => {
      const source = readFileSync(join(__dirname, file), "utf8").replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "");
      expect(source.match(/\bh-screen\b|\b100vh\b/g) ?? []).toEqual([]);
    });
  }
});
