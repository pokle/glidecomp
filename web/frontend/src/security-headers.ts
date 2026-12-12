/**
 * The site's security headers, including the enforced Content-Security-Policy —
 * the ONE definition both delivery paths share:
 *
 * - static assets get them from `public/_headers` (the `/*` block), which
 *   Cloudflare Pages applies itself. That file cannot import anything, so it
 *   carries a literal copy, and `security-headers.test.ts` fails when the copy
 *   and this module disagree;
 * - Pages Function responses (the SSR'd `/comp*` pages) never see `_headers`,
 *   so `functions/_middleware.ts` adds these to any HTML response lacking them.
 *
 * `script-src 'self'` holds because no page carries an executable inline
 * script. Keep it that way rather than adding 'unsafe-inline':
 * - a classic script that must run before paint is a file in `public/`
 *   (theme-init.js, site-header.js), loaded with `<script src>`;
 * - Astro never inlines a bundled script (`assetsInlineLimit` in
 *   static/astro.config.mjs);
 * - data for the client is a `<script type="application/json">` block, which
 *   never executes (the SSR payload: src/ssr-data.ts);
 * - no `on*=` attributes — wire a listener (analysis page: data-close-dialog).
 * Violations are reported to /api/reports (REPORTING_ENDPOINTS below). The SSR e2e suite
 * (e2e/ssr.spec.ts, "Content-Security-Policy") fails on any it sees, and
 * security-headers.test.ts fails on an inline script in the page sources.
 */

const CSP_DIRECTIVES: ReadonlyArray<readonly [string, string]> = [
  ["default-src", "'self'"],
  ["base-uri", "'self'"],
  ["object-src", "'none'"],
  ["frame-ancestors", "'none'"],
  // googleusercontent: the Google profile picture on /onboarding.
  [
    "img-src",
    "'self' data: blob: https://*.tile.openstreetmap.org https://*.tile.opentopomap.org https://server.arcgisonline.com https://api.mapbox.com https://*.googleusercontent.com",
  ],
  // Mapbox GL (per its CSP guide) and Cloudflare Web Analytics' beacon POSTs.
  [
    "connect-src",
    "'self' https://api.mapbox.com https://*.tiles.mapbox.com https://events.mapbox.com https://cloudflareinsights.com",
  ],
  // Mapbox GL runs its worker from a blob: URL.
  ["worker-src", "'self' blob:"],
  ["child-src", "'self' blob:"],
  // Cloudflare Web Analytics, which Pages injects into every page.
  ["script-src", "'self' https://static.cloudflareinsights.com"],
  ["style-src", "'self' 'unsafe-inline' https://fonts.googleapis.com"],
  // data: is the KaTeX fonts Vite inlines into the /scoring/gap CSS.
  ["font-src", "'self' data: https://fonts.gstatic.com"],
  ["report-to", "reports"],
  // For Firefox, which sends CSP reports only this older way.
  ["report-uri", "/api/reports"],
];

export const CONTENT_SECURITY_POLICY = CSP_DIRECTIVES.map(([k, v]) => `${k} ${v}`).join("; ");

/**
 * Trusted Types for the two vanilla-TS pages, `/analysis` and `/replay`
 * (security review proposal A4, 2026-10-01). Under
 * `require-trusted-types-for 'script'` the browser refuses a plain string at
 * every DOM XSS sink unless a named policy minted it; `trusted-types` lists the
 * policies a page may create (src/trusted-types.ts explains each).
 *
 * REPORT-ONLY first, as A4 proposes: the browser reports to /api/reports
 * what it would have refused and blocks nothing.
 * It is a separate header from the enforced CSP above (a page may carry both),
 * and `public/_headers` applies it to those two paths only — the SPA, with
 * React's own internals, is not yet covered.
 * `e2e/trusted-types.spec.ts` loads both pages with this policy ENFORCED and
 * fails on any violation, so the switch to enforcing is a header rename once
 * production reports are quiet.
 */
export const TRUSTED_TYPES_POLICY_NAMES = ["default", "lit-html", "dompurify"] as const;

export const TRUSTED_TYPES_POLICY = [
  "require-trusted-types-for 'script'",
  `trusted-types ${TRUSTED_TYPES_POLICY_NAMES.join(" ")}`,
].join("; ");

export const TRUSTED_TYPES_REPORT_ONLY_POLICY = `${TRUSTED_TYPES_POLICY}; report-to reports; report-uri /api/reports`;

/** The `_headers` paths that carry `TRUSTED_TYPES_HEADERS`. */
export const TRUSTED_TYPES_PATHS = ["/analysis*", "/replay*"] as const;

export const TRUSTED_TYPES_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy-Report-Only": TRUSTED_TYPES_REPORT_ONLY_POLICY,
};

/**
 * Geolocation is allowed to this origin and to no other, because every map
 * carries a "Find my location" button (the Geolocate control in
 * src/analysis/mapbox-provider.ts) and a competition is run from a hill, on a
 * phone. Before it enables itself the button asks the browser whether
 * geolocation is "denied". Under `geolocation=()` Chrome, Edge and Chrome on
 * Android answered yes without asking the reader, because that value denies
 * our own pages too, so the button was dead in all three. Safari did not
 * enforce the header, so an iPhone hid the fault (found 2026-11-15).
 *
 * `(self)` opens nothing to anyone else: a frame from another origin still
 * gets no position, and the browser asks the reader before it gives one to us.
 * What the header no longer does is stop a script that runs on this origin
 * from asking, or, for a reader who has already allowed this site, from
 * reading a position with no prompt. The defence against such a script is the
 * enforced Content-Security-Policy above, and that is one more reason to keep
 * `script-src 'self'` as it is.
 *
 * Microphone and camera have no use on this site and stay denied to everyone.
 * e2e/ssr.spec.ts ("Permissions-Policy") asks a browser the button's own
 * question against the served pages.
 *
 * Each feature reports a refusal to the `reports` endpoint: something on our
 * pages asked for what the policy denies.
 */
const PERMISSIONS_POLICY = "geolocation=(self);report-to=reports, microphone=();report-to=reports, camera=();report-to=reports";

/**
 * Where the browser sends the reports it writes itself: CSP violations,
 * Permissions-Policy violations and crashes (an out-of-memory or unresponsive
 * tab). The browser-errors worker logs them (docs/observability.md).
 *
 * `crash-reporting` is the name Chrome sends crash reports to. There is
 * deliberately no `default` endpoint: it would also receive every deprecation
 * and intervention notice, from every visitor, on every page.
 */
const REPORTING_ENDPOINTS = 'reports="/api/reports", crash-reporting="/api/reports"';

/** Header name → value, in the order `_headers` lists them. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": PERMISSIONS_POLICY,
  "Reporting-Endpoints": REPORTING_ENDPOINTS,
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
};
