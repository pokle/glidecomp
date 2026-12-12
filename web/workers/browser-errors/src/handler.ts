/**
 * browser-errors — the errors that happen in visitors' browsers, into Workers
 * Logs.
 *
 * `POST /api/browser-errors` with `{ "reports": [...] }` (src/report.ts). Each
 * report becomes one `console.error` line, which Workers Logs keeps for 7 days
 * and Issues groups by its first argument (docs/observability.md). Nothing is
 * stored. The browser half, which buffers reports until they can be sent, is
 * web/frontend/src/browser-errors.ts.
 *
 * `POST /api/reports` (and its old address, `/api/csp-report`) takes the
 * reports the browser writes itself: CSP and Permissions-Policy violations and
 * crashes (src/browser-reports.ts). The browser may send these with no Origin,
 * so the reports' own page URLs are checked instead.
 *
 * The route is public, so it is guarded against floods before anything is
 * read or written:
 *
 * - only POST, from one of our own pages (Origin, or Referer when a browser
 *   sends no Origin) — a speed bump for scripts, not a security boundary.
 *   For the browser's own reports: no other site's Origin, and only reports
 *   about our pages are logged;
 * - two rate limits, per visitor IP and for everyone together (wrangler.toml);
 * - a body of at most MAX_BODY_BYTES (MAX_REPORTS_BODY_BYTES for the
 *   browser's own reports), read no further than that;
 * - at most MAX_REPORTS reports (MAX_BROWSER_REPORTS), each field checked and
 *   cut to length.
 *
 * A refused request writes no line of its own: its invocation log (status
 * and path) is the record, so a flood cannot become a flood of log lines.
 *
 * Every answer has no body. The browser reads only the status: 204 sent,
 * 429 slow down, any other 4xx drop the batch, 5xx keep it and try later.
 */
import { isAllowedOrigin } from "@glidecomp/worker-kit/cors";
import { MAX_BODY_BYTES, logTitle, readBody, userAgent } from "./report";
import { browserReportTitle, readBrowserReports } from "./browser-reports";

/** Our own reports, from web/frontend/src/browser-errors.ts. */
export const PATH = "/api/browser-errors";
/** The reports the browser writes itself: the Reporting API and CSP's `report-uri`. */
export const REPORTS_PATH = "/api/reports";
/**
 * Where CSP reports went before REPORTS_PATH. A tab opened before the change
 * still reports here until it is reloaded, so it is read the same way.
 */
export const OLD_CSP_REPORT_PATH = "/api/csp-report";

/** A browser report delivery may batch more, and carry samples, than our own. */
export const MAX_REPORTS_BODY_BYTES = 64 * 1024;

export interface Env {
  PER_VISITOR: RateLimit;
  ALL_VISITORS: RateLimit;
}

function status(code: number): Response {
  return new Response(null, { status: code, headers: { "Cache-Control": "no-store" } });
}

/**
 * Whether the request came from one of our pages: production, a branch
 * preview, localhost, or a dev tunnel on a glidecomp.com subdomain
 * (docs/local-dev.md). Origin when the browser sends it; otherwise the
 * Referer's origin, which a beacon from an older browser still carries.
 */
export function fromOurPage(request: Request): boolean {
  let origin = request.headers.get("Origin");
  if (!origin || origin === "null") {
    const referer = request.headers.get("Referer");
    if (!referer) return false;
    try {
      origin = new URL(referer).origin;
    } catch {
      return false;
    }
  }
  return isOurOrigin(origin);
}

/** One of our pages' origins: see `fromOurPage`. */
export function isOurOrigin(origin: string): boolean {
  if (isAllowedOrigin(origin)) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && url.hostname.endsWith(".glidecomp.com");
  } catch {
    return false;
  }
}

/**
 * For a browser report delivery: refused only when it names another site.
 * The browser may send it with no Origin or Referer, so the reports' own
 * page URLs are checked instead (`readBrowserReports`).
 */
function notFromAnotherSite(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return !origin || origin === "null" || isOurOrigin(origin);
}

/**
 * The body as text, or null when it is longer than `max` bytes. Stops reading
 * at the cap, so an oversized body costs no more than the cap to refuse.
 */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  const ours = path === PATH;
  if (!ours && path !== REPORTS_PATH && path !== OLD_CSP_REPORT_PATH) return status(404);
  if (request.method !== "POST") return status(405);
  if (!(ours ? fromOurPage(request) : notFromAnotherSite(request))) return status(403);

  // Per visitor first, so one noisy browser spends its own allowance and not
  // everyone's.
  const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.PER_VISITOR.limit({ key: visitor })).success) return status(429);
  if (!(await env.ALL_VISITORS.limit({ key: "all" })).success) return status(429);

  const body = await readCapped(request, ours ? MAX_BODY_BYTES : MAX_REPORTS_BODY_BYTES);
  if (body === null) return status(413);
  if (!ours) return logBrowserReports(body, userAgent(request.headers.get("User-Agent")));

  const reports = readBody(body);
  if (reports === null) return status(400);

  const agent = userAgent(request.headers.get("User-Agent"));
  for (const report of reports) {
    console.error(logTitle(report), JSON.stringify({ ...report, userAgent: agent }));
  }
  return status(204);
}

/**
 * One line per report. An enforced violation or a crash is an error: a
 * visitor's browser refused something, or the page died. A report-only
 * violation is what would break once the policy is enforced, so it is a
 * warning, which Issues does not count.
 */
function logBrowserReports(body: string, agent: string | null): Response {
  const reports = readBrowserReports(body, isOurOrigin);
  if (reports === null) return status(400);
  for (const report of reports) {
    const log = report.reportOnly ? console.warn : console.error;
    log(
      browserReportTitle(report),
      JSON.stringify({ type: report.type, page: report.page, ...report.body, userAgent: report.userAgent ?? agent })
    );
  }
  return status(204);
}
