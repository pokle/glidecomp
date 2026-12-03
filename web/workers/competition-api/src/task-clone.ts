/**
 * The pure parts of cloning a task inside its own competition
 * (`POST /api/comp/:comp_id/task/:task_id/clone`, docs/comp-copy.md): the
 * clone's name, its date, and its route's times of day.
 *
 * A competition's tasks are usually numbered days ("Day 1", "Task 3"), so the
 * clone takes the next free number and moves its date on by as many days as
 * the number moved. "Day 1" on 20 January becomes "Day 2" on 21 January; if
 * "Day 2" is already taken it becomes "Day 3" on 22 January. The number and
 * the date stay roughly in step, which is what an organiser setting up the
 * next day wants.
 */
import { zoneOffsetMs } from "@glidecomp/engine";

/** The longest task name the server accepts (validators.ts). */
const MAX_NAME = 128;

/**
 * The most numbers tried before giving up. A competition holds at most 50
 * tasks, so a free name is always found well inside this.
 */
const MAX_STEPS = 1000;

/** Two names that differ only in case or spacing are the same name. */
function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * The clone's name, and how many steps the number moved (the days its date
 * moves by).
 *
 * The LAST number in the name is incremented until no task in the
 * competition has that name: "Day 1" → "Day 2", "Task 09" → "Task 10"
 * (keeping the leading zero's width), "Day 3 (reserve)" → "Day 4 (reserve)".
 * A name with no number reads as the first of a series, so "Practice"
 * becomes "Practice 2".
 */
export function cloneTaskName(
  name: string,
  taken: readonly string[]
): { name: string; steps: number } {
  const trimmed = name.trim();
  const used = new Set(taken.map(nameKey));
  const free = (candidate: string) => !used.has(nameKey(candidate));

  const numbers = [...trimmed.matchAll(/\d+/g)];
  const last = numbers[numbers.length - 1];
  if (last && last.index !== undefined) {
    const before = trimmed.slice(0, last.index);
    const after = trimmed.slice(last.index + last[0].length);
    const start = BigInt(last[0]);
    for (let steps = 1; steps <= MAX_STEPS; steps++) {
      const digits = String(start + BigInt(steps)).padStart(last[0].length, "0");
      const candidate = fit(before, digits, after);
      if (free(candidate)) return { name: candidate, steps };
    }
  } else {
    for (let steps = 1; steps <= MAX_STEPS; steps++) {
      const candidate = fit(`${trimmed} `, String(steps + 1), "");
      if (free(candidate)) return { name: candidate, steps };
    }
  }
  // Unreachable with at most 50 tasks; a duplicate name is allowed anyway.
  return { name: trimmed, steps: 1 };
}

/** `before + digits + after`, shortening `before` if it would run too long. */
function fit(before: string, digits: string, after: string): string {
  const room = MAX_NAME - digits.length - after.length;
  return `${before.slice(0, Math.max(0, room))}${digits}${after}`.slice(0, MAX_NAME);
}

/** "2026-01-20" moved on by `days` calendar days. */
export function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms)) return date;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

/** "01:30:00Z", "1:30Z", "01:30" → minutes after UTC midnight, or null. */
function readTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?Z?$/.exec(value.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes < 24 * 60 ? minutes : null;
}

function writeTime(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}:00Z`;
}

/**
 * A route moved from one day to another, with every time of day in it
 * (start gates, goal deadline, take-off window) kept at the same LOCAL time.
 *
 * An .xctsk stores those as UTC times of day with no date, so a 12:30 start
 * in Corryong is 01:30 UTC in January and 02:30 UTC in April. A clone whose
 * date crosses the end of daylight saving would otherwise start an hour
 * early on the hill. This is the server's copy of the route editor's
 * `rebaseRouteTimes()` (frontend `comp/comp-copy.ts`), over the raw JSON.
 *
 * With no zone, or no change of offset between the two days, the route comes
 * back unchanged. A time this cannot read is left as it was.
 */
export function rebaseXctskTimes(
  xctsk: Record<string, unknown>,
  fromDate: string,
  toDate: string,
  timeZone: string | null
): Record<string, unknown> {
  if (!timeZone || fromDate === toDate) return xctsk;
  const move = (value: unknown): unknown => {
    const minutes = readTime(value);
    if (minutes === null) return value;
    const at = (date: string) => Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
    try {
      const shift =
        (zoneOffsetMs(at(toDate), timeZone) - zoneOffsetMs(at(fromDate), timeZone)) / 60_000;
      if (!Number.isFinite(shift)) return value;
      return shift === 0 ? value : writeTime(minutes - shift);
    } catch {
      return value;
    }
  };
  const asObject = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  const out: Record<string, unknown> = { ...xctsk };
  const sss = asObject(xctsk.sss);
  if (sss && Array.isArray(sss.timeGates)) {
    out.sss = { ...sss, timeGates: sss.timeGates.map(move) };
  }
  const goal = asObject(xctsk.goal);
  if (goal && "deadline" in goal) {
    out.goal = { ...goal, deadline: move(goal.deadline) };
  }
  const takeoff = asObject(xctsk.takeoff);
  if (takeoff) {
    const moved = { ...takeoff };
    if ("timeOpen" in takeoff) moved.timeOpen = move(takeoff.timeOpen);
    if ("timeClose" in takeoff) moved.timeClose = move(takeoff.timeClose);
    out.takeoff = moved;
  }
  return out;
}
