/**
 * Every error that happens in a visitor's browser, sent to our logs.
 *
 * Without this, an error on a visitor's phone is a line in a console nobody
 * reads. Safari failed to hydrate every scores page for weeks, and nothing
 * told us (docs/observability.md). Each report goes to the browser-errors
 * worker (web/workers/browser-errors), which writes it to Workers Logs, where
 * Issues groups it. Nothing is stored on the server.
 *
 * What it catches, once `installBrowserErrorReporting()` has run in a page's
 * entry:
 *
 * - "error": an exception nothing caught (window `error`);
 * - "rejection": a promise that failed with nothing to catch it;
 * - "resource": one of our own scripts or stylesheets that failed to load;
 * - "react-caught", "react-uncaught", "react-recoverable": through the root
 *   options `reactRootErrorOptions()` gives createRoot and hydrateRoot. Caught
 *   means AppErrorBoundary showed its screen; recoverable is above all a
 *   failed hydration (#418).
 *
 * It does not report what is not ours or says nothing: a browser extension's
 * errors, a cross-origin "Script error." with no detail, the harmless
 * ResizeObserver loop warning, a fetch the page itself aborted. Nor anything
 * after the page has started reloading for a new deploy
 * (react/lib/stale-deploy.ts): that is a stale tab on its way out, and the
 * reload is the fix. Nor an import dropped because the page is leaving for
 * another.
 *
 * ## Buffered, then sent when it can be
 *
 * A report is written to localStorage first, then sent. It stays there until
 * the server has answered, so a report survives a dropped connection, a phone
 * with no signal on launch, a closed tab or a crash, and goes with the next
 * page load that can send it. The buffer is shared by every tab; a Web Lock
 * lets one tab send at a time, so a report is not sent twice. When the page
 * is hidden or left, whatever is waiting goes in one `sendBeacon`.
 *
 * Each report carries the build and the page it happened on, because it may
 * be sent from a later page, after a deploy.
 *
 * ## Floods
 *
 * A render loop or a timer can throw thousands of times a second. In the
 * browser:
 *
 * - the same error again only adds to its `count`: one report, not many;
 * - a page load captures at most MAX_CAPTURES_PER_PAGE_LOAD times, then stops
 *   listening to itself;
 * - the buffer holds at most MAX_BUFFERED reports and drops any older than
 *   MAX_AGE_MS;
 * - a browser sends at most DAILY_SEND_LIMIT reports a day;
 * - a tab sends at most one batch of MAX_BATCH every MIN_SEND_INTERVAL_MS,
 *   backs off after a failure, and pauses for PAUSE_AFTER_429_MS when the
 *   server says it is getting too many.
 *
 * The worker has its own limits as well (web/workers/browser-errors).
 *
 * Reporting must never be what breaks a page: nothing here throws. No
 * `window` at module scope, so the SSR bundle may import it.
 */
import { redactShareKeys } from "./react/lib/slug";
import { isChunkLoadError, isLeavingPage, isReloadingForNewDeploy } from "./react/lib/stale-deploy";

export const ENDPOINT = "/api/browser-errors";

/** Which page bundle is reporting. The worker accepts these and no others. */
export type BrowserErrorEntry = "app" | "analysis" | "replay" | "content";

export type BrowserErrorKind =
  | "error"
  | "rejection"
  | "resource"
  | "react-caught"
  | "react-uncaught"
  | "react-recoverable";

/** One report as it is buffered and sent (web/workers/browser-errors/src/report.ts). */
export interface BrowserErrorReport {
  /** Ours, to remove it once sent. Not sent. */
  id: string;
  kind: BrowserErrorKind;
  name?: string;
  message: string;
  stack?: string;
  componentStack?: string;
  /** `file:line:column`, when the browser said where. */
  source?: string;
  /** The page's path, without its query. */
  page: string;
  entry: BrowserErrorEntry;
  build: string;
  /** How many times it happened before it was sent. */
  count: number;
  /** Epoch milliseconds. */
  firstSeen: number;
  lastSeen: number;
}

// The limits. Each is explained in the module comment above.
export const MAX_CAPTURES_PER_PAGE_LOAD = 50;
export const MAX_BUFFERED = 30;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const DAILY_SEND_LIMIT = 100;
/** The worker's MAX_LINES_PER_REQUEST: it logs no more than this from one request. */
export const MAX_BATCH = 3;
/** Under the worker's 32 KiB cap, and sendBeacon's 64 KiB. */
export const MAX_BATCH_BYTES = 24 * 1024;
/** The wait after an error before sending, so errors that come together go together. */
export const SEND_DELAY_MS = 5_000;
export const MIN_SEND_INTERVAL_MS = 10_000;
/** The first wait after a failed send; doubled each time, up to MAX_BACKOFF_MS. */
export const FIRST_BACKOFF_MS = 30_000;
export const MAX_BACKOFF_MS = 30 * 60 * 1000;
export const PAUSE_AFTER_429_MS = 10 * 60 * 1000;
/** Before the first send of a page load, so it does not compete with the page. */
export const STARTUP_DELAY_MS = 5_000;

const MAX_MESSAGE = 500;
const MAX_STACK = 3000;

export const STORAGE_KEY = "glidecomp.browser-errors";
const LOCK_NAME = "glidecomp.browser-errors";

/** What is kept in localStorage. */
interface Stored {
  reports: BrowserErrorReport[];
  /** The UTC day `sentToday` counts, `YYYY-MM-DD`. */
  day: string;
  sentToday: number;
  /** Epoch ms before which nothing is sent (the server answered 429). */
  pausedUntil: number;
}

interface Config {
  entry: BrowserErrorEntry;
  build: string;
}

let config: Config | null = null;
let captures = 0;
/** Errors already reported, so the same object is not reported twice (React, then window). */
let reported = new WeakSet<object>();
/** Where reports live when localStorage cannot be used (private mode, disabled storage). */
let memory: Stored | null = null;
/** Ids being sent right now by this tab. */
const inFlight = new Set<string>();
let sending = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = 0;
let lastSendAt = 0;
let backoffMs = 0;

// ── Storage ──────────────────────────────────────────────────────────────────

function today(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function empty(now: number): Stored {
  return { reports: [], day: today(now), sentToday: 0, pausedUntil: 0 };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** What is buffered now, with stale reports and yesterday's count gone. */
function load(now = Date.now()): Stored {
  let stored: Stored | null = memory;
  const ls = storage();
  if (ls) {
    try {
      const raw = ls.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
      stored = parsed && Array.isArray(parsed.reports)
        ? {
            reports: parsed.reports,
            day: typeof parsed.day === "string" ? parsed.day : today(now),
            sentToday: typeof parsed.sentToday === "number" ? parsed.sentToday : 0,
            pausedUntil: typeof parsed.pausedUntil === "number" ? parsed.pausedUntil : 0,
          }
        : null;
    } catch {
      stored = memory;
    }
  }
  const s = stored ?? empty(now);
  if (s.day !== today(now)) {
    s.day = today(now);
    s.sentToday = 0;
  }
  s.reports = s.reports.filter((r) => r && typeof r.id === "string" && now - r.lastSeen < MAX_AGE_MS);
  return s;
}

function save(s: Stored): void {
  const ls = storage();
  if (ls) {
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(s));
      memory = null;
      return;
    } catch {
      // Full or refused: keep them for this page load at least.
    }
  }
  memory = s;
}

// ── Capturing ────────────────────────────────────────────────────────────────

function cut(text: string | undefined, max: number): string | undefined {
  return text ? redactShareKeys(text.slice(0, max)) : undefined;
}

/** The name, message and stack of whatever was thrown. */
function describeThrown(thrown: unknown): { name?: string; message: string; stack?: string } {
  if (thrown && typeof thrown === "object") {
    const e = thrown as { name?: unknown; message?: unknown; stack?: unknown };
    if (typeof e.message === "string") {
      return {
        name: typeof e.name === "string" ? e.name : undefined,
        message: e.message || "(no message)",
        stack: typeof e.stack === "string" ? e.stack : undefined,
      };
    }
    try {
      return { message: `Non-Error thrown: ${JSON.stringify(thrown)}` };
    } catch {
      return { message: `Non-Error thrown: ${Object.prototype.toString.call(thrown)}` };
    }
  }
  return { message: thrown === undefined ? "undefined" : String(thrown) };
}

const EXTENSION = /\b(?:chrome|moz|safari|safari-web|ms-browser)-extension:\/\//;

/** Not ours, or says nothing we could act on. */
export function isNoise(r: { name?: string; message: string; stack?: string; source?: string }): boolean {
  if (/^Script error\.?$/.test(r.message) && !r.stack) return true;
  if (EXTENSION.test(r.stack ?? "") || EXTENSION.test(r.source ?? "")) return true;
  if (/^ResizeObserver loop/.test(r.message)) return true;
  if (r.name === "AbortError") return true;
  return false;
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The same error, on the same page of the same build: one report, counted. */
function sameError(a: BrowserErrorReport, b: Omit<BrowserErrorReport, "id" | "count" | "firstSeen" | "lastSeen">): boolean {
  return (
    a.kind === b.kind &&
    a.name === b.name &&
    a.message === b.message &&
    a.source === b.source &&
    a.page === b.page &&
    a.entry === b.entry &&
    a.build === b.build
  );
}

/** Buffer one error and arrange for it to be sent. Never throws. */
function capture(
  kind: BrowserErrorKind,
  thrown: unknown,
  extra: { componentStack?: string; source?: string } = {}
): void {
  try {
    if (!config) return;
    if (isReloadingForNewDeploy()) return;
    if (isLeavingPage() && isChunkLoadError(thrown)) return;
    if (thrown && typeof thrown === "object") {
      if (reported.has(thrown)) return;
      reported.add(thrown);
    }
    if (captures >= MAX_CAPTURES_PER_PAGE_LOAD) return;
    captures++;

    const described = describeThrown(thrown);
    if (isNoise({ ...described, source: extra.source })) return;

    const now = Date.now();
    const fields = {
      kind,
      name: described.name,
      message: cut(described.message, MAX_MESSAGE)!,
      stack: cut(described.stack, MAX_STACK),
      componentStack: cut(extra.componentStack, MAX_STACK),
      source: cut(extra.source, 300),
      page: redactShareKeys(window.location.pathname),
      entry: config.entry,
      build: config.build,
    };
    const s = load(now);
    const existing = s.reports.find((r) => sameError(r, fields));
    if (existing) {
      existing.count++;
      existing.lastSeen = now;
    } else if (s.reports.length < MAX_BUFFERED) {
      s.reports.push({ id: newId(), ...fields, count: 1, firstSeen: now, lastSeen: now });
    } else {
      // Full: the first errors are usually the cause of the later ones.
      return;
    }
    save(s);
    schedule(SEND_DELAY_MS);
  } catch {
    // Reporting must never be what breaks a page.
  }
}

/** Report an error by hand: one the page caught and showed, but that is still a bug. */
export function reportBrowserError(thrown: unknown, kind: BrowserErrorKind = "error"): void {
  capture(kind, thrown);
}

function onWindowError(event: Event): void {
  const target = event.target;
  if (target && target !== window && typeof Element !== "undefined" && target instanceof Element) {
    onResourceError(target);
    return;
  }
  const e = event as ErrorEvent;
  const source = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined;
  capture("error", e.error ?? e.message, { source });
}

/** Our own scripts and stylesheets only: a blocked third-party script is the visitor's choice. */
function onResourceError(element: Element): void {
  const tag = element.tagName.toLowerCase();
  const url =
    tag === "script"
      ? (element as HTMLScriptElement).src
      : tag === "link" && (element as HTMLLinkElement).rel === "stylesheet"
        ? (element as HTMLLinkElement).href
        : "";
  if (!url) return;
  try {
    const parsed = new URL(url, window.location.href);
    if (parsed.origin !== window.location.origin) return;
    capture("resource", { name: "ResourceError", message: `Failed to load ${tag} ${parsed.pathname}` });
  } catch {
    // A URL we cannot read is not one of ours.
  }
}

function onRejection(event: PromiseRejectionEvent): void {
  capture("rejection", event.reason);
}

// ── React ────────────────────────────────────────────────────────────────────

interface ErrorInfo {
  componentStack?: string;
}

/**
 * The error options for `createRoot` and `hydrateRoot`. Each reports, then
 * does what React does by default, so the console still shows the error.
 */
export function reactRootErrorOptions(): {
  onCaughtError: (error: unknown, info: ErrorInfo) => void;
  onUncaughtError: (error: unknown, info: ErrorInfo) => void;
  onRecoverableError: (error: unknown, info: ErrorInfo) => void;
} {
  return {
    onCaughtError(error, info) {
      capture("react-caught", error, { componentStack: info.componentStack });
      console.error(error);
    },
    onUncaughtError(error, info) {
      capture("react-uncaught", error, { componentStack: info.componentStack });
      rethrowToConsole(error);
    },
    onRecoverableError(error, info) {
      capture("react-recoverable", error, { componentStack: info.componentStack });
      rethrowToConsole(error);
    },
  };
}

/** React's default for uncaught and recoverable errors. The window listener
 * skips it: the error is already in `reported`. */
function rethrowToConsole(error: unknown): void {
  if (typeof reportError === "function") reportError(error);
  else console.error(error);
}

// ── Sending ──────────────────────────────────────────────────────────────────

/** Send in `ms`, unless a send is already due sooner. */
function schedule(ms: number): void {
  const at = Date.now() + Math.max(ms, 0);
  if (timer !== null && timerAt <= at) return;
  if (timer !== null) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => {
    timer = null;
    void send();
  }, Math.max(ms, 0));
}

/** The next batch: oldest first, within MAX_BATCH, MAX_BATCH_BYTES and today's allowance. */
function nextBatch(s: Stored): BrowserErrorReport[] {
  const allowance = Math.min(MAX_BATCH, DAILY_SEND_LIMIT - s.sentToday);
  const batch: BrowserErrorReport[] = [];
  let bytes = 20;
  for (const r of [...s.reports].sort((a, b) => a.firstSeen - b.firstSeen)) {
    if (batch.length >= allowance) break;
    if (inFlight.has(r.id)) continue;
    const size = JSON.stringify(wire(r)).length + 1;
    if (bytes + size > MAX_BATCH_BYTES) break;
    bytes += size;
    batch.push(r);
  }
  return batch;
}

/** What goes over the wire: the report without our id. */
function wire(r: BrowserErrorReport): Omit<BrowserErrorReport, "id"> {
  const { id: _id, ...rest } = r;
  return rest;
}

function body(batch: BrowserErrorReport[]): string {
  return JSON.stringify({ reports: batch.map(wire) });
}

/** Take sent (or refused) reports out of the buffer and count them against today. */
function settle(ids: string[], counted: number, pausedUntil = 0): void {
  const s = load();
  const gone = new Set(ids);
  s.reports = s.reports.filter((r) => !gone.has(r.id));
  s.sentToday += counted;
  if (pausedUntil) s.pausedUntil = pausedUntil;
  save(s);
}

function online(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/** Hold the cross-tab lock while `fn` runs, or skip if another tab holds it. */
async function withSendLock(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks?.request) return fn();
  await locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
    // Another tab is sending; it reads the same buffer, so ours go too.
    if (lock) await fn();
  });
}

/** Send one batch with fetch, and arrange the next. */
async function send(): Promise<void> {
  if (!config || sending) return;
  const now = Date.now();
  if (!online()) return; // The `online` listener sends when it is back.
  const s = load(now);
  if (s.reports.length === 0) return;
  if (s.pausedUntil > now) return schedule(s.pausedUntil - now);
  if (s.sentToday >= DAILY_SEND_LIMIT) return;
  if (now - lastSendAt < MIN_SEND_INTERVAL_MS) return schedule(lastSendAt + MIN_SEND_INTERVAL_MS - now);

  sending = true;
  let next: number | null = null;
  try {
    await withSendLock(async () => {
      const batch = nextBatch(load());
      if (batch.length === 0) return;
      const ids = batch.map((r) => r.id);
      for (const id of ids) inFlight.add(id);
      lastSendAt = Date.now();
      try {
        const res = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body(batch),
          credentials: "omit",
        });
        if (res.status === 429) {
          // Too many from here or from everyone: these are dropped, not
          // retried (a 4xx is an answer), and this browser stays quiet a while.
          settle(ids, 0, Date.now() + PAUSE_AFTER_429_MS);
          next = PAUSE_AFTER_429_MS;
        } else if (res.status < 500) {
          // Sent, or refused for good (a 4xx is an answer, never retried).
          settle(ids, batch.length);
          backoffMs = 0;
          next = MIN_SEND_INTERVAL_MS;
        } else {
          backoffMs = backoffMs ? Math.min(backoffMs * 2, MAX_BACKOFF_MS) : FIRST_BACKOFF_MS;
          next = backoffMs;
        }
      } catch {
        // No connection, or it dropped: they stay buffered for later.
        backoffMs = backoffMs ? Math.min(backoffMs * 2, MAX_BACKOFF_MS) : FIRST_BACKOFF_MS;
        next = backoffMs;
      } finally {
        for (const id of ids) inFlight.delete(id);
      }
    });
  } catch {
    // A lock or storage failure: try again later rather than never.
    next = FIRST_BACKOFF_MS;
  } finally {
    sending = false;
  }
  if (next !== null && load().reports.length > 0) schedule(next);
}

/**
 * The page is being hidden or left: hand one batch to the browser, which
 * sends it even after the page is gone. A beacon that the browser accepts is
 * taken as sent; one it refuses stays buffered for the next page load.
 */
function sendBeacon(): void {
  try {
    if (!config || !online()) return;
    if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
    const now = Date.now();
    const s = load(now);
    if (s.pausedUntil > now || s.sentToday >= DAILY_SEND_LIMIT) return;
    const batch = nextBatch(s);
    if (batch.length === 0) return;
    if (navigator.sendBeacon(ENDPOINT, body(batch))) {
      settle(batch.map((r) => r.id), batch.length);
    }
  } catch {
    // The next page load sends them.
  }
}

// ── Installing ───────────────────────────────────────────────────────────────

function onOnline(): void {
  schedule(0);
}

function onVisibilityChange(): void {
  if (document.visibilityState === "hidden") sendBeacon();
}

/**
 * Start reporting this page's errors, and send any that earlier pages left
 * buffered. Call it first thing in a page's entry. Safe to call twice.
 */
export function installBrowserErrorReporting(options: { entry: BrowserErrorEntry; build: string }): void {
  if (config || typeof window === "undefined") return;
  config = { entry: options.entry, build: options.build.slice(0, 12) || "unknown" };
  try {
    window.addEventListener("error", onWindowError, true);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", sendBeacon);
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (load().reports.length > 0) schedule(STARTUP_DELAY_MS);
  } catch {
    // Reporting must never be what breaks a page.
  }
}

/** Tests only: forget everything, as a new page load would. */
export function resetBrowserErrorsForTests(): void {
  if (typeof window !== "undefined") {
    window.removeEventListener("error", onWindowError, true);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("pagehide", sendBeacon);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }
  config = null;
  captures = 0;
  reported = new WeakSet();
  memory = null;
  inFlight.clear();
  sending = false;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  timerAt = 0;
  lastSendAt = 0;
  backoffMs = 0;
}
