/**
 * A competition's map picture: when it is painted, where it is kept, and how
 * it is read (docs/comp-map.md; the painting is @glidecomp/base-map).
 *
 * Painting reads some sixty map tiles and takes seconds, so no reader ever
 * waits for one. Triggers (migration 0046) queue a competition when its
 * waypoints or a route change, and every competition there was when the
 * feature arrived. The queue is worked off
 *
 * - after the response to the change itself,
 * - after the response to a reader who opens a competition that is still
 *   waiting, which is how the old ones are painted when they are wanted,
 * - and hourly, for the rest and for any that failed.
 *
 * Until then the pages draw on plain ground.
 *
 * The files live in the base map bucket, under a prefix its 30-day lifecycle
 * rules do not cover, and are named by a hash of what decides the picture:
 * a name never changes what it shows, so a browser may keep it for good.
 */
import {
  boundsOf,
  cylinderBounds,
  frameFor,
  frameServes,
  unionBounds,
  type Bounds,
  type GroundFrame,
  type LatLon,
} from "@glidecomp/base-map/frame";
import { halve, MAP_PICTURE_REV, paintMapPicture, type MapTown, type Pixels } from "@glidecomp/base-map/picture";
import { r2BaseMapSource, type BaseMapSource } from "@glidecomp/base-map/tiles";
import type { Env } from "./env";
import { shortHash } from "./scoring/geom-hash";

/** What a page needs to draw on the picture: `map` in GET /api/comp/:id. */
export interface CompMap {
  /** Names the files: …/map/<picture>-large.webp and -small.webp. */
  picture: string;
  frame: GroundFrame;
  towns: MapTown[];
}

/** What painting needs from outside, so a test can bring its own. */
export interface MapPainter {
  bucket: R2Bucket;
  source: BaseMapSource;
  /** Names the OpenStreetMap extract the source reads. */
  build: string;
  encode(picture: Pixels): Promise<Uint8Array>;
}

export type MapPictureSize = "large" | "small";

const PREFIX = "comp-maps/";
export const mapPictureObject = (picture: string, size: MapPictureSize) => `${PREFIX}${picture}-${size}.webp`;

/** A place further than this from the middle of the others is a slip of the
 * keyboard, not part of the competition, in degrees. */
const FAR_DEGREES = 6;
/** Past this a cylinder says nothing of where the task is (an exit start can
 * be drawn as a circle round a country), in metres. */
const WIDEST_CYLINDER_M = 60_000;

interface TaskPlaces {
  xctsk: string | null;
  south: number | null;
  west: number | null;
  north: number | null;
  east: number | null;
}

interface RoutePoint {
  radius?: number;
  waypoint?: { lat?: number; lon?: number };
}

function middle(values: number[]): number {
  return [...values].sort((a, b) => a - b)[values.length >> 1];
}

/**
 * The ground a competition's map shows: its routes and wherever the flights
 * went. The waypoint set joins in only while nothing better says where the
 * tasks are: before the first route, and for open distance, whose route is
 * the take-off alone. A set often covers a whole region, and a task a corner
 * of it.
 */
export function groundOf(tasks: TaskPlaces[], waypoints: LatLon[], openDistance: boolean): Bounds | null {
  const boxes: Bounds[] = [];
  for (const task of tasks) {
    let points: RoutePoint[] = [];
    try {
      points = (JSON.parse(task.xctsk ?? "null") as { turnpoints?: RoutePoint[] } | null)?.turnpoints ?? [];
    } catch {
      // A route that will not parse is drawn nowhere either.
    }
    for (const { waypoint, radius } of points) {
      if (typeof waypoint?.lat !== "number" || typeof waypoint.lon !== "number") continue;
      const reach = radius && radius > 0 && radius <= WIDEST_CYLINDER_M ? radius : 0;
      boxes.push(cylinderBounds({ lat: waypoint.lat, lon: waypoint.lon }, reach));
    }
    if (task.south !== null && task.west !== null && task.north !== null && task.east !== null) {
      boxes.push({ south: task.south, west: task.west, north: task.north, east: task.east });
    }
  }
  if (boxes.length === 0 || openDistance) {
    for (const p of waypoints) boxes.push({ south: p.lat, north: p.lat, west: p.lon, east: p.lon });
  }
  if (boxes.length === 0) return null;
  const lat = middle(boxes.map((b) => (b.south + b.north) / 2));
  const lon = middle(boxes.map((b) => (b.west + b.east) / 2));
  return unionBounds(
    ...boxes.filter(
      (b) => Math.abs((b.south + b.north) / 2 - lat) <= FAR_DEGREES && Math.abs((b.west + b.east) / 2 - lon) <= FAR_DEGREES
    )
  );
}

interface CompMapRow {
  picture: string | null;
  rev: number | null;
  frame: string | null;
}

/** Everything that decides a competition's ground, in one round trip. */
async function readGround(db: D1Database, compId: number) {
  const [comp, tasks, waypoints] = await db.batch([
    db
      .prepare(
        `SELECT c.scoring_format, m.picture, m.rev, m.frame
           FROM comp c LEFT JOIN comp_map m ON m.comp_id = c.comp_id WHERE c.comp_id = ?`
      )
      .bind(compId),
    db
      .prepare(
        `SELECT t.xctsk, r.south, r.west, r.north, r.east
           FROM task t LEFT JOIN task_reach r ON r.task_id = t.task_id
          WHERE t.comp_id = ? ORDER BY t.task_id`
      )
      .bind(compId),
    db.prepare("SELECT waypoints FROM comp_waypoints WHERE comp_id = ?").bind(compId),
  ]);
  const row = comp.results[0] as (CompMapRow & { scoring_format: string | null }) | undefined;
  if (!row) return null;
  const set = waypoints.results[0] as { waypoints: string } | undefined;
  const places = (JSON.parse(set?.waypoints ?? "[]") as Array<{ latitude: number; longitude: number }>).map((w) => ({
    lat: w.latitude,
    lon: w.longitude,
  }));
  return {
    row,
    ground: groundOf(tasks.results as unknown as TaskPlaces[], places, row.scoring_format === "open_distance"),
  };
}

/** Whether the picture a competition has still shows this ground. */
function serves(row: CompMapRow, ground: Bounds): boolean {
  return row.picture !== null && row.frame !== null && row.rev === MAP_PICTURE_REV && frameServes(JSON.parse(row.frame) as GroundFrame, ground);
}

/** Paint one competition's picture if it needs one, and record it. */
async function paintComp(db: D1Database, compId: number, painter: MapPainter): Promise<"painted" | "kept" | "nowhere"> {
  const read = await readGround(db, compId);
  if (!read?.ground) return "nowhere";
  if (serves(read.row, read.ground)) return "kept";

  const frame = frameFor(read.ground);
  const { pixels, towns } = await paintMapPicture(frame, painter.source);
  const picture = await shortHash(JSON.stringify([MAP_PICTURE_REV, painter.build, frame]));
  const files: Array<[MapPictureSize, Uint8Array]> = [
    ["large", await painter.encode(pixels)],
    ["small", await painter.encode(halve(pixels))],
  ];
  await Promise.all(
    files.map(([size, bytes]) =>
      painter.bucket.put(mapPictureObject(picture, size), bytes, { httpMetadata: { contentType: "image/webp" } })
    )
  );
  // SELECT and not VALUES: the competition may have been deleted while its
  // picture was being painted.
  await db
    .prepare(
      `INSERT INTO comp_map (comp_id, picture, rev, frame, towns, painted_at)
       SELECT comp_id, ?, ?, ?, ?, ? FROM comp WHERE comp_id = ?
       ON CONFLICT(comp_id) DO UPDATE SET
         picture = excluded.picture, rev = excluded.rev, frame = excluded.frame,
         towns = excluded.towns, painted_at = excluded.painted_at`
    )
    .bind(picture, MAP_PICTURE_REV, JSON.stringify(frame), JSON.stringify(towns), new Date().toISOString(), compId)
    .run();
  return "painted";
}

/** Longer than any painting takes, in seconds. */
const TAKEN_FOR = 120;
/** The longest a competition that keeps failing waits, in seconds. */
const LONGEST_WAIT = 86_400;

const nowSeconds = () => Math.floor(Date.now() / 1000);

interface PaintOptions {
  limit?: number;
  compId?: number;
  /** The caller has just read that `compId` is due, so the queue need not be asked. */
  known?: boolean;
}

/**
 * Work off the queue: up to `limit` competitions, or only `compId` when that
 * is given. Never throws. A picture is decoration, and must not fail what
 * it follows.
 *
 * Taking a job sets it ahead in time, further with each try, before any work
 * is done. So a second painter passes over it, and a painter that dies
 * half-way (a Worker is stopped 30 seconds after its response) leaves
 * nothing to clean up: the time comes, and the job is there. The tiles it had
 * read are in the bucket by then, so the next try is quicker.
 */
export async function paintDueMaps(
  db: D1Database,
  getPainter: () => Promise<MapPainter | null>,
  { limit = 1, compId, known = false }: PaintOptions = {}
): Promise<number> {
  let painted = 0;
  try {
    let painter: MapPainter | null = null;
    for (let i = 0; i < limit; i++) {
      // Newest first: a competition being set up now is the one being looked at.
      const due = known && compId !== undefined ? { comp_id: compId } : await db
        .prepare(
          `SELECT comp_id FROM comp_map_dirty
            WHERE not_before <= ? AND (?2 IS NULL OR comp_id = ?2) ORDER BY comp_id DESC LIMIT 1`
        )
        .bind(nowSeconds(), compId ?? null)
        .first<{ comp_id: number }>();
      if (!due) break;
      // Asked for only once there is work, and before the job is taken: with
      // no source of tiles nothing can be painted, and nothing has failed.
      painter ??= await getPainter();
      if (!painter) break;
      const job = await db
        .prepare(
          `UPDATE comp_map_dirty
              SET not_before = ?1 + MIN(${LONGEST_WAIT}, ${TAKEN_FOR} << MIN(tries, 10)), tries = tries + 1
            WHERE comp_id = ?2 AND not_before <= ?1 RETURNING marked`
        )
        .bind(nowSeconds(), due.comp_id)
        .first<{ marked: number }>();
      if (!job) continue;
      try {
        const t0 = performance.now();
        const result = await paintComp(db, due.comp_id, painter);
        if (result === "painted") {
          painted++;
          console.log(`[comp-map] comp ${due.comp_id}: painted in ${Math.round(performance.now() - t0)} ms`);
        }
        await db.batch([
          db.prepare("DELETE FROM comp_map_dirty WHERE comp_id = ? AND marked = ?").bind(due.comp_id, job.marked),
          // Still there: it changed while it was being painted.
          db.prepare("UPDATE comp_map_dirty SET not_before = 0, tries = 0 WHERE comp_id = ?").bind(due.comp_id),
        ]);
      } catch (err) {
        console.error(`[comp-map] comp ${due.comp_id}: painting failed`, err instanceof Error ? err.message : String(err));
      }
    }
  } catch (err) {
    console.error("[comp-map] queue failed", err instanceof Error ? err.message : String(err));
  }
  return painted;
}

/**
 * The painter this Worker has, or null where there are no map tiles to paint
 * from: no bucket bound, or one without `osm/current.json`. That is every
 * local database and every test run until somebody asks for it (`bun run
 * local-base-map`), so neither goes out to the network on its own.
 */
export async function mapPainter(env: Env): Promise<MapPainter | null> {
  const bucket = env.BASE_MAP;
  if (!bucket) return null;
  const pointer = await bucket.get("osm/current.json");
  if (!pointer) return null;
  const { build } = await pointer.json<{ build: string }>();
  const source = await r2BaseMapSource(bucket);
  // Loaded only to paint: no other request needs the encoder.
  const { encodeWebp } = await import("./map-picture-webp");
  return { bucket, build, source, encode: encodeWebp };
}

/** `paintDueMaps` with this Worker's own painter. */
export function paintCompMaps(env: Env, options: PaintOptions): Promise<number> {
  return paintDueMaps(env.DB, () => mapPainter(env), options);
}

/** A comp's picture and whether it is due, for readCompMap. */
export function compMapStatement(db: D1Database, compId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT m.picture, m.frame, m.towns, d.not_before
         FROM (SELECT ?1 AS comp_id) c
         LEFT JOIN comp_map m ON m.comp_id = c.comp_id
         LEFT JOIN comp_map_dirty d ON d.comp_id = c.comp_id`
    )
    .bind(compId);
}

export function readCompMap(row: {
  picture: string | null;
  frame: string | null;
  towns: string | null;
  not_before: number | null;
} | null): { map: CompMap | null; due: boolean } {
  return {
    map:
      row?.picture && row.frame
        ? { picture: row.picture, frame: JSON.parse(row.frame) as GroundFrame, towns: JSON.parse(row.towns ?? "[]") as MapTown[] }
        : null,
    due: row?.not_before != null && row.not_before <= nowSeconds(),
  };
}

/**
 * Record how far a task's flights went, and queue the picture when they went
 * off it. `places` are the tracks' own points.
 */
export async function recordTaskReach(db: D1Database, compId: number, taskId: number, places: Iterable<LatLon>): Promise<void> {
  const reach = boundsOf(places);
  if (!reach) return;
  await db
    .prepare(
      `INSERT INTO task_reach (task_id, south, west, north, east)
       SELECT task_id, ?, ?, ?, ? FROM task WHERE task_id = ?
       ON CONFLICT(task_id) DO UPDATE SET
         south = excluded.south, west = excluded.west, north = excluded.north, east = excluded.east`
    )
    .bind(reach.south, reach.west, reach.north, reach.east, taskId)
    .run();
  const read = await readGround(db, compId);
  if (!read?.ground || serves(read.row, read.ground)) return;
  await db
    .prepare(
      `INSERT INTO comp_map_dirty (comp_id) VALUES (?) ON CONFLICT(comp_id) DO UPDATE SET marked = marked + 1`
    )
    .bind(compId)
    .run();
}

/** A picture this old and used by no competition is deleted, in ms. Long
 * enough that one written a moment ago, whose row is still to come, is safe. */
const ORPHAN_AGE_MS = 86_400_000;

/**
 * The nightly sweep: queue every picture an older painter made, and delete the
 * files no competition uses any more (it has a new picture, or it is gone).
 */
export async function sweepCompMaps(db: D1Database, bucket: R2Bucket | undefined): Promise<{ queued: number; deleted: number }> {
  const stale = await db
    .prepare(`INSERT OR IGNORE INTO comp_map_dirty (comp_id) SELECT comp_id FROM comp_map WHERE rev <> ?`)
    .bind(MAP_PICTURE_REV)
    .run();
  let deleted = 0;
  if (bucket) {
    const rows = await db.prepare("SELECT DISTINCT picture FROM comp_map").all<{ picture: string }>();
    const used = new Set(rows.results.map((r) => r.picture));
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: PREFIX, cursor });
      const old = page.objects.filter(
        (o) => !used.has(o.key.slice(PREFIX.length).replace(/-(large|small)\.webp$/, "")) && Date.now() - o.uploaded.getTime() > ORPHAN_AGE_MS
      );
      if (old.length > 0) await bucket.delete(old.map((o) => o.key));
      deleted += old.length;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return { queued: stale.meta.changes, deleted };
}
