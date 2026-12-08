/**
 * Runs work after the response has been sent.
 *
 * In a Worker request, the work is handed to `waitUntil`, which keeps the
 * request alive until the work finishes.
 *
 * Hono throws when it is asked for the execution context and there is none.
 * That happens in tests that call the app directly, and in code that runs
 * outside a request. The work then runs anyway, with nothing waiting for it
 * and its failure ignored. Callers use this only for work that may be lost.
 */

/** The one part of a Hono context that `afterResponse` needs. */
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
