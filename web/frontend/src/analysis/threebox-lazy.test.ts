/**
 * threebox-plugin is loaded only when a map first draws in 3D.
 *
 * It bundles its own three.js, about 730 KB raw and 225 KB gzipped. Every
 * Mapbox map — the report card, the task route, the waypoints map — goes
 * through mapbox-provider.ts, and only the analysis page's 3D views draw with
 * threebox. A static import anywhere would put it back on every one of those
 * pages, and nothing else would notice (review of 2026-12-10, §6.2).
 *
 * The one way in is `import('./threebox')` from mapbox-provider.ts. A
 * `import type` is fine: it is erased at build.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// vitest runs with the workspace root as cwd (web/frontend).
const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|d)\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

// A static `import … from` / `export … from` / side-effect `import '…'`,
// excluding `import type` / `export type`.
const STATIC_FROM = (spec: string) =>
  new RegExp(String.raw`^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s*['"]${spec}['"]|^\s*import\s*['"]${spec}['"]`, "m");

describe("threebox loads on demand", () => {
  it("only src/analysis/threebox.ts imports threebox-plugin statically", () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => !f.endsWith(join("analysis", "threebox.ts")))
      .filter((f) => STATIC_FROM("threebox-plugin").test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("nothing imports src/analysis/threebox.ts statically", () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => STATIC_FROM(String.raw`(?:\./|\.\./analysis/|.*/)threebox(?:\.ts)?`).test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("mapbox-provider.ts reaches it with import()", () => {
    const text = readFileSync(join(SRC, "analysis", "mapbox-provider.ts"), "utf8");
    expect(text).toContain("import('./threebox')");
  });
});
