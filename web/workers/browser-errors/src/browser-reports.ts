/**
 * Reports the browser writes itself, not our code: CSP violations, crashes,
 * policy violations. They arrive in two shapes:
 *
 * - the Reporting API (`Reporting-Endpoints`, `report-to`): a JSON array of
 *   `{ type, url, age, user_agent, body }`, `application/reports+json`, sent
 *   in batches when the browser chooses;
 * - CSP's older `report-uri`: one `{ "csp-report": { ... } }` per violation,
 *   `application/csp-report`. Firefox still sends only this.
 *
 * Which headers ask for them is web/frontend/src/security-headers.ts. As with
 * our own reports (./report.ts), nothing in the body is trusted: only the
 * types below are read, only a page of ours may be named in one, and every
 * field is cut to length and masked by `redactForLog`.
 */
import { redactForLog } from "@glidecomp/worker-kit/redact";

/** A delivery carries at most this many reports; the rest are skipped. */
export const MAX_BROWSER_REPORTS = 20;

const MAX_FIELD = 300;
const MAX_FIELDS = 16;

/**
 * The report types we log, and the body fields that name the fault in the
 * log line's title, so Issues groups one fault as one Issue. They are the
 * types our headers ask for (web/frontend/src/security-headers.ts).
 *
 * Not here, on purpose: `deprecation` and `intervention`. They are notices
 * about features, not errors, and every visitor's browser would send the same
 * ones on every page. They go only to an endpoint named `default`, which the
 * headers do not declare, so a browser does not send them at all.
 */
export const LOGGED_TYPES: Readonly<Record<string, readonly string[]>> = {
  "csp-violation": ["effectiveDirective", "blockedURL"],
  crash: ["reason"],
  // Chrome names the feature `policyId`; the spec names it `featureId`.
  "permissions-policy-violation": ["featureId", "policyId"],
};

/** One report, ready for its log line. */
export interface BrowserReport {
  type: string;
  /** The page the report is about, without its query. */
  page: string | null;
  /** Report-only: what the browser would have done, and did not. */
  reportOnly: boolean;
  /** The body's plain fields, cut and masked. */
  body: Record<string, string | number | boolean>;
  /** The Reporting API's own copy of the user agent; null for `report-uri`. */
  userAgent: string | null;
}

const EXTENSION = /^(?:chrome|moz|safari|safari-web|ms-browser)-extension:/;

/**
 * Firefox's names for code with no file of its own: "sandbox eval code" is
 * what an extension's content script or a userscript manager runs, and
 * "debugger eval code" is what someone typed in the developer tools.
 */
const NO_FILE_SOURCES = new Set(["sandbox eval code", "debugger eval code"]);

/** What a violation names when a string was run as code or handed to a DOM sink. */
const STRING_CODE = new Set(["eval", "wasm-eval", "trusted-types-sink"]);

function clip(value: string): string {
  return redactForLog(value.length > MAX_FIELD ? `${value.slice(0, MAX_FIELD)}…` : value);
}

/** The plain fields of a report body, at most MAX_FIELDS of them. */
function plainFields(body: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) return out;
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_FIELDS) break;
    const name = key.slice(0, 40);
    if (typeof value === "string") out[name] = clip(value);
    else if (typeof value === "number" && Number.isFinite(value)) out[name] = value;
    else if (typeof value === "boolean") out[name] = value;
  }
  return out;
}

/** The report's page, if it is one of ours; `undefined` when it is not. */
function ourPage(url: unknown, isOurs: (origin: string) => boolean): string | null | undefined {
  if (typeof url !== "string" || url === "") return null;
  try {
    const parsed = new URL(url);
    if (!isOurs(parsed.origin)) return undefined;
    return clip(parsed.pathname);
  } catch {
    return undefined;
  }
}

/**
 * Not our code's doing. Every script of ours is a file on our own origin, and
 * no page of ours runs inline script or `eval`
 * (web/frontend/src/security-headers.ts). So a violation is someone else's
 * when:
 *
 * - a browser extension's script was blocked, or its file is the source;
 * - Firefox names the source as code with no file (NO_FILE_SOURCES): an
 *   extension or a userscript (issue #1017);
 * - a string was run as code (`eval`) or reached a Trusted Types sink, and the
 *   browser names no file it came from. Our code would name one of our
 *   bundles. A script with no file is one put into the page from outside: an
 *   extension, or a tool driving the browser (issues #1016, #1018).
 */
function notOurCode(body: Record<string, string | number | boolean>): boolean {
  const { blockedURL, sourceFile } = body;
  if ([blockedURL, sourceFile].some((v) => typeof v === "string" && EXTENSION.test(v))) return true;
  if (typeof sourceFile === "string" && NO_FILE_SOURCES.has(sourceFile)) return true;
  const noFile = typeof sourceFile !== "string" || sourceFile === "";
  return noFile && typeof blockedURL === "string" && STRING_CODE.has(blockedURL);
}

/** Rename the older `report-uri` fields to the Reporting API's names. */
function fromCspReport(r: Record<string, unknown>): { url: unknown; body: Record<string, unknown> } {
  return {
    url: r["document-uri"],
    body: {
      documentURL: r["document-uri"],
      blockedURL: r["blocked-uri"],
      effectiveDirective: r["effective-directive"] ?? r["violated-directive"],
      sourceFile: r["source-file"],
      lineNumber: r["line-number"],
      columnNumber: r["column-number"],
      disposition: r.disposition,
      sample: r["script-sample"],
      statusCode: r["status-code"],
    },
  };
}

/**
 * The reports worth logging in a delivery, in either shape, or null when the
 * body is neither shape. A report of a type we do not log, about a page that
 * is not ours, or caused by code that is not ours (`notOurCode`), is skipped.
 */
export function readBrowserReports(text: string, isOurs: (origin: string) => boolean): BrowserReport[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  let raw: Array<{ type: unknown; url: unknown; body: unknown; user_agent?: unknown }>;
  if (Array.isArray(parsed)) {
    raw = parsed
      .slice(0, MAX_BROWSER_REPORTS)
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
      .map((r) => ({ type: r.type, url: r.url, body: r.body, user_agent: r.user_agent }));
  } else if (parsed && typeof parsed === "object" && "csp-report" in parsed) {
    const r = (parsed as Record<string, unknown>)["csp-report"];
    if (!r || typeof r !== "object") return null;
    raw = [{ type: "csp-violation", ...fromCspReport(r as Record<string, unknown>) }];
  } else {
    return null;
  }

  const out: BrowserReport[] = [];
  for (const r of raw) {
    if (typeof r.type !== "string" || !Object.hasOwn(LOGGED_TYPES, r.type)) continue;
    const page = ourPage(r.url, isOurs);
    if (page === undefined) continue;
    const body = plainFields(r.body);
    if (notOurCode(body)) continue;
    // The page is reported once, as `page`; the body's copy may carry a query.
    delete body.documentURL;
    out.push({
      type: r.type,
      page,
      // "report" in CSP's report-uri, "reporting" in some Reporting API reports.
      reportOnly: body.disposition === "report" || body.disposition === "reporting",
      body,
      userAgent: typeof r.user_agent === "string" && r.user_agent ? clip(r.user_agent) : null,
    });
  }
  return out;
}

/** Where a URL points, for a title: its origin, or the word the browser used ("inline", "eval"). */
function where(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

/**
 * The first argument of the log line: the type and what names the fault, so
 * one fault is one Issue whichever page or file it came from.
 */
export function browserReportTitle(report: BrowserReport): string {
  const parts = (LOGGED_TYPES[report.type] ?? [])
    .map((key) => report.body[key])
    .filter((v): v is string | number | boolean => v !== undefined && v !== "")
    .map((v) => (typeof v === "string" ? where(v) : String(v)));
  const mode = report.reportOnly ? " (report-only)" : "";
  return `[browser-report] ${report.type}${mode} ${parts.join(" ")}`.trim().slice(0, 250);
}
