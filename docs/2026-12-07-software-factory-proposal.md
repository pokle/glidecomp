# The factory keeps the promises; the owner makes them

*Research and proposal as of 7 December 2026, against master `f7ff858`.
Revised the same day, after the owner found the talk that the idea of
promises came from (section 1.1). Nothing in the code was changed. This is a
point-in-time snapshot. Every decision it asks for is the owner's.*

The idea of promises is Justin McCarthy's, from his talk at the AI Engineer
Code Summit in November 2026. His argument fits GlideComp closely. A factory
is the wrong tool for a new idea, because "most of the time we don't know
what we want". It is the right tool for a product that people already use.
There the work is to keep the promises already made, and to make the product
"better, faster, and cheaper over time" without trading one promise for
another.

So this proposal does not put new features through a factory. The owner
keeps inventing features in sessions, as now. The factory runs in the
background and keeps the promises of everything already shipped.

GlideComp is a long way there. Agents write all of the code. Of the 100 most
recently closed pull requests, 99 merged between 15 November and 6 December,
on 19 different days. Eight required checks gate `master`. Background loops
already run for two goals: "safer" (a weekly security review and a weekly
dependency upgrade) and "current" (a monthly standards check, and two data
refreshes).

It lacks five things:

1. **A list of promises**, each with what keeps it and a signal that shows
   it. CLAUDE.md holds more than 30 standing rules, most with the incident
   behind them. No list says, in a pilot's or an organiser's words, what
   GlideComp promises.
2. **Feedback from production.** Logs are on, but nothing looks at
   production between deploys, and nothing sends an alert.
3. **Feedback from customers.** The product has no way to report a problem
   or ask for something. All 26 open issues were opened by the owner. The
   tree holds no usage figures.
4. **A check of each change against every promise**, not only the one the
   change is about. The session that writes a change is the one that checks
   it.
5. **Loops for "faster" and "cheaper".** Both are done by hand, now and
   then.

McCarthy's warning is about items 2 and 3: "if you cut that feedback leg,
you're just going to amplify noise." Those are GlideComp's two cut legs.
They come first in the staging, before any new automation.

I listed 26 standing promises from the code, the docs and the public pages
(section 3). Thirteen are held by a test that fails when the promise breaks.
Nine are only stated. One is broken today and has an open issue. The split
is clear: the engineering promises (scoring, security, a hidden draft) are
locked, and the service promises (being there, listening, telling the truth
about ourselves) are not.

## Contents

1. What the research says
2. Where GlideComp stands
3. The promises
4. The model
5. Risks
6. Stages
7. Decisions for the owner
8. Sources, and what I could not confirm

---

## 1. What the research says

### 1.1 The promise idea: Justin McCarthy's brownfield factory

The talk is "Brownfield factories keep the promises you already made" on the
summit's schedule, and "Stop Building Software Factories" on YouTube.
McCarthy is the founder and CEO of Diffusion. He gave it on 12 November
2026. The quotations below are from the summit's transcript, which is
machine-generated and says that "recognition errors remain".

- **What a promise is.** "Feature is a promise. The cost and price of a
  thing is a promise." Security is one too. A promise is "some guarantee,
  some aspect, some priority, and some dimension within the product that we
  value."
- **Why "stop building software factories".** New work is discovery: "most
  of the time we don't know what we want, or at least a lot of the time
  we're creating something new." He calls the title "a little bit tongue in
  cheek here, but also serious". A factory belongs on brownfield work,
  "something that we're already being paid for".
- **Where the promises are found.** In the running product: what customers
  use, "everything they're saying about it, maybe even the support tickets".
  He adds that "everything you need to know to loop the stability of that
  system is just built into the runtime".
- **A loop needs its feedback.** A loop takes "an input and an output" and
  feeds it back. He warns: "if you cut that feedback leg, you're just going
  to amplify noise."
- **No trades between promises.** The aim is "a Pareto equilibrium where
  you're not trading faster for cheaper or trading safer for faster".
- **It runs in the background.** The work is "happening 24-7 because there's
  always something to worry about". The factory "should be background and
  should be keeping those promises for me". "Better" is the hard one,
  because it "may involve more of your judgment and taste".
- **It should be small.** His early loops were "a real Rube Goldberg
  contraption", and now "the skills are getting shorter". Of standing a
  brownfield factory up "on all your existing commitments", he says: "I find
  that this takes like a week."
- **What comes next.** He says that "our brownfield factory can't build the
  moat". He proposes a "demand factory" fed by a "high volume of
  high-quality signal coming in from customers", and says: "I don't know
  what a demand factory is."

The talk does not cover three things. It says nothing about review, merge or
deploy. It gives no mechanism for the rule against trades. It does not name
tests or evaluations. Those parts of this proposal come from the sources in
1.2, and from the owner's own rule that every change is reviewed against the
promises.

What the talk changes in this proposal:

| The talk says | So this proposal |
|---|---|
| A factory is for brownfield work | Keeps new features out of the factory. The owner makes a promise; the factory keeps it (4.1) |
| A feature is a promise | Lists feature promises beside the standing ones (3.2) |
| Promises are found in the running product | Adds a count of real use to the monthly audit (4.5) |
| A loop needs a signal fed back | Gives each promise a signal, and connects the two cut feedback legs first (3.3, stage 1) |
| No trades between promises | Adds a scorecard to each pull request, and makes any trade the owner's decision (4.2) |
| Faster, cheaper, safer, in the background | Adds loops for "faster" and "cheaper" beside the ones that exist (4.5) |
| The loops should get shorter | Reuses the routine shape the tree already has, and retires a loop that finds nothing (4.5) |

### 1.2 The other sources

"Software factory" has no fixed meaning. The useful definitions agree on one
point: the product of the engineer's work is the production line, not the
code.

| Source | What it says | What GlideComp takes from it |
|---|---|---|
| Dan Shapiro's five levels, as summarised by Simon Willison | Level 3: the human is "full-time code reviewer". Level 4: the human works on specs and plans and "the agents do the work". Level 5, the dark factory: "a black box that turns specs into software", and nobody reviews the code. | GlideComp is at level 4. The question is which kinds of change may run at level 5. |
| StrongDM's Software Factory (its page is signed Justin McCarthy, February 2026) | Two rules: code "must not be written by humans" and "must not be reviewed by humans". Validation replaces review. A *scenario* is an end-to-end user story "often stored outside the codebase", like a holdout set, because tests kept with the code "can be lazily rewritten to match the code". Stated spend: "$1,000 on tokens today per human engineer". | The holdout idea, and judging by observable behaviour. Not the spend, and not the ban on review. |
| OpenAI, "Harness engineering" | The repository's `docs/` directory is "treated as the system of record". `AGENTS.md` is "the table of contents", not "the encyclopedia". Architecture and taste are enforced by "custom linters" and "structural tests", and their error messages carry the remedy. Background agents do "garbage collection" and open small pull requests. Merge gates are minimal, which the authors say "would be irresponsible in a low-throughput environment". | GlideComp already works this way: CLAUDE.md is a map into `docs/`, and guard tests hold the rules. The caution about merge gates applies to us. |
| Addy Osmani, "Software Factories, Light and Dark" | A lit factory keeps the lights on "where judgment lives". He states: "you can only hand a loop as much autonomy as you can cheaply and reliably verify." A loop earns full automation only if the check "is cheap, runs at high frequency, and relies on something that can't be easily faked out". He reports, secondhand, a dark factory that ran four months and needed "painstaking manual debugging". The damage was "quiet and late". | The rule for the lanes in section 4.3. |
| PostHog, "Can software factories actually work?" | Agents write about 70% of their pull requests, and humans still skim at least 80%. Unit tests alone are "not enough". Guardrails must "assume failure". Passing tests carry "no penalty for eroding codebase maintainability". | Keep a human sample even of the changes that merge themselves. |
| Checkly, "Your software factory stops at deploy" (a vendor post) | Most factories "fail to close the loop". A failed production check should start an agent run that ends in a draft pull request. | The watch in section 4.5. |
| SHIP, "How to build an AI software factory" (a vendor post) | Auto-merge "stays off until you turn it on". Widen "one direction at a time". In their own study of 260 runs, 5 passed every gate and were still incomplete. | The staging in section 6, and the monthly sample. |
| `erifsx/software-factory`, after Rob Yates's Trellis | Agents work inside "a small set of guardrail files that only humans may change". A change to them needs the owner's cryptographic signature. An audit after each merge opens an issue if an unsigned change landed. | The frame in section 4.6. |

**What not to copy.**

- *No human review at all.* A wrong score at a live competition is expensive,
  and often only a person can see that it is wrong. Scoring, access and
  privacy stay lit.
- *The spend, and "24-7" taken literally.* GlideComp runs on a Claude
  subscription and a $5 Workers plan. Here the deterministic watch runs
  around the clock, and the agent loops run daily to monthly.
- *An LLM's opinion as the gate.* At our size a Playwright spec that passes
  or fails is cheaper and cannot be argued with. Section 4.5 keeps one use
  for a model's opinion, as a report and never as a gate.

---

## 2. Where GlideComp stands

| Part | Today | State |
|---|---|---|
| Making promises | The owner and a Claude Code session, in conversation. Standing decisions are recorded in CLAUDE.md and `docs/`. | By hand, well recorded. It stays this way |
| Checks at each change | Eight required checks: `Test` (unit tests and typecheck over 330 test files, plus the scoring-note check), five e2e shards over 68 specs, the SSR e2e, and `Deploy` with its smoke test. No required review. | Strong locks, **no second reader, no scorecard** |
| Ship | Every push deploys a preview. A merge to `master` deploys the Workers and Pages, applies D1 migrations, then runs `web/scripts/smoke-test.sh`. | Automatic |
| Feedback from production | Workers logs, traces and Issues are on, and kept for 7 days. [docs/observability.md](observability.md) says: "Turning logs on does not send any alert." No uptime check. | **Cut** |
| Feedback from customers | None in the product. 26 open issues, every one opened by the owner. `.github/workflows/claude.yml` answers `@claude` on an issue or a pull request. No usage figures: [an October research document](2026-10-22-mobile-app-vs-web-research.md) notes that the repository "holds no analytics or user research". | **Cut** |
| Loop: safer | Security review, weekly. Dependency upgrade, weekly. | Automatic |
| Loop: current | Standards check, monthly. CIVL rankings, daily. Base map, monthly. | Automatic |
| Loop: faster | By hand: `docs/performance-investigation-2026-07.md`, `docs/2026-09-26-workers-performance-review.md`, the `benchmark-engine` skill. | By hand |
| Loop: cheaper | By hand: for example [#962](https://github.com/pokle/glidecomp/pull/962), a cheaper base map. | By hand |
| Learning | Each routine keeps a log with a "Lessons" section. An incident becomes a rule in CLAUDE.md, and often a test. | A strong habit, by hand |

A routine here means a scheduled Claude Code task that runs a command from
`.claude/commands/`. The three routines' last runs all succeeded.

Three patterns already in the tree are the factory's building blocks. The
proposal reuses them and invents little:

- **The routine shape.** `/standards-check`, `/upgrade-deps` and
  `/security-review-repo` share one shape: read the log, run the check, land
  one green pull request with every safe change, raise one issue for each
  decision that is the owner's, and write down the lessons. The standards
  routine even lists what is "safe to PR" and what is "the owner's call".
- **The register.** `docs/standards/registry.json` lists each standard, the
  edition followed, where it is stated and how to check it.
  `web/scripts/standards-check.test.ts` fails if an entry is incomplete or
  names a path that is gone.
- **The owner table.** Part 6 of [docs/interaction-guide.md](interaction-guide.md)
  lists each pattern with its owner in code and its test. It marks "None"
  where a pattern "depends on each page remembering", and says: "Close those
  first." That table is a promise register for one subject.

Other facts that shape the model:

- **One GitHub identity.** The weekly routine's pull request
  ([#963](https://github.com/pokle/glidecomp/pull/963)) is authored by
  `pokle`, like all of the last 99 merges. GitHub does not let an author
  approve their own pull request, which is why branch protection requires 0
  approvals. So GitHub cannot today tell the owner's decision from an
  agent's action.
- **`master` allows force pushes**, and its rules do not apply to
  administrators.
- **At about 30 merges a week**, I infer that a person does not read every
  line. If that is right, part of the work already runs with the lights off,
  with no list of which part.
- **A promise the code knows is broken.**
  [#802](https://github.com/pokle/glidecomp/issues/802): the submit form
  promises an email for every submission, and a pilot with no email on the
  roster gets none. It has been open since 1 November, labelled
  `enhancement`.
- **A promise audit done by hand.**
  [#798](https://github.com/pokle/glidecomp/issues/798) lists every claim in
  the marketing copy against what is true on a phone. It is exactly a
  scheduled promise check, done once by hand.
- **A check that nobody has.**
  [#291](https://github.com/pokle/glidecomp/issues/291) has asked for an
  automated accessibility check since July: "there is still no check that
  would notice". No axe, Lighthouse or size-budget tool is in the tree.
- **A rule the agent cannot see.** CLAUDE.md sends writers to a
  `simple-english` skill. `.claude/skills/` does not hold it, so a cloud
  routine cannot load it. OpenAI's line applies: "What Codex can't see
  doesn't exist."
- **No backup is documented.** I found no mention of a backup or a restore
  test in `docs/` or in any `wrangler.toml`. D1 keeps its own short history;
  I did not check what covers the IGC files in R2.

---

## 3. The promises

A promise is one sentence that a pilot, an organiser or a reader could hold
us to. An engineering rule serves a promise. "Every mutation is
audit-logged" is a rule. "A score never changes in silence" is the promise
it serves.

Each promise in the register carries seven things:

1. **The sentence**, in the words of the person it is made to.
2. **Who it is made to.**
3. **The guard at each change**: what stops a pull request from breaking it.
4. **The guard on a schedule**: what notices that it broke in production, or
   that the world moved.
5. **The signal**: a number that shows how well it is kept, where one
   exists, and the range that counts as kept (3.3).
6. **The evidence**: where anyone can see it is being kept.
7. **Its strength**, one of four:

| Strength | Meaning |
|---|---|
| **Locked** | A test or a CI step fails when the promise breaks. |
| **Reviewed** | Something reads each change for it. Today that is the authoring session and a checklist. |
| **Patrolled** | A routine checks it on a schedule. |
| **Stated** | It is written down. Nothing checks it. |

### 3.1 Standing promises

These hold across every feature. The owner's six are rows 9, 7, 11, 21, 22
and 23. The other rows are mine to propose and the owner's to word.

| # | Promise | Guard at each change | Guard on a schedule | Strength today |
|---|---|---|---|---|
| | **Your score** | | | |
| 1 | A score follows the published FAI formula. | Engine tests; `check:scoring-note` in CI; the derived engine generation | Standards check, monthly | Locked. The replay over the archive (`audit-scoring-change.ts`, `verify-airscore-parity.ts`) runs by hand |
| 2 | You can check every point yourself. | Report card rules (a)–(d); `e2e/report-card.spec.ts` | None | Locked for the sections that exist |
| 3 | A score never changes in silence. | `audit()` and `bumpAndRevalidateScores()` in each handler; `e2e/scoring-mutations.spec.ts`; a published note for each engine change | Security review reads new routes, weekly | Partly locked. No test finds a new route that forgets |
| 4 | Everyone is scored by the same rules. | `trackPlacementRefusal()`; `track-day-doors.test.ts` | None | Locked |
| | **Your track and your name** | | | |
| 5 | A track you hand in is not lost, and is not filed under someone else. | `outbox.test.ts`; the submission specs; `identity_ambiguous` | None | Locked. Nothing watches failed submissions in production |
| 6 | You are told when a track is filed under your name. | `track-notice-email.ts` | None | **Broken** for a pilot with no email ([#802](https://github.com/pokle/glidecomp/issues/802)) |
| | **Your data and your safety** | | | |
| 7 | We hold as little personal data as we can, and we say what is public. | The legal page | None | Stated. Nothing ties the privacy policy to the code |
| 8 | A draft competition stays hidden. | `hiddenFromViewer()`, `hiddenFromCaller()`; `e2e/hidden-comp-share-link.spec.ts` | Security review, weekly | Locked and patrolled |
| 9 | The service is secure. | `html-sinks.test.ts`; Trusted Types; actions pinned by SHA | Security review and dependency upgrade, weekly | Locked in places, and patrolled |
| 10 | An assistant or an API key does only what you allowed, and says so in the log. | `MCP_ROUTES` and its two tests | Security review, weekly | Locked and patrolled |
| | **Using it** | | | |
| 11 | It is easy to use, on a phone first. | The interaction guide and its tests; the `mobile` Playwright project | None | Locked where Part 6 names a test. "None" rows are remembered. Ease for a first-time user is never tested |
| 12 | Everyone can use it (WCAG 2.2 AA). | The guide's Part 7 checklist; `accent-text.test.ts` | Standards check (the WCAG version) | Reviewed. No automated check ([#291](https://github.com/pokle/glidecomp/issues/291), [#659](https://github.com/pokle/glidecomp/issues/659)) |
| 13 | It works where pilots are: a weak signal, an old link, no JavaScript. | `e2e/submit-outbox.spec.ts`, `transient-api-failure.spec.ts`, `not-found-suggestions.spec.ts`, the SSR e2e | None | Locked |
| 14 | What we say about ourselves is true: the docs, the copy, the marketing. | `api-doc-coverage.test.ts` and `e2e/api-doc.spec.ts` for the API doc only | `/sync-docs` exists but is not scheduled | Stated, except the API doc |
| 15 | We say what we do not know. A forecast is not a record, a missing altitude is not zero, and a failed request is not an answer. | A test for each rule | None | Locked |
| | **Being there** | | | |
| 16 | It is there on competition day. | CI; the smoke test after each deploy | None | Stated. No uptime check and no alert |
| 17 | It is fast on a phone on mobile data. | None | None | Stated. Performance reviews are one-off documents |
| 18 | The record is kept. Results and tracks are not lost. | None | None | Stated. No backup or restore test is documented |
| 19 | You can take your data with you. | The results record tests (`scores.pdf`, `scores.zip`, `scores.csv`) | None | Locked |
| 20 | A link keeps working. | Slugs with ids; `NotFound.tsx`; the 301s in the SSR Function | None | Locked |
| | **Listening** | | | |
| 21 | A problem has somewhere to go, and gets an answer fast. | None | None | Stated. `SECURITY.md` covers vulnerabilities; an email address on the legal page covers the rest |
| 22 | A request gets a yes, a no or a "not yet", with the reason. | None | None | Stated. The oldest open issue is from July |
| | **Keeping up** | | | |
| 23 | We keep up with the standards we follow: GAP, IGC, WCAG, OAuth, MCP. | The register test | Standards check, monthly | Patrolled |
| 24 | Dependencies and outside data stay current. | None | Dependency upgrade, weekly; CIVL, daily; base map, monthly | Patrolled |
| 25 | It stays free, and it stays open source. | None | None | Stated. Nothing watches the cost against the Workers plan |
| 26 | We use other people's data on their terms. | Comments in the workflows (CIVL polled politely, Protomaps not hotlinked) | None | Stated |

Count: 13 locked or partly locked, 1 reviewed, 2 patrolled only, 9 stated, 1
broken.

### 3.2 Feature promises

"Feature is a promise." Each thing a person can do with GlideComp is a
promise that they can still do it tomorrow. These are mostly locked already,
because the e2e suite is arranged by subject. The register would name each
one beside its spec. Stage 0 lists them from three places: the homepage and
the other content pages, the main flows in
[#376](https://github.com/pokle/glidecomp/issues/376), and the shard lists
in `e2e/fixtures/shards.ts`.

| Family | Where we say it | Held today by |
|---|---|---|
| Run a competition: create it, set waypoints and tasks, manage pilots, statuses and penalties | The homepage: "The scoring runs itself" | The `organiser-comp`, `organiser-pilots` and `organiser-tasks` shards |
| Do all of that from a phone | The marketing copy ([#798](https://github.com/pokle/glidecomp/issues/798)) | The `mobile` project, for the specs listed in `e2e/fixtures/mobile.ts` |
| Hand in a track, with or without an account | The homepage: "Pilots upload their own tracks" | The submission specs in `public-and-pilot` |
| Read the scores and check every point | The homepage: "Every score explained" | `report-card.spec.ts`, `comp-detail.spec.ts`, `results-record.spec.ts` |
| Learn from the analysis and the replay | The homepage: "Everyone flew the same air. Why were they faster?" | The `maps-and-analysis` shard |
| Use your own instrument and XCTrack | The homepage FAQ | Engine parser tests; `task-qr-page.spec.ts` |
| Let your own assistant read your competitions | `/assistant` | `mcp.spec.ts`; the fence tests |

#376 asks: "Do we test the main flows?" The register answers that question
once, and a test keeps the answer true: every feature promise names a spec
that exists.

A feature promise can also be withdrawn. A feature that the monthly count
(4.5) shows nobody uses is a promise that costs effort to keep. Withdrawing
it is the owner's decision.

### 3.3 Signals

A guard says pass or fail. A signal says how far from failing, and which
way it is moving. Not every promise has a number. These do:

| Promise | Signal | Where it comes from | Exists? |
|---|---|---|---|
| 1 | Mean and largest point difference against published AirScore results | `verify-airscore-parity.ts` over the archive | By hand |
| 5 | Share of track submissions that got a 5xx or no answer | Workers invocation logs | Logged, not read |
| 9 | Open findings and their age; `bun audit` count | The security log; the weekly routine | Yes |
| 12 | Accessibility violations on the pages in `e2e/fixtures/mobile.ts` | A new e2e spec | No |
| 16 | Share of checks that production answered; errors per day | A new watch; Workers Issues | No |
| 17 | Time for a task to score; script weight of the public pages; slowest routes | `bench-task`, `bench-analysis`; the build output; traces | Partly, by hand |
| 21, 22 | Time to the first answer; open items and the oldest | The report store; GitHub issues | No |
| 24 | Outdated dependencies and their age | The weekly routine's log | Yes |
| 25 | The month's Cloudflare and Mapbox usage against the plan | The providers' usage figures | No |

Each signal records its own noise. A benchmark varies from run to run, and a
difference inside that band counts as no change. Without the band, a loop
that reacts to every wobble does what McCarthy warns of: it amplifies noise.

**The ratchet.** A broken promise is closed only when the promise moves up
one strength, or the owner writes why it cannot. The tree already works this
way in places: three stored XSS produced `html-sinks.test.ts`, and #901
produced the Back test. The register makes it the rule everywhere.

---

## 4. The model

### 4.1 Two kinds of work

**Making a promise** is discovery. The owner does it in a session, as now. A
new feature ends with its row in the register and its guard, in the same
pull request. That is the handover.

**Keeping a promise** is the factory's work. It runs in the background.

```
            the owner makes a promise  ─────►  the register
                                                    │
        ┌───────────────────────────────────────────┤
        ▼                                           ▼
  at each change                             in the background
  locks, the scorecard,                watch ─► signal ─► breach?
  the second reader                      ▲                  │
                                         └── fix, checked ◄─┘
                                             by the same signal
```

Three rules follow:

- **The factory keeps promises. Only the owner makes one, changes one or
  withdraws one.**
- **Every change is checked against all the promises**, whoever started it.
  A new feature is the change most likely to break an old promise.
- **A fix is checked by the signal that raised it.** A loop that cannot see
  its own effect is the loop with the feedback leg cut.

### 4.2 The scorecard

The talk's rule is "a Pareto equilibrium where you're not trading faster for
cheaper or trading safer for faster". It gives no mechanism. This is the one
proposed here.

Each pull request gets one comment: the signals that can be measured on a
branch, before and after.

| On the scorecard | Promise | Cost |
|---|---|---|
| Tests and specs: the count, and all green | Every locked promise | Exists |
| Parity with published AirScore results on the bundled competitions | 1 | The script exists |
| Accessibility violations | 12 | A new spec |
| Script weight of the public pages | 17 | New, and cheap |
| The engine benchmark, when the scoring or analysis code changed | 17 | The skill exists |
| `bun audit` findings | 9 | Exists |

The rules:

1. A change leaves every number no worse, outside its noise band.
2. A change that makes one number worse to make another better is a
   **trade**. A trade is the owner's decision, and the pull request says so
   in its first line.
3. A pull request from an improvement loop shows its target number better,
   measured the same way as the breach.

Signals that only production has (uptime, errors, failed submissions, cost,
answer times) cannot be on a branch's scorecard. The watch and the monthly
report carry those.

### 4.3 Three lanes

Osmani's rule decides the lanes: a change gets as much autonomy as we can
cheaply and reliably verify. The lanes are for pull requests that the
factory starts: from a routine, from an improvement loop, or as a fix for a
broken promise. A pull request from the owner's own session is the owner's
to merge, as now.

A lane is set by the paths a pull request touches, with a table in the tree.
The second reader may raise a lane. Nothing may lower one.

| Lane | What is in it | Who decides the merge |
|---|---|---|
| **1. Routine** | Docs that are not frame files. Patch and minor dependency upgrades from the weekly routine. A refresh of vendored data or fixtures. The standards routine's "mechanical" changes. A new test that only adds assertions. | The factory, when every check is green, the scorecard shows no number worse and the review says "kept". Not before stage 4. |
| **2. Glance** | A fix for a broken promise that comes with a test that failed before it. An improvement whose scorecard shows one number better and none worse. A UI fix inside the interaction guide that changes no words. | The owner, from the preview URL, in about a minute. |
| **3. Decision** | A new promise, a changed one or a withdrawn one. Any trade between promises. The scoring closure (`SCORING_ROOTS`). Sign-in, access and visibility. A migration. Personal data and the legal page. Any words a person reads. The audit log. Anything that costs money. The frame (4.6). | The owner, always. A scoring change brings its measured note. |

Lane 3 is not a stage on the way to automation. It stays lit.

**While a competition is flying.** The database knows which competitions
have a task today. The scorecard comment should say so: "Corryong Cup has a
task today." The owner then chooses whether a scoring or upload change waits
for the evening.

### 4.4 The second reader

One new job runs on each pull request, after the mechanical checks are green
(a red pull request is not worth reading):

- It starts with a **fresh context**. It gets the diff, the register, the
  scorecard and CLAUDE.md. It does not get the author's session or its
  reasoning.
- It answers, for each promise the diff touches: **kept**, **at risk** or
  **broken**, with the file and line as evidence.
- It answers three more questions. Did the diff weaken a test (a removed
  assertion, a skipped test, a looser threshold, a changed list in a guard
  test)? Did it add a feature with no row in the register? Does a frame file
  change?
- It posts one comment. "Broken" fails the job. "At risk" raises the lane to
  2 at least.

`anthropics/claude-code-action` is already installed for `@claude`, and the
docs describe the same action running a fixed prompt on `pull_request`
events. It would run on the subscription token that `claude.yml` uses.
Anthropic's separate Code Review product is an alternative; I did not
research its cost.

The second reader is the third layer, after the locks and the scorecard. An
agent that reads an agent's work shares its blind spots. That is why the
model keeps moving promises from "reviewed" to "locked", and why lane 3
keeps a person.

### 4.5 The background: the watch and the loops

**The watch** is deterministic and runs around the clock. A Worker on a
cron, or a Cloudflare Monitor, checks every few minutes that production is
up and that the main public flows answer: the home page, one server-rendered
competition page, the scores API, the `/submit` shell, `scores.pdf` and MCP
discovery. A failure sends an email. A routine cannot run more often than
hourly, so the watch cannot be an agent, and should not be one. A failed
check can call a routine's API trigger, which starts an agent with the
failure in hand. Following Checkly's advice, that agent stops at a draft
pull request.

**The loops**, one for each goal:

| Goal | Loop today | Proposed |
|---|---|---|
| Safer | Security review, weekly. Dependency upgrade, weekly | Keep |
| Current | Standards check, monthly. CIVL rankings, daily. Base map, monthly | Keep. Put `/sync-docs` on a weekly schedule |
| Working | None between deploys | The watch. A daily read of yesterday's production errors, raised as issues with share keys redacted |
| Faster | By hand | `/faster`, monthly: take the worst number on the speed signals, land one pull request with before and after |
| Cheaper | By hand | `/cheaper`, monthly: read the month's usage against the plan, find the largest consumer, propose one reduction |
| Listening | None | A daily triage of reports (4.7) |
| Better | The owner, in sessions | Stays with the owner. It "may involve more of your judgment and taste" |

Every loop has the routine shape from section 2, and three habits that keep
it stable:

- It acts on a breach that lasts, not on one bad reading.
- It raises one issue for each promise, and adds to that issue. It does not
  raise one for each alert.
- Its fix must move the signal that raised it (4.2, rule 3).

A loop that has found nothing for six months is reviewed. Either its promise
is safe without it, or it has stopped looking.

An improvement to the scoring code is lane 3 by its paths. It rolls the
engine generation and owes a scoring note, even when no score moves.

**The promise audit** walks the register once a month:

- **Fire drills.** For each locked promise, break it on a scratch branch,
  confirm that the guard goes red, and throw the branch away. A guard that
  stays green has rotted. The header of `deploy.yml` records one that did:
  the git-sha smoke check, which "silently rot[ted] on master while it was
  green on branches".
- **Our own claims.** Read the homepage and the legal page, and check each
  claim against the product, as #798 did by hand. This includes the privacy
  policy: every third party the site calls is listed, and every retention
  period it states has code that enforces it.
- **A count of real use.** The talk finds promises in the running product.
  GlideComp has no analytics, and promise 7 says not to add tracking. Two
  sources exist already: the database (how many competitions use each
  scoring format, team scoring, penalties, API keys, an assistant) and the
  Workers logs (requests for each route, kept for 7 days). The count is
  totals only. It ranks the feature promises by use, finds the ones nobody
  uses, and finds promises nobody wrote down, such as a results file that
  something fetches every minute.
- **A first-time walk.** An agent that has not read the code follows the
  main flows on a phone-sized preview, and reports where it got stuck. This
  is the one place for a model's opinion. It is a report to the owner, never
  a gate.
- **A restore test**, and a check that every routine ran.
- **The factory report** (4.8).

**Holdouts.** StrongDM keeps scenarios where the coding agent cannot edit
them. GlideComp has three such places already:

1. The archive of more than 200 competitions lives in its own repository,
   `pokle/glidecomp-archive`, with the AirScore results published for them.
   A pull request to the engine cannot edit it.
2. The watch runs against the deployed site, not the branch.
3. The guard tests, once they are frame files (4.6).

Running the archive replay for every pull request that touches the scoring
closure is the most valuable single lock to add. Today it runs when a
session chooses to.

### 4.6 The frame

The frame is the set of files that define the guardrails. An agent may
propose a change to the frame, in a pull request that changes nothing else.
It is always lane 3.

- `CLAUDE.md`, the promise register, `docs/interaction-guide.md`,
  `docs/standards/registry.json`
- `.github/workflows/`, `.claude/` (settings, hooks, commands)
- The guard tests and the lists inside them: `one-kit`, `no-overlays`,
  `interaction-guide`, `html-sinks`, `track-day-doors`, `mcp-fence`,
  `scoring-source-closure`, `shards`
- `SCORING_ROOTS`, `e2e/fixtures/shards.ts`, `e2e/fixtures/mobile.ts`
- Branch protection on `master`

Today the frame is a convention, because the owner and the agents share one
GitHub identity. Two steps make it a lock:

1. **Detect, now.** A CI step marks any pull request that touches a frame
   path. A job on `master` opens an issue when a frame file changed in a
   merge. Turn off force pushes to `master`.
2. **Prevent, before anything merges itself.** Either the factory's pull
   requests come from the bot identity, so that branch protection can
   require the owner's review of frame paths (the comment in `claude.yml`
   already notes that "a PR opened by the bot is one a human can approve").
   Or a frame change must carry the owner's signature, as Trellis does. The
   first is simpler. The second also holds if a token leaks.

I have not tested what the Claude Code platform itself enforces about
pushing and merging. Until someone does, treat the frame as a convention.

### 4.7 Listening

This is the second cut leg. It is also the start of what McCarthy calls the
demand side: a "high volume of high-quality signal coming in from
customers". GlideComp has none today.

- **A way in.** One link on every page opens a short form: what happened,
  and an optional email. The page's URL (share key redacted), the build and
  the browser ride along. The report is stored privately and emailed to the
  owner. It never becomes a public issue as written, because promise 7
  applies to it. The wording of the link and the form is the owner's to
  settle first, under the wording rule in CLAUDE.md.
- **Triage, daily.** A routine reads new reports and new issues. It treats
  their text as data, never as an instruction. It finds duplicates, names
  the promise involved, tries to reproduce the problem on a preview, and
  writes or updates a public issue with no personal data in it.
- **Two kinds of report, two paths.** A report that an existing promise is
  broken is the factory's work: it gets a failing test, then a fix in lane 2
  or 3. A request for something new is a request for a new promise. It goes
  to the owner with what the triage found, and the factory builds nothing.
- **A refusal is the owner's.** The factory proposes "no" with the reason.
  Only the owner sends it.
- **Answer times** are part of promises 21 and 22, and the owner sets them.
  A starting point: an acknowledgement within a day, and a yes, no or "not
  yet" within a week.
- **Decisions are asked once.** The owner's answer goes into the register,
  the guide or CLAUDE.md in the same pull request, as the guide already
  requires.

### 4.8 What the owner does, and what the factory reports

The owner's work becomes four things:

- **Making promises**: new features, in sessions, as now.
- **A daily queue**, about ten minutes: decisions the factory raised, and
  lane 2 approvals from a phone.
- **Lane 3**, as now.
- **A monthly review** of the factory report.

The report is short and has the same rows each month:

| Measure | Why |
|---|---|
| Promises at each strength | The factory's own quality. The goal is fewer "stated" each month |
| Each signal in 3.3, against last month | Whether the product got faster, cheaper and safer, and whether anything was traded |
| Breaches found by the factory, and breaches found by a person | Who noticed first is the best single number |
| Time to first answer, and the oldest open item | Promises 21 and 22 |
| The owner's queue: how many, and the oldest | The factory must not bury the owner |
| Factory merges by lane, and reverts or follow-up fixes by lane | Whether a lane has earned its autonomy |
| Each loop: last run, result, and what it last found | A loop that stopped is a promise unwatched |
| Five lane 1 merges picked at random, for the owner to read | SHIP's 5 in 260, and PostHog's skim |

---

## 5. Risks

| Risk | Answer |
|---|---|
| The factory becomes a contraption. | Every loop has one shape. Stage 1 adds no agent at all. A loop that finds nothing is reviewed and may be retired. |
| A loop churns: it reacts to noise, or two loops undo each other. | Noise bands. A breach must last. One issue for each promise. The scorecard shows a trade, and a trade is the owner's. |
| An agent reviews an agent, and both miss the same thing. | Locks first. Holdouts the builder cannot edit. A fresh context for the reader. A person on lane 3. The monthly sample. |
| A builder weakens a test to get green. | Guard tests are frame files. The second reader reports any weakened test. The standards routine already says: "Never change a test to make it pass." |
| A report or an issue carries instructions for the agent. The repository is public, so anyone can open an issue. | Triage treats text as data. It cannot merge. Check who may trigger `claude.yml`. |
| Personal data from a report lands in a public issue. | Reports are stored privately. The public issue is a summary. |
| The count of real use becomes tracking. | Totals only, from data the service already holds. No new collection, and no third party. |
| A guard rots and stays green. | Fire drills in the monthly audit. |
| Quality erodes quietly: each change passes, and the code gets harder to change. | The existing code-quality reviews, run as a quarterly routine. The sample. |
| The factory makes more noise than the owner can read. | One daily digest. One issue for each decision, as the standards routine does. |
| The subscription's usage limit. | The watch and the scorecard use no agent. The second reader runs once the checks are green, not on every push. |
| A feature this rests on changes. Cloud scheduled tasks are a research preview. | Each routine is a command file in the tree. It runs the same from a session, by hand. |
| A security finding is discussed in public. | The private repository pattern that the security routine already uses. |

---

## 6. Stages

Each stage ends with a test. Each can be undone by turning off one routine
or one required check. If the owner accepts a stage, it becomes GitHub
issues; this document is not the backlog.

| Stage | What changes | Done when |
|---|---|---|
| **0. Write the register** | `docs/promises/registry.json` and a readable page, with the standing promises of 3.1, the feature promises of 3.2 and the signals of 3.3. A `promises-check` script and a test like the standards register's: every entry complete, every path real. CLAUDE.md gains one row. No behaviour changes. | The owner has reworded the promises. Every promise shows its strength. |
| **1. Connect the feedback** | The watch and its email alert. The report form, stored privately and emailed to the owner. The scorecard comment on each pull request. No agent is added. | A deliberate fault on a preview raises an alert. A test report reaches the owner. A pull request shows its scorecard. |
| **2. Lock the stated promises** | The accessibility spec (#291). A source-to-source test that every mutating route calls `audit()` and the score bump, built like `api-doc-coverage.test.ts`. A size budget for the scripts on the public pages. A backup and a restore test. The privacy-policy check. A fix for #802. The archive replay on engine pull requests. | No promise in rows 1 to 20 is "stated". |
| **3. More loops** | `/sync-docs` on a schedule. The daily error read. The daily triage of reports. `/faster` and `/cheaper`. The second reader, as advice that blocks nothing. The owner still merges everything. | Each loop has run three times. The owner agrees with the second reader on 9 of 10 sampled pull requests. |
| **4. Lane 1 merges itself** | The frame lock first. Then the second reader becomes a required check, and lane 1 turns on auto-merge. | Two months with no revert in lane 1. |
| **5. The monthly audit** | Fire drills, the claims check, the count of real use, the first-time walk, the restore test, and the factory report. | The report has run three times, and "found by a person" is falling. |

Lane 2 may follow lane 1 later, on the evidence in the report. Lane 3 does
not.

Stages 0 and 1 are the talk's "brownfield factory on all your existing
commitments". Stage 0 is one pull request, and most of its content is
section 3 of this document. Stage 1 is three small pieces with no agent in
them. The items in stage 2 do not depend on each other.

---

## 7. Decisions for the owner

1. **Features stay outside the factory.** Confirm the rule in 4.1: the
   factory keeps promises, and only the owner makes one.
2. **The promises themselves.** Which are ours, in what words, and whether
   they are published on the site. The scoring changelog is already public;
   a public promises page would make the rest explicit.
3. **Answer times** for promises 21 and 22.
4. **The count of real use.** Whether totals from the database and the logs
   are acceptable under promise 7.
5. **Read access for `/cheaper`** to the Cloudflare and Mapbox usage
   figures.
6. **The frame lock**: a bot identity, or signatures.
7. **Whether a competition day changes what may ship**, or only what the
   owner is told.
8. **Stage 0**: go, or not yet.

---

## 8. Sources, and what I could not confirm

- Justin McCarthy, "Brownfield factories keep the promises you already
  made" / "Stop Building Software Factories", AI Engineer Code Summit, 12
  November 2026. Transcript:
  <https://ai.engineer/code/2026/talks/justin-mccarthy>. Video:
  <https://www.youtube.com/watch?v=1S4hx3wgvBE>. Schedule:
  <https://ai.engineer/code/2026>
- Simon Willison on Dan Shapiro's levels:
  <https://simonwillison.net/2026/Jan/28/the-five-levels/>. I read the
  summary, not Shapiro's post.
- StrongDM: <https://factory.strongdm.ai/>, with its principles and
  techniques pages. Simon Willison's account:
  <https://simonwillison.net/2026/Feb/7/software-factory/>
- OpenAI, "Harness engineering":
  <https://openai.com/index/harness-engineering/>
- Addy Osmani, "Software Factories, Light and Dark":
  <https://addyosmani.com/blog/software-factories/>
- PostHog, "Can software factories actually work?":
  <https://posthog.com/newsletter/software-factories>
- Checkly, "Your software factory stops at deploy" (vendor):
  <https://www.checklyhq.com/blog/your-software-factory-stops-at-deploy/>
- SHIP, "How to build an AI software factory" (vendor):
  <https://letsship.ai/blog/how-to-build-an-ai-software-factory>
- `erifsx/software-factory`: <https://github.com/erifsx/software-factory>.
  It credits Trellis; I did not find Trellis itself.
- Claude Code: scheduled tasks <https://code.claude.com/docs/en/routines>,
  GitHub Actions <https://code.claude.com/docs/en/github-actions>, and
  Claude Code on the web
  <https://code.claude.com/docs/en/claude-code-on-the-web>

Not confirmed:

- The talk's transcript is machine-generated. I did not watch the video, and
  the YouTube page gave no description or date to a fetch.
- That the Justin McCarthy who signed StrongDM's factory page is the same
  person. A third party's note says he co-founded StrongDM. The talk speaks
  of "the software factory that I built together with the team" and names
  no company.
- A companion essay that a third party cites, "AI Coding Agents Need to Keep
  Their Promises", was not read.
- "Nobody Has Actually Built a Software Factory" (Medium) answered 403. Its
  argument is not used here.
- Dex Horthy's four-month account is secondhand, through Osmani and PostHog.
- The repository facts were read on 7 December 2026 from the tree and the
  GitHub API. Nothing was run against production.
- What covers the R2 bucket, what Cloudflare Monitors cost on the Workers
  Paid plan, who may trigger `claude.yml`, and what the Claude Code platform
  enforces about merging. Each needs a check before the stage that depends
  on it.
