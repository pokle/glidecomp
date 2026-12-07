# The factory is half built: name the promises, then add intake, review and watch

*Research and proposal as of 7 December 2026, against master `f7ff858`.
Nothing in the code was changed. This is a point-in-time snapshot. Every
decision it asks for is the owner's.*

GlideComp already runs like a software factory with the lights on. The owner
decides what to build, and agents write all of the code. Of the 100 most
recently closed pull requests, 99 merged between 15 November and 6 December,
on 19 different days. Eight required checks gate `master`, and a merge to
`master` deploys to production. Three routines patrol security, dependencies
and standards. Two workflows refresh outside data.

It does not need more agents. It needs four things it does not have:

1. **A list of promises.** CLAUDE.md holds more than 30 standing rules, most
   with the incident behind them. No list says, in a pilot's or an organiser's
   words, what GlideComp promises, and what keeps each promise.
2. **An intake.** A pilot or an organiser has no way in the product to report
   a problem or ask for something. All 26 open issues were opened by the
   owner.
3. **A second reader.** The session that writes a change is the one that
   checks it against CLAUDE.md. Nothing independent reads a pull request.
4. **A watch.** Logs are on, but no check looks at production between
   deploys, and nothing sends an alert.

I listed 26 promises from the code, the docs and the public pages (section
3). About half are held by a test that fails when the promise breaks. Nine
are only stated. One is broken today and has an open issue. The split is
clear: the engineering promises (scoring, security, privacy of a draft comp)
are locked, and the service promises (being there, listening, telling the
truth about ourselves) are not.

The proposal is one register of promises, built the way the interaction
guide's Part 6 and the standards register are already built. Then the three
missing stations, added in stages, with autonomy widened one lane at a time.
The owner keeps the promises, the wording, scoring policy, security and
privacy decisions, every refusal of a request, and money.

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

"Software factory" has no fixed meaning. The useful definitions agree on one
point: the product of the engineer's work is the production line, not the
code.

| Source | What it says | What GlideComp takes from it |
|---|---|---|
| Dan Shapiro's five levels, as summarised by Simon Willison | Level 3: the human is "full-time code reviewer". Level 4: the human works on specs and plans and "the agents do the work". Level 5, the dark factory: "a black box that turns specs into software", and nobody reviews the code. | GlideComp is at level 4. The question is not how to reach level 5. It is which kinds of change may run at level 5. |
| StrongDM's Software Factory | Two rules: code "must not be written by humans" and "must not be reviewed by humans". Validation replaces review. A *scenario* is an end-to-end user story "often stored outside the codebase", like a holdout set, because tests kept with the code "can be lazily rewritten to match the code". Third-party services are cloned as a "Digital Twin Universe". Stated spend: "$1,000 on tokens today per human engineer". | The holdout idea, and judging by observable behaviour. Not the spend, and not the ban on review. |
| OpenAI, "Harness engineering" | The repository's `docs/` directory is "treated as the system of record". `AGENTS.md` is "the table of contents", not "the encyclopedia". Architecture and taste are enforced by "custom linters" and "structural tests", and their error messages carry the remedy. Background agents do "garbage collection" and open small pull requests. Merge gates are minimal, which the authors say "would be irresponsible in a low-throughput environment". | GlideComp already works this way: CLAUDE.md is a map into `docs/`, and guard tests hold the rules. The caution about merge gates applies to us. |
| Addy Osmani, "Software Factories, Light and Dark" | A lit factory keeps the lights on "where judgment lives". He states: "you can only hand a loop as much autonomy as you can cheaply and reliably verify." A loop earns full automation only if the check "is cheap, runs at high frequency, and relies on something that can't be easily faked out". He reports, secondhand, a dark factory that ran four months and needed "painstaking manual debugging". The damage was "quiet and late". | The rule for the lanes in section 4.2. |
| PostHog, "Can software factories actually work?" | Agents write about 70% of their pull requests, and humans still skim at least 80%. Unit tests alone are "not enough". Guardrails must "assume failure". Passing tests carry "no penalty for eroding codebase maintainability". | Keep a human sample even of the changes that merge themselves. Watch maintainability, which no gate measures. |
| Checkly, "Your software factory stops at deploy" (a vendor post) | Most factories "fail to close the loop". A failed production check should start an agent run that ends in a draft pull request. | The watch station in section 4.4. |
| SHIP, "How to build an AI software factory" (a vendor post) | Four stages. Auto-merge "stays off until you turn it on". Widen "one direction at a time". In their own study of 260 runs, 5 passed every gate and were still incomplete. | The staging in section 6, and the monthly sample. |
| `erifsx/software-factory`, after Rob Yates's Trellis | Agents work inside "a small set of guardrail files that only humans may change". A change to them needs the owner's cryptographic signature. An audit after each merge opens an issue if an unsigned change landed. | The frame in section 4.5. |

**On "promises".** I did not find the article that describes promises as
guardrails. Two extended searches returned nothing that uses the word that
way. The idea matches what the sources above call scenarios (StrongDM),
golden principles (OpenAI) and the frame (Trellis). This proposal uses the
owner's word, because it is the better one: a promise is made to a person,
and a rule is not. If the owner has the link, its method should be compared
with section 4.

**What not to copy.**

- *No human review at all.* A wrong score at a live competition is expensive,
  and often only a person can see that it is wrong. Scoring, access and
  privacy stay lit.
- *The spend.* GlideComp runs on a Claude subscription and a $5 Workers plan.
  The model here uses free deterministic checks first, an agent second and
  the owner last.
- *An LLM's opinion as the gate.* StrongDM scores "satisfaction" with a
  model. At our size a Playwright spec that passes or fails is cheaper and
  cannot be argued with. Section 4.4 keeps one use for a model's opinion, as
  a report and never as a gate.

---

## 2. Where GlideComp stands

The stations of a factory, and what holds each one today:

| Station | Today | State |
|---|---|---|
| Signals | The owner's ideas, and what the routines find. Nothing from a pilot or an organiser. | **Missing** |
| Intake | 26 open issues, every one opened by the owner. `.github/workflows/claude.yml` answers `@claude` on an issue or a pull request. | By hand |
| Spec | Settled in conversation in each session. Standing decisions are recorded in CLAUDE.md and `docs/`. | By hand, well recorded |
| Build | A Claude Code session on its own branch. | Automatic once started |
| Verify | Eight required checks: `Test` (unit tests and typecheck over 330 test files, plus the scoring-note check), five e2e shards over 68 specs, the SSR e2e, and `Deploy` with its smoke test. No required review. | Strong locks, **no second reader** |
| Ship | Every push deploys a preview. A merge to `master` deploys the Workers and Pages, applies D1 migrations, then runs `web/scripts/smoke-test.sh`. | Automatic |
| Watch | Workers logs, traces and Issues are on. [docs/observability.md](observability.md) says: "Turning logs on does not send any alert." No uptime check. | **Missing** |
| Patrol | Security review (weekly), dependency upgrade (weekly), standards check (monthly), CIVL rankings (daily), base map (monthly). The three routines' last runs all succeeded. | Automatic |
| Learn | Each routine keeps a log with a "Lessons" section. An incident becomes a rule in CLAUDE.md, and often a test. | A strong habit, by hand |

A routine here means a scheduled Claude Code task that runs a command from
`.claude/commands/`.

Three patterns already in the tree are the factory's building blocks. The
proposal reuses them and invents little:

- **The routine pattern.** `/standards-check`, `/upgrade-deps` and
  `/security-review-repo` share one shape: read the log, run the check, land
  one green pull request with every safe change, raise one issue for each
  decision that is the owner's, and write down the lessons. The standards
  routine even lists what is "safe to PR" and what is "the owner's call".
- **The register pattern.** `docs/standards/registry.json` lists each
  standard, the edition followed, where it is stated and how to check it.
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

Each promise in the register carries six things:

1. **The sentence**, in the words of the person it is made to.
2. **Who it is made to.**
3. **The guard at each change**: what stops a pull request from breaking it.
4. **The guard on a schedule**: what notices that it broke in production, or
   that the world moved.
5. **The evidence**: where anyone can see it is being kept.
6. **Its strength**, one of four:

| Strength | Meaning |
|---|---|
| **Locked** | A test or a CI step fails when the promise breaks. |
| **Reviewed** | Something reads each change for it. Today that is the authoring session and a checklist. |
| **Patrolled** | A routine checks it on a schedule. |
| **Stated** | It is written down. Nothing checks it. |

The owner's six promises are rows 9, 7, 11, 21, 22 and 23. The other rows
are mine to propose and the owner's to word.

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

**The ratchet.** A broken promise is closed only when the promise moves up
one strength, or the owner writes why it cannot. The tree already works this
way in places: three stored XSS produced `html-sinks.test.ts`, and #901
produced the Back test. The register makes it the rule everywhere.

---

## 4. The model

### 4.1 The line

```
signals ─► intake ─► spec ─► build ─► verify ─► ship ─► watch ─┐
   ▲                                                           │
   └──────────────── patrol, and the monthly audit ◄───────────┘
```

Every station checks against the same register. A change is reviewed against
the promises it touches. A patrol checks the promises that a change cannot
break but the world can.

### 4.2 Three lanes

Osmani's rule decides the lanes: a change gets as much autonomy as we can
cheaply and reliably verify. A lane is set by the paths a pull request
touches, with a table in the tree. The reviewer may raise a lane. Nothing
may lower one.

| Lane | What is in it | Who decides the merge |
|---|---|---|
| **1. Routine** | Docs that are not frame files. Patch and minor dependency upgrades from the weekly routine. A refresh of vendored data or fixtures. The standards routine's "mechanical" changes. A new test that only adds assertions. | The factory, when every check is green and the review says "kept". Not before stage 4. |
| **2. Glance** | A bug fix that comes with a test that failed before it. A UI change inside the interaction guide that changes no words. A feature whose spec the owner approved. | The owner, from the preview URL, in about a minute. |
| **3. Decision** | The scoring closure (`SCORING_ROOTS`). Sign-in, access and visibility. A migration. Personal data and the legal page. Any words a person reads. The audit log. Anything that costs money. The frame (4.5). | The owner, always. A scoring change brings its measured note. |

Lane 3 is not a stage on the way to automation. It stays lit.

**While a competition is flying.** The database knows which competitions
have a task today. The review comment on a lane 3 pull request should say
so: "Corryong Cup has a task today." The owner then chooses whether a
scoring or upload change waits for the evening.

### 4.3 The second reader

One new job runs on each pull request, after the mechanical checks are green
(a red pull request is not worth reading):

- It starts with a **fresh context**. It gets the diff, the register and
  CLAUDE.md. It does not get the author's session or its reasoning.
- It answers, for each promise the diff touches: **kept**, **at risk** or
  **broken**, with the file and line as evidence.
- It answers three more questions. Did the diff weaken a test (a removed
  assertion, a skipped test, a looser threshold, a changed list in a guard
  test)? Did it add behaviour that no test covers? Does a frame file change?
- It posts one comment. "Broken" fails the job. "At risk" raises the lane to
  2 at least.

`anthropics/claude-code-action` is already installed for `@claude`, and the
docs describe the same action running a fixed prompt on `pull_request`
events. It would run on the subscription token that `claude.yml` uses.
Anthropic's separate Code Review product is an alternative; I did not
research its cost.

The second reader is the third layer, after locks and e2e specs. An agent
that reads an agent's work shares its blind spots. That is why the model
keeps moving promises from "reviewed" to "locked", and why lane 3 keeps a
person.

### 4.4 The patrol and the watch

| Check | How often | Runs as | Exists? |
|---|---|---|---|
| CI, and the smoke test after a deploy | Each push | `deploy.yml` | Yes |
| The second reader | Each pull request | A GitHub Action | New |
| An accessibility check on the pages in `e2e/fixtures/mobile.ts` | Each push | A spec in an e2e shard | New ([#291](https://github.com/pokle/glidecomp/issues/291)) |
| Is production up, and do the main public flows answer: the home page, one server-rendered comp page, the scores API, the `/submit` shell, `scores.pdf`, MCP discovery | Every few minutes | A Worker on a cron, or a Cloudflare Monitor, with an email alert | New |
| Yesterday's production errors, as issues with share keys redacted | Daily | Routine | New |
| Intake and triage (4.6) | Daily | Routine | New |
| CIVL rankings | Daily | Workflow | Yes |
| Security review | Weekly | Routine | Yes |
| Dependency upgrade | Weekly | Routine | Yes |
| Docs against the code | Weekly | Routine | `/sync-docs` exists; schedule it |
| Standards check | Monthly | Routine | Yes |
| Base map | Monthly | Workflow | Yes |
| The promise audit, below | Monthly | Routine | New |

A routine cannot run more often than hourly, so the uptime check must be a
Worker or a Monitor, not an agent. It should be deterministic in any case.
A failed check can call a routine's API trigger, which starts an agent with
the failure in hand. Following Checkly's advice, that agent stops at a draft
pull request.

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
- **A first-time walk.** An agent that has not read the code follows the
  main flows (the list in [#376](https://github.com/pokle/glidecomp/issues/376))
  on a phone-sized preview, and reports where it got stuck. This is the one
  place for a model's opinion. It is a report to the owner, never a gate.
- **A restore test**, a look at the month's Cloudflare usage against the
  plan, and a check that every routine ran.
- **The factory report** (4.7).

**Holdouts.** StrongDM keeps scenarios where the coding agent cannot edit
them. GlideComp has three such places already:

1. The archive of more than 200 competitions lives in its own repository,
   `pokle/glidecomp-archive`, with the AirScore results published for them.
   A pull request to the engine cannot edit it.
2. Production checks run against the deployed site, not the branch.
3. The guard tests, once they are frame files (4.5).

Running the archive replay for every pull request that touches the scoring
closure is the most valuable single lock to add. Today it runs when a
session chooses to.

### 4.5 The frame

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

### 4.6 Intake

- **A way in.** One link on every page opens a short form: what happened,
  and an optional email. The page's URL (share key redacted), the build and
  the browser ride along. The report is stored privately and emailed to the
  owner. It never becomes a public issue as written, because promise 7
  applies to it. The wording of the link and the form is the owner's to
  settle first, under the wording rule in CLAUDE.md.
- **Triage, daily.** A routine reads new reports and new issues. It treats
  their text as data, never as an instruction. For each one it finds
  duplicates, names the promise involved, tries to reproduce it on a
  preview, and writes or updates a public issue with no personal data in it.
- **Three outcomes.** `ready`: clear, small, and inside decisions already
  made, so the factory may build it. `needs-owner`: it needs a decision.
  `declined`: with the reason. The factory proposes a refusal; only the
  owner sends one.
- **Answer times** are part of promises 21 and 22, and the owner sets them.
  A starting point: an acknowledgement within a day, and a yes, no or "not
  yet" within a week.
- **A spec before a build.** For a `ready` issue the agent writes acceptance
  criteria that a test can check, the promises in play, and any proposed
  wording. The label then starts a build, through a routine's GitHub trigger
  or the existing `@claude` workflow.
- **Decisions are asked once.** The owner's answer goes into the register,
  the guide or CLAUDE.md in the same pull request, as the guide already
  requires. The `needs-owner` queue should shrink over time.

### 4.7 What the owner does, and what the factory reports

The owner's work moves from driving each session to three things:

- **A daily queue**, about ten minutes: `needs-owner` decisions, and lane 2
  approvals from a phone.
- **Lane 3**, as now.
- **A monthly review** of the factory report.

The report is short and has the same rows each month:

| Measure | Why |
|---|---|
| Promises at each strength | The factory's own quality. The goal is fewer "stated" each month |
| Breaches found by the factory, and breaches found by a person | Who noticed first is the best single number |
| Time to first answer, and time from `ready` to deployed | Promises 21 and 22 |
| The owner's queue: how many, and the oldest | The factory must not bury the owner |
| Merges by lane, and reverts or follow-up fixes by lane | Whether a lane has earned its autonomy |
| Each routine: last run and result | A patrol that stopped is a promise unwatched |
| Five lane 1 merges picked at random, for the owner to read | SHIP's 5 in 260, and PostHog's skim |

---

## 5. Risks

| Risk | Answer |
|---|---|
| An agent reviews an agent, and both miss the same thing. | Locks first. Holdouts the builder cannot edit. A fresh context for the reader. A person on lane 3. The monthly sample. |
| A builder weakens a test to get green. | Guard tests are frame files. The second reader reports any weakened test. The standards routine already says: "Never change a test to make it pass." |
| A report or an issue carries instructions for the agent. The repository is public, so anyone can open an issue. | Triage treats text as data. It cannot merge. At first only the owner sets `ready`. Check who may trigger `claude.yml`. |
| Personal data from a report lands in a public issue. | Reports are stored privately. The public issue is a summary. |
| A guard rots and stays green. | Fire drills in the monthly audit. |
| Quality erodes quietly: each change passes, and the code gets harder to change. | The existing code-quality reviews, run as a quarterly routine. The sample. |
| The factory makes more noise than the owner can read. | One daily digest. One issue for each decision, as the standards routine does. |
| The subscription's usage limit. | Mechanical checks cost nothing. The second reader runs once the checks are green, not on every push. |
| A feature this rests on changes. Cloud scheduled tasks are a research preview. | Each routine is a command file in the tree. It runs the same from a session, by hand. |
| A security finding is discussed in public. | The private repository pattern that the security routine already uses. |

---

## 6. Stages

Each stage ends with a test. Each can be undone by turning off one routine
or one required check. If the owner accepts a stage, it becomes GitHub
issues; this document is not the backlog.

| Stage | What changes | Done when |
|---|---|---|
| **0. Write the register** | `docs/promises/registry.json` and a readable page, a `promises-check` script, and a test like the standards register's: every entry complete, every path real. CLAUDE.md gains one row. No behaviour changes. | The owner has reworded the promises. Every promise shows its strength. |
| **1. The second reader, as advice** | The review job comments on each pull request and blocks nothing. A lane label is computed from paths. Run it for three weeks. | The owner agrees with its verdict on 9 of 10 sampled pull requests. |
| **2. Lock the stated promises** | The accessibility spec (#291). A source-to-source test that every mutating route calls `audit()` and the score bump, built like `api-doc-coverage.test.ts`. The uptime check and its alert. A backup and a restore test. `/sync-docs` on a schedule. The privacy-policy check. A size budget for the scripts on the public pages. A fix for #802. The archive replay on engine pull requests. | No promise in rows 1 to 20 is "stated". |
| **3. Intake** | The report form. The daily triage routine. `ready` starts a build. The owner still merges everything. | Every report in a month got its first answer inside the target. |
| **4. Lane 1 merges itself** | The frame lock first. Then the second reader becomes a required check, and lane 1 turns on auto-merge. | Two months with no revert in lane 1. |
| **5. The monthly audit** | Fire drills, the claims check, the first-time walk, the restore test, and the factory report. | The report has run three times, and "found by a person" is falling. |

Lane 2 may follow lane 1 later, on the evidence in the report. Lane 3 does
not.

Stage 0 is one pull request, and most of its content is section 3 of this
document. Stage 2's items are independent of each other and of stage 1.

---

## 7. Decisions for the owner

1. **The promises themselves.** Which of the 26 are ours, in what words, and
   whether they are published on the site. The scoring changelog is already
   public; a public promises page would make the rest explicit.
2. **Answer times** for promises 21 and 22.
3. **The frame lock**: a bot identity, or signatures.
4. **Whether a competition day changes what may ship**, or only what the
   owner is told.
5. **How much of the subscription** the second reader may use: every pull
   request, or lanes 2 and 3 only.
6. **Stage 0**: go, or not yet.

---

## 8. Sources, and what I could not confirm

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

- The "promises as guardrails" article. Not found.
- "Nobody Has Actually Built a Software Factory" (Medium) answered 403. Its
  argument is not used here.
- Dex Horthy's four-month account is secondhand, through Osmani and PostHog.
- The repository facts were read on 7 December 2026 from the tree and the
  GitHub API. Nothing was run against production.
- What covers the R2 bucket, what Cloudflare Monitors cost on the Workers
  Paid plan, who may trigger `claude.yml`, and what the Claude Code platform
  enforces about merging. Each needs a check before the stage that depends
  on it.
