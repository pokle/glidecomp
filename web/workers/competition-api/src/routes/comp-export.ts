/**
 * Copying a whole competition out of this instance (docs/comp-transfer.md).
 *
 *   GET /api/comp/:comp_id/export
 *     Every row that belongs to the competition, as stored: settings,
 *     organisers, waypoints, roster, tasks and their routes, tracks' rows
 *     (penalties and overrides are columns of them), statuses, manual
 *     flights, weather and the audit log. Plus the accounts those rows point
 *     at, and one path per task to fetch its tracklog files from.
 *
 *   GET /api/comp/:comp_id/export/tracks/:task_id
 *     That task's tracklog files in one response, each exactly as stored.
 *
 * Both are for the competition's ADMINS only, and read-only. A roster holds
 * emails and phone numbers, so being able to see a competition is not enough
 * to copy it: anyone else is answered 403, whether the competition is hidden,
 * public or missing.
 *
 * The caller is an admin's browser session, or another GlideComp instance
 * holding an OAuth token with the `comp:export` scope, which the admin
 * granted on the consent page (middleware/mcp-fence.ts lists both routes).
 * The only importer is the dev-only one in workers/dev-router, which is never
 * deployed: nothing in this worker writes what these routes read.
 *
 * Nothing is audit-logged and nothing is marked stale: nothing changes.
 */
import { Hono } from "hono";
import {
  TRACK_STREAM_CONTENT_TYPE,
  TRANSFER_FORMAT,
  TRANSFER_TABLES,
  encodeTrackFrame,
  withheldEmail,
  type CompManifest,
  type TransferPilot,
  type TransferRow,
  type TransferUser,
} from "@glidecomp/worker-kit/comp-transfer";
import type { AuthedEnv } from "../env";
import { bindList, chunkForBinds } from "../lib/bind-chunks";
import { encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, requireCompAdmin } from "../middleware/auth";

/** A table's columns in schema order, from the database itself. */
async function tableColumns(db: D1Database, table: string): Promise<string[]> {
  const info = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return info.results.map((c) => c.name);
}

async function rowsById<T>(db: D1Database, sql: (marks: string) => string, ids: readonly (string | number)[]): Promise<T[]> {
  const rows: T[] = [];
  for (const chunk of chunkForBinds(ids)) {
    const found = await db
      .prepare(sql(bindList(chunk.length)))
      .bind(...chunk)
      .all<T>();
    rows.push(...found.results);
  }
  return rows;
}

export const compExportRoutes = new Hono<AuthedEnv>()
  // ── GET /api/comp/:comp_id/export ── Everything but the tracklog files
  .get("/api/comp/:comp_id/export", requireAuth, sqidsMiddleware, requireCompAdmin, async (c) => {
    const compId = c.var.ids.comp_id!;
    const db = c.env.DB;
    const alphabet = c.env.SQIDS_ALPHABET;

    const columns: Record<string, string[]> = {};
    const tables: Record<string, TransferRow[]> = {};
    for (const table of TRANSFER_TABLES) {
      columns[table.name] = await tableColumns(db, table.name);
      const rows = await db
        .prepare(`SELECT * FROM "${table.name}" WHERE ${table.where} ORDER BY ${table.orderBy}`)
        .bind(compId)
        .all<TransferRow>();
      tables[table.name] = rows.results;
    }
    if (tables.comp!.length === 0) return c.json({ error: "Competition not found" }, 404);

    // The accounts behind the rows: the organisers, and the pilots who have
    // claimed a registration. An organiser already sees both by name on the
    // settings and pilots pages. Anyone else a row names by id (somebody who
    // uploaded a track, an organiser since removed) stays a name in that row.
    const pilotIds = [
      ...new Set(tables.comp_pilot!.map((r) => r.pilot_id).filter((id): id is number => typeof id === "number")),
    ];
    const pilots = await rowsById<TransferPilot>(
      db,
      (marks) => `SELECT "pilot_id", "user_id", "name" FROM "pilot" WHERE "pilot_id" IN (${marks})`,
      pilotIds
    );
    const userIds = [
      ...new Set([...tables.comp_admin!.map((r) => String(r.user_id)), ...pilots.map((p) => p.user_id)]),
    ];
    const users = await rowsById<TransferUser>(
      db,
      (marks) => `SELECT "id", "name", "email", "username" FROM "user" WHERE "id" IN (${marks})`,
      userIds
    );
    // An organiser's address is on the competition's page. A pilot's account
    // address goes with the copy only when the organisers entered it on the
    // roster themselves; any other is replaced, and nobody can sign in with
    // what replaces it.
    const known = new Set([
      ...users
        .filter((u) => tables.comp_admin!.some((a) => a.user_id === u.id))
        .map((u) => u.email.toLowerCase()),
      ...tables.comp_pilot!.map((r) => String(r.registered_pilot_email ?? "").toLowerCase()),
    ]);
    for (const user of users) {
      if (!known.has(user.email.toLowerCase())) user.email = withheldEmail(user.id);
    }

    const compRef = c.req.param("comp_id");
    const manifest: CompManifest = {
      format: TRANSFER_FORMAT,
      exported_at: new Date().toISOString(),
      comp_id: compId,
      columns,
      tables,
      users,
      pilots,
      track_batches: tables.task!.map((task) => {
        const tracks = tables.task_track!.filter((t) => t.task_id === task.task_id);
        return {
          task_id: Number(task.task_id),
          task_name: String(task.name),
          path: `/api/comp/${compRef}/export/tracks/${encodeId(alphabet, Number(task.task_id))}`,
          count: tracks.length,
          bytes: tracks.reduce((sum, t) => sum + Number(t.file_size ?? 0), 0),
        };
      }),
    };

    // Emails and a hidden comp's share key: never a shared cache's to keep.
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex");
    return c.json(manifest);
  })

  // ── GET /api/comp/:comp_id/export/tracks/:task_id ── One task's files
  .get(
    "/api/comp/:comp_id/export/tracks/:task_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;

      const task = await c.env.DB.prepare(`SELECT 1 FROM "task" WHERE "task_id" = ? AND "comp_id" = ?`)
        .bind(taskId, compId)
        .first();
      if (!task) return c.json({ error: "Task not found" }, 404);

      // Every row with a file, a removed track included: its row travels, so
      // its file must, or Restore would find nothing on the other side.
      const tracks = await c.env.DB.prepare(
        `SELECT "igc_filename" FROM "task_track"
          WHERE "task_id" = ? AND "igc_filename" IS NOT NULL AND "igc_filename" != ''
          ORDER BY "task_track_id"`
      )
        .bind(taskId)
        .all<{ igc_filename: string }>();
      const keys = tracks.results.map((t) => t.igc_filename);
      const r2 = c.env.R2;

      // One file in memory at a time: each is fetched when the reader asks
      // for it, so a task of several hundred tracks never sits in the worker
      // whole.
      let next = 0;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const key = keys[next++];
          if (key === undefined) {
            controller.close();
            return;
          }
          const object = await r2.get(key);
          if (!object) {
            controller.enqueue(encodeTrackFrame({ key, size: 0, missing: true }));
            return;
          }
          const bytes = await object.arrayBuffer();
          controller.enqueue(
            encodeTrackFrame(
              {
                key,
                size: bytes.byteLength,
                httpMetadata: {
                  contentType: object.httpMetadata?.contentType,
                  contentEncoding: object.httpMetadata?.contentEncoding,
                },
              },
              bytes
            )
          );
        },
      });

      return new Response(body, {
        headers: {
          "Content-Type": TRACK_STREAM_CONTENT_TYPE,
          "Cache-Control": "private, no-store",
          "X-Robots-Tag": "noindex",
        },
      });
    }
  );
