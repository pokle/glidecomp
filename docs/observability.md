# Observability: logs, traces and Issues

Every deployed worker records its logs, traces and errors in Cloudflare's
observability platform. You read them in the Cloudflare dashboard, under
**Workers & Pages → (worker) → Observability**.

## What is on

The four deployed workers carry the same `[observability]` block in their
`wrangler.toml`:

- `airscore-api`
- `auth-api`
- `competition-api` (scoring, task analysis, the search index and its crons)
- `mcp-api`

`web/scripts/observability-config.test.ts` compares the block in each worker
with one expected value. A worker that drifts fails `bun run test`. To change a
setting, change it in all four files and in the test, and say why here.

`dev-router` is local only and has no `deploy` script, so the test skips it.

| Setting | Value | Why |
|---|---|---|
| `logs.enabled` | `true` | Keeps `console.*` output and errors for 7 days, searchable in the dashboard. Before this, a log line existed only while someone ran `wrangler tail`. |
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

Log lines our own code writes still go through `redactShareKeys()` /
`redactedError()`, as before.

## Errors that React recovers from in a browser

A server-rendered page whose first render in the browser differs from the
server's HTML fails to hydrate (React error #418 and others). React then draws
the page again in the browser, so the visitor sees a working page and nothing
else reports it. In 2026-12 every scores page failed this way on an iPhone,
because Safari formats a date differently from workerd.

The SPA now reports each such error. `hydrateRoot`'s `onRecoverableError`
(`web/frontend/src/react/lib/recoverable-errors.ts`) posts it to
`POST /api/comp/recoverable-error` on `competition-api`, at most three per page
load. The worker stores nothing. It writes one `console.error` line that starts
with `[recoverable-error]`, so Issues groups the reports. The line holds:

- the React error message (the minified message names the error number),
- the page path, without its query,
- React's component stack,
- the build (the commit in the page footer), which shows a tab left open from
  an older deploy,
- the browser's user agent.

Every string goes through `redactShareKeys()`. The route is public, so the body
is capped at 8 KiB and each field is cut to length.

To find the text that differs, and to check a page in Safari before a visitor
does, see [ssr.md](ssr.md#text-the-server-and-the-browser-must-agree-on).

## What this does not cover

- **Pages Functions** (`functions/`). Cloudflare documents Workers Logs,
  traces, Issues and Monitors for Workers only. A Pages Function's logs exist
  only while `wrangler pages deployment tail` runs. Most Functions are one-line
  proxies to a worker, so the worker records the request. The exceptions are
  the SSR comp pages and `/api/csp-report`.
- **Alerts.** Turning logs on does not send any alert. Alerts are Monitors (a
  SQL query on a schedule, with email or webhook) and Issues automations. Set
  them up in the dashboard.

## Local development

`wrangler dev` captures traces and console logs locally as well. While
`bun run dev:workers` runs, its startup output prints a local endpoint
(`/cdn-cgi/local/explorer/api/local/observability/query`) that answers
read-only SQL over the `spans` and `logs` tables.
