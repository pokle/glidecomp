/**
 * Produce short human-readable summaries of xctsk state and diffs for
 * the audit log. Not a general-purpose diffing utility — just enough to
 * answer "what changed about the task route?" in a single sentence.
 *
 * The worker stores xctsk as a JSON string in `task.xctsk`. We don't
 * import the full XCTask type because the audit helper only needs to
 * peek at a few well-known fields and we want to tolerate partial or
 * unexpected shapes without throwing.
 */

interface Waypoint {
  name?: string;
  description?: string;
  lat?: number;
  lon?: number;
  altSmoothed?: number;
}
interface Turnpoint {
  type?: string;
  radius?: number;
  waypoint?: Waypoint;
  altitudeLimits?: { lower?: number; upper?: number };
}
interface TaskLike {
  taskType?: string;
  turnpoints?: Turnpoint[];
  sss?: { type?: string; direction?: string; timeGates?: string[] };
  goal?: { type?: string; deadline?: string; finishAltitude?: number };
}

/** Mirrors the engine's resolveElevatedGoal (S7F 2026 §6.2.3.2): a positive
 * goal.finishAltitude over a goal waypoint with a known altitude. */
function hasElevatedGoal(task: TaskLike | null): boolean {
  const fa = task?.goal?.finishAltitude;
  const tps = task?.turnpoints ?? [];
  const alt = tps[tps.length - 1]?.waypoint?.altSmoothed;
  return typeof fa === "number" && fa > 0 && typeof alt === "number" && Number.isFinite(alt);
}

function asTask(value: unknown): TaskLike | null {
  if (!value || typeof value !== "object") return null;
  return value as TaskLike;
}

function safeParse(json: string | null): TaskLike | null {
  if (!json) return null;
  try {
    return asTask(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * Task-definition warnings for the comp UI: a GAP race task missing its
 * SSS/ESS turnpoint types is still scoreable (the engine falls back to the
 * first turnpoint / goal — see getEffectiveSSSIndex / getEffectiveESSIndex
 * in the engine), but it's almost always a task-setting mistake worth
 * surfacing. Tasks with fewer than two turnpoints have no course to race,
 * so they report no warnings; open-distance comps never carry these types,
 * so callers skip them by scoring format.
 */
export function speedSectionTypeWarnings(
  xctskJson: string | null
): { missing_sss: boolean; missing_ess: boolean } {
  return speedSectionWarningsOf(safeParse(xctskJson));
}

function speedSectionWarningsOf(
  task: TaskLike | null
): { missing_sss: boolean; missing_ess: boolean } {
  const tps = task?.turnpoints ?? [];
  if (tps.length < 2) return { missing_sss: false, missing_ess: false };
  return {
    missing_sss: !tps.some((tp) => tp?.type === "SSS"),
    // An Elevated Goal IS the end of the speed section (S7F 2026
    // §6.2.3.2), so a route with one has declared its ESS.
    missing_ess:
      !tps.some((tp) => tp?.type === "ESS") && !hasElevatedGoal(task),
  };
}

/**
 * The minimum of a task's route needed to *draw* it. Shaped as a valid
 * (trimmed) XCTask so the frontend hands it straight to the engine — see
 * TaskDiagram / task-diagram-layout in web/frontend.
 */
export interface TaskRouteSummary {
  taskType: string;
  version: 1;
  turnpoints: Array<{
    type?: string;
    radius: number;
    waypoint: { name: string; lat: number; lon: number };
  }>;
  sss?: { type: string; direction: string };
  goal?: { type: string };
}

/**
 * Route geometry for the comp page's per-task diagrams.
 *
 * The comp detail response is server-rendered on a public page, so this is a
 * deliberate trim rather than the stored xctsk echoed back: coordinates,
 * radii, turnpoint types, and the two flags that change the drawn shape (the
 * start's crossing direction and whether the goal is a line). Everything the
 * diagram doesn't draw — altitudes, descriptions, start gates, deadlines — is
 * dropped, which keeps a ten-task comp's payload in the low kilobytes.
 *
 * Returns null for a task with no route set (or an unparseable one), which is
 * how the UI decides there is nothing to draw.
 */
function routeSummaryOf(task: TaskLike | null): TaskRouteSummary | null {
  const tps = task?.turnpoints ?? [];
  if (tps.length === 0) return null;

  const turnpoints = tps
    .filter(
      (tp) =>
        typeof tp?.waypoint?.lat === "number" &&
        typeof tp?.waypoint?.lon === "number"
    )
    .map((tp) => ({
      ...(tp.type ? { type: tp.type } : {}),
      radius: typeof tp.radius === "number" ? tp.radius : 400,
      waypoint: {
        name: tp.waypoint?.name ?? "Unnamed",
        lat: tp.waypoint!.lat!,
        lon: tp.waypoint!.lon!,
      },
    }));
  if (turnpoints.length === 0) return null;

  return {
    taskType: task?.taskType ?? "CLASSIC",
    version: 1,
    turnpoints,
    ...(task?.sss
      ? {
          sss: {
            type: task.sss.type ?? "RACE",
            direction: task.sss.direction ?? "ENTER",
          },
        }
      : {}),
    ...(task?.goal?.type ? { goal: { type: task.goal.type } } : {}),
  };
}

/** A turnpoint as the search index names it: its code and its long name. */
export interface TurnpointName {
  /** The waypoint code, e.g. "KANGCK" — what task sheets and pilots use. */
  code: string;
  /** The longer description where the file carries a different one. */
  description?: string;
}

/**
 * Every turnpoint's code and description, in route order, deduplicated.
 *
 * This is the search index's view of a route (see search-index.ts). A task is
 * mostly found by where it goes rather than by what it is called — "Task 3"
 * distinguishes nothing, "ELLIOT KANGCK" distinguishes one task in a decade of
 * competitions — so these words are indexed in their own column and weighted
 * well above the task's name.
 *
 * Deduplicated because a route commonly starts TAKEOFF and SSS on the same
 * waypoint, and a repeated word would otherwise bias the ranking towards
 * whichever task happens to loop back through a turnpoint twice.
 */
export function turnpointNames(xctskJson: string | null): TurnpointName[] {
  const tps = safeParse(xctskJson)?.turnpoints ?? [];
  const seen = new Set<string>();
  const out: TurnpointName[] = [];
  for (const tp of tps) {
    const code = tp?.waypoint?.name?.trim();
    if (!code) continue;
    const key = code.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description = tp.waypoint?.description?.trim();
    out.push(
      description && description.toLowerCase() !== key
        ? { code, description }
        : { code }
    );
  }
  return out;
}

/**
 * Everything the comp's task list says about one task's route, from one parse
 * of its xctsk: the speed-section warnings and the line-goal badge (GAP race
 * tasks only — open-distance tasks have no speed section or goal) and the
 * route summary the list draws.
 *
 * `line_goal` is true when the task declares a LINE goal. The engine scores a
 * LINE goal against the goal line (perpendicular to the final leg, with its
 * control semicircle — S7F §6.2.3.1), so this is purely informational: the
 * task list shows a "Goal line" badge so organisers can confirm the goal type
 * at a glance. It is no longer a warning (issue #330 is done).
 */
export function taskListRouteFacts(
  xctskJson: string | null,
  isGap: boolean
): {
  missing_sss: boolean;
  missing_ess: boolean;
  line_goal: boolean;
  route: TaskRouteSummary | null;
} {
  const task = safeParse(xctskJson);
  const speedSection = isGap
    ? speedSectionWarningsOf(task)
    : { missing_sss: false, missing_ess: false };
  return {
    ...speedSection,
    line_goal: isGap && task?.goal?.type === "LINE",
    route: routeSummaryOf(task),
  };
}

/**
 * Short summary of a task's current state. Used when the task route is
 * being set for the first time. Example: "7 turnpoints, race, goal cylinder".
 */
export function describeTaskSummary(task: unknown): string {
  const t = asTask(task);
  if (!t) return "task route";
  const parts: string[] = [];
  const tpCount = t.turnpoints?.length ?? 0;
  parts.push(`${tpCount} turnpoint${tpCount === 1 ? "" : "s"}`);
  if (t.sss?.type) parts.push(t.sss.type.toLowerCase());
  if (t.goal?.type) parts.push(`goal ${t.goal.type.toLowerCase()}`);
  return parts.join(", ");
}

/**
 * Compare two xctsk states and return a short phrase describing what
 * changed, or null if no meaningful difference is detected. Up to 3
 * changes are listed; beyond that, the overflow is summarised as "+N more".
 *
 * Input types: old is the raw JSON string stored in D1; new is the
 * parsed object from the request body (Zod gives us `z.record(z.unknown())`).
 */
export function summarizeXctskChange(
  oldJson: string | null,
  newValue: unknown
): string | null {
  const oldTask = safeParse(oldJson);
  const newTask = asTask(newValue);
  if (!newTask) return null;
  if (!oldTask) {
    // Treat null→task as the initial-set case rather than a diff.
    return describeTaskSummary(newTask);
  }

  const changes: string[] = [];

  if (oldTask.taskType !== newTask.taskType) {
    changes.push(`type ${oldTask.taskType ?? "?"} → ${newTask.taskType ?? "?"}`);
  }

  const oldCount = oldTask.turnpoints?.length ?? 0;
  const newCount = newTask.turnpoints?.length ?? 0;
  if (oldCount !== newCount) {
    changes.push(`${oldCount} → ${newCount} turnpoints`);
  } else {
    // Walk turnpoints in parallel and note per-index changes.
    for (let i = 0; i < newCount; i++) {
      const o = oldTask.turnpoints![i];
      const n = newTask.turnpoints![i];
      if (!o || !n) continue;
      const label = `TP${i + 1}${n.waypoint?.name ? ` (${n.waypoint.name})` : ""}`;
      if (o.waypoint?.name !== n.waypoint?.name) {
        changes.push(`${label}: waypoint ${o.waypoint?.name ?? "?"} → ${n.waypoint?.name ?? "?"}`);
      } else if (o.radius !== n.radius) {
        changes.push(`${label}: radius ${o.radius ?? "?"}m → ${n.radius ?? "?"}m`);
      } else if ((o.type ?? null) !== (n.type ?? null)) {
        changes.push(`${label}: type ${o.type ?? "TP"} → ${n.type ?? "TP"}`);
      } else if (
        Math.abs((o.waypoint?.lat ?? 0) - (n.waypoint?.lat ?? 0)) > 1e-5 ||
        Math.abs((o.waypoint?.lon ?? 0) - (n.waypoint?.lon ?? 0)) > 1e-5
      ) {
        changes.push(`${label}: moved`);
      }
      // Altitude limits (S7F 2026 §6.2.1) decide which crossings count, so
      // a change is a scoring change in its own right — reported alongside
      // whatever else moved on the turnpoint, not instead of it.
      const oL = limitsText(o.altitudeLimits);
      const nL = limitsText(n.altitudeLimits);
      if (oL !== nL) changes.push(`${label}: altitude limits ${oL} → ${nL}`);
    }
  }

  if ((oldTask.sss?.type ?? null) !== (newTask.sss?.type ?? null)) {
    changes.push(
      `start type ${oldTask.sss?.type ?? "none"} → ${newTask.sss?.type ?? "none"}`
    );
  }
  if ((oldTask.sss?.direction ?? null) !== (newTask.sss?.direction ?? null)) {
    changes.push(
      `start direction ${oldTask.sss?.direction ?? "none"} → ${newTask.sss?.direction ?? "none"}`
    );
  }
  const oldGates = (oldTask.sss?.timeGates ?? []).join(",");
  const newGates = (newTask.sss?.timeGates ?? []).join(",");
  if (oldGates !== newGates) {
    changes.push(`start gates ${oldGates || "none"} → ${newGates || "none"}`);
  }

  if ((oldTask.goal?.type ?? null) !== (newTask.goal?.type ?? null)) {
    changes.push(
      `goal ${oldTask.goal?.type ?? "cylinder"} → ${newTask.goal?.type ?? "cylinder"}`
    );
  }
  if ((oldTask.goal?.deadline ?? null) !== (newTask.goal?.deadline ?? null)) {
    changes.push(
      `goal deadline ${oldTask.goal?.deadline ?? "none"} → ${newTask.goal?.deadline ?? "none"}`
    );
  }

  const oFa = elevatedText(oldTask.goal?.finishAltitude);
  const nFa = elevatedText(newTask.goal?.finishAltitude);
  if (oFa !== nFa) changes.push(`elevated goal ${oFa} → ${nFa}`);

  if (changes.length === 0) return null;

  const MAX_SHOWN = 3;
  if (changes.length <= MAX_SHOWN) return changes.join("; ");
  return `${changes.slice(0, MAX_SHOWN).join("; ")}; +${changes.length - MAX_SHOWN} more`;
}

/** "1200–2500 m", "≤ 2500 m", "≥ 1200 m" or "none", for the audit sentence. */
function limitsText(l: Turnpoint["altitudeLimits"]): string {
  const lo = typeof l?.lower === "number" ? l.lower : null;
  const hi = typeof l?.upper === "number" ? l.upper : null;
  if (lo === null && hi === null) return "none";
  if (lo === null) return `≤ ${hi} m`;
  if (hi === null) return `≥ ${lo} m`;
  return `${lo}–${hi} m`;
}

/** "300 m above goal" or "off" — an elevated goal's height (§6.2.3.2). */
function elevatedText(fa: number | undefined): string {
  if (typeof fa !== "number" || !(fa > 0)) return "off";
  // The engine scores at most 1000 m (S7F 2026 §6.2.3.2); say so here too.
  return fa > 1000 ? `${fa} m above goal (scored as 1000 m)` : `${fa} m above goal`;
}
