/**
 * A task as the XCTrack `XCTSK:` QR code pilots scan (issue #1051).
 *
 * The format is version 2 of https://xctrack.org/Competition_Interfaces.html.
 * It carries the whole task: the turnpoints, which of them are the start and
 * the end of the speed section, the start gates, the goal and its deadline,
 * and the launch window. `parseXCTask()` reads every one of them back.
 *
 * The task is not zipped into the newer `XCTSKZ:` form. A task with ten gates
 * is about 600 bytes against the {@link XCTSK_QR_MAX_BYTES} of 2900, and some
 * apps (XCSoar, 2026-12) read only `XCTSK:`.
 *
 * An app may ignore fields it does not know: XCSoar loads the turnpoints and
 * radii from this code, and no start or goal. So a page that shows the code
 * shows the start and goal in words too.
 *
 * The competition's waypoint list has a code of its own, `encodeXctskQR()` in
 * waypoint-export.ts: points to load, with no task in it.
 */
import { parseTimeOfDayUTC } from './time-gates';
import { encodeTurnpointZ, xctaskTurnpointsToRecords } from './waypoint-export';
import type { GoalConfig, SSSConfig, TurnpointType, XCTask } from './xctsk-parser';

/** The format's numbers for a turnpoint's role. It has none for a take-off. */
const ROLE_CODE: Partial<Record<TurnpointType, number>> = { SSS: 2, ESS: 3 };

/** A stored time of day as the format writes it, "HH:MM:SSZ"; undefined if unreadable. */
function qrTime(value: string | undefined): string | undefined {
  const seconds = value ? parseTimeOfDayUTC(value) : null;
  if (seconds === null) return undefined;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}Z`;
}

/**
 * The start. The format requires a gate in it, so a task with no gate has no
 * start object, only the SSS turnpoint. The .xctsk file writes a lone
 * "00:00:00Z" there instead, which scoring reads as "no gates"
 * (time-gates.ts). An instrument would take it as a real gate, and in the
 * Americas that is late afternoon.
 */
function qrStart(sss: SSSConfig | undefined): Record<string, unknown> | undefined {
  const gates = (sss?.timeGates ?? []).map(qrTime).filter((g): g is string => g !== undefined);
  if (!sss || gates.length === 0) return undefined;
  if (gates.length === 1 && gates[0] === '00:00:00Z') return undefined;
  return {
    g: gates,
    // Obsolete, and XCTrack ignores it; written for older devices.
    d: sss.direction === 'EXIT' ? 2 : 1,
    t: sss.type === 'ELAPSED-TIME' ? 2 : 1,
  };
}

function qrGoal(goal: GoalConfig | undefined): Record<string, unknown> | undefined {
  if (!goal) return undefined;
  return { d: qrTime(goal.deadline), t: goal.type === 'LINE' ? 1 : 2, fa: goal.finishAltitude };
}

/**
 * The text of a task's QR code. Check its length against
 * `XCTSK_QR_MAX_BYTES` before drawing it. Empty for a task with no turnpoints.
 *
 * Two things in a task are left out. The format has no field for a turnpoint's
 * altitude limits. `earthModel` has one, but XCSoar refuses the whole code
 * when it says FAI sphere, and GlideComp scores every task on WGS84.
 */
export function encodeTaskQR(task: XCTask): string {
  if (task.turnpoints.length === 0) return '';
  const records = xctaskTurnpointsToRecords(task.turnpoints);
  // JSON.stringify drops every undefined field.
  return `XCTSK:${JSON.stringify({
    taskType: 'CLASSIC',
    version: 2,
    t: records.map((w, i) => {
      const type = task.turnpoints[i].type;
      return {
        n: w.code,
        d: w.name || w.code,
        z: encodeTurnpointZ(w),
        t: type && ROLE_CODE[type],
      };
    }),
    to: qrTime(task.takeoff?.timeOpen),
    tc: qrTime(task.takeoff?.timeClose),
    s: qrStart(task.sss),
    g: qrGoal(task.goal),
  })}`;
}
