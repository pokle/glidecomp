import { defineConfig } from "@playwright/test";
import { API_READY_URL, WRANGLER_SHUTDOWN } from "./e2e/fixtures/stack";

// Must match the port web/scripts/ssr-e2e-serve.sh serves on — both default to
// 3100 and both honour SSR_PORT (the webServer command inherits our env), so
// the documented `SSR_PORT=…` override works end-to-end. Without this, a dev
// server already on :3100 (e.g. a worktree following the DEV_FRONTEND_PORT
// advice) gets silently reused as "the Pages runtime" via reuseExistingServer.
const SSR_URL = `http://localhost:${process.env.SSR_PORT || 3100}`;

/**
 * SSR e2e config: runs e2e/ssr.spec.ts against the built output served through
 * the real Cloudflare Pages runtime (wrangler pages dev + the SSR Function),
 * not the SPA dev server — because SSR only happens on the built dist. The
 * Workers run in one wrangler dev session (see web/scripts/dev-workers.sh) and
 * `wrangler pages dev` binds to them by name via --service, through wrangler's
 * local dev registry — every worker in a multi-config session registers there,
 * not just the primary.
 *
 * Run with: bun run test:e2e:ssr
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["**/ssr.spec.ts"],
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // discover() picks the seeded fixture out of the public comp list; a comp
  // left behind by a killed `test:e2e` run is exactly what broke it once
  // (issue #477). Sweep those first.
  globalSetup: "./e2e/global-setup.ts",
  reporter: [
    [
      "./e2e/reporters/stack-health.ts",
      { frontendUrl: SSR_URL, frontendLabel: "the Pages runtime" },
    ],
    ...(process.env.CI
      ? ([["html", { open: "never" }], ["list"]] as const)
      : ([["list"]] as const)),
  ],
  use: {
    baseURL: SSR_URL,
    headless: true,
    launchOptions: { args: ["--no-sandbox", "--disable-setuid-sandbox"] },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium" }],
  webServer: [
    {
      command: "bun run dev:workers",
      url: API_READY_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      gracefulShutdown: WRANGLER_SHUTDOWN,
    },
    {
      command: "bash web/scripts/ssr-e2e-serve.sh",
      // A path that crosses a service binding, because that is what has to be
      // ready. /comp is no proof: when its API call fails it still answers 200,
      // with the plain app shell. This one answers 500 or 503 until the Pages
      // runtime can reach the Workers, and Playwright keeps waiting. After a
      // session that was killed outright that can take 90 s (WRANGLER_SHUTDOWN
      // in e2e/fixtures/stack.ts has the reason).
      url: `${SSR_URL}/api/auth/me`,
      reuseExistingServer: !process.env.CI,
      // Build + seed + wrangler startup, and that wait — allow generous time.
      timeout: 180_000,
      gracefulShutdown: WRANGLER_SHUTDOWN,
    },
  ],
});
