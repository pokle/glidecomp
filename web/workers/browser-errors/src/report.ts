/**
 * What a browser may send, and what of it reaches a log line.
 *
 * The sender is web/frontend/src/browser-errors.ts. The route is public, so
 * nothing here trusts the body: the size and the number of reports are
 * capped, every field is checked and cut to length, unknown fields are
 * dropped, and all text passes through `redactForLog` (a hidden comp's share
 * key rides in its page path, and a URL's query is the visitor's).
 */
import { redactForLog } from "@glidecomp/worker-kit/redact";

/** Larger than the browser ever sends (it keeps a batch under 24 KiB). */
export const MAX_BODY_BYTES = 32 * 1024;
/** Reports in one request. The browser sends at most this many at a time. */
export const MAX_REPORTS = 10;

const MAX_MESSAGE = 500;
const MAX_STACK = 3000;
const MAX_SOURCE = 300;
const MAX_PAGE = 300;
const MAX_AGENT = 300;
/** How many times a browser saw one error before it could send it. */
const MAX_COUNT = 1_000_000;

/** Where in the browser the error was caught. */
export const KINDS = [
  // window "error": an exception nothing caught.
  "error",
  // window "unhandledrejection": a promise that failed with nothing to catch it.
  "rejection",
  // A <script> or stylesheet that failed to load.
  "resource",
  // React: caught by an error boundary (AppErrorBoundary showed its screen).
  "react-caught",
  // React: thrown during render with no boundary to catch it.
  "react-uncaught",
  // React: recovered by drawing again, above all a failed hydration (#418).
  "react-recoverable",
] as const;
export type Kind = (typeof KINDS)[number];

/** Which page bundle sent it. */
export const ENTRIES = ["app", "analysis", "replay", "content"] as const;
export type Entry = (typeof ENTRIES)[number];

/** One report, as it goes into the log line. */
export interface LoggedReport {
  kind: Kind;
  name: string | null;
  message: string;
  stack: string | null;
  componentStack: string | null;
  source: string | null;
  page: string | null;
  entry: Entry | null;
  build: string | null;
  count: number;
  firstSeen: string | null;
  lastSeen: string | null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return redactForLog(value.slice(0, max));
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** Only the path: a page's query or fragment is the visitor's. */
function pagePath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  return text(value.split(/[?#]/)[0], MAX_PAGE);
}

/** A time the browser gave, as epoch milliseconds, back as ISO 8601. */
function time(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1
    ? Math.min(value, MAX_COUNT)
    : 1;
}

/** One report from the body, or null when it is not one. */
export function readReport(raw: unknown): LoggedReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const kind = oneOf(r.kind, KINDS);
  const message = text(r.message, MAX_MESSAGE);
  if (!kind || !message) return null;
  return {
    kind,
    name: text(r.name, 100),
    message,
    stack: text(r.stack, MAX_STACK),
    componentStack: text(r.componentStack, MAX_STACK),
    source: text(r.source, MAX_SOURCE),
    page: pagePath(r.page),
    entry: oneOf(r.entry, ENTRIES),
    build: text(r.build, 40),
    count: count(r.count),
    firstSeen: time(r.firstSeen),
    lastSeen: time(r.lastSeen),
  };
}

/**
 * The reports in a request body, or null when the body is not
 * `{ "reports": [...] }` with 1 to MAX_REPORTS entries. Entries that are not
 * reports are skipped; the rest still count.
 */
export function readBody(body: string): LoggedReport[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const reports = (parsed as { reports?: unknown }).reports;
  if (!Array.isArray(reports) || reports.length === 0 || reports.length > MAX_REPORTS) return null;
  return reports.map(readReport).filter((r): r is LoggedReport => r !== null);
}

/**
 * A built file's name carries a hash of its content: `/assets/app-BFrp-HbB.css`
 * from Vite, `/_astro/Base.CvppkQhU.css` from Astro. The hash is 8 characters
 * of base64url, so it may itself hold a `-`.
 */
const HASHED_ASSET = /(\/(?:assets|_astro)\/[^\s?#"'()]*?[-.])[\w-]{8}(?=\.(?:js|css)\b)/g;

/**
 * The first argument of the log line. Issues groups `console.error` output by
 * its text, so this names the error itself, and one bug is one Issue rather
 * than every browser error being one. A built file is named without its hash
 * (`/assets/app-*.css`), or the same fault would be a new Issue after every
 * build that changed the file. The report's `message` keeps the full name.
 */
export function logTitle(report: LoggedReport): string {
  const message = report.message.replace(HASHED_ASSET, "$1*");
  const what = report.name ? `${report.name}: ${message}` : message;
  return `[browser-error] ${report.kind} ${what.slice(0, 200)}`;
}

/** The user agent, cut and redacted like everything else. */
export function userAgent(header: string | null): string | null {
  return text(header, MAX_AGENT);
}
