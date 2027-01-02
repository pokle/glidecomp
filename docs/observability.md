# Observability: logs, traces and Issues

Every deployed worker records its logs, traces and errors in Cloudflare's
observability platform. You read them in the Cloudflare dashboard, under
**Workers & Pages → (worker) → Observability**.

## What is on

The five deployed workers carry the same `[observability]` block in their
`wrangler.toml`:

- `airscore-api`
- `auth-api`
- `browser-errors` (errors from visitors' browsers, below)
- `competition-api` (scoring, task analysis, the search index and its crons)
- `mcp-api`

`web/scripts/observability-config.test.ts` compares the block in each worker
with one expected value. A worker that drifts fails `bun run test`. To change a
setting, change it in all five files and in the test, and say why here.

`dev-router` is local only and has no `deploy` script, so the test skips it.

| Setting | Value | Why |
|---|---|---|
| `logs.enabled` | `true` | Keeps `console.*` output and errors for 7 days, searchable in the dashboard. |
| `logs.invocation_logs` | `true` | One record per request: method, path, status, duration, CPU time. |
| `logs.head_sampling_rate` | `1` | Every request. Traffic is low. |
| `traces.enabled` | `true` | A trace per request, with a span for each D1, R2, KV, service-binding and `fetch` call. This shows where a slow scoring request spends its time. |
| `traces.head_sampling_rate` | `1` | Every request. If ingestion grows, lower this first: a trace is much larger than a log line. |
| `issues.enabled` | `true` | Groups uncaught exceptions, 5xx responses and `console.error` output into Issues. Automations can notify on the first occurrence. |
| `redact_query_string` | `true` | Removes query strings from logged and traced URLs. `auth-api`'s OAuth callbacks carry a `code` and a `state` there. The other workers redact as well, so the rule is the same everywhere. |

## Cost

From 1 December 2026, Workers Logs, traces and Issues share one allowance.
Workers Paid includes 50 GB of ingestion and 10 GB-month of storage per
billing cycle, then $0.25 per GB ingested and $0.10 per GB-month stored. See
[Cloudflare's observability pricing](https://developers.cloudflare.com/observability/pricing/).
Check the usage in the dashboard after the first billing cycle.

## Share keys in request paths

A hidden competition's share key travels inside its id, in the URL path
(`/api/comp/vzuq_7hq2m9xk4rwd/…`, see `competition-api/src/share-key.ts`).
`redact_query_string` cannot remove a path. So invocation logs and traces
record working share links for hidden competitions.

This exposes the keys to no new readers: the logs stay inside the Cloudflare
account, and anyone who can read them can also read `comp.share_key` in D1.
Two rules keep it that way:

- **Do not copy a URL from the logs or traces** into an issue, a PR, a commit
  or a chat without first replacing its key, as `redactShareKeys()` does in
  `lib/slug.ts`.
- **Do not send logs or traces outside the account** (a Logpush or OTLP
  `destinations` entry, or an Issues automation to a webhook or a coding agent)
  unless the destination redacts keys first.

Log lines our own code writes go through `redactShareKeys()` /
`redactedError()`.

## Errors in visitors' browsers

An error in a visitor's browser shows only in that browser's console, which
nobody reads. In 2026-12 every scores page failed to hydrate on an iPhone,
because Safari formats a date differently from workerd. The visitor saw a
working page, and nothing told us.

So every page reports its errors. `installBrowserErrorReporting()`
(`web/frontend/src/browser-errors.ts`) runs first in each page bundle: the
app, the analysis page, the 3D replay and the content pages. It reports:

| Kind | What happened |
|---|---|
| `error` | An exception nothing caught (window `error`). |
| `rejection` | A promise failed and nothing caught it. |
| `resource` | One of our own scripts or stylesheets failed to load. The log line's title leaves out the file's hash (`/assets/app-*.css`); its JSON keeps it. |
| `react-caught` | A render error that `AppErrorBoundary` caught. The visitor saw "Something went wrong". |
| `react-uncaught` | A render error with no boundary to catch it. |
| `react-recoverable` | React recovered by drawing again, above all a failed hydration (#418). |

It skips what is not ours or carries no detail: errors from browser
extensions, a cross-origin `Script error.`, the harmless `ResizeObserver loop`
warning, and a fetch the page aborted on purpose. It also skips everything
once the page has started reloading for a new deploy
(`react/lib/stale-deploy.ts`): that is a tab that outlived a deploy on its way
out, and the reload is the fix. If the chunk is still missing after the
reload, that failure is reported. An import that fails while the page is
leaving for another is skipped too, and starts no reload: Safari drops the
imports still loading, and nothing is missing.

The worker does not log a `resource` report from a crawler. A search engine
draws our pages in a real browser, and may give up on a file that was there to
load (#1040). A crawler is one that Cloudflare has verified, or Baidu's
renderer, which sometimes calls itself Chrome 99 and is known by its
`Accept-Language` (`web/workers/browser-errors/src/crawler.ts`). A crawler's
other errors are logged like anyone's.

### Where to read them

Cloudflare dashboard → **Workers & Pages → browser-errors → Observability**.
Each report is one `console.error` line. Its first argument names the error,
`[browser-error] <kind> <name>: <message>`, so Issues groups each bug as one
Issue. The second argument is JSON:

- `message`, `name`, `stack`, and `componentStack` for React errors;
- `source`: the file, line and column, when the browser gave them;
- `page`: the path the error happened on, without its query;
- `entry`: `app`, `analysis`, `replay` or `content`;
- `build`: the commit the page was built from. A report can arrive from an
  older build (a tab left open over a deploy), or from a branch preview: the
  previews post to the production worker too;
- `count`, `firstSeen`, `lastSeen`: how many times this browser saw the error
  before it could send it, and when;
- `userAgent`.

Stacks are minified. To read one, match the `build` to its commit and build
that commit locally.

### The daily check

A scheduled Claude Code routine reads these logs every morning
([`.claude/commands/browser-errors-check.md`](../.claude/commands/browser-errors-check.md)).
`web/scripts/browser-errors-check.ts` lists each kind of error logged in the
last 7 days, and the routine keeps one GitHub issue per kind, labelled
[`browser-error`](https://github.com/pokle/glidecomp/issues?q=label%3Abrowser-error).
An issue's body names its kinds with a `<!-- browser-error-key: … -->`
marker, which the script matches. The routine updates each issue's figures,
reopens a closed one when its error comes back in a newer build, and reports
the new kinds. To run it by hand, type `/browser-errors-check`.

### Buffered in the browser

A report goes into `localStorage` first, then to `POST /api/browser-errors`
(the Pages Function `functions/api/browser-errors.ts`, which forwards it to the
worker). It stays in `localStorage` until the server answers. So a report
survives a dropped connection, a phone with no signal on launch, a closed tab
or a crash, and goes with the next page load that can send it.

- The first send waits 5 seconds, so errors that come together go together.
- Offline, nothing is sent until the browser's `online` event.
- After a failure or a 5xx, it waits 30 seconds, doubling each time up to 30
  minutes.
- A 4xx is an answer: that batch is dropped, never retried.
- When the page is hidden or closed, one batch goes by `sendBeacon`.
- Tabs share the buffer. A Web Lock lets one tab send at a time, so a report
  is not sent twice.

### Floods

A render loop can throw thousands of times a second. Both ends limit what it
can cost.

In the browser (constants at the top of `browser-errors.ts`):

- the same error again adds to its `count`; it is not a new report;
- one page load captures at most 50 errors, then ignores the rest;
- the buffer holds at most 30 reports, keeps the oldest, and forgets any
  older than 7 days;
- a browser sends at most 100 reports a day;
- a tab sends at most 3 reports at a time, at most once every 10 seconds;
- after a 429 the browser sends nothing for 10 minutes, across page loads.

In the worker (`web/workers/browser-errors`):

- only `POST`, and only from our own pages: production, branch previews,
  localhost and `*.glidecomp.com` dev tunnels, by `Origin` (or `Referer`). A
  script can fake these headers, so this stops casual noise, not an attacker;
- two Rate Limiting bindings (`wrangler.toml`): 20 requests a minute per
  visitor address (an IPv6 address counted by its /64, as competition-api's
  budgets count it), generous because a whole comp can share the launch's wifi, and
  600 a minute for everyone together. Cloudflare counts these with no
  storage of ours, separately in each of its locations, and approximately: a
  burst can pass the limit before the counts catch up. Cloudflare's Workers
  pricing page (checked 2026-12) lists no charge for the binding; check the
  first bill after it ships;
- a body of at most 32 KiB, read no further than that, and at most 10 reports;
- at most 3 log lines from one request, whatever it carries. The browser's own
  reports are merged first: the same fault, reported many times in one
  delivery, is one line with a `count`;
- every field checked, cut to length, and passed through `redactForLog()`
  (`@glidecomp/worker-kit/redact`), which masks share keys and drops URL
  queries.

A refused request writes no log line of its own. Its invocation log (path and
status) is the record, so a flood cannot turn into a flood of log lines. At
the ceiling, a minute adds at most 1,800 lines in each Cloudflare location
that requests arrive at, plus their invocation logs.

### Reports the browser writes itself

The browser reports some faults on its own, with no code of ours: a
Content-Security-Policy violation, a Permissions-Policy violation, a crash.
The headers in `web/frontend/src/security-headers.ts` send them to
`POST /api/reports`, and the same worker logs them
(`web/workers/browser-errors/src/browser-reports.ts`).

| Type | What happened | Asked for by |
|---|---|---|
| `csp-violation` | The browser refused something the CSP does not allow: a broken feature, most likely an origin missing from the policy. | `report-to reports` and `report-uri` in the CSP |
| `csp-violation (report-only)` | On `/analysis` and `/replay`: a string reached a DOM sink without a Trusted Types policy. Nothing was blocked, but it would break once Trusted Types is enforced. `sample` names the sink and the value's first 40 characters. | The report-only Trusted Types header |
| `permissions-policy-violation` | Something on our pages asked for a feature the policy denies (camera, microphone, or geolocation for a frame from another origin). | `report-to=reports` on each feature |
| `crash` | The tab died. `reason` is `oom` (out of memory) or `unresponsive`. | The `crash-reporting` endpoint |

Each is one line, `[browser-report] <type> <what>`: the directive and the
blocked origin for a CSP violation, the feature, or the crash reason, so
Issues groups one fault as one Issue. The JSON after it holds the page path,
the report's own fields, cut and masked like ours, and the user agent. A
report-only violation is a `console.warn`, so it does not raise an Issue;
everything else is a `console.error`.

They come in two shapes: the Reporting API's batches
(`application/reports+json`), sent up to a minute late, and CSP's older
`report-uri`, one request a violation (`application/csp-report`), which is
all Firefox sends. Which browser sends what (Chrome's documentation,
2026-12):

- Chrome and Edge: all four types.
- Safari: CSP violations only.
- Firefox: CSP violations only, by `report-uri`.

The worker logs only these types, only for a page of ours (the report's own
URL is checked, as a delivery may carry no `Origin`), and skips what our code
did not cause (`notOurCode()` in `browser-reports.ts`):

- a browser extension's script, blocked or named as the source;
- a source Firefox names `sandbox eval code` (an extension or a userscript)
  or `debugger eval code` (the developer tools);
- a string run as code (`eval`) or handed to a Trusted Types sink, with no
  source file. Our code always names one of our bundles; a script with no
  file was put into the page from outside, by an extension or a tool driving
  the browser.

A violation that names no file for any other reason, such as an image the
markup asked for, is still logged.

The worker takes up to 20 reports and 64 KiB a delivery, merges the same
fault into one line with a `count`, and logs at most 3 lines from a delivery,
under the same rate limits as our own reports.

Not asked for, on purpose:

- **Deprecation and intervention notices.** Notices, not errors, and every
  visitor's browser would send the same ones on every page. They go only to
  an endpoint named `default`, which the headers do not declare.
- **Network Error Logging.** It still needs the older `Report-To` header, and
  it reports the visitor's own network as much as ours.

`/api/csp-report` was the CSP address before `/api/reports`. A tab opened
before the change still reports there, so the worker reads it the same way.

### Finding a hydration error

To find the text that differs, and to check a page in Safari before a visitor
does, see [ssr.md](ssr.md#text-the-server-and-the-browser-must-agree-on).
`web/scripts/safari-hydration-sweep.mjs` reads the buffered
`react-recoverable` reports in Safari's `localStorage`.

## What this does not cover

- **Pages Functions** (`functions/`). Cloudflare documents Workers Logs,
  traces, Issues and Monitors for Workers only. A Pages Function's logs exist
  only while `wrangler pages deployment tail` runs. Most Functions are one-line
  proxies to a worker, so the worker records the request. The exception is
  the SSR comp pages: an error rendering one is logged by the Function, and
  kept nowhere.
- **Some browser errors.** An error while a page's bundle is still loading,
  before `installBrowserErrorReporting()` has run (a syntax error an old
  browser cannot parse, say), and errors inside the service worker
  (`public/sw.js`), are not reported. Safari and Firefox send no crash
  reports.
- **Alerts.** Turning logs on does not send any alert. Alerts are Monitors (a
  SQL query on a schedule, with email or webhook) and Issues automations. Set
  them up in the dashboard.

## Local development

`wrangler dev` captures traces and console logs locally as well. While
`bun run dev:workers` runs, its startup output prints a local endpoint
(`/cdn-cgi/local/explorer/api/local/observability/query`) that answers
read-only SQL over the `spans` and `logs` tables.
