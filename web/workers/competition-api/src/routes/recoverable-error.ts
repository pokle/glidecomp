/**
 * Collects the errors React recovered from in a visitor's browser — above all
 * a failed hydration (React error #418 and its kin), where the first render in
 * the browser did not match the server's HTML and React drew the page again
 * from scratch. The visitor sees a page that works, so nothing else would ever
 * tell us: an iPhone failed to hydrate every scores page for weeks because
 * Safari formats a date differently from workerd (lib/time.ts formatInstant),
 * and the only trace was a console line on a phone.
 *
 * Nothing is stored. Each report is one `console.error` line, which Workers
 * Logs keeps and Issues groups (docs/observability.md). The browser half is
 * `reportRecoverableError` in web/frontend/src/react/lib/recoverable-errors.ts,
 * wired to `hydrateRoot`'s `onRecoverableError`.
 *
 * Public and unauthenticated, because the visitor may be anyone. So the body
 * is capped, every field is cut to length, the answer is always an empty 204,
 * and every string is passed through `redactShareKeys` — a hidden comp's page
 * path carries its share key, and a log line must never hold a working link.
 */
import { Hono } from "hono";
import type { PublicEnv } from "../env";
import { redactShareKeys } from "../share-key";

const MAX_BODY_BYTES = 8 * 1024;
const MAX_MESSAGE = 500;
const MAX_STACK = 2000;
const MAX_PAGE = 300;
const MAX_AGENT = 300;

function field(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return redactShareKeys(value.slice(0, max));
}

/** Only the path: a query or fragment is the visitor's, not the page's. */
function pagePath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  return field(value.split(/[?#]/)[0], MAX_PAGE);
}

export const recoverableErrorRoutes = new Hono<PublicEnv>().post(
  "/api/comp/recoverable-error",
  async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return c.body(null, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.body(null, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.body(null, 400);
    }
    const message = field(body.message, MAX_MESSAGE);
    if (!message) return c.body(null, 400);

    console.error(
      "[recoverable-error] React recovered from an error in a browser",
      JSON.stringify({
        message,
        page: pagePath(body.page),
        componentStack: field(body.componentStack, MAX_STACK),
        build: field(body.build, 40),
        userAgent: field(c.req.header("User-Agent") ?? null, MAX_AGENT),
      })
    );
    return c.body(null, 204);
  }
);
