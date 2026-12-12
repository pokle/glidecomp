/**
 * Where CSP reports went before /api/reports. A tab opened before that change
 * still reports here until it is reloaded, so this forwards to the
 * browser-errors worker too, which reads it the same way.
 */
export { onRequest } from "./browser-errors";
