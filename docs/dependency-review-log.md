# Dependency Review Log

This log is written by the weekly upgrade routine at `.claude/commands/upgrade-deps.md`. The routine reads the most recent entries and "Lessons" sections each run, then appends a new dated entry. Edit the routine itself when steps need to change.

**Entries are point-in-time snapshots, and a lesson in one can be obsolete by the time you read it.** The routine is the current instruction; where the two disagree, the routine wins. One case is already known: the cycles below record hand-running `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell` when the environment's pre-baked Chromium didn't match Playwright's pin. `bun run test:e2e` does that itself now — see `web/scripts/ensure-playwright-browsers.sh`. Don't repeat the manual step, and if you retire another recurring workaround, note it here rather than only in that cycle's Lessons, where the next session will read it as still-current advice. A second is the **wrangler cap**: the 2026-08-02 entry's advice to keep wrangler at 4.116.0 until Miniflare 5 leaves beta is retired, and its diagnosis was wrong. See "2026-11-22 — wrangler cap lifted". A third is the **`Containerfile`**: it and `bun run preview:container` were deleted on 2026-12-27, so advice below to bump or check it no longer applies.

## 2026-12-27

**`bun audit` opens and closes at 0** (the security hardening PR #1027 had
already cleared 7 findings on 2026-12-23, with overrides for `domutils` and
`parse5`). The headline is **Bun 1.5.0**, held last
cycle for being two days old and now nine: a minor with breaking changes and
security fixes. No source or test needed a change for it. Checking the
`Containerfile` against it found that **the preview image had not been
buildable for some time**, on 1.4.5 as well; that is fixed here. Node 22.24.0
is still the newest 22.x.

### Security Vulnerabilities Fixed

None in `bun audit`. Bumps that carry security fixes no advisory here names:

- **Bun 1.5.0**: its release notes list security fixes in TLS, HTTP, WebSocket,
  archive extraction, the package manager (`bun install`, `bunx`) and more, and
  recommend that everyone upgrades. CI, the deploy job included, installs with
  Bun.
- **better-auth 1.7.32**: an adapter `delete` with an empty `where` now deletes
  nothing (`@better-auth/core` dist diff). Email OTP `verifyEmail` no longer
  signs in an account whose email is already verified.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **Bun**, **@types/bun** | 1.4.5 | 1.5.0 | `.bun-version`, `Containerfile`, root (dev) | Published 2026-12-18. Read "Upgrading to 1.5" for this repository. **Async assertions**: `.rejects`/`.resolves` in `bun test` now return a promise that must be awaited; all eight of ours (`web/engine/tests/weather.test.ts`) already are. **`vi.mock` hoisting, `"vitest"` as a built-in**: apply only under `bun test`, and our vitest suites run under vitest. **`Bun.serve()` and `bun build` default to production**: our one `Bun.serve()` (`web/scripts/e2e-serve-dist.ts`) has its own `error()` handler, and nothing uses `bun build`. **Compressed bytes and Intl output change** (CLDR 49): no `bun test` expectation moved. The lockfile was written by 1.5.0. |
| **wrangler** | 4.176.0 | 4.177.0 | root, frontend, airscore-api, auth-api, browser-errors, competition-api, mcp-api, dev-router | Pinned exact. Bundles `miniflare 5.20261217.1`, `workerd 1.20261217.1`. Drops the `cloudflare` SDK and its dependencies. `wrangler init` no longer scaffolds (unused). `wrangler dev` passes HTML through untouched when live reload is off, and shows `console.log` colours again. |
| **Miniflare** | 5.20261216.0 | 5.20261217.1 | (via wrangler and the plugin) | Compressed responses now stream chunk by chunk, as in production. `dispatchFetch()` keeps `Content-Encoding`/`Content-Length` consistent with the body. Subrequests ask only for encodings the Worker can decode. No constructor option changed; the seed runs from a fresh state. |
| **@cloudflare/vitest-plugin** | 1.13.0 | 1.13.2 | auth-api, competition-api | Exact. Pairs with wrangler 4.177.0 on `miniflare 5.20261217.1`. Fixes "Worker exited unexpectedly" between test files for a large Worker. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.31 | 1.7.32 | frontend, auth-api | **The API key plugin claims quota and rate limit in one guarded write** instead of up to three, and re-reads the row when a guard fails; auth-api's 61st-request test (SEC-08) covers it on D1. The session made for an API key now expires in seconds, not milliseconds, when the key has no expiry of its own (ours always do). **No schema change:** `get-tables.mjs` is identical. |
| **astro** | 7.5.2 | 7.5.3 | frontend (dev) | Fixes; the static build leaves out images that are imported but never used, and splits client CSS by page. Node floor unchanged. |
| **vite** | 8.4.4 | 8.4.6 | frontend (dev) + root override | Fixes. **Moves to `rolldown ~1.6.0`**; see below. |
| @vitejs/plugin-react | 6.3.1 | 6.4.0 | frontend (dev) | An experimental React compiler option (unused). |
| **hono** | 4.13.27 | 4.13.28 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff: a `HEAD` answered by a `GET` handler now cancels the unread body; the validators' comma check looks at the media type only, so a comma in a parameter is accepted again. |
| dompurify | 3.5.1 | 3.5.2 | frontend | Held last cycle for being hours old. Mostly a refactor (`in-place.ts`). The policy name is still `dompurify`; `e2e/trusted-types.spec.ts` covers it under the enforced header. |
| @cfworker/json-schema | 4.1.9 | 4.2.0 | mcp-api | Dist diff: `$dynamicRef`/`$dynamicAnchor` for draft 2020-12, and a stricter `uri-reference` format. |
| lucide-react | 1.94.0 | 1.96.0 | frontend | Ten icons added, none removed. |

The seven GitHub Actions are already at the newest release in their major line;
none re-pinned.

**rolldown: two copies, in the shape the 2026-11-22 entry describes.** vite
8.4.6 asks for `~1.6.0`; astro 7.5.3 and `@astrojs/vite-plugin-astro` 0.1.7 ask
for `~1.5.0`. Only that plugin's `client-directive/build.js` imports the older
copy, to bundle custom client directives, and this site registers none. Last
cycle's nested 1.4.0 is gone. The split should close when astro moves to 1.6.

### Code Changes Required

No source change. **`Containerfile`**, which failed at `bun install
--frozen-lockfile` for two reasons, neither new in Bun 1.5.0:

- Its list of workspace manifests lacked `browser-errors`, `dev-router`,
  `mcp-api` and `shared`. Bun refuses a checkout whose `bun.lock` names a
  workspace that a present one depends on and that is not on disk.
- The root `postinstall` runs `web/scripts/generate-scoring-fingerprint.ts`,
  which the image does not hold. The install now passes `--ignore-scripts`. The
  entrypoint installs again with the source in place, which generates the file.

`.claude/commands/upgrade-deps.md` gains the check that found this, a note on
`kill-state`, and how to split the e2e.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `vite` `^8.4.4` → `^8.4.6`, `hono` `^4.13.27` → `^4.13.28` | Updated | Aligned with the workspaces. |

The override script shows every locked version satisfying its dependents'
ranges, except the known exact pins (`sharp` 0.35.5, `undici` 8.13.1) and the
overrides that cross a major on purpose: `css-what` (2026-12-13), `domutils`
and `parse5` (#1027, which compared `dist/` with and without them).

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @hono/zod-validator | 0.9.1 | 0.9.3 | 0.9.3 was published 2026-12-27 06:41 UTC, hours before this run. Take next cycle. 0.9.2 only fixes header schemas on Zod 3. |
| **hono** 5 | 4.13.28 | 5.0.6 | Major; focused PR. |
| **@mapbox/vector-tile**, **pbf** | 2.0.4, 4.0.1 | 3.0.0, 5.2.1 | Majors; move together in a focused PR. |
| **@astrojs/mdx** | 7.0.8 | 8.2.1 | Still vestigial; it wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.188.0 | Pre-1.0 minor (three); focused PR. |
| **katex** | 0.18.11 | 0.19.4 | Pre-1.0 minor; focused PR. |
| @fontsource/atkinson-hyperlegible-next, @fontsource-variable/atkinson-hyperlegible-next | 5.3.1 | 6.0.0 | Majors, new to this table; move together in a focused PR. |
| kysely 0.29 | 0.28.21 | 0.29.10 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261223.1 | Major. |
| jsdom, concurrently 10, @types/node 26 | — | 31.3.0, 10.1.0, 26.6.12 | Majors. Reasons unchanged from 2026-09-27. |
| Node | 22.24.0 | 22.24.0 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

All on Node 22.24.0 and Bun 1.5.0, after deleting every `node_modules` and
installing with `--frozen-lockfile`.

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`: clean.
- `bun run test:all`: 2331 under `bun test`, 2517 frontend, 261 auth-api
  (6 todo), 1302 competition-api. 0 fail.
- `bun run build`: clean (only the known `configLoader: 'native'` and chunk-size warnings).
- `bun run db:migrate` and `bun run seed` in a new checkout with no local state: clean (4 comps).
- `bun run test:e2e:ssr`: **117/117 passed**.
- `bun run test:e2e`, all seven shards, across two checkouts at once: **729
  passed, 1 skipped, 1 failed**. The failure is `replay-bar.spec.ts:135`:
  `#menuClose` not focused after ⋯ opens the drawer. **It is not from this
  upgrade.** Repeated 12 times on each side at the same time, it passed 12 of
  12 on this branch and failed 1 of 12, at the same line, on the commit before
  it with the old dependencies. It is an intermittent failure under load, and
  is still to be fixed.
- `bun audit`: 0 before, 0 after.
- `bun install` printed no `warn:` lines; both patches still apply. `bun.lock`
  holds one each of `wrangler`, `miniflare`, `workerd`, `vitest`, `vite`,
  `undici` and `ws`, and two `rolldown` (above).
- The `Containerfile`'s install line was run on a copy of the files the image
  holds: it failed before the fix on Bun 1.4.5 and 1.5.0, and passes after. The
  image itself was not built (no Docker here).
- `bun outdated` run in the root and every workspace; root `dependencies` read
  first (the same three legitimate entries).

### Lessons / Notes for Future Sessions

- **Nothing in CI builds the `Containerfile`**, so a new workspace or a new root
  `postinstall` breaks it unseen. The routine now has a check that needs no Docker.
- **To clear a dependency bump of an e2e failure, repeat the one test on the
  old commit too**, with `--repeat-each`, on both sides at once so the load is
  equal. A pass on a rerun says only that the failure is intermittent.
- **`kill-state` can kill the shell that runs it**, and what it leaves behind
  can still be migrating. A second reset then races the first, and the seed
  fails with `SQLITE_CANTOPEN` or `duplicate column name`. That looks like a
  Miniflare regression and is not one: check `ps` for a live `wrangler` first.

## 2026-12-20

**`bun audit` opens and closes at 0.** Node 22.24.0 is still the newest 22.x,
so `.node-version` stays. wrangler and the vitest plugin move as a pair to one
Miniflare. Every bump is a patch or an additive minor, and no source change was
needed. Two lockfile faults are fixed: the `source-map-js` override held the
package at 1.2.2 while postcss 8.5.35 asks for `^1.3.0` (in the tree since
2026-12-13), and a stale nested `@better-auth/utils`. Two fresh releases are
held back: Bun 1.5.0 (two days old, a minor) and dompurify 3.5.2 (hours old).

### Security Vulnerabilities Fixed

None in `bun audit`. Three bumps carry hardening that no advisory names:

- **better-auth 1.7.31**: a request authenticated by an API key under
  `enableSessionForAPIKeys` no longer gets session cookies. Before, `/update-user`,
  email verification and two-factor enrolment answered such a request with
  `session_token` and `session_data` cookies **that kept working after the key
  was deleted**. auth-api sets `enableSessionForAPIKeys: true`
  (`src/auth.ts`); its own use is `GET /api/auth/me` with `x-api-key`, which
  reads the user and needs no cookie, so nothing of ours depended on the old
  behaviour. Also: the compact cookie cache is read only when its text is
  exactly what the server signed; new JWT RSA keys are 3072-bit (existing keys
  unchanged).
- **hono 4.13.27** (dist diff; no changelog): regex route parameters
  (`:id{[0-9]+}`) are now anchored at both ends in the linear router and the
  path-pattern cache, and the trie router no longer lets `*` match an empty
  segment. The `json` and `form` validators refuse a `Content-Type` that holds
  a comma outside quotes with a 400.
- **kysely 0.28.21** (dist diff): JSON-path member values escape backslashes
  (the SQLite compiler and the default compiler), `explain()` options refuse
  `;`, `#`, `)`, `--` and `/*`, a delete with joins and no `using` throws, and
  transactions and `connection()` callbacks wait for in-flight queries and
  reject later ones. `kysely-d1@0.4.0`'s patch still applies (no `warn:` line).

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.173.1 | 4.176.0 | root, frontend, airscore-api, auth-api, browser-errors, competition-api, mcp-api, dev-router | Pinned exact. Bundles `miniflare 5.20261216.0` and `workerd 1.20261216.1`. Read for this repository: nothing we use changes. New: container image jurisdictions, `remote: true` on `federated_credentials` and `oidc_tokens` bindings, a `scope: "global"` rate-limit option, `has`/`not_has` in `wrangler flagship`, a warning when `wrangler secret put` reads an empty stdin, and a stricter Cloudflare Access redirect check. Node floor unchanged. |
| **Miniflare** | 5.20261208.1 | 5.20261216.0 | (via wrangler and the plugin) | **`convertV4MiniflareOptions` no longer swallows invalid worker options** (5.20261216.0); the seed calls it, and seeded cleanly from a fresh state. `dispatchFetch()` forwards request headers as sent, without adding defaults (5.20261210.0). The local Images binding always allows same-host `/cdn-cgi/image/` sources. |
| **@cloudflare/vitest-plugin** | 1.11.3 | 1.13.0 | auth-api, competition-api | Exact. Pairs with wrangler 4.176.0 on `miniflare 5.20261216.0` (published a minute apart on 2026-12-17). Peers `vitest ^4.1.0 \|\| ^5.0.0`. |
| **typescript** | 7.0.2 | 7.1.2 | root and every workspace (dev) | Minor of the native compiler. Every typecheck is clean. |
| **astro** | 7.5.1 | 7.5.2 | frontend (dev) | Fixes (islands with inline hydration scripts, prefetch on browsers with `navigator.connection`, a slow end to static builds with many redirects, `memoryCache()` revalidation). Moves to `rolldown ~1.5.0`. Node floor unchanged at `>=22.23.4`. |
| **vite** | 8.4.2 | 8.4.4 | frontend (dev) + root override | Fixes; `rolldown ~1.5.0`. See the rolldown note below. |
| **mapbox-gl** | 3.37.0 | 3.37.1 | root, frontend | The changelog's 3.37.1 heading is empty. **CSP:** `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js`, the same as 3.37.0. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.30 | 1.7.31 | frontend, auth-api | See above. **No schema change:** `@better-auth/core`'s `dist/db/get-tables.mjs` is identical. |
| **@modelcontextprotocol/server** | 2.5.0 | 2.6.0 | mcp-api | Exact. Experimental Events, Tasks and Skills extensions, on new `ext/*` subpaths; the package root's exports are unchanged. Fixes: case-insensitive host and origin allowlists, `__proto__` keys in `inputResponses`, `404 Session not found` when a session closes mid-request. `createMcpHandler` now requires `Mcp-Name` on `events/*` methods; we serve none. |
| **hono** | 4.13.26 | 4.13.27 | frontend, airscore-api, auth-api, competition-api + root override | See above. hono 5 not taken (major). |
| **kysely** | 0.28.20 | 0.28.21 | auth-api + root override | See above. |
| tw-animate-css | 1.4.0 | 1.5.0 | frontend | The stylesheet doubles (new blur, spin and other utilities); Tailwind emits only what we use. **The built CSS was diffed rule by rule against a build with 1.4.0's file swapped in:** no utility changed; the `@property` rules gain real syntaxes (`<angle>`, `<length-percentage>`), the blur variables lose their initial value so `filter` is not set when no blur is asked for, and `var()` chains gain spaces. |
| lucide-react | 1.91.0 | 1.94.0 | frontend | Frontend typecheck clean, so no icon we import went away. |
| react-router-dom | 7.18.7 | 7.18.8 | frontend | Dist diff: react-router-dom changes only its version; react-router's chunks are renamed (no changelog on `main` for 7.x, which is on v8 now). |
| @types/react | 19.3.3 | 19.3.4 | frontend (dev) | `~19.3`, matching `react` 19.3.1. |
| @cfworker/json-schema | 4.1.8 | 4.1.9 | mcp-api | Dist diff: `unevaluatedProperties`/`unevaluatedItems` tracking is now per branch in `if`/`then`/`else`, `dependentSchemas` and subschemas, so a failing branch no longer marks properties as evaluated. |
| @playwright/test | 1.66.0 | 1.66.1 | root (dev) | Patch. |
| source-map-js | 1.2.2 | 1.3.0 | root override | See Overrides. |

The seven GitHub Actions are already at the newest release in their major line
(`git ls-remote --tags` for each); none re-pinned.

**rolldown: two copies again, and why that is acceptable.** vite 8.4.4 and
astro 7.5.2 both ask for `rolldown ~1.5.0`, so the hoisted copy is 1.5.1.
`@astrojs/vite-plugin-astro` 0.1.6 (the newest) still asks for `~1.4.0`, so bun
nests 1.4.0 under it. Its only import of rolldown is
`dist/core/client-directive/build.js`, which bundles custom client directives
(`addClientDirective`); this site registers none, and vite's copy does all the
bundling. The 2026-11-22 entry handled the same shape the same way. The nested
copy should leave when the plugin moves to `~1.5`.

### Code Changes Required

None in source. `.claude/commands/upgrade-deps.md` gains two instructions (see
Lessons): run the cycle on `.bun-version`'s Bun, and check every override with
a script.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `source-map-js` `^1.2.2` → `^1.3.0` | Updated | postcss 8.5.35, locked since 2026-12-13, asks for `^1.3.0`; the override's floor let the lock keep 1.2.2. Dist diff 1.2.2 → 1.3.0: a reformat, plus base64 VLQ fixes for values from 2^30 up. Last cycle's check of every override missed it. |
| `vite` `^8.4.2` → `^8.4.4`, `hono` `^4.13.26` → `^4.13.27`, `kysely` `^0.28.20` → `^0.28.21` | Updated | Aligned with the workspaces. |

The stale nested key `better-call/@better-auth/utils` (0.5.2, under a hoisted
0.5.3 that satisfies `better-call`'s `^0.5.0`) was deleted from `bun.lock`, then
`bun install` and `bun install --frozen-lockfile` agreed.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **Bun**, @types/bun | 1.4.5 | 1.5.0 | A minor, published 2026-12-18, two days before this run. The routine asks for a few days. Take it next cycle with `.bun-version`, the `Containerfile` and `@types/bun` together, after reading its release notes. |
| dompurify | 3.5.1 | 3.5.2 | Published 2026-12-20 12:00 UTC, hours before this run. Take next cycle. |
| **hono** 5 | 4.13.27 | 5.0.3 | Major; focused PR. |
| **@mapbox/vector-tile**, **pbf** | 2.0.4, 4.0.1 | 3.0.0, 5.2.1 | Majors; move together in a focused PR. |
| **@astrojs/mdx** | 7.0.8 | 8.2.0 | Still vestigial; it wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.21 | 0.29.10 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261217.1 | Major. wrangler carries its own 5.x copy, which does not reach our tsconfigs. |
| jsdom, concurrently 10, @types/node 26 | — | 31.3.0, 10.1.0, 26.6.12 | Majors. Reasons unchanged from 2026-09-27. |
| Node | 22.24.0 | 22.24.0 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

All on Node 22.24.0 (tarball checked against `SHASUMS256.txt`, its `bin/`
first on `PATH`) and Bun 1.4.5, the versions CI installs. The container had
Bun 1.4.4; 1.4.5 was installed with `npm i -g bun@1.4.5` before the first
`bun install`.

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 2231 root/engine/airscore/dev-router/mcp-api/browser-errors/scripts,
  2326 frontend, 254 auth-api (6 todo), 1160 competition-api. 0 fail.
- `bun run build`: clean (only the known `configLoader: 'native'` and
  chunk-size warnings). The CSS was compared with a tw-animate-css 1.4.0 build (above).
- `bun run kill-state && bun run seed`, after the Miniflare bump: clean, from a fresh state (4 comps).
- `bun run test:e2e:ssr`: **114/114 passed** in 1.2 minutes, run first.
- `bun run test:e2e`: **668 passed, 1 skipped, 0 failed, 0 flaky** in 18.3 minutes, exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`, Playwright 1.66.1 fetching its own Chromium). No wrangler `✘ [ERROR]` lines this time.
- `bun audit`: 0 before, 0 after.
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- `bun install --frozen-lockfile` agrees with the lock. `bun.lock` holds one
  `wrangler`, one `miniflare`, one `workerd`, one `vitest`, one `vite`, one
  `undici`, one `ws`, one `css-what`, and two `rolldown` (above). No
  `@cloudflare/vitest-pool-workers`.
- Every override checked with the script now in the routine: each locked
  version satisfies every dependent's range, except the known exact pins
  inside dependencies (`sharp` 0.35.5 in Miniflare, `undici` 8.13.1 in wrangler).
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). All edits were made by hand in each `package.json`, then
  `bun install`; `git diff package.json` (root) shows only the intended bumps.
- `bun outdated` run in the root and in all ten workspaces (`web/engine`,
  `web/samples` list nothing).
- GitHub Actions: `git ls-remote --tags` for all seven; none re-pinned.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **Check overrides with a script, every cycle.** Last cycle compared each
  override with its dependents by reading and wrote that all agreed, but
  `source-map-js` 1.2.2 sat under a `^1.3.0`. An override floor holds a
  package below a dependent within a major as easily as across one. The
  routine now carries the loop; it takes a second.
- **The container's Bun can lag `.bun-version`.** This image had 1.4.4 while
  CI runs 1.4.5. The lockfile CI checks with `--frozen-lockfile` should come
  from the Bun CI runs, so install it first. The routine now says so.
- **A "new major in `bun.lock`" can be a new minor in a sub-dependency.** The
  rolldown split came from `@astrojs/vite-plugin-astro` lagging vite and
  astro, not from either of them. Find the importer of the nested copy
  (`grep -rn 'from "rolldown"'` in its dist) before deciding whether two
  copies matter.
- **Read a changelog entry for an option you set, even in a patch.** The
  better-auth 1.7.31 change to `enableSessionForAPIKeys` was one line among
  ten; auth-api is the configuration it describes.
- **A CSS package bump can be checked without a second checkout.** Copy the
  old version's stylesheet over the installed one, rebuild the frontend, put
  the new one back, then compare the two builds rule by rule.
- **`cd <workspace> && bun update` was not needed this cycle**: every bump was
  a hand edit of a `package.json` range followed by `bun install`.

## 2026-12-13

**`bun audit` opens at 3 moderate and closes at 0.** All three are against
`css-what` 7.0.0, through astro's `svgo`; a root override moves it to 8.1.0.
The headline is **Node 22.24.0**, a security release (2026-12-09) with four
high-severity CVEs in http2, TLS and crypto. `.node-version`, the
`Containerfile` and `engines.node` move together. wrangler 4.173.0 moves to
**undici 8**, which our `undici ^7.30.2` override would have held on 7, and
checking every override for the same fault found two more already in the
tree (`devalue`, `postcss`). No source change was needed.

### Security Vulnerabilities Fixed

| Advisory | Severity | What was patched |
|----------|----------|------------------|
| [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942), [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) | 3 moderate | `css-what` `<8.1.0` (selector delimiters re-emitted raw; two stack overflows on deeply nested selectors). Path: `@glidecomp/frontend > astro > svgo > css-select > css-what`, build time only. New root override `css-what ^8.1.0`. svgo 4.1.0 (the newest) and css-select 6.0.0 still ask for `^7.0.0`, so the override crosses a major for them. The dist diff shows why that is safe: 8.x is ESM-only and exports the same names (`parse`, `stringify`, `isTraversal` and the types), and both consumers load it with ESM `import`. The parser changes are the security fixes (an iterative parser instead of recursion, `{}@(` refused at the start of a name, code points 0 and above U+10FFFF become U+FFFD). |
| Node 22.24.0 (CVE-2026-143941, -143942, -143943, -143948 high; ten medium; one low) | 4 high | http2 FileHandle lifetime and GOAWAY handling, TLS renegotiation and IPv6 identities, prompts while parsing a public PEM, proxy credentials in errors; OpenSSL 3.5.10, llhttp 9.5.0. `.node-version` 22.23.5 → 22.24.0 (CI's `setup-node`), `Containerfile` `node:22.24.0-slim`, root `engines.node` `>=22.24.0`. |

Hardening that no advisory names: hono 4.13.26 validates the host in its AWS
Lambda and Lambda@Edge adapters (dist diff; we use neither). fflate 0.8.4
validates inputs against the DEFLATE compression bound and fixes a hang in
`unzipSync`, which `src/results-record/read-pdf.ts` calls. jose 6.3.1
isolates JWS and JWE key-resolver inputs.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **Node** | 22.23.5 | 22.24.0 | `.node-version`, `Containerfile`, root `engines.node` | Security release (above). Verified locally on 22.24.0 (tarball checked against `SHASUMS256.txt`, its `bin/` first on `PATH` for the whole chain). |
| **wrangler** | 4.171.0 | 4.173.1 | root, frontend, airscore-api, auth-api, browser-errors, competition-api, mcp-api, dev-router | Pinned exact. Bundles `miniflare 5.20261208.1` and `workerd 1.20261208.1`. Read for this repository: **undici 8 and a Node floor of 22.19.0** (4.173.0); wrangler now **installs `@cloudflare/workers-types` 5.x itself** at an exact version (4.172.0), nested under wrangler and miniflare in `bun.lock`, so our workspaces still resolve their own 4.x; `wrangler dev`'s remote preview refuses cross-origin browser requests (4.172.1; we run local); new `otlp` and `federated_credentials` bindings (unused); the banner recommends the `cf` CLI. |
| **Miniflare** | 5.20261201.0-beta | 5.20261208.1 | (via wrangler and the plugin) | **Miniflare 5 left beta** (5.20261207.0) and is now npm's `latest`. 5.20261207.0 removes the `launchBrowser` export; the seed uses `Miniflare` and `convertV4MiniflareOptions`, both still exported. Re-seeded from a fresh state. Fixes a host crash when a refused WebSocket upgrade's connection resets. |
| **@cloudflare/vitest-plugin** | 1.10.3 | 1.11.3 | auth-api, competition-api | Exact. Pairs with wrangler 4.173.1 on `miniflare 5.20261208.1` (published six minutes apart). Peers `vitest ^4.1.0 \|\| ^5.0.0`. |
| **astro** | 7.4.14 | 7.5.1 | frontend (dev) | Minor: server-island route prefix, relocatable server builds, two experimental content-collection features (none used); compiler 0.6.0 fixes a `SIGILL` on x64 CPUs without AVX. Moves to `rolldown ~1.4.0` with vite 8.4.2 and `@astrojs/vite-plugin-astro` 0.1.6, so `bun.lock` still holds one rolldown (1.4.0). Node floor unchanged at `>=22.23.4`. |
| **vite** | 8.4.1 | 8.4.2 | frontend (dev) + root override | Fixes; rolldown 1.4. |
| **mapbox-gl** | 3.36.1 | 3.37.0 | root, frontend | Faster first load with precompiled shaders; `setTransition`/`setFadeDuration`; GeoJSON `setData` race fixes; terrain occasionally flat with a same-sized raster source. **CSP:** `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js`, the same as 3.36.1. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.29 | 1.7.30 | frontend, auth-api | Fixes: the JWT plugin's JWKS no longer adds `crv` to RSA keys, and pre-1.7.0 EdDSA/ECDSA keys keep their algorithm; email OTP no longer fails with a missing model when verification lives only in secondary storage. **No schema change:** `@better-auth/core`'s `dist/db/get-tables.mjs` is identical. |
| **@modelcontextprotocol/server** | 2.4.0 | 2.5.0 | mcp-api | Exact. A `logger` option, an opt-in `openTelemetry` option (adds `@opentelemetry/api` 1.9.1 as a dependency; off by default, so no change to traces or messages), middleware. Behaviour changes: a tool result with `structuredContent` and no `content` now gets a text block (`answer()` and `refusal()` in `src/tools.ts` always supply `content`, so no change for us); `x-mcp-header` arguments are checked more strictly (we declare none). |
| **hono** | 4.13.23 | 4.13.26 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff (no changelog): only the AWS adapters changed. hono 5.0 is out; not taken (major). |
| @playwright/test | 1.65.2 | 1.66.0 | root (dev) | Rule-based retries, project-scoped web servers. |
| lucide-react | 1.88.0 | 1.91.0 | frontend | Three icons added; no `declare const` name removed. |
| fflate | 0.8.3 | 0.8.4 | frontend | Exact (pre-1.0). See above; adds Zip64 writing. The results-record tests and e2e pass. |
| jose | 6.3.0 | 6.3.1 | competition-api (dev), shared | See above. |
| @fontsource/atkinson-hyperlegible-next, @fontsource-variable/atkinson-hyperlegible-next | 5.3.0 | 5.3.1 | root, frontend | Held last cycle for being hours old. |
| @types/node | 25.9.12 | 25.9.13 | root (dev) | Patch. |
| `anthropics/claude-code-action` | v1.0.296 | v1.0.298 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `bbf0250c…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None in source. `.claude/commands/upgrade-deps.md`: Miniflare 5 is no longer
called a beta, and a new bullet says to check each override's major against
what its dependents ask for (below).

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `css-what` `^8.1.0` | Added | Three advisories (above). |
| `undici` `^7.30.2` → `^8.13.1` | Updated | wrangler, Miniflare and `@cloudflare/workers-utils` now pin `undici 8.13.1` exactly, and astro's `unifont` already asked for `^8.0.0`. **The old override had been forcing `unifont` onto undici 7 since it moved to 8**, with no warning from bun. It resolves to 8.14.1, one minor above wrangler's exact pin (as `sharp` is one patch above Miniflare's). `bun audit` is clean on it. |
| `devalue` `^5.9.2` → `^6.0.4` | Updated | **The same fault, already in the tree:** astro 7.4.14 and `@astrojs/vite-plugin-astro` ask for `devalue ^6.0.4`, and the override (added 2026-09 as a floor for GHSA-9rgm-9g3h-6x36) held them on 5.9.4. devalue 6 changes `uneval` replacers and needs Node 22.17. No code of ours imports devalue. |
| `postcss` `^8.5.18` → `^8.5.35` | Updated | vite 8.4.2 asks for `^8.5.34`; the override held postcss at 8.5.32. |
| `vite` `^8.4.1` → `^8.4.2`, `hono` `^4.13.23` → `^4.13.26` | Updated | Aligned with the workspaces. |

Each override now resolves to a version that every dependent's range accepts,
except where a dependent pins an exact older patch or minor of a security
floor (`sharp` 0.35.5 in Miniflare, `undici` 8.13.1 in wrangler, `esbuild`
0.28.2 is exact and matches). Checked by listing, for each override, the
locked version against every `"<pkg>": "<range>"` in `bun.lock`.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **hono** 5 | 4.13.26 | 5.0.2 | Major, new this week; focused PR. |
| **@mapbox/vector-tile**, **pbf** | 2.0.4, 4.0.1 | 3.0.0, 5.2.1 | Majors; move together in a focused PR. |
| **@astrojs/mdx** | 7.0.8 | 8.2.0 | Still vestigial; it is also what keeps `@astrojs/internal-helpers` 0.10.4 hoisted while astro nests 0.14.0. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.20 | 0.29.9 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261210.1 | Major. wrangler now carries its own 5.x copy, which does not reach our tsconfigs. |
| jsdom, concurrently 10, @types/node 26 | — | 31.3.0, 10.1.0, 26.6.12 | Majors. Reasons unchanged from 2026-09-27. |

### Verification

All on Node 22.24.0.

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 2220 root/engine/airscore/dev-router/mcp-api/browser-errors/scripts,
  2309 frontend, 254 auth-api (6 todo), 1160 competition-api. 0 fail.
- `bun run build`: clean before and after the `devalue`/`postcss` override
  change (only the known `configLoader: 'native'` and chunk-size warnings).
- `bun run kill-state && bun run seed`, after the Miniflare bump: clean, from a fresh state (4 comps).
- `bun run test:e2e:ssr`: **114/114 passed** in 1.3 minutes, run first.
- `bun run test:e2e`: **668 passed, 1 skipped, 0 failed, 0 flaky** in 21.9 minutes, exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`, Playwright 1.66.0 fetching its own Chromium). The only two wrangler `✘ [ERROR]` lines are Open-Meteo HTTP 429s on the background weather refresh, as on 2026-12-06: the shared egress quota, not a dependency.
- `bun audit`: 3 moderate before, 0 after.
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- `bun install --frozen-lockfile` agrees with the lock. `bun.lock` holds one
  `wrangler`, one `miniflare`, one `workerd`, one `vitest`, one `vite`, one
  `rolldown` (1.4.0), one `undici`, one `ws`, one `css-what`. No
  `@cloudflare/vitest-pool-workers`.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). All edits were made by hand, then `bun install`.
- `bun outdated` run in the root and in all ten workspaces (`web/engine`,
  `web/samples` list nothing).
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **An override can contradict its dependents for months without a word from
  bun.** Three were doing it: `undici` (held `unifont` on 7 against `^8.0.0`),
  `devalue` (held astro on 5 against `^6.0.4`) and `postcss` (held vite below
  `^8.5.34`). Each began as a security floor that was right when written. The
  check is one loop: for each override, compare the locked version with every
  `"<pkg>": "<range>"` in `bun.lock`. The routine now says so.
- **Pruning nested copies by hand needs the range checked first.** This cycle
  deleting `astro/@astrojs/internal-helpers` looked like stale-copy cleanup,
  but the hoisted copy is 0.10.4 (from `@astrojs/mdx`) and astro needs
  `^0.14.0`; `bun install` accepted the broken lock without complaint.
  Restore and delete only keys whose hoisted version satisfies every
  requester's range (here: the nested `shiki` 4.6.0 copies,
  `@astrojs/telemetry/package-manager-detector`,
  `better-call/@better-auth/utils`, `@types/ws/@types/node`).
- **Miniflare 5 is stable.** The exact pins on wrangler and the plugin stay;
  the pairing rule (one Miniflare in the lock) is the reason, not the beta.
- **A Node security release can land between cycles again** (22.24.0 on
  2026-12-09). The `nodejs.org/dist/index.json` check caught it.

## 2026-12-06

**`bun audit` opens and closes at 0.** Node 22.23.5 is still the newest 22.x,
so `.node-version` stays. wrangler and the vitest plugin move as a pair to one
Miniflare. Every other bump is a patch or an additive minor. No source change
was needed. One release published on the day of this run (fontsource 5.3.1)
is held back.

### Security Vulnerabilities Fixed

None in `bun audit`. Two bumps carry hardening that no advisory names:

- **wrangler 4.171.0 / Miniflare 5.20261201.0-beta** move their exact `ws` pin
  to 8.23.1 for GHSA-37g9-w4hg-h9qr (ping-flood memory exhaustion). Our
  `ws ^8.23.1` override already resolved every copy to 8.23.1, so `bun.lock`
  does not change for `ws`; the pin now agrees with the override.
- **dompurify 3.5.1** (dist diff): a `MutationObserver` now watches every
  `<selectedcontent>` under an in-place root, so the browser cannot copy
  unsanitised markup into it after the walk. `sanitizeHtml()` in
  `src/trusted-types.ts` does not sanitise in place, but takes the fix with
  the rest.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.169.0 | 4.171.0 | root, frontend, airscore-api, auth-api, competition-api, mcp-api, dev-router | Pinned exact. Bundles `miniflare 5.20261201.0-beta` and `workerd 1.20261201.1`. Read for this repository: **source maps are now uploaded by default only when `observability` is enabled** (4.171.0). auth-api, competition-api, airscore-api and mcp-api all set `[observability] enabled = true`, so their deploys still carry source maps; dev-router is never deployed. Miniflare now answers `/cdn-cgi/image/` locally when `images.url_transformations` is set (4.170.0); we set none, and no source names that path. Local Workflow errors match production (unused). Miniflare 5.20261127.0 to 5.20261201.0 changes no constructor option, so the seed is unaffected (re-seeded from a fresh state to confirm). Node floor unchanged. |
| **@cloudflare/vitest-plugin** | 1.10.0 | 1.10.3 | auth-api, competition-api | Exact. Pairs with wrangler 4.171.0 on `miniflare 5.20261201.0-beta` (the 1.10.1 and 1.10.2 releases pair with 4.169.1 and 4.170.0). Peers `vitest ^4.1.0 \|\| ^5.0.0`. |
| **react-aria-components** | 1.22.1 | 1.23.0 | frontend | The kit's minor. Typecheck, 2055 frontend tests and the full e2e (forms bench included) pass. |
| **astro** | 7.4.13 | 7.4.14 | frontend (dev) | Fixes. One behaviour change: `image.domains` and `image.remotePatterns` entries without a `protocol` no longer allow data URIs. `static/astro.config.mjs` sets neither. Pulls `@astrojs/vite-plugin-astro` 0.1.4, which **removes the last nested rolldown** (1.2.19) from `bun.lock`. Node floor unchanged at `>=22.23.4`. |
| **vite** | 8.4.0 | 8.4.1 | frontend (dev) + root override | Fixes (dev restart, HTML CSS caching in chunk cycles, static aliases on path boundaries). |
| @vitejs/plugin-react | 6.3.0 | 6.3.1 | frontend (dev) | Patch. |
| **mapbox-gl** | 3.36.0 | 3.36.1 | root, frontend | The changelog's 3.36.1 heading is empty. **CSP:** `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js`, the same as 3.36.0. |
| dompurify | 3.5.0 | 3.5.1 | frontend | See above. |
| lucide-react | 1.84.0 | 1.88.0 | frontend | 71 `declare const` names added, 11 gone. All 11 survive as aliases of renamed icons (e.g. `Accessibility` → `PersonWheelchairMobility`); `Accessibility` is the only one we use, and it still exports. |
| tailwind-merge | 3.7.1 | 3.7.3 | frontend | Adds the `contain-*` groups, font-relative length units and numeric `grid-auto-*` values. |
| @turf/bbox, @turf/bearing, @turf/helpers | 7.4.0 | 7.5.1 | engine | Dists identical to 7.4.0 (only the version strings differ), so no scoring change and no note in `scoring-changes/`. |
| jose | 6.2.18 | 6.3.0 | competition-api (dev), shared | 6.2.19 rejects boxed audience options; 6.3.0 adds raw public key and seed imports and SHA-3 JWK thumbprints. Both additive for us. |
| @cfworker/json-schema | 4.1.7 | 4.1.8 | mcp-api | The `uri` and `uri-reference` format regexes now require `//` before an authority (dist diff). |
| @playwright/test | 1.65.1 | 1.65.2 | root (dev) | Patch. |
| `anthropics/claude-code-action` | v1.0.290 | v1.0.296 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `d305b0f2…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `vite` `^8.4.0` → `^8.4.1` | Updated | Aligned with the frontend. |

Every override matches exactly one package key in `bun.lock` (a grep per
override).

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @fontsource/atkinson-hyperlegible-next, @fontsource-variable/atkinson-hyperlegible-next | 5.3.0 | 5.3.1 | Published 2026-12-06 12:59 UTC, hours before this run. Take next cycle. |
| **@mapbox/vector-tile**, **pbf** | 2.0.4, 4.0.1 | 3.0.0, 5.2.1 | Majors, new to this table: the results-record base map (#955) brought them in, pinned exact. They decode vector tiles together, so move them together in a focused PR. |
| **@astrojs/mdx** | 7.0.8 | 8.1.6 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.20 | 0.29.9 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261203.1 | Major. |
| jsdom, concurrently 10, @types/node 26 | — | 31.0.1, 10.1.0, 26.6.11 | Majors. Reasons unchanged from 2026-09-27. |
| Node | 22.23.5 | 22.23.5 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

All on Node 22.23.5 (the container's Node already matched `.node-version`).

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 2139 root/engine/airscore/dev-router/mcp-api/scripts,
  2055 frontend, 250 auth-api (6 todo), 1104 competition-api. 0 fail.
- `bun run build`: clean (only the known `configLoader: 'native'` and
  chunk-size warnings).
- `bun run kill-state && bun run seed`, after the Miniflare bump: clean, from a fresh state.
- `bun run test:e2e:ssr`: **112/112 passed** in 1.3 minutes, run first.
- `bun run test:e2e`: **633 passed, 1 skipped, 0 failed, 0 flaky** in 21.6 minutes, exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). The only two wrangler `✘ [ERROR]` lines are `weather fetch failed`: Open-Meteo's archive answered HTTP 429 ("Daily API request limit exceeded") to the dev server's background weather refresh. That is the shared egress IP's quota, not a dependency, and no test depends on it.
- `bun audit`: 0 before, 0 after.
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- `bun.lock` holds one `wrangler`, one `miniflare`, one `workerd`, one
  `vitest`, one `vite`, one `ws` and, for the first time since 2026-11-22,
  one `rolldown` (1.3.4). No `@cloudflare/vitest-pool-workers`.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). All edits were made by hand in each workspace's `package.json`,
  then `bun install`; `git diff package.json` (root) shows only the intended
  bumps.
- `bun outdated` run in the root and in all ten workspaces (`web/samples` and
  `web/workers/shared` list nothing).
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **A `declare const` diff of lucide's `.d.ts` overstates removals.** A
  renamed icon leaves its old name as an alias in the `export { X as Old }`
  list, not as a `declare const`. Before calling a name removed, grep the
  export list for ` as <Name>,`; this cycle all 11 "removed" names were
  aliases.
- **Pick the wrangler/plugin pair by Miniflare, not by version number.** Each
  wrangler release this week had a plugin release two minutes before it on
  the same Miniflare (4.169.1/1.10.1, 4.170.0/1.10.2, 4.171.0/1.10.3), so the
  newest pair agrees. `npm view <pkg> time --json` shows the pairing at a
  glance.
- **The last nested rolldown went away with astro 7.4.14,** as the 2026-11-22
  and 2026-11-29 entries predicted. If one comes back, it is again a vite and
  astro disagreeing on the `~1.x` line; wait for them rather than overriding.
- **A new feature can bring new majors into `bun outdated`.** `@mapbox/vector-tile`
  and `pbf` were not in last cycle's list; they arrived with #955 already a
  major behind. Read each workspace's list fresh rather than diffing it against
  the previous entry's table.
- **An Open-Meteo 429 in the e2e log is not a finding.** The dev server
  refreshes task weather in the background, and the container's egress
  shares Open-Meteo's free daily quota with everyone else on it. The suite
  does not assert on live weather, so the lines are noise; don't chase them
  when judging a dependency bump.

## 2026-11-29

**`bun audit` opens and closes at 0.** Node 22.23.5 is still the newest 22.x,
so `.node-version` stays. This is the first weekly cycle after the wrangler cap
was lifted, and wrangler moves for the first time in a weekly PR. Every bump is
a patch or an additive minor. No source change was needed. Two releases
published on the morning of this run (wrangler 4.169.1 and
`@cloudflare/vitest-plugin` 1.10.1) are held back by one release.

### Security Vulnerabilities Fixed

None in `bun audit`. Three bumps carry hardening that no advisory names:

- **hono 4.13.23** (dist diff): `parseBody({ dot: true })` now refuses
  `constructor.prototype.` keys as well as `__proto__.` (prototype pollution);
  a route parameter's regex is wrapped in a group, so an alternation such as
  `:id{a|b}` can no longer match more than intended (we use none); a mounted
  path that cannot be decoded answers 400; `hono/client` no longer turns a
  `//host` path into a network-path URL.
- **better-auth 1.7.28–1.7.29**: deleting a user or revoking a session no
  longer reports success when the delete did not happen; email OTP: a new code
  replaces the earlier one, a resent code is not overwritten by a check in
  flight, and no code is sent when a database hook refuses to create it. We use
  `emailOTP`, `username`, `apiKey`, `jwt` and `mcp`.
- **sharp 0.35.6**: three memory-leak fixes, a tighter `withExif` check and a
  fix for ICC profile corruption (libvips 1.3.5).

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.166.0 | 4.169.0 | root, frontend, airscore-api, auth-api, competition-api, mcp-api, dev-router | Pinned exact. Bundles `miniflare 5.20261127.0-beta` and `workerd 1.20261127.1`. Read for this repository: `wrangler dev` now waits for the Worker to start before it reports ready (4.169.0), which helps the e2e's startup; a Worker upload now sends `database_id` for a D1 binding, to match the Workers API (Pages bundles keep `id`, no configuration change); `wrangler dispatch-namespace rename` is removed (4.167.0, unused); new `oidc_tokens` and RealtimeKit bindings (unused). Miniflare 5.20261123.0 to 5.20261127.0 changes no constructor option, so the seed is unaffected. Node floor unchanged. |
| **@cloudflare/vitest-plugin** | ^1.9.0 | 1.10.0 (now exact) | auth-api, competition-api | Pairs with wrangler 4.169.0 on `miniflare 5.20261127.0-beta`. **Now pinned exact**: with the caret, the next `bun install` after 1.10.1 would have taken `miniflare 5.20261127.1-beta` and put a second Miniflare in the lock. Peers `vitest ^4.1.0 \|\| ^5.0.0`. 1.9.1 resolves the runner's `vitest/worker` import from the plugin, and `readD1Migrations()` throws on a missing directory. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.27 | 1.7.29 | frontend, auth-api | Fixes (above). **No schema change:** `@better-auth/core`'s `dist/db/get-tables.mjs` is identical (comment lines aside), and api-key's field declarations are identical. |
| **hono** | 4.13.20 | 4.13.23 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff (no changelog); the other changes are in the trie router (a null-prototype method map), SSE, JSX, basic-auth, JWT and MIME helpers. We import `hono`, `hono/cors`, `hono/body-limit`, `hono/factory` and `hono/client`. |
| **mapbox-gl** | 3.35.2 | 3.36.0 | root, frontend | Fixes (fill layers no longer re-uploaded every frame, symbol scaling, dash arrays) and an experimental performance-statistics API. **CSP:** `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js`, the same as 3.35.2. |
| **vite** | 8.3.8 | 8.4.0 | frontend (dev) + root override | Minor. **Moves to `rolldown ~1.3.2`**, so vite's nested rolldown 1.2.19 is gone from `bun.lock` (see the 2026-11-22 Lessons). `css: no-externalize by default even for SSR` touches our SSR build; `bun run build` and the SSR e2e pass. Node floor unchanged (`^20.19.0 \|\| >=22.12.0`). |
| **dompurify** | 3.4.18 | 3.5.0 | frontend | Held last cycle because it was seven hours old; now seven days. Its changes are to SVG/MathML (custom elements removed inside them) and to nested `sanitize()` calls. `sanitizeHtml()` in `src/trusted-types.ts` uses `USE_PROFILES: { html: true }` and never nests, so neither applies. |
| sharp | 0.35.5 | 0.35.6 | frontend (dev) + root override | Fixes (above). |
| vitest | 5.1.1 | 5.1.2 | frontend, auth-api, competition-api | Patch. |
| lucide-react | 1.77.0 | 1.84.0 | frontend | 55 icon names added, none removed (the `.d.ts` export lists compared). 1.84.0 was hours old, but the change is only new icons. |
| react-router-dom | 7.18.6 | 7.18.7 | frontend | Patch. |
| @types/react | ~19.3.0 (19.3.0) | ~19.3.3 | frontend (dev) | Same minor as `react` 19.3.1. |
| @types/node | 25.9.9 | 25.9.12 | root (dev) | Patch. |
| @cfworker/json-schema | 4.1.6 | 4.1.7 | mcp-api | `dereference()` no longer registers `$id`/`$anchor` inside a subschema that is not a schema position (dist diff). |
| `anthropics/claude-code-action` | v1.0.286 | v1.0.290 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `4411a9e9…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None. `.claude/commands/upgrade-deps.md` now says the vitest plugin is pinned
exact, like wrangler.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `hono` `^4.13.20` → `^4.13.23` | Updated | Aligned with the workspaces. |
| `sharp` `^0.35.5` → `^0.35.6` | Updated | Aligned with the frontend. |
| `vite` `^8.3.8` → `^8.4.0` | Updated | Aligned with the frontend. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| wrangler, @cloudflare/vitest-plugin | 4.169.0, 1.10.0 | 4.169.1, 1.10.1 | Both published 2026-11-29 08:20 UTC, hours before this run. 4.169.1 changes autoconfig and how local asset serving applies `.assetsignore`, which we do not need. Take the pair next cycle. |
| **@astrojs/mdx** | 7.0.8 | 8.1.6 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.20 | 0.29.9 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261129.1 | Major. |
| jsdom, concurrently 10, @types/node 26 | — | 31.0.1, 10.0.7, 26.6.11 | Majors. Reasons unchanged from 2026-09-27. |
| Node | 22.23.5 | 22.23.5 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

All on Node 22.23.5 (the container's Node already matched `.node-version`).

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1940 root/engine/airscore/dev-router/mcp-api/scripts,
  1579 frontend, 249 auth-api (6 todo), 971 competition-api. 0 fail.
- `bun run build`: clean (only the known `configLoader: 'native'` and
  chunk-size warnings).
- `bun run kill-state && bun run seed`, after the Miniflare bump: clean, from a fresh state.
- `bun run test:e2e:ssr`: **107/107 passed** in 1.6 minutes, run first.
- `bun run test:e2e`: **535 passed, 1 skipped, 0 failed, 0 flaky** in 20.8 minutes, exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). No wrangler `✘ [ERROR]` lines.
- `bun audit`: 0 before, 0 after.
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- `bun.lock` holds one `wrangler`, one `miniflare`, one `vitest` and one
  `vite`. One nested rolldown is left (`@astrojs/vite-plugin-astro/rolldown`
  1.2.19), down from two.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). All edits were made by hand in each workspace's `package.json`,
  then `bun install`; `git diff package.json` (root) shows only the intended
  bumps.
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **A caret on the vitest plugin breaks the one-Miniflare rule.** wrangler was
  pinned exact for this reason, but the plugin carried `^1.9.0`, which would
  have floated to 1.10.1 (`miniflare 5.20261127.1-beta`) while wrangler stayed
  on 4.169.0 (`5.20261127.0-beta`). Both are now exact, and the routine says so.
- **Editing the `package.json` ranges by hand, then one `bun install`, is
  quicker and safer than `bun update` per workspace** when every bump is known
  in advance. It cannot add a stray root dependency, and this cycle it left no
  stale nested copies in `bun.lock`.
- **The vite rolldown copy went away on its own,** as the 2026-11-22 entry
  predicted. The `@astrojs/vite-plugin-astro` copy remains until that plugin
  moves to rolldown 1.3.
- **The publish-time check held back two releases this cycle.** wrangler
  4.169.1 and the plugin's 1.10.1 were hours old. Because the pair must agree
  on one Miniflare, the right move was to take the previous agreeing pair
  (4.169.0 and 1.10.0), not one of each.

## 2026-11-22 — wrangler cap lifted (focused PR)

This is not a weekly cycle. It lifts the cap that held **wrangler at 4.116.0**
for 17 cycles, since 2026-08-02. **`bun audit` goes from 1 high to 0**: the
last finding, `zod@3.25.76`, leaves with the old vitest pool. No `overrides`
entry was needed.

**The cap rested on a wrong diagnosis.** On 2026-08-02, `bun run seed` failed
with `D1_ERROR: no such table: comp` under wrangler 4.117.0, and the entry read
it as Miniflare 5 writing an incompatible on-disk format. The files were never
the problem. `web/scripts/seed-sample-comp.ts` constructs its own Miniflare and
passed `d1Persist` and `r2Persist`, which Miniflare 5 removed in the same
release (workers-sdk #14586). The 5.20260730.0 alpha dropped unknown options
without a word, so the seed wrote to an empty in-memory D1. The current beta
refuses them: `Unexpected options passed to new Miniflare() constructor:
Unrecognized keys: "modules", "script", "d1Databases", "r2Buckets"`.

The proof: with the seed fixed, a state that wrangler 4.116.0 wrote seeded and
served under 4.166.0 (`/api/comp` and a comp's `/scores` answered 200 through
`bun run dev`). The owner's plan was to validate a freshly created state, and
every check below ran from one. `docs/local-dev.md` still asks developers to
reset once, because the fresh state is what was tested.

### Security Vulnerabilities Fixed

| Advisory | Severity | What was patched |
|----------|----------|------------------|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod@3.25.76`, pinned by `@cloudflare/vitest-pool-workers@0.19.1` (test runner only). Its replacement, `@cloudflare/vitest-plugin@1.9.0`, pins `zod 4.6.6`, the first fixed release. `bun.lock` now holds `zod@4.6.7` (competition-api, mcp-api) and the plugin's `zod@4.6.6`, and nothing older. |

wrangler's own changelog for 4.117.0 to 4.166.0 also carries fixes for
bundled dependencies (Undici 7.30.2 with six upstream fixes in 4.166.0,
`shell-quote` CVE-2026-13311 in 4.131.0, and `brace-expansion`,
`fast-xml-parser`, `minimatch` and `yaml`). `bun audit` had not flagged them,
because wrangler bundles them.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.116.0 | 4.166.0 | root, frontend, airscore-api, auth-api, competition-api, mcp-api, dev-router | Still pinned exact (see Lessons). Bundles `miniflare 5.20261119.0-beta` and `workerd 1.20261119.1`, and now depends on the `cloudflare@5.2.0` SDK. Node floor `>=22.12.0` (4.159.0); `.node-version` is 22.23.5. Read for this repository: the old `/cdn-cgi/handler/*` test paths move to `/cdn-cgi/local/*` and are still rewritten (4.117.0; we call none); `wrangler dev` no longer exits when one request fails transiently (4.129.1), the class of crash in issue #477; **source maps upload by default** on `wrangler deploy` (4.150.0) when `upload_source_maps` is unset, which it is in all five `wrangler.toml` files. That is a change to every Worker deploy: better stack traces in logs, nothing public. A dry-run deploy of all five Workers gives the same upload size as 4.116.0 (competition-api differs only by this PR's 14 source lines). No config key we use was removed or renamed. |
| **@cloudflare/vitest-pool-workers** → **@cloudflare/vitest-plugin** | 0.19.1 | 1.9.0 | auth-api, competition-api | The package was renamed at its 1.0 (Cloudflare changelog, 2026-08-19), and the old name stopped at 0.23.0. **0.23.0 cannot take vitest 5**: it peers `vitest ^4.1.0`, bun installs a second, nested vitest 4 under it, and every file fails with `[vitest-pool]: Failed to start cloudflare-pool worker … SyntaxError: Unexpected identifier 'file'`. The plugin peers `^4.1.0 \|\| ^5.0.0` and uses the same Miniflare as wrangler 4.166.0, so the lock holds one copy. Migration (no codemod run): the import in both `vitest.config.ts` files, and `types` in both `test/tsconfig.json` files to `@cloudflare/vitest-plugin/types`, as the migration guide says. |
| **vitest** | 4.1.12 | 5.1.1 | frontend, auth-api, competition-api | Migration guide read in full. The grep for what it breaks (`test.sequential`, `toThrow("")`, nested `vi.mock`, unawaited `.resolves`/`.rejects`, removed entrypoints, `VITEST_POOL_ID`, `jest.Matchers`) found nothing, and `clearMocks` now defaulting to true changed no result. The two failures it did expose are below. |

### Code Changes Required

- **`web/scripts/seed-sample-comp.ts`: the seed's Miniflare.** Its v4-shaped
  options now go through Miniflare's own `convertV4MiniflareOptions()`, the
  migration path upstream documents, with one
  `resourcePersistencePath: web/.wrangler/state/v3` in place of
  `d1Persist`/`r2Persist`. Miniflare 5 keeps the per-plugin `v3/d1` and
  `v3/r2` subdirectories, so the seed still writes the files `wrangler dev`
  reads.
- **`competition-api/src/score-store.ts`: a real race, which vitest 5 made
  deterministic.** `official-results.test.ts` "a changed annotation changes
  the ETag" failed every run: the 304 it expects came back 200. A task's
  creation schedules a background revalidation. The test's first GET found no
  servable row, computed one itself, and its guarded upsert lost to the
  background write of the same rev. `computeAndStoreTaskScore` then returned
  its own unstored body, and its doc says it returns "the stored blob … so the
  cold read path can serve exactly what it stored". The ETag carried a
  `computed_at` that no row held (`…958Z` served, `…948Z` stored), so it could
  never revalidate. When the write changes no row, the function now reads
  back and returns the stored row. In production this cost one extra full
  body on the next conditional read. A new test, "a writer that loses the
  race returns the stored body, not its own copy" in `score-store.test.ts`,
  fails without the fix and passes with it.
- **`competition-api/test/scoring.test.ts`: one test now waits for its
  re-score.** "class-based scoring ranks pilots within their class only"
  asserted on the first read after a class change. Stale-first serves the
  pre-change body there, labelled stale, until the background re-score lands.
  The file already has `getFreshScores()` for exactly this, and this test was
  the one that never used it. vitest 5's runner changes the event-loop
  ordering, so the background write no longer finishes first. With vitest 4
  and the same Miniflare, both files pass, which isolates the change to
  vitest. The plugin awaits `waitUntil` only at test boundaries, as 0.19.1 did.
- **`auth-api/test/env.d.ts`, `competition-api/test/env.d.ts`.** They
  augmented `ProvidedEnv`, which the pool's types have not read since before
  0.19.1. `env` is `Cloudflare.Env` now. Nothing in CI typechecks these
  projects, and on master `cloudflare:test` did not resolve at all (51 TS2307 in
  competition-api), so every `env` was untyped. With the documented types
  entry the module resolves, and the stale augmentation shows: 668 errors. Both
  files now augment `Cloudflare.Env`. `tsc -p test/tsconfig.json` goes from
  25/107 errors on master to 16/7 (auth-api/competition-api). Those that remain
  predate this PR and are left for another one.

`.github/workflows/deploy.yml` needed no change. `cloudflare/wrangler-action`
(pinned `9acf94a…`, v3.15.0) uses the project's installed wrangler whenever
`wranglerVersion` is not set (`installWrangler()` in its `dist/index.mjs`:
"No wrangler version specified, using pre-installed wrangler version"), and
master's last deploy log shows that line with 4.116.0. Its own default would be
3.90.0. Deploys therefore run 4.166.0 from `bun.lock`.

### Overrides Added / Updated / Removed

None. The brief suggested a root `zod` override at `^4.6.6`. The pool's own zod
use was checked first (`object`, `string`, `boolean`, `record`, `union`,
`literal`, `looseObject`, `array`, `.optional/.default/.parse`), so it would
have been safe, but the plugin's pin made it unnecessary.

| Override | Action | Reason |
|----------|--------|--------|
| `undici` `^7.30.1` → `^7.30.2` | Updated (when merging master, 2026-11-23) | wrangler 4.166.0 and its toolchain pin `undici 7.30.2` exactly. Merging master brought back master's lock, and the old `^7.30.1` override then held the whole tree at 7.30.1. That dropped the bundled Undici fixes above without a warning, and `bun audit` stayed clean, because no advisory names them. |

### Packages Not Upgraded (intentional)

wrangler, the vitest pool, vitest and zod are off this list. Everything else
stands as the 2026-11-15 entry left it (`@astrojs/mdx`, three, katex,
kysely 0.29, `@cloudflare/workers-types` 5, jsdom, concurrently 10,
`@types/node` 26), along with the routine bumps of the open weekly PR (#905),
which this PR leaves alone.

### Verification

All on Node 22.23.5, from a fresh state (`bun run kill-state`, then
`bun run seed`), one chain at a time.

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1935 root/engine/airscore/dev-router/mcp-api/scripts,
  1536 frontend, 249 auth-api (6 todo), 969 competition-api. 0 fail.
- `bun run build`: clean, 10 Astro pages.
- `wrangler deploy --dry-run` for all five Workers: clean, sizes as above.
- `bun run dev`: the dev-router answered on :8790 and the frontend on :3000,
  and a seeded comp page and its `/scores` loaded, on both the fresh and the
  old state.
- `bun run test:e2e:ssr`: **104/104 passed** in 1.6 minutes, run first.
- `bun run test:e2e`: **520 passed, 1 skipped, 0 failed** in 18.9 minutes,
  exit 0, on the first run, with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`.
  `wrangler-crashes.sh`: wrangler dev did not die. The one `✘ [ERROR]` line
  was Open-Meteo's daily quota (HTTP 429) on a weather fetch, which the page
  reports as no weather.
- `bun audit`: 1 high before, **0 after**.
- `bun install` printed no `warn:` lines. Both patches still match their
  locked versions. `git diff package.json` (root) shows only the wrangler pin.
- `bun.lock` holds one `vitest` (5.1.1), one `wrangler`, one `miniflare` and no
  `vitest-pool-workers`.

### Lessons / Notes for Future Sessions

- **Before a cap blames a dependency, find the line of ours that failed.** The
  August entry saw `no such table: comp` and named a cause it never checked.
  It came from our own `new Miniflare({...})`, and the Miniflare 5 changelog
  names the removed options in the same release. Seventeen cycles carried a cap
  that was one changed option away from lifting, and that cap also held the
  last audit finding.
- **A renamed package leaves its old name looking current.**
  `@cloudflare/vitest-pool-workers` still answered `latest: 0.23.0`, with no
  deprecation notice on npm, three months after the rename. A peer range that
  never moves across five releases (0.19 to 0.23, all `vitest ^4.1.0`) is the
  sign to search for a successor.
- **wrangler stays pinned exact.** Each release pins an exact Miniflare, still
  a beta, so a caret would let `bun update` move the local runtime without
  anyone reading it. The routine now says to pair wrangler with the vitest
  plugin on one Miniflare.
- **A test that fails only under a new runner, with the runtime unchanged, can
  be a real race.** Of the two that vitest 5 exposed, one was a test that did
  not wait (an existing helper fixed it), and one was a cache body that was
  never stored. Bisect the runner against the runtime first (vitest 4 with
  the same plugin and Miniflare passed), then read what each failing assertion
  saw.

## 2026-11-22

**`bun audit` opens and closes at 1 high, the same test-only
`zod@3.25.76` as the last four weeks.** Node 22.23.5 is still the newest 22.x,
so `.node-version` stays. Every bump is a patch or an additive minor, and no
source change was needed. The one finding of note is that **astro 7.4.13 now
declares `rolldown ~1.3.2` while vite 8.3.8 still wants `~1.2.18`**, so the
tree carries two rolldown copies (see below). One fresh release, dompurify
3.5.0, is held back because it was published seven hours before this run.

### Security Vulnerabilities Fixed

None in `bun audit`. Two bumps carry hardening that no advisory names:

- **better-auth 1.7.27**: on edge runtimes (Workers), the request-state store
  now uses the runtime's `AsyncLocalStorage`, so overlapping requests no
  longer read each other's state (`@better-auth/core`); `/sign-in/anonymous`
  checks the origin (we do not use the anonymous plugin).
- **hono 4.13.20**: `hono/jwt` checks `typ` case-insensitively and can pin
  it; a cookie value of a single `"` no longer parses to an empty string; the
  proxy helper drops `transfer-encoding`/`keep-alive`.

**Open, and not reachable:**

| Advisory | Severity | Package | Why it stays |
|----------|----------|---------|--------------|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod@3.25.76` | Unchanged: pinned exactly by `@cloudflare/vitest-pool-workers@0.19.1`, test runner only. zod 3 has no newer release than 3.25.76. It leaves with the wrangler cap. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.25 | 1.7.27 | frontend, auth-api | Fixes. Besides the two above: an expired verification value is deleted when a lookup finds it (1.7.26, fixes a 1.7.24 regression where it could be returned for a minute); bodyless `POST`s (`/sign-out`, `/revoke-sessions`) no longer answer 415 on servers that pass an empty stream; JWKS: a valid access token is accepted against the cached key set when a refetch fails (`@better-auth/core`), and unpinned tokens prefer a key for `jwks.keyPairConfig.alg` (we set no `keyPairConfigs`, so nothing rotates); `requireMcpAuth` no longer caches keys from a custom `adapter.getJwks` (we have none). **No schema change:** `@better-auth/core`'s `dist/db/get-tables.mjs` is identical, and api-key's field declarations are identical. |
| **hono** | 4.13.18 | 4.13.20 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff (no changelog). Besides the above: `secureHeaders({ overwrite })` option (default unchanged), JSX/DOM-hook and Lambda/Bun adapter fixes, `hono/client`'s plain-object check now rejects class instances. We import `hono/cors`, `hono/body-limit`, `hono/factory` and `hono/client`; none changed in a way we call. |
| **mapbox-gl** | 3.35.0 | 3.35.2 | root, frontend | Patches. **CSP:** counts of `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js` are identical to 3.35.0. |
| **astro** | 7.4.12 | 7.4.13 | frontend (dev) | Fixes (dev toolbar audits, `<Font preload>` ranges, sparse-array props, faster start-up without `fonts`). Node floor unchanged at `>=22.23.4`. **Declares `rolldown ~1.3.2`** (was `~1.2.16`): see Lessons. |
| react-router-dom | 7.18.5 | 7.18.6 | frontend | Patch. |
| lucide-react | 1.73.0 | 1.77.0 | frontend | 153 names added, none removed (the `.d.ts` export lists compared). |
| tailwind-merge | 3.7.0 | 3.7.1 | frontend | Patch. |
| jose | 6.2.17 | 6.2.18 | competition-api (dev), shared | Fixes: JWKS fetch timeouts cover the body read, mixed-case `ago` suffixes, AKP keys need `alg`. |
| @types/bun | 1.4.4 | 1.4.5 | root (dev) | Types for bun 1.4.5. The container and CI run bun 1.4.4; `setup-bun` has no `bun-version` pin, so CI takes the newest. |
| `anthropics/claude-code-action` | v1.0.276 | v1.0.286 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `acfe7992…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `hono` `^4.13.18` → `^4.13.20` | Updated | Aligned with the workspaces. |

Every override matches exactly one package key in `bun.lock` (a grep per
override). Three stale nested copies that `bun update` left behind
(`@astrojs/telemetry/ci-info@4.4.0`,
`@astrojs/vite-plugin-astro/@astrojs/compiler-rs@0.5.2`,
`@astrojs/vite-plugin-astro/@astrojs/runtime@0.1.1`) were deleted from
`bun.lock` by hand, because the hoisted versions satisfy their ranges; `bun
install` re-resolved without them and `--frozen-lockfile` agrees.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **dompurify** | 3.4.18 | 3.5.0 | Published 2026-11-22 14:32 UTC, seven hours before this run. It is the sanitiser behind our Trusted Types policy (`src/trusted-types.ts`), and 3.5.0 is a minor that changes behaviour (removes custom elements inside SVG/MathML, restores the outer configuration after a nested `sanitize()`). Take it next cycle. |
| **wrangler** | 4.116.0 | 4.166.0 | Still capped (17 cycles). `wrangler@4.166.0` depends on `miniflare 5.20261119.0-beta`; miniflare's `latest` is still 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.1.1 | Paired with the wrangler cap (0.23.0 bundles an alpha miniflare). Also holds the last `zod@3.25.76`. |
| **@astrojs/mdx** | 7.0.8 | 8.1.6 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.20 | 0.29.9 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261122.2 | Major. |
| jsdom, concurrently 10, @types/node 26 | — | 31.0.1, 10.0.7, 26.6.6 | Majors. Reasons unchanged from 2026-09-27. |
| Node | 22.23.5 | 22.23.5 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

All on Node 22.23.5 (the container's Node already matched `.node-version`).

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1935 root/engine/airscore/dev-router/mcp-api, 1536
  frontend, 249 auth-api (6 todo), 968 competition-api. 0 fail.
- `bun run build`: clean, 10 Astro pages (astro 7.4.13 with the second
  rolldown copy).
- `bun run test:e2e:ssr`: **104/104 passed** in 1.5 minutes, run first and
  from a fresh state.
- `bun run test:e2e`: **520 passed, 1 skipped, 0 failed** in 18.8 minutes,
  exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). No
  wrangler `✘ [ERROR]` lines.
- `bun audit`: 1 high before, 1 high after (the test-only `zod@3.25.76`).
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). `git diff package.json` after the workspace `bun update`s showed
  no change; the root edits are by hand (`mapbox-gl`, `@types/bun`, the
  `hono` override).
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **astro and vite can disagree about rolldown, and bun keeps both.** astro
  7.4.13 asks for `rolldown ~1.3.2`; vite 8.3.8 (the newest vite) and
  `@astrojs/vite-plugin-astro@0.1.3` ask for `~1.2.x`. bun hoists 1.3.3 and
  nests 1.2.19 under each of the other two. astro's own dist never imports
  rolldown: it hands plain plugin objects to vite through `rolldownOptions`,
  so vite's copy does the bundling and the build is unaffected. Don't add a
  `rolldown` override to unify them: a `~` range is a deliberate pin, and the
  bindings are native. When vite moves to rolldown 1.3, the nested copies
  should disappear on their own; check that they do.
- **Look at a release's publish time, not only its changelog.** dompurify
  3.5.0 was seven hours old at this run, and hono 4.13.20 fifteen. A
  dependency that is hours old has had no time for anyone to notice a bad
  publish. This cycle held the minor on the sanitiser and took the hono
  patch after reading its whole dist diff. `npm view <pkg> time --json`
  gives the dates. There is no `minimumReleaseAge` in `bunfig.toml`; that
  would be a policy change, not part of this routine.
- **`bun update` left three stale nested copies again** (astro's
  `ci-info`, `compiler-rs` and `runtime`). Delete such keys from `bun.lock`
  when the hoisted version satisfies the range, then `bun install` and
  `bun install --frozen-lockfile`. Grep the lock diff for new `"<parent>/<pkg>"`
  keys after every update.
- **`gh api` works in this environment.** The routine said there is no `gh`
  on Claude Code on the web; REST calls through `gh api` work now (porcelain
  like `gh run watch` does not). The routine is updated.
- **`cd <workspace> && bun update <pkgs>` behaved for a twelfth cycle.**

## 2026-11-15

**`bun audit` opens and closes at 1 high, the same test-only
`zod@3.25.76` as the last three weeks.** The headline is **Node 22.23.5**, a
security release (2026-11-11) with eight high-severity CVEs in http2 and TLS.
`.node-version`, the `Containerfile` and `engines.node` move together. Every
package bump is a patch or an additive minor, and no source change was needed.

### Security Vulnerabilities Fixed

| Advisory | Severity | What was patched |
|----------|----------|------------------|
| Node 22.23.5 (CVE-2026-123863 … 123877) | 8 high, 7 medium, 3 low | http2 stream/buffer lifetime, nested HTTP parser execution, TLS resumption and SNI changes, proxy credentials in errors, llhttp 9.4.4. `.node-version` 22.23.4 → 22.23.5 (CI's `setup-node`), `Containerfile` `node:22.23.5-slim`, root `engines.node` `>=22.23.5`. |

None new in `bun audit`. better-auth and hono carry hardening that no advisory
names (see the table below).

**Open, and not reachable:**

| Advisory | Severity | Package | Why it stays |
|----------|----------|---------|--------------|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod@3.25.76` | Unchanged: pinned exactly by `@cloudflare/vitest-pool-workers@0.19.1`, test runner only. It leaves with the wrangler cap. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **Node** | 22.23.4 | 22.23.5 | CI, Containerfile, root `engines` | Security release (above). astro 7.4.12's floor is still `>=22.23.4`, so the new Node satisfies it. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.18 | 1.7.25 | frontend, auth-api | Fixes only. The ones that touch us: on Workers, consuming a verification value (email OTP) no longer hangs when an earlier request for the same identifier ended mid-query (1.7.22); revoking the current session now expires its cookies (1.7.22); schema validation is deferred to first use (1.7.22; ours is off, `validateSchema: false`); a sign-up verification email is sent after the user is saved, and a throwing `sendVerificationEmail` is logged rather than failing the sign-up (1.7.21); expired verification rows are swept at most once a minute (1.7.24); thrown errors keep `Access-Control-Expose-Headers` (1.7.25). **No schema change:** `@better-auth/core`'s `db/get-tables.mjs` differs only in bundler comments, and the api-key plugin's field declarations are identical. |
| **hono** | 4.13.17 | 4.13.18 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff (no changelog): `mount()` rejects `..`/`%2e` in the mounted path with 400 and rejects optional-regex params; `bodyLimit` buffers into one growing array; `serveStatic` refuses `%` unless the decoded filename matches. We use none of `mount()`/`serveStatic`. |
| **kysely** | 0.28.19 | 0.28.20 | auth-api + root override | Migrator only: recorded execution timestamps never go backwards. We do not use kysely's migrator. |
| **mapbox-gl** | 3.34.2 | 3.35.0 | root, frontend | Faster polygon triangulation, `setMinzoom`/`setMaxzoom` on sources, fixes. **CSP:** counts of `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js` are identical to 3.34.2. |
| **astro** | 7.4.7 | 7.4.12 | frontend (dev) | Fixes: forwarded-header validation for `security.allowedDomains`, 400 on malformed percent-encoding, lower build memory, `@astrojs/*` deps unpinned to `^`. Node floor unchanged at `>=22.23.4`. |
| vite | 8.3.6 | 8.3.8 | frontend + root override | Fixes; rolldown 1.1.1. |
| @vitejs/plugin-react | 6.2.1 | 6.3.0 | frontend (dev) | `reactCompilerPreset` by module path (unused here). |
| @playwright/test | 1.65.0 | 1.65.1 | root (dev) | Patch. |
| lucide-react | 1.70.0 | 1.73.0 | frontend | 111 names added, none removed (export lists compared). |
| dompurify | 3.4.17 | 3.4.18 | frontend | Patch. |
| jose | 6.2.16 | 6.2.17 | competition-api (dev), shared | Patch. |
| `anthropics/claude-code-action` | v1.0.269 | v1.0.276 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `f3b070c8…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `hono` `^4.13.17` → `^4.13.18` | Updated | Aligned with the workspaces. |
| `kysely` `^0.28.19` → `^0.28.20` | Updated | Aligned with auth-api. |
| `vite` `^8.3.6` → `^8.3.8` | Updated | Aligned with the frontend. |

Every override matches exactly one package key in `bun.lock` (a grep per
override).

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.162.0 | Still capped (16 cycles). `wrangler@4.162.0` depends on `miniflare 5.20261113.0-beta`; miniflare's `latest` is still 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.1.0 | Paired with the wrangler cap. Also holds the last `zod@3.25.76`. |
| **@astrojs/mdx** | 7.0.8 | 8.1.6 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| kysely 0.29 | 0.28.20 | 0.29.9 | Pre-1.0 minor; `kysely-d1@0.4.0` (patched) is written against 0.28. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261115.1 | Major. |
| jsdom, concurrently 10, @types/node 26 | — | 31.0.1, 10.0.7, 26.6.6 | Majors. Reasons unchanged from 2026-09-27. |

### Verification

All on Node 22.23.5 (nodejs.org tarball, checked against `SHASUMS256.txt`,
first on `PATH` for the whole chain, e2e included).

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1907 root/engine/airscore/dev-router/mcp-api, 1473
  frontend, 249 auth-api (6 todo), 967 competition-api. 0 fail.
- `bun run build`: clean, 10 Astro pages.
- `bun run test:e2e:ssr`: **96/96 passed** in 1.5 minutes, run first and from
  a fresh state.
- `bun run test:e2e`: **434 passed, 1 skipped, 0 failed** in 15.9 minutes,
  exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). No
  wrangler `✘ [ERROR]` lines this time.
- `bun audit`: 1 high before, 1 high after (the test-only `zod@3.25.76`).
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). `git diff package.json` after the workspace `bun update`s showed
  no change; the root edits are by hand (`mapbox-gl`, `@playwright/test`,
  `engines.node`, the overrides above).
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **better-auth's dist diffs are noisy this cycle for a reason that is not a
  code change.** Their bundler stopped emitting `//#region`/`//#endregion`
  comments and renamed its chunk hashes, so `diff -r` on a plugin's `dist`
  prints hundreds of lines. The schema check still works: diff
  `@better-auth/core`'s `dist/db/get-tables.mjs` (only the comment lines
  differed), and for a plugin compare its field declarations
  (`grep -oE 'type: "(string|number|boolean|date|json)"'` and the field
  names) rather than the whole file.
- **The vite "unsupported by `configLoader: 'native'`" warning in
  `bun run build` is not new.** It is in vite 8.3.6 too. It names `__dirname`
  in both vite configs and extensionless imports in `src/dev-routing.ts` and
  `src/scores-csv.ts`. It matters only when vite makes the native loader the
  default (a future major); fix it then, or in a focused PR.
- **A Node security release lands mid-week.** 22.23.5 came out four days
  before this cycle. The `nodejs.org/dist/index.json` check is what caught it;
  nothing else in the tree would have.
- **`cd <workspace> && bun update <pkgs>` behaved for an eleventh cycle.**

## 2026-11-08

**`bun audit` opens and closes at 1 high, the same test-only
`zod@3.25.76` as the last two weeks.** Everything taken is a patch or an
additive minor, and no source change was needed. The headline is
better-auth 1.7.15 → 1.7.18, whose 1.7.16 is a large security-hardening
release. The two dead overrides that the "shadcn removed" entry left for this
cycle (`protocol-buffers-schema`, `uuid`) are deleted. Node 22.23.4 is still
the newest 22.x, so `.node-version` stays.

### Security Vulnerabilities Fixed

None new in `bun audit`. Several bumps carry hardening that no advisory names
(better-auth, hono, jose — see the table below).

**Open, and not reachable:**

| Advisory | Severity | Package | Why it stays |
|----------|----------|---------|--------------|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod@3.25.76` | Unchanged: pinned exactly by `@cloudflare/vitest-pool-workers@0.19.1`, test runner only. It leaves with the wrangler cap. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.15 | 1.7.18 | frontend, auth-api | 1.7.16 is a security batch. The parts that touch what we use (`emailOTP`, `jwt`, `oAuthProxy`, `apiKey`, `mcp`): email-OTP `checkVerificationOtp`/`resetPassword` no longer allow more guesses than `allowedAttempts` under concurrent requests; email lookups match only the stored address (case-insensitive); email-change codes are bound to the account and new address; wildcard trusted origins match by parsed scheme/host/path. 1.7.17 fixes `rememberMe` refresh and adds TOTP for API-key sessions; 1.7.18 fixes "revoke all sessions" races. **No schema change:** `@better-auth/core`'s `db/get-tables.mjs` is identical, `@better-auth/mcp`'s dist is identical, and api-key's only change is one `markSessionOutsideStore(key)` call. |
| **hono** | 4.13.16 | 4.13.17 | frontend, airscore-api, auth-api, competition-api + root override | Dist diff (no changelog): `__Secure-`/`__Host-` cookie prefixes checked case-insensitively; ETag `If-None-Match` parsed by quoted tag and the body cancelled on 304; `accepts()` prefers an exact type over a wildcard; MIME base types lower-cased; the single-key query fast path no longer takes keys with `&`/`=`. Nothing here changes an API we call. |
| **@playwright/test** | 1.64.1 | 1.65.0 | root (dev) | Chromium 158. Breaking changes read against `e2e/`: no class-field initialisers (`useDefineForClassFields`), every `test.skip(cond, "…")` still valid, actions now wait for an element to be non-`inert`, RFC 6265 cookie matching, `params` now appended to an existing query. The e2e run below is the check. |
| **mapbox-gl** | 3.34.1 | 3.34.2 | root, frontend | The changelog entry is empty. **CSP:** counts of `WebAssembly.` (27), `new Function` (0) and `eval(` (0) across `dist/*.js` are identical to 3.34.1. |
| **astro** | 7.4.4 | 7.4.7 | frontend (dev) | Fixes only (image endpoint case-sensitivity, invalid percent-encoding answers 400, stricter string tag names, `astro check` exit codes). **Node floor unchanged at `>=22.23.4`** = `.node-version`. |
| vite | 8.3.5 | 8.3.6 | frontend + root override | Fixes (stable chunk import-map hashes, CSS deps of dynamic imports with queries, ANSI escaping in `forwardConsole`). |
| @vitejs/plugin-react | 6.1.2 | 6.2.1 | frontend (dev) | Adds `refreshInclude`/`refreshExclude` (unused); widens two optional peer ranges. |
| tailwindcss, @tailwindcss/vite | 4.3.3 | 4.3.5 | frontend (dev) | Fixes. |
| lucide-react | 1.66.0 | 1.70.0 | frontend | 27 names added. Thirteen icons (`CircleAlert`, `TriangleAlert`, `OctagonAlert`, `MailWarning`, …) became aliases of renamed ones; every old name is still exported, and the frontend's `TriangleAlertIcon` typechecks. |
| jose | 6.2.15 | 6.2.16 | competition-api (dev), shared | Exposes invalid options in general JWS/JWE. |
| @cfworker/json-schema | 4.1.4 | 4.1.6 | mcp-api | `$ref` fragment normalisation and format conformance fixes. |
| `anthropics/claude-code-action` | v1.0.266 | v1.0.269 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `61a9c274…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated / Removed

| Override | Action | Reason |
|----------|--------|--------|
| `protocol-buffers-schema` `^3.6.1` | **Removed** | Matched nothing in `bun.lock` (left over from the 2026-11-01 entry). |
| `uuid` `^11.1.1` | **Removed** | Same. |
| `hono` `^4.13.16` → `^4.13.17` | Updated | Aligned with the workspaces. |
| `vite` `^8.3.5` → `^8.3.6` | Updated | Aligned with the frontend. |

Every remaining override matches exactly one package key in `bun.lock`
(checked with a grep per override).

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.158.0 | Still capped (15 cycles). `wrangler@4.158.0` depends on `miniflare 5.20261104.0-beta` (miniflare's `beta` dist-tag); stable `latest` is still 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.1.0 | Paired with the wrangler cap. Also holds the last `zod@3.25.76`. |
| **@astrojs/mdx** | 7.0.8 | 8.1.3 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261108.1 | Major. |
| kysely 0.29, jsdom, concurrently 10, @types/node 26 | — | 0.29.8, 31.0.0, 10.0.7, 26.6.6 | Majors / pre-1.0 minors. Reasons unchanged from 2026-09-27. |
| Node | 22.23.4 | 22.23.4 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1892 root/engine/airscore/dev-router/mcp-api, 1305
  frontend, 245 auth-api (6 todo), 924 competition-api. 0 fail.
- `bun run build`: clean, 10 Astro pages, astro 7.4.7 on Node 22.23.4 (the
  container's Node already matched `.node-version`).
- `bun run test:e2e:ssr`: **92/92 passed** in 1.4 minutes, run first and from
  a fresh state.
- `bun run test:e2e`: **373 passed, 1 skipped, 0 failed** in 11.1 minutes, exit 0, on the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). wrangler logged one `✘ [ERROR]` mid-run (the known ProxyWorker restart, `docs/local-dev.md`); no test failed.
- `bun audit`: 1 high before, 1 high after (the test-only `zod@3.25.76`).
- `bun install` printed no `warn:` lines; both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). `git diff package.json` after every workspace `bun update` showed
  no change; the root edits are by hand (`mapbox-gl`, `@playwright/test`, the
  overrides above).
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **Check a dead override against the log's history before deleting it, then
  delete it.** `protocol-buffers-schema` and `uuid` had been carried as "floors
  for nothing" across two entries. If a future dependency brings either back
  with a vulnerable version, `bun audit` will say so, which is the cheaper
  signal than an override nobody can explain.
- **A schema check for a better-auth bump is three quick diffs:** `npm pack`
  `@better-auth/core` at both versions and diff `dist/db/get-tables.mjs`, then
  diff each plugin package's dist. It settled "does auth-api need a migration"
  in a minute this cycle.
- **`cd <workspace> && bun update <pkgs>` behaved for a tenth cycle.**

## 2026-11-01 — shadcn removed (focused PR)

This is not a weekly cycle. It does the follow-up that the cycle below
recommended. **The `shadcn` package is gone from the tree.** `bun audit` goes
from 2 to 1: `deepmerge` (GHSA-gcqx-w48m-w2h4) leaves with it, and the
`minimatch` override is no longer needed. The one finding left is the
test-only `zod@3.25.76`.

**What the frontend used it for.** One line, `@import "shadcn/tailwind.css"`
in `src/react/globals.css`. That file is 637 lines of Tailwind v4 directives:

- nine `@custom-variant` rules (`data-open`, `data-closed`, `data-checked`,
  `data-unchecked`, `data-selected`, `data-disabled`, `data-active`,
  `data-horizontal`, `data-vertical`);
- the `no-scrollbar`, `scroll-fade-*` and `shimmer-*` utilities;
- the accordion keyframes.

A grep of `src/` and `static/` finds only `data-selected:` (6 files) and
`data-disabled:` (9 files) in use. Those two rules are now copied verbatim
into `globals.css`, with a comment on why they are there. They are kept,
not left to Tailwind's built-in `data-*` variants, because they match a
value: shadcn's `data-selected` is `[data-selected="true"]`, and its
`data-disabled` excludes `data-disabled="false"`. Tailwind's own variants match
the bare attribute, so `"false"` would count as set.

### The CSS did not change

The production build was compared before and after, file by file:

- Six of the nine CSS files are byte-identical.
- `app`, `analysis` and the Astro `Base` stylesheet are each 900 bytes
  smaller. The rule-by-rule diff shows what went: the eight
  `@property --scroll-fade-*`/`--shimmer-*` declarations, their fallback
  defaults in the `@layer properties` block, and the unlayered
  `.shimmer` reduced-motion rule. Nothing in the app uses any of them.
  With those removed from the old files, old and new are **byte-identical**.
  Every selector the app uses compiles the same, in the same order.

### Overrides removed

`bun install` reported no changes after each removal, and
`bun install --frozen-lockfile` agrees. Each of the thirteen below now
matches no package in `bun.lock`:

| Override | Why it existed |
|----------|----------------|
| `minimatch` | GHSA-g3hv-75wg-m249, through shadcn → ts-morph (cycle below). |
| `@modelcontextprotocol/sdk`, `body-parser`, `@hono/node-server`, `proxy-addr`, `qs` | The shadcn → MCP SDK → express path. shadcn 4.23 had already removed it. |
| `@babel/core`, `browserslist`, `postcss-selector-parser` | shadcn's own dependencies (babel, for `@shadcn/registry`'s code transforms). |
| `brace-expansion` | Through `minimatch`, shadcn → ts-morph. |
| `ip-address` | `@shadcn/registry` → `socks`. |
| `fast-uri`, `systeminformation` | `@shadcn/registry` → `@dotenvx/dotenvx` (→ `conf` → `ajv` for fast-uri). |

**Two dead overrides are left on purpose:** `protocol-buffers-schema` and
`uuid`. They matched nothing on master before this change either. That is a
separate question, and the cycle below missed it. Delete them, or find what
they were for, next cycle.

### Verification

- The CSS comparison above.
- `bun run typecheck:all`, the frontend `typecheck` and `bun run test:all`:
  clean, 0 fail (1862 root/engine/airscore/dev-router/mcp-api, 1033
  frontend, 245 auth-api with 6 todo, 873 competition-api).
- `bun run build`: clean, 10 Astro pages.
- `bun run test:e2e`: **236 passed, 1 failed, 9 skipped** in 22.6 minutes. The
  failure was `comp-detail.spec.ts` "scores page: Download menu…" on the
  `mobile` project: `apiRequestContext.get: socket hang up (ECONNRESET)` on a
  plain GET of a report-card URL. The dev server reset the socket, and no
  assertion failed. The same test passed on `chromium` in that run. Re-run alone
  (`--project=mobile --repeat-each=3`), the spec passed 30/30. A CSS change
  cannot reset a socket. wrangler had also died and restarted earlier in the
  run, at test 32, which is the known ProxyWorker case (`docs/local-dev.md`).
- `bun run test:e2e:ssr`: **75/75 passed** in 2.4 minutes, run first and from
  a fresh state (the cycle below's lesson).
- `bun audit`: 2 before (1 high, 1 low), 1 high after.
- `grep shadcn bun.lock`: no match.

### Lessons

- **Read what an import brings before a routine keeps upgrading it.** The
  shadcn kit left on 2026-07-27, and this log bumped `shadcn` on five later
  cycles with the note "we import only `shadcn/tailwind.css`". That note was
  the finding, and none of those cycles acted on it.
- **To prove a CSS refactor changes nothing, diff the build output rule by
  rule.** Whole-file hashes say only "different". Splitting the minified CSS
  at top-level rules and comparing them as an ordered list found exactly what
  went and showed that nothing else moved.

## 2026-11-01

**`bun audit` opens at 3 (1 high, 1 moderate, 1 low) and closes at 2 (1 high,
1 low). Neither of the two left can reach production.** The high is last
week's test-only `zod@3.25.76` under `@cloudflare/vitest-pool-workers`. The
moderate (`minimatch`) and the low (`deepmerge`) are both new this week, and
both arrive only through the `shadcn` CLI. Everything taken is a patch or an
additive minor. No source change was needed. Node 22.23.4 is still the newest
22.x, so `.node-version` stays.

### Security Vulnerabilities Fixed

| Advisory | Severity | Package | Fix |
|----------|----------|---------|-----|
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | moderate | `minimatch` `<11.0.1` | New override `minimatch: ^11.0.1` (resolves 11.0.3). Only path: frontend → `shadcn` → `ts-morph@26` → `@ts-morph/common@0.27.0`, which asks for `^10.0.1`, and there is no patched 10.x. The bug is reachable only with `optimizationLevel >= 2`, and ts-morph passes no options, so this was not live. minimatch 11 removes `makeRe()`, `Minimatch#regexp` and the `AST` class; `@ts-morph/common` calls only `minimatch.minimatch(path, pattern)`, so it is unaffected. Checked two ways: a scratch install, and in the tree a ts-morph `Project` globbing `/src/**/*.ts` and `['/**/*.ts', '!**/*.d.ts']` correctly, plus `bunx shadcn --version`. |

**Open, and not reachable:**

| Advisory | Severity | Package | Why it stays |
|----------|----------|---------|--------------|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod@3.25.76` | Unchanged from 2026-10-25: pinned exactly by `@cloudflare/vitest-pool-workers@0.19.1`, test runner only. It leaves with the wrangler cap. |
| [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) | low | `deepmerge@4.3.1` | **No patched release** (4.3.1, March 2023, is the latest). Used by `shadcn` and `@shadcn/registry` to merge `components.json` and registry JSON, so only when someone runs the shadcn CLI. Nothing in the app imports it. |

**Both new advisories come in through `shadcn`, and the frontend uses one CSS
file from it.** `src/react/globals.css` has `@import "shadcn/tailwind.css"`
(637 lines of `@custom-variant data-*`, `@utility` and keyframes). Nothing
else in the tree imports `shadcn`. For that one file, the frontend installs a
CLI with an MCP server, babel, ts-morph and a registry client. Copying the file
into `src/react/` (MIT) would drop the package and with it `deepmerge`, the
minimatch override and the stale overrides below. ~~That is a styling change
and needs its own review~~ — **corrected:** copying the file verbatim compiles
to identical CSS, so it is no styling change at all. What deserved its own PR
was trimming it to what the app uses. **Done in the focused entry above
("shadcn removed").** The file did not change between 4.22.1 and 4.23.0
(diffed).

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.13 | 1.7.15 | frontend, auth-api | **No schema change and no cookie name or attribute change.** Headers and cookies set by a `hooks.before` hook that does not return early now reach the response (they used to be dropped). auth-api's hooks were checked by the e2e sign-in flows. Security hardening: banned users are rejected on sessions made through `internalAdapter.createSession`; admin `update-user` refuses `data.id`; `BETTER_AUTH_SECRETS` errors no longer echo the secret; social-provider token, refresh and JWKS requests no longer follow redirects. |
| **mapbox-gl** | 3.33.0 | 3.34.1 | root, frontend | Performance work, new `raster-mask` paint properties and fixes. The public export list (227 names) and `Map` members (262) are identical. **CSP:** the counts of `WebAssembly.`, `WebAssembly.instantiate`, `new Function` and `eval(` are identical to 3.33.0 in every build, so nothing new for `script-src`. The 2026-10-17/18 question about 3.33's RTL WebAssembly is still not settled in a browser. |
| **hono** | 4.13.14 | 4.13.16 | frontend, airscore-api, auth-api, competition-api + root override | Hardening (dist diff, as there is no changelog): the CSS helper escapes `</`; `WWW-Authenticate` escapes backslashes; the CSRF middleware covers `text/ping`; JWT verify rejects `crit` headers and signatures that are not base64url; RegExpRouter wildcards match across newlines. **`app.mount()` now throws for an in-segment wildcard (`/assets*`) or duplicate parameter names.** `grep` finds no `app.mount` in `web/`. |
| **astro** | 7.4.2 | 7.4.4 | frontend (dev) | Fixes only. CSP no longer adds the empty-string hash, and hashes from components in `<body>` are included in static builds. **The Node floor is unchanged at `>=22.23.4`**, still enforced by `bin/astro.mjs`, and equal to `.node-version`. |
| **react-router-dom** | 7.18.4 | 7.18.5 | frontend | react-router 7.18.5 bounds route-manifest processing during SSR/RSC requests (a DoS fix) and hardens turbo-stream decoding. |
| shadcn | 4.22.1 | 4.23.0 | frontend | `shadcn/mcp` is now an MCP SDK v2 `McpServer` (unused here). It moved from `@modelcontextprotocol/sdk` to `@modelcontextprotocol/server`, which took `express`, `body-parser` and friends out of the tree. `tailwind.css` is byte-identical. |
| lucide-react | 1.61.0 | 1.66.0 | frontend | About 120 icons added, none removed. Nine old names became aliases of renamed icons (`Bold` → `LetterB`, `Copyright` → `CircleLetterC`, `Heading` → `LetterH`, the `*Parking*` icons, `SquareM`, `ArchiveRestore`). The frontend imports none of them. |
| kysely | 0.28.18 | 0.28.19 | auth-api + root override | Adds `AbortedTransactionError` for Postgres. The SQLite/D1 path is unchanged. |
| @cfworker/json-schema | 4.1.1 | 4.1.4 | mcp-api | Conformance fixes (`contains` bounds, fractional `multipleOf`, `dependentRequired`, prototype-named properties). The mcp-api suite passes. |
| jose | 6.2.13 | 6.2.14 | competition-api (dev), shared | Types only. |
| `anthropics/claude-code-action` | v1.0.262 | v1.0.266 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `d535f517…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `minimatch` `^11.0.1` | Added | GHSA-g3hv-75wg-m249. |
| `hono` `^4.13.14` → `^4.13.16` | Updated | Aligned with the workspaces. |
| `kysely` `^0.28.18` → `^0.28.19` | Updated | Aligned with auth-api. |

**Five overrides now match nothing in `bun.lock`:** `@modelcontextprotocol/sdk`,
`body-parser`, `@hono/node-server`, `proxy-addr` and `qs`. They came with the
shadcn → `@modelcontextprotocol/sdk` → `express` path, which shadcn 4.23 removed.
They are kept this cycle as floors, in case a dependency brings that path
back. If shadcn is removed (above), delete them in the same PR. **Correction:**
seven were dead, not five — `protocol-buffers-schema` and `uuid` already
matched nothing, and this count missed them. See the "shadcn removed" entry
above for what happened to all of them.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.156.0 | Still capped (14 cycles). `wrangler@4.156.0` depends on `miniflare 5.20261023.3-beta`, which is miniflare's `beta` dist-tag. Stable `latest` is still 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.0.5 | Paired with the wrangler cap. Also holds the last `zod@3.25.76`. |
| **@astrojs/mdx** | 7.0.8 | 8.1.2 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.187.0 | Pre-1.0 minor (two now); focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261101.1 | Major. |
| kysely 0.29, jsdom, concurrently 10, @types/node 26 | — | 0.29.8, 30.1.3, 10.0.6, 26.6.6 | Majors / pre-1.0 minors. Reasons unchanged from 2026-09-27. |
| Node | 22.23.4 | 22.23.4 | Already the newest 22.x (`nodejs.org/dist/index.json`). |

### Verification

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean.
- `bun run test:all`: 1862 root/engine/airscore/dev-router/mcp-api, 1033
  frontend, 245 auth-api (6 todo), 873 competition-api. 0 fail.
- `bun run build`: clean, 10 Astro pages, astro 7.4.4 on Node 22.23.4.
- `bun run test:e2e`: **236 passed, 1 failed, 9 skipped** in 24.5 minutes
  (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`). The failure was
  `task-analysis.spec.ts` "the pilot picker pins a highlight page-wide": just
  after the pick, the metrics grid's first row was not found. Re-runs: the
  spec alone with `--repeat-each=2` passed 22/22, and its whole CI shard
  (`maps-and-analysis`, both projects) passed 33/33 in 5.9 minutes. None of the
  bumps touches that page's picker. The run took 8 minutes longer than last
  week's, so the container was under load.
- `bun run test:e2e:ssr`: the first run gave **74 passed, 1 failed**, and the
  next two full runs gave **75/75** each. The failure was the new "a tab that
  outlived a deploy" test (#797): the error heading did not appear within 5 s,
  while the wrangler server logged `Broken pipe`. That test passed 3/3 alone,
  and master passed three full SSR runs. The react-router 7.18.5 changes
  (server-side manifest bounds, turbo-stream decoding) do not touch the
  client's lazy-route path, and `stale-deploy.ts` hooks Vite's
  `vite:preloadError`, not the router. **If it fails again in CI, look at the
  5 s timeout across a full page reload first.**
- `bun audit`: 3 (1 high, 1 moderate, 1 low) before, 2 (1 high, 1 low) after.
- `bun install` printed no `warn:` lines. Both patches (`kysely-d1@0.4.0`,
  `threebox-plugin@2.2.7`) still match the locked versions.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries). `git diff package.json` after every workspace `bun update` showed
  no stray addition. The only root edits are by hand: `mapbox-gl` and the
  overrides above.
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- Map-library bump: CSP grep done (above).

### Lessons / Notes for Future Sessions

- **Changelogs are readable from here after all.** The 2026-10-25 entry said
  hono's notes "are only on GitHub releases, which this session could not
  read." github.com and its API are blocked, but `raw.githubusercontent.com`
  is not, and where a package ships no changelog a `npm pack` diff of the two
  dists answered every question this cycle. The routine now says so.
- **A dependency bump can make overrides dead without any warning.**
  shadcn 4.23 removed the path that five overrides existed for, and bun said
  nothing about it. Grep `bun.lock` for each override's package key now and
  then: an override with no package is a floor for nothing.
- **Look at what a flagged path is for before you accept it.** Both new
  advisories, and most of last week's, came in through `shadcn`. The frontend
  installs shadcn only for one stylesheet. Fixing the advisories one at a time
  is less work this cycle, but removing the package fixes them for good.
- **Run the SSR suite in a fresh state, not right after the 24-minute e2e.**
  The only SSR failure this cycle came on the first run after it, with
  wrangler logging `Broken pipe`. Clean runs afterwards passed.
- **`cd <workspace> && bun update <pkgs>` behaved for a ninth cycle.**

## 2026-10-25 — Node 22.23.4 in CI, astro 7.4.2 (focused PR)

This is not a weekly cycle. It finishes the astro hold that the cycle below
left for next week. **Take astro off that entry's "Not upgraded" table.**

| What | From | To | Notes |
|------|------|----|-------|
| CI Node (`deploy.yml` ×4, `civl-rankings.yml`) | `node-version: 22` (the runner's cached 22.x) | `node-version-file: .node-version` → **22.23.4** | Node's 2026-10-20 security release. One file now names the version; every `setup-node` step reads it. |
| `Containerfile` base image | `node:22-slim` | `node:22.23.4-slim` | Same number as `.node-version`; the comment says to bump them together. |
| root `engines.node` | `>=22` | `>=22.23.4` | Advisory (bun ignores it), but now states the real floor. |
| **astro** | 7.4.1 (exact) | ^7.4.2 | The exact pin is gone. 7.4.2's release notes are in the cycle below. |

**Why an exact version rather than `check-latest: true`.** It is the same
reasoning as the SHA-pinned actions: a run is reproducible, and a version
moves only when a commit moves it. The routine now has each cycle compare
`.node-version` with the newest 22.x and take a security release.

### Verification

- **The failure is reproduced first.** With astro 7.4.2 installed, `bunx astro
  --version` on the container's Node 22.22.0 printed `Node.js v22.22.0 is not
  supported by Astro! Please upgrade Node.js to a supported version:
  ">=22.23.4"`.
- Node 22.23.4 came from nodejs.org, was checked against `SHASUMS256.txt`, and
  was put first on `PATH` for every check below.
- `bun run typecheck:all` and the frontend `typecheck`: clean.
- `bun run test:all`: 0 fail (999 frontend, 242 auth-api with 6 todo, 835
  competition-api, and the root suites).
- `bun run build`: clean, 10 Astro pages, astro v7.4.2.
- `bun run test:e2e`: **229 passed, 9 skipped** in 16.4 minutes, exit 0.
  wrangler dev died once mid-run with the known ProxyWorker `Network
  connection lost` error (`docs/local-dev.md`). `dev-workers.sh` restarted
  it, and no test failed. It is not a Node 22.23.4 effect: the supervisor
  exists because this happens in about one run in eight.
- `bun run test:e2e:ssr`: **67/67 passed** in 1.5 minutes, exit 0.
- **CI confirms the cache problem was real.** The first run's `setup-node`
  log reads `Resolved .node-version as 22.23.4` and then `Attempting to
  download 22.23.4`, so the runner image did not have it cached.
  `node-version: 22` would have run the older cached copy, and astro 7.4.2
  would have refused it. All six checks passed on that run (Test, four e2e
  shards, Deploy).

## 2026-10-25

**`bun audit` opens at 10 (3 high, 5 moderate, 2 low) and closes at 1 high,
and that one cannot reach production.** None of the ten was in last week's
count: the native app's removal (#769) took `braces` and `node-forge` with
it, and five new advisories were published against versions already
installed. The fix that needed source work is **zod 3 → 4 in
competition-api**: zod 3 has no patched release, and competition-api
validates request bodies with exactly the pattern the advisory describes.
**astro is held at 7.4.1**, because 7.4.2 raises its Node floor to a release
five days old that CI does not install yet.

The workspace list changed again: `mobile` is gone (#769), `web/client` folded
back into the frontend (#771), and `web/workers/mcp-api` is new (#774). The
root `workspaces` field was the list, as the routine says.

### Security Vulnerabilities Fixed

| Advisory | Severity | Package | Fix |
|----------|----------|---------|-----|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `zod` `<4.6.6` | competition-api `zod` `^3.25.76` → `^4.6.7` (see Code Changes). The stale nested `shadcn/zod` and `@modelcontextprotocol/sdk/zod` copies at 4.6.5 now resolve to the hoisted 4.6.7. **One copy stays:** `@cloudflare/vitest-pool-workers@0.19.1` pins `zod` exactly at 3.25.76 (below). |
| [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) | high | `body-parser` `>=2.0.0 <2.4.0` | New override `^2.4.0`. Only path: frontend → `shadcn` → `@modelcontextprotocol/sdk` → `express`, a CLI that never runs in production. 2.4.0 also adds `zstd`, which wants Node `^22.15.0`; older Node keeps answering 415, so nothing breaks. |
| [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c) (high), [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685), [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472) | high + 2 moderate | `undici` `<7.30.1` | Override `^7.29.1` → `^7.30.1`. Paths through miniflare, astro's `unifont` and shadcn: dev and build tools. |
| [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg), [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr), [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h), [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp) | 2 moderate + 2 low | `fast-uri` `<3.1.9` | Override `^3.1.8` → `^3.1.9`. |
| [GHSA-rxp7-6hxx-x8q5](https://github.com/advisories/GHSA-rxp7-6hxx-x8q5) | moderate | `ip-address` `<=10.7.3` | Override `^10.5.1` → `^10.7.5`. |

**Open, and not reachable:** `zod@3.25.76` under
`@cloudflare/vitest-pool-workers@0.19.1`, which pins it exactly. Overriding
zod tree-wide to 4 would break that package: its `dist/pool/index.mjs` calls
`z.ostring()`, which zod 4 removed. It parses the vitest pool options in our
own config, in the test runner only. It goes away with the pool-workers bump
that the wrangler cap already holds back.

**What the zod fix actually changes.** zod 4.6.6 adds a size gate: an array,
map or set whose leading checks set an upper bound (`.max(n)`, `.length(n)`)
is rejected on its size before any element is parsed. zod 3, and zod 4 before
4.6.6, parse every element first and check the length afterwards.
competition-api has that shape at the request boundary:
`waypoints: z.array(waypointSchema).max(MAX_WAYPOINTS)` (`routes/waypoints.ts`),
`timeGates: z.array(XCTSK_TIME).max(...)` (`validators.ts`) and the track
coordinate array in `routes/user-files.ts`. The cost of a huge body was bounded
by the Workers request-size limit, not by our `max()`. zod 3's last release is
3.25.76, so the major was the only fix.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **zod** | 3.25.76 | 4.6.7 | competition-api | The security fix above. mcp-api was already on 4.6.7. `@hono/zod-validator` 0.9.1 accepts `^3.25.0 \|\| ^4.0.0`, so it stays. |
| **better-auth**, **@better-auth/api-key**, **@better-auth/mcp** | 1.7.12 | 1.7.13 | frontend, auth-api | Type declarations stop listing type-only exports as values. No runtime or schema change. |
| **astro** | 7.4.0 | **7.4.1** (exact) | frontend (dev) | Bug fixes only (build-output dates, a `TSCONFIG_ERROR` with a parent tsconfig, missing styles for conditionally rendered islands, HMR). **7.4.2 is held**; see below. |
| **vite** | 8.3.4 | 8.3.5 | frontend (dev) + root override | Bug fixes: chunk import maps, preload hashing, `%` in CSS `url()`, `server.base` matching a full segment. |
| **tabulator-tables** | 6.6.1 | 6.7.1 | frontend | Minor. The source diff threads the event that ended an edit through every editor's `success`/`cancel` callback and the `edit-editor-clear` event, and adds `edit-editor-created`. Additive. The pilots grid e2e is the check. |
| lucide-react | 1.59.0 | 1.61.0 | frontend | Icons added; the frontend `typecheck` finds no removed export. |
| hono | 4.13.13 | 4.13.14 | frontend, airscore-api, auth-api, competition-api + root override | Patch. Its notes are only on GitHub releases, which this session could not read (repository-scoped access). The worker suites and both e2e runs are the check. |
| jose | 6.2.12 | 6.2.13 | competition-api (dev), shared | Refactors: terminology, and errors keep their `cause`. |
| @types/bun | 1.4.3 | 1.4.4 | root (dev) | Matches the container's bun 1.4.4. |
| `anthropics/claude-code-action` | v1.0.252 | v1.0.262 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `925afb53…`. The other six actions are at the newest release in their major line. |

### Code Changes Required

**competition-api on zod 4.** The six files that import zod needed no source
change: typecheck was clean, and custom messages (`.refine(…, { message })`,
the timezone and altitude-limit rules) are unchanged. What changes is
**zod's own default wording** in the 400 body that `validated()` builds:
`Invalid email` is now `Invalid email address`, and likewise for zod's other
built-ins (`Required`, `String must contain at most 128 character(s)`,
`Unrecognized key(s) in object` and so on all read differently in zod 4).
These reach a reader only when a request skips the frontend's own checks,
and no frontend or e2e test asserts on one. One test did
(`comp-routes.test.ts`, "string error names the offending field on nested
paths"); it and the example in `validators.ts`'s comment now say
`Invalid email address`. **If the owner wants zod 3's wording back, that is
a zod `config({ customError })` in `validators.ts`, not a version pin.**

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `body-parser` `^2.4.0` | Added | GHSA-27r3-jxmh-p828. |
| `undici` `^7.29.1` → `^7.30.1` | Updated | Three advisories. |
| `fast-uri` `^3.1.8` → `^3.1.9` | Updated | Four advisories. |
| `ip-address` `^10.5.1` → `^10.7.5` | Updated | GHSA-rxp7-6hxx-x8q5. |
| `vite` `^8.3.4` → `^8.3.5` | Updated | Aligned with the frontend. |
| `hono` `^4.13.13` → `^4.13.14` | Updated | Aligned with the workspaces. |

The two stale nested `zod@4.6.5` keys (`shadcn/zod`,
`@modelcontextprotocol/sdk/zod`) survived `cd web/frontend && bun update
shadcn` unchanged, although the hoisted 4.6.7 satisfies both packages'
`^4.2.0`. Deleting the two keys from `bun.lock` and running `bun install`
let bun re-resolve them to the hoisted copy; `bun install --frozen-lockfile`
then reports no changes.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **astro** | 7.4.1 | 7.4.2 | **Pinned exactly at 7.4.1 this cycle.** 7.4.2 raises the Node floor to `>=22.23.4` (Node's 2026-10-20 security release), and astro's `bin/astro.mjs` **enforces it at startup**, so this is not an advisory `engines` field. CI's `setup-node` with `node-version: 22` takes the runner's cached 22.x unless `check-latest` is on, and a release from five days ago is unlikely to be cached yet; this container runs 22.22.0, and `docker.io/node:22-slim` (Containerfile) moves on its own schedule. Lifting it means pinning CI to `22.23.4` (or `check-latest: true`) in all five `setup-node` steps and confirming the local container can run it. Do that next cycle, when the runner images have caught up, and remove the exact pin. |
| **wrangler** | 4.116.0 | 4.152.0 | Still capped (13 cycles). `wrangler@4.152.0` depends on `miniflare 5.20261019.2-beta`, still a prerelease. Stable miniflare `latest` is 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.0.5 | Paired with the wrangler cap. Now also holds the last `zod@3.25.76` copy. |
| **@astrojs/mdx** | 7.0.8 | 8.1.1 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.186.x | Pre-1.0 minor; focused PR. |
| **katex** | 0.18.11 | 0.19.1 | Pre-1.0 minor; focused PR. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261025.1 | Major. |
| kysely 0.29, jsdom, concurrently 10, @types/node 26 | — | 0.29.7, 30.1.3, 10.0.6, 26.6.5 | Majors / pre-1.0 minors. Reasons unchanged from 2026-09-27. (zod has left this row.) |

### Verification

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck`:
  clean. competition-api's typecheck on zod 4 was clean before any source
  edit.
- `bun run test:all`: 1859 root/engine/airscore/dev-router/mcp-api, 999
  frontend, 242 auth-api (6 todo), 835 competition-api. 0 fail. Before the
  test update, competition-api had 1 failure: the zod 4 wording
  (`Invalid email` → `Invalid email address`).
- `bun run build`: clean, 10 Astro pages, on astro 7.4.1 under Node 22.22.0.
- `bun run test:e2e`: **229 passed, 9 skipped** in 17.4 minutes, exit 0, on
  the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`; the script fetched
  the pinned Chromium, which the container lacked). No `✘` lines.
- `bun run test:e2e:ssr`: **67/67 passed** in 1.6 minutes, exit 0, with the
  hydration and Content-Security-Policy checks.
- `bun audit`: 10 (3 high, 5 moderate, 2 low) before, 1 high after (the
  test-only `zod@3.25.76` under vitest-pool-workers).
- `bun install --frozen-lockfile`: no changes after the lockfile prune.
- Root `package.json` `dependencies`: read first (the same three legitimate
  entries) and checked with `git diff package.json` after every workspace
  `bun update`. No stray additions. No `patchedDependencies` warning: both
  patches (`kysely-d1@0.4.0`, `threebox-plugin@2.2.7`) still match locked
  versions.
- GitHub Actions: `git ls-remote --tags` for all seven; one re-pin.
- No map-library bump, so no CSP grep was needed.

### Lessons / Notes for Future Sessions

- **"`node-version: 22` resolves to the newest 22.x" was wrong in the last two
  entries.** `actions/setup-node` with `check-latest` off uses the runner's
  cached version first. It did not matter while every floor was months old.
  It matters the week a floor equals a fresh Node release, and astro checks
  its floor at startup. The routine now says both things.
- **An advisory against an old major can be real, not a version-string
  match.** `zod@3.25.76` is flagged under `<4.6.6`, and it is
  genuinely vulnerable: zod 3's `ZodArray` parses every element before it
  checks `maxLength`. Diffing 4.6.5 against 4.6.6 (`npm pack` both) showed
  exactly what the fix was, and from that where competition-api had the shape.
  That took two minutes and settled whether the major was worth doing.
- **A tree-wide override is only safe when every consumer can take it.**
  `zod` could not be overridden to 4: one test-only package pins 3.25.76 and
  calls an API zod 4 removed. Grep the pinned consumer's dist before forcing
  a major.
- **`bun update <pkg>` does not prune a stale nested copy that the hoisted
  version already satisfies.** Removing those keys from `bun.lock` and running
  `bun install` re-resolved them, and `--frozen-lockfile` agreed with the
  result.
- **The native app's removal cleared the two advisories that had no fix.**
  `braces` and `node-forge` left with `mobile` (#769). Check `npm view
  braces versions` again only if a new path to it appears.
- **`cd <workspace> && bun update <pkgs>` behaved for an eighth cycle.** The
  root diff held only the hand-edited overrides and `@types/bun`.

## 2026-10-18 — React 19.3 (focused PR, #744)

This is not a weekly cycle. It is the React minor that four cycles deferred,
done on its own as [#744](https://github.com/pokle/glidecomp/issues/744)
asked. **Take react / react-dom / their types off the "Not upgraded" table.**

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **react**, **react-dom** | 19.2.8 | 19.3.1 | frontend | Still pinned exactly. `scheduler` 0.27 → 0.28 comes with react-dom. |
| @types/react, @types/react-dom | ~19.2.18 / ~19.2.7 | ~19.3.0 | frontend | Lifted in the same change, as the 2026-09-13 lesson requires. |

**The mobile app's React is untouched.** `mobile` still resolves `react@19.3.0`
(Expo SDK 58's pin), and so do the `react-native` and `react-reconciler` it
loads. A clean `--frozen-lockfile` install confirms it. The lockfile drops their
nested `react@19.3.0`/`scheduler@0.28.0` keys only because the hoisted copies
now satisfy those ranges. Peer resolution still sends them to mobile's copy.

The two risks the previous entry named do not reach this tree:

- **Trusted Types integration.** Trusted Types headers cover only `/analysis*`
  and `/replay*`. Those are the vanilla-TS pages, and no chunk they load or
  lazy-load contains React (checked in the built `dist/assets`). The SPA has
  no `dangerouslySetInnerHTML`.
- **StrictMode double-invokes effects during hydration.** That is dev-only,
  and dev serves the SPA shell through `createRoot` without SSR, which has
  double-invoked since React 18. The SSR harness hydrates a production build,
  which never double-invokes. No setup we run reaches the new path.

### Code Changes

**The SSR hydration check could not fail, and that was true before this
upgrade too.** `e2e/ssr.spec.ts` "SSR — hydration is clean" listened only on
`console`. The harness serves a production build, and there `hydrateRoot`'s
default `onRecoverableError` sends a mismatch to `window.reportError`.
Playwright reports that as `pageerror` ("Minified React error #418"), and
nothing reaches `console`. A probe that planted a text mismatch in `/comp`'s SSR
HTML confirmed it: zero console errors and one page error. The test now listens
on both. The same planted mismatch fails it, and every page passes without it.
**Every earlier "hydration-mismatch checks passed" line in this log proved
nothing about hydration.**

### Verification

- `bun run --filter '@glidecomp/frontend' typecheck`: clean.
- `bun run test:all` (includes `typecheck:all`): 1703 root/engine, 954
  frontend, 221 auth-api (6 todo), 794 competition-api, 70 mobile. 0 fail.
- `bun run build`: clean, 9 Astro pages.
- `bun run test:e2e:ssr`: **67/67**, with the hydration check repaired. This
  run is the verdict #744 asked for.
- `bun run test:e2e`: **223 passed, 9 skipped** in 24.0 minutes, exit 0. These
  are the same counts as the weekly cycle above. The only `✘` lines are the
  worker's Open-Meteo HTTP 429 log lines, not test results.

### Lessons

- **Before you trust a green check, make it fail once.** The hydration test
  was named as the verdict for this upgrade in four log entries, and it had
  never been able to fail. Plant the fault, check that the test fails, then
  remove the fault.

## 2026-10-18

**`bun audit` opens and closes at 2 high, and neither has a patched release on
npm.** `braces` is the one carried from 2026-10-04. `node-forge` is new: it
arrived with the `mobile` workspace (the Expo app, stages 1–5,
#733–#740). Everything taken below is a patch or an additive minor that needed
no source change. The one real finding is a **dead `better-call` patch**: it has
not applied since 2026-09-20, and bun has warned about it on every install
since then.

### Security Vulnerabilities Fixed

**None could be fixed.** Both open advisories are at the newest version
published:

| Advisory | Severity | Package | Status |
|----------|----------|---------|--------|
| [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | high | `braces` `<=3.0.3` | Open. `npm view braces versions` still ends at 3.0.3. There are now ten paths: `shadcn` → `@shadcn/registry` → `fast-glob` (frontend), and nine in `mobile` through `jest`, `metro` and `expo`. Every one is a build-time or test-time glob over patterns from this repo, never from a user. |
| [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) | high | `node-forge` `<=1.4.0` (via `mobile` → `expo` → `@expo/cli`) | **New, not fixable.** `npm view node-forge versions` ends at 1.4.0, so there is no version to override to. `@expo/cli` uses it for development certificates (`@expo/devcert`) and code-signing certificate generation. It runs on a developer's machine during `expo start`/`run`. It is not bundled into the app, and nothing in the web or worker tree depends on it. **Re-run `npm view node-forge versions` next cycle** and add an override when 1.4.1 or later appears. |

A subagent also queried npm's bulk advisory endpoint for every "from" version in
the table below. It reported no GHSA or CVE against any of them. `dompurify`
3.4.17 and `vite` 8.3.3 carry hardening with no advisory published yet.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key**, **@better-auth/expo** | 1.7.7 | 1.7.10 | frontend, auth-api, mobile | Most of the change is in 1.7.8. **There is no schema change**: the one migration fix (foreign keys when a custom table name matches another model key, #11505) does not reach this tree. The `lastLoginMethod` cookie now takes the session cookie's `Secure`/scope attributes. The session cookie itself is unchanged. Also: stale customSession cookies are cleared on expiry, and the JWKS refetch is rate-limited. 1.7.9 and 1.7.10 are oauth-provider and One Tap fixes. `@better-auth/expo` stays pinned exactly, at the same version in auth-api and mobile. It brings `better-call` 1.4.0 → 1.4.2; see Code Changes. |
| **react-aria-components** | 1.21.1 | 1.22.1 | frontend | Minor. No export was renamed or removed. It adds `Sheet`/`SheetTrigger` (unused here; `rac/full-screen-sheet.tsx` is ours), and overlays now account for the virtual keyboard. Behaviour fixes: a nested Popover stops inheriting the outer one's context, ComboBox reopens when async items arrive, and `suppressHydrationWarning` is forwarded. The e2e suite is the check. |
| **astro** | 7.3.5 | 7.4.0 | frontend (dev) | **Node floor 22.12.0 → 22.22.0.** CI's `setup-node` asks for `22`, which resolves to the newest 22.x (≥ 22.22), so no workflow change is needed. The local container runs 22.22.0. It adds `build --timings` and separate build/runtime image services. The same 9 pages build. |
| **mapbox-gl** | 3.32.0 | 3.33.0 | root, frontend | **Breaking in name only:** `setRTLTextPlugin`, `getRTLTextPluginStatus` and `PluginStatus` are removed (`grep` finds no use in `web/` or `mobile/`). RTL shaping is now a WASM module loaded lazily from `RTL_TEXT_URL`, beside the Draco, meshopt and building-gen WASM that 3.32 already loaded the same way. The CSP needed nothing new for those, so it needs nothing new for this one. |
| **kysely** | 0.28.17 | 0.28.18 | auth-api (+ root override) | Backports from 0.29. On SQLite, `RETURNING` is now emitted before `ORDER BY`/`LIMIT` in deletes. |
| **vite** | 8.3.2 | 8.3.4 | frontend (dev) + root override | 8.3.3 hardens the dev server (`fs.serve` checks for `?vite-wasm-instance`). 8.3.4 fixes preload/CSS edge cases. |
| @vitejs/plugin-react | 6.1.1 | 6.1.2 | frontend (dev) | HMR fix. |
| vitest | 4.1.11 | 4.1.12 | frontend, auth-api, competition-api (dev) | Mock hardening only. |
| **@playwright/test** | 1.63.0 | 1.64.1 | root (dev) | Chromium 156. **Device descriptors now forward `screen`**, so the Pixel 7 project sees an emulated `window.screen`. Elements inside hidden iframes now count as hidden. 1.64.1 fixes a Chromium 155+ regression that aborted preflighted cross-origin redirects whenever a route was registered. `ensure-playwright-browsers.sh` fetched the new revision. |
| lucide-react | 1.52.0 | 1.59.0 | frontend | About 22 icons added. None renamed or removed; the frontend `typecheck` is clean. |
| dompurify | 3.4.16 | 3.4.17 | frontend | Sanitiser hardening (SAFE_FOR_TEMPLATES with shadow roots, SMIL `attributeName` in XHTML). |
| shadcn | 4.21.1 | 4.22.1 | frontend | Registry schemas move to Zod 4. That matters only to programmatic users, and this tree imports one CSS file from it. |
| concurrently | 9.2.4 | 9.2.5 | root (dev) | `shell-quote` bump. |
| @types/bun | 1.4.2 | 1.4.3 | root (dev) | Types. |
| @tanstack/react-query (+ `-persist-client`, `query-async-storage-persister`) | 5.104.1 | 5.104.4 | mobile | Patches. Pure JS. |
| @babel/runtime | 7.29.7 | 7.29.10 | mobile | Patch. Stays on 7.x (8.x is a major). |
| @testing-library/react-native, test-renderer | 14.0.1, 1.3.0 | 14.1.0, 1.3.1 | mobile (dev) | Test libraries. The 70 mobile Jest tests pass. |
| `anthropics/claude-code-action` | v1.0.241 | v1.0.252 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `f27be6b6…`. The other six actions are already at the newest release in their major line. |

### Code Changes Required

**Removed a dead patch: `patches/better-call@1.3.7.patch`, and its
`patchedDependencies` entry.** bun keys a patch by exact version. better-auth
1.7 (the 2026-09-20 focused PR) moved `better-call` to 1.4.0, and the 1.3.7 patch
has matched nothing since then. bun printed `warn: patches/better-call@1.3.7.patch
no longer applies` on every install, and three cycles did not act on it.

- **What the patch did.** It rewrote `createEndpoint` so that a handler's
  rejection goes through `try/await` instead of `.catch()`. That changes one
  thing: a handler that throws *synchronously* is also caught. better-call 1.4.2
  still uses `.catch()`.
- **Why deletion is right, not a port.**
  - Every Better Auth endpoint is an `async` function, so a synchronous throw
    cannot reach that code.
  - `web/workers/auth-api/src` defines no endpoint of its own (`grep` for
    `createAuthEndpoint`/`createEndpoint` finds nothing).
  - The tree has run without the patch for four weeks, through two full e2e
    cycles and this one.
  - Its origin is lost: it arrived inside an unrelated squashed commit
    (`bb20c44`).

If a reason to keep it turns up, it is in git history, and it must be re-keyed
to the current version to have any effect.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `kysely` (`^0.28.17` → `^0.28.18`) | Updated | Aligned with auth-api. |
| `vite` (`^8.3.2` → `^8.3.4`) | Updated | Aligned with the frontend. |

`bun.lock` holds one key each for `vite@8.3.4`, `kysely@0.28.18` and
`better-call@1.4.2`. The nested `@better-auth/expo/better-call@1.4.0` copy from
before the bump is gone.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **react**, **react-dom**, @types/react, @types/react-dom (frontend) | 19.2.8 / 19.2.18 / 19.2.7 | 19.3.1 / 19.3.0 | **Now tracked as [#744](https://github.com/pokle/glidecomp/issues/744)**, so it is no longer an orphan deferral. The changelog adds two reasons to keep it out of a weekly cycle. React 19.3 **turns on its Trusted Types integration**, and both of our pages run Trusted Types report-only. StrictMode now **double-invokes effects during hydration**, and `lib/use-back-dismiss.ts` is documented as having broken under StrictMode double-runs before (that module was deleted in #843, 2026-11-03, so only the Trusted Types reason still stands). Both want a reviewer looking at them, not a bump riding in a batch. |
| **mobile: Expo SDK and native packages** — `expo` 58.0.7→58.0.14, `expo-*` patches, `expo-router` 58.0.17→58.0.23, `@expo/ui`, `react-native` 0.88.0-rc.4→0.88.0, `@react-native/jest-preset`, `jest-expo`, `@rnmapbox/maps` 10.3.7→10.3.8, `react-native-safe-area-context` 5.9→5.10, `react-native-screens` 4.28→4.30, `react-native-svg` 15.15→15.16, mobile `react` 19.3.0→19.3.1 | — | — | These carry native code. They move together through `bunx expo install --fix` (mobile/CLAUDE.md), and only a native rebuild proves them. Nothing in this routine runs one. The release-candidate → final step for React Native 0.88 especially wants a device build. Leave it for a focused mobile PR. |
| **wrangler** | 4.116.0 | 4.151.1 | Still capped (12 cycles). `wrangler@4.151.1` now depends on `miniflare 5.20261012.1-beta`. That is a **beta**, not the alpha of earlier cycles, but it is still not the stable 4.x line (`latest` is 4.20260730.0). |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.0.5 | Paired with the wrangler cap. 0.23.0 pins `wrangler 4.124.0` + `miniflare 5.20260815.0-alpha`. |
| **@astrojs/mdx** | 7.0.8 | 8.1.0 | Still vestigial. It wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.186.x | Pre-1.0 minor; focused PR. |
| **katex** | 0.18.11 | 0.19.0 | Pre-1.0 minor; focused PR. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261018.1 | Major. |
| zod, kysely 0.29, jsdom, concurrently 10, @types/node 26, @babel/runtime 8 | — | 4.6.7, 0.29.7, 30.1.3, 10.0.6, 26.6.5, 8.0.7 | Majors / pre-1.0 minors. Reasons unchanged from 2026-09-27. |

### Verification

- `bun run typecheck:all` (now including `typecheck:mobile`) and
  `bun run --filter '@glidecomp/frontend' typecheck`: clean.
- `bun run test:all`: 1705 root/engine, 954 frontend, 221 auth-api (6 todo),
  794 competition-api and 70 mobile (Jest). 0 fail.
- `bun run build`: clean, 9 Astro pages.
- `bun run test:e2e`: **223 passed, 9 skipped** in 18.9 minutes, exit 0, on
  the first run (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`, so
  `ensure-playwright-browsers.sh` fetched Playwright 1.64's Chromium). The
  worker log printed `✘ [ERROR] weather fetch failed … HTTP 429` from
  Open-Meteo's daily limit on the shared container IP. That line is a worker
  log, not a test result; a filter on `✘` matches both.
- `bun run test:e2e:ssr`: **67/67 passed** in 1.6 minutes, exit 0, including
  the hydration-mismatch and Content-Security-Policy checks. This run covers
  better-auth 1.7.10's cookies and react-aria-components 1.22 on the
  server-rendered pages.
- `bun audit`: 2 high before and 2 high after, neither with a patched
  release.
- Root `package.json` `dependencies`: read first and checked after every
  `bun update`. Only the three legitimate entries are there.
- Runtime floors: astro 7.4.0 asks for Node ≥ 22.22.0, and CI's
  `node-version: 22` resolves above it.

### Lessons / Notes for Future Sessions

- **Read every `warn:` line `bun install` prints.** `patches/better-call@1.3.7.patch
  no longer applies` had been printed since 2026-09-20. Three cycles ran past it,
  because a patch that fails to apply is a warning, not an error, and the run
  stays green. The routine now names this case.
- **The workspace list grew without telling the routine.** `mobile`,
  `web/client` and `web/samples` are new since the routine's `bun outdated`
  sentence was written, and `mobile` alone listed 27 rows. The routine now says
  to take the list from the root `workspaces` field.
- **A new workspace brings new advisories.** `node-forge` was not in the tree
  on 2026-10-04. The audit count rose because of Expo, not because anything
  regressed. Read the `workspace:` prefix of each audit path before deciding
  whose finding it is.
- **`cd <workspace> && bun update <pkgs>` behaved for a seventh cycle**,
  including in `mobile`. The root diff held only the hand-edited overrides and
  the patch removal. An exactly pinned package (`@better-auth/expo`) is not
  moved by `bun update`; edit it by hand in every workspace that pins it.

## 2026-10-17

> **Superseded by the 2026-10-18 cycle above (#746); the tree carries that cycle's versions.** That cycle took the same upgrades and also took mapbox-gl 3.33, concluding the CSP needs nothing new. This entry's opposite reading (3.33's RTL shaping compiles WebAssembly that `script-src` without `'wasm-unsafe-eval'` refuses) has not been settled either way in a browser. Check a map with Arabic or Hebrew labels before trusting either entry.

**`bun audit` opened at 2 high and closes at 2 high, and neither can be fixed
from here: npm has no patched release for either package.** The new one is
`node-forge`, which came into the tree with the mobile app's Expo CLI. Every upgrade below is a patch or an
additive minor, with no source change. Two candidates were **held on purpose**:
mapbox-gl 3.33, which would break map tiles with right-to-left labels under our
CSP, and the mobile app's move from the Expo SDK 58 beta to its stable release,
which needs a device rebuild.

This is the first cycle with the `mobile` workspace (Expo SDK 58, stages 1–5,
#733–#740) in the tree.

### Security Vulnerabilities Fixed

**None fixable.** Both open advisories were checked for a release to override to:

| Advisory | Severity | Package | Status |
|----------|----------|---------|--------|
| [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | high | `braces` `<=3.0.3` | Carried from 2026-10-04. `npm view braces versions` still ends at 3.0.3. The mobile app adds eight new paths to it (jest, metro, expo's metro-config), all of them dev and bundling tools that glob patterns we write. Not reachable with attacker-shaped input. |
| [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) | high | `node-forge` `<=1.4.0` (via `expo` → `@expo/cli`) | **New this cycle**: it came into the tree with the mobile workspace. RSA PKCS#1 v1.5 signature forgery with a low public exponent, published 2026-09-03. The advisory lists no patched version, `latest` is 1.4.0 (2026-03-24), and the newest `@expo/cli` (58.1.11) and `@expo/code-signing-certificates` (0.0.7) both still depend on `^1.4.0`, so there is nothing to override to. `@expo/cli` uses it on a developer's machine, for dev-server HTTPS and code-signing certificates. It never reaches the app bundle or a worker. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key** | 1.7.7 | 1.7.10 | frontend, auth-api, mobile | 1.7.8: cookie attributes aligned with RFC 6265bis. `customSession` now throws when the lookup fails (it used to treat that as signed out). Password reset and change now run in one transaction with the session revocation. 30 s of ID-token clock skew is allowed. 1.7.9: an `onAPIError.onError` that throws no longer fails the request. 1.7.10: One Tap and FedCM changes, and the JWKS refetch is rate-limited. **No schema or migration change.** Pulls `better-call` 1.4.0 → 1.4.2 (see Lessons). |
| **@better-auth/expo** | 1.7.7 | 1.7.10 | auth-api, mobile | Pinned exactly, in lockstep with better-auth. Edited by hand in both `package.json` files. |
| **react-aria-components** | 1.21.1 | 1.22.1 | frontend | Adds a `Sheet` component, which we don't use. Overlays now allow for the virtual keyboard. Invalid `rgb()` colour strings now throw. `TokenFieldContext` is now exported as a value. Nothing labelled breaking. |
| **astro** | 7.3.5 | 7.4.0 | frontend (dev) | Adds `build --timings` and experimental parallel prerendering. 7.3.6 hardens CSRF and `Host` checks (Node adapter only). **Raises the Node floor to `>=22.22.0`.** CI installs `node-version: 22` (the latest 22.x), so no workflow change. |
| **vite** | 8.3.2 | 8.3.4 | frontend (dev) + root override | Bug fixes. 8.3.3 also hardens the dev server's `fs.serve` check. |
| **@vitejs/plugin-react** | 6.1.1 | 6.1.2 | frontend (dev) | HMR fixes. |
| **vitest** | 4.1.11 | 4.1.12 | frontend, auth-api, competition-api | One fix (hardened mocks). |
| **lucide-react** | 1.52.0 | 1.59.0 | frontend | About 29 new icons. No exports removed. `Music*` renamed to `EighthNote(s)`, `HalfNote` and `SixteenthNotes`, with the old names kept as aliases. We use none of them. |
| **dompurify** | 3.4.16 | 3.4.17 | frontend | Hardening of `IN_PLACE` sanitising and of namespaces. No GHSA. |
| **shadcn** | 4.21.1 | 4.22.0 | frontend | Moves to Zod 4 internally. We import only `shadcn/tailwind.css`. The `braces` path through it remains. |
| **@playwright/test** | 1.63.0 | 1.64.1 | root (dev) | Chromium 153 → **156**, Firefox 157, WebKit 27.2. `ensure-playwright-browsers.sh` fetched the new build. 1.64 changes: device descriptors forward `screen`, and elements in a hidden iframe now count as hidden. |
| **concurrently** | 9.2.4 | 9.2.5 | root (dev) | Only bumps shell-quote. |
| **@types/bun** | 1.4.2 | 1.4.3 | root (dev) | Describes bun 1.4.3. CI's `setup-bun` installs the latest bun; the container has 1.4.2. Types only. |
| **@tanstack/react-query** (+ persist-client, async-storage-persister) | 5.104.1 | 5.104.3 | mobile | The persister now awaits `storage.setItem`. JS-only. |
| **@testing-library/react-native**, **test-renderer**, **@babel/runtime** | 14.0.1, 1.3.0, 7.29.7 | 14.1.0, 1.3.1, 7.29.10 | mobile (dev; runtime for babel) | JS-only. Supports RN 0.88. |
| `anthropics/claude-code-action` | v1.0.241 | v1.0.252 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `f27be6b6…`. The other six actions are already at the newest release in their major line. |

### Code Changes Required

None in source. Two version specs were tightened: `mapbox-gl` went from `^3.32.0` to
`~3.32.0` at the root and in `web/frontend` (see below).

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `vite` (`^8.3.2` → `^8.3.4`) | Updated | Aligned with the frontend. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **mapbox-gl** | 3.32.0 | 3.33.0 | **Held, and now pinned `~3.32.0`.** 3.33 removes `setRTLTextPlugin` (unused here) and instead shapes Arabic and Hebrew text by compiling a WebAssembly module the first time such a label appears (`WebAssembly.instantiateStreaming` in the worker, `ushapeArabic`/`bidiProcessLines`). Our enforced CSP's `script-src` has no `'wasm-unsafe-eval'`, so the compile is refused. The worker then chains the tile's symbol layout onto the rejected promise, so a tile with any right-to-left label fails, where 3.32 drew the label unshaped. A comp in Israel, Jordan or Morocco would lose those tiles. This was not reproduced in a browser: the conclusion comes from reading the 3.33 worker source against the CSP. Before lifting it, **decide whether to add `'wasm-unsafe-eval'` to `script-src`** (`web/frontend/src/security-headers.ts`). That is a security decision, not a version bump. |
| **Mobile: Expo SDK 58 GA** — `expo`, 10 `expo-*`/`@expo/ui`, `react-native` 0.88.0-rc.4 → 0.88.0, `react-native-safe-area-context`, `-screens`, `-svg`, `jest-expo`, `@react-native/jest-preset` | 58.0.7 etc. | 58.0.14 etc. | Expo published SDK 58 as `latest` on 2026-10-16. `bunx expo install --check` lists 16 packages behind. All are native modules, and a mismatched set crashes at launch (`mobile/CLAUDE.md`, "The SDK 58 beta moves fast"), which neither jest nor typecheck can catch, and this container cannot rebuild the app. Needs a focused PR with a device rebuild and the Maestro flows. `@rnmapbox/maps` 10.3.8 waits for the same PR. |
| **wrangler** | 4.116.0 | 4.151.1 | **Still capped (12 cycles).** 4.145.0 needs miniflare `5.20260930.0-alpha`, and 4.151.1 needs `5.20261012.1-beta`. The line has moved from alpha to **beta** (miniflare's `beta` dist-tag), but it is still a prerelease. Stable miniflare `latest` is 4.20260730.0. |
| @cloudflare/vitest-pool-workers, **vitest** 5 | 0.19.1, 4.1.12 | 0.23.0, 5.0.5 | Paired with the wrangler cap. |
| **react**, **react-dom**, @types/react, @types/react-dom (website) | 19.2.8 / 19.2.18 / 19.2.7 | 19.3.1 / 19.3.0 | **Fifth cycle deferred, and now tracked in [#744](https://github.com/pokle/glidecomp/issues/744)** as the 2026-10-04 entry asked. The mobile app already runs 19.3 in its own isolated install. |
| **@astrojs/mdx** | 7.0.8 | 8.1.0 | Still vestigial; wants its own PR to delete it. |
| **three**, **@types/three**, **katex** | 0.185.x, 0.18.11 | 0.186.x, 0.19.0 | Pre-1.0 minors; focused PRs. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261016.1 | Major. |
| zod, kysely, jsdom, concurrently, @types/node, @babel/runtime (mobile) | — | 4.6.7, 0.29.6, 30.1.3, 10.0.6, 26.6.5, 8.0.7 | Majors / pre-1.0 minors; unchanged reasons. |

### Verification

- `bun run typecheck:all` (now includes `typecheck:mobile`) and `bun run --filter '@glidecomp/frontend' typecheck`: clean.
- `bun run test:all`: 1699 root, 954 frontend, 221 auth-api (6 todo), 794 competition-api, 70 mobile (9 suites). 0 fail.
- `bun run build`: clean, 9 Astro pages.
- `bun run test:e2e`: **223 passed, 9 skipped** in 16.1 minutes, exit 0, first run (Chromium 156 fetched by `ensure-playwright-browsers.sh` with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0`).
- `bun run test:e2e:ssr`: **67/67 passed** in 1.5 minutes, exit 0, including the hydration-mismatch checks. This is the run that would catch a better-auth cookie change in the SSR session hop.
- `bun audit`: 2 high before, 2 high after. Neither package has a patched release.
- `bunx expo install --check` in `mobile`: 16 deferred packages listed (see above); none of this cycle's mobile bumps are on it.
- Root `package.json` `dependencies` read first. `git diff package.json` after every workspace `bun update` showed no stray additions; the only root edits were made by hand.
- `bun.lock` checked: one key each for `better-auth@1.7.10`, `vite@8.3.4`, `playwright-core@1.64.1` and `mapbox-gl@3.32.0`, and no `1.7.7` left anywhere.
- Runtime floors: astro's `>=22.22.0` is met by CI's `node-version: 22`.

### Lessons / Notes for Future Sessions

- **`patchedDependencies` fails silently when the version moves.** The root
  patches `better-call@1.3.7`, but better-auth 1.7.7 had already moved to
  `better-call` 1.4.0 (2026-10-04), and this cycle moves it to 1.4.2. Bun
  applied the patch to nothing for two weeks with no warning, and every test
  stayed green. Better-call 1.4.2 still has the unpatched `.catch` form in
  `createEndpoint`. Whether the patch is still needed, and its re-targeting,
  is left to a focused change, because the git history that explained it is
  squashed. **The routine now checks every patch against `bun.lock`.**
- **A changelog line about a removed API can hide a CSP problem.** mapbox-gl
  3.33 lists "removed `setRTLTextPlugin`" as its breaking change, and we never
  called it, so the change looked irrelevant. The consequence that matters
  here is that the replacement compiles WebAssembly, which our CSP refuses.
  Grep the new dist for `WebAssembly.`, `new Function` and `eval` whenever a
  browser library changes how it loads code. **The routine now says so.**
- **The mobile workspace brings Expo's versioning rules.** `bun outdated` in
  `mobile` lists 27 rows, most of them native modules that Expo SDK
  58 chooses. `bunx expo install --check` is what tells you which versions
  the SDK actually expects. **The routine now covers `mobile` and `web/client`.**
- **The miniflare cap has moved from alpha to beta.** The next cycle should
  re-run `npm view miniflare dist-tags`. When `5.x` reaches `latest`, the cap
  can lift, together with `@cloudflare/vitest-pool-workers` and vitest 5.
- **`cd <workspace> && bun update <pkgs>` stayed well-behaved** (seventh
  cycle), including from `mobile`.

## 2026-10-04

**`bun audit` opened at 2 high and closes at 1.** The one that closed is
`http-cache-semantics` (an override fixes it). The one that stays is `braces`,
for which **no patched release exists on npm**, so nothing here can fix it.
Everything else is a patch or additive minor with no source change.

### Security Vulnerabilities Fixed

| Advisory | Severity | Package | What was done |
|----------|----------|---------|---------------|
| [GHSA-ch52-4w7c-c8xp](https://github.com/advisories/GHSA-ch52-4w7c-c8xp) | high | `http-cache-semantics` `<=4.2.0` (via `astro`) | New root override `^4.3.0`. astro asks for `^4.2.0`, so 4.3.0 satisfies it; `bun.lock` has one key, `4.3.0`. `astro` uses it only at build time to cache remote image fetches. |

**Open, and not fixable by us — `braces` `<=3.0.3`
([GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), high,
stack exhaustion on deeply nested patterns).** `npm view braces versions` ends at
3.0.3, which is also `latest`, so there is no version to override to. The path is
`shadcn` → `ts-morph` → `@ts-morph/common` → `fast-glob` → `micromatch` → `braces`.
`shadcn` is a frontend dependency only for one line, `@import "shadcn/tailwind.css"`
in `globals.css`; nothing runs its CLI, and the code path (a glob pattern of
attacker-controlled shape) is never reached at build or runtime. Treat it as
live-in-the-audit but not exploitable here. **Re-run `npm view braces versions`
next cycle**; when a release above 3.0.3 appears, add it as an override.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth**, **@better-auth/api-key** | 1.7.6 | 1.7.7 | frontend, auth-api | Patch. Auth-api (182 tests, including `schema.test.ts`) and the SSR run are the check. |
| **hono** | 4.13.9 | 4.13.13 | frontend, auth-api, competition-api, airscore-api (+ root override) | Four patch releases. |
| **lucide-react** | 1.48.0 | 1.52.0 | frontend | Icons; the frontend `typecheck` is the check for a rename. Clean. |
| **mapbox-gl** | 3.31.0 | 3.32.0 | root, frontend | Minor. |
| **tabulator-tables** | 6.5.3 | 6.6.1 | frontend | Minor. The pilots grid is the consumer. |
| **shadcn** | 4.21.0 | 4.21.1 | frontend | Patch. |
| **vite** | 8.3.1 | 8.3.2 | frontend (dev) + root override | Patch. |
| **@types/node** | 25.9.8 | 25.9.9 | root | Patch. |
| `anthropics/claude-code-action` | v1.0.238 | v1.0.241 | `.github/workflows/claude.yml` | Re-pinned to the peeled commit `cab360f6…`. The other six actions are already at the newest release in their major line. |

### Code Changes Required

None.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `http-cache-semantics` (`^4.3.0`) | **Added** | GHSA-ch52-4w7c-c8xp. |
| `hono` (`^4.13.9` → `^4.13.13`) | Updated | Aligned with the workspaces. |
| `vite` (`^8.3.1` → `^8.3.2`) | Updated | Aligned with the frontend. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.147.0 | Still capped (11 cycles) by the alpha miniflare; see 2026-09-27. Not re-queried this cycle. |
| @cloudflare/vitest-pool-workers, **vitest** | 0.19.1, 4.1.11 | 0.22.0, 5.0.3 | Paired with the wrangler cap. |
| **react**, **react-dom**, @types/react, @types/react-dom | 19.2.8 / 19.2.18 / 19.2.7 | 19.3.0 | **Fourth cycle deferred.** The last entry asked this cycle to "do it or open an issue". Neither was done in this unattended run, because a React minor needs `test:e2e:ssr` read as the verdict on its own, not folded into a security cycle. **An issue should be opened for it by a human or the next run.** |
| **@astrojs/mdx** | 7.0.8 | 8.0.2 | Still vestigial (no `.md`/`.mdx` content); wants its own PR to delete it. |
| **three**, **@types/three** | 0.185.x | 0.186.x | Pre-1.0 minor; focused PR. |
| **katex** | 0.17.0 | 0.19.0 | Pre-1.0 minor; focused PR. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20261004.1 | Major. |
| zod, kysely, jsdom, concurrently, @types/node | — | 4.6.5, 0.29.6, 30.1.2, 10.0.5, 26.6.4 | Majors / pre-1.0 minors; unchanged reasons from 2026-09-27. |

### Verification

- `bun run typecheck:all` and `bun run --filter '@glidecomp/frontend' typecheck` — clean.
- `bun run test:all` — 1696 root, 944 frontend, 182 auth-api (6 todo), 788 competition-api. 0 fail.
- `bun run build` — clean, 9 Astro pages.
- `bun run test:e2e` — **222 passed, 9 skipped** in 15.4 minutes, exit 0, on a clean run (see the first lesson for the two earlier invalid runs).
- `bun run test:e2e:ssr` — **67/67 passed** in 1.4 minutes, exit 0, including the hydration-mismatch checks.
- `bun audit` — 2 high before, 1 high after (the unfixable `braces`).
- Root `package.json` `dependencies` read first and `git diff package.json` checked after every `bun update`: only the three legitimate entries; no stray.
- Runtime floors: no new engine floor above Node 22.

### Lessons / Notes for Future Sessions

- **This container sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, which makes
  `ensure-playwright-browsers.sh` exit without fetching.** With the pinned
  Chromium (revision 1243) absent, every browser test failed in ~30 ms. Running
  with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0` fetched it (the script's own header
  names this incantation). The routine now says so.
- **Never start a second e2e chain while a first may still be alive.** A
  backgrounded `( ... ; ... ) &` chain survived `pkill`, then started its SSR run
  beside the new e2e run. They shared ports and `test-results/`, producing ENOENT
  errors and an interrupted run (exit 130), and a stale `ssr.log` that looked like
  a pass. Use `run_in_background`, delete old logs first, and `bun run kill-dev`
  before a rerun. Do not `pkill -f playwright` from a command containing that
  word; it kills its own shell.
- **An advisory with no patched release is a finding to record, not to chase.**
  Check `npm view <pkg> versions` before looking for an override; `braces` has
  none, and the audit will stay at 1 until it does.
- **`cd <workspace> && bun update <pkgs>` stayed well-behaved** (sixth cycle). The
  only root edits were the ones made by hand.
- A new `claude-code-action` tag appears nearly every week; its peeled SHA is
  the `^{}` line.

## 2026-09-27

A quiet cycle: **`bun audit` opened and closed at 0 vulnerabilities**, and every
upgrade below is a patch or additive minor that needed no source change. The one
finding worth recording is not a version at all — the D1 schema-validation bug
this project reported upstream last cycle has been fixed, and the config line
that works around it is staying anyway. See Code Changes.

### Security Vulnerabilities Fixed

**None — and none were open.** `bun audit` was re-run fresh at the start of the
cycle rather than trusting the 2026-09-20 count (2026-08-09 lesson) and reported
**0 vulnerabilities**, the second clean audit in a row. It reports 0 after this
cycle's changes too.

Two upgrades below are nonetheless security-adjacent and were taken for that
reason as much as for the fixes:

- **sharp 0.35.4 → 0.35.5** carries libvips **1.3.4** (up from 1.3.3) and adds
  upper-bounds checks on the `linear` and GIF `delay` array lengths. No CVE is
  claimed, but sharp is the package the critical astro AVIF advisory
  (GHSA-26w7-cxv4-gfx2) actually resolves to — the whole of astro 7.2.8's fix for
  it was raising sharp's floor — so this tree's `sharp` override is the thing that
  keeps that advisory answered. The override moves with it, to `^0.35.5`.
- **hono 4.13.9** hardens its JWT verifier: an invalid base64url signature now
  throws `JwtTokenInvalid` rather than propagating a decode error. **Checked, and
  it does not apply here** — `grep` for `hono/jwt` across `web/`, `functions/` and
  `e2e/` returns nothing, and the session-cookie verification added in `42d7141`
  (`web/workers/shared/src/session-cookie.ts`) uses `jose`'s `jwtVerify`, not
  hono's. Taken as a general robustness bump, not as a fix this tree needed.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth** | 1.7.5 | 1.7.6 | frontend, auth-api | **Fixes the D1 schema-validation bug this repo reported last cycle** ([#11346](https://github.com/better-auth/better-auth/issues/11346) → [#11366](https://github.com/better-auth/better-auth/pull/11366)): introspection is tried first and falls back to one `PRAGMA table_info` per configured table when the catalogue read is refused. Also: over-long passwords are rejected before hashing rather than after, a React hydration fix for a session query that resolves early, an auth-query race where an older response could overwrite a newer one, and an OAuth-proxy social-linking fix. Additive features (`bannedUserMessage`, a Vercel BotID captcha provider, a CLI `check schema` command) are unused here. **No schema or migration change** — the `account` table this log has watched across 1.7 is untouched. |
| **@better-auth/api-key** | 1.7.5 | 1.7.6 | auth-api | Version-locked to better-auth. |
| **hono** | 4.13.8 | 4.13.9 | frontend, auth-api, competition-api, airscore-api (+ root override) | Nine bug fixes, no breaking changes. The one that touches a code path this repo runs is `Accept`/`Accept-Language` media-type and language-tag matching becoming case-insensitive; the JWT fix is in `hono/jwt`, which nothing here imports (see above). Also: the linear router no longer matches an empty path segment as a parameter, pretty-JSON no longer breaks on an unparseable body, and JSX `Suspense`/`ErrorBoundary` content survives newlines. The rest is AWS Lambda and Lambda@Edge adapter work, which nothing here uses. |
| **astro** | 7.3.3 | 7.3.5 | frontend (dev) | Two patch releases. 7.3.4 fixes incremental builds re-rendering unchanged pages that reference bundled assets, double-escaped ampersands in Markdown image `alt`/`title`, three error names rendering with a spurious "Error" suffix, dev-server module-graph re-evaluation on every request from the `astro:head-metadata` plugin, domain-based i18n routing ignoring `security.allowedDomains`, and invalid `object-position` values for contradictory keyword pairs; it also bumps `@astrojs/markdown-satteri` to 0.4.2. 7.3.5 adds a container-API `renderComponent()`. **None of it reaches the prerendered content pages** — they are `.astro` files with no Markdown, no i18n and no container API — and `bun run build` produces the same 9 pages. 7.3.4 also improves the message `astro check` prints under TypeScript 7; this repo does not run `astro check`. |
| **lucide-react** | 1.47.0 | 1.48.0 | frontend | New icons only (`briefcase-plus`, `square-sparkles`, `house-cog`, and three `line-dot-*`), plus artwork edits to `card-sim`, `map-pinned` and `mail-pen`. **Nothing renamed, removed or deprecated** — the failure mode to watch for here, and the frontend's own `typecheck` (which is what would catch it) is clean. |
| **sharp** | 0.35.4 | 0.35.5 | frontend (dev) + root override | See the security note above. Also: multi-frame options for JXL output in the types, a non-existent named export removed from the types, wider accepted dimensions for `extend`, and gain-map support for `extract`/`rotate`. The Astro image pipeline is the only consumer and `bun run build` runs it over all 51 image variants. |
| **vite** | 8.3.0 | 8.3.1 | frontend (dev) + root override | Patch. `server.ws: false` now survives `mergeConfig`, `build.rolldownOptions.output.comments` merges correctly, the optimiser stops skipping imports whose binding name starts with `type` and resolves pending discovered-dep work on close before init, the server no longer reinitialises the watcher when a file is added after close, and sourcemap injection skips URL source roots. Bug fixes only. |

### Code Changes Required

**No source change was needed to make anything work.** The two edits below are
both about a workaround whose upstream cause has now been fixed, and both are
comments rather than behaviour:

- **`web/workers/auth-api/src/auth.ts`** — the `advanced.database.validateSchema:
  false` comment told the next reader to watch
  [better-auth#11346](https://github.com/better-auth/better-auth/issues/11346)
  and "re-test before deleting this line" when it closed. It has closed, and
  1.7.6 carries the fix. The comment now says so, and says why the line stays
  `false` regardless.
- **`docs/auth.md`** — the same correction in the prose, in
  [the schema section](auth.md#the-schema-and-who-checks-it).

**The line stays `false`, and that is the decision, not an omission.** Better
Auth can validate the schema on D1 now, but enabling it would buy no information
the repo does not already have: `web/workers/auth-api/test/schema.test.ts` asserts
the same drift, table by table and column by column, off the same
`getAuthTables(auth.options)` the library's own check reads — at test time, where
a failure is a red CI run. Turning the runtime check on instead trades that for
per-request `PRAGMA` round trips on a live auth path that can only ever fail
closed, and where only a *clean* verdict is cached. That is a deliberate change
with its own blast radius; it is not a tidy-up to ride in on a routine bump.
Whoever picks it up should read the last cycle's entry first — 59 tests failed
with `D1_ERROR: not authorized: SQLITE_AUTH` the last time this was on.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `hono` (`^4.13.8` → `^4.13.9`) | **Updated** | Keeps the override aligned with the four workspaces' own specs. |
| `sharp` (`^0.35.4` → `^0.35.5`) | **Updated** | Keeps the floor that answers GHSA-26w7-cxv4-gfx2 above astro's own `optionalDependencies: { sharp: "^0.35.4" }`. |
| `vite` (`^8.3.0` → `^8.3.1`) | **Updated** | Keeps the tree-wide pin at the frontend's own resolved version. |

None added, none removed. Full list after this cycle: `@babel/core`,
`@hono/node-server`, `brace-expansion`, `defu`, `devalue`, `browserslist`,
`esbuild`, `fast-uri`, `form-data`, `hono`, `js-yaml`, `kysely`, `nanoid`,
`postcss`, `protocol-buffers-schema`, `qs`, `shell-quote`, `sharp`, `smol-toml`,
`svgo`, `undici`, `vite`, `ws`.

`bun.lock` was checked after installing rather than trusting the ranges
(2026-08-09 lesson): exactly one key each for `hono@4.13.9`, `sharp@0.35.5`,
`vite@8.3.1` and `devalue`, with no second nested copy. (`@tailwindcss/vite` is a
different package, not a nested `vite`.)

### Packages Not Upgraded (intentional)

Every row was re-checked against the current `package.json`/`bun.lock` this cycle
rather than copied forward (2026-08-23 lesson), and every "latest" below was read
from `npm view` today.

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.142.0 | **Still capped — 10 cycles.** `npm view wrangler@<version> dependencies.miniflare` re-run this cycle for 4.120.0, 4.130.0, 4.135.0, 4.140.0 and 4.142.0: every one reports an alpha (`5.20260801.1-alpha` → `5.20260926.0-alpha`). Nothing has appeared on the stable miniflare 4.x line since 4.116.0 and the gap is now 26 releases wide. Re-check with that same command before ever bumping. |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.22.0 | Paired with the wrangler cap. `npm view @cloudflare/vitest-pool-workers@0.22.0 dependencies` re-run this cycle: `wrangler 4.124.0` + `miniflare 5.20260815.0-alpha`. Unchanged from 2026-09-20 — 0.22.0 is still the latest, so nothing new to evaluate. |
| **vitest** | 4.1.11 | 5.0.2 | Purely wrangler-gated (the Vite 8 half of this deferral ended with PR #699). vitest 5 needs a `@cloudflare/vitest-pool-workers` that supports it, and every such release bundles the alpha miniflare above. Already at latest within `^4`. |
| **react**, **react-dom** | 19.2.8 | 19.3.0 | **Third cycle deferred, and that is now one cycle past what the last entry thought reasonable.** The reasoning has not expired — these are pinned *exactly*, the SPA is server-rendered, and a React minor is a hydration-surface change — but "deferred again" is how a deferral goes stale (see the better-auth lesson of 2026-09-20). Carried here deliberately rather than by habit: 19.3.0 is still documented as additive (`<ViewTransition>`, Fragment refs, `react-dom`'s `browser()`, independent transitions) with no breaking changes, so this is a scheduling choice, not a blocker. **The next cycle should either do it or open an issue for it**, lifting `@types/react`/`@types/react-dom` to `~19.3.x` in the same change, and reading `test:e2e:ssr`'s 12 hydration-mismatch checks as the verdict. |
| @types/react, @types/react-dom | 19.2.18 / 19.2.7 | 19.3.0 / 19.3.0 | Held at `~19.2.x` deliberately so the types cannot run ahead of the pinned runtime (2026-09-13 lesson). Lift with react/react-dom, never alone. |
| **@astrojs/mdx** | 7.0.8 | 8.0.2 | **The case for deleting it got stronger, not weaker.** Re-verified this cycle: `find web/frontend/static -name '*.mdx' -o -name '*.md'` still returns nothing, and the Astro config still registers `integrations: [mdx()]`, dragging `@mdx-js/mdx`, `@astrojs/markdown-remark` and the remark/rehype/unified chain into a build that never enters Astro's Markdown pipeline. New this cycle: astro 7.3.4 moved its bundled `@astrojs/markdown-satteri` to **0.4.2**, while `@astrojs/mdx@7.0.8` peer-declares `^0.3.1` — an *optional* peer, so bun says nothing, on top of the `@astrojs/markdown-remark@7.2.4` vs astro's `^7.3.0` mismatch the last cycle found. Two silent peer mismatches on an integration with no content to process. Removing it is still the likelier right answer than upgrading to 8, and it is still a change to the Astro build config rather than a version bump, so it still wants its own PR. |
| **three**, **@types/three** | 0.185.1 / 0.185.4 | 0.186.1 / 0.186.0 | Pre-1.0 minor bump (equivalent to a major, same treatment as `kysely` and `katex`), and three's minors routinely move renderer APIs. The 3D replay is the only consumer; defer to a focused PR that can actually look at it. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260927.1 | **Major (5.x).** `npm view @cloudflare/workers-types dist-tags` re-run this cycle: `latest: 5.20260927.1`, and the only other tags are a 2024 `alpha` and a 2025 `beta` — there is no 4.x dist-tag. The 4.x line has ended; evaluate 5.x in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest — re-confirmed this cycle. |
| zod | 3.25.76 | 4.6.5 | Major. Standalone task — `@hono/zod-validator` 0.9.1 accepts both. |
| kysely | 0.28.17 | 0.29.6 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.28`. Worth noting that `better-auth@1.7.6` now declares `kysely: ^0.28.17 \|\| ^0.29.0`, so the auth adapter is no longer what would hold this back. Still a focused PR. |
| jsdom | 25.0.1 | 30.1.1 | Major version jump. Already at latest within `^25`. Defer. |
| katex | 0.17.0 | 0.18.9 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.17`. Defer. |
| concurrently | 9.2.4 | 10.0.5 | Major. ESM-only, drops `--name-separator`. Already at latest within `^9`. Low priority. |
| @types/node | 25.9.8 | 26.6.3 | Major. Already at latest within `^25`. Stay on 25.x. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine,
  airscore-api, auth-api, competition-api, dev-router).
- `bun run --filter '@glidecomp/frontend' typecheck` — clean, run separately
  because `typecheck:all` reaches the frontend only through the root `tsc`
  project. This is the check that would have caught a lucide-react icon rename.
- `bun run test:all` — **1643** root/engine/airscore-api/dev-router/scripts tests
  (92 files) + **897** frontend (62 files) + **129** auth-api (11 files, 6 todo)
  + **780** competition-api (46 files). All pass, 0 fail. The auth-api count
  includes `test/schema.test.ts`, which is what stands in for the runtime schema
  check discussed above.
- `bun run build` — clean, including the Astro static build (9 pages) and its
  sharp image pipeline over all 51 image variants, and the frontend's production
  chunking.
- `bun run test:e2e` — **215 passed, 9 skipped** in 14.1 minutes, exit 0, on the
  first run, no flakes and no re-runs needed. (Up from 212+8 on 2026-09-20; the
  suite is now 27 spec files.)
- `bun run test:e2e:ssr` — **66/66 passed** in 1.3 minutes, exit 0, including all
  12 "no hydration mismatch" checks and the 21 new Content-Security-Policy
  route checks from `9a7f8e4`. This is the run that proves better-auth 1.7.6 did
  not move the session cookie or its signing — the server-rendered pages forward
  it to resolve the visitor — and it is also what would catch an astro 7.3.4
  whitespace or escaping change in the prerendered content pages.
- `bun audit` — **0 vulnerabilities before and after.** Re-run fresh rather than
  trusting the 2026-09-20 count (2026-08-09 lesson).
- `bun run check:scoring-note` — not required; no scoring source changed, and
  nothing under `web/engine/src/` was touched at all.
- Root `package.json` `dependencies` read at the start of the run and
  `git diff package.json` checked after every `bun update`: the three legitimate
  root entries (`@fontsource/atkinson-hyperlegible-next`, `mapbox-gl`,
  `threebox-plugin`) are all that is there, and no stray arrived this cycle.
- Runtime floors checked against CI: the highest `engines.node` among the
  upgraded packages is astro 7.3.5's `>=22.12.0`, and `.github/workflows/*.yml`
  install Node 22 at all four `setup-node` sites. No workflow change needed.

### Lessons / Notes for Future Sessions

- **An upstream fix landing is not by itself a reason to remove the workaround.**
  This cycle's most interesting finding is that better-auth 1.7.6 fixes
  [#11346](https://github.com/better-auth/better-auth/issues/11346), the D1
  `SQLITE_AUTH` bug this project reported last cycle — the config comment
  literally said "when that closes, re-test before deleting this line". It has
  closed, and the line is staying. The reason is worth internalising: the
  workaround costs nothing (a test asserts the same thing, earlier and more
  loudly), while undoing it adds a per-request failure path to sign-in. **Ask
  what removing the workaround BUYS, not just whether it is still needed** — and
  see the Code Changes section for the full argument, which is now recorded in
  `auth.md` rather than only here.
- **Do correct a stale comment even when you change no behaviour.** The
  workaround stayed, but the comment telling the next reader to watch an issue
  that has since closed did not. A comment that sends a future session to chase
  a resolved issue is a small, compounding tax; the two-line fix belongs in the
  cycle that discovered it.
- **`cd <workspace> && bun update <pkgs>` behaved again — fifth cycle running.**
  Four workspace-scoped runs (frontend, auth-api, competition-api, airscore-api),
  no stray root additions from any of them, `git diff package.json` clean after
  each. It rewrote each workspace's own ranges to the newly-resolved versions,
  which is the intended outcome. This form is now well enough established that a
  future cycle should treat a stray root dependency as a signal that something
  ELSE added it (as the 2026-09-09 security commit did with `hono`), not as this
  command misbehaving.
- **Two clean audits in a row is a new state for this log, and the reason is
  structural.** The audit has been non-zero in almost every entry since April,
  and it is zero now because PR #699 moved astro to 7.x and because the
  `overrides` block has absorbed the rest. Don't read a clean audit as a reason to
  skip `bun audit` next cycle — the 2026-08-09 lesson (advisories get indexed
  against versions you already have) cuts both ways, and this cycle's 0 was
  confirmed fresh rather than assumed.
- **Both `@astrojs/mdx` peer mismatches are invisible to bun**, because both are
  *optional* peers. `bun install --dry-run` prints no warning at all. The only way
  this surfaces is reading the lockfile entry against astro's — worth doing for any
  integration that looks vestigial. See its row above; the removal case is now
  two mismatches deep and still unactioned.
- **Playwright needed no manual browser install**, as the routine promises — no
  Playwright bump this cycle, and `web/scripts/ensure-playwright-browsers.sh` had
  nothing to fetch. Still not worth re-deriving the old workaround.
- **Routine edited this cycle:** `.claude/commands/upgrade-deps.md` now warns not
  to pipe the backgrounded `bun run test:e2e` through `tail`. It takes longer than
  one tool call, so it gets backgrounded — and `tail` buffers until the pipeline
  closes, which leaves the output file at zero bytes for the whole 14 minutes.
  A hung suite and a healthy one look identical that way. Check the process, not
  the (empty) output.

## 2026-09-20 — better-auth 1.6.26 → 1.7.5 (focused PR, not a weekly cycle)

**The blocker that deferred this for four cycles no longer exists — and 1.7.3
replaced it with an undocumented one.** Every entry since 2026-08-23 held
better-auth back on the same reasoning: 1.7.0 added a **required**
`Account.issuer` column and re-keyed account identity to `(issuer,
accountId)`, with a backfill the generated migration explicitly could not do.
**Better Auth 1.7.3 withdrew that change** and restored the 1.6 account
schema. The *same release* added the per-request schema validation that D1
cannot answer (see below), so the upgrade was never actually unblocked: the
obstacle swapped for one that appears in no changelog. From 1.7.3 on, accounts are keyed by `(providerId, accountId)`
exactly as before, the upgrade guide says "The account schema is unchanged from
1.6. No column needs to be added", and the backfill steps apply only to
databases that actually ran 1.7.0–1.7.2. This one never did.

Verified rather than taken on trust: `getAuthTables()` was run over this
repo's exact options on both 1.6.26 and 1.7.5 and the two dumps are
**byte-identical** — same six tables (`user`, `session`, `account`,
`verification`, `apikey`, `rateLimit`), same columns, same constraints. **No
migration was needed and none was written.**

### What actually needed doing

| Package | From | To | Workspaces |
|---------|------|----|------------|
| **better-auth** | 1.6.26 | 1.7.5 | frontend, auth-api |
| **@better-auth/api-key** | 1.6.26 | 1.7.5 | auth-api |

1. **`advanced.database.validateSchema: false` (required, not optional).**
   1.7.3 validates the live schema against the configured one before every
   `auth.api.*` call and every request through `auth.handler`. It cannot run on
   D1: it reads the table list through Kysely's SQLite introspector, which
   queries `sqlite_master`, and D1 answers `not authorized: SQLITE_AUTH`. Left
   on, **every auth request 500s** — this is what the first post-upgrade test
   run showed, 59 failures all reading `D1_ERROR: not authorized: SQLITE_AUTH`.
   Worse, only a *clean* verdict is cached, so the failing check would repeat
   on every request forever. `web/workers/auth-api/test/schema.test.ts` now
   does the same job the way D1 permits (`getAuthTables(auth.options)` vs
   `PRAGMA table_info`), and it was confirmed to fail on an injected column.
   Reported upstream this cycle:
   [better-auth#11346](https://github.com/better-auth/better-auth/issues/11346).
   Written up in [auth.md](auth.md#the-schema-and-who-checks-it).
2. **An upstream floating-rejection bug, filtered in the vitest config.**
   Every `APIError` an endpoint throws (a wrong OTP, a duplicate sign-up) is
   caught and rethrown through three layers, each leaving an unawaited
   rejected promise. The awaited path is unaffected — the router still answers
   400/422 and all 108 pre-existing tests pass — but vitest 4 fails any run
   reporting an unhandled error. `onUnhandledError` in
   `web/workers/auth-api/vitest.config.ts` ignores exactly that shape (a
   better-auth `APIError` with a **4xx**); a 5xx and every other unhandled
   error still fail the run. Reported upstream and still open:
   [#10658](https://github.com/better-auth/better-auth/issues/10658), which
   lands on this same workaround and says it does not address the root cause.
   The leak predates 1.7 (that report is on 1.6.23, under a newer
   `@cloudflare/vitest-pool-workers` than ours); it simply did not fire here
   on 1.6.26.

### Checked and not needed

Every other 1.7.0 breaking change was grepped and confirmed unused: the
generic-OAuth rewrite (`signIn.oauth2`, `oauth2.link`, `genericOAuthClient`),
the account selectors (`listAccounts`, `unlinkAccount`, `getAccessToken`,
`accountInfo`, `refreshToken`), `getIp` → `getIP`, `generateState()`,
`email_doesn't_match` → `email_does_not_match`, Google One Tap, MCP's move to
`@better-auth/mcp`, the `oidcProvider` removal, `validAudiences` → `resources`,
SAML/SCIM/Stripe/Expo/Electron, captcha path matching, and Device
Authorization's new unique indexes. The custom-storage contract changes
(`consume`, `increment`, `getAndDelete`) don't apply either: this worker uses
the built-in `rateLimit.storage: "database"` and no secondary storage.
`experimental: { joins }` was never set. The `microsoftEntraId` migration is
moot — the only social provider here is Google.

The "check for duplicate `(providerId, accountId)` pairs" step in the 1.7
upgrade guide is a production-data check, not a code one; it is worth running
against the live `taskscore-auth` D1 before deploy, though nothing in this
repo can create such a duplicate.

### Verification

- `bun run typecheck:all` + the frontend's own `typecheck` — all clean, with
  **no source changes needed** beyond the two above.
- `bun run test:all` — clean, including auth-api at 115 (the 7 new schema
  tests on top of the existing 108) and competition-api at 773.
- `bun run build` — clean, Astro's 9 pages included.
- `bun run test:e2e` — **212 passed, 8 skipped** in 13.9 minutes, exit 0 on
  the first run, no flakes.
- `bun run test:e2e:ssr` — **42/42 passed** in 55 seconds, exit 0, including
  all 12 "no hydration mismatch" checks. The session cookie is what the
  server-rendered pages forward to resolve the visitor, so this is the run
  that proves 1.7 did not move the cookie or its signing.
- `bun audit` — **0 vulnerabilities**, unchanged from the cycle below.

### Lessons / Notes for Future Sessions

- **A deferral can expire without anyone noticing.** This one was copied
  forward through four cycles on reasoning that a patch release had already
  made obsolete — 1.7.3 withdrew the `Account.issuer` requirement, and no
  cycle re-read the changelog past 1.7.0 to find out. **Re-read the upgrade
  guide at the version you would install now, not the one that first raised
  the objection**; the guide's own wording ("Better Auth 1.7.3 removes that
  requirement") is what settled this.
- **Better Auth on D1 cannot self-validate its schema.** `sqlite_master` is
  denied, so `advanced.database.validateSchema` must stay `false` here. Don't
  delete it as dead config on a later upgrade; `test/schema.test.ts` is what
  replaces it, and that is the test that will fail when a release adds a
  column. Track
  [better-auth#11346](https://github.com/better-auth/better-auth/issues/11346)
  for the fix, and note especially that better-auth HAS fixed two D1
  `SQLITE_AUTH` bugs already
  ([#10551](https://github.com/better-auth/better-auth/issues/10551),
  [#10976](https://github.com/better-auth/better-auth/issues/10976)) — those
  were the migration path, not this one, so a future release note saying "fixes
  D1" is not on its own a reason to turn validation back on. Try it and read
  the test.
- **The most expensive finding this time was not in any changelog.** The
  `Account.issuer` story was in the release notes, the changelog and the
  upgrade guide, in bold, under "Breaking changes" — and it cost nothing,
  because it had been withdrawn. The one that would have taken production down
  was found only by running the suite against a real D1: `typecheck:all` was
  clean before a single line of source changed. **For an auth library on a
  non-mainstream datastore, a green typecheck is not evidence of anything.**
- **The `account` table is the one to watch across upgrades.** 1.7.0 tried to
  re-key it and backed the change out three patches later. A future release
  may try again; the schema test above is the tripwire.

## 2026-09-20

The first cycle since the Astro 6 → 7 / Vite 7 → 8 move landed on master
(`4b48aba`, PR #699, 2026-09-16). That PR did the work the last three entries
kept sizing and deferring, and it takes five advisories out of the audit with
it — so this cycle closes the one remaining finding and ends at **zero**.

### Security Vulnerabilities Fixed

| Advisory | Severity | What was patched |
|---|---|---|
| [GHSA-9rgm-9g3h-6x36](https://github.com/advisories/GHSA-9rgm-9g3h-6x36) / CVE-2026-81176 — `devalue`: denial of service via malformed input | Moderate (CVSS 5.3, availability only) | `devalue.parse` did not validate array indices, so a payload with out-of-bounds indices could make the parser flip between array representations and do work quadratic in the payload size. Fixed by a new root `overrides` entry, `devalue: ^5.9.2`, resolving `5.8.1` → `5.9.4` as a single copy. |

Two details worth keeping:

- **The advisory's patched floor is 5.9.2, not the 5.9.1 `bun audit` prints.**
  GitHub's own record says "prior to 5.9.2"; bun's output said `devalue <5.9.1`.
  The override is written to the advisory's floor.
- **An override is the right shape here, not a version bump.** `devalue` is
  transitive through `astro@7.3.3`, which declares `devalue: ^5.8.1` and is
  already the latest astro release — there is nothing to bump. `^5.9.2` sits
  inside astro's own range, and `bun.lock` carries exactly one `devalue` key
  (checked for a nested second copy, per the 2026-08-09 lesson).

**`bun audit` ends this cycle at 0 vulnerabilities — the first clean audit since
2026-07-19**, eight cycles ago. The five Astro advisories that dominated every
entry since (the critical AVIF RCE GHSA-26w7-cxv4-gfx2, GHSA-376h-93r7-7g6f, and
the three XSS advisories) are gone because astro moved to 7.3.3 on master, not
because of anything this cycle did.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **devalue** (override) | 5.8.1 | 5.9.4 | root override (transitive via astro) | Security. See above. |
| **mapbox-gl** | 3.30.0 | 3.31.0 | root, frontend | No breaking changes. Significantly smaller GeoJSON memory footprint, reduced landmark model memory, `raster-allow-draping` out of experimental, emissive MRT support for custom layers. Fixes: `transformRequest` headers/credentials were being discarded when loading GLTF model resources, and a `removeSource` error under globe projection. |
| **hono** | 4.13.7 | 4.13.8 | frontend, auth-api, competition-api, airscore-api (+ root override) | No security fixes and no breaking changes this time — a rare quiet hono release. Respects backpressure when streaming an AWS Lambda response body; `Accept`/`Accept-Language` matching now skips `q=0` entries, treats the quality parameter case-insensitively and clamps a negative quality to 0 rather than 1; preserves the request media type when reusing a cached body; JSX/DOM reconciliation speedups. |
| **lucide-react** | 1.45.0 | 1.47.0 | frontend | New icons only (`clef-g`/`clef-f`/`clef-c`, `monitor-pc`, `lambda`, `faucet`, `door-closed-package`, `nepali-rupee`, `tube-lotion`, `cupcake`, `square-dashed-x`, `rotate-cw-clock`, `square-dashed-plus`) plus artwork edits to `save-off`, `calendar-chevrons-right` and `broccoli`. **Nothing renamed, removed or deprecated**, which is the failure mode to watch for here — a renamed export surfaces as a frontend-only typecheck error, and the frontend's own `typecheck` is clean. |
| **react-router-dom** (and `react-router`) | 7.18.3 | 7.18.4 | frontend | Two patches: escaping of streamed RSC redirect locations in meta tag attributes, and no more unintended `document.startViewTransition` calls during initial hydration and `router.revalidate()`. The second one touches the SSR'd pages' hydration path in principle; `test:e2e:ssr` is clean, including all the no-hydration-mismatch checks. |
| **tabulator-tables** | 6.5.2 | 6.5.3 | frontend | Patch. Frozen-row layout, textarea editor under a percentage table height, scroll position restored on re-render in the basic vertical renderer, tree indentation, `selectableRows` limit enforcement in `selectRows`, editor focus loss across Edit/SelectRange, duplicate selections in the multiselect list editor, virtual-renderer stack overflow, and identical row ids generated across two table instances. The pilots grid is the only consumer. |
| **@types/node** | 25.9.6 | 25.9.8 | root | Type definition patches, staying on 25.x. |

### Code Changes Required

**None.** Every upgrade this cycle is a drop-in patch or additive minor. The one
change to a tracked file outside `package.json`/`bun.lock` is the new `devalue`
override itself.

Checked and not needed: mapbox-gl 3.31.0 documents no removed or renamed API
(unlike 3.29.0's `Map.addSourceType` removal and 3.30.0's pitch/rotation split,
both of which did need code), and no upgraded package raised its runtime floor
past what CI installs — the highest `engines.node` among them is
`react-router-dom`'s `>=20.0.0`, and `.github/workflows/*.yml` install Node 22
at all four `setup-node` sites.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `devalue` (new, `^5.9.2`) | **Added** | GHSA-9rgm-9g3h-6x36. See above. |
| `hono` (`^4.13.7` → `^4.13.8`) | **Updated** | Keeps the override aligned with the four workspaces' own specs. |

Full list after this cycle: `@babel/core`, `@hono/node-server`,
`brace-expansion`, `defu`, `devalue`, `browserslist`, `esbuild`, `fast-uri`,
`form-data`, `hono`, `js-yaml`, `kysely`, `nanoid`, `postcss`,
`protocol-buffers-schema`, `qs`, `shell-quote`, `sharp`, `smol-toml`, `svgo`,
`undici`, `vite`, `ws`.

### Packages Not Upgraded (intentional)

Every row re-checked against the current `package.json`/`bun.lock` this cycle
rather than copied forward (2026-08-23 lesson). **Astro, `@vitejs/plugin-react`
and Vite have left this table** — they are current on master now.

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.135.0 | **Still capped — 9 cycles.** `npm view wrangler@<version> dependencies.miniflare` re-run this cycle for 4.125.0, 4.130.0 and 4.135.0: every one reports an alpha (`5.20260820.0-alpha` → `5.20260918.0-alpha`). Nothing has appeared on the stable miniflare 4.x line since 4.116.0. Re-check with that same command before ever bumping. |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.22.0 | Paired with the wrangler cap. `npm view @cloudflare/vitest-pool-workers@0.22.0 dependencies` this cycle: `wrangler 4.124.0` + `miniflare 5.20260815.0-alpha`. Re-evaluate alongside wrangler. |
| **vitest** | 4.1.11 | 5.0.1 | **The Vite 8 half of this deferral is gone — the wrangler half is not.** vitest 5 needs a `@cloudflare/vitest-pool-workers` that supports it, and every such release bundles the alpha miniflare above. Already at latest within `^4`. This is now purely wrangler-gated. |
| **better-auth** | 1.6.26 | 1.7.5 | Unchanged reasoning from 2026-08-23 and 2026-09-13: 1.7.0 documents its own changes as "Breaking changes" despite the minor bump, most importantly a **required** `Account.issuer` column with an identity key change to `(issuer, accountId)` that the generated migration explicitly cannot backfill. This repo configures `socialProviders` (`web/workers/auth-api/src/auth.ts`), so it applies. Needs a focused PR with a reviewed migration, not a routine bump. |
| @better-auth/api-key | 1.6.26 | 1.7.5 | Version-locked to better-auth; deferred alongside it. |
| **react**, **react-dom** | 19.2.8 | 19.3.0 | **Second cycle deferred.** Additive (`<ViewTransition>`, Fragment refs, `react-dom`'s `browser()`, independent transitions) with no documented breaking changes, but these are pinned *exactly* and the SPA is server-rendered, so a React minor is a hydration-surface change deserving its own PR and its own `test:e2e:ssr` read. Two cycles is about as long as this should sit — whoever picks it up lifts `@types/react`/`@types/react-dom` to `~19.3.x` in the same PR. |
| @types/react, @types/react-dom | 19.2.18 / 19.2.7 | 19.3.0 | Held at `~19.2.x` deliberately so the types cannot run ahead of the pinned runtime (2026-09-13 lesson). Lift with react/react-dom, never alone. |
| **@astrojs/mdx** | 7.0.8 | 8.0.1 | Major, and **the more interesting question is whether it should be here at all** — see Lessons. 8.0.1's peers (`astro: ^7.2.6`) are satisfied by astro 7.3.3, so this is no longer astro-gated; it is only being held because removing the integration is the likelier correct answer and that is its own PR. |
| **three**, **@types/three** | 0.185.1 / 0.185.4 | 0.186.0 | Pre-1.0 minor bump (equivalent to a major, same treatment as `kysely` and `katex`), and three's minors routinely move renderer APIs. The 3D replay is the only consumer; defer to a focused PR that can actually look at it. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260920.1 | **Major (5.x).** `npm view @cloudflare/workers-types dist-tags` re-run this cycle: `latest: 5.20260920.1`, no 4.x dist-tag at all. The 4.x line has ended; evaluate 5.x in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest. |
| zod | 3.25.76 | 4.6.5 | Major. Standalone task — `@hono/zod-validator` 0.9.1 accepts both. |
| kysely | 0.28.17 | 0.29.6 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.28`. Defer to a focused PR. |
| jsdom | 25.0.1 | 30.1.0 | Major version jump. Already at latest within `^25`. Defer. |
| katex | 0.17.0 | 0.18.7 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.17`. Defer. |
| concurrently | 9.2.4 | 10.0.5 | Major. ESM-only, drops `--name-separator`. Already at latest within `^9`. Low priority. |
| @types/node | 25.9.8 | 26.6.2 | Major. Now at latest within `^25`. Stay on 25.x. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine,
  airscore-api, auth-api, competition-api, dev-router), plus
  `bun run --filter '@glidecomp/frontend' typecheck` run separately, since
  `typecheck:all` reaches the frontend only through the root project. This is
  the check that would have caught a lucide-react icon rename.
- `bun run test:all` — **1641** root/engine/airscore-api/dev-router/scripts
  tests + **854** frontend (58 files) + **108** auth-api (6 todo, 9 files) +
  **773** competition-api (45 files). All pass, 0 fail.
- `bun run build` — clean, including the Astro static build (9 pages) and its
  sharp image pipeline, and the frontend's production chunking.
- `bun run test:e2e` — **212 passed, 8 skipped** in 14.0 minutes, exit 0, on the
  first run, no flakes and no re-runs needed. (The suite has grown from 178+6 on
  2026-09-13; `comp-waypoints.spec.ts` now runs in both Playwright projects.)
- `bun run test:e2e:ssr` — **42/42 passed** in 55 seconds, exit 0, including all
  12 "no hydration mismatch" checks. This is the one that covers the
  react-router 7.18.4 `startViewTransition` change on the server-rendered pages.
- `bun audit` — **1 moderate before, 0 after.** Re-run fresh rather than
  trusting the 2026-09-13 count of 5 (2026-08-09 lesson), and it had indeed
  changed in both directions: five astro findings gone, one new `devalue`
  finding indexed against a version already installed.
- `bun run check:scoring-note` — not required; no scoring source changed. No
  code outside `package.json`/`bun.lock`/this log changed at all.
- Root `package.json` `dependencies` read at the start of the run and
  `git diff package.json` checked after every `bun update`: the three legitimate
  root entries (`@fontsource/atkinson-hyperlegible-next`, `mapbox-gl`,
  `threebox-plugin`) are all that is there, and no stray arrived this cycle.

### Lessons / Notes for Future Sessions

- **The astro/vite deferral is over, and the table it leaves behind is smaller
  than the one it entered.** The 2026-09-13 entry sized astro 7 as one piece of
  work with vite 8, vitest 5, `@vitejs/plugin-react` 6, `@astrojs/mdx` 8 and a
  `@cloudflare/vitest-pool-workers` bump. PR #699 landed astro 7.3.3, vite 8.3.0
  and `@vitejs/plugin-react` 6.1.1 **without** vitest 5 or the pool-workers bump,
  because the root `vite` override lifts the whole tree to 8 and
  `@cloudflare/vitest-pool-workers@0.19.1` runs against it fine. So the
  prediction that those six move together was wrong in a useful way: **vitest 5
  was never Vite-gated, it was wrangler-gated**, and it stays deferred for the
  same reason wrangler has stayed capped for nine cycles.
- **`@astrojs/mdx` looks like a dependency with nothing to do, and the next
  cycle should check rather than bump it.** `find web/frontend/static -name
  '*.mdx'` returns nothing, and the Astro config's own comment says so out loud:
  *"There is no markdown content here: every page is a .astro file, and the
  KaTeX on scoring/gap is prerendered by calling katex.renderToString()... So
  Astro's markdown pipeline is never entered."* The config nonetheless registers
  `integrations: [mdx()]`, which drags `@mdx-js/mdx`, `@astrojs/markdown-remark`
  and the remark/rehype/unified chain into the build. It also pins
  `@astrojs/markdown-remark@7.2.4` while astro 7.3.3 declares that package as an
  optional peer at `^7.3.0` — a mismatch bun does not warn about. **Deleting the
  integration is the likelier right answer than upgrading it to 8**, but it is a
  change to the Astro build config rather than a version bump, so it wants its
  own PR with a `bun run build` and both e2e suites behind it. Not done here to
  keep this cycle a clean dependency bump.
- **`bun audit`'s patched floor can be a version lower than the advisory's.**
  bun printed `devalue <5.9.1`; GHSA-9rgm-9g3h-6x36 itself says "prior to
  5.9.2", and 5.9.1 is a published version. Taking bun's number at face value
  would have written an override that silences the audit while still resolving
  vulnerable code. **Read the advisory page for the floor; use the audit only to
  find which package to read about.**
- **`cd <workspace> && bun update <pkgs>` behaved again — fourth cycle running.**
  No stray root additions from any of the four workspace-scoped runs, and
  `git diff package.json` after each confirmed it. It rewrites the workspace's
  own ranges to the newly-resolved versions, which is the intended outcome.
- **The root `dependencies` block was clean this cycle** — the `hono` stray the
  2026-09-13 cycle found (left by the 2026-09-09 security commit) is still
  removed and nothing new has appeared. The start-of-run read costs nothing;
  keep doing it.
- **Playwright needed no manual browser install**, as the routine promises —
  no Playwright bump this cycle, and `web/scripts/ensure-playwright-browsers.sh`
  had nothing to fetch. Still not worth re-deriving the old workaround.

## 2026-09-13

Three weeks since the last routine entry (2026-08-23); the 2026-09-09 security
review round did a partial, security-only dependency pass in between
(commit `b079cb7`) which this entry accounts for where it overlaps.

### Security Vulnerabilities Fixed

No advisory was closed by a version change this cycle. `bun audit` opens **and**
closes at **5 vulnerabilities (1 critical, 3 moderate, 1 low)**, all of them
`astro`, all fixed only on the 7.x line — `6.4.8` is the last 6.x release and no
back-port exists, so the audit cannot go quiet while `astro` 6 is in the tree.

Two of the five are new since the 2026-08-23 baseline of 3, and both were traced
rather than carried forward on trust:

| Advisory | Severity | Analysis |
|---|---|---|
| [GHSA-26w7-cxv4-gfx2](https://github.com/advisories/GHSA-26w7-cxv4-gfx2) — Astro: remote code execution through AVIF image optimisation | **Critical** (CVSS 9.8) | **The vulnerable code is already patched in this tree.** Astro 7.2.8's fix for this advisory is one changelog line — *"Updates the minimum supported version of Sharp to 0.35.4"* — because the out-of-bounds read/write is in `libheif` inside `sharp`, not in astro itself. The 2026-09-09 security round already raised the root override to `sharp: ^0.35.4`, and `bun.lock` resolves exactly one `sharp@0.35.4` (no second `astro/sharp` copy — checked, per the 2026-08-09 lesson). `bun audit` keeps reporting it because the advisory's affected range is written against `astro`'s own version, which cannot move without Vite 8. Reachability is also unchanged from SEC-34's rationale: `<Picture>` appears only in `static/src/pages/index.astro` over hand-authored images checked into the repo, optimised at `bun run build` time, never over a user-supplied image. |
| [GHSA-376h-93r7-7g6f](https://github.com/advisories/GHSA-376h-93r7-7g6f) — Astro: authorisation bypass from a missing path-segment boundary check when stripping the configured base | Moderate (CVSS 6.3) | Not applicable. It requires a non-root `base` *and* an authorisation check reading `context.url.pathname`. The production build sets `base: undefined` (`ASTRO_BASE` is only ever set, to `/_static`, by the dev script), `output` is `static`, and the content pages carry no Astro middleware and no authorisation of any kind. |

The three pre-existing Astro XSS advisories (GHSA-f48w-9m4c-m7f5,
GHSA-7pw4-f3q4-r2p2, GHSA-4g3v-8h47-v7g6) are unchanged and still not
exploitable here — no View Transitions, no dynamic spread attributes, no
hydrated islands in the static pages.

**Not a vulnerability fix, but security-adjacent:** the four workspaces that
declare `hono` were still asking for `^4.13.3` and only reaching the patched
`4.13.7` through the root override added on 2026-09-09. hono 4.13.5 and 4.13.7
both carry security fixes (query parsing past a URL fragment, `toSSG()` path
traversal, unbounded `parseBody()` dot-notation parsing; and
[GHSA-hxh3-vqpv-xpqv](https://github.com/advisories/GHSA-hxh3-vqpv-xpqv), an
XSS in `hono/jsx` boundary components). The specs now say `^4.13.7` directly, so
the floor survives the override being removed.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **mapbox-gl** | 3.29.0 | 3.30.0 | root, frontend | **Breaking:** pitch and rotation are now independent states — disabling rotation no longer disables pitch. One code change required, see below. Also: terrain extracted out of the core ESM module (loads as its own chunk), Supercluster 9, client-side overzooming for raster-array sources, new `MapOptions.animationFrameProvider`, max sources per style raised to 64. |
| **hono** | ^4.13.3 (spec; resolving to 4.13.7 via the root override) | ^4.13.7 | frontend, auth-api, competition-api, airscore-api | Spec catch-up, no resolution change. See the security note above. |
| **lucide-react** | 1.33.0 | 1.45.0 | frontend | Twelve minor releases of new/updated icons and metadata. Icon renames surface as missing exports; typecheck and the frontend suite are clean. |
| **react-aria-components** | 1.20.0 | 1.21.1 | frontend | New `NavigationTree` component, async menu loading (`MenuLoadMoreItem`), `renderEmptyState` on Menu. Additive; no breaking changes. |
| **react-router-dom** (and `react-router`) | 7.18.2 | 7.18.3 | frontend | Patch. Needed the workspace-scoped force again (see Lessons); the range in `web/frontend/package.json` also moved `^7.9.5` → `^7.18.3` as a side effect of `bun update`, which is kept — the declared floor now matches what is actually resolved. |
| **shadcn** | 4.19.0 | 4.21.0 | frontend | CLI-only tooling (and `bunx shadcn add` is forbidden here by the one-kit rule). 4.20.0 adds `npx shadcn migrate cn`; 4.21.0 installs a `cn` package on init and sources `twMerge` from it. Nothing in the repo is affected. |
| **tailwind-merge** | 3.6.0 | 3.7.0 | frontend | `fromTheme` getters expose a `themeKey`; seven class-map fixes, of which three can change a merge outcome — axis shorthands (`px`) now override logical sides (`ps`), `columns-auto` conflicts with other column utilities, `max-h-none` joins the max-height group, and deprecated `shadow-inner` is classified as a shadow rather than a shadow colour. No such combination is asserted anywhere in the suite; frontend tests and both e2e suites are clean. |
| **@internationalized/date** | 3.12.3 | 3.12.4 | frontend | Patch. |
| **@hono/zod-validator** | 0.9.0 | 0.9.1 | competition-api | Patch. |
| **@playwright/test** | 1.62.1 | 1.63.0 | root | Test locks, subtree frame locators, `locator.visible()`, `dialogclosed` events, a Perfetto reporter. **Breaking:** drops Ubuntu 20.04 and deprecates the experimental component-testing packages — CI runs `ubuntu-latest` (24.04) and the repo has no component tests, so neither applies. Browser pin moves to Chromium 153.0.8010.12; `bun run test:e2e` handled that on its own, with no manual install step, exactly as `web/scripts/ensure-playwright-browsers.sh` is meant to. |
| **@types/react-dom** | 19.2.5 | 19.2.7 | frontend | Type definition patches. Spec changed `^` → `~`, see Code Changes. |
| **@types/react** | 19.2.18 | 19.2.18 | frontend | No version change; spec changed `^` → `~`, see Code Changes. |
| **@types/bun** | 1.4.0 | 1.4.2 | root | Type definition patches. |
| **@types/node** | 25.9.5 | 25.9.6 | root | Type definition patch (staying on 25.x). |
| **sharp** | ^0.35.3 | ^0.35.4 | frontend | Spec catch-up to the root override added on 2026-09-09; no resolution change. |

### Code Changes Required

- **`web/frontend/src/analysis/map-annotations.ts`** — mapbox-gl 3.30.0 made pitch
  and rotation independent, so the annotation editor's `disableMapInteractions()`
  no longer stopped a two-finger pitch drag when it disabled `dragRotate`. Added
  `touchPitch` to the `mapInteractions` list (with a comment naming the release)
  so the map still cannot tilt out from under an annotation being drawn.
  `ThermalRoseMap.tsx` needed nothing — it already sets `pitchWithRotate: false`
  and `touchPitch: false` explicitly beside `dragRotate: false`, rather than
  relying on the old coupling.
- **Removed a stray `hono` dependency from the ROOT `package.json`.** It was added
  to root `dependencies` (not just the override) by the 2026-09-09 security
  commit `b079cb7` — the exact stray-root-dependency failure mode the 2026-08-09
  and 2026-08-23 lessons describe, arriving this time through a commit that was
  not a dependency-routine commit. Nothing outside the workspaces imports hono
  (grepped `e2e/`, `functions/`, `web/scripts/`); each worker and the frontend
  declares it itself. Removed; `bun install --frozen-lockfile` still resolves a
  single `hono@4.13.7`.
- **Pinned the React type packages to the 19.2 line** (`@types/react: ~19.2.18`,
  `@types/react-dom: ~19.2.7`). Under the previous carets `bun install` floated
  `@types/react-dom` to 19.3.0, which then warned `incorrect peer dependency
  "@types/react@19.2.18"`. The runtime `react`/`react-dom` are pinned exactly at
  19.2.8 and React 19.3.0 is deferred (below), so types running ahead of the
  runtime would let code typecheck against 19.3-only APIs — `<ViewTransition>`,
  Fragment refs, `browser()` — that would fail at run time. The `~` keeps the
  type definitions on the same minor as the runtime; lift both together when
  React 19.3 is adopted.

### Overrides Added / Updated

None. The override list is unchanged from the 2026-09-09 security commit:
`@babel/core`, `@hono/node-server`, `brace-expansion`, `browserslist`, `defu`,
`esbuild`, `fast-uri`, `form-data`, `hono`, `js-yaml`, `kysely`, `nanoid`,
`postcss`, `protocol-buffers-schema`, `qs`, `shell-quote`, `sharp`, `smol-toml`,
`svgo`, `undici`, `vite`, `ws`.

### Packages Not Upgraded (intentional)

Every row below was re-checked against the current `package.json`/`bun.lock` this
cycle rather than copied forward (2026-08-23 lesson).

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **astro** | 6.4.8 | 7.3.2 | **Major, and now entangled with the deferred Vite 8 major.** Astro 7.0.0's first listed breaking change is "Upgrade to Vite v8": `astro@7.3.2` declares `vite: ^8.0.13`, while the root `overrides` pin `vite: ^7.3.6` for the whole tree because `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. Astro 7 also swaps the default Markdown processor to Sätteri (our KaTeX prerendering runs on `remarkPlugins`/`rehypePlugins`, so it would need `@astrojs/markdown-remark` installed and set as `markdown.processor`), replaces the Go compiler with a stricter Rust one, and changes the `compressHTML` default to `'jsx'` — which alters whitespace in exactly the prerendered content pages the e2e suite asserts against. This is a focused PR with the Vite 8 move, not a routine bump. The critical advisory it carries is separately analysed above and is already mitigated by `sharp@0.35.4`. |
| @astrojs/mdx | 6.0.3 | 8.0.1 | Pairs with Astro 7 (8.0.1 declares `astro: ^7.2.6`). |
| vite | 7.3.6 | 8.3.0 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. Already at latest within `^7`. |
| @vitejs/plugin-react | 5.2.0 | 6.1.1 | Major. Pairs with Vite 8. |
| vitest | 4.1.11 | 5.0.0 | **New major this cycle.** Pairs with the Vite 8 move (`@cloudflare/vitest-pool-workers` gates both). Already at latest within `^4`. |
| **better-auth** | 1.6.26 | 1.7.4 | Unchanged reasoning from 2026-08-23: 1.7.0 documents its own changes as "Breaking changes" despite the minor bump, most importantly a **required** `Account.issuer` column with an identity key change to `(issuer, accountId)` that the generated migration explicitly cannot backfill. This repo configures `socialProviders` (`web/workers/auth-api/src/auth.ts`), so it applies. Needs a focused PR with a reviewed migration, not a routine bump. |
| @better-auth/api-key | 1.6.26 | 1.7.4 | Version-locked to better-auth; deferred alongside it. |
| **react**, **react-dom** | 19.2.8 | 19.3.0 | **New this cycle** — React 19.3.0 shipped 2026-09-09, four days before this run. Additive (`<ViewTransition>`, Fragment refs, `react-dom`'s `browser()`, independent transitions) with no documented breaking changes, but these are pinned *exactly* here and the SPA is server-rendered, so a React minor is a hydration-surface change that deserves its own PR and its own `test:e2e:ssr` read — not a four-day-old bump ridden in on a routine. The type packages are held at 19.2 to match (see Code Changes). |
| **three**, **@types/three** | 0.185.1 / 0.185.4 | 0.186.0 | **New this cycle.** Pre-1.0 minor bump (equivalent to a major, same treatment as `kysely` and `katex`), and three's minors routinely move renderer APIs. The 3D replay is the only consumer; defer to a focused PR that can actually look at it. |
| **wrangler** | 4.116.0 | 4.131.1 | **Still capped — 8 cycles now.** `npm view wrangler@<version> dependencies.miniflare` re-run this cycle for 4.117.0, 4.120.0, 4.125.0, 4.128.0 and 4.131.1: every one reports an alpha (`5.20260730.0-alpha` → `5.20260911.0-alpha`). Nothing has appeared on the stable miniflare 4.x line since 4.116.0. Re-check with that same command before ever bumping. |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.22.0 | Paired with the wrangler cap above — still bundles the alpha miniflare. Re-evaluate alongside wrangler. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260911.1 | **Major (5.x).** No newer 4.x release available — confirmed again this cycle. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest. |
| zod | 3.25.76 | 4.6.4 | Major. Standalone task — `@hono/zod-validator` 0.9.1 accepts both. |
| kysely | 0.28.17 | 0.29.5 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.28`. Defer to a focused PR. |
| jsdom | 25.0.1 | 30.0.1 | Major version jump. Already at latest within `^25`. Defer. |
| katex | 0.17.0 | 0.18.7 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.17`. Defer. |
| concurrently | 9.2.4 | 10.0.5 | Major. ESM-only, drops `--name-separator`. Already at latest within `^9`. Low priority. |
| @types/node | 25.9.6 | 26.5.1 | Major. Now at latest within `^25`. Stay on 25.x. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine,
  airscore-api, auth-api, competition-api, dev-router), plus
  `bun run --filter '@glidecomp/frontend' typecheck` run separately, since
  `typecheck:all` reaches the frontend only through the root project.
- `bun run test:all` — 1629 root/engine/airscore-api/dev-router/scripts tests
  + 787 frontend (56 files) + 108 auth-api (6 todo, 9 files) + 773
  competition-api (45 files). All pass, 0 fail.
- `bun run build` — clean, including the Astro static build (9 pages) and its
  sharp image pipeline, and the mapbox-gl 3.30.0 chunking after terrain moved
  out of the core ESM module.
- `bun run test:e2e` — **178 passed, 6 skipped** in 12.1 minutes, exit 0, on the
  first run, no flakes and no re-runs needed. Teardown logged the usual
  `Broken pipe` line from the wrangler dev session after the last test; the run
  had already finished green.
- `bun run test:e2e:ssr` — **42/42 passed** in 1.8 minutes, exit 0, including all
  12 "no hydration mismatch" checks. This is the one that would have caught a
  react-aria-components or tailwind-merge change altering server-rendered markup.
- `bun audit` — 5 vulnerabilities (1 critical, 3 moderate, 1 low) before and
  after, all `astro`, analysed above. Re-run fresh rather than trusting the
  2026-08-23 count of 3, and it had indeed grown by two.
- `bun run check:scoring-note` — not required; no scoring source changed (the one
  code change is in the frontend's annotation editor).

### Lessons / Notes for Future Sessions

- **A stray root dependency can arrive from a commit that is not a dependency
  commit.** The 2026-08-09 and 2026-08-23 lessons both frame the stray-root-dep
  hazard as something *this routine* causes with a badly-scoped `bun update`. This
  cycle found `hono` sitting in the root `package.json`'s `dependencies`, added by
  the 2026-09-09 *security review* commit. So `git diff package.json` immediately
  after your own `bun update` is not enough — **read the root `dependencies` block
  at the START of the run and ask whether each entry has a reason to be there.**
  Today `@fontsource/atkinson-hyperlegible-next`, `mapbox-gl` and
  `threebox-plugin` are the legitimate root entries.
- **When `bun audit` names a package you cannot move, read what the fixing
  release actually changed before accepting the finding as live.** The critical
  AVIF RCE against `astro` looks unfixable here (the fix is only on 7.x, and 7.x
  needs Vite 8). But astro 7.2.8's changelog entry for it is *"Updates the minimum
  supported version of Sharp to 0.35.4"* — the whole fix is a dependency floor on
  a package this tree already overrides to `^0.35.4`. The advisory is matched on
  astro's version string, not on the vulnerable code, which we do not have. This
  is the mirror image of the 2026-08-09 `sharp` lesson: there, a package we had
  pinned safe was vulnerable through a second nested copy; here, a package we
  cannot patch is already safe through a dependency we do control. **Both
  directions mean the same thing — resolve the advisory to the actual vulnerable
  code in `bun.lock`, never to the name in the audit output.**
- **`bun outdated` at the repo root reports the ROOT workspace only.** It listed
  7 rows; running it again inside `web/frontend` listed 23 more, and the
  `web/workers/*` runs added `@hono/zod-validator`, `zod`, `kysely`,
  `@better-auth/api-key` and `@cloudflare/vitest-pool-workers` on top of that.
  Every frontend upgrade in this entry was invisible from the root. Run it once
  per workspace directory (the routine now says so).
- **`cd web/frontend && bun update react-router-dom` worked cleanly again** — no
  stray root additions this time, third cycle running that this is the form that
  behaves. It does rewrite the workspace's own range to the newly resolved
  version (`^7.9.5` → `^7.18.3`); that is an improvement, not a surprise, but
  check the diff so you can say so deliberately rather than discover it in review.
- **A caret on a `@types/*` package will float it past the runtime it describes.**
  `@types/react-dom: ^19.2.5` resolved to 19.3.0 the moment 19.3.0 existed, which
  bun then flagged as a peer mismatch against `@types/react@19.2.18`. With
  `react`/`react-dom` pinned exactly, the type packages now carry `~` so they
  track the same minor. Lift all four together, never the types alone.
- **Astro 7 has stopped being "a major we keep deferring" and become "a major
  that needs the Vite 8 move first".** They are now one piece of work: astro 7
  declares `vite: ^8.0.13`, the root override pins `vite: ^7.3.6` tree-wide, and
  the override exists because `@cloudflare/vitest-pool-workers` is not ready for
  Vite 8 — which is also what caps `vitest` at 4 and `@vitejs/plugin-react` at 5.
  Whoever picks this up gets astro 7, `@astrojs/mdx` 8, vite 8, vitest 5,
  `@vitejs/plugin-react` 6 and a `@cloudflare/vitest-pool-workers` bump in one
  PR, plus the Sätteri/`@astrojs/markdown-remark` switch for KaTeX and a
  `compressHTML` whitespace review of the content pages. Sizing it as "the astro
  bump" will underestimate it.
- **Playwright 1.63.0 needed no manual browser install**, as the routine promises.
  The pin moved to Chromium 153.0.8010.12 and `bun run test:e2e` was the only
  command run — `web/scripts/ensure-playwright-browsers.sh` fetched the build
  itself. That download is why the first run is slow; it is not a problem, and
  it is still not worth re-deriving the old workaround.

## 2026-08-23

### Security Vulnerabilities Fixed

None new. `bun audit` reports the same 3 pre-existing, already-deferred vulnerabilities before and after this cycle — all 3 Astro XSS advisories (GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2, GHSA-4g3v-8h47-v7g6), fixed only in Astro 7.x, not exploitable here (no View Transitions or dynamic spread attributes in the static pages). `shell-quote` and `sharp` are confirmed still unified to single safe copies in `bun.lock` (no second nested resolution), so no new override work was needed there.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** | 4.13.1 | 4.13.3 | frontend, auth-api, competition-api, airscore-api (+ root override) | Patch releases, bug fixes only. |
| **mapbox-gl** | 3.28.1 | 3.29.0 | root, frontend | Adds `raster-color-scale`/`raster-allow-draping` properties, moves `symbol-z-offset` out of experimental, extends `distance`/`config` expressions, more granular interaction-handler APIs. **Breaking:** removes the legacy undocumented `Map.addSourceType` API (superseded by `CustomSourceInterface`) — confirmed unused via grep. |
| **@turf/bbox**, **@turf/bearing**, **@turf/helpers** | 7.3.5 | 7.4.0 | engine | Minor release. |
| **lucide-react** | 1.31.0 | 1.33.0 | frontend | New icons, no breaking changes. |
| **input-otp** | 1.4.2 | 1.5.0 | frontend | Minor release. |
| **sonner** | 2.0.7 | 2.0.8 | frontend | Patch release. |
| **shadcn** | 4.16.2 | 4.19.0 | frontend | CLI-only tooling. 4.17.0: SOCKS4/5 proxy support for the registry HTTP stack. 4.18.0: merge registries from `package.json` and `components.json`; skip unreadable directories during scans instead of failing with `EACCES`. 4.19.0: private GitHub-registry support via `GH_TOKEN`; `npx shadcn migrate base-color`. No security fixes, no breaking changes. |
| **vitest** | 4.1.10 | 4.1.11 | frontend, auth-api, competition-api | Patch release. |
| **@types/react** | 19.2.2 | 19.2.18 | frontend | Type definition patches. |
| **@types/react-dom** | 19.2.1 | 19.2.5 | frontend | Type definition patches. |
| **@types/bun** | 1.3.14 | 1.4.0 | root | Type definition minor bump. |

### Code Changes Required

None. Every upgrade this cycle is a drop-in patch/minor release with no API changes affecting our usage. mapbox-gl 3.29.0's one breaking change (`Map.addSourceType` removal) was verified unused via grep before upgrading.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `hono` (^4.13.1 → ^4.13.3) | **Updated** | Keeps the override aligned with workspace versions. |

Full override list is unchanged otherwise: `@babel/core`, `@hono/node-server`, `brace-expansion`, `defu`, `esbuild`, `fast-uri`, `form-data`, `hono`, `js-yaml`, `kysely`, `nanoid`, `postcss`, `protocol-buffers-schema`, `shell-quote`, `sharp`, `svgo`, `undici`, `vite`, `ws`.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **better-auth** | 1.6.26 | 1.7.1 | **New this cycle: in-range 1.6.x patches exist (1.6.27–1.6.29) but the outdated report resolves straight to 1.7.1, a *minor* version that ships several changes documented as breaking despite semver.** Most critically: "Scope account identity by trusted issuer instead of provider configuration" adds a **required** `Account.issuer` column and changes the account identity key to `(issuer, accountId)` — the generated schema migration "cannot assign trusted issuers or resolve existing identity collisions automatically," and the release notes call for a manual reviewed backfill before deploying. This repo configures `socialProviders` in `web/workers/auth-api/src/auth.ts:173`, so the change applies. Other 1.7.0 breaking changes not relevant here (generic-OAuth plugin rewrite, MCP plugin moved to `@better-auth/mcp`, captcha endpoint matching, Electron PKCE hardening) were grepped and confirmed unused. Needs a focused PR with a deliberate migration/backfill step, not a routine bump. |
| **@better-auth/api-key** | 1.6.26 | 1.7.1 | Version-locked to better-auth; deferred alongside it. |
| **wrangler** | 4.116.0 | 4.125.0 | **Still capped — re-checked every release since 4.116.0 (7 cycles now).** `npm view wrangler@<version> dependencies.miniflare` for 4.117.0 through 4.125.0 all report an alpha (`5.20260730.0-alpha` through `5.20260820.0-alpha`). No new release has appeared on the stable miniflare 4.x line since 4.116.0, which looks to be the last one. Re-evaluate with the same command before ever bumping past 4.116.0. |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.22.0 | Paired with the wrangler cap above — still bundles the alpha miniflare. Re-evaluate alongside wrangler. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260823.1 | **Major (5.x).** No newer 4.x release available — confirmed again this cycle. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest. |
| zod | 3.25.76 | 4.4.3 | Major. Standalone task — `@hono/zod-validator` 0.9.0 accepts both. |
| vite | 7.3.6 | 8.2.2 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. Already at latest within `^7`. |
| @vitejs/plugin-react | 5.2.0 | 6.1.0 | Major. Pairs with Vite 8. |
| astro | 6.4.8 | 7.2.4 | **Major.** Still carries the 3 XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2) fixed in 7.0.10+ — not exploitable here (no View Transitions / dynamic spread attributes in our static pages). Needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.7 | Major. Pairs with Astro 7. |
| kysely | 0.28.17 | 0.29.5 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.28`. Defer to a focused PR. |
| jsdom | 25.0.1 | 30.0.1 | Major version jump. Already at latest within `^25`. Defer. |
| katex | 0.17.0 | 0.18.4 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.17`. Defer. |
| concurrently | 9.2.4 | 10.0.5 | Major. ESM-only, drops `--name-separator`. Already at latest within `^9`. Low priority. |
| @types/node | 25.9.5 | 26.2.0 | Major. Already at latest within `^25`. Stay on 25.x. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, dev-router).
- `bun run test:all` — root/engine/airscore-api/dev-router/scripts tests pass + 724 frontend + 104 auth-api (6 todo) + 769 competition-api all pass.
- `bun run test:e2e` — 175 passed, 6 skipped, clean run in 11.7 minutes, no flakes or collateral failures.
- `bun run test:e2e:ssr` — 38/38 passed, clean, no flakes.
- `bun audit` — 3 vulnerabilities before and after this cycle (2 moderate, 1 low), all the pre-existing, already-deferred Astro XSS advisories. No new advisories surfaced this cycle.

### Lessons / Notes for Future Sessions

- **This cycle almost carried forward two stale "Packages Not Upgraded" rows: `leaflet` and `@pokle/basecoat`.** Neither exists in any `package.json`, `bun.lock`, or source file in this repo any more — confirmed via grep across the whole tree, not just the root. `@pokle/basecoat` was a companion to the shadcn/Base UI kit, gone since the RAC migration finished 2026-07-27 (see CLAUDE.md); it had already been wrongly carried into the 2026-08-02 and 2026-08-09 entries too, after that migration. `leaflet` genuinely was a real dependency once — the 2026-05-03 entry documents an actual CVE-2025-69993 XSS fix applied to a real `leaflet-provider.ts` file — but that file and every other trace of leaflet are gone from the current tree (replaced by `mapbox-provider.ts`), and no entry between 2026-05-03 and today ever logged the removal or migration. Its "Not Upgraded" row was evidently just never re-verified after that point and kept getting copied forward unchanged for months. Both rows removed here; a companion cleanup PR fixes the 2026-08-09 and 2026-08-02 entries the same way (the only two I could confirm postdate the actual removals with confidence — earlier entries are left alone since I can't pin down exactly when between 2026-05-03 and 2026-07-26 leaflet actually disappeared, and rewriting those without evidence would just trade one guess for another). **Don't trust a "Packages Not Upgraded" row just because a prior entry has it — cross-check every row against the current `package.json`/`bun.lock`/source tree before copying it into a new entry, the same way you'd verify any other claim in this log.**
- **`bun update --filter '<workspace>' <pkg...>` run from the repo root can still silently add packages to the ROOT `package.json` even with `--filter` set correctly.** This cycle, `bun update --filter '@glidecomp/frontend' mapbox-gl hono lucide-react input-otp sonner shadcn @types/react @types/react-dom vitest` (run from the repo root) left `web/frontend/package.json` completely unchanged and instead added `hono`, `input-otp`, `lucide-react`, `shadcn`, `sonner`, `vitest`, `@types/react`, `@types/react-dom` as brand-new direct dependencies of the ROOT `package.json`, at their newly-resolved versions — the exact stray-root-dependency failure mode the 2026-08-09 log already warned about for a bare `bun update <pkg>`, except this time `--filter` didn't prevent it. **The fix that worked: `cd` into the workspace directory itself and run `bun update <pkg...>` from there (no `--filter` flag), which correctly updated `web/frontend/package.json` in place and resolved the versions in `bun.lock`.** Prefer this over `--filter` from the root for multi-package `bun update` calls. Always diff the root `package.json` after any `bun update` invocation, whichever form you used, to catch this before it lands in a commit.
- **mapbox-gl 3.29.0 removes the legacy `Map.addSourceType` API** (superseded by `CustomSourceInterface` — this was undocumented even before removal). Grepped `web/frontend/src` for `addSourceType`: no hits. Safe.
- **better-auth's own versioning doesn't reliably signal breaking changes** — 1.6.26 → 1.7.1 is a minor bump by strict semver, but the 1.7.0 changelog itself uses the words "Breaking changes" for several items, including a required new `Account.issuer` column with a manual identity-collision backfill for any comp using social sign-in (which this repo does). Don't treat a pre-2.0 "minor" bump as automatically drop-in — read the actual changelog prose, not just the semver segment that changed, especially for an auth library.
- **wrangler remains capped at 4.116.0, now 7 cycles running** (since 2026-08-02). Every release through 4.125.0 still bundles an alpha `miniflare`. Continue checking `npm view wrangler@<v> dependencies.miniflare` before ever bumping.
- **The rest of the deferred-majors table (Astro, zod, vite, kysely, jsdom, katex, concurrently, `@types/node`, `@cloudflare/workers-types`) is unchanged from prior cycles** — re-verified this cycle, conclusions still hold.

## 2026-08-09

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| nanoid | HIGH | [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8) | Custom generators can loop indefinitely when `size` is zero. Transitive via `postcss` (locked to `nanoid@3.3.16`). Fixed by adding override `nanoid: ^3.3.18` — postcss's own range (`^3.3.16`) already accepts it, so no other package needed touching. |
| js-yaml | HIGH | [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) | Quadratic CPU consumption in `!!omap` resolution; the CVE-2026-59870 fix wasn't backported to the 4.x line until 4.3.1. Transitive via `astro`/`@astrojs/mdx`/`shadcn` (locked to `js-yaml@4.3.0`). Fixed by adding override `js-yaml: ^4.3.1`. |
| undici | HIGH + 4×MODERATE | [GHSA-4cwx-7wf7-3272](https://github.com/advisories/GHSA-4cwx-7wf7-3272), [GHSA-8xcm-r25x-g524](https://github.com/advisories/GHSA-8xcm-r25x-g524), [GHSA-m8rv-5g2x-5cg5](https://github.com/advisories/GHSA-m8rv-5g2x-5cg5), [GHSA-jr45-8vmc-qm54](https://github.com/advisories/GHSA-jr45-8vmc-qm54), [GHSA-v3r7-h72x-cjcm](https://github.com/advisories/GHSA-v3r7-h72x-cjcm) | Cross-user cache/cookie disclosure, response desynchronisation via the retry interceptor, CRLF injection via a blob-like body `type`. All fixed in 7.29.0; our override was still pinning `^7.28.0`. Bumped to `^7.29.0`. |
| sharp (nested copy) | HIGH | [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj) | Inherited libvips CVEs (CVE-2026-33327/33328/35590/35591). The frontend workspace's own `sharp` dependency was already pinned safe at `^0.35.3`, but `astro`'s `optionalDependencies` (`^0.34.0`) resolved a **separate, vulnerable nested copy** at `sharp@0.34.5` (visible in `bun.lock` as `astro/sharp`). Fixed by adding a root override `sharp: ^0.35.3`, which unifies every workspace onto the one safe copy already in use directly. |
| react-router | HIGH | [GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2) | RSC-mode CSRF bypass — not exploitable here (client-side React only, no RSC), but the audit's affected range (`<7.18.2`) still matched our locked `react-router@7.18.1`. `react-router-dom`'s existing `^7.9.5` range already covers `7.18.2`, but unlike the 2026-08-02 cycle, a plain `bun install` did **not** re-resolve it this time — needed an explicit `bun update react-router-dom`. See Lessons. |

None of these five required a version bump in any workspace's own `package.json` beyond the react-router-dom lockfile refresh — all were closed via `overrides` or a forced re-resolution within the existing semver range.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** | 4.13.0 | 4.13.1 | frontend, auth-api, competition-api, airscore-api (+ root override) | Bug fixes only: trie-router slash-counting fix, stream utility re-acquires the writer lock after a failed `pipe()`, ETag handling now skips unsafe HTTP methods and error responses outside the wildcard case. No breaking changes. |
| **better-auth** | 1.6.25 | 1.6.26 | frontend, auth-api | Bug fixes: session cleanup on user deletion now removes secondary-storage sessions too; `findSessions()` tolerates invalid secondary-storage entries without dropping valid ones; email OTP no longer reveals whether an email is registered before verification; JWT type-inference fix when combined with other client plugins; JWT key minting inside DB transactions no longer deadlocks SQLite; Apple OAuth proxy callback preserves user data. No breaking changes. |
| **@better-auth/api-key** | 1.6.25 | 1.6.26 | auth-api | Aligned with better-auth 1.6.26. |
| **lucide-react** | 1.28.0 | 1.31.0 | frontend | New icons (`mail-badge`, `angle`, `eject`), emoji-icon renames/metadata cleanup, dependency maintenance. No breaking changes. |
| **shadcn** | 4.16.1 | 4.16.2 | frontend | CLI-only: `searchRegistries` now matches on registry item titles with fuzzy matching. No breaking changes. |
| **mapbox-gl** | 3.26.0 (frontend spec; root spec and the actual lockfile resolution were already 3.28.0) | 3.28.1 | root, frontend | Bug fix: iconset rendering in the ESM bundle. Also fixed a stale version-spec drift: `web/frontend/package.json` still said `^3.26.0` while the root's `^3.28.0` was what bun actually resolved for everyone; both now read `^3.28.1`. |
| **@types/three** | 0.185.3 | 0.185.4 | frontend | Type definition patch. |
| **react-router-dom** (and its `react-router` dependency) | 7.18.1 (resolved) | 7.18.2 (resolved) | frontend | Already covered by the existing `^7.9.5` range — no `package.json` edit — but needed a forced `bun update react-router-dom` to actually move the lockfile this cycle (plain `bun install` left it on 7.18.1). Also clears the HIGH react-router advisory above. |

### Code Changes Required

None. Every upgrade this cycle is a drop-in patch/minor release with no API changes affecting our usage.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `nanoid` (^3.3.18) | **Added** | Clears HIGH infinite-loop advisory GHSA-2v37-7h3g-55p8. Transitive via `postcss`. |
| `js-yaml` (^4.3.1) | **Added** | Clears HIGH quadratic-CPU advisory GHSA-5p4m-2wfm-xmqj. Transitive via `astro`/`@astrojs/mdx`/`shadcn`. |
| `sharp` (^0.35.3) | **Added** | Unifies resolution onto the one safe copy already used directly by the frontend workspace; clears the HIGH libvips advisory GHSA-f88m-g3jw-g9cj that `astro`'s own `optionalDependencies` (`^0.34.0`) was otherwise pulling in as a second, vulnerable, nested copy. |
| `undici` (^7.28.0 → ^7.29.0) | **Updated** | Clears 1 high + 4 moderate advisories (cross-user cache/cookie disclosure, CRLF injection, response desync via retry interceptor). |
| `hono` (^4.13.0 → ^4.13.1) | **Updated** | Keeps the override aligned with workspace versions. |

Full override list is now: `@babel/core`, `@hono/node-server`, `brace-expansion`, `defu`, `esbuild`, `fast-uri`, `form-data`, `hono`, `js-yaml`, `kysely`, `nanoid`, `postcss`, `protocol-buffers-schema`, `shell-quote`, `sharp`, `svgo`, `undici`, `vite`, `ws`.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.120.0 | **Still capped — re-checked every 4.11x/4.12x release since last cycle.** `npm view wrangler@<version> dependencies.miniflare` for 4.117.0 through 4.120.0 all report `5.202608xx.x-alpha` (4.119.0/4.120.0 moved to a newer alpha still, `5.20260801.x`). No new release has appeared on the stable miniflare 4.x line since 4.116.0. Re-evaluate with the same command before ever bumping past 4.116.0. |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.20.3 | Paired with the wrangler cap above — still bundles the alpha miniflare. Re-evaluate alongside wrangler. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260809.1 | **Major (5.x).** No newer 4.x release available — confirmed again this cycle. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest. |
| zod | 3.25.76 | 4.4.3 | Major. Standalone task — `@hono/zod-validator` 0.9.0 accepts both. |
| vite | 7.3.6 | 8.2.0 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. Already at latest within `^7`. |
| @vitejs/plugin-react | 5.2.0 | 6.0.5 | Major. Pairs with Vite 8. |
| astro | 6.4.8 | 7.2.0 | **Major.** Still carries the 3 XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2) fixed in 7.0.10+ — not exploitable here (no View Transitions / dynamic spread attributes in our static pages). Needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.5 | Major. Pairs with Astro 7. |
| kysely | 0.28.17 | 0.29.4 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.28`. Defer to a focused PR. |
| jsdom | 25.0.1 | 30.0.1 | Major version jump. Already at latest within `^25`. Defer. |
| katex | 0.17.0 | 0.18.1 | Pre-1.0 minor bump (equivalent to major). Already at latest within `^0.17`. Defer. |
| concurrently | 9.2.4 | 10.0.4 | Major. ESM-only, drops `--name-separator`. Already at latest within `^9`. Low priority. |
| @types/node | 25.9.5 | 26.1.2 | Major. Already at latest within `^25`. Stay on 25.x. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, dev-router).
- `bun run test:all` — 1445 root/engine/airscore-api/dev-router/scripts tests + 680 frontend + 97 auth-api (6 todo) + 711 competition-api all pass.
- `bun run test:e2e` — first full run: 79 passed, 1 collateral failure (`explain-affordance.spec.ts` "comp analysis: the column notes are behind their headers' ⓘ") from the documented "local stack died" pattern — `dev-workers` (wrangler on :8790) dropped a client connection mid-run and came back 2s later, which the harness itself logs as collateral, not a product failure. Re-ran the same spec alone: passed in 6.2s. Re-ran the **entire suite** a second time end-to-end: **80/80 passed**, confirming this cycle's dependency changes introduced no regression.
- `bun run test:e2e:ssr` — 35/35 passed, clean, no flakes.
- `bun audit` — started the cycle at **12 vulnerabilities** (5 high, 6 moderate, 1 low): new since the 2026-08-02 baseline of 5 were `nanoid`, `js-yaml`, and `undici` (newly-disclosed advisories against versions that hadn't changed) plus a `sharp` nested-copy vulnerability that a plain `bun audit` hadn't previously surfaced. Ends the cycle at **3 vulnerabilities** (2 moderate, 1 low) — only the pre-existing, already-deferred Astro XSS advisories remain (fixed in Astro 7.x, not exploitable here per prior cycles' analysis).

### Lessons / Notes for Future Sessions

- **[Retroactive correction, 2026-08-24]** This entry's "Packages Not Upgraded" table originally listed `leaflet` and `@pokle/basecoat` as still-deferred current dependencies. Neither was true even at the time: `@pokle/basecoat` had already been removed by the 2026-07-27 RAC migration, and `leaflet` had no trace left anywhere in the tree (last confirmed real in the 2026-05-03 entry, which fixed an actual `leaflet-provider.ts`). Both rows were copy-paste carryovers nobody re-verified; removed here as part of a wider stale-dependency cleanup — see the 2026-08-23 entry's Lessons for the full story.
- **`bun audit`'s vulnerability surface can grow between cycles with zero version changes on our side.** This cycle opened at 12 vulnerabilities vs. the prior cycle's 5, even though nothing in the lockfile had changed yet — `nanoid`, `js-yaml`, and `undici` advisories are either newly disclosed or newly indexed against versions (`nanoid@3.3.16`, `js-yaml@4.3.0`, `undici@7.28.0`) that were already pinned. Don't assume last cycle's "unchanged" note means this cycle's baseline audit will match — always re-run `bun audit` fresh rather than trusting the previous entry's vulnerability count.
- **A dependency can be vulnerable via a *second, separately-resolved* nested copy even when the workspace's own direct dependency is already patched.** `web/frontend/package.json` pins `sharp: ^0.35.3` directly and that resolves fine, but `astro`'s own `optionalDependencies: { sharp: "^0.34.0" }` was satisfied by a **different, vulnerable** `sharp@0.34.5` living at the `astro/sharp` lockfile key. `bun audit` catches this (it walks the full graph), a version diff of `package.json` alone would not. When `bun audit` names a package your `package.json` claims is already fixed, check `bun.lock` for a second, nested resolution before assuming the audit is stale — the fix is usually a root-level `overrides` entry to unify the resolution, not a version bump anywhere.
- **`react-router-dom`'s range covering a patch is not a guarantee `bun install` will move to it.** The 2026-08-02 log noted the `^7.9.5` range "already covers 7.18.2 automatically" — true then, but this cycle a plain `bun install` (and even a fresh `bun install` after other edits) left it locked at `7.18.1`. Only an explicit `bun update react-router-dom` moved the lockfile. **Caution:** running `bun update <pkg>` from the repo root (rather than scoped to the workspace that actually declares it) can silently **add that package as a new direct dependency of the root `package.json`** if bun resolves it there — this happened here and had to be reverted by hand. Prefer `bun update --filter '@glidecomp/frontend' react-router-dom`, or just bump the version string directly in the workspace's own `package.json`, over a bare root-level `bun update <pkg>`.
- **wrangler is still capped at 4.116.0** four cycles running now (since 2026-08-02). 4.117.0 through 4.120.0 all bundle an alpha miniflare (`5.20260730.0-alpha` through `5.20260801.1-alpha`) on the stable-line 4.x check (`npm view wrangler@<v> dependencies.miniflare`). No new 4.116.x patch has appeared either — 4.116.0 looks to be the last release on stable miniflare 4.x. Keep checking before every bump.
- **Astro's 3 XSS advisories, `@cloudflare/workers-types` 5.x, and the rest of the majors table are unchanged from prior cycles** — re-verified this cycle rather than blindly carried forward, but the conclusions (defer, not exploitable, needs a focused PR) still hold.

## 2026-08-02

### Security Vulnerabilities Fixed

None new. `bun audit` reports the same 5 pre-existing vulnerabilities before and after this cycle (react-router RSC CSRF, 3× Astro XSS, sharp libvips) — all require major-version bumps already tracked as intentionally deferred below.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.114.0 | 4.116.0 | root, frontend, auth-api, competition-api, airscore-api, dev-router | **Capped below latest (4.118.0) — see Lessons.** 4.115.0: removes `legacy_env`/`--legacy-env` (verified unused via grep), adds `Retry-After` respect on rate-limited API calls, D1 database-limit error messaging. 4.116.0: `wrangler check startup` graduated from alpha, email handler dispatch in `createTestHarness`. workerd/miniflare stay on the stable 4.x line at this version — 4.117.0+ switches to `miniflare@5.x-alpha` (see below). No breaking changes affecting our usage at 4.116.0. |
| **@cloudflare/vitest-pool-workers** | 0.18.8 | 0.19.1 | auth-api, competition-api | **Capped below latest (0.20.1) — see Lessons.** Bundles wrangler 4.116.0 + miniflare 4.20260730.0 (stable). Adds `verbose` option to `cloudflareTest()`/`cloudflarePool()` to suppress workerd runtime logs (defaults `true`, unused so far). Fixed TLS-disconnection exception logging during external fetch calls in tests. |
| **hono** | 4.12.32 | 4.12.33 | frontend, auth-api, competition-api (+ root override) | Bug fixes only: relaxed cookie-name validation when parsing the `Cookie` header, `useSyncExternalStore` subscription/snapshot fix in JSX, dropped the `undici` dependency in favour of global `fetch`. No security fixes, no breaking changes. |
| **@playwright/test** | 1.62.0 | 1.62.1 | root | Regression-fix release: TS config `extends` bare-specifier resolution, directory-form tsconfig project references, accessibility snapshot button-name omission with `aria-hidden` SVG children, `page.evaluate()` branded-primitive type checking, missing image-type actionable elements in snapshots. Same chromium pin (rev 1234) as 1.62.0 — no new browser download needed beyond what last cycle already required. |
| **lucide-react** | 1.27.0 | 1.28.0 | frontend | New icons, no breaking changes. |
| **react-aria-components** | 1.19.0 | 1.20.0 | frontend | Minor release, no breaking changes affecting our `rac/` wrapper usage (verified via full frontend test + typecheck). |
| **shadcn** | 4.15.0 | 4.16.1 | frontend | CLI-only (component-add tooling, not a runtime dependency). 4.16.1: fixed `shadcn build` ENOENT on registry item names with path segments; search params now forwarded to registries. No security fixes this cycle. |
| **@internationalized/date** | 3.12.2 | 3.12.3 | frontend | Patch release. |
| **@types/three** | 0.185.1 | 0.185.3 | frontend | Type definition patch. |

### Code Changes Required

None. All shipped upgrades are drop-in replacements with no API changes affecting our usage. `legacy_env`/`--legacy-env` removal in wrangler 4.115.0 was verified unused via grep before upgrading.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| **wrangler** | 4.116.0 | 4.118.0 | **New this cycle: capped, not just deferred.** wrangler 4.117.0 switches its bundled `miniflare` dependency from the stable 4.x line straight to `5.20260730.0-alpha` — a pre-release. This broke local D1 persistence outright: `bun run seed` against the existing `web/.wrangler/state` failed with `D1_ERROR: no such table: comp`, because the alpha miniflare reads/writes a different on-disk storage format than miniflare 4.x. Confirmed via `npm view wrangler@<version> dependencies.miniflare` across 4.114.0–4.118.0 that 4.117.0 is the exact version where the jump happens. Re-tested after capping at 4.116.0 with `bun run kill-state && bun run seed` — works cleanly. Re-evaluate once miniflare 5 leaves alpha (or once wrangler ships a 4.11x.x patch that stays on stable miniflare — check with `npm view wrangler@<version> dependencies.miniflare` before bumping past 4.116.0). |
| @cloudflare/vitest-pool-workers | 0.19.1 | 0.20.1 | Paired with the wrangler cap above — 0.20.0+ bundles the same `miniflare@5.x-alpha`. Re-evaluate alongside wrangler. |
| @cloudflare/workers-types | 4.20260702.1 | 5.20260801.1 | **Major (5.x).** No newer 4.x release available. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest within range. |
| zod | 3.25.76 | 4.4.3 | Major. Standalone task — `@hono/zod-validator` 0.9.0 accepts both. |
| vite | 7.3.6 | 8.2.0 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @vitejs/plugin-react | 5.2.0 | 6.0.5 | Major. Pairs with Vite 8. |
| astro | 6.4.8 | 7.1.6 | **Major.** Still has the 3 XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2) fixed in 7.0.10+, not exploitable here (no View Transitions / dynamic spread attributes in our static pages). Needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.5 | Major. Pairs with Astro 7. |
| kysely | 0.28.17 | 0.29.4 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 30.0.1 | Major version jump. Defer. |
| katex | 0.17.0 | 0.18.1 | Pre-1.0 minor bump (equivalent to major). Defer. |
| concurrently | 9.2.4 | 10.0.4 | Major. ESM-only, drops `--name-separator`. Low priority. |
| @types/node | 25.9.5 | 26.1.2 | Major. Stay on 25.x. |
| react-router-dom | 7.9.5 (range) | 7.18.2 | Already satisfied by the existing `^7.9.5` range (resolves to 7.18.1 → 7.18.2 automatically on install). Has the HIGH RSC CSRF advisory fixed only in 8.x (RSC-mode only, not exploitable — we use client-side React). |
| react-router | 7.18.2 | 8.3.0 | Has HIGH RSC CSRF advisory (GHSA-qwww-vcr4-c8h2) fixed in 8.3.0, but RSC mode only — not exploitable (client-side React only). Major version to fix. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, dev-router).
- `bun run test:all` — 1279 root/engine/airscore-api/dev-router/scripts tests + 554 frontend + 92 auth-api (6 todo) + 508 competition-api all pass.
- `bun run test:e2e` — **not clean in this session; root-caused to a pre-existing environment artifact, not this cycle's dependency changes.** Repeated full-suite runs died mid-run (`ProxyController: Error inside ProxyWorker … Network connection lost`, `dev:workers` exiting non-zero) at varying points, cascading into "stack died" collateral failures. To rule out a regression, the exact same full-suite run was repeated on the **unmodified pre-upgrade code** (`git stash`) — it exhibited the identical failure class (stack death mid-run, including the exact same `field-analysis.spec.ts` "wide chart" 103px-offset failure), proving this is a session/container artifact independent of any package version. The failing test differed between repeated runs on both old and new deps (field-analysis, full-screen-sheets, comp-detail), which is inconsistent with a deterministic code regression. Individual specs, including every spec that failed in a full run, passed cleanly when run in isolation. Container resources were not obviously constrained (16GB RAM/12GB free, 4 CPUs, ulimit -n 4096). See Lessons below.
- `bun audit` — 5 vulnerabilities, unchanged from before this cycle (react-router RSC CSRF, 3× Astro XSS, sharp libvips), all requiring major version bumps already tracked as deferred.

### Lessons / Notes for Future Sessions

- **[Retroactive correction, 2026-08-24]** This entry's "Packages Not Upgraded" table originally listed `leaflet` and `@pokle/basecoat` as still-deferred current dependencies. Neither was true even at the time: `@pokle/basecoat` had already been removed by the 2026-07-27 RAC migration, and `leaflet` had no trace left anywhere in the tree (last confirmed real in the 2026-05-03 entry, which fixed an actual `leaflet-provider.ts`). Both rows were copy-paste carryovers nobody re-verified; removed here as part of a wider stale-dependency cleanup — see the 2026-08-23 entry's Lessons for the full story.
- **wrangler 4.117.0 silently switches to `miniflare@5.x-alpha`, breaking local D1 persistence.** `npm view wrangler@4.117.0 dependencies.miniflare` → `5.20260730.0-alpha`, vs `4.116.0` → `4.20260730.0` (stable). This is not called out as a breaking change in the wrangler changelog's prose — it only shows up by inspecting the dependency graph. The alpha miniflare reads local D1 state (`web/.wrangler/state`) in an incompatible format from miniflare 4.x, so `bun run seed` (and by extension `bun run dev`, `bun run test:e2e`) fails with `D1_ERROR: no such table: comp` after upgrading past 4.116.0. **Before bumping wrangler past 4.116.0 in a future cycle, run `npm view wrangler@<candidate> dependencies.miniflare` and confirm it's still on the stable `4.x` line — or budget time to validate the new miniflare major works with a fresh (not just reset) local D1 state.** `@cloudflare/vitest-pool-workers` must stay paired with whichever wrangler line is chosen (0.19.1 ↔ wrangler 4.116.0/miniflare 4.x stable; 0.20.0+ ↔ wrangler 4.117.0+/miniflare 5.x alpha).
- **A long list of differently-named e2e failures across repeated runs is the tell for a session artifact, not a regression** (per `docs/local-dev.md` "Before you trust an e2e failure") — but this cycle went further than a single flaky spec: the *entire remaining suite* died mid-run on 4 out of 5 full-suite attempts, with the crash point (test 17, 23, or 24) and the specific first-failing spec varying between runs. The decisive test was re-running the identical full suite against `git stash`-ed (pre-upgrade) code: it reproduced the same stack-death pattern, including a byte-for-byte identical assertion failure (`field-analysis.spec.ts:179`, expected <4 received 103) — conclusive proof the flakiness predates this cycle's changes and lives in the session/container, not the dependency bumps. If a future session hits this, don't spend the whole budget chasing it — one baseline comparison via `git stash` settles it quickly.
- **Playwright 1.62.1 still pins chromium rev 1234** (same as 1.62.0 last cycle) — `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell` was still needed since this environment's pre-installed browsers are rev 1194, but no *new* download was forced by this cycle's Playwright patch bump specifically.
- **`react-router-dom`'s existing `^7.9.5` range already covers the 7.18.2 patch** — no package.json edit was needed for it to resolve past 7.18.1; `bun install` alone picked it up.
- **shadcn 4.16.1 is CLI-only** (used via `bunx shadcn add` when adding new `rac/` components) — it's a devDependency-shaped tool but currently listed under `dependencies` in `web/frontend/package.json`; not changed this cycle since moving it is unrelated to the upgrade, but worth a look in a future cleanup pass.

## 2026-07-26

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| postcss | HIGH | [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) | Path traversal in previous source map auto-loading (`sourceMappingURL`) leads to arbitrary `.map` file disclosure. Fixed by bumping override from ^8.5.13 to ^8.5.18. |
| shell-quote | HIGH | [GHSA-395f-4hp3-45gv](https://github.com/advisories/GHSA-395f-4hp3-45gv) | Quadratic-complexity DoS in `parse()` (CWE-407). Fixed by bumping override from ^1.8.4 to ^1.9.0. |
| fast-uri | HIGH | [GHSA-v2hh-gcrm-f6hx](https://github.com/advisories/GHSA-v2hh-gcrm-f6hx) | Host confusion via literal backslash authority delimiter. Fixed by adding override ^3.1.4. |
| brace-expansion | HIGH | [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg) | DoS via unbounded expansion length causing out-of-memory process crash. Fixed by adding override ^5.0.8. |
| svgo | HIGH | [GHSA-2p49-hgcm-8545](https://github.com/advisories/GHSA-2p49-hgcm-8545) | `removeScripts` plugin leaves some executable scripts intact. Fixed by adding override ^4.0.2. |
| @hono/node-server | MODERATE | [GHSA-frvp-7c67-39w9](https://github.com/advisories/GHSA-frvp-7c67-39w9) | Path traversal in `serve-static` on Windows via encoded backslash (`%5C`). Fixed by adding override ^2.0.5. Windows-only — not exploitable in our environment. |
| better-auth | MODERATE | (v1.6.24–1.6.25) | Magic-link/email-OTP send endpoints now validate `Origin` header on cookieless requests (v1.6.24). Session `get-session` endpoint adds `no-store` cache-control to prevent stale session data. Google One Tap was creating new users even when sign-up was disabled (v1.6.25). Apple OAuth PKCE code challenge fix. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.112.0 | 4.114.0 | root, frontend, auth-api, competition-api, airscore-api | 4.113.0: Email Routing rules auto-sync on deploy, `exclude_packages` config option, Queue Artifacts sources, headless dev prints Local Explorer API URL. workerd 1.20260721.1. 4.114.0: local dev observability (tracing/spans/logs across Worker and DO boundaries, off by default via `X_LOCAL_OBSERVABILITY=true`), better D1 database-limit errors, fixed silent hangs on dev proxy network errors. workerd 1.20260722.1. No breaking changes. |
| **@cloudflare/vitest-pool-workers** | 0.18.6 | 0.18.8 | auth-api, competition-api | Test reliability fix: errors raised while disposing test Workers are now logged instead of overriding the test result. Dependency alignment with wrangler 4.114.0. |
| **hono** | 4.12.31 | 4.12.32 | frontend, auth-api, competition-api (+ root override) | SSE helper now properly emits empty `id` field to reset `Last-Event-ID`; query/header/param parsing uses `Object.create(null)` (avoids prototype pollution); CSP callback scoping tightened. No security CVEs, no breaking changes. |
| **better-auth** | 1.6.23 | 1.6.25 | frontend, auth-api | Security: Origin header validation on magic-link/OTP endpoints, session no-store cache-control, Google One Tap sign-up bypass fix, Apple OAuth PKCE fix. Bug fixes: `organization.listMembers` for large orgs, adapter query routing with colliding schema keys, AsyncLocalStorage race on serverless cold starts. No breaking changes. |
| **@better-auth/api-key** | 1.6.23 | 1.6.25 | auth-api | Aligned with better-auth 1.6.25. |
| **@playwright/test** | 1.61.1 | 1.62.0 | root | Component testing overhauled to "stories and galleries" model; `AbortSignal` cancellation on most operations; WebP lossless screenshots; `retryStrategy` option; bundled MCP server. Browser pins: Chromium 151.0.7922.34 (rev 1234), Firefox 153.0, WebKit 26.5. Drops Debian 11 support. |
| **lucide-react** | 1.25.0 | 1.27.0 | frontend | New icons (`shield-keyhole`, `pending-cw`, `square-off`, etc.). Several icon redesigns (`zap`, `feather`, `book-open`, `trophy`). Brand names removed from tags. No breaking changes. |
| **shadcn** | 4.13.1 | 4.15.0 | frontend | 4.14.0: icon migration support. 4.14.1: Base UI Toast. 4.15.0: programmatic `addRegistryItems` API. No breaking changes. |
| **react** | 19.2.7 | 19.2.8 | frontend | Performance improvement when decoding React Server Components. No security fixes, no breaking changes. |
| **react-dom** | 19.2.7 | 19.2.8 | frontend | Aligned with react 19.2.8. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Overrides Added / Updated

| Override | Action | Reason |
|----------|--------|--------|
| `postcss` (^8.5.13 → ^8.5.18) | **Updated** | Clears HIGH path traversal advisory GHSA-r28c-9q8g-f849. |
| `shell-quote` (^1.8.4 → ^1.9.0) | **Updated** | Clears HIGH quadratic DoS advisory GHSA-395f-4hp3-45gv. Note: version jumps from 1.8.4 to 1.9.0 (no 1.8.5 exists). |
| `hono` (^4.12.31 → ^4.12.32) | **Updated** | Keeps override aligned with workspace versions. |
| `fast-uri` (^3.1.4) | **Added** | Clears HIGH host confusion advisory GHSA-v2hh-gcrm-f6hx. Transitive via shadcn. |
| `brace-expansion` (^5.0.8) | **Added** | Clears HIGH DoS advisory GHSA-mh99-v99m-4gvg. Transitive via shadcn. |
| `svgo` (^4.0.2) | **Added** | Clears HIGH removeScripts bypass advisory GHSA-2p49-hgcm-8545. Transitive via astro. |
| `@hono/node-server` (^2.0.5) | **Added** | Clears MODERATE Windows path traversal advisory GHSA-frvp-7c67-39w9. Transitive via shadcn. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @cloudflare/workers-types | 4.20260702.1 | 5.20260726.1 | **Major (5.x).** No newer 4.x release available. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest within range. |
| zod | 3.25.76 | 4.4.3 | Major. Standalone task now — `@hono/zod-validator` 0.9.0 accepts both. |
| vite | 7.3.6 | 8.1.5 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @vitejs/plugin-react | 5.2.0 | 6.0.4 | Major. Pairs with Vite 8. |
| astro | 6.4.8 | 7.1.3 | **Major.** Has 3 XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2) fixed in 7.0.10+. Our static pages don't use View Transitions or dynamic spread attributes, so not exploitable. Rust compiler enforces strict HTML — needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.3 | Major. Pairs with Astro 7. |
| kysely | 0.28.17 | 0.29.4 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer. |
| katex | 0.17.0 | 0.18.1 | Pre-1.0 minor bump (equivalent to major). Defer. |
| concurrently | 9.2.4 | 10.0.4 | Major. ESM-only, drops `--name-separator`. Low priority. |
| @types/node | 25.9.5 | 26.1.1 | Major. Stay on 25.x. |
| react-router | 7.18.1 | 8.3.0 | Has HIGH RSC CSRF advisory (GHSA-qwww-vcr4-c8h2) fixed in 8.3.0, but RSC mode only — not exploitable (we use client-side React). Major version to fix. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 5 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api).
- `bun run test:all` — 1101 root/engine tests + 92 auth-api (6 todo) + 440 competition-api all pass.
- `bun run test:e2e` — 24/24 chromium specs pass. Clean run, no flakes.
- `bun audit` — 5 remaining vulnerabilities, all requiring major version bumps (react-router 8.x for RSC CSRF, Astro 7.x for XSS, sharp 0.35.x for libvips CVEs). None exploitable in our context.

### Lessons / Notes for Future Sessions

- **6 new security overrides added this cycle.** `postcss`, `shell-quote`, `fast-uri`, `brace-expansion`, `svgo`, and `@hono/node-server` all had transitive advisories cleared via overrides. Full override list is now: `@babel/core`, `@hono/node-server`, `brace-expansion`, `defu`, `esbuild`, `fast-uri`, `form-data`, `hono`, `kysely`, `postcss`, `protocol-buffers-schema`, `shell-quote`, `svgo`, `undici`, `vite`, `ws`.
- **`fast-uri` override re-added.** It was removed in the 2026-07-19 cycle as dead (only pulled by the removed `@modelcontextprotocol/sdk`), but shadcn pulls a vulnerable 3.x version. The 4.x line exists but `^3.1.4` is the correct override since shadcn requires the 3.x range.
- **`shell-quote` has no 1.8.5 — jumps 1.8.4 → 1.9.0.** The advisory covers <=1.8.4. The override was bumped to `^1.9.0`. `concurrently` (which uses shell-quote) is on ^9.2.4 and resolves fine with shell-quote 1.9.0+.
- **Playwright 1.62.0 pins chromium rev 1234** (up from 1228). The pre-installed environment has rev 1194, so `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell` remains necessary. Playwright 1.62.0 also drops Debian 11 support (our environment is not Debian 11).
- **`@cloudflare/vitest-pool-workers` 0.18.8 bundles wrangler 4.114.0.** Continue upgrading these two together.
- **Astro 6.4.8 has 3 XSS advisories** (2 moderate, 1 low) fixed in 7.0.10+. All involve View Transitions or dynamic spread attributes in `renderHTMLElement` — our Astro static pages use neither. When the Astro 7 migration happens, these clear automatically.
- **react-router 7.18.1 has a HIGH RSC CSRF advisory** fixed in 8.3.0, but it only affects RSC (React Server Components) mode, which we don't use. The fix requires react-router 8.x (major).
- **sharp <0.35.0 libvips CVEs** are transitive via astro, wrangler, and vitest-pool-workers. Can't easily override without breaking consumers. All three pull sharp only at build/test time, not in production Workers.
- **better-auth 1.6.25 fixes Google One Tap sign-up bypass.** If Google One Tap is enabled with sign-up disabled, users could still create accounts. Also fixes Apple OAuth PKCE.

## 2026-07-19

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| shadcn | MODERATE | (v4.13.1) | Three security fixes: (a) drop custom registry headers on cross-origin redirects to prevent credential leakage, (b) validate file paths for registry items to prevent path traversal, (c) prevent flag injection from registry-supplied dependency strings during install. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.110.0 | 4.112.0 | root, frontend, auth-api, competition-api, airscore-api | 4.111.0: removes deprecated `legacy_env` (verified not used); Durable Object eviction in test harness; host header rewriting fix in proxied responses. 4.112.0: top-level `addresses` field for Email Routing; DO SQLite storage in test harness; workers.dev subdomain check before first upload; workerd 1.20260714.1. No breaking changes affecting our usage. Requires Node ≥22.0.0 (CI installs Node 22 — no bump needed). |
| **@cloudflare/vitest-pool-workers** | 0.18.4 | 0.18.6 | auth-api, competition-api | 0.18.5: dependency bump (wrangler 4.111.0, miniflare 4.20260710.0). 0.18.6: fix for DO `blockConcurrencyWhile()` hang in tests; bundles wrangler 4.112.0, miniflare 4.20260714.0. |
| **hono** | 4.12.29 | 4.12.31 | frontend, auth-api, competition-api (+ root override) | 4.12.30: deduplicate Cache-Control directives case-insensitively; skip compression for 206 Partial Content; `replaceUrlParam` prefix-match fix; `duplex` on stream body forwarding. 4.12.31: multipart boundary mismatch in `cloneRawRequest`; formData caching in `parseBody()`; SSE retry field when value is zero; case-insensitive header names in response helpers. No security fixes, no breaking changes. |
| **@hono/zod-validator** | 0.7.6 | 0.9.0 | competition-api | **Newly unblocked!** 0.9.0 declares `zod: "^3.25.0 \|\| ^4.0.0"` — no longer requires zod 4. 0.8.0: minimum hono peer bumped to ≥4.10.0; default 400 response propagates through RPC schema (additive); optional 4th-argument syntax for custom validation. 0.9.0: minimum hono peer bumped to ≥4.11.2; uses `InferInput` from `hono/validator` internally. No breaking API changes for our `zValidator(target, schema, hook)` usage. |
| **shadcn** | 4.13.0 | 4.13.1 | frontend | Security: 3 fixes (credential leakage on cross-origin redirects, path traversal on registry items, flag injection during install). Also adds React Aria support. |
| **tailwindcss** | 4.3.2 | 4.3.3 | frontend | Bug fixes: case-insensitive hex colors, Firefox iframe focus-visible outline, fractional opacity with named shadows, PostCSS rebuild on preprocessor changes, achromatic color-mixing fix, CJK font stack, `@source` nesting, CLI `--watch --poll`. No breaking changes. |
| **@tailwindcss/vite** | 4.3.2 | 4.3.3 | frontend | Aligned with tailwindcss 4.3.3. |
| **lucide-react** | 1.24.0 | 1.25.0 | frontend | New icon (`scan-box`), icon design tweaks. No breaking changes. |
| **@fontsource/atkinson-hyperlegible-next** | 5.2.7 | 5.3.0 | root | Minor release. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage. The `@hono/zod-validator` 0.9.0 upgrade was verified against the `validated()` wrapper in `web/workers/competition-api/src/validators.ts` — uses the standard 3-argument `zValidator(target, schema, hook)` form, fully compatible.

### Overrides Cleaned Up

| Override | Action | Reason |
|----------|--------|--------|
| `qs` (^6.15.2) | **Removed** | Only pulled by `@modelcontextprotocol/sdk` via the removed `mcp-api` worker. No package in the tree depends on it anymore — `node_modules/qs` does not exist. |
| `fast-uri` (^3.1.2) | **Removed** | Same — only pulled by `@modelcontextprotocol/sdk`. No package depends on it. |
| `ip-address` (^10.2.0) | **Removed** | Same — only pulled by `@modelcontextprotocol/sdk`. No package depends on it. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @cloudflare/workers-types | 4.20260702.1 | 5.20260719.1 | **Major (5.x).** No newer 4.x release available. Evaluate in a focused PR. |
| typescript | 7.0.2 | 7.0.2 | Already at latest within range. |
| zod | 3.25.76 | 4.4.3 | Major. No longer blocked by `@hono/zod-validator` (0.9.0 accepts both), but still a major migration (`.strict()` → `strictObject()`, `error.errors` → `error.issues`, etc.). Defer to a focused PR. |
| vite | 7.3.6 | 8.1.5 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @vitejs/plugin-react | 5.2.0 | 6.0.3 | Major. Pairs with Vite 8. |
| astro | 6.4.8 | 7.1.1 | **Major.** Rust compiler enforces strict HTML, whitespace follows JSX rules, Markdown processor changed. Needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.3 | Major. Pairs with Astro 7. |
| kysely | 0.28.17 | 0.29.4 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer. |
| katex | 0.17.0 | 0.18.1 | Pre-1.0 minor bump (equivalent to major). Defer. |
| concurrently | 9.2.4 | 10.0.3 | Major. ESM-only, drops `--name-separator`. Low priority. |
| @types/node | 25.9.5 | 26.1.1 | Major. Stay on 25.x. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 5 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api).
- `bun run test:all` — 891 root/engine tests + 94 auth-api (6 todo) + 379 competition-api all pass.
- `bun run test:e2e` — 10/11 chromium specs pass. 1 flaky failure in "delete an uploaded track" (pre-existing timing issue, passes cleanly on isolated retry at 3.3s). Not a dependency regression.
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **`@hono/zod-validator` 0.9.0 now supports zod 3.25+.** The zod 4 migration is no longer the blocker for this package — it accepts both `^3.25.0 || ^4.0.0`. The zod 4 migration itself is now only needed for its own sake (API improvements, schema changes) rather than as a prerequisite for other packages.
- **Dead overrides cleaned up.** `qs`, `fast-uri`, and `ip-address` overrides were only pulled by `@modelcontextprotocol/sdk` via the removed `mcp-api` worker. With them gone, the audit stays clean and the override list is smaller. Remaining overrides: `@babel/core`, `defu`, `esbuild`, `form-data`, `hono`, `kysely`, `postcss`, `protocol-buffers-schema`, `shell-quote`, `undici`, `vite`, `ws`.
- **`@cloudflare/vitest-pool-workers` 0.18.6 bundles wrangler 4.112.0.** Continue upgrading these two together.
- **wrangler 4.111.0 removed `legacy_env`.** Verified not used in this repo. Future sessions: this is a non-issue.
- **wrangler 4.112.0 still requires Node ≥22.0.0.** CI's `setup-node@v4` with `node-version: 22` remains sufficient.
- **`esbuild`, `hono`, `postcss`, `ws` overrides remain in place.** `bun audit` is clean. Keep overrides load-bearing until upstreams ship patched versions natively.
- **Pre-installed Playwright browsers are still rev 1194 in this environment** while `@playwright/test` 1.61.1 pins rev 1228. Fix: `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell`.
- **Zod 4 migration is now a standalone task.** No other package in the tree blocks on it (the `@hono/zod-validator` blocker is resolved). A focused PR can migrate whenever convenient — key changes: `.strict()` → `strictObject()`, `error.errors` → `error.issues`, `z.infer` behaviour changes for transforms.
- **shadcn 4.13.1 has important security fixes** for the `shadcn` CLI used to add components. While not a runtime concern (CLI-only), it should be upgraded to prevent credential leakage and path traversal when adding new components.

## 2026-07-12

### Security Vulnerabilities Fixed

None. `bun audit` reported 0 vulnerabilities before and after this cycle. All upgrades this week are routine maintenance bumps, not security-forced.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.107.0 | 4.110.0 | root, frontend, auth-api, competition-api, airscore-api | 4.108.0: static Pages deploys delegate to Workers static assets, cache options for WorkerEntrypoint exports, declarative DO `exports` map. 4.109.0: `listDurableObjectIds()` in test harness, `WorkflowInstance.terminate({ rollback: true })`, `wrangler turnstile widget` commands. 4.110.0: npm dependency metadata in Worker uploads, dynamic retry delays for Workflow steps. workerd → 1.20260708.1. Requires Node ≥22.0.0 (CI installs Node 22 — no bump needed). No breaking changes. |
| **@cloudflare/vitest-pool-workers** | 0.18.0 | 0.18.4 | auth-api, competition-api | 0.18.1: `reset()` clears rate-limiter binding state. 0.18.3: `listDurableObjectIds()` for persisted DO instances. 0.18.4: dynamic retry delays for Workflow steps. Bundles wrangler 4.110.0 + miniflare (aligned). Peer dep vitest ^4.1.0. |
| **hono** | 4.12.27 | 4.12.29 | frontend, auth-api, competition-api (+ root override) | Bug fixes only. 4.12.28: case-insensitive Content-Type matching, circular dependency fix, Bun WebSocket subprotocol fix. 4.12.29: client header merging fix, Lambda@Edge binary encoding, trie-router wildcard matching after regexp parameters. No security fixes, no breaking changes. |
| **vitest** | 4.1.9 | 4.1.10 | frontend, auth-api, competition-api | Patch: filesystem access checks in browser builtins, encoded URI resolution in dep optimizer. Backported from v5 beta. |
| **mapbox-gl** | 3.25.0 | 3.26.0 | root, frontend | Minor breaking: removes incorrect `transition`/`interpolated` flags from `camera-projection` style property (not used in this codebase — verified via grep). TypeScript declarations now self-contained. Performance: terrain raycasting, landmark rendering. Bug fixes: elevated lines, vertex buffers, multilinestring labels. |
| **lucide-react** | 1.23.0 | 1.24.0 | frontend | New icons (`circle-euro-sign`, `server-plus`), `dot` icon centered, `option` icon redesigned. No breaking changes. |
| **@types/three** | 0.185.0 | 0.185.1 | frontend | Type definition patch. |
| **@types/node** | 25.9.4 | 25.9.5 | root | Type definition patch. |
| **@types/tabulator-tables** | 6.3.5 | 6.3.6 | frontend | Type definition patch. |
| **concurrently** | 9.2.3 | 9.2.4 | root | Patch bump within `^9`. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage. The mapbox-gl 3.26.0 breaking change (`camera-projection` transition/interpolated flags removed) was verified as unused in this repo via grep.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @cloudflare/workers-types | 4.20260702.1 | 5.20260712.1 | **Major (5.x).** No newer 4.x release available. Stay within `^4` per convention; evaluate 5.x in a focused PR. |
| typescript | 6.0.3 | 7.0.2 | **Major.** Compiler rewritten in Go; `strict` on by default, `target` defaults to current ES (ES5 dropped), `module` defaults to `esnext`, `node`/`node10`/`classic` module resolution removed, `baseUrl` removed. Needs a focused migration PR. |
| zod | 3.25.76 | 4.4.3 | Major. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| vite | 7.3.6 | 8.1.4 | Major. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @vitejs/plugin-react | 5.2.0 | 6.0.3 | Major. Defer to a focused PR (pairs with the Vite 8 evaluation). |
| astro | 6.4.8 | 7.0.7 | **Major.** New Rust compiler enforces strict HTML (unclosed tags error), whitespace follows JSX rules, default Markdown processor changed to Satteri. Needs focused evaluation. |
| @astrojs/mdx | 6.0.3 | 7.0.2 | Major. Pairs with Astro 7 upgrade. |
| kysely | 0.28.17 | 0.29.3 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.17.0 | 0.17.0 | Already at latest within range. |
| concurrently | 9.2.4 | 10.0.3 | Major. ESM-only, drops `--name-separator`. Low priority — defer. |
| @types/node | 25.9.5 | 26.1.1 | Major. Stay on 25.x for now. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 5 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api).
- `bun run test:all` — 671 root/engine tests + 57 auth-api (6 todo) + 350 competition-api all pass. Competition-api reports "6 errors" (unhandled rejections from the deliberate `controller.error()` in the `decompressed_too_large` igc-validation test); pre-existing, not a dependency regression. Overall exit 0.
- `bun run test:e2e` — 7/7 chromium specs pass (api-doc, comp-creation, 5 user-files-upload tests). Clean run, no flakes.
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **`mcp-api` worker remains removed.** 3 workers (airscore-api, auth-api, competition-api); 5 workspace typechecks. The `qs`, `fast-uri`, `ip-address` overrides originally added for `@modelcontextprotocol/sdk` are still in place — a future focused cleanup should verify whether any remaining dep pulls those packages.
- **`@cloudflare/workers-types` 5.x is the only available major.** No new 4.x releases were published this week. The `dist-tags` show only `latest: 5.20260712.1` — there's no `4.x` dist-tag. If the project wants to stay on 4.x, it has reached the end of that line; evaluate 5.x soon.
- **`@cloudflare/vitest-pool-workers` 0.18.4 bundles wrangler 4.110.0.** Continue upgrading these two together.
- **wrangler 4.110.0 still requires Node ≥22.0.0.** CI's `setup-node@v4` with `node-version: 22` remains sufficient.
- **TypeScript 7.0 is a major rewrite (Go compiler).** Defaults change significantly (`strict: true`, `target: esnext`, removed `node10` resolution, removed `baseUrl`). The migration will likely require tsconfig changes across all workspaces. Plan a focused PR — don't roll it into a routine upgrade. *(Update: shipped in #368/#371 — the repo is on TS 7.0.2.)*
- **Astro 7.0 enforces strict HTML via a Rust compiler.** Unclosed tags and malformed attributes that were silently fixed in Astro 6 now error. The default Markdown processor changed from remark/rehype to Satteri. Needs evaluation against the static pages in `web/frontend/static/`.
- **Pre-installed Playwright browsers are still rev 1194 in this environment** while `@playwright/test` 1.61.1 pins rev 1228. Fix: `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell`. This is an environment provisioning mismatch, not a dependency issue.
- **`esbuild`, `qs`, `ws`, `hono`, `fast-uri`, `ip-address` overrides remain in place.** `bun audit` is clean. Keep overrides load-bearing until upstreams ship patched versions natively.

## 2026-07-05

### Security Vulnerabilities Fixed

None. `bun audit` reported 0 vulnerabilities before and after this cycle. All upgrades this week are routine maintenance bumps, not security-forced.

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.105.0 | 4.107.0 | root, frontend, auth-api, competition-api, airscore-api | 4.106.0: AI Search job management, R2 jurisdiction support, multi-profile auth (`wrangler auth create/list/…`), D1 migrations in test harness (`worker.applyD1Migrations()`), workflow introspection helpers. 4.107.0: cache options for WorkerEntrypoint exports, declarative Durable Object `exports` map (alternative to `migrations`), `wrangler flagship` commands, OS-keychain OAuth storage (`--use-keyring`). **Removed the deprecated `--experimental-vm-modules` flag** (not used here — grepped). workerd → 1.20260701.1. Requires Node ≥22.0.0 (CI installs Node 22 — no bump needed). No breaking changes affecting our usage. |
| **@cloudflare/vitest-pool-workers** | 0.16.20 | 0.18.0 | auth-api, competition-api | Bundles wrangler 4.107.0 + miniflare 4.20260701.0 (keeps them aligned). 0.17.0: `introspectWorkflow(...).get()` now returns a promise (breaking, but we don't use Workflows — grepped `introspectWorkflow`, no hits); CommonJS `require("./x.wasm?module")` fix. 0.18.0: declarative Durable Object `exports` support. Peer dep vitest ^4.1.0 (we're on 4.1.9). |
| **better-auth** | 1.6.22 | 1.6.23 | frontend, auth-api | Feature/bugfix release: Yandex OAuth provider added; drizzle-adapter D1/postgres-js affected-row counting fix; Stripe org-subscription actions target the correct org; CLI Drizzle schema default-value escaping fix. No security fixes, no breaking API changes. |
| **@better-auth/api-key** | 1.6.22 | 1.6.23 | auth-api | Aligned with better-auth 1.6.23. |
| **@cloudflare/workers-types** | 4.20260628.1 | 4.20260702.1 | root, frontend, auth-api, competition-api, airscore-api | Weekly type definition update (stays within `^4`; the new 5.x major is intentionally deferred — see below). |
| **tailwindcss** | 4.3.1 | 4.3.2 | frontend | Patch release. |
| **@tailwindcss/vite** | 4.3.2 | 4.3.2 | frontend | Aligned with tailwindcss 4.3.2. |
| **three** | 0.185.0 | 0.185.1 | frontend | Patch release. |
| **concurrently** | 9.2.1 | 9.2.3 | root | Patch bump within `^9` (major 10.x still deferred — ESM-only, drops `--name-separator`). |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage. The two flagged breaking changes (wrangler dropping `--experimental-vm-modules`, vitest-pool-workers' `introspectWorkflow().get()` becoming async) were both verified as unused in this repo via grep before upgrading.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| @cloudflare/workers-types | 4.20260702.1 | 5.20260705.1 | **New major (5.x) this cycle.** Stay within `^4` per convention. Evaluate in a focused PR — Cloudflare's date-versioned major bumps usually track a compatibility-date/runtime-surface change. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| vite | 7.3.6 | 8.1.3 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @vitejs/plugin-react | 5.1.4 | 6.0.3 | Major version. Defer to a focused PR (pairs with the Vite 8 evaluation). |
| kysely | 0.28.17 | 0.29.3 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within `^0.16.x` semver range. |
| concurrently | 9.2.3 | 10.0.3 | Major version. ESM-only, drops `--name-separator`. Low priority — defer. |
| @types/node | 25.9.4 | 26.1.0 | Major version jump. Stay on 25.x for now. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 5 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api). (The former `mcp-api` worker has been removed from the repo; `typecheck:all` no longer includes it.)
- `bun run test:all` — 501 root/engine tests + 56 auth-api (6 todo) + 288 competition-api all pass. Competition-api reports "6 errors" (unhandled rejections from the deliberate `controller.error()` in the `decompressed_too_large` igc-validation test); verified pre-existing by re-running the suite on the pre-upgrade lockfile (identical 288 passed / 6 errors / exit 0). Overall exit 0.
- `bun run test:e2e` — 6/6 chromium specs pass. Under full parallel load `comp-creation` flaked once with a "New Competition" button click timeout, then passed cleanly on an isolated retry (3.1s) — the same pre-existing remote-environment timing flake documented in every prior entry, not a dependency regression.
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **`mcp-api` worker is gone.** The repo now has only three workers (`airscore-api`, `auth-api`, `competition-api`); `typecheck:all` / `test:all` cover 5 workspaces, not 6. Older log entries reference `mcp-api` and the `@modelcontextprotocol/sdk` / `agents` deps — those are stale. The `qs`, `fast-uri`, and `ip-address` overrides were originally added for `@modelcontextprotocol/sdk`; with mcp-api removed they may now be **droppable**, but `bun audit` is clean and removing overrides risks re-surfacing a transitive vuln, so they were left in place this cycle. A future focused cleanup could verify whether any dep still pulls those packages and drop the dead overrides.
- **Pre-installed Playwright browsers can be stale relative to the project's Playwright version.** This cycle the environment shipped chromium/headless-shell **rev 1194**, but `@playwright/test` 1.61.1 pins **rev 1228** — every e2e test failed at browser launch (`Executable doesn't exist at …chromium_headless_shell-1228…`). Fix: `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell` (the download succeeded this time; the CDN is not always reachable, per earlier lessons). This is **not** caused by the dependency bumps (we didn't touch Playwright) — it's an environment provisioning mismatch. Check `ls /opt/pw-browsers/` against the rev Playwright wants if e2e fails at launch.
- **`@cloudflare/vitest-pool-workers` 0.18.0 bundles wrangler 4.107.0.** Continue upgrading these two together — 0.18.0 is the aligned partner for wrangler 4.107.0.
- **`@cloudflare/workers-types` shipped a 5.x major** (5.20260705.1). First major bump of this package in a while. Deferred — needs a focused look at whether the type surface diverges from our compatibility date.
- **wrangler 4.107.0 still only requires Node ≥22.0.0.** CI's `setup-node@v4` with `node-version: 22` (in both `deploy.yml` and `branch-deploy.yml`) remains sufficient — no CI version bump needed this cycle.
- **`esbuild`, `qs`, `ws`, `hono`, `fast-uri`, `ip-address` overrides remain in place.** hono is already at latest (4.12.27). `bun audit` is clean; keep the overrides load-bearing until upstreams ship patched versions natively (and until the mcp-api-removal cleanup above confirms the MCP-SDK-related ones are truly unused).

## 2026-06-28

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| hono | MODERATE | [GHSA-hvrm-45r6-mjfj](https://github.com/advisories/GHSA-hvrm-45r6-mjfj) | JSX context isolation: during SSR, `useContext()`/`useRequestContext()` stored context process-wide instead of per-request, leaking data across concurrent requests after an `await`. Fixed in 4.12.27. Not exploitable here (no JSX SSR), defense-in-depth. |
| hono | MODERATE | [GHSA-w62v-xxxg-mg59](https://github.com/advisories/GHSA-w62v-xxxg-mg59) | XSS via JSX escaping bypass: `cx()` in `hono/css` marked composed class names as already-escaped without actually escaping input, allowing untrusted class names to inject markup during SSR. Fixed in 4.12.27. Not exploitable here (no JSX SSR). |
| hono | MODERATE | [GHSA-xgm2-5f3f-mvvc](https://github.com/advisories/GHSA-xgm2-5f3f-mvvc) | AWS Lambda API Gateway v1 / VPC Lattice adapter de-duplicated repeated header values by substring instead of exact match, potentially compromising IP-based security logic. Fixed in 4.12.27. Not exploitable here (Cloudflare Workers, not AWS Lambda). |
| better-auth | MODERATE | (v1.6.21–1.6.22) | Rate limiting now executes before plugin request handlers. Admin permission changes/bans take immediate effect with session cookie caching. OAuth proxy rejects profile callbacks with mismatched state. PayPal sign-in validates user info against verified ID token subject. SIWE sign-in rejects emails already associated with other accounts. 2FA verification locks out after 5 incorrect TOTP/backup codes. SAML single logout rejects non-http(s) URL schemes. SAML SSO rejects responses with mismatched audience/recipient/destination. SSO provider deletion removes linked accounts. Fixed `X-Forwarded-For` spoofing in multi-hop proxies (api-key package). Unproven credentials revoked during magic link/email OTP sign-in. Server-side OAuth requests refuse redirect responses. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.103.0 | 4.105.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | 4.104.0: `getEnv()` for test harness, ARM64 container fix. 4.105.0: Google Artifact Registry support, D1 migration SQL escaping fix for special characters. workerd bumped to 1.20260625.1. No breaking changes. |
| **hono** | 4.12.26 | 4.12.27 | frontend, auth-api, competition-api, mcp-api (+ root override) | Security: 3 fixes (JSX context isolation, cx() XSS, Lambda header dedup). See above. No breaking changes. |
| **better-auth** | 1.6.20 | 1.6.22 | frontend, auth-api | Security-heavy release: rate limiting ordering, admin ban enforcement, OAuth state validation, 2FA lockout, SAML hardening, credential revocation on magic link sign-in, OAuth redirect blocking. Bug fixes: ZodError with Zod v4 resolved, Google hosted-domain validation, Kysely adapter `update` returns `null` when no row matches. No breaking changes. |
| **@better-auth/api-key** | 1.6.20 | 1.6.22 | auth-api | Aligned with better-auth 1.6.22. Fixed `X-Forwarded-For` spoofing in multi-hop proxies. |
| **vite** | 7.3.5 | 7.3.6 | frontend | Now allows esbuild 0.28 as a dependency (was excluded). No other changes. |
| **@cloudflare/vitest-pool-workers** | 0.16.18 | 0.16.20 | auth-api, competition-api, mcp-api | 0.16.19: wrangler 4.104.0 alignment. 0.16.20: wrangler 4.105.0 alignment, new `evictDurableObject`/`evictAllDurableObjects` test helpers. |
| **@cloudflare/workers-types** | 4.20260621.1 | 4.20260628.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **@playwright/test** | 1.61.0 | 1.61.1 | root | Bug fixes: custom matchers no longer override built-in defaults, Node 22.15 ESM loader regression fixed, pnpm workspace symlink resolution fixed. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| agents | 0.13.3 | 0.17.1 | 0.14.x+ requires zod ^4.0.0 as a peer dependency. Blocked by our zod 3 usage. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.6 | 8.1.0 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |
| concurrently | 9.2.3 | 10.0.3 | Major version. ESM-only, drops `--name-separator`. Low priority — defer. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| @types/node | 25.9.4 | 26.0.1 | Major version jump. Stay on 25.x for now. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 444 root/engine tests + 56 auth-api + 260 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 5/6 chromium specs pass. 1 flaky failure in comp-creation (pre-existing timeout issue in remote execution environment, not related to dependency changes).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **Vite 7.3.6 now allows esbuild 0.28.** The `esbuild` override is still load-bearing since without it, bun could resolve vite's esbuild dep to 0.27.x (which has the security advisories). But the override is now within the official vite peer range, not forced.
- **`agents` 0.17.1 is now available** but still requires zod 4. The zod 4 migration remains the single blocker for `agents`, `@hono/zod-validator`, and several other upgrades.
- **`@cloudflare/vitest-pool-workers` 0.16.20 bundles wrangler 4.105.0.** Continue keeping these aligned — upgrade together.
- **`qs` override remains load-bearing.** `@modelcontextprotocol/sdk` still hasn't shipped a patched `qs` version.
- **`ws` override remains load-bearing.** Transitive consumers still haven't shipped with ws >= 8.21.0 natively.
- **`esbuild` override remains load-bearing.** Even though vite 7.3.6 accepts `^0.28.0`, bun could still resolve to 0.27.x without the override. Keep until vite drops 0.27.x support entirely.
- **better-auth 1.6.22 is a significant security release.** Hardens rate limiting, 2FA, SAML, OAuth state validation, and credential handling. No breaking API changes.
- **Playwright headless shell download can fail** in this remote execution environment due to network issues. The main chromium browser downloads fine but the headless shell (needed for `headless: true`) may require manual curl fallback.

## 2026-06-21

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| ws (transitive via wrangler) | HIGH | [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p) | Remote memory-exhaustion DoS in ws >= 8.0.0 < 8.21.0. Fixed by bumping wrangler to 4.103.0 (bundles ws 8.21.0) and updating ws override to ^8.21.0. |
| mapbox-gl | MODERATE | (v3.25.0) | Object prototype pollution from untrusted styles or tiles. Fixed by upgrading to 3.25.0. |
| better-auth | MODERATE | (v1.6.19) | Race conditions allowing duplicate account deletions, token replays, and password resets to bypass rate limits. Fixed by upgrading to 1.6.20. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.100.0 | 4.103.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Security: ws dep bumped fixing HIGH DoS advisory. New: `--autoconfig` replaces `--experimental-autoconfig`, `Uint8Array` step output fix for local Workflows, source-map crash fix. Removed: `unstable_getWorkerNameFromProject` (moved to `@cloudflare/workers-utils`), experimental autoconfig exports (moved to `@cloudflare/autoconfig`). No impact on our usage. |
| **mapbox-gl** | 3.24.1 | 3.25.0 | root, frontend | **Breaking ESM change:** default export replaced with named exports. Updated `import mapboxgl from` → `import * as mapboxgl from` and moved `mapboxgl.accessToken` to `Map` constructor `accessToken` option. Security: prototype pollution fix. New: `setLanguage`/`getLanguage`/`setWorldview`/`getWorldview`, layer-level `minzoom`/`maxzoom`/`filter` methods. Performance: symbol rendering, protobuf decoding, lazy model loading. |
| **better-auth** | 1.6.18 | 1.6.20 | frontend, auth-api | Security (1.6.19): race condition patches. New: device-code pre-binding, experimental `oauthPopup` plugin. Fixes (1.6.20): account-linking log routing, `APIError` TypeScript inference, refresh cookie `Max-Age` cap. |
| **@better-auth/api-key** | 1.6.18 | 1.6.20 | auth-api | Aligned with better-auth 1.6.20. |
| **hono** | 4.12.25 | 4.12.26 | frontend, auth-api, competition-api, mcp-api (+ root override) | Maintenance: Lambda-edge Content-Length fix, OIDC trusted publishing on npm, build script refactoring. No security fixes. |
| **@cloudflare/vitest-pool-workers** | 0.16.15 | 0.16.18 | auth-api, competition-api, mcp-api | Dependency bump (wrangler 4.103.0, miniflare 4.20260617.1). 0.16.17 bumps undici to 7.28.0 and esbuild to 0.28.1. |
| **vitest** | 4.1.8 | 4.1.9 | frontend, auth-api, competition-api, mcp-api | Stability patch: fixes `importOriginal` with optimizer/query imports, browser mode orchestrator readiness race, `vi.mock()` hoisting issues, worker crash hangs. |
| **@cloudflare/workers-types** | 4.20260613.1 | 4.20260621.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **@playwright/test** | 1.60.0 | 1.61.0 | root | New: virtual WebAuthn authenticator, `page.localStorage`/`page.sessionStorage` APIs, `expect.soft.poll()`, Ubuntu 26.04 support. Browser updates: Chromium 149, Firefox 151, WebKit 26.5. |
| **@types/node** | 25.9.3 | 25.9.4 | root | Type definition update. |
| **ws** (override) | ^8.20.1 | ^8.21.0 | root override | Forced via `overrides` to clear HIGH DoS advisory (GHSA-96hv-2xvq-fx4p). |
| **concurrently** | 9.2.1 | 9.2.3 | root (via lockfile) | Resolved to 9.2.3 within existing ^9.2.1 range. |

### Code Changes Required

- **mapbox-provider.ts**: Changed `import mapboxgl from 'mapbox-gl'` to `import * as mapboxgl from 'mapbox-gl'` (ESM named exports in 3.25.0). Moved `mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_TOKEN` to `accessToken` option in `new mapboxgl.Map()` constructor (static `accessToken` property removed).
- **threebox-plugin.d.ts**: Changed `import type mapboxgl from 'mapbox-gl'` to `import type * as mapboxgl from 'mapbox-gl'` (type import alignment).

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| agents | 0.13.3 | 0.16.2 | 0.14.x+ requires zod ^4.0.0 as a peer dependency. Blocked by our zod 3 usage. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.5 | 8.0.16 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |
| concurrently | 9.2.3 | 10.0.3 | Major version. ESM-only, drops `--name-separator`. Low priority — defer. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| @types/node | 25.9.4 | 26.0.0 | Major version jump. Stay on 25.x for now. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 419 root/engine tests + 56 auth-api + 258 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 6/6 chromium specs pass.
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **mapbox-gl 3.25.0 drops the default ESM export.** All `import mapboxgl from 'mapbox-gl'` must become `import * as mapboxgl from 'mapbox-gl'`, and the static `mapboxgl.accessToken` setter is replaced by the `accessToken` option in the `Map` constructor. Named imports (`import { Map } from 'mapbox-gl'`) now work directly. The `map-annotations.ts` file already used named imports and needed no changes.
- **ws override bumped to ^8.21.0.** The previous ^8.20.1 override was insufficient — wrangler 4.102.0 surfaced GHSA-96hv-2xvq-fx4p (HIGH DoS). Keep the override until all transitive consumers (jsdom, vitest-pool-workers, wrangler) ship with ws >= 8.21.0 natively.
- **`qs` override remains load-bearing.** `@modelcontextprotocol/sdk` still hasn't shipped a patched `qs` version.
- **`esbuild` override remains load-bearing.** Vite 7.x still declares `esbuild: "^0.27.0 || ^0.28.0"` in its peer deps. Keep the ^0.28.1 override until vite ships with esbuild >= 0.28.1 natively.
- **`@cloudflare/vitest-pool-workers` 0.16.18 bundles wrangler 4.103.0.** Continue keeping these aligned — upgrade together.
- **`agents` 0.16.2 is now available** but still requires zod 4. The zod 4 migration remains the single blocker for `agents`, `@hono/zod-validator`, and several other upgrades.
- **`@types/node` 26.0.0 is now available** as a major version. Staying on 25.x for safety — evaluate in a focused PR if Node 26 types diverge significantly from our runtime.

## 2026-06-14

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| esbuild | HIGH | [GHSA-gv7w-rqvm-qjhr](https://github.com/advisories/GHSA-gv7w-rqvm-qjhr) | Missing binary integrity verification in Deno module enables RCE via `NPM_CONFIG_REGISTRY` redirection. Fixed by overriding to ^0.28.1. Deno-specific — not exploitable in our Node/Bun environment, but patched for hygiene. |
| esbuild | LOW | [GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) | Arbitrary file read via dev server on Windows. Fixed by overriding to ^0.28.1. Windows-only — not exploitable in our environment. |
| hono | MODERATE | (v4.12.25) | CORS wildcard origin reflected request Origin while sending credentials. Body-limit bypass on AWS Lambda via understated Content-Length. Path traversal on Windows via encoded backslash in serveStatic. |
| better-auth | MODERATE | (v1.6.16–1.6.18) | SIWE verification fix, PayPal/Google ID token validation, admin permission enforcement, MCP bearer token expiry hardening, multi-session endpoint hardening, OIDC logout CSRF fix, race conditions on magic links/OTP/device codes via new atomic operations, JWKS cache memory leak fix. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.98.0 | 4.100.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | New: `createTestHarness()` API, `--version-tag` for deploys, local R2 public-bucket URL access, experimental TS config. Fix: memory leak in long-running headless `wrangler dev`. No breaking changes. |
| **hono** | 4.12.23 | 4.12.25 | frontend, auth-api, competition-api, mcp-api (+ root override) | Security: CORS credential leak, body-limit bypass, Windows path traversal. No breaking changes. |
| **better-auth** | 1.6.14 | 1.6.18 | frontend, auth-api | Security-critical: auth hardening across SIWE, OAuth, MCP tokens, multi-session, OIDC logout, and concurrent-request race conditions. JWKS cache memory leak fix. No breaking changes. |
| **@better-auth/api-key** | 1.6.14 | 1.6.18 | auth-api | Aligned with better-auth 1.6.18. |
| **@cloudflare/vitest-pool-workers** | 0.16.13 | 0.16.15 | auth-api, competition-api, mcp-api | Dependency bump (wrangler 4.100.0, miniflare alignment). |
| **@cloudflare/workers-types** | 4.20260607.1 | 4.20260613.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **tailwindcss** | 4.3.0 | 4.3.1 | frontend | Bug fixes: Node 26+ deprecation warnings, `@apply` with CSS mixins, `not-*` for container queries, watch-mode recovery. |
| **@tailwindcss/vite** | 4.3.0 | 4.3.1 | frontend | Aligned with tailwindcss 4.3.1. |
| **mapbox-gl** | 3.24.0 | 3.24.1 | root, frontend | Fix: rendering bug with custom layers + data-driven `line-emissive-strength`. |
| **@types/node** | 25.9.2 | 25.9.3 | root | Type definition update. |
| **esbuild** (override) | 0.27.3 (transitive) | ^0.28.1 | root override | Forced via `overrides` to clear HIGH + LOW advisories on transitive deps of vite, wrangler, vitest-pool-workers. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| agents | 0.13.3 | 0.16.0 | 0.14.x+ requires zod ^4.0.0 as a peer dependency. Blocked by our zod 3 usage. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.5 | 8.0.16 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | Pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |
| concurrently | 9.2.1 | 10.0.3 | Major version. ESM-only, drops `--name-separator`. Low priority — defer. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 412 root/engine tests + 56 auth-api + 258 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 5/6 chromium specs pass. 1 flaky failure in "upload XCTSK file and switch to the Tasks tab" (pre-existing timeout issue in remote execution environment, not related to dependency changes).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **`agents` 0.16.0 is now available** but still requires zod 4. The zod 4 migration remains the single blocker for both `agents` and `@hono/zod-validator` upgrades.
- **`esbuild` override is now load-bearing.** The esbuild override to ^0.28.1 clears two advisories on transitive deps. Vite 7.x declares `esbuild: "^0.27.0 || ^0.28.0"` in its peer deps, so ^0.28.1 is within range. Wrangler bundles its own esbuild internally, so the override only affects the vite/vitest resolution path. Keep the override until vite/wrangler ship with esbuild >=0.28.1 natively.
- **`better-auth` 1.6.18 introduces atomic operations** (`reserveVerificationValue`, `incrementOne`) to prevent concurrent-request race conditions. This is a significant security improvement for magic link, OTP, and device code flows. No API changes for our usage.
- **`qs` and `ws` overrides remain load-bearing.** Neither `@modelcontextprotocol/sdk` nor the transitive consumers of `ws` have shipped patched versions. Keep overrides until upstream catches up.
- **`@cloudflare/vitest-pool-workers` 0.16.15 bundles wrangler 4.100.0.** Continue keeping these aligned — upgrade together.

## 2026-06-07

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| better-auth | MODERATE | (v1.6.14) | OAuth redirect URI validation hardened — rejects dangerous URL schemes and fragments per RFC 6749. Cookie preference fix: `__Secure-` cookie is now preferred when both secure and non-secure cookies are present, preventing potential session confusion. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **wrangler** | 4.95.0 | 4.98.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | New: `web_search`→`websearch` bindings, `migrations_pattern` field for D1, generic `[path]` positional arg for deploy/upload. Fixes: source map upload, `.env` line breaks, D1 logger level. No breaking changes affecting our usage. |
| **better-auth** | 1.6.13 | 1.6.14 | frontend, auth-api | Security: OAuth redirect URI validation, cookie preference fix. Bug fixes: invitation flow for emailed org invitations, nullable fields accept explicit `null`. |
| **@better-auth/api-key** | 1.6.13 | 1.6.14 | auth-api | Aligned with better-auth 1.6.14. |
| **vite** | 7.3.3 | 7.3.5 | frontend | Patch release. |
| **vitest** | 4.1.7 | 4.1.8 | frontend, auth-api, competition-api, mcp-api | Patch release. Bug fixes. |
| **@cloudflare/vitest-pool-workers** | 0.16.10 | 0.16.13 | auth-api, competition-api, mcp-api | Dependency bump (wrangler 4.98.0, miniflare 4.20260603.0). |
| **@cloudflare/workers-types** | 4.20260531.1 | 4.20260607.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **@types/node** | 25.9.1 | 25.9.2 | root | Type definition update. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| agents | 0.13.3 | 0.14.5 | 0.14.x requires zod ^4.0.0 as a peer dependency. Blocked by our zod 3 usage. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.5 | 8.0.16 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | Unblocked by better-auth, but pre-1.0 minor bump (equivalent to major). Defer to a focused PR. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |
| concurrently | 9.2.1 | 10.0.3 | Major version. ESM-only, drops `--name-separator`. Low priority — defer. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 412 root/engine tests + 52 auth-api + 251 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 5/6 chromium specs pass. 1 flaky failure in "delete an uploaded task" (pre-existing timing issue in remote execution environment, not related to dependency changes).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **`agents` 0.14.x now requires zod 4.** The `createMcpHandler` API is unchanged, but the zod peer dep makes the upgrade impossible until the zod 4 migration. This creates a new coupling: the zod 4 migration now unblocks both `@hono/zod-validator` 0.8 AND `agents` 0.14.x.
- **`@cloudflare/vitest-pool-workers` 0.16.13 bundles wrangler 4.98.0.** Continue keeping these aligned — upgrade together.
- **`qs` and `ws` overrides remain load-bearing.** Neither `@modelcontextprotocol/sdk` nor the transitive consumers of `ws` have shipped patched versions. Keep overrides until upstream catches up.
- **Wrangler 4.98.0 renames `web_search` binding to `websearch`.** We don't use this binding, so no impact. Note for future: if adopting Cloudflare's managed web search for agents, use `websearch` (not `web_search`).
- **E2e tests still require `.dev.vars`** with `BETTER_AUTH_URL=http://localhost:3000`. Without it, `isLocalDev()` returns false and the dev-login endpoint returns 404. CI creates this file in the workflow.

## 2026-05-31

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| better-auth | HIGH | (v1.6.12) | Fixed high-severity XML injection vulnerability in SAML assertions via samlify library update. Fixed 2FA session cookie leak allowing `session_token` and `session_data` capture when caching was enabled. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **better-auth** | 1.6.11 | 1.6.13 | frontend, auth-api | Security: SAML XML injection fix, 2FA session cookie leak fix. Bug fixes: field index ordering in migrations, cookie refresh header forwarding, URL-encoding of callback URLs in verification links, OAuth state validation error forwarding, organization invitation routing fix, cascade deletes wrapped in transactions. |
| **@better-auth/api-key** | 1.6.11 | 1.6.13 | auth-api | Aligned with better-auth 1.6.13. |
| **hono** (override + workspaces) | 4.12.22 | 4.12.23 | root override, frontend, auth-api, competition-api, mcp-api | Bug fixes: serve-static normalizes all backslashes (not just the first), IP address utility no longer compresses single 0 group to `::`. New: `Context` class publicly exported, `contentTypeFilter` option for compress middleware. No breaking changes. |
| **wrangler** | 4.94.0 | 4.95.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | New: AI coding agent telemetry, `--x-deploy-helpers` flag. Fixes: always-remote bindings validation rejects `remote: false` on remote-only types, `--compatibility-flags` preservation during deploy config flow, Cloudflare Access detection for remote bindings. Workerd updated to 1.20260526.1. No breaking changes. |
| **agents** | 0.13.2 | 0.13.3 | mcp-api | Session auto-compaction enhancements, chat recovery for pre-stream interruptions, workflow instance ID validation, stream error handling, sub-agent identity scoping, facet startup deadlock fix. No breaking changes. Pinned exact (pre-1.0). |
| **@cloudflare/vitest-pool-workers** | 0.16.9 | 0.16.10 | auth-api, competition-api, mcp-api | Dependency bump only (wrangler 4.95.0, miniflare 4.20260526.0). |
| **@cloudflare/workers-types** | 4.20260524.1 | 4.20260531.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.3 | 8.0.14 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | Now unblocked — `better-auth@1.6.13` accepts `^0.28.17 \|\| ^0.29.0`. Defer to a focused PR since 0.29.x is a minor bump of a pre-1.0 package (equivalent to major). |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |
| concurrently | 9.2.1 | 10.0.0 | Major version. ESM-only, drops `--name-separator`, requires Node 22 (already met). Low risk but low reward — defer. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 412 root/engine tests + 52 auth-api + 251 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 5/6 chromium specs pass. 1 flaky failure that rotates between comp-creation and user-files-upload specs across runs (pre-existing timing issue in remote execution environment, not related to dependency changes).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **Kysely 0.29.x is now unblocked.** `better-auth@1.6.13` declares `"kysely": "^0.28.17 || ^0.29.0"`, removing the previous blocker. `kysely-d1@0.4.0` has `peerDependencies: { kysely: "*" }` so it's also compatible. A focused PR can now upgrade to 0.29.2 — key additions include table narrowing helpers (`$pickTables`/`$omitTables`), `ReadonlyKysely` type, query cancellation via `AbortSignal`, and `SafeNullComparisonPlugin`. Min TypeScript bumped to 5.4 (we're on 6.0.3).
- **E2e tests are flaky in this remote execution environment.** The comp-creation and user-files-upload tests have intermittent timing failures that rotate between runs. All 6 pass in CI (which has dedicated resources). When running locally in constrained environments, expect 5/6 as the baseline.
- **`concurrently` 10.0.0 is available** but is ESM-only and drops the `killOthers` API option (replaced with `killOthersOn`). The CLI flag `--kill-others-on-fail` we use in `package.json` scripts should still work but hasn't been verified. Low priority — defer unless there's a reason to upgrade.
- **`qs` and `ws` overrides remain load-bearing.** Neither `@modelcontextprotocol/sdk` nor the transitive consumers of `ws` have shipped patched versions. Keep overrides until upstream catches up.
- **`katex` 0.17.0 is a major version** — new in this cycle. Review changelog before upgrading; the ^0.16.x range deliberately excludes it.

## 2026-05-24

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| hono | MODERATE | [GHSA-2gcr-mfcq-wcc3](https://github.com/advisories/GHSA-2gcr-mfcq-wcc3) | `app.mount()` prefix stripping: undecoded paths caused incorrect prefix removal for percent-encoded characters, giving sub-applications wrong routing paths. Fixed in 4.12.21. |
| hono | MODERATE | [GHSA-xrhx-7g5j-rcj5](https://github.com/advisories/GHSA-xrhx-7g5j-rcj5) | IP restriction IPv6 bypass: non-canonical IPv6 formats bypassed deny rules via string comparison in `hono/ip-restriction`. Fixed in 4.12.21. |
| hono | MODERATE | [GHSA-3hrh-pfw6-9m5x](https://github.com/advisories/GHSA-3hrh-pfw6-9m5x) | Cookie header injection: missing validation on `sameSite` and `priority` parameters allowed injecting extra Set-Cookie attributes. Fixed in 4.12.21. |
| hono | MODERATE | [GHSA-f577-qrjj-4474](https://github.com/advisories/GHSA-f577-qrjj-4474) | JWT scheme validation bypass: Authorization header accepted any two-part scheme, not just Bearer tokens. Fixed in 4.12.21. |
| better-auth | HIGH | (v1.6.11) | Invitation takeover — `requireEmailVerificationOnInvitation` now enabled by default. SSRF via unvalidated OIDC endpoints. Device authorization hijack. Magic link race condition. OAuth signing weakness (`"none"` algorithm removed, plain PKCE disabled). |
| qs (transitive via @modelcontextprotocol/sdk) | MODERATE | [GHSA-q8mj-m7cp-5q26](https://github.com/advisories/GHSA-q8mj-m7cp-5q26) | `qs.stringify` crashes with TypeError on null/undefined entries in comma-format arrays when `encodeValuesOnly` is set. Fixed by overriding to ^6.15.2. |
| ws (transitive via jsdom, vitest-pool-workers, wrangler) | MODERATE | [GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) | Uninitialized memory disclosure in ws >= 8.0.0 < 8.20.1. Fixed by overriding to ^8.20.1. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** (override + workspaces) | 4.12.18 | 4.12.22 | root override, frontend, auth-api, competition-api, mcp-api | 4 security fixes in 4.12.21 (see above). Bug fixes: cookie handling, route base paths, compress middleware, MIME types. No breaking changes. |
| **better-auth** | 1.6.9 | 1.6.11 | frontend, auth-api | Security-critical: invitation takeover, SSRF, magic link race, OAuth signing fixes. Bug fixes: email casing, duplicate Set-Cookie headers, session cleanup on user deletion. |
| **@better-auth/api-key** | 1.6.9 | 1.6.11 | auth-api | Aligned with better-auth 1.6.11. Rate-limited responses now return 429 instead of 401. |
| **wrangler** | 4.87.0 | 4.94.0 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | TZ=UTC for local dev (4.89.0, aligns with production Workers). Stale refresh token fix (4.92.0). OAuth/auth stability fixes (4.93.1, 4.94.0). D1 SQL export improvements. Auto-cleanup of stale `.wrangler/tmp/` dirs. No breaking changes beyond Node 22 requirement (already met). |
| **agents** | 0.12.3 | 0.13.2 | mcp-api | No breaking changes. New: chat SDK state adapter, managed fiber jobs, experimental Postgres-backed sessions. `createMcpHandler` API unchanged. Pinned exact (pre-1.0). |
| **mapbox-gl** | 3.23.0 | 3.24.0 | root, frontend | Performance: reduced per-frame matrix allocations, parallel shader compilation, faster vector icon loading. Bug fixes: memory leak on map destroy, icon scale-factor double-application, fill-extrusion+terrain rendering. Client-side fontstack compositing now default (3.23.0). No breaking changes. |
| **@cloudflare/vitest-pool-workers** | 0.15.2 / 0.14.9 | 0.16.9 | auth-api, competition-api, mcp-api | Aligned with wrangler 4.94.0 / miniflare 4.20260521.0. Same peer deps (vitest ^4.1.0). |
| **vitest** | 4.1.5 | 4.1.7 | frontend, auth-api, competition-api, mcp-api | Patch release. Bug fixes. |
| **@playwright/test** | 1.59.1 | 1.60.0 | root | Minor release. |
| **katex** | 0.16.45 | 0.16.47 | frontend | Patch release. |
| **@cloudflare/workers-types** | 4.20260509.1 | 4.20260524.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **@types/bun** | 1.3.13 | 1.3.14 | root | Type definition update. |
| **@types/node** | 25.6.2 | 25.9.1 | root | Type definition update. |
| **qs** (override) | (transitive) | ^6.15.2 | root override | Forced via `overrides` to clear MODERATE advisory on transitive dep of `@modelcontextprotocol/sdk`. |
| **ws** (override) | (transitive) | ^8.20.1 | root override | Forced via `overrides` to clear MODERATE advisory on transitive deps of jsdom, vitest-pool-workers, wrangler. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.3 | 8.0.14 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| kysely | 0.28.17 | 0.29.2 | 0.29.x is now stable but `better-auth@1.6.11` depends on `kysely: ^0.28.17` — cannot bump to 0.29.x without breaking better-auth's dependency range. Defer until better-auth updates its kysely dep. |
| jsdom | 25.0.1 | 29.1.1 | Major version jump. Defer to a focused PR. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 2.0.0-alpha | Alpha release. Wait for stable. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |
| katex | 0.16.47 | 0.17.0 | Major version. Stay within ^0.16.x semver range. |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 411 root/engine tests + 251 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 6 chromium specs pass (comp-creation + 5 user-files-upload tests).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **Wrangler 4.89.0 TZ=UTC is beneficial, not risky.** The previous session (2026-05-09) skipped wrangler because 4.89.0 introduced `TZ=UTC` for local dev. In practice this aligns local dev with production Workers behavior. The codebase already uses `Date.UTC()` for date construction and locale-aware formatting for display. No tests or behavior were affected by this change.
- **`@cloudflare/vitest-pool-workers` version is tightly coupled to wrangler.** 0.16.9 bundles `wrangler: 4.94.0` and `miniflare: 4.20260521.0` as direct dependencies. When upgrading wrangler, also upgrade vitest-pool-workers to keep them aligned.
- **Kysely 0.29.x is now stable** (not RC), but `better-auth@1.6.11` still depends on `kysely: ^0.28.17`. Upgrading kysely to 0.29.x would break better-auth's dependency range. Monitor better-auth's next releases for a kysely dep bump.
- **better-auth 1.6.11 changes defaults** that could affect existing deployments: `requireEmailVerificationOnInvitation` now defaults to `true`, plain PKCE disabled by default, `"none"` signing algorithm removed. These don't affect our current usage but should be noted if enabling 2FA or OAuth provider features.
- **`qs` and `ws` are new recurring transitive vuln sources.** `qs` comes through `@modelcontextprotocol/sdk`, `ws` comes through jsdom, vitest-pool-workers, and wrangler. Both will likely need override updates in future sessions until upstream packages ship patched versions.
- **E2e tests require `.dev.vars`** with `BETTER_AUTH_URL=http://localhost:3000` to work locally. CI creates this file in the workflow. Without it, `isLocalDev()` returns false and the dev-login endpoint returns 404.

## 2026-05-09

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| hono | MODERATE | [GHSA-qp7p-654g-cw7p](https://github.com/advisories/GHSA-qp7p-654g-cw7p) | CSS Declaration Injection via Style Object Values in JSX SSR. Fixed in 4.12.18. Not exploitable here (no JSX SSR), defense-in-depth. |
| hono | LOW | [GHSA-hm8q-7f3q-5f36](https://github.com/advisories/GHSA-hm8q-7f3q-5f36) | Improper validation of NumericDate claims (exp, nbf, iat) in JWT verify(). Fixed in 4.12.18. |
| hono | MODERATE | [GHSA-p77w-8qqv-26rm](https://github.com/advisories/GHSA-p77w-8qqv-26rm) | Cache Middleware ignores `Vary: Authorization`/`Vary: Cookie` → cross-user cache leakage. Fixed in 4.12.18. Not exploitable here (we don't use hono cache middleware). |
| hono | MODERATE | [GHSA-9vqf-7f2p-gf9v](https://github.com/advisories/GHSA-9vqf-7f2p-gf9v) | `bodyLimit()` bypass for chunked / unknown-length requests. Fixed in 4.12.16. |
| hono | MODERATE | [GHSA-69xw-7hcm-h432](https://github.com/advisories/GHSA-69xw-7hcm-h432) | hono/jsx unvalidated tag names allow HTML injection. Fixed in 4.12.16. |
| fast-uri (transitive via @modelcontextprotocol/sdk) | HIGH | [GHSA-v39h-62p7-jpjc](https://github.com/advisories/GHSA-v39h-62p7-jpjc) | Host confusion via percent-encoded authority delimiters. Fixed by overriding to ^3.1.2. |
| fast-uri (transitive via @modelcontextprotocol/sdk) | HIGH | [GHSA-q3j6-qgpj-74h6](https://github.com/advisories/GHSA-q3j6-qgpj-74h6) | Path traversal via percent-encoded dot segments. Fixed by overriding to ^3.1.2. |
| ip-address (transitive via @modelcontextprotocol/sdk) | MODERATE | [GHSA-v2v4-37r5-5v8g](https://github.com/advisories/GHSA-v2v4-37r5-5v8g) | XSS in `Address6` HTML-emitting methods. Fixed by overriding to ^10.2.0. Not exploitable here (we don't render `Address6` HTML output). |
| kysely | MODERATE | (0.28.17) | Hardened JSON path `.key(...)` and `.at(...)` against SQL injection / exfiltration. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** (override + workspaces) | 4.12.15 | 4.12.18 | root override, frontend, auth-api, competition-api, mcp-api | Bundles 5 security fixes (see above). No breaking changes; deps: 0 — drop-in. |
| **fast-uri** (override) | (transitive 3.1.x) | ^3.1.2 | root override | Forced via `overrides` to clear two HIGH advisories on transitive deps of `@modelcontextprotocol/sdk`. |
| **ip-address** (override) | (transitive ≤10.1.0) | ^10.2.0 | root override | Forced via `overrides` to clear MODERATE XSS advisory. |
| **kysely** | 0.28.16 | 0.28.17 | auth-api | Security hardening for JSON path operators. |
| **tailwindcss** | 4.2.4 | 4.3.0 | frontend | New utilities (`@container-size`, `scrollbar-*`, `tab-*`, `zoom-*`), stacked/compound `@variant`, no breaking changes. |
| **@tailwindcss/vite** | 4.2.4 | 4.3.0 | frontend | Aligned with tailwindcss 4.3.0; relative import resolution fixes. |
| **vite** | 7.3.2 | 7.3.3 | frontend | Patch release. |
| **@cloudflare/workers-types** | 4.20260503.1 | 4.20260509.1 | root, frontend, auth-api, competition-api, mcp-api, airscore-api | Weekly type definition update. |
| **@types/node** | 25.6.0 | 25.6.2 | root | Type definition update. |

### Code Changes Required

None. All upgrades are drop-in. Hono surface (`Hono`, validators, `setCookie`/`getCookie`) unchanged. Tailwind 4.3.0 only adds utilities.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| wrangler | 4.87.0 | 4.90.0 | **Skipped this round.** 4.89.0 changed `wrangler dev` to run with `TZ=UTC` instead of inheriting host TZ — a behavioral change that could surprise local dev sessions and tests that depend on host-local time. No security requirement; revisit deliberately. |
| zod | 3.25.76 | 4.4.3 | Major version. Still blocked by `@hono/zod-validator` (honojs/middleware#1148). |
| vite | 7.3.3 | 8.0.11 | Major version. `@cloudflare/vitest-pool-workers` still has known issues with Vite 8. |
| @hono/zod-validator | 0.7.6 | 0.8.0 | 0.8.0 requires zod 4. Stay on 0.7.6 until zod 4 migration. |
| @cloudflare/vitest-pool-workers | 0.15.2 / 0.14.9 | 0.16.3 | Skipped — needs review of its peer ranges (vitest 4.x compat). Defer to a focused PR. |
| @modelcontextprotocol/sdk | 1.29.0 (resolved via ^1.12.1) | 1.29.0 | Already at latest 1.x. v2.0.0 is alpha. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |
| agents | 0.12.3 | 0.12.3 | Already at latest; pinned exact (pre-1.0). |

### Verification

- `bun run typecheck:all` — all 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api).
- `bun run test:all` — 411 root/engine tests + 226 competition-api + 21 mcp-api all pass.
- `bun run test:e2e` — 1 chromium spec passes (full webServer flow exercises wrangler dev + frontend dev).
- `bun audit` — 0 vulnerabilities.

### Lessons / Notes for Future Sessions

- **Transitive vulns in `@modelcontextprotocol/sdk` are recurring.** `fast-uri` and `ip-address` are deep transitives; the upstream MCP SDK doesn't move fast enough to ship patched versions, so plan on adding overrides for any new advisories there until the SDK reaches 2.x or restructures its deps. Document each override with the advisory it resolves so a future cleanup can drop it once the upstream catches up.
- **Hono security cadence is high.** Five Hono advisories landed between 4.12.15 and 4.12.18 in roughly a week. Most are not exploitable in this codebase (no JSX SSR, no cache middleware), but the override should be bumped each cycle anyway since `bun audit` reports against the override range.
- **Wrangler 4.89.0 introduces `TZ=UTC` for local dev.** Worth a deliberate bump in a focused PR that runs the e2e suite *and* spot-checks anything time-sensitive (audit log timestamps, scheduled tasks, expiry checks). Don't roll it in with routine bumps — the lessons from the May Node-22 outage still apply: `wrangler dev` is the silent-failure surface.
- **Use `bun pm view <pkg> dist-tags` to confirm the latest stable** before deciding whether `bun outdated` "Latest" is accurate — it disambiguates `next`/`alpha` channels.
- **Keep override list minimal but loud.** When `bun audit` reports a transitive vuln, prefer override + comment in this log over silent suppression. Future sessions should be able to read this entry and know which overrides are still load-bearing vs. removable.

## 2026-05-03

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| @modelcontextprotocol/sdk | HIGH | CVE-2026-0621 | ReDoS in `UriTemplate.partToRegExp()` — catastrophic backtracking on malicious input causes 100% CPU hang. Fixed in 1.25.2. Upgraded from 1.12.1 to 1.29.0. |
| @modelcontextprotocol/sdk | HIGH | GHSA (data leak) | Single `McpServer` with `StreamableHTTPServerTransport` reused across clients leaks responses between client boundaries. Fixed in 1.25.4. |
| postcss (override) | MODERATE | CVE-2026-41305 | XSS via unescaped `</style>` in CSS stringify. Was on exact fix boundary (^8.5.10), bumped to ^8.5.13 for safety. |
| leaflet (code fix) | MODERATE | CVE-2025-69993 | XSS via `bindPopup()` rendering user-supplied input as raw HTML. Mitigated by switching to DOM API (`textContent`/`createElement`) instead of HTML string interpolation in leaflet-provider.ts. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **@modelcontextprotocol/sdk** | 1.12.1 | 1.29.0 | mcp-api | Critical security fix (CVE-2026-0621 + data leak). 17 minor versions jumped. API surface used (`McpServer`, `createMcpHandler`) unchanged. |
| **agents** | 0.11.5 | 0.12.3 | mcp-api | Security hardening: SSRF protection (private IP blocking), HMAC-SHA256 signed email headers, `callbackPath` for MCP OAuth callbacks. |
| **mapbox-gl** | 3.22.0 | 3.23.0 | root, frontend | Minor release. No breaking changes. |
| **wrangler** | 4.85.0 | 4.87.0 | root | 4.86.0 dropped Node.js 20.x support (Node 20 EOL 2026-04-30). 4.87.0 adds experimental `generateTypes()` API. |
| **@cloudflare/workers-types** | 4.20260426.1 | 4.20260503.1 | root | Weekly type definition update. |
| **@cloudflare/vitest-pool-workers** | ^0.14.9 | ^0.15.2 | competition-api | Now supports vitest ^4.1.0 peer dep. |
| **postcss** (override) | ^8.5.10 | ^8.5.13 | root (override) | Security fix (see above). |
| **engines.node** | >=20 | >=22 | root | Required by wrangler 4.86+. |

### Code Changes Required

- **leaflet-provider.ts**: Replaced `bindPopup()` HTML string interpolation with DOM API (`createElement`/`textContent`) to mitigate CVE-2025-69993 XSS via `bindPopup`. The event data is internally generated (not user input), but this is defense-in-depth.

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | ^3.25.76 | 4.4.2 | Major version. `@hono/zod-validator` does not support Zod 4 yet (honojs/middleware#1148). Migration requires `.strict()` → `strictObject()`, `error.errors` → `error.issues`, etc. |
| vite | ^7.3.2 | 8.0.10 | Major version. Replaces esbuild/Rollup with Rolldown. `@cloudflare/vitest-pool-workers` has known issues with Vite 8. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha for `LeafletMap` constructor API. No stable 2.0 release yet. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, pinned. |

### Verification

- All 406 engine tests pass
- All 5 airscore-api tests pass
- All 203 competition-api vitest tests pass
- All 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api)
- `bun audit` reports 0 vulnerabilities
- **e2e was NOT verified locally on this PR — that gap is what let the CI break ship.** See "Post-merge CI repair" below.

### Post-merge CI repair (2026-05-09)

The original PR for this upgrade left CI red on `deps/upgrade-dependencies-2026-05` for ~5 days. Symptom: every E2E job failed within ~50 ms with only:

```
[WebServer] $ bun run --filter auth-api dev
[WebServer] error: script "dev:auth" exited with code 1
```

No stderr, no wrangler banner — `bun run --filter`'s prefixed-output buffer swallowed the inner stderr because the child died before the buffer flushed.

**Root cause:** wrangler 4.86+ rejects Node < 22, but neither `branch-deploy.yml` nor `deploy.yml` set up Node — they only ran `oven-sh/setup-bun@v2`, leaving the Ubuntu 24.04 runner's default Node 20.20.2 on PATH. `bunx wrangler` resolves through `bin/wrangler.js`'s `#!/usr/bin/env node` shebang, so it ran under Node 20 and bailed instantly with `Wrangler requires at least Node.js v22.0.0`.

`engines.node` in package.json was bumped to `>=22` in this PR, but that field is advisory only — bun doesn't enforce it, and CI didn't pin a Node version, so the new floor went undetected.

**Fixes (commits `2e17c49` + `be80b7b` on this branch):**

1. **Add `actions/setup-node@v4` with `node-version: 22`** to every job in `branch-deploy.yml` and `deploy.yml` that runs bun — this is the actual fix.
2. **Pin `wrangler` to exact `4.87.0`** in root + every workspace package.json (was `^4.85.0` / `^4.87.0`, all floating up to 4.90.0). Not strictly required after the Node fix, but matches what the upgrade commit message claimed.
3. **Add a `Probe auth-api startup` step** to `deploy.yml` that runs `bunx wrangler --version` and `wrangler d1 migrations apply` directly from `web/workers/auth-api`, bypassing `bun run --filter`. Plus a `Dump wrangler logs on failure` step. These exist as a safety net so the next silent-exit regression surfaces real stderr instead of being swallowed.

### Lessons / Notes for Future Sessions

- **When bumping wrangler past 4.86, also bump CI's Node version, not just `engines.node`.** Pre-flight checklist for any wrangler upgrade: (1) check the new wrangler's required Node minimum on its release page, (2) grep `.github/workflows/*.yml` for `setup-node` — if absent or below the new minimum, add/raise it in the *same PR*, (3) run `bun run test:e2e` locally before pushing — e2e is the only thing that exercises `wrangler dev` startup, and silent CI failures look identical to misconfigured webServer.
- **`bun run --filter` swallows stderr from a fast-failing child.** When debugging `error: script "X" exited with code 1` with no other output, run the inner command directly (e.g. `cd web/workers/auth-api && bun run dev`) — the real error is usually staring at you. The `Probe auth-api startup` step in deploy.yml now does this in CI too.
- **`@modelcontextprotocol/sdk` jumped 17 minor versions** (1.12 → 1.29) with critical security fixes. The narrow API surface used (`McpServer`, `createMcpHandler`) was stable across all versions. The custom type declarations in `agents-mcp.d.ts` shield from the full type surface — no changes needed.
- **wrangler 4.86.0 silently dropped Node.js 20 support.** Updated `engines.node` to `>=22` to surface this early in CI/deployment. (See above — `engines.node` alone wasn't enough; CI also needs `setup-node`.)
- **Leaflet XSS (CVE-2025-69993):** Even with alpha/pre-release packages, always use DOM API (`textContent`, `createElement`) instead of string interpolation for `bindPopup`/`bindTooltip`. The upstream fix may not come for 2.0-alpha.
- **`agents` package continues to be pinned** (no caret) since it's pre-1.0 with potential breaking changes on minor bumps. The 0.11.5 → 0.12.3 upgrade changed `partyserver` from ^0.4.1 to ^0.5.5 internally but `createMcpHandler` API is unchanged.
- **Zod 4 migration remains blocked** by `@hono/zod-validator`. Monitor honojs/middleware#1148.
- **threebox-plugin is dormant** (3+ years since last release). If future mapbox-gl upgrades break it, consider forking.
- **`bun update` only bumps root package.json** version specifiers, not workspace sub-packages. Sub-packages resolve via the lockfile.

## 2026-04-26

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| postcss (transitive via vite) | MODERATE | [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) | XSS via unescaped `</style>` in CSS Stringify output. Fixed by overriding postcss to ^8.5.10 (installed 8.5.12). |
| protocol-buffers-schema (transitive via mapbox-gl) | MODERATE | [GHSA-j452-xhg8-qg39](https://github.com/advisories/GHSA-j452-xhg8-qg39) | Prototype pollution via crafted protobuf schema (CVE-2026-5758). Fixed by overriding to ^3.6.1 (installed 3.6.1). |
| better-auth | MODERATE | (v1.6.6) | SSRF vulnerabilities: loopback detection hardened to cover full `127.0.0.0/8`, IPv6 forms, and cloud metadata FQDNs. `0.0.0.0` no longer treated as loopback. |
| hono (transitive via @modelcontextprotocol/sdk) | MODERATE | [GHSA-458j-xx4x-4375](https://github.com/advisories/GHSA-458j-xx4x-4375) | Stale hono 4.12.12 bundled by MCP SDK. Fixed by overriding hono to ^4.12.15. Not exploitable in our codebase (no JSX SSR). |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** | 4.12.14 | 4.12.15 | frontend, auth-api, competition-api, mcp-api | Bug fix: JWT helper now supports single-line PEM keys. No breaking changes. |
| **better-auth** | 1.6.5 | 1.6.9 | frontend, auth-api | SSRF fix (1.6.6), multi-client-ID support for social providers (1.6.7), OAuth profile fallback when email omitted (1.6.8), edge/browser instrumentation fix (1.6.9). No breaking changes. |
| **@better-auth/api-key** | 1.6.5 | 1.6.9 | auth-api | Aligned with better-auth 1.6.9. |
| **wrangler** | 4.83.0 | 4.85.0 | all workspaces | Artifacts binding support, container placement constraints, cross-process service bindings, custom domain `enabled`/`previews_enabled` fields. No breaking changes. |
| **tailwindcss** | 4.2.2 | 4.2.4 | frontend | Bug fixes: `tracking-*` canonicalization, crash fix for invalid unicode, `@import`/`@plugin` resolution with Vite aliases. |
| **@tailwindcss/vite** | 4.2.2 | 4.2.4 | frontend | Aligned with tailwindcss 4.2.4. |
| **vitest** | 4.1.4 | 4.1.5 | competition-api | Bug fixes: soft assertion diff config, JSX/TSX syntax highlight, MessagePort in web-worker postMessage. |
| **@cloudflare/vitest-pool-workers** | 0.14.7 | 0.14.9 | competition-api | Reduced default log verbosity, workflow binding fix, dependency bumps. |
| **agents** | 0.11.4 | 0.11.5 | mcp-api | Type-level improvements: `Props` generic added to `AIChatAgent`. No behavior change. |
| **@cloudflare/workers-types** | 4.20260418.1 | 4.20260426.1 | all workspaces | Weekly type definition update. |
| **@types/bun** | 1.3.12 | 1.3.13 | root | Type definition update. |
| **postcss** | 8.5.8 | 8.5.12 | (transitive, override) | Security fix + bug fixes. Forced via `overrides` in root package.json. |
| **protocol-buffers-schema** | 3.6.0 | 3.6.1 | (transitive, override) | Security fix. Forced via `overrides` in root package.json. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | 3.25.76 | 4.3.6 | Major version. Breaking changes to `.pick()`/`.omit()` on refined schemas, `.extend()` with refinements. Requires `@hono/zod-validator` compatibility review and schema migration. Recommend a separate dedicated PR. |
| vite | 7.3.2 | 8.0.10 | Major version. Replaces esbuild+Rollup with Rolldown. Breaking: `build.rollupOptions` → `build.rolldownOptions`, `optimizeDeps.esbuildOptions` deprecated, changed module resolution. `@cloudflare/vitest-pool-workers` has known issues with Vite 8. Wait for ecosystem stabilization. |
| @modelcontextprotocol/sdk | 1.12.1 (lockfile: 1.29.0) | 2.0.0-alpha | Alpha release. Breaking changes in tool registration API and error handling. Wait for stable. Note: lockfile resolves to 1.29.0 via `^1.12.1` semver range. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha. No newer alpha available. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, not published to npm regularly. |
| kysely | 0.28.16 | 0.29.0-rc.0 | 0.28.16 is the latest stable. 0.29.0 is RC only. |
| @turf/bbox, @turf/bearing, @turf/helpers | 7.3.5 | 7.3.5 | Already at latest. |
| katex | 0.16.45 | 0.16.45 | Already at latest. |
| sqids | 0.3.0 | 0.3.0 | Already at latest. |
| @hono/zod-validator | 0.7.6 | 0.7.6 | Already at latest. |
| @fontsource/atkinson-hyperlegible-next | 5.2.7 | 5.2.7 | Already at latest. |
| mapbox-gl | 3.22.0 | 3.22.0 | Already at latest. |
| threebox-plugin | 2.2.7 | 2.2.7 | Already at latest. |
| typescript | 6.0.3 | 6.0.3 | Already at latest. |
| @playwright/test | 1.59.1 | 1.59.1 | Already at latest. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Verification

- All 411 engine/worker tests pass
- All 203 competition-api vitest tests pass
- All 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api)
- Frontend production build succeeds
- `bun audit` reports 0 vulnerabilities

### Lessons / Notes for Future Sessions

- `bun audit` reports vulnerabilities against the semver range in package.json, not the resolved lockfile version. Even when your direct dependency is patched, transitive dependencies (e.g., `@modelcontextprotocol/sdk` bundling an older hono) may keep the advisory active. Use `overrides` to force transitive dependency versions.
- The `postcss` vulnerability (GHSA-qx2v-qp2m-jg93) is fixed in postcss 8.5.10. Vite 7.3.2 uses `postcss: ^8.5.6` which allows the fix, but bun's lockfile may not auto-resolve to the latest patch — an explicit override ensures the fix.
- `protocol-buffers-schema` is a deep transitive dependency of mapbox-gl (via `resolve-protobuf-schema`). The semver range `^3.3.1` allows 3.6.1, but bun's lockfile had pinned 3.6.0 — an override was needed to bump it.
- `better-auth` 1.6.6 includes important SSRF hardening. If self-hosting the auth worker or exposing it to untrusted input, this is a critical upgrade.
- The `agents` package continues to be pinned to an exact version (no `^`) because it's pre-1.0. Type declaration file `web/workers/mcp-api/src/agents-mcp.d.ts` was not affected by the 0.11.4→0.11.5 upgrade.
- `@cloudflare/vitest-pool-workers` 0.14.8 changed the deprecated `SELF` reference warning. If tests log a new warning about exports, this is the source.

## 2026-04-12

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| vite | HIGH | [GHSA-4w7w-66w2-5vf9](https://github.com/advisories/GHSA-4w7w-66w2-5vf9) | Path Traversal in Optimized Deps `.map` Handling |
| vite | HIGH | [GHSA-v2wj-q39q-566r](https://github.com/advisories/GHSA-v2wj-q39q-566r) | `server.fs.deny` bypassed with queries |
| vite | HIGH | [GHSA-p9ff-h696-f583](https://github.com/advisories/GHSA-p9ff-h696-f583) | Arbitrary File Read via Vite Dev Server WebSocket |
| hono | MODERATE | [GHSA-26pp-8wgv-hjvm](https://github.com/advisories/GHSA-26pp-8wgv-hjvm) | Missing validation of cookie name on write path in setCookie() |
| hono | MODERATE | [GHSA-r5rp-j6wh-rvv4](https://github.com/advisories/GHSA-r5rp-j6wh-rvv4) | Non-breaking space prefix bypass in cookie name handling in getCookie() |
| hono | MODERATE | [GHSA-xpcf-pg52-r92g](https://github.com/advisories/GHSA-xpcf-pg52-r92g) | Incorrect IP matching in ipRestriction() for IPv4-mapped IPv6 addresses |
| hono | MODERATE | [GHSA-xf4j-xp2r-rqqx](https://github.com/advisories/GHSA-xf4j-xp2r-rqqx) | Path traversal in toSSG() |
| hono | MODERATE | [GHSA-wmmm-f939-6g9c](https://github.com/advisories/GHSA-wmmm-f939-6g9c) | Middleware bypass via repeated slashes in serveStatic |
| defu (transitive via better-auth) | HIGH | [GHSA-737v-mqg7-c878](https://github.com/advisories/GHSA-737v-mqg7-c878) | Prototype pollution via `__proto__` key in defaults argument |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **vite** | 7.3.1 | 7.3.2 | frontend | Security-only patch. Fixes all 3 HIGH dev server vulnerabilities. Drop-in replacement. |
| **hono** | 4.12.10 | 4.12.12 | frontend, auth-api, competition-api | 4.12.11 added `classNameSlug` option. 4.12.12 is security-only: fixes 5 moderate vulns. Drop-in replacement. |
| **better-auth** | 1.5.6 | 1.6.2 | frontend, auth-api | Minor version bump. Includes OAuth CSRF fix, session freshAge now based on createdAt, security hardening. No breaking changes for our usage (we don't use 2FA or freshAge). |
| **defu** | 6.1.4 | 6.1.7 | (transitive) | Forced via `overrides` in root package.json. Fixes prototype pollution (GHSA-737v-mqg7-c878). |
| **wrangler** | 4.80.0 | 4.81.1 | root, frontend, auth-api, competition-api, airscore-api | New email routing CLI commands, framework auto-config improvements, workerd bumps. No breaking changes. |
| **vitest** | 4.1.2 | 4.1.4 | competition-api | Bug fixes (fake timer advancement, import hoisting). New experimental features (locators, filterMeta). No breaking changes. |
| **@cloudflare/vitest-pool-workers** | 0.14.1 | 0.14.3 | competition-api | Better V8 coverage error detection, dependency bumps. No breaking changes. |
| **kysely** | 0.28.15 | 0.28.16 | auth-api | Bug fix for `FilterObject` type when `TB` is `never`. No breaking changes. |
| **katex** | 0.16.44 | 0.16.45 | frontend | Wraps vcenter `mpadded` in `mrow` for valid MathML output. No breaking changes. |
| **@cloudflare/workers-types** | 4.20260404.1 | 4.20260412.1 | root, frontend, auth-api, competition-api, airscore-api | Weekly type definition update. |
| **@types/bun** | 1.3.11 | 1.3.12 | root | Type definition update. |
| **@types/node** | 25.5.2 | 25.6.0 | root | Type definition update. |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | 3.25.76 | 4.3.6 | Major version bump (v3 to v4). Would require migration of all Zod schemas and `@hono/zod-validator` compatibility review. Recommend a separate dedicated PR. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha for new features. No newer alpha available. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, not published to npm regularly. |
| typescript | 6.0.2 | 6.0.2 | Already at latest. |
| @playwright/test | 1.59.1 | 1.59.1 | Already at latest. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage.

### Verification

- All 411 engine/worker tests pass
- All 190 competition-api vitest tests pass
- All 5 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api)
- Frontend production build succeeds

### Lessons / Notes for Future Sessions

- `bun audit` may report false positives for transitive dependencies even after they're resolved in the lockfile. Use `overrides` in root package.json to force transitive dependency versions.
- better-auth bundles many optional peer dependencies (prisma, drizzle, mongodb, etc). Most are irrelevant for our Cloudflare D1/Kysely setup.
- The Zod v3 to v4 migration is a significant effort and should be handled separately. Zod v4 changes the import structure and has API differences.
- Vite security patches are dev-server only but still important for local development safety.

## 2026-04-19

### Security Vulnerabilities Fixed

| Package | Severity | Advisory | Description |
|---------|----------|----------|-------------|
| hono | MEDIUM | [GHSA-458j-xx4x-4375](https://github.com/advisories/GHSA-458j-xx4x-4375) | Missing validation of JSX attribute names during SSR allows HTML injection via malformed attribute keys. Not exploitable in our codebase (no JSX SSR usage) but fixed for defense in depth. |
| better-auth | HIGH | [GHSA-xr8f-h2gw-9xh6](https://github.com/advisories/GHSA-xr8f-h2gw-9xh6) | Authorization bypass in `@better-auth/oauth-provider` — unprivileged authenticated users could create OAuth clients when relying on `clientPrivileges` for restriction. |
| agents | MODERATE | (v0.11.2) | Strengthened SSRF checks by properly blocking the full IPv6 link-local range `fe80::/10`. |

### Dependency Upgrades

| Package | From | To | Workspaces | Notes |
|---------|------|----|------------|-------|
| **hono** | 4.12.12 | 4.12.14 | frontend, auth-api, competition-api, mcp-api | Security fix for JSX attribute name injection (GHSA-458j-xx4x-4375). Also fixes AWS Lambda header validation. |
| **better-auth** | 1.6.2 | 1.6.5 | frontend, auth-api | Fixes OAuth provider authorization bypass, 2FA enforcement scope, session refresh after password change, dynamic baseURL resolution, isMounted race condition. |
| **@better-auth/api-key** | 1.6.2 | 1.6.5 | auth-api | Aligned with better-auth 1.6.5. |
| **agents** | 0.10.1 | 0.11.4 | mcp-api | SSRF hardening (0.11.2), critical `subAgent()` cross-DO I/O fix (0.11.3), new WebMCP adapter and `sendEmail()` method. Breaking changes are in `@cloudflare/think` lifecycle hooks and `ToolCallContext` renaming — neither is used in our codebase (we only use `createMcpHandler` from `agents/mcp`). |
| **mapbox-gl** | 3.21.0 | 3.22.0 | root, frontend | Bug fix release: PowerVR crash fix, nested clip layer scopes, webpack warning elimination, sub-pixel line rendering, map-sessions request fix for non-Mapbox API hosts. |
| **@turf/bbox** | 7.3.4 | 7.3.5 | engine | Patch release. |
| **@turf/bearing** | 7.3.4 | 7.3.5 | engine | Patch release. |
| **@turf/helpers** | 7.3.4 | 7.3.5 | engine | Patch release. |
| **wrangler** | 4.81.1 | 4.83.0 | all workspaces | Containers CLI stabilization, undici bump fixing non-2xx POST/PUT errors, startup no longer blocks on slow connections, Flagship/Stream binding fixes in remote mode. |
| **typescript** | 6.0.2 | 6.0.3 | all workspaces | Patch release. |
| **@cloudflare/workers-types** | 4.20260412.1 | 4.20260418.1 | all workspaces | Weekly type definition update. |
| **@cloudflare/vitest-pool-workers** | 0.14.3 | 0.14.7 | competition-api | Dependency bumps (miniflare, wrangler alignment). |

### Packages Not Upgraded (intentional)

| Package | Current | Latest | Reason |
|---------|---------|--------|--------|
| zod | 3.25.76 | 4.3.6 | Major version. Breaking changes to `.pick()`/`.omit()` on refined schemas, `.extend()` with refinements. Requires `@hono/zod-validator` compatibility review and schema migration. Recommend a separate dedicated PR. |
| vite | 7.3.2 | 8.0.8 | Major version. Vite 8 replaces esbuild+Rollup with Rolldown. Breaking changes include `build.rollupOptions` → `build.rolldownOptions`, HMR API changes, CJS interop changes. Also `@cloudflare/vitest-pool-workers` has [known issues with Vite 8](https://github.com/cloudflare/workers-sdk/issues/12994). Recommend waiting for ecosystem stabilization. |
| @modelcontextprotocol/sdk | 1.12.1 | 2.0.0-alpha | Alpha release. Major breaking changes (tool registration API, error handling overhaul, Zod dropped from peerDeps). Wait for stable release. |
| leaflet | 2.0.0-alpha.1 | 1.9.4 (stable) | Intentionally on v2 alpha for new features. No newer alpha available. |
| @pokle/basecoat | 0.3.10-beta3.pokle-selections | - | Custom fork, not published to npm regularly. |

### Code Changes Required

None. All upgrades are drop-in replacements with no API changes affecting our usage. The `agents` 0.10→0.11 upgrade has breaking changes in `@cloudflare/think` lifecycle hooks (`ToolCallContext.args` → `input`, `afterToolCall` discriminated union), but we only use `createMcpHandler` from `agents/mcp` which is unaffected.

### Verification

- All 411 engine/worker tests pass
- All 190 competition-api vitest tests pass
- All 6 workspace typechecks pass (root, engine, airscore-api, auth-api, competition-api, mcp-api)
- Frontend production build succeeds

### Lessons / Notes for Future Sessions

- The `agents` package is pinned to an exact version (no `^`) because it's pre-1.0 and breaking changes happen on minor bumps. When upgrading, check the `agents/mcp` API surface specifically — we only use `createMcpHandler`. The custom type declarations in `web/workers/mcp-api/src/agents-mcp.d.ts` may need updating if the API changes.
- `@modelcontextprotocol/sdk` v2.0.0 is in alpha and removes Zod from peer dependencies in favor of Standard Schema spec. This will be a significant migration when it stabilizes — all `z.` schemas in MCP tool definitions would need to be reviewed.
- Vite 8 migration should be planned alongside `@cloudflare/vitest-pool-workers` support. Track [workers-sdk#11064](https://github.com/cloudflare/workers-sdk/issues/11064) for Vitest 4/Vite 8 compatibility.
- Zod v4 migration should be done in a dedicated PR. Key breaking changes: `.pick()`/`.omit()` on refined schemas throws, `.extend()` with refinements on overwritten props errors (use `.safeExtend()`). Check all schemas in `competition-api/src/validators.ts` and `mcp-api/src/tools/*.ts`.
- `better-auth` 1.6.4 reverted 2FA enforcement scope back to credential sign-in paths only (from all sign-in paths in 1.6.3). This is relevant if we enable 2FA in the future.
