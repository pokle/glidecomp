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
 */
export async function ensureCompTimezone(
  c: ScoreStoreContext & { var: { user?: AuthUser | null } },
  compId: number
): Promise<void> {
  const db = c.env.DB;
  const comp = await db
    .prepare("SELECT name, timezone FROM comp WHERE comp_id = ?")
    .bind(compId)
    .first<{ name: string; timezone: string | null }>();
  if (!comp || comp.timezone !== null) return;
  const derived = await deriveTimezone(db, compId);
  if (!derived) return;
  await db
    .prepare("UPDATE comp SET timezone = ? WHERE comp_id = ?")
    .bind(derived.zone, compId)
    .run();
  await bumpAndRevalidateScores(c, await taskIdsForComp(db, compId));
  await audit(db, c.var.user, compId, {
    subject_type: "comp",
    subject_id: compId,
    subject_name: comp.name,
    description: `Set timezone to "${derived.zone}" (derived from the ${derived.from}; adjustable in Competition Settings)`,
  });
}
