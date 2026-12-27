/**
 * Files the dev servers never serve, for both the SPA's Vite server
 * (vite.config.ts) and the Astro dev server behind it (static/astro.config.mjs).
 *
 * Both servers may serve any file in the workspace (`server.fs.allow`), because
 * the app imports the engine and the dependencies from outside `src/`. That
 * workspace also holds each Worker's local secrets (`.dev.vars`), the local D1
 * database and R2 objects (`.wrangler/`), and Claude Code's local settings, and
 * a dev server can be reached from other devices (the dev-tunnel skill). So
 * those are refused, as Vite already refuses `.env` and keys.
 *
 * Setting `server.fs.deny` replaces Vite's own list, so it is repeated here
 * first. Keep it in step with Vite's default on a Vite upgrade:
 * dev-fs-deny.test.ts fails if a default goes missing.
 *
 * Plain data with no imports: the Astro config loads this file.
 */
export const DEV_FS_DENY: string[] = [
  // Vite's default (vite/dist/node/chunks/node.js, `server.fs.deny`).
  ".env",
  ".env.*",
  "*.{crt,pem,key,p12,pfx,cer,der}",
  ".npmrc",
  ".yarnrc.yml",
  "**/.git/**",
  // Local Worker secrets (wrangler dev reads these).
  ".dev.vars",
  ".dev.vars.*",
  // Local D1, R2 and KV state (wrangler dev --persist-to).
  "**/.wrangler/**",
  "*.{sqlite,sqlite3,db}",
  "*.{sqlite,sqlite3,db}-*",
  // Claude Code's local settings and its agents' notes. Not all of `.claude/`:
  // a git worktree lives in `.claude/worktrees/`, and a dev server started in
  // one must serve its source. The patterns above still hold inside it.
  "**/.claude/*",
  "**/.claude/agent-memory*/**",
];
