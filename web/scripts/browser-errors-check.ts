#!/usr/bin/env bun
/**
 * Which kinds of error from visitors' browsers did the browser-errors worker
 * log this week, which are new today, and which GitHub issue owns each?
 *
 * The mechanical half of the daily browser-errors routine
 * (.claude/commands/browser-errors-check.md). The worker writes one Workers
 * Logs line per report (docs/observability.md, "Errors in visitors'
 * browsers"):
 *
 *   [browser-error] <kind> <name>: <message> {"kind":…, JSON details}
 *   [browser-report] <type> <what> {"type":…, JSON details}
 *
 * The text before the JSON is the report's *title*. One title is one kind of
 * error. Workers Logs keep 7 days, so a kind is new when its first line is in
 * the last 24 hours.
 *
 * Each kind has a `key`, a hash of its title. An issue labelled
 * `browser-error` owns a kind when its body carries the kind's marker,
 * `<!-- browser-error-key: <key> -->`. One issue may carry several markers:
 * the same bug can read differently in Safari and in Chrome.
 *
 * It prints JSON. Deciding what to write in an issue is the routine's job, not
 * this script's.
 *
 * Usage:
 *   bun web/scripts/browser-errors-check.ts               the report
 *   bun web/scripts/browser-errors-check.ts --no-issues   without reading
 *                                                         GitHub
 *
 * Reads Workers Logs through Cloudflare's telemetry query API with `curl`. In
 * Claude Code on the web the network proxy adds the API token for
 * api.cloudflare.com; elsewhere set CLOUDFLARE_API_TOKEN (Workers
 * Observability Read). Reads issues with `gh api`.
 *
 * Every string it prints has share keys masked (`vzuq_[key]`): a hidden
 * comp's key travels in its URLs, and the issues are public. An `@` is printed
 * as `[at]`, and Markdown's code fences and HTML comments are broken up
 * (`inertForIssue`), so text from a log line is only ever text in an issue.
 */
import { createHash } from "node:crypto";
import { redactForLog, redactShareKeys } from "../workers/shared/src/redact";

const REPO = "pokle/glidecomp";
const ACCOUNT = "db6a3086bb0c4f05bce76de4ec742e84";
const WORKER = "browser-errors";
export const LABEL = "browser-error";
const QUERY_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/observability/telemetry/query`;
const PAGE_SIZE = 2000;
const MAX_PAGES = 10;
const DAY = 86_400_000;
const STACK_CHARS = 600;

// ── Pure helpers (unit-tested in browser-errors-check.test.ts) ───────────────

/** A log line split into its title and its JSON details (null when it has none). */
export function splitLine(message: string): { title: string; detail: Record<string, unknown> | null } {
  const at = message.search(/ \{"(kind|type)":/);
  if (at < 0) return { title: redactShareKeys(message.slice(0, 250)), detail: null };
  let detail: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(message.slice(at + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) detail = parsed;
  } catch {
    // A line cut short by the log store: keep the title.
  }
  return { title: redactShareKeys(message.slice(0, at)), detail };
}

/** The kind's key: the first 12 hex digits of its title's SHA-256. */
export function kindKey(title: string): string {
  return createHash("sha256").update(title).digest("hex").slice(0, 12);
}

/** The marker that ties an issue to a kind. */
export const marker = (key: string) => `<!-- browser-error-key: ${key} -->`;

/** The kind keys an issue's body carries. */
export function issueKeys(body: string | null | undefined): string[] {
  return [...(body ?? "").matchAll(/<!-- browser-error-key: ([0-9a-f]{12}) -->/g)].map((m) => m[1]);
}

export interface LogLine {
  /** Milliseconds since the epoch. */
  t: number;
  message: string;
  level: string;
}

export interface Issue {
  number: number;
  state: "open" | "closed";
  title: string;
  closed_at: string | null;
  html_url: string;
  body: string | null;
}

export interface IssueRef {
  number: number;
  state: "open" | "closed";
  closed_at: string | null;
  url: string;
}

export interface Kind {
  key: string;
  title: string;
  level: string;
  /** First seen in the last 24 hours, and not in the six days before. */
  new: boolean;
  lines_24h: number;
  lines_7d: number;
  /** Times the browsers saw it in the last 24 hours (a line carries a `count`). */
  occurrences_24h: number;
  first_seen: string;
  last_seen: string;
  /** The builds (commits) it came from, most lines first. */
  builds: { build: string; lines: number; last_seen: string }[];
  /** The pages it happened on, most lines first, at most 5. */
  pages: { page: string; lines: number }[];
  /** The browsers it happened in, most lines first, at most 3. */
  browsers: { userAgent: string; lines: number }[];
  /** The details of its latest line. */
  sample: Record<string, unknown>;
  /** The issue that owns it, or null. */
  issue: IssueRef | null;
}

/** Counts of each value, most first. */
function tally(values: (string | undefined)[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
const iso = (t: number) => new Date(t).toISOString();

/**
 * Text from the logs, made plain for a GitHub issue:
 *
 * - `@name` becomes `[at]name`, so it mentions nobody, in a title or in a code
 *   block. The `@` before a URL in a Safari or Firefox stack (`fn@https://…`) stays;
 * - three backticks become three quotes, so a code block ends where we end it;
 * - `<!--` becomes `<! --`, as our own markers are HTML comments.
 */
export function inertForIssue(text: string): string {
  return text
    .replace(/@(?!https?:\/\/)/g, "[at]")
    .replace(/`{3,}/g, "'''")
    .replace(/<!--/g, "<! --");
}

/** The fields of a line's details worth reading, cut to length and masked. */
export function sampleOf(detail: Record<string, unknown> | null): Record<string, unknown> {
  if (!detail) return {};
  const keep = [
    "kind", "type", "name", "message", "stack", "componentStack", "source", "page", "entry", "build", "count",
    "userAgent", "blockedURL", "effectiveDirective", "disposition", "sample", "sourceFile", "lineNumber",
    "columnNumber", "featureId", "policyId", "reason",
  ];
  const out: Record<string, unknown> = {};
  for (const k of keep) {
    const v = detail[k];
    if (v === undefined || v === null || v === "") continue;
    out[k] = typeof v === "string" ? redactForLog(v.slice(0, STACK_CHARS)) : v;
  }
  return out;
}

/**
 * The issue that owns a key: an open one before a closed one, then the
 * highest number.
 */
export function ownerOf(key: string, issues: Issue[]): IssueRef | null {
  const owners = issues
    .filter((i) => issueKeys(i.body).includes(key))
    .sort((a, b) => (a.state === b.state ? b.number - a.number : a.state === "open" ? -1 : 1));
  const i = owners[0];
  return i ? { number: i.number, state: i.state, closed_at: i.closed_at, url: i.html_url } : null;
}

/** The kinds in a week of log lines, new ones first, then by lines in 24 hours. */
export function summarise(lines: LogLine[], now: number, issues: Issue[]): Kind[] {
  const since = now - DAY;
  const seen = new Set<string>();
  const groups = new Map<string, { line: LogLine; detail: Record<string, unknown> | null }[]>();
  for (const line of lines) {
    // A page of results can overlap the next: drop exact repeats.
    const id = `${line.t}\n${line.message}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const { title, detail } = splitLine(line.message);
    const group = groups.get(title) ?? [];
    group.push({ line, detail });
    groups.set(title, group);
  }

  const kinds: Kind[] = [];
  for (const [title, group] of groups) {
    group.sort((a, b) => a.line.t - b.line.t);
    const first = group[0].line.t;
    const latest = group[group.length - 1];
    const recent = group.filter((g) => g.line.t >= since);
    const builds = new Map<string, { lines: number; last: number }>();
    for (const g of group) {
      const b = str(g.detail?.build) ?? "unknown";
      const entry = builds.get(b) ?? { lines: 0, last: 0 };
      entry.lines += 1;
      entry.last = Math.max(entry.last, g.line.t);
      builds.set(b, entry);
    }
    const key = kindKey(title);
    kinds.push({
      key,
      title,
      level: [...new Set(group.map((g) => g.line.level))].sort().join(","),
      new: first >= since,
      lines_24h: recent.length,
      lines_7d: group.length,
      occurrences_24h: recent.reduce((n, g) => n + (typeof g.detail?.count === "number" ? g.detail.count : 1), 0),
      first_seen: iso(first),
      last_seen: iso(latest.line.t),
      builds: [...builds]
        .sort((a, b) => b[1].lines - a[1].lines || b[1].last - a[1].last)
        .map(([build, e]) => ({ build: redactShareKeys(build), lines: e.lines, last_seen: iso(e.last) })),
      pages: tally(group.map((g) => str(g.detail?.page)))
        .slice(0, 5)
        .map(([page, n]) => ({ page: redactForLog(page), lines: n })),
      browsers: tally(group.map((g) => str(g.detail?.userAgent)))
        .slice(0, 3)
        .map(([userAgent, n]) => ({ userAgent: redactForLog(userAgent), lines: n })),
      sample: sampleOf(latest.detail),
      issue: ownerOf(key, issues),
    });
  }
  return kinds.sort((a, b) => Number(b.new) - Number(a.new) || b.lines_24h - a.lines_24h || b.lines_7d - a.lines_7d);
}

/** Open issues none of whose kinds were logged this week. */
export function quietIssues(kinds: Kind[], issues: Issue[]): IssueRef[] {
  const logged = new Set(kinds.map((k) => k.key));
  return issues
    .filter((i) => i.state === "open" && !issueKeys(i.body).some((k) => logged.has(k)))
    .map((i) => ({ number: i.number, state: i.state, closed_at: i.closed_at, url: i.html_url }));
}

// ── Reading Workers Logs and GitHub ──────────────────────────────────────────

function run(cmd: string[], what: string): string {
  const out = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (out.exitCode !== 0) throw new Error(`${what} failed: ${out.stderr.toString().trim()}`);
  return out.stdout.toString();
}

interface TelemetryEvent {
  timestamp: number;
  $metadata: { id: string; message?: string; level?: string };
}

/** Every line the worker logged between `from` and `to` whose message starts "[browser-". */
function readLogs(from: number, to: number): { lines: LogLine[]; truncated: boolean } {
  const lines: LogLine[] = [];
  let offset: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = JSON.stringify({
      queryId: "browser-errors-check",
      view: "events",
      limit: PAGE_SIZE,
      timeframe: { from, to },
      parameters: {
        filters: [
          { key: "$workers.scriptName", operation: "eq", type: "string", value: WORKER },
          { key: "$metadata.message", operation: "starts_with", type: "string", value: "[browser-" },
        ],
      },
      ...(offset ? { offset } : {}),
    });
    const auth = process.env.CLOUDFLARE_API_TOKEN ? ["-H", `Authorization: Bearer ${process.env.CLOUDFLARE_API_TOKEN}`] : [];
    const text = run(
      ["curl", "-sS", "--retry", "4", "--retry-all-errors", "-X", "POST", "-H", "Content-Type: application/json",
        ...auth, "--data", body, QUERY_URL],
      "The Workers Logs query",
    );
    let res: { success?: boolean; errors?: unknown; result?: { events?: { events?: TelemetryEvent[] } } };
    try {
      res = JSON.parse(text);
    } catch {
      throw new Error(`The Workers Logs query answered with something not JSON: ${text.slice(0, 300)}`);
    }
    if (res.success !== true) throw new Error(`The Workers Logs query failed: ${JSON.stringify(res.errors)}`);
    const events = res.result?.events?.events ?? [];
    for (const e of events) {
      if (e.$metadata?.message) {
        lines.push({ t: e.timestamp, message: e.$metadata.message, level: e.$metadata.level ?? "" });
      }
    }
    if (events.length < PAGE_SIZE) return { lines, truncated: false };
    offset = events[events.length - 1].$metadata.id;
  }
  return { lines, truncated: true };
}

/** Every issue, open or closed, labelled browser-error. */
function readIssues(): Issue[] {
  const issues: Issue[] = [];
  // `--paginate` can stop after the first page; page by hand.
  for (let page = 1; page <= 20; page++) {
    const batch = JSON.parse(
      run(["gh", "api", `repos/${REPO}/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`], "Reading the issues"),
    ) as (Issue & { pull_request?: unknown })[];
    issues.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < 100) break;
  }
  return issues;
}

if (import.meta.main) {
  const now = Date.now();
  // Five minutes inside the 7 days, so the query never asks past what is kept.
  const from = now - 7 * DAY + 300_000;
  const { lines, truncated } = readLogs(from, now);
  const issues = process.argv.includes("--no-issues") ? [] : readIssues();
  const kinds = summarise(lines, now, issues);
  const report = {
    checked_at: iso(now),
    window: { from: iso(from), new_since: iso(now - DAY) },
    truncated,
    total_kinds_7d: kinds.length,
    new_kinds: kinds.filter((k) => k.new).length,
    kinds,
    quiet_open_issues: quietIssues(kinds, issues),
  };
  // Mask once more over everything, as the issues are public. A kind's key was
  // hashed from its title before this, so it does not change.
  console.log(inertForIssue(redactShareKeys(JSON.stringify(report, null, 2))));
}
