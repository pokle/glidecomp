/**
 * The analysis page's clock: every time of day it prints, in one zone and one
 * 24-hour shape.
 *
 * The page used to print times in the browser's zone in three ways at once
 * (a bare `toLocaleTimeString()`, which is 12-hour in some locales; `en-US`
 * with `hour12: false`; and `getHours()` on the chart axes), while the 3D
 * replay showed the competition's zone. A pilot reading a task flown in
 * another state saw the start gate at one time on the task and another on
 * the map.
 *
 * The zone is the competition's when the page was opened on one (set by the
 * comp-link loader), else the browser's. `Intl` supplies the numbers only:
 * the shape is built here (docs/ssr.md, rule 1).
 */

let clockTimeZone: string | undefined;

/** The zone the page's clock reads in: a competition's IANA zone, or none
 * (null, undefined) for the browser's own. An unknown zone is ignored. */
export function setClockZone(timeZone: string | null | undefined): void {
  clockTimeZone = timeZone && isKnownZone(timeZone) ? timeZone : undefined;
}

/** The zone set by {@link setClockZone}; undefined for the browser's. */
export function clockZone(): string | undefined {
  return clockTimeZone;
}

function isKnownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function clockParts(date: Date | number, timeZone: string | undefined) {
  const format = (zone: string | undefined) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone);
  } catch {
    // A zone the runtime does not know reads in the browser's.
    parts = format(undefined);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '00';
  return { hour: part('hour'), minute: part('minute'), second: part('second') };
}

/**
 * "14:05:09", or "14:05" with `seconds: false`, in the clock's zone, or in
 * `timeZone` when one is given (the replay passes its manifest's).
 */
export function formatClock(
  date: Date | number,
  { seconds = true, timeZone = clockTimeZone }: { seconds?: boolean; timeZone?: string } = {}
): string {
  const { hour, minute, second } = clockParts(date, timeZone);
  return seconds ? `${hour}:${minute}:${second}` : `${hour}:${minute}`;
}

/** Minutes since midnight in the clock's zone: where an axis puts its ticks. */
export function clockMinutesOfDay(date: Date | number): number {
  const { hour, minute } = clockParts(date, clockTimeZone);
  return Number(hour) * 60 + Number(minute);
}
