/**
 * Formatting helpers. Pure and SSR-safe, except `downloadFile`, which touches
 * the DOM only when called.
 */

/**
 * Fixed locale for date formatting. These helpers render on both the SSR
 * server (workerd) and the browser; a `undefined` locale resolves differently
 * in each runtime and would cause hydration mismatches. Pinning en-GB keeps
 * the "12 Jan 2026" day-month-year style the UI already used and makes the
 * output deterministic across server and client.
 */
const DATE_LOCALE = "en-GB";

export function relativeTime(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export function formatDate(iso: string): string {
  // Pin the zone too: this formats an instant (with a time component), so a
  // runtime-local zone would render a different calendar day server vs client
  // for timestamps near midnight UTC — a hydration mismatch. UTC is fine for
  // the "created …" fallback this drives.
  return new Date(iso).toLocaleDateString(DATE_LOCALE, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Task dates are bare YYYY-MM-DD; anchor to local midnight before formatting. */
export function formatTaskDate(date: string, opts?: Intl.DateTimeFormatOptions): string {
  return new Date(date + "T00:00:00").toLocaleDateString(
    DATE_LOCALE,
    opts ?? { weekday: "short", year: "numeric", month: "short", day: "numeric" }
  );
}

export function categoryLabel(cat: string): string {
  return cat === "hg" ? "HG" : "PG";
}

/**
 * "Today" as a bare YYYY-MM-DD string in the given IANA zone (or the runtime
 * local zone when null). Used to tell whether a comp has finished flying;
 * computed once on the SSR server and passed to the client so the verdict is
 * deterministic across the hydration boundary (see loadCompDetail /
 * isCompFinished).
 */
export function todayInZone(timezone: string | null, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone ?? undefined,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Compact range over bare YYYY-MM-DD task dates: "10–16 Jan 2026",
 * "28 Jan – 2 Feb 2026", or a single date when first === last.
 */
export function formatTaskDateRange(first: string, last: string): string {
  const short: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
  if (first === last) return formatTaskDate(first, short);
  return `${formatTaskDate(first, { month: "short", day: "numeric" })} – ${formatTaskDate(last, short)}`;
}

export function scoringFormatLabel(format: string | undefined): string {
  return format === "open_distance" ? "Open distance" : "GAP";
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Round and add thousands separators: 225033.4 → "225,033". */
export function formatScore(score: number): string {
  return Math.round(score).toLocaleString("en-US");
}

/**
 * A score printed beside a rank, in the competition's scoring format. Use it
 * wherever the reader can see a rank; prose ("your 700-point total") keeps
 * formatScore.
 *
 * GAP: one decimal, thousands separators — 812.44 → "812.4", 1000 →
 * "1,000.0". Ranks tie on the one-decimal total (S7F 2026 §15), so a
 * whole-point figure would show 700.4 and 699.6 as "700" in two different
 * places with nothing to say why.
 *
 * Open distance: whole numbers — 12345 → "12,345", never "12,345.0". The
 * score is the metres flown, which the scorer already rounds to the metre,
 * so a decimal place could only ever print ".0".
 *
 * The format is required, not defaulted, so that no call site can print an
 * open-distance score with GAP's decimal place by forgetting to pass it.
 */
export function formatRankedScore(score: number, format: string | null | undefined): string {
  if (format === "open_distance") return formatScore(score);
  return (Math.round(score * 10) / 10).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/**
 * Treat close_date as end-of-day local time (a date like "2026-12-31"
 * parsed by new Date() is midnight UTC, which is already past in UTC+
 * timezones).
 */
export function isPastCloseDate(closeDate: string | null): boolean {
  return (
    closeDate != null && closeDate !== "" && new Date() > new Date(closeDate + "T23:59:59")
  );
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
