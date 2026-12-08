/**
 * Work that runs after the response, on the request's `waitUntil`.
 *
 * Hono's `executionCtx` getter throws when there is no ExecutionContext
 * (tests that invoke the app directly, non-request code). The work is
 * best-effort either way, so it then runs unanchored.
 */

/** Structural view of a Hono context: the (possibly absent) execution context. */
export interface BackgroundContext {
  executionCtx: { waitUntil(promise: Promise<unknown>): void };
}

export function afterResponse(c: BackgroundContext, work: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work.catch(() => {});
  }
}
