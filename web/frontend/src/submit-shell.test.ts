// @vitest-environment node
/**
 * The page and the service worker must agree on what `/submit` needs to open
 * with no connection (src/submit-shell.ts, public/sw.js).
 */
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KEEP_SUBMIT_SHELL, KEPT_HEADER, loadedAssets } from "./submit-shell";
import { OUTBOX_CACHE } from "./outbox";

const ORIGIN = "https://glidecomp.test";

describe("loadedAssets", () => {
  test("names this site's build files, from both lists, once each", () => {
    expect(
      loadedAssets(
        [
          { name: `${ORIGIN}/assets/app-abc.js` },
          { name: `${ORIGIN}/assets/submit-preflight-def.js` },
          { name: `${ORIGIN}/assets/app-abc.js` },
        ],
        [`${ORIGIN}/assets/app-ghi.css`, "/assets/app-abc.js"],
        ORIGIN
      )
    ).toEqual(["/assets/app-abc.js", "/assets/app-ghi.css", "/assets/submit-preflight-def.js"]);
  });

  test("leaves out everything that is not a hashed build file of this site", () => {
    expect(
      loadedAssets(
        [
          { name: `${ORIGIN}/api/auth/me` },
          { name: `${ORIGIN}/theme-init.js` },
          { name: "https://api.mapbox.com/assets/tile.js" },
          { name: "not a url at all ::" },
          { name: `${ORIGIN}/assets/kept-123.js?v=1#frag` },
        ],
        [],
        ORIGIN
      )
    ).toEqual(["/assets/kept-123.js"]);
  });
});

describe("public/sw.js", () => {
  const sw = readFileSync(join(__dirname, "../public/sw.js"), "utf8");

  test("listens for the message the page sends, and marks a kept answer the way the page reads it", () => {
    expect(sw).toContain(`'${KEEP_SUBMIT_SHELL}'`);
    expect(sw).toContain(`'${KEPT_HEADER}'`);
  });

  test("keeps the page only together with the build files it names", () => {
    // A page load must never put a newer page beside older files: with no
    // connection that page could not start. The list of competitions is data
    // and tied to no build, so its newest good answer is kept.
    expect(sw).toContain("networkThenKept(event.request, SUBMIT_PATH, false)");
    expect(sw).toContain("networkThenKept(event.request, OPEN_COMPS_PATH, true)");
  });

  test("never touches the tracks kept to send later", () => {
    // The shell cache is replaced whole on every visit; the outbox must not be in it.
    expect(sw).not.toContain(OUTBOX_CACHE);
  });

  test("sends everything it has no part in straight to the network, after the routes it does", () => {
    const routes = sw.slice(sw.indexOf(".addRoutes(["), sw.indexOf("])", sw.indexOf(".addRoutes([")));
    const catchAll = routes.indexOf("{ condition: { requestMethod: 'GET' }, source: 'network' }");
    expect(catchAll).toBeGreaterThan(-1);
    for (const earlier of ["SUBMIT_PATH", "OPEN_COMPS_PATH", "'/assets/*'"]) {
      expect(routes.indexOf(earlier)).toBeGreaterThan(-1);
      expect(routes.indexOf(earlier)).toBeLessThan(catchAll);
    }
  });
});
