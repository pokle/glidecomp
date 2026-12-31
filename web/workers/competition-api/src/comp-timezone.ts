/**
 * The competition's time zone, worked out from where it flies.
 *
 * Every day and every time a competition shows is read in `comp.timezone`: the
 * day a track was flown, whether a task has started, the clock on a page. With
 * no zone those are read in UTC, and a morning flight in Australia belongs to
 * the day before. So the zone has to be known before the first track arrives.
 *
 * It used to come from the first route alone. A practice day may never have a
 * route, so a competition's waypoints now do as well: a route says where the
 * competition flies, and until there is one, the waypoints do.
 */
import { timezoneForWaypoints, timezoneForXctsk } from "@glidecomp/engine/timezone";
import { audit } from "./audit";
import type { AuthUser } from "./env";
import { bumpAndRevalidateScores, taskIdsForComp, type ScoreStoreContext } from "./score-store";

/** A zone, and what it was worked out from. */
export interface DerivedTimezone {
  zone: string;
  from: "task location" | "competition's waypoints";
}

/** Where the competition flies, as a zone. Null when nothing says. */
export async function deriveTimezone(
  db: D1Database,
  compId: number
): Promise<DerivedTimezone | null> {
  const route = await db
    .prepare(
      `SELECT xctsk FROM task
       WHERE comp_id = ? AND xctsk IS NOT NULL
       ORDER BY task_date ASC, creation_date ASC LIMIT 1`
    )
    .bind(compId)
    .first<{ xctsk: string }>();
  const byRoute = timezoneForXctsk(route?.xctsk);
  if (byRoute) return { zone: byRoute, from: "task location" };

  const set = await db
    .prepare("SELECT waypoints FROM comp_waypoints WHERE comp_id = ?")
    .bind(compId)
    .first<{ waypoints: string }>();
  const byWaypoints = set
    ? timezoneForWaypoints(JSON.parse(set.waypoints) as { latitude: number; longitude: number }[])
    : undefined;
  return byWaypoints ? { zone: byWaypoints, from: "competition's waypoints" } : null;
}

/**
 * Fill in a competition's zone if it has none. Called after anything that can
 * be the first to say where the competition flies: a task created, cloned or
 * given a route, and a waypoint set saved. A zone already there, an
 * organiser's or an earlier derivation, is never touched.
 *
 * The zone decides which day a track belongs to (track-quality.ts), so it is
 * a scoring input: the tasks already scored without one are scored again.
 *
 * It also makes the caller's own bump. `changed` is the tasks whose scoring
 * inputs the caller has just written, and they are bumped whether or not a
 * zone is found. One bump and not two, because a second one landing while the
 * first is being computed leaves the row stale until somebody reads it: a new
 * competition's first task would tell its readers that it is being re-scored.
 */
export async function ensureCompTimezone(
  c: ScoreStoreContext & { var: { user?: AuthUser | null } },
  compId: number,
  changed: readonly number[]
): Promise<void> {
  const setZone = await setDerivedTimezone(c.env.DB, compId);
  const stale = setZone ? await taskIdsForComp(c.env.DB, compId) : [];
  const bump = [...new Set([...changed, ...stale])];
  if (bump.length > 0) await bumpAndRevalidateScores(c, bump);
  if (!setZone) return;
  await audit(c.env.DB, c.var.user, compId, {
    subject_type: "comp",
    subject_id: compId,
    subject_name: setZone.compName,
    description: `Set timezone to "${setZone.zone}" (derived from the ${setZone.from}; adjustable in Competition Settings)`,
  });
}

/** The write itself. Null when the competition has a zone, or none is found. */
async function setDerivedTimezone(
  db: D1Database,
  compId: number
): Promise<(DerivedTimezone & { compName: string }) | null> {
  const comp = await db
    .prepare("SELECT name, timezone FROM comp WHERE comp_id = ?")
    .bind(compId)
    .first<{ name: string; timezone: string | null }>();
  if (!comp || comp.timezone !== null) return null;
  const derived = await deriveTimezone(db, compId);
  if (!derived) return null;
  await db
    .prepare("UPDATE comp SET timezone = ? WHERE comp_id = ?")
    .bind(derived.zone, compId)
    .run();
  return { ...derived, compName: comp.name };
}
