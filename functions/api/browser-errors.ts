/**
 * Pages Function forwarding POST /api/browser-errors to the browser-errors
 * worker over its service binding. ./reports.ts and ./csp-report.ts forward
 * the browser's own reports with this same function. The worker checks,
 * limits and logs (web/workers/browser-errors); this only forwards, because a
 * Pages Function's logs are kept nowhere (docs/observability.md) and a
 * worker's are.
 *
 * If the worker cannot be reached (a branch preview deployed before the
 * worker's first production deploy, or the binding failing), the answer is
 * 503, so the browser keeps its reports and tries again later rather than
 * dropping them (web/frontend/src/browser-errors.ts).
 */

interface Env {
  BROWSER_ERRORS?: Fetcher;
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const worker = context.env.BROWSER_ERRORS;
  if (!worker) return new Response(null, { status: 503 });
  try {
    return await worker.fetch(context.request);
  } catch {
    return new Response(null, { status: 503 });
  }
};
