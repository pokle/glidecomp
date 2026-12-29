/**
 * Whether a crawler sent a request, not a person's browser.
 *
 * A search engine draws our pages in a real browser, so it runs our error
 * reporter too. But it may give up on a file the page asked for, and the
 * reporter then says that a script or stylesheet of ours failed to load,
 * though the file was there. The daily check filed that as a fault on the
 * site, and reopened it (issue #1040).
 */

/**
 * The Accept-Language of Baidu's page renderer. It does not always say who it
 * is: some visits are `Baiduspider-render/2.0`, which Cloudflare verifies, and
 * some are `Chrome/99.0.4844.51` on Windows, which it does not. Both send this
 * list, from China Unicom's network, and nothing else that reached our workers
 * in the week to 29 December 2026 did.
 *
 * A person could choose the same five languages in the same order. They would
 * lose one thing: a report of a file that did not load.
 */
export const BAIDU_LANGUAGES = "zh-CN,en;q=0.9,en-GB;q=0.8,en-US;q=0.7,fr;q=0.6";

export function isCrawler(request: Request): boolean {
  // Cloudflare names the category of a bot it has verified ("Search Engine
  // Crawler"). It is empty for everyone else, and absent in local dev.
  const cf = request.cf as { verifiedBotCategory?: unknown } | undefined;
  if (cf?.verifiedBotCategory) return true;
  return request.headers.get("Accept-Language") === BAIDU_LANGUAGES;
}
