/**
 * What is sized to the screen takes the height the reader can see.
 *
 * On an iPhone `100vh` is the height with Safari's toolbar collapsed. The
 * analysis page does not scroll, so it never collapses, and what sat at the
 * foot of the page (the altitude scrubber) was behind it. `dvh` is the height
 * on show. No browser the e2e drives has such a toolbar, so there the two
 * units are equal and only the source can be checked.
 *
 * The content pages (static/) are not covered: they use it as a minimum
 * height on a page that scrolls, which hides nothing.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const files = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter(
  (f) => /\.(tsx?|css|html)$/.test(f) && !/\.test\.tsx?$/.test(f)
);

describe("screen height", () => {
  it("nothing in src/ is sized to 100vh", () => {
    expect(files).toContain("analysis.html");
    const found = files.filter((f) =>
      /\b(min-h|max-h|h)-screen\b|\b100vh\b/.test(
        readFileSync(join(__dirname, f), "utf8").replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "")
      )
    );
    expect(found).toEqual([]);
  });
});
