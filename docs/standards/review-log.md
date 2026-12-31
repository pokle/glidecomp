# Standards review log

One entry per run of the monthly standards routine
([`.claude/commands/standards-check.md`](../../.claude/commands/standards-check.md)),
newest first. The register it works from is [`registry.json`](registry.json).

## 2026-12-31: #1075, ARD 1.0 adopted (not a monthly run)

The owner chose option A of #1075: adopt ARD 1.0 and keep both discovery
files, without copying the full entry into `ai-catalog.json` (option B).

| Standard | Follows | Latest | Status |
|---|---|---|---|
| ARD specification | 1.0 | 1.0 (17 December 2026) | current |
| ARD entry and manifest JSON Schema | v1.0 schema | `a4d9f1707c13ed2d` (v1.0) | current |

### Changes

- `ard.json` carries `"specVersion": "1.0"` and is served as
  `application/ai-catalog+json`. Every content page links `ai-catalog.json` as
  `rel="ai-catalog"`, beside `rel="ard"`.
- `specVersion` is the version of the AI Catalog format, not of ARD. It is
  "1.0" in both files under the #920 decision. When that decision is
  revisited, change both; the discovery test holds them to one value.
- The discovery test now checks `ai-catalog.json` against ARD's schema too,
  because ARD clients must read both files.
- **Left as they are.** By §D.2 and §D.4, ARD's conformance tool should still
  warn that the two files differ and that `ai-catalog.json` has no
  `representativeQueries`. Only option B would clear these. This was read from
  the spec; the tool was not run.

### Lessons

- **The e2e can run when the pinned Playwright's browser is missing.** Point
  `launchOptions.executablePath` at the installed Chromium
  (`/opt/pw-browsers/chromium` on Claude Code on the web) from a temporary
  config that spreads `playwright.config.ts`, and don't commit it.

## 2026-12-31: #1076, S7A 2026 adopted (not a monthly run)

The owner chose option A of #1076: follow the 2026 edition, and list the
Lightweight ranking among the Category 1 rankings GlideComp leaves out.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| FAI S7A | 2026 v3 | 2026 v3, effective 1 May 2026 | current |

### Changes

- Both scoring pages link the 2026 PDF. The path was checked on
  `www-2025.fai.org` (200, `application/pdf`); the pages link the same path on
  `www.fai.org`, which refuses scripts, so the link needs one click by a
  person.
- Ties are cited as §5.2.5.3 everywhere except two comments in
  `web/engine/src` (`ftv.ts`, `analysis/aggregate.ts`). Editing them would
  change the engine generation and rescore every competition. Fix them with
  the next change to those files.
- **A correction to the entry below and to #1076.** They read §5.2.4.2 as
  still carrying an older best-three text beside the best-two one. S7A colours
  its single-discipline clauses: blue for hang gliding, orange for
  paragliding (Editors Note, page 4). Best three (two at the Women's Worlds)
  is the hang gliding rule, and best two is the paragliding rule. The 2025
  edition says the same. The colour is lost when the PDF is turned into text.

### Lessons

- **Look at the page, not only the text.** `pdftotext` drops the colour that
  says which sport a clause is for. Two clauses that seem to contradict each
  other may be one for each sport. Render the page (`pdftoppm`) before calling
  it a contradiction.

## 2026-12-31: monthly run

Five fingerprinted sources moved. ARD reached 1.0, which went to the owner as
#1075. The FAI turned out to have a 2026 edition of Section 7A, published in
May and missed by every earlier run; that is #1076. The XCTrack, AI Catalog
and llms.txt changes need nothing here.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| ARD specification | 0.91 | 1.0 (17 December 2026) | new (major): #1075 |
| ARD entry and manifest JSON Schema | v0.91 schema | `a4d9f1707c13ed2d` (v1.0) | new (content): fixture refreshed |
| FAI S7A | 2025 edition | 2026 v3, effective 1 May 2026 | research: **new**, #1076 |
| XCTrack task format | file v1, QR v2 | `fce051199dc4ae90` | new (content): page rewritten, no effect here |
| AI Catalog specification | v0.9 RC grammar, `specVersion` 1.0 | `e77c09f3a85b0bf6` (still v0.9 RC) | new (minor): no effect here |
| llms.txt format | llmstxt.org proposal | `f8669438dfa5d0b2` (still v2.1) | new (editorial): no effect here |
| FAI S7F | 2026 V1.0 | 2026 V1.0 | research: nothing newer; our PDF link fixed |
| IGC flight recorder format | 2008 file format; spec 2024 + AL9 | | research: nothing newer |
| WAI-ARIA APG | | | research: no pattern we write by hand changed |
| Apple HIG | pages as read on 2026-11-21 | | research: nothing on a cited page |
| All other entries | | | current |

### Changes

- **ARD 1.0.** `/.well-known/ai-catalog.json` and `rel="ai-catalog"` are now
  the preferred names, and consumers must read both paths and both relations.
  `ard.json` should carry `specVersion` and be served as
  `application/ai-catalog+json`. A publisher of the old form "needs no
  change". Adopting it is a major version of a published file: #1075.
- **ARD schema.** The v1.0 schema replaces the vendored one, byte for byte.
  It adds optional members, rewrites the trust manifest (we publish none),
  and no longer requires `displayName` or enforces the `urn:air` form.
  `ard.json` validates against it unchanged. PR'd.
- **S7A 2026.** Compared with the 2025 PDF. §4.4.2, §4.4.6 and the FTV clause
  are unchanged, so no score moves. Ties moved from §5.2.5.4 to §5.2.5.3 and
  the nation rankings were renumbered. New: Lightweight rankings, and
  three-pilot national teams scored on their best two, both from 1 January
  2027. The clauses we cite moved, so the links were left alone: #1076.
- **S7F 2026 link.** Every public link to the S7F 2026 PDF used the
  `civl/documents/…_2026.pdf` pattern of earlier years. On `www-2025.fai.org`
  that path answers 404 and `2026-05/Sporting Code S7 F - XC Scoring
  2026_V1.0.pdf` answers 200 with the V1.0 PDF; spot checks of its pages match
  `SpecRef.astro`'s page numbers. The three links in the static pages now use
  that path on `www.fai.org`. PR'd. `www.fai.org` refuses scripted fetches, so
  the final URL needs one click by a person. The two `@see` comments in
  `gap-scoring.ts` and `gap-types.ts` still carry the old path, because
  editing them changes the engine generation. Fix them with the next change
  to those files.
- **XCTrack.** The page moved to `/developers/competition-interfaces/` (the
  old URL redirects) and was rewritten. The formats are the same. Two
  statements are new, and both match what the engine does. A task without
  `goal.deadline` has no deadline (the old page said 23:00 local). A goal
  line is square to the direction from the point where the shortest route
  touches the last turnpoint, not from its centre (S7F 2026 §6.2.3.1,
  `goal-line.ts`). XCTrack also skips turnpoints centred within 10 m of the
  goal, where we use the route point on them. On a test task the two
  directions differed by less than 0.1 degrees.
- **AI Catalog.** Entry `displayName`, `description` and `version` are now the
  catalog operator's to set, and a present `version` must equal the
  artifact's. Our entry sets none of them. The document is still the v0.9
  release candidate, and MCP's discovery doc still shows "1.0", so the #920
  decision stands.
- **llms.txt.** Quotes, layout and `.md` examples only.
- **FAI S7F and the 2026 plenary.** The plenary minutes list no Section 7F
  change that takes effect on 1 January 2027. The S7F items that passed took
  effect on 1 May 2026 and are listed as applied in V1.0. Guessed names for a
  V1.1, a 2027 edition, an S7A v4 and an IGC AL10 all answer 404, and the
  searches found none.
- **APG.** The accordion example now animates unless reduced motion is asked
  for, and there are new notes on colour contrast settings and on `aside`
  landmarks. No keyboard or role change.
- **HIG.** The newest "What's new" entry is still 6 November 2026.

### Lessons

- **`www-2025.fai.org` answers `curl`.** It serves current files, including
  the 2026 editions and the plenary minutes. The routine's FAI step now says
  so.
- **The 2025 S7A was recorded as current three times on the strength of a 404
  for a guessed file name.** The FAI changed its naming and folders in May
  2026. Ask for the FAI's own list of Section 7 documents, not for a file.
- **Any edit to a scoring source, a comment included, changes the engine
  generation**, so even a dead link there can't go in this routine's PR.
- The W3C's activity page (`w3.org/groups/wg/aria/activity/<year>/`) lists the
  merged APG pull requests by date. GitHub's own commit feed is refused here.

## 2026-12-08: re-check for #779 and #780 (not a monthly run)

A check of the MCP and OAuth sources so #779 and #780 could be closed.
Nothing has moved upstream. The OAuth register entry is now two checks, one
for each event that would make #780 matter again.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| Model Context Protocol | 2026-07-28 | 2026-07-28 | current |
| OAuth 2.1 draft cited by the MCP authorisation spec | 13 | 13 | new entry (replaces the IETF draft-number check) |
| OAuth 2.1 publication as an RFC | Active | Active | new entry |
| llms.txt format | llmstxt.org proposal | `402c42ebc5535b58` | new (content): not recorded, left for the monthly run |

### Findings

- **MCP.** `/specification/latest` is still 2026-07-28, and the versioning
  page lists nothing newer. The draft changelog has two unreleased entries:
  the CIMD reference moves from `-00` to `-03`, and `_meta` is restored on
  some types.
- **OAuth 2.1.** Still draft 17 (31 October 2026). The datatracker shows
  "I-D Exists", with a working-group milestone of December 2026 for sending
  it to the IESG. The 2026-07-28 and draft MCP authorisation pages both
  cite draft 13.
- **The installed stack.** `@modelcontextprotocol/server` is still 2.4.0.
  `@better-auth/oauth-provider` went from 1.7.12 to 1.7.29 in the weekly
  upgrades. Read in its code, 1.7.29 still accepts only S256 for PKCE, sets
  `iss` on success and error redirects, advertises
  `authorization_response_iss_parameter_supported`, and refuses a repeated
  parameter. The mcp-api tests (54) and auth-api tests (250) pass.
- **CIMD.** `@better-auth/cimd` 1.7.30 still requires a fetch transport that
  resolves DNS once, pins the address and refuses redirects, and ships only a
  Node one. Raised as #983, linked from #779.
- **llms.txt.** The page was rebuilt (navigation gone, straight quotes, and
  the markdown-copy examples now read `page.md`). Not recorded here, so the
  next monthly run still sees it as new and reads it.

### Changes

- **The OAuth entry watched the wrong thing.** It compared the IETF's latest
  draft with the one MCP cites, so it stayed `behind` every month. With #780
  closed, the routine would have raised a new issue each month for a known,
  informational gap. RFC publication would not have shown either: the draft
  number stops moving when an RFC comes out. It is now two entries.
  `oauth-2-1` reads the draft the latest MCP authorisation page cites, and
  `oauth-2-1-rfc` reads the document `state` in the datatracker's
  `doc.json`, which turns from `Active` to `RFC` on publication. Both read
  `current` today, and either change is an issue.
- **The routine** still said the endpoint's revision comes from the SDK's
  `SUPPORTED_PROTOCOL_VERSIONS`, which #783 found to be wrong. It now points
  at `server/discover` and the `mcp-protocol` entry.

### Lessons

- A check should watch the event that needs action, not a gap we have
  accepted. A permanent `behind` row asks for an issue every month.
- `curl` gets 403 from modelcontextprotocol.io. The script's own `fetch`
  gets 200, and it follows `/specification/latest/...` to the dated page.

## 2026-12-08: #920, the AI Catalog identifier

A re-check before acting on #920. The three sources it depends on are
unchanged since 30 November, byte for byte:

| Standard | Follows | Latest | Status |
|---|---|---|---|
| AI Catalog specification | v0.9 RC grammar, `specVersion` 1.0 | `0004eaf7c4e4aa2b` (v0.9 RC) | unchanged: identifier changed, #920 |
| ARD entry and manifest JSON Schema | v0.91 schema | `705aeb5e09bf42f9` | unchanged |
| MCP Server Card discovery | SEP-2127 Final | `e9e5b9aee603cca9` | unchanged: still `"specVersion": "1.0"` and the old grammar |

### Changes

- **AI Catalog.** Still "v0.9, a Release Candidate for v1.0", with
  `urn:air:{publisher}:{name}[:{kind}]`. ARD's schema still uses the same
  grammar. MCP's discovery doc still shows `"specVersion": "1.0"` and
  `urn:air:example.com:mcp:weather`. So the owner's option A applies: the
  identifier in `ai-catalog.json` and `ard.json` is now
  `urn:air:glidecomp.com:glidecomp:mcp` (name `glidecomp`, kind `mcp`), and
  `specVersion` stays "1.0". The discovery test pins both. The register now
  lists `ard.json` and `docs/mcp.md` under `statedIn`.
- **Still to do.** Change `specVersion` when the AI Catalog reaches final 1.0
  (use whatever it says) or MCP's discovery doc moves to "0.9".
- The script also reported llms.txt as `new` again. That is for the next
  monthly run, and was not looked at here.

## 2026-11-30: monthly run

Five fingerprinted sources moved. Two were vendored schemas, now refreshed.
The AI Catalog reversed its identifier grammar, which went to the owner as
#920. The other two (MCP server-card discovery, llms.txt v2.1) need no
change here. The FAI, APG and HIG searches found nothing new.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| MCP Server Card (SEP-2127) schema | v1 schema | `f2588b3239a084d4` | new (content): fixture refreshed |
| ARD entry and manifest JSON Schema | v0.91 schema | `705aeb5e09bf42f9` | new (content): fixture refreshed |
| AI Catalog specification | 1.0 | `0004eaf7c4e4aa2b` (v0.9 RC) | new (major for the spec, minor for us): #920 |
| MCP Server Card discovery | SEP-2127 Final | `e9e5b9aee603cca9` | new (content): no effect here |
| llms.txt format | llmstxt.org proposal | `163723af5ae3bc26` (v2.1) | new (minor): no change needed |
| OAuth 2.1 (IETF draft) | 13 | 17 | behind: #780, unchanged since the last run |
| FAI S7F | 2026 V1.0 | | research: nothing newer |
| FAI S7A | 2025 edition | | research: nothing newer |
| IGC flight recorder format | 2008 file format; spec 2024 + AL9 | | research: nothing newer |
| WAI-ARIA APG | | | research: nothing newer |
| Apple HIG | pages as read on 2026-11-21 | | research: nothing on a cited page |
| All other entries | | | current |

### Changes

- **Server Card schema.** Adds the `JSONValue`/`JSONObject`/`JSONArray`
  definitions and an optional `extensionsInfo` map on a remote. It is
  server-level information for each extension, and it does not declare
  support. Our card has no extensions, so `cardFor()` is unchanged. The
  fixture was replaced with the upstream copy, byte for byte. PR'd.
- **ARD entry schema.** Only the `identifier` pattern and description
  changed. It now follows the AI Catalog grammar
  `urn:air:<publisher>:<name>[:<kind>]`. Our `ard.json` still validates.
  The fixture was refreshed. PR'd.
- **AI Catalog: now "v0.9, a Release Candidate for v1.0".** RC
  implementations use `"specVersion": "0.9"`. The `urn:air` grammar changed
  from `{publisher}:{namespace}:{name}` to `{publisher}:{name}[:{kind}]`, so
  our `urn:air:glidecomp.com:mcp:glidecomp` now reads as name `mcp`. Also new:
  JCS input rules and rules for duplicate and unrecognised members, which our
  file already meets. Changing a published identifier, and moving from 1.0
  back to 0.9 while MCP's discovery doc still shows 1.0, are the owner's
  calls. Raised as #920. The recommendation is to change the identifier and
  keep "1.0".
- **MCP Server Card discovery.** Adds client-side rules: `extensionsInfo` is
  not a declaration of support, and security-relevant extension information
  is trusted only from a same-origin card fetched over HTTPS. The "advisory"
  wording now covers runtime fields only. Card location, headers, media types
  and the catalog path are unchanged. No effect here.
- **llms.txt v2.1.** Adds relative links with an optional `Base URL:` line,
  allows H3+ subheadings in the top section and an optional summary paragraph
  per H2 section, and drops the "Optional" section convention from the spec
  ("sections use ordinary descriptive headings instead"). Our file uses
  absolute links and no subheadings, so it still conforms. Its `## Optional`
  heading is now just a heading, so it is still valid. A more descriptive
  heading would be new wording, so it was left for the owner to rename if
  they want (see the PR).
- **OAuth 2.1.** Still draft 17. #780 has had no new activity since the last
  run's comment, so nothing was added.
- **FAI research.** Searches for S7F 2027 / 2026 V1.1, S7A 2026/2027, the
  2026 CIVL plenary and IGC AL10 found nothing new. The AL9 amendment table
  still leaves AL10 blank. The PDF probes could not be used (see Lessons).
- **APG / HIG.** Nothing new for the APG. The HIG's "What's new" lists 6
  November 2026 (product bezels, Live Activities UI kits) and 28 October
  (macOS touch input). Neither touches a page the interaction guide cites,
  and both predate or sit outside the 2026-11-21 reading.

### Lessons

- **The FAI PDFs now answer 403 to `curl` as well** (a Cloudflare challenge),
  including the S7F 2026 and S7A 2025 files we link. A 403 is no longer
  evidence that an edition is missing. The routine's FAI step now says so.
- A source can move *backwards* in version: the AI Catalog went from "1.0" to
  "0.9 RC". Read the status section of the spec, not only the number.
- When one spec adopts another's grammar (ARD took the AI Catalog's `urn:air`
  grammar), raise both in one issue, since one identifier sits in both files.

## 2026-10-31: monthly run

Two sources moved: the AI Catalog specification text and the OAuth 2.1 draft.
Neither needs a change here. The FAI searches found nothing new. This run's
PR carries one clause-number fix left over from the last run.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| AI Catalog specification | 1.0 | `7e73801d137ca4d6` | new (content): no effect here |
| OAuth 2.1 (IETF draft) | 13 | 17 | new: comment on #780 |
| FAI S7F | 2026 V1.0 | | research: nothing newer |
| FAI S7A | 2025 edition | | research: nothing newer |
| IGC flight recorder format | 2008 file format; spec 2024 + AL9 | | research: nothing newer |
| Model Context Protocol | 2026-07-28 | 2026-07-28 | current (adopted in #783) |
| All other entries | | | current |

### Changes

- **AI Catalog: trust manifests reworked.** `specVersion` stays "1.0". The
  single `trustManifest` on an entry became a `trustManifests` array, one per
  contributor. The catalog `signature` became a Signature object. An entry
  gained an optional `digest`, and `additionalSignatures` is reserved. All of
  this is optional trust metadata. Our `ai-catalog.json` uses only
  `specVersion` and entries with `identifier`, `type` and `url`, which did not
  change, and the well-known path and media type are the same. Classified
  minor for us. Snapshot refreshed, nothing else changed.
- **OAuth 2.1 draft 17** (31 October 2026). The change log lists
  clarifications and editorial work: it adds "obsoletes 6749, 6750", folds in
  RFC 10017 (browser-based apps), and clarifies redirect URI comparison,
  refresh-token rotation and client impersonation. Nothing a public-client
  provider must newly do. The MCP 2026-07-28 authorisation spec still cites
  draft 13, so this stays informational. Commented on #780.
- **MCP 2026-07-28 (#779).** Adopted by #783, so the row is now `current`.
  #779 is still open; its last comment recommends closing it once #783
  merged, which it has. Left for the owner.
- **CLAUDE.md report-card rule (c)** cited "§12.1, §12.3.5", the 2024 numbers.
  `score-explanation-charts.ts` excludes the ESS-but-not-goal reduction and
  the stopped-task time reduction for goal pilots, which the 2026
  transcription numbers §13.2 and §13.4.5. Corrected. PR'd.
- **The OAuth register entry** said the MCP spec we implement is 2025-11-25.
  It now names 2026-07-28. PR'd.
- **FAI research.** Searches for S7F 2027 / 2026 V1.1, S7A 2026/2027, the
  2026 CIVL plenary changes and IGC AL10 found nothing new. Probes under
  `/sites/default/files/civl/documents/` for the S7F 2027, S7F 2026 V1.1 and
  S7A 2026/2027 filenames, and for `igc_specification_2024_with_al10.pdf`, all
  answer 404.

### Lessons

- The scoring-changes notes (`017-…`, `022-…`) still cite §12.1 and §12.3.5.
  They are dated records written under the 2024 edition, so leave them.
- `fai.org/sites/...` answers 301 to `www.fai.org/sites/...` for any path,
  real or not. Probe the `www.` host, or follow the redirect, before you read
  a 301 as "exists".

## 2026-10-25: first scheduled run

Ran the same day as the baseline, so no fingerprinted source had moved. The
two owner items were already raised as #779 and #780 before this run, so
nothing new was opened. This run landed the two safe fixes the baseline
listed.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| Model Context Protocol | 2025-11-25 | 2026-07-28 | behind (revision): #779 |
| OAuth 2.1 (IETF draft) | 13 | 16 | behind: #780 |
| FAI S7F | 2026 V1.0 | | research: nothing newer |
| FAI S7A | 2025 edition (was not pinned) | | research: nothing newer |
| IGC flight recorder format | 2008 file format; spec 2024 + AL9 | | research: nothing newer |
| All other entries | | | current |

### Changes

- **MCP 2026-07-28 (#779), OAuth 2.1 draft 16 (#780).** Both issues are open
  and nothing has happened since they were filed, so no comment was added.
- **S7A: both pages now link the 2025 edition.** `/scoring/gap` linked the
  2022 PDF for §5.2.4–5.2.5 (female and nation sub-rankings). The 2025 PDF
  (effective 1 May 2025) keeps §4.4.2, §4.4.6, §5.2.4 and §5.2.5 at the same
  numbers and titles, so the link moved to it. A `…_2026.pdf` URL answers 404:
  2025 is the current S7A. The register's `follows` is now "2025 edition".
  PR'd.
- **S7F 2024 clause numbers corrected to 2026.** Stopped tasks §12.3 → §13.4
  (`README.md` twice, `docs/database.md`). Launch validity §9.1 → §10.1
  (`CLAUDE.md` twice). Checked against the 2026 transcription's headings.
  PR'd.
- **FAI research.** Searches for S7F 2026 V1.1 / 2027, S7A 2026/2027 and an
  IGC AL10 found nothing new. The AL9 PDF's amendment table still leaves AL10
  blank.

### Lessons

- `CLAUDE.md`'s report-card rule (c) still cites "§12.1, §12.3.5", the 2024
  numbers for ESS-not-goal and the stopped-task time reduction. The 2026
  edition inserted §13.1 (Elevated Goal), so the mapping is not a plain +1. Read
  `score-explanation-charts.ts` to see which reductions it actually excludes
  before renumbering. Left for the next run.
- To probe whether a new S7A/S7F edition exists, `curl` the expected filename
  under `/sites/default/files/civl/documents/`. A 404 there is quick evidence
  that the edition has not been published.

## 2026-10-25: baseline

The first run, made when the routine was written. It recorded a `seen` value
for every machine-checkable source and kept the first text snapshots, so the
next run compares against today. Nothing was adopted, and no issue was raised:
the first scheduled run raises the two owner items below, because they now
show as `behind`.

| Standard | Follows | Latest | Status |
|---|---|---|---|
| XCTrack task format | task file v1, QR v2 | `4244c8531f7ce4da` | new (first fingerprint) |
| Model Context Protocol | 2025-11-25 | 2026-07-28 | new (revision) |
| AI Catalog specification | 1.0 | `05a18c1154f62e3b` | new (first fingerprint) |
| MCP Server Card discovery | SEP-2127 Final | `b058f6587630cb90` | new (first fingerprint) |
| llms.txt format | llmstxt.org proposal | `59279b2eccb6c032` | new (first fingerprint) |
| OAuth 2.1 (IETF draft) | 13 | 16 | new |
| FAI S7F | 2026 V1.0 | | research |
| FAI S7A | not pinned | | research |
| IGC flight recorder format | not pinned | | research |
| MCP Server Card schema | v1 | | current |
| ARD specification | 0.91 | 0.91 | current |
| ARD schema | v0.91 | | current |
| WCAG | 2.2 | 2.2 | current |
| RFC 9728, 8414, 8707, 7591 | not obsoleted | not obsoleted | current |

### Changes

- **Model Context Protocol 2026-07-28.** A newer protocol revision than the
  2025-11-25 that `@modelcontextprotocol/server` advertises today. Owner's
  call (an SDK upgrade plus a read of the revision's changes). Not yet raised.
- **OAuth 2.1 draft 16.** The MCP 2025-11-25 authorisation spec cites draft 13.
  Informational until an MCP revision cites a newer draft, or the draft becomes
  an RFC. Raise it together with the MCP revision, since adopting 2026-07-28 is
  when the cited draft would move.
- **Fingerprints.** The four `new (first fingerprint)` rows are the baseline
  itself, not changes.
- **FAI research.** Searches found nothing newer than S7F 2026 V1.0, which is
  already transcribed in `docs/reference/fai-s7f-xc-scoring-2026/`. Search
  engines still index the 2024 S7F PDF ahead of the 2026 one, so a result
  that doesn't mention a new edition proves little. The latest IGC flight
  recorder specification found is the 2024 edition with Amendment List 9
  (December 2024).

### For the first scheduled run

An inventory of the tree, made while writing the register, found two things
that are probably safe fixes. Check them and include them in that run's PR:

- **Two S7A editions are linked.** `/scoring/track-validity` links the 2025
  S7A PDF and `/scoring/gap` links the 2022 one. Point both at the current
  edition once you have confirmed that the clauses they cite didn't move.
- **Old S7F 2024 clause numbers remain in prose.** Stopped tasks are cited as
  "§12.3" in `README.md` and `docs/database.md`, and launch validity as
  "§9.1" in `CLAUDE.md`. The 2026 edition moved both one section on (§13,
  §10). Confirm the exact clause in the transcription; the renumbering table
  is in `docs/2026-08-09-s7f-2026-migration-plan.md`.

### Lessons

- fai.org answers scripted fetches and WebFetch with 403. PDFs under
  `/sites/default/files/` still download with `curl`.
- The OAuth draft number is a single integer, so the script calls any change
  "major". Read the draft's change log before you believe that.
