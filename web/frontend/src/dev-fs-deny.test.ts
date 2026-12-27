// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isFileServingAllowed, resolveConfig } from "vite";
import { DEV_FS_DENY } from "./dev-fs-deny";

// The repository root: what searchForWorkspaceRoot() gives the dev servers.
const workspace = resolve(__dirname, "../../..");

/** Would a dev server with this deny list serve the file at this path? */
async function serves(path: string): Promise<boolean> {
  const config = await resolveConfig(
    {
      configFile: false,
      root: resolve(workspace, "web/frontend/src"),
      logLevel: "silent",
      server: { fs: { allow: [workspace], deny: DEV_FS_DENY } },
    },
    "serve"
  );
  return isFileServingAllowed(config, `/@fs${resolve(workspace, path)}`);
}

describe("DEV_FS_DENY", () => {
  it.each([
    "web/workers/auth-api/.dev.vars",
    "web/workers/competition-api/.dev.vars.production",
    "web/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/0123abcd.sqlite",
    "web/.wrangler/state/v3/r2/glidecomp-igc/blobs/abc",
    "local.sqlite",
    "local.sqlite-wal",
    ".claude/settings.local.json",
    ".claude/agent-memory/some-agent/MEMORY.md",
    ".claude/worktrees/some-branch/web/workers/auth-api/.dev.vars",
    ".claude/worktrees/some-branch/.claude/settings.local.json",
    ".env",
    ".env.local",
    ".git/config",
    "web/workers/auth-api/key.pem",
  ])("refuses %s", async (path) => {
    expect(await serves(path)).toBe(false);
  });

  it.each([
    "web/engine/src/geo.ts",
    "web/frontend/src/app.html",
    "node_modules/react/index.js",
    "package.json",
    ".claude/worktrees/some-branch/web/engine/src/geo.ts",
  ])("still serves %s", async (path) => {
    expect(await serves(path)).toBe(true);
  });

  it("keeps every entry of Vite's own default", async () => {
    const config = await resolveConfig({ configFile: false, logLevel: "silent" }, "serve");
    for (const pattern of config.server.fs.deny) expect(DEV_FS_DENY).toContain(pattern);
  });

  it("is the list both dev servers use", () => {
    const vite = readFileSync(resolve(__dirname, "../vite.config.ts"), "utf-8");
    const astro = readFileSync(resolve(__dirname, "../static/astro.config.mjs"), "utf-8");
    expect(vite).toMatch(/deny: DEV_FS_DENY/);
    expect(astro).toMatch(/fs: \{ deny: DEV_FS_DENY \}/);
  });
});
