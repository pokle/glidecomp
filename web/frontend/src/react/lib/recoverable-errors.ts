/**
 * Sends the errors React recovers from to our logs: above all a failed
 * hydration (React error #418 and its kin), where the browser's first render
 * did not match the server's HTML and React drew the page again from scratch.
 *
 * The visitor sees a working page, so without this nothing tells us. Safari on
 * an iPhone failed to hydrate every scores page for weeks because it formats a
 * date differently from the server (lib/time.ts formatInstant), and the only
 * trace was a console line on a phone. The server half, and what it keeps, is
 * web/workers/competition-api/src/routes/recoverable-error.ts.
 *
 * React's own handling is unchanged: the error still reaches the console
 * (`reportError`, as React's default does), and the page still recovers.
 * Browser-only: entry-client.tsx passes this to `hydrateRoot`.
 */
import { redactShareKeys } from "./slug";

const ENDPOINT = "/api/comp/recoverable-error";
/** A page that fails once usually fails the same way again: a few is plenty. */
const MAX_REPORTS_PER_PAGE_LOAD = 3;

let sent = 0;

export interface RecoverableErrorReport {
  message: string;
  page: string;
  componentStack?: string;
  build: string;
}

/** The report for one error. The query is the visitor's, so only the path. */
export function buildReport(
  error: unknown,
  componentStack: string | undefined,
  pathname: string,
  build: string
): RecoverableErrorReport {
  const message = error instanceof Error ? error.message : String(error);
  return {
    message: redactShareKeys(message),
    page: redactShareKeys(pathname),
    ...(componentStack ? { componentStack: redactShareKeys(componentStack) } : {}),
    build,
  };
}

/** For hydrateRoot's `onRecoverableError`. Never throws. */
export function reportRecoverableError(
  error: unknown,
  info: { componentStack?: string },
  build: string
): void {
  // What React does when no handler is given, so the console still shows it.
  if (typeof reportError === "function") reportError(error);
  else console.error(error);

  if (sent >= MAX_REPORTS_PER_PAGE_LOAD) return;
  sent++;
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildReport(error, info.componentStack, window.location.pathname, build)),
      // The page may be left before the request is done.
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never be what breaks a page.
  }
}

/** Tests only: start a new "page load". */
export function resetReportCount(): void {
  sent = 0;
}
