/**
 * Masking what a log line must never hold.
 *
 * Here because two workers write text from outside into Workers Logs:
 * competition-api (its own errors, which quote URLs) and browser-errors
 * (whatever a visitor's browser reports). A hidden comp's share key travels in
 * its URL (competition-api/src/share-key.ts), so a log line that quotes one
 * hands out a working link. A worker that masked keys differently from the
 * other would leak them, and nothing would notice. The frontend's copy of the
 * share-key rule is `redactShareKeys` in web/frontend/src/react/lib/slug.ts.
 */

/**
 * Text with every share key in it masked: `vzuq_7hq2m9xk4rwd` → `vzuq_[key]`.
 */
export function redactShareKeys(text: string): string {
  return text.replace(/([a-z]+)_[a-z0-9]{12}(?![a-z0-9])/g, "$1_[key]");
}

/**
 * Text with the query and fragment of every URL in it dropped:
 * `https://x/y?code=abc` → `https://x/y?[query]`. A query is the visitor's
 * (an OAuth `code`, a search), not the page's.
 */
export function redactUrlQueries(text: string): string {
  // A URL is absolute (`https://…`) or a path that starts a word (`/comp/…`),
  // so "and/or?" in a sentence is left alone.
  return text.replace(/((?:https?:\/\/|(?<![\w./])\/)[^\s?#"'()<>]*)[?#][^\s"'()<>]+/g, "$1?[query]");
}

/** Both of the above, for any text from outside that goes into a log line. */
export function redactForLog(text: string): string {
  return redactShareKeys(redactUrlQueries(text));
}
