#!/usr/bin/env node
/**
 * Open server-rendered comp pages in real Safari and list the ones that fail
 * to hydrate (React error #418). See docs/ssr.md, "Checking hydration in
 * Safari".
 *
 *   safaridriver -p 4724            # in another terminal; leave it running
 *   node web/scripts/safari-hydration-sweep.mjs /comp/big-k-2026-kxue
 *
 * Arguments are paths, each a competition's page with its slug
 * (`/comp/<slug>-<id>`, not `/comp/<id>`: the crawl follows only links that
 * start with a seed). Environment:
 *
 *   ORIGIN   site to test (default https://glidecomp.com)
 *   PORT     safaridriver's port (default 4724)
 *   MAX      most pages to open (default 60)
 *   NOCRAWL  set to open only the paths given
 *   VERBOSE  set to print the text differences for clean pages too
 *
 * How a failure is seen: Safari's WebDriver cannot read the console. But a
 * page that fails to hydrate reports it (src/browser-errors.ts), and the
 * report waits in localStorage for SEND_DELAY_MS (5 s) before it is sent. The
 * probe runs before then and looks there for a "react-recoverable" report of
 * its own page. The script then fetches the server's HTML again and prints the
 * text that only the server or only the browser has, which names the
 * mismatch. Text the page adds after mount (zone abbreviations, client-only
 * sections) shows there too, so read the differences only for a page that
 * reported.
 *
 * The automation window is signed out and has no stored preferences.
 */
const ORIGIN = process.env.ORIGIN ?? "https://glidecomp.com";
const DRIVER = `http://localhost:${process.env.PORT ?? 4724}`;
const MAX = Number(process.env.MAX ?? 60);
const seeds = process.argv.slice(2);
if (seeds.length === 0) {
  console.error("usage: safari-hydration-sweep.mjs /comp/<slug>-<id> [...]");
  process.exit(2);
}

const call = async (method, path, body) => {
  const res = await fetch(DRIVER + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res.json()).value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const session = await call("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari" } } });
if (!session?.sessionId) {
  console.error("No Safari session:", session?.message ?? JSON.stringify(session));
  console.error("See docs/ssr.md, 'Checking hydration in Safari', for the two usual causes.");
  process.exit(1);
}
const S = `/session/${session.sessionId}`;

// Runs in the page. `arguments[arguments.length - 1]` is WebDriver's callback.
const PROBE = `const done = arguments[arguments.length - 1];
(async () => {
  let reported = 0;
  try {
    const buffered = JSON.parse(localStorage.getItem("glidecomp.browser-errors") ?? "{}").reports ?? [];
    reported = buffered.filter((r) => r.kind === "react-recoverable" && r.page === location.pathname).length;
  } catch {}
  const texts = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const out = [];
    let n;
    while ((n = walker.nextNode())) {
      const p = n.parentElement;
      if (p && /^(SCRIPT|STYLE|NOSCRIPT)$/.test(p.tagName)) continue;
      const t = n.nodeValue.trim();
      if (t) out.push(t);
    }
    return out;
  };
  let server = [];
  try {
    const html = await (await fetch(location.href, { cache: "no-store", credentials: "omit" })).text();
    server = texts(new DOMParser().parseFromString(html, "text/html").body);
  } catch {}
  const live = texts(document.body);
  const L = new Set(live), V = new Set(server);
  const links = [...document.querySelectorAll('a[href^="/comp/"]')].map((a) => a.getAttribute("href").split("#")[0].split("?")[0]);
  done({
    reported,
    serverOnly: server.filter((t) => !L.has(t)).slice(0, 12),
    browserOnly: live.filter((t) => !V.has(t)).slice(0, 12),
    links: [...new Set(links)],
  });
})().catch((e) => done({ error: String(e) }));`;

const seen = new Set();
const queue = [...seeds];
let failed = 0;
try {
  await call("POST", `${S}/timeouts`, { script: 30000, pageLoad: 60000 });
  while (queue.length && seen.size < MAX) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    await call("POST", `${S}/url`, { url: ORIGIN + path });
    await sleep(3500); // hydration and its report, before the report is sent (5 s)
    const r = await call("POST", `${S}/execute/async`, { script: PROBE, args: [] });
    if (r?.reported) failed++;
    console.log(`${r?.reported ? "HYDRATION ERROR" : "ok             "} ${path}${r?.error ? ` (probe failed: ${r.error})` : ""}`);
    if (r?.reported || process.env.VERBOSE) {
      console.log("   server only: ", JSON.stringify(r.serverOnly));
      console.log("   browser only:", JSON.stringify(r.browserOnly));
    }
    if (!process.env.NOCRAWL) {
      for (const link of r?.links ?? []) {
        if (/\.(pdf|csv|zip)$/.test(link) || seen.has(link)) continue;
        if (seeds.some((seed) => link === seed || link.startsWith(`${seed}/`))) queue.push(link);
      }
    }
  }
} finally {
  await call("DELETE", S);
}
console.log(`${seen.size} pages opened, ${failed} with a hydration error.`);
process.exit(failed ? 1 : 0);
