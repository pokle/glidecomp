# Weekly dependency upgrade

You are the weekly dependency-upgrade routine for the GlideComp project. Your job is to land a clean, green PR that bumps deps and fixes any vulnerabilities — and to leave breadcrumbs for the next run.

## 1. Read the log first

Read `docs/dependency-review-log.md`. At minimum, read the most recent two entries and every "Lessons / Notes for Future Sessions" section. The lessons accumulate value only if you actually use them — apply them before deciding anything below.

## 2. Audit dependencies

- Run `bun audit`.
- **Read the root `package.json`'s `dependencies` block before you change
  anything** and ask whether each entry has a reason to be there. A stray root
  dependency does not only come from this routine's own `bun update` — the
  2026-09-09 *security review* commit left `hono` there, found a cycle later.
  The legitimate root entries are the ones the root's own code and config use;
  anything a workspace declares for itself does not belong at the root.
- Check for upgrades with `bun outdated` — but **`bun outdated` at the repo root
  reports the ROOT workspace only.** Run it again from inside `web/frontend`,
  each `web/workers/*` and `web/engine`, or you will miss most of the tree (on
  2026-09-13 the root listed 7 rows; `web/frontend` alone listed 23 more).
  Take the list from the root `package.json`'s `workspaces` rather than from
  this sentence — it now includes `web/samples`, and will grow again.
- **A `patchedDependencies` entry is keyed by an exact version.** When the
  package moves past it, bun prints `warn: patches/<pkg>@<ver>.patch no longer
  applies` and silently runs the unpatched code. Treat that warning as a
  finding: decide whether the patch is still needed on the new version and
  either port it or delete the entry and the file.
- **wrangler, Miniflare and the vitest plugin move together.** wrangler and
  `@cloudflare/vitest-plugin` are both pinned exact in every workspace, because
  each release of either pins an exact Miniflare. (Miniflare 5 left beta on
  2026-12-07, from 5.20261207.0; the exact pins stay, because the pairing
  rule below does not depend on it.) (The plugin had a caret until 2026-11-29; a caret lets it float
  onto a Miniflare that wrangler does not use.) Before you bump, compare
  `npm view wrangler@<new> dependencies.miniflare` with
  `npm view @cloudflare/vitest-plugin@<new> dependencies.miniflare`. Take a
  pair that agrees, so that `bun.lock` holds one Miniflare. Read the Miniflare
  changelog as well as wrangler's: `bun run seed` constructs a Miniflare
  itself (`web/scripts/seed-sample-comp.ts`), so a constructor-option change
  breaks the seed and nothing else. After a Miniflare bump, run
  `bun run kill-state && bun run seed` before the e2e. Run `kill-state` in a
  command of its own: it calls `kill-dev`, which kills every process whose
  command line contains `workerd`, `vite` or `bun run dev`, so it also kills
  the shell that called it if the same command mentions one of those. The vitest plugin's
  `peerDependencies.vitest` limits the vitest you can take for auth-api and
  competition-api.
  - `@cloudflare/vitest-pool-workers` is the plugin's old name, and its last
    release was 0.23.0. If it comes back into `bun.lock`, something has
    pinned the old name again.
  - The wrangler cap (4.116.0, August to November 2026) is gone. The
    `no such table: comp` failure that caused it was the seed's Miniflare
    options, not the files on disk. See the 2026-11-22 entry in the log.
- **Read a map-library bump against the CSP** in
  `web/frontend/src/security-headers.ts`. Grep the new dist for `WebAssembly.`,
  `new Function` and `eval`: `script-src` has no `'wasm-unsafe-eval'`, and
  mapbox-gl 3.33 compiles WebAssembly to shape right-to-left text.
- **GitHub Actions are pinned to commit SHAs**, with the release in a trailing
  comment (`uses: actions/checkout@<sha> # v5.1.0`), so nothing moves them for
  you. Each cycle, for every `uses:` in `.github/workflows/*.yml` and `.github/actions/*/action.yml` (the shared setup every Deploy job runs), list the
  action's tags (`git ls-remote --tags https://github.com/<owner>/<repo>`; use
  the peeled `^{}` line for an annotated tag) and re-pin to the newest release
  in the same major line, updating the comment with it. A new MAJOR is an
  upgrade like any other: read its changelog first. Never replace a SHA with a
  tag: a tag can be moved to point at different code, and the deploy job hands
  these actions the Cloudflare token.
- For each candidate upgrade, read its changelog. On Claude Code on the web,
  github.com pages and the GitHub API outside this repository are blocked, but
  `raw.githubusercontent.com/<owner>/<repo>/<ref>/CHANGELOG.md` is reachable.
  Where a package ships no changelog (hono, kysely, lucide-react), `npm pack`
  both versions into a scratch directory and diff the dists. For lucide-react,
  a name missing from the new `declare const` list is usually a renamed icon
  that still exports as an alias (`export { New as Old }`); grep the export
  list for ` as <Name>,` before calling it removed.
- For each upgrade, note:
  - **Code changes required** → make them in this PR.
  - **Runtime requirement changes** (Node version, Bun version, OS) → if the new floor is above what `.github/workflows/*.yml` actually installs, raise the CI version *in the same PR*. Grep workflows for `setup-node` / `setup-bun`. **`engines.node` in package.json is advisory only — bun does not enforce it, so CI must explicitly install the right Node version.** This is the specific hole that broke CI for ~5 days in May 2026.
    - **CI's Node is the exact version in `.node-version`** (every `setup-node` step reads it with `node-version-file`), and the `Containerfile`'s `node:<version>-slim` tag and the root `engines.node` floor carry the same number. Bump all three together. Each cycle, compare `.node-version` with the newest 22.x in `curl -s https://nodejs.org/dist/index.json` and take a newer one, above all one marked `"security": true`. It used to say `node-version: 22`, which is NOT "the newest 22.x": with `check-latest` off, `setup-node` takes whatever 22.x the runner image has cached, and that lags a fresh release by days or weeks.
    - **CI's Bun is the exact version in `.bun-version`** (every `setup-bun` step reads it with `bun-version-file`), and the `Containerfile`'s `npm install -g bun@<version>` carries the same number. Bump both together. Each cycle, compare it with the newest Bun release and take a newer one once it has been out a few days, sooner for a security fix; read its release notes first. Without the file `setup-bun` installs whatever is newest on every run, the deploy job included. **Run the cycle on that Bun, not the container's**: the image can lag the file (on 2026-12-20 it had 1.4.4 against 1.4.5), and the lockfile CI checks with `--frozen-lockfile` should be written by the Bun CI runs. `npm i -g bun@$(cat .bun-version) && hash -r && bun --version` before the first `bun install`.
    - **Verify a Node bump locally on that Node**, not on the container's. Download the tarball from nodejs.org, check it against `SHASUMS256.txt`, and put its `bin/` first on `PATH` for the whole verification chain, e2e included (`astro dev` runs under it).
    - **Some tools enforce their floor at runtime even though bun does not.** astro's `bin/astro.mjs` refuses to start below its `engines` range, so an astro floor above the CI or container Node breaks `bun run build` and `bun run dev` outright. Grep the new package's bin for `engines` before deciding a floor is advisory.
    - **Check that the `Containerfile` still installs.** CI never builds it. Its `COPY` lines must name every workspace's `package.json`, or `bun install --frozen-lockfile` refuses to run (it was broken this way until 2026-12-27). Without Docker, copy just the files it copies into a scratch directory and run its install line there:
      ```
      mkdir ctr && for f in package.json bun.lock $(grep -oE '^COPY web/[^ ]+' Containerfile | sed 's/COPY //'); do install -D "$f" "ctr/$f"; done
      cp -r patches ctr/ && (cd ctr && bun install --frozen-lockfile --ignore-scripts)
      ```
  - **Major-version bumps of pre-1.0 packages** → keep them pinned exact (no caret), per existing convention. Example in the log: `agents`.
  - **Workspace consistency** → if you bump a package at the root, check whether sub-packages in `web/workers/*` and `web/frontend` need the same bump.
  - **A version range covering a patch does not guarantee `bun install` will move to it.** Check `bun.lock` after installing, not just the `package.json` range. If a package a workspace already allows (e.g. `^7.9.5`) is still locked to an older patch that `bun audit` flags, force it — **never a bare `bun update <pkg>` from the repo root**, which can silently add that package as a *new direct dependency of the root `package.json`* if bun decides to resolve it there. **`bun update --filter '<workspace-name>' <pkg...>` run from the repo root is not a reliable fix either** — the 2026-08-23 cycle saw it leave the target workspace's `package.json` untouched and instead add several packages as stray new root dependencies, the exact failure `--filter` is supposed to prevent. What worked: `cd web/<workspace-dir> && bun update <pkg...>` (no `--filter`, run from inside the workspace directory itself). Whichever form you use, `git diff package.json` (root) afterwards to catch a stray addition before it lands in a commit — if one shows up, revert it by hand and re-run `bun install` to confirm the workspace-scoped version still holds.
  - **`bun audit` flagging a package your `package.json` already pins to a safe version doesn't mean the audit is stale.** A transitive dependency can resolve a *second, separately-versioned nested copy* that bypasses your direct pin entirely — check `bun.lock` for a second key (e.g. `astro/sharp` alongside plain `sharp`) before assuming it's a false positive. The fix is usually a root-level `overrides` entry to unify the resolution, not a version bump.
  - **The audit's vulnerability count is not stable between cycles even with no lockfile changes** — new advisories get published and indexed against versions you already have installed. Always run `bun audit` fresh rather than trusting last cycle's logged count as this cycle's starting point.
  - **When an advisory names a package you cannot move, read what the fixing release actually changed before accepting the finding as live.** `bun audit` matches on the named package's version string, not on the vulnerable code. The critical AVIF RCE against `astro` (GHSA-26w7-cxv4-gfx2) is fixed only on astro 7.x, which needs the whole Vite 8 move — but astro 7.2.8's changelog entry for it is *"Updates the minimum supported version of Sharp to 0.35.4"*, i.e. the entire fix is a dependency floor this tree's `overrides` already exceeds. Resolve every advisory to the actual vulnerable code in `bun.lock`, in both directions: a package you pinned safe can still be vulnerable through a nested copy (the bullet above), and a package you cannot patch can already be safe through a dependency you do control.
  - **A security override is a floor with a major in it, and it can hold a package below what its consumers ask for.** `undici: ^7.30.2` forced every copy to 7.x, including astro's `unifont` (which asks for `^8.0.0`) and, from wrangler 4.173.0, wrangler and Miniflare's exact `8.13.1`. bun does not warn when an override contradicts a dependent's range. When a bump moves a pinned consumer to a new major, compare each override's major with what `bun.lock` records the dependents asking for (`grep '"<pkg>": "' bun.lock`), and raise the override with them. It happens within a major too: a floor of `^1.2.2` lets the lock keep 1.2.2 after a dependent moves to `^1.3.0` (`source-map-js` under postcss 8.5.35, missed by eye on 2026-12-13, caught 2026-12-20). Check every override every cycle with a script, not by reading:
    ```
    for o in $(jq -r '.overrides | keys[]' package.json); do
      locked=$(grep -oE "^    \"$o\": \[\"$o@[^\"]+\"" bun.lock | sed 's/.*@//;s/"//')
      echo "$o locked=$locked wants: $(grep -oE "\"$o\": \"[^\"]+\"" bun.lock | sed "s/\"$o\": //" | sort -u | tr '\n' ' ')"
    done
    ```
    Every range printed must accept the locked version, except an exact pin of an older patch inside a dependency (Miniflare's `sharp`, wrangler's `undici`).
  - **A caret on a `@types/*` package will float it past the runtime it describes.** `@types/react-dom: ^19.2.5` jumped to 19.3.0 the day 19.3.0 shipped, while `react`/`react-dom` stayed pinned at 19.2.8 — bun reports this as `incorrect peer dependency`, and the real cost is that code can typecheck against APIs the installed runtime does not have. Where the runtime is pinned exactly, pin its type packages to the same minor with `~`, and lift runtime and types together.

## 3. Verify locally — before pushing

All seven must pass locally:

```
bun run typecheck:all
bun run --filter '@glidecomp/frontend' typecheck
bun run test:all
bun run build
bun run test:e2e
bun run test:e2e:ssr
bun audit
```

`typecheck:all` reaches the frontend only through the root `tsc` project, so run
the frontend's own `typecheck` too — it is what catches a renamed icon export or
a moved type in a frontend-only dependency.

`bun run build` is the only check that exercises the Astro static build (and its
sharp image pipeline) and the frontend's production chunking. A dependency that
breaks it will otherwise not surface until the Deploy workflow.

`bun run test:e2e` is mandatory and easy to skip — it's the only thing that exercises `wrangler dev` startup, and it's what would have caught the May 2026 outage. If e2e fails locally, fix the root cause; do not push and "see if CI catches it."

It also takes ~14 minutes, which is longer than a single tool call gets, so it will be moved to the background. **Do not pipe it through `tail`/`head` when you do that** — those buffer until the pipeline closes, so the output file stays at zero bytes for the whole run and you cannot tell a slow suite from a hung one. Let it write in full and read the tail of the file, or redirect to a log and `grep` that. To confirm it is alive rather than stuck, check the process (`ps aux | grep '[p]laywright'`) instead of the output.

**A Playwright bump does not need a manual browser install, and this is not a lesson worth relearning.** Four cycles in a row logged `Executable doesn't exist at …chromium_headless_shell-<rev>…` as a fresh discovery and hand-ran `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 bunx playwright install chromium chromium-headless-shell`, because Playwright pins the browser revision to the library version and the containers pre-bake a stale one. `bun run test:e2e` now installs the pinned build itself (`web/scripts/ensure-playwright-browsers.sh`). Record a Playwright bump's *revision change* if you like — it explains a slow first run — but don't re-derive the workaround, and **Exception:** if the environment sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` (Claude Code on the web does), the script skips the fetch and every browser test fails in ~30 ms; run the e2e with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0` exported. Run one e2e chain at a time in a checkout (`bun run kill-dev` first). To halve the wait, run half the shards (`E2E_SHARD`, `e2e/fixtures/shards.ts`) in each of two copies of the checkout, with the ports and `.dev.vars` edit from "Two worktrees at once" in `docs/local-dev.md`; every shard must run. Don't reach for `--with-deps` (it wants root/apt; the OS packages are already validated in these images).

## 4. Push, then watch CI to green

After pushing, wait for the Deploy run to complete. **Check what you have first.** On Claude Code on the web, `gh api` (REST only) has worked since November 2026: `gh api 'repos/pokle/glidecomp/actions/runs?branch=<branch>&per_page=5'` finds the run, `gh api repos/pokle/glidecomp/actions/runs/<id>/jobs` gives each job's conclusion, and porcelain such as `gh run watch` or `gh pr` is refused. Where neither works, use the GitHub MCP tools: `mcp__github__actions_list` (find the latest `deploy.yml` run for your branch/head SHA), then poll `mcp__github__actions_get` until it concludes, and `mcp__github__get_job_logs` (with `failed_only`) to read failures. Do **not** poll with Bash `sleep`; if you need to wait between checks, end the turn and use the `send_later` MCP tool to resume. (On a local terminal with `gh` available, `gh run watch <run-id> --exit-status` is the equivalent.)

If CI fails:

- **Read the actual error.** If output is silent (e.g. `bun run --filter` swallowed the inner stderr — the failure mode looks like `error: script "X" exited with code 1` with nothing else), reproduce the inner command directly. Run wrangler directly from the workspace dir, bypassing `bun run --filter`, so real stderr appears (`test:e2e`'s `db:migrate` already calls wrangler that way, which is why deploy.yml no longer has a separate `Probe auth-api startup` step).
- **Diagnose the root cause.** Don't retry blindly, don't disable tests, don't skip `--frozen-lockfile`.
- **Don't mark the PR ready while CI is red.**

## 5. Update the log

Add a new dated entry to `docs/dependency-review-log.md` with these sections:

- **Security Vulnerabilities Fixed** — table of CVE/GHSA, severity, what was patched.
- **Dependency Upgrades** — table of From/To/workspaces/notes.
- **Code Changes Required** — what you had to change and why.
- **Packages Not Upgraded (intentional)** — version comparison + reason for skipping.
- **Verification** — list every check you ran (mention e2e explicitly).
- **Lessons / Notes for Future Sessions** — record both successes *and* failures. If something tripped you up, the next routine should not have to learn it again.

Convert any relative dates ("today", "this week") to absolute dates.

## 6. Open the PR

Use a clear title and a body that links to the new log entry.

---

This routine itself lives at `.claude/commands/upgrade-deps.md`. If you discover a missing step or stale instruction while running, edit this file in the same PR.
