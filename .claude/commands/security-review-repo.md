# Whole-repo security review

You are the periodic full-repository security review for GlideComp. The built-in `/security-review` skill only looks at pending changes on the current branch — this routine looks at the **whole repo** and is paired with a living memory of findings across rounds.

**That memory is private.** `pokle/glidecomp` is a public repository, so the working log lives in the private repository **`pokle/glidecomp-security`**: `docs/security-review.md` there is the index (findings register, standing scope gaps, review log), with one file per round under `docs/security-review/rounds/`. In this public repository, `docs/security-review.md` lists only findings whose fixes are deployed.

A round produces (a) a new round file and an updated index, committed to `pokle/glidecomp-security`; (b) inline fixes for any **Critical** issues, as a PR on `pokle/glidecomp`; and (c) public rows for findings whose fixes have deployed since the last round.

## 0. What may be public

Before writing anything, know where it may go:

- **An open finding's details — what, where, how — never enter the public repository.** Not in a file, a code comment, a commit message, a PR title, description or comment, or a public issue. This includes a finding fixed in a PR that has not yet deployed: the PR is public from the moment it is opened.
- **If `pokle/glidecomp-security` is not in the session**, attach it (`add_repo`, push access) and clone it. If that fails, STOP and ask the user. Never fall back to writing the log into the public repo.
- **A fix PR on the public repo is worded neutrally**: what the change does ("refuse X unless Y", "cap Z"), not what an attacker could do before it. The bypass, the exploit path and the test that proves the fix go in the private round file.
- **A finding becomes public only once its fix is deployed** (the `master` Deploy workflow is green), as a row in the public `docs/security-review.md`: ID, a plain-English title, the date. Add those rows in the next round's public PR, never in the PR that carries the fix.

## 1. Read the memory first

In `pokle/glidecomp-security`, read `docs/security-review.md` (the index) in
full, then the most recent round file in `docs/security-review/rounds/` in
full, before touching anything else. Both are deliberately small enough to read whole. Only open
older round files when a register row or the latest round sends you there.
From the index take:

- The **Review Log** — the date of the last round and what was in scope.
- The **findings register** — every `SEC-NN` and its current status (`Open` / `Fixed` / `Accepted` / `Closed`). This table, not any round file, is the source of truth for status.
- The **standing scope gaps** (`G-NN`) — the "we said we'd check this next time" items. Prioritise them.
- The **Where to start the next review** section.
- The **area table**: when each area (section 2) was last read from scratch, and the date of the last full pass. If the index has no such table, add it.

Do not re-derive what's already known. The point of the log is that each round builds on the last. The one exception is the area of the round (section 2): read that as if nobody had read it before, and compare it with the register afterwards.

## 2. Plan the scope

Every round has two halves: what changed since the last one (section 3), and **one whole area read from scratch**. A round that reads only the diff never finds what was already there, and gives each part of the code one look, on the day it was new.

### The area of the round

Take the area that has gone longest without a full read, from the table in the private index. Read all of its code, not only the files a finding has named.

| Area | What it covers |
|---|---|
| Storage, quotas and email | Everything that stores a row or an object, charges a budget or sends a message, in every worker, with what it costs when repeated |
| Sign-in and delegated access | Sessions, sign-in codes, API keys, the OAuth provider, mcp-api and the MCP fence |
| Authorisation and visibility | Who may read or change each competition, task, pilot, track and file; hidden competitions; linking an account to a pilot |
| Files and the browser | Every parser, the cost of the engine, the DOM sinks, the service worker, what the server renders |
| Delivery and operations | CI, secrets and what each may do, headers and routes, logs, backups, the domain's DNS and email records |

### The full pass

Once a quarter, or when the user asks for one, read every area in one round. Give each area to a separate reviewer (the Agent tool) with a brief of its own: the area, the questions in section 5, and where the code is. Do not give them the register's open findings or tell them what you suspect, and do not let them see each other's results. Two that find the same thing without knowing is evidence; one that repeats what it was told is not. Then check every result yourself against the code (section 5, "Prove it") before you record it.

### The checklist

Before reading code, write down (in your head or as TaskCreate items) what you intend to cover:

- Every worker under `web/workers/*/src/` (auth-api, competition-api, airscore-api, mcp-api). For mcp-api, check that every route a tool calls is in competition-api's `MCP_ROUTES` fence with the narrowest scope, and that a write's allowed body fields match the scope's consent wording.
- Pages Functions under `functions/api/`.
- Frontend under `web/frontend/src/` — the main UI is a React SPA under `src/react/` (grep it for `dangerouslySetInnerHTML`, ref-based DOM HTML writes, and unencoded interpolation into `href`/`src`/`location.*`); the vanilla analysis page (`src/analysis/**`) and 3D replay (`src/replay/**`) are where `innerHTML`-style sinks still live. Across both: data flow from untrusted files (IGC, XCTask, share-target uploads) and API strings (pilot/team/comp/task names) into the DOM.
- Engine package under `web/engine/src/` — parsers (`igc-parser.ts`, `xctsk-parser.ts`) and any `eval`/`Function`-style constructs.
- Infrastructure: every `wrangler.toml` (especially `[[routes]]` blocks and binding IDs), `Containerfile`, `web/frontend/public/_redirects`, `web/frontend/public/_headers` (if present), `web/frontend/public/sw.js`.
- Delivery pipeline: `.github/workflows/*` — which jobs can reach which secrets, whether third-party actions are pinned, and what an agent-driven workflow (`claude.yml`) can push into a deploy.
- `package.json` + `bun.lock` via `bun audit`, plus a web search for advisories against the main libraries and tools (section 5).

Carry forward the prior round's scope gaps — if the last round flagged "wrangler.toml binding cross-environment audit" or a similar deferred item, do it this round unless you have a reason not to.

## 3. Diff against the previous review

Find the commit referenced in the last round (or the date if no commit is named) and run:

```
git log --oneline <prev-sha>..HEAD
git diff <prev-sha>..HEAD -- '**/wrangler.toml' '**/src/**/*.ts' '**/functions/**'
```

**The clone may be shallow.** If `git log <prev-sha>..HEAD` answers `unknown revision`, the checkout holds only recent history: run `git fetch --unshallow origin` and diff again.

Every new mutating endpoint added since the last round must be checked for: (a) authn middleware, (b) authz middleware, (c) `audit()` call per CLAUDE.md policy, (d) Zod validator with bounded fields. Any new `[[routes]]` block or binding is a new public surface.

**`.github/workflows/` may not be in the working tree.** Some sandboxed review sessions check out the repo without `.github/workflows/` present on disk, so `git diff <rev1> <rev2> -- .github/workflows/deploy.yml` (or any pathspec under it) silently returns *empty* instead of erroring — it looks identical to "no CI change happened" even when one did. `git show <rev>:<path> | wc -l` still works (reads from the object database, not the working tree), so if `--stat` (no pathspec) shows a change under `.github/` but a pathspec'd `git diff` shows nothing, diff the two blobs directly: `diff <(git show <rev1>:.github/workflows/deploy.yml) <(git show <rev2>:.github/workflows/deploy.yml)`.

## 4. Re-walk every prior finding

For each prior `SEC-NN`, open the file/lines cited and verify the current state. Reading that the fix is still there is half of it. The other half is to **try to get round it**: the same act by another route, another role, another encoding, a different order of requests, or with the state it relies on changed first. Do this for every High and Critical fix in the area of the round.

Test the reasons too. A finding is left open, accepted or given a low rating for a reason: it needs an account, the numbers are small, another control catches it. Check that each reason is still true. A reason that has stopped being true changes the rating. (Findings the owner has accepted by design stay accepted. If the reason has changed, tell the owner; do not re-open them yourself.)

Three outcomes:

- **Fixed** — confirm the fix is still in place; if so, mark it Fixed in the new round's status table and stop re-checking it next round only if it's a structural fix (an allowlist, a deleted code path). One-line patches should keep being re-checked.
- **Open** — restate it in the new round's status table, with a fresh line/file reference if the code moved.
- **Regressed** — the fix was reverted or worked-around. Treat as a fresh High-or-above finding and call it out in the executive summary.

## 5. Look for new issues

### Four questions

Ask these of every route, table, object key and loop you read:

1. Can this row, object or message be made without limit, by anybody, whichever way they are signed in? A limit on callers with no account says nothing about callers with a free one, an API key or a connected assistant.
2. Is this keyed by something a person typed, or something public? Then whoever types it first, or types it again, holds it.
3. What does this loop cost on a file made to be slow?
4. Is the value a check returns still safe where it is used? A check on one form of a value says nothing about the form that is stored, joined or rendered.

### Prove it

A suspicion is not a finding until you have run it. Write a test in the worker's own test suite, or a script against a local copy, that shows the bad outcome, and record what it printed in the private round file. If it does not happen, say what stops it. Never try one on production.

**Time the expensive paths.** For each parser and each engine entry point that takes a stranger's file, build the worst file the upload limits allow, and time it. Then double its size and time it again: twice the time is linear, four times is quadratic. Do the same for a request that reads many rows or files. Compare the result with the Worker's CPU and memory limits.

### Check the promises

List what the site says it does to keep people safe: in emails, the interface, the legal page, `docs/`, code comments and refusal messages. For each, find the code that does it, and run it. A promise with no code behind it is a finding, because people decide what to do by it.

### The categories

Run static analysis with the full set of categories in mind. The list below is non-exhaustive — use your judgement, but at minimum cover:

- **Authn / authz**: every mutating route guarded by `requireAuth` + (where appropriate) `requireCompAdmin` / `authorizeStatusMutation`. No header- or cookie-based "trust me, I am user X" backdoors. Pay particular attention to any worker bound to a public `[[routes]]` pattern — if it trusts an internal-only header, that's a SEC-10-class bypass. Every task, pilot, track, status or manual-flight id taken from a URL or body must be bound to the competition the route gated (a `comp_id = ?` join or a prior lookup that 404s on a mismatch): ids are sequential and public, so a gate on the URL's competition says nothing about a child id that belongs to another.
- **Library-mounted surfaces**: auth-api hands `/api/auth/*` to Better Auth only for the endpoints listed in `web/workers/auth-api/src/endpoints.ts` (SEC-55). On any `better-auth` / `@better-auth/*` bump, list the library's endpoints (`grep -rho 'createAuthEndpoint("[^"]*"'` over its `dist/`) and check that nothing new is served, and that a listed endpoint has not grown a new input (a sign-up `name`, an `image`).
- **Account-level brute force**: per-IP limits are not account protection — Better Auth buckets IPv6 per /64, and a free /48 is 65,536 of those. Any endpoint that checks a guessable secret needs a per-account failure budget enforced BEFORE the library acts, and must not mint a fresh secret on a request it has throttled (SEC-56). Model the attacker as distributed.
- **Anonymous writes to the shared database**: every worker writes to the same D1, so anything an unauthenticated caller can store needs a per-row size cap AND a global ceiling, not only a per-IP rate limit. Multiply the per-address budget by the addresses in a /48 and by the row size, and compare with D1's database size limit.
- **CORS**: no reflective `Access-Control-Allow-Origin` paired with `credentials: true`. Allowlist matches the actual production + preview hostnames.
- **Input validation**: Zod schemas on every body, with bounded string/array/JSON sizes. No `z.record(z.unknown())` on stored fields.
- **SQL**: every query parameterised via `.bind(...)`. No string concatenation into SQL.
- **File uploads**: size cap on compressed *and* decompressed payload, content-type / magic-byte check, per-route cap not just the global Workers ceiling.
- **DOM sinks**: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, and in the React tree `dangerouslySetInnerHTML` — every interpolation must be escaped or come from a trusted constant. In JSX, also check URL-valued attributes (`href`/`src`) built from untrusted data: JSX blocks quote-breakout but not `javascript:` schemes or unencoded params.
- **Secrets**: no hard-coded keys in source or `wrangler.toml` (only env refs). API-key prefixes preserved (`glc_`).
- **Headers**: `_headers` file on Pages with CSP, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`. HSTS at the zone level (note for operator).
- **Audit logging**: every mutating handler calls `audit()` with `describeChange()`-style descriptions. No secrets or full emails in audit payloads.
- **Service bindings**: internal-only headers must be unreachable from public routes. Check every worker's `wrangler.toml` for `[[routes]]` against the trust model.
- **Text from outside that reaches an agent**: any routine or workflow that reads text a stranger can write (log lines, issues, comments, web pages, dependency changelogs) and holds a write credential is in scope every round. Follow that text to every place an `on:` trigger in `.github/workflows/` reads it, and check what each credential along the way may do.
- **Dependencies**: run `bun audit` and record the result. If it flags something, fix in this PR.
- **Advisories `bun audit` does not see**: search the web for advisories and incidents published since the last round against the libraries and tools the site runs on: better-auth, hono, jose, react, react-aria-components, vite, astro, dompurify, lit-html, mapbox-gl, three, pdf-lib, kysely, wrangler and workerd, Node and Bun (the versions in `.node-version` and `.bun-version`), and the GitHub Actions in `.github/`. Search too for npm supply-chain waves (compromised maintainers, worms) and hijacked action tags. Compare each with the locked version (`grep '"<pkg>@' bun.lock`), and for a compromised-package wave check whether the lockfile ever resolved a named version (`git log -S'"<pkg>@<version>"' -- bun.lock`). Sources often disagree on version ranges: call a package unaffected only when its locked version is above the highest fixed version any source gives. Record the table in the private round file.

## 6. Fix Critical issues in this PR

Any new finding rated **Critical** (exploitable now, user data or auth at risk) must be fixed inline as part of this PR. Add a regression test where the test surface allows it (e.g. miniflare-level test for an authn bypass; helper-level test for a parser cap). Do not defer Critical fixes to a follow-up PR.

For **High** findings, fix them in this PR if the diff is small and obvious; otherwise record a follow-up in the private index (never a public issue) and call out the deferral in the executive summary.

For **Medium / Low / Info**, document them and let the next round close them — do not let scope creep block the review PR from landing.

If you do fix a finding inline, mark it in the doc as `~~Open~~ **Fixed (<date>, this PR)**` with a short resolution note pointing at the new file/lines, exactly as the prior rounds did for SEC-01, SEC-10, SEC-11, SEC-12, SEC-14.

## 7. Write the round file and update the index (private repo)

In `pokle/glidecomp-security`, create `docs/security-review/rounds/<YYYY-MM-DD>.md` (never rewrite an earlier round file — they are history; a second round on the same day is `<YYYY-MM-DD>-ii.md`). Start it with the same two-line archived-round preamble the existing files carry, then:

- **Methodology** — which area you read from scratch, what else you read, what you ran (`bun audit`, diffs, timings), and what you explicitly did *not* do.
- **Executive summary** — one paragraph. Lead with the worst new finding. If `bun audit` was clean, say so. If you fixed Critical issues inline, say so.
- **New findings** — one section per `SEC-NN`, severity-tagged, with Files / Evidence / Impact / Remediation. Number continuing from the register's highest.
- **Status changes** — only the prior findings whose status this round moved (with file:line if the finding's code moved). Do NOT restate the full register.
- **Re-checked but no change** — short list of categories you walked and found clean, so the next round knows you covered them.

Then update that repo's `docs/security-review.md` (the index) in the same change:

- Add one **Review Log** line (short headline + link to the round file).
- Update the **findings register** rows whose status moved; add rows for new findings.
- Update the **area table**: this round's date beside the area it read from scratch, or beside every area after a full pass.
- Update the **standing scope gaps**: strike closed gaps with the closing round (keep the `G-NN` id — never renumber or reuse), append new gaps at the next free id.
- Replace the **Where to start the next review** section wholesale: the commit you reviewed up to, the prioritised open items, anything that needs verification on a live deploy.

Convert any relative dates ("today", "last week") to absolute dates before writing.

Finally, in the **public** repo's `docs/security-review.md`, add a row for each finding whose fix has deployed since the last round. Check the Deploy run on `master` rather than assuming a merge deployed, and read its job steps: a run can be red at a later verification step while every deploy step succeeded (or the reverse), and the two mean different things.

## 8. Verify locally

```
bun run typecheck:all
bun run test:all
bun audit
```

If you wrote regression tests for an inline fix, run them too. Don't push with red tests.

## 9. Open the PRs

**Private, `pokle/glidecomp-security`.** Title: `Security review (<YYYY-MM-DD>): <one-line headline>`, the headline being the worst finding (e.g. `SEC-NN critical authn bypass + N new findings`). Body: a short summary of the round, the new SEC-NN IDs, which were fixed inline, and a link to the round file. If a Critical was fixed inline, spell out (a) what the bypass was, (b) how the fix closes it, (c) the regression test that proves it stays closed.

**Public, `pokle/glidecomp`**, only if the round changes code or adds public rows. Title: `Security hardening (<YYYY-MM-DD>)`. Body: what each change does, in neutral terms (section 0), the verification you ran, and the preview URL. No open-finding detail, and no description of what an attacker could have done. Merge it promptly: until it deploys, the fix is visible in public while the hole is still open.

---

This routine itself lives at `.claude/commands/security-review-repo.md` in the public repo, so keep it to method: no findings, and no detail that only makes sense with one in mind. If you discover a missing step or stale instruction while running, edit this file in the round's public PR.
