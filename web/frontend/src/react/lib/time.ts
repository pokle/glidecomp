/**
 * Comp-local time helpers (#269 / #274).
 *
 * A competition's `timezone` (an IANA name stored in comp settings) is
 * purely presentational — gates, fixes and all scoring run on UTC. These
 * helpers convert between the xctsk file's UTC times of day and the comp's
 * wall clock for display and editing. All conversions anchor to the task
 * date so DST offsets are the ones in force on the day.
 *
 * Kept DOM-free so it's unit-testable (see time.test.ts).
 */
import { MONTHS_SHORT } from "./date-names";

/**
 * Minutes the zone is ahead of UTC at `utc` (AEDT → +660). Computed from
 * Intl.formatToParts, so it follows the runtime's tz database including DST.
 * Throws for a zone the runtime doesn't know — callers catch.
 */
export function zoneOffsetMinutes(utc: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(utc)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  return Math.round((asUtc - utc.getTime()) / 60_000);
}

const HHMM = /^(\d{1,2}):(\d{2})$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * The comp-zone wall clock ("HH:MM") for a UTC time of day on the task
 * date, e.g. ("2026-02-07", "01:30", "Australia/Melbourne") → "12:30".
 * Returns null for malformed input or a zone the runtime doesn't know.
 */
export function utcToZonedHHMM(
  taskDate: string,
  hhmmUtc: string,
  timeZone: string
): string | null {
  if (!HHMM.test(hhmmUtc.trim())) return null;
  const utc = new Date(`${taskDate}T${hhmmUtc.trim()}:00Z`);
  if (Number.isNaN(utc.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
    }).format(utc);
  } catch {
    return null;
  }
}

/**
 * The UTC time of day ("HH:MM") for a comp-zone wall clock on the task
 * date — the inverse of utcToZonedHHMM. The result may fall on the
 * previous/next UTC calendar day (Melbourne mornings are the previous UTC
 * evening); only the time of day is returned, which is all the xctsk
 * format stores. Runs the offset lookup twice so a wall time near a DST
 * transition converges on the offset actually in force. Storing a bare
 * time of day is inherently ambiguous in the small hours of a transition
 * day (the xctsk format's own limitation); daytime gates are exact.
 */
export function zonedToUtcHHMM(
  taskDate: string,
  hhmmZone: string,
  timeZone: string
): string | null {
  const m = HHMM.exec(hhmmZone.trim());
  if (!m) return null;
  const wallAsUtc = new Date(`${taskDate}T${pad2(Number(m[1]))}:${m[2]}:00Z`);
  if (Number.isNaN(wallAsUtc.getTime())) return null;
  try {
    let utc = new Date(
      wallAsUtc.getTime() - zoneOffsetMinutes(wallAsUtc, timeZone) * 60_000
    );
    utc = new Date(wallAsUtc.getTime() - zoneOffsetMinutes(utc, timeZone) * 60_000);
    return `${pad2(utc.getUTCHours())}:${pad2(utc.getUTCMinutes())}`;
  } catch {
    return null;
  }
}

/**
 * UTC ISO instant for a `datetime-local` value ("YYYY-MM-DDTHH:MM")
 * interpreted as a wall clock in `timeZone` (UTC when null). Runs the
 * offset lookup twice so a wall time near a DST transition converges on
 * the offset actually in force — same approach as {@link zonedToUtcHHMM}.
 * Used by the stopped-task editor (issue #264): organisers enter the stop
 * announcement in comp-local time; scoring stores the UTC instant.
 */
export function zonedDateTimeLocalToUtcISO(
  local: string,
  timeZone: string | null
): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(local.trim());
  if (!m) return null;
  const wallAsUtc = new Date(`${m[1]}T${m[2]}:${m[3]}:00Z`);
  if (Number.isNaN(wallAsUtc.getTime())) return null;
  if (!timeZone) return wallAsUtc.toISOString();
  try {
    let utc = new Date(
      wallAsUtc.getTime() - zoneOffsetMinutes(wallAsUtc, timeZone) * 60_000
    );
    utc = new Date(wallAsUtc.getTime() - zoneOffsetMinutes(utc, timeZone) * 60_000);
    return utc.toISOString();
  } catch {
    return null;
  }
}

/**
 * The `datetime-local` value ("YYYY-MM-DDTHH:MM") showing a UTC instant as
 * a wall clock in `timeZone` (UTC when null) — the inverse of
 * {@link zonedDateTimeLocalToUtcISO} to the minute.
 */
export function utcISOToZonedDateTimeLocal(
  iso: string,
  timeZone: string | null
): string | null {
  const utc = new Date(iso);
  if (Number.isNaN(utc.getTime())) return null;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone ?? "UTC",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(utc)
        .map((p) => [p.type, p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  } catch {
    return null;
  }
}

/**
 * Zone label for display next to times: the IANA name plus its UTC offset
 * at `refDate` — "Australia/Melbourne (GMT+11)" — so the DST offset matches
 * the comp date. Uses the viewer's zone when `timeZone` is undefined. Falls
 * back to the bare name (or "local") when the zone is unknown to the runtime.
 */
export function zoneNameWithOffset(refDate: Date, timeZone?: string): string {
  try {
    const name = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offset = offsetToken(refDate, timeZone);
    return offset ? `${name} (${offset})` : name;
  } catch {
    return timeZone ?? "local";
  }
}

/**
 * The zone's UTC offset at `date` as `timeZoneName: "shortOffset"` prints it —
 * "GMT+11", "GMT-7", "GMT+5:30", or "GMT" at zero — but derived from the
 * offset itself, so every runtime prints the same thing. Null for a zone the runtime doesn't know.
 */
function offsetToken(date: Date, timeZone: string | undefined): string | null {
  try {
    const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const minutes = zoneOffsetMinutes(date, zone);
    if (minutes === 0) return "GMT";
    const abs = Math.abs(minutes);
    const m = abs % 60;
    return `GMT${minutes < 0 ? "-" : "+"}${Math.floor(abs / 60)}${m ? `:${pad2(m)}` : ""}`;
  } catch {
    return null;
  }
}

/**
 * Wall-clock HH:MM:SS for an instant in the comp zone — the narrative-time
 * formatter for score details. Built from `formatToParts` with the locale,
 * the hour cycle and the zone all given, so the server and the browser print
 * the same text (docs/ssr.md, rule 1). A comp with no zone, and a zone the
 * runtime does not know, read in UTC: the viewer's own zone is not known on
 * the server. Those times say so ("01:30:05 UTC"), because every other
 * surface shows that comp in the viewer's zone.
 */
export function formatTimeInZone(d: Date | number, timeZone?: string): string {
  const parts = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d);
  let p: Intl.DateTimeFormatPart[];
  let utc = timeZone === undefined;
  try {
    p = parts(timeZone ?? "UTC");
  } catch {
    p = parts("UTC");
    utc = true;
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => p.find((x) => x.type === type)?.value ?? "00";
  return `${part("hour")}:${part("minute")}:${part("second")}${utc ? " UTC" : ""}`;
}

// A "GMT+10" / "UTC-7" / "GMT+5:30" style numeric offset — i.e. `short` gave
// us no real abbreviation for the zone, just the offset back again.
const NUMERIC_OFFSET = /^(?:GMT|UTC)[+-]\d/;
// A bare zero offset: "GMT", "UTC", "GMT+0", "GMT+00:00".
const ZERO_OFFSET = /^(?:GMT|UTC)(?:[+-]0(?::00)?)?$/;
// Locales probed (in order) for a named abbreviation. No single locale names
// every zone — en-AU knows AEST/AEDT/ACST/AWST, en-US knows PST/EDT/…, en-GB
// knows BST/GMT — so we take the first that yields a name rather than an
// offset, which surfaces the abbreviation regardless of the viewer's own
// locale. Kept to English to stay consistent with the rest of the app.
const ABBR_LOCALES = ["en-AU", "en-US", "en-GB"];

/** The `timeZoneName` token for `date` in a given locale/style, or null. */
function zoneToken(
  date: Date,
  timeZone: string | undefined,
  locale: string,
  style: "short"
): string | null {
  try {
    return (
      new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style })
        .formatToParts(date)
        .find((p) => p.type === "timeZoneName")?.value ?? null
    );
  } catch {
    return null;
  }
}

/**
 * A human zone label for `date` in `timeZone` (viewer-local when undefined):
 * the abbreviated name plus its numeric offset when both are available —
 * "AEST (GMT+10)", "PDT (GMT-7)" — or just the offset when the zone has no
 * named abbreviation ("GMT+5:30"), or "UTC" for zero offset. The offset is
 * resolved for `date` itself so DST is the one in force on the day.
 *
 * **SSR safety.** The named abbreviation comes from `timeZoneName: "short"`,
 * whose value is drawn from ICU timezone-name tables that DIFFER between the
 * workerd SSR runtime and the browser (e.g. workerd renders Europe/Bucharest
 * as "EEST" while some browsers render "GMT+3"). Emitting it in server markup
 * therefore risks a hydration mismatch. The numeric offset ("GMT+3") is derived
 * from tzdata and is identical everywhere. So `enriched` gates the abbreviation:
 * pass `false` during SSR and the first client render (offset-only, guaranteed
 * to match), then `true` after mount to upgrade to the named form — the same
 * progressive-enhancement contract {@link buildZoneCycle} uses for the local
 * zone. Callers not on an SSR path can leave it defaulted.
 */
export function zoneLabel(
  date: Date,
  timeZone: string | undefined,
  enriched = true
): string {
  const offset = offsetToken(date, timeZone);
  const zero = !offset || ZERO_OFFSET.test(offset);
  if (enriched) {
    for (const loc of ABBR_LOCALES) {
      const abbr = zoneToken(date, timeZone, loc, "short");
      if (abbr && !NUMERIC_OFFSET.test(abbr)) {
        // Named zone (AEST/PDT/BST/UTC/GMT…). Pair it with the numeric offset
        // unless that would be redundant (identical strings, or UTC/GMT at +0).
        if (!offset || abbr === offset || ((abbr === "UTC" || abbr === "GMT") && zero)) {
          return abbr;
        }
        return `${abbr} (${offset})`;
      }
    }
  }
  // No named abbreviation (or deliberately withheld for SSR): show the offset,
  // rendering a bare zero as the familiar "UTC".
  return zero ? "UTC" : (offset as string);
}

/**
 * Absolute timestamp for `date` in `timeZone` (viewer-local when undefined)
 * with a fixed en-GB, 24-hour date/time and a {@link zoneLabel} — e.g.
 * "8 Jul 2026, 00:32 AEST (GMT+10)". Always absolute (never a relative
 * "2 min ago"); the en-GB date shape keeps the look consistent for every
 * viewer while the zone adapts.
 *
 * The shape is assembled here from the numbers alone, never from the
 * runtime's own pattern: the runtimes do not agree on it. Safari on an iPhone
 * formats this en-GB date and time as "4 Dec 2026 at 08:30" where workerd
 * and Chrome write "4 Dec 2026, 08:30", so every server-rendered comp page
 * that showed a time failed to hydrate on an iPhone (React error #418) and
 * was rendered again from scratch.
 *
 * `enriched` flows straight to {@link zoneLabel}: pass `false` on the SSR /
 * first-render path so the zone shows as its offset alone (hydration-safe),
 * `true` (the default) once mounted to include the named abbreviation.
 */
export function formatInstant(
  date: Date,
  timeZone: string | undefined,
  enriched = true
): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const month = MONTHS_SHORT[Number(part("month")) - 1] ?? part("month");
  const dateTime = `${Number(part("day"))} ${month} ${part("year")}, ${part("hour")}:${part("minute")}`;
  return `${dateTime} ${zoneLabel(date, timeZone, enriched)}`;
}

/**
 * A compact zone token for `date`: the abbreviation when the runtime knows one
 * ("AEDT", "PST", "UTC"), else the numeric offset ("GMT+5:30"). Shorter than
 * {@link zoneLabel} (no offset alongside the abbreviation) — for dense places
 * like a per-row time cell. Viewer-local when `timeZone` is undefined.
 *
 * `enriched` gates the abbreviation as it does for {@link zoneLabel}: on a
 * server-rendered page pass `useMounted()`, so the server and the first
 * render print the offset and the abbreviation replaces it after mount.
 */
export function zoneAbbrev(
  date: Date,
  timeZone: string | undefined,
  enriched = true
): string {
  const offset = offsetToken(date, timeZone);
  if (enriched) {
    for (const loc of ABBR_LOCALES) {
      const s = zoneToken(date, timeZone, loc, "short");
      if (s && !NUMERIC_OFFSET.test(s)) return s;
    }
  }
  return !offset || ZERO_OFFSET.test(offset) ? "UTC" : (offset as string);
}

/**
 * An ISO instant as a time of day in `timeZone` with a compact zone token —
 * "02:00 AEDT", "14:30 GMT+5:30", "07:00 UTC". Viewer-local when `timeZone` is
 * undefined. Used to render the task-analysis report's `{ t }` time cells
 * (hour buckets, takeoff clocks) in the competition's zone. Returns the raw
 * input unchanged when it is not a valid instant.
 */
export function formatTimeOfDay(
  iso: string,
  timeZone: string | undefined,
  enriched = true
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${hhmmInZone(date, timeZone)} ${zoneAbbrev(date, timeZone, enriched)}`;
}

/**
 * A range of two ISO instants as a time of day with one trailing zone token —
 * "13:05–14:30 AEDT". Viewer-local when `timeZone` is undefined. Used for the
 * task-analysis report's `{ from, to }` cells (e.g. when the field flew a leg).
 * Returns "from–to" verbatim if either end is not a valid instant.
 */
export function formatTimeRange(
  from: string,
  to: string,
  timeZone: string | undefined,
  enriched = true
): string {
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${from}–${to}`;
  return `${hhmmInZone(a, timeZone)}–${hhmmInZone(b, timeZone)} ${zoneAbbrev(b, timeZone, enriched)}`;
}

/** "14:30" wall clock in `timeZone` (viewer-local when undefined), falling back
 * to UTC for a zone the runtime doesn't know. */
export function hhmmInZone(date: Date, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }
}

/** True when the runtime recognises `tz` as an IANA zone. */
function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** One selectable rendering of an instant, used by the Timestamp component. */
export interface ZoneChoice {
  kind: "comp" | "local" | "utc";
  /** Human description of the zone for tooltips/aria. */
  kindLabel: string;
  timeZone: string | undefined;
  /** The fully rendered timestamp in this zone. */
  text: string;
}

const KIND_LABELS: Record<ZoneChoice["kind"], string> = {
  comp: "competition time zone",
  local: "your local time zone",
  utc: "UTC",
};

/**
 * The time-zone choices a Timestamp cycles through for `date`: the competition
 * zone (when the instant relates to a comp and the zone is valid), the
 * viewer's own local zone, then UTC — de-duplicated by what they actually
 * render, so a viewer already in the comp zone never sees the same value
 * twice. The first choice is the default shown (comp when present, else the
 * viewer's local zone). Empty when `date` is invalid.
 *
 * `mounted` is false during SSR and the first client render, then flipped on
 * after mount by the Timestamp component. It gates two things that can't be
 * identical on server and client, both as progressive enhancements:
 *   - the viewer's local zone (`undefined`→runtime-local, which is UTC on the
 *     server but the real zone in the browser), added to the cycle; and
 *   - the ICU `short` zone abbreviation in each label (see {@link zoneLabel}),
 *     which differs between the workerd SSR runtime and the browser.
 * Keeping both off until mounted guarantees the server markup and the first
 * client render agree (no hydration mismatch), then upgrades in place.
 */
export function buildZoneCycle(
  date: Date,
  compTimezone: string | null,
  mounted = true
): ZoneChoice[] {
  if (Number.isNaN(date.getTime())) return [];
  const candidates: Array<Pick<ZoneChoice, "kind" | "timeZone">> = [];
  if (compTimezone && isValidTimeZone(compTimezone)) {
    candidates.push({ kind: "comp", timeZone: compTimezone });
  }
  if (mounted) candidates.push({ kind: "local", timeZone: undefined });
  candidates.push({ kind: "utc", timeZone: "UTC" });

  const seen = new Set<string>();
  const choices: ZoneChoice[] = [];
  for (const { kind, timeZone } of candidates) {
    const text = formatInstant(date, timeZone, mounted);
    if (seen.has(text)) continue;
    seen.add(text);
    choices.push({ kind, kindLabel: KIND_LABELS[kind], timeZone, text });
  }
  return choices;
}
