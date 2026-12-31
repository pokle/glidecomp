/**
 * Formatting helpers. Pure and SSR-safe, except `downloadFile`, which touches
 * the DOM only when called.
 */
import { MONTHS_LONG, MONTHS_SHORT, WEEKDAYS_LONG } from "./date-names";

/** Which parts of a date to print. The order and punctuation are en-GB's. */
export interface DateParts {
  weekday?: "short" | "long";
  day?: "numeric";
  month?: "short" | "long";
  year?: "numeric";
}

/**
 * A calendar date as en-GB writes it: "Sun, 6 Sept 2026", "6 Sept 2026",
 * "6 Sept", "Sun 6 Sept", "Sunday, 6 September 2026". The weekday takes a
 * comma only when a year follows, as en-GB's own patterns have it.
 * `month` is 1-12.
 */
function calendarDate(year: number, month: number, day: number, parts: DateParts): string {
  const words: string[] = [];
  if (parts.weekday) {
    const name = WEEKDAYS_LONG[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
    words.push((parts.weekday === "short" ? name.slice(0, 3) : name) + (parts.year ? "," : ""));
  }
  if (parts.day) words.push(String(day));
  if (parts.month) words.push((parts.month === "short" ? MONTHS_SHORT : MONTHS_LONG)[month - 1]);
  if (parts.year) words.push(String(year));
  return words.join(" ");
}

/**
 * How long ago, in the fewest words: "just now", "5m ago", "3h ago", "12d
 * ago", then months and years. With `dateAfterDays`, the date itself from
 * that many days back (the activity log, where "4mo ago" is too vague).
 */
export function relativeTime(
  timestamp: number,
  { dateAfterDays }: { dateAfterDays?: number } = {}
): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (dateAfterDays !== undefined && days >= dateAfterDays) {
    return formatDate(new Date(timestamp).toISOString());
  }
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

/**
 * The calendar day of an instant, "17 Sept 2026".
 *
 * Without `timeZone` it is the UTC day: the runtime's own zone would give a
 * different day on the server and in the browser for an instant near
 * midnight UTC, so a server-rendered page must not use it. A client-only
 * page passes the viewer's zone (`viewerTimeZone()`), so an instant reads as
 * the day the viewer lived it. Intl gives only the numbers; the words are
 * ours. A zone the runtime does not know reads in UTC.
 */
export function formatDate(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const [year, month, day] = dayInZone(d, timeZone);
  return calendarDate(year, month, day, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Year, month (1–12) and day of an instant in a zone, UTC without one. */
function dayInZone(d: Date, timeZone: string | undefined): [number, number, number] {
  const utc: [number, number, number] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  if (timeZone === undefined) return utc;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(d);
    const n = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
    const ymd: [number, number, number] = [n("year"), n("month"), n("day")];
    return ymd.every(Number.isFinite) ? ymd : utc;
  } catch {
    return utc;
  }
}

/**
 * The viewer's own IANA zone. Client-only: the server does not know it, so a
 * server-rendered page that printed a date in it would not hydrate.
 */
export function viewerTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * A bare YYYY-MM-DD task date as text, "Sun, 6 Sept 2026" by default. Read
 * straight from the string: no zone and no runtime locale take part, so the
 * server and every browser print the same thing. Returns the input unchanged
 * when it is not a date.
 */
export function formatTaskDate(date: string, parts?: DateParts): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return date;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return date;
  return calendarDate(
    year,
    month,
    day,
    parts ?? { weekday: "short", year: "numeric", month: "short", day: "numeric" }
  );
}

export function categoryLabel(cat: string): string {
  return cat === "hg" ? "HG" : "PG";
}

/** The sport in full, for a reader who may not know "HG" and "PG". */
export function sportLabel(cat: string): string {
  return cat === "hg" ? "Hang gliding" : cat === "pg" ? "Paragliding" : cat;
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
  const short: DateParts = { year: "numeric", month: "short", day: "numeric" };
  if (first === last) return formatTaskDate(first, short);
  return `${formatTaskDate(first, { month: "short", day: "numeric" })} – ${formatTaskDate(last, short)}`;
}

/**
 * A count with its noun: "1 pilot", "3 pilots". The plural is the noun
 * with an "s" unless `many` says otherwise ("1 entry", "2 entries").
 */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function scoringFormatLabel(format: string | undefined): string {
  return format === "open_distance" ? "Open distance" : "GAP";
}

/**
 * A signed reading in words a figure can carry: "+0.79", "−0.55", "0.00".
 * A value that rounds to zero is "0.00", never "−0.00" or "+0.00": the sign
 * belongs to the figure shown, not to what was rounded away.
 */
export function formatSigned(value: number, digits = 2): string {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return value > 0 ? `+${text}` : `−${text}`;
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
  downloadBlob(filename, new Blob([content], { type: mimeType }));
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
