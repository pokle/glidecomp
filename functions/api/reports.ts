/**
 * The reports a browser writes itself (CSP and Permissions-Policy violations,
 * crashes), forwarded to the browser-errors worker, which reads and logs them
 * (web/workers/browser-errors/src/browser-reports.ts). The headers that send
 * them here are in web/frontend/src/security-headers.ts.
 */
export { onRequest } from "./browser-errors";
