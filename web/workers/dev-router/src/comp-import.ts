/**
 * Writing a competition copied from another GlideComp instance into this
 * one's database (docs/comp-transfer.md). LOCAL DEVELOPMENT ONLY: this file
 * lives in dev-router, which is never deployed, so no production worker
 * contains code that writes rows it was handed.
 *
 * The other half is competition-api's routes/comp-export.ts, which sends a
 * competition's rows as stored. Here they are written back with:
 *
 * - the SAME competition id, replacing a local competition that has it;
 * - NEW ids for everything else (tasks, roster entries, tracks, statuses,
 *   manual flights, audit entries), so nothing can land on a row that
 *   belongs to another local competition. Every reference between the rows
 *   is rewritten to match;
 * - the accounts the rows point at matched to local accounts by email, and
 *   created bare (name and email) where there is none.
 *
 * The delete of the old competition and every insert are ONE D1 batch, which
 * is one transaction: the copy lands whole or not at all.
 *
 * Tracklog files are copied BEFORE the rows, under keys that do not depend on
 * the new ids (copiedTrackKey). So a copy that fails half way leaves the old
 * competition exactly as it was, files included, and an instance can copy a
 * competition from itself: the files are read while the old rows still name
 * them. removeOtherFiles() then clears whatever the new rows do not name.
 */
import {
  AUDIT_SUBJECT_REFS,
  TRANSFER_FORMAT,
  TRANSFER_TABLES,
  decodeTrackFrames,
  type CompManifest,
  type TransferRef,
  type TransferRow,
} from "@glidecomp/worker-kit/comp-transfer";

/** A refusal the importer can explain. Anything else is a bug or the database's own error. */
export class TransferError extends Error {}

/** D1 binds at most 100 parameters per statement; stay well inside it. */
const D1_BIND_CHUNK = 90;

/**
 * How much JSON one INSERT carries. D1 refuses a bound value over 2 MB; a
 * chunk closes once it passes this, so one statement holds at most this much
 * plus one row.
 */
const INSERT_CHUNK_CHARS = 400_000;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

type IdMaps = Record<TransferRef, Map<string | number, string | number>>;

export interface ImportResult {
  comp_id: number;
  name: string;
  test: boolean;
  share_key: string | null;
  /** The local competition this copy replaced, if one had the id. */
  replaced: string | null;
  counts: { tasks: number; pilots: number; tracks: number; audit_entries: number; accounts_created: number };
}

const NONCE = /^[a-z0-9]{6,32}$/;

/**
 * Where a copied tracklog is stored here: under the competition, in a folder
 * of this copy's own. competition-api reads a track by the key its row names
 * (`task_track.igc_filename`), never by a layout, and a later re-upload moves
 * the file to the usual `c/{comp}/t/{task}/{pilot}.igc` by itself.
 */
export function copiedTrackKey(compId: number, nonce: string, sourceKey: string): string {
  if (!NONCE.test(nonce)) throw new TransferError("The copy has no valid id of its own.");
  return `c/${compId}/copy-${nonce}/${sourceKey.replace(/^c\/\d+\//, "")}`;
}

async function tableColumns(db: D1Database, table: string): Promise<string[]> {
  const info = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return info.results.map((c) => c.name);
}

/**
 * Refuse a manifest whose tables are not this database's tables. The two
 * instances are then on different migrations, and a row written anyway would
 * either fail half way or quietly lose a column.
 */
async function assertSameSchema(db: D1Database, manifest: CompManifest): Promise<void> {
  const differences: string[] = [];
  for (const table of TRANSFER_TABLES) {
    const theirs = manifest.columns[table.name];
    if (!theirs || !Array.isArray(manifest.tables[table.name])) {
      throw new TransferError(`The export has no "${table.name}" table. The two instances run different versions of GlideComp.`);
    }
    const ours = await tableColumns(db, table.name);
    const onlyTheirs = theirs.filter((c) => !ours.includes(c));
    const onlyOurs = ours.filter((c) => !theirs.includes(c));
    if (onlyTheirs.length > 0) differences.push(`${table.name}: this instance lacks ${onlyTheirs.join(", ")}`);
    if (onlyOurs.length > 0) differences.push(`${table.name}: the source lacks ${onlyOurs.join(", ")}`);
    for (const column of theirs) {
      if (!IDENTIFIER.test(column)) throw new TransferError(`The export names a column this instance cannot read: ${column}`);
    }
  }
  if (differences.length > 0) {
    throw new TransferError(
      `The two instances are on different database migrations, so the competition cannot be copied. ${differences.join("; ")}.`
    );
  }
}

/**
 * The first id to hand out in a table: past every row it holds AND past its
 * AUTOINCREMENT high-water mark, so an id a deleted row once had is not
 * reused. Something keyed by that id (a cached replay bundle, a stored file)
 * could otherwise be served for a row it never described.
 */
async function nextId(db: D1Database, table: string, column: string): Promise<number> {
  const max = await db.prepare(`SELECT MAX("${column}") AS n FROM "${table}"`).first<{ n: number | null }>();
  let seq: number | null = null;
  try {
    const row = await db.prepare(`SELECT seq FROM sqlite_sequence WHERE name = ?`).bind(table).first<{ seq: number }>();
    seq = row?.seq ?? null;
  } catch {
    // Not readable on every D1: MAX alone is then the best there is.
  }
  return Math.max(max?.n ?? 0, seq ?? 0) + 1;
}

async function selectIn<T>(
  db: D1Database,
  sql: (marks: string) => string,
  values: readonly (string | number)[]
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < values.length; i += D1_BIND_CHUNK) {
    const chunk = values.slice(i, i + D1_BIND_CHUNK);
    const found = await db
      .prepare(sql(chunk.map(() => "?").join(",")))
      .bind(...chunk)
      .all<T>();
    rows.push(...found.results);
  }
  return rows;
}

/**
 * INSERTs for whole rows, each statement carrying its rows as one JSON bind.
 * A row has more columns than D1 allows binds for many of them at once, and
 * `json_each` keeps SQLite's own types: a JSON string stays TEXT (a CIVL id
 * of "46402" is not turned into a number), a number takes the column's
 * affinity, and null is NULL.
 */
function insertStatements(
  db: D1Database,
  table: string,
  columns: readonly string[],
  rows: readonly TransferRow[]
): D1PreparedStatement[] {
  if (rows.length === 0) return [];
  const names = columns.map((c) => `"${c}"`).join(", ");
  const values = columns.map((c) => `json_extract(value, '$."${c}"')`).join(", ");
  const sql = `INSERT INTO "${table}" (${names}) SELECT ${values} FROM json_each(?)`;

  const statements: D1PreparedStatement[] = [];
  let chunk: string[] = [];
  let size = 0;
  const flush = () => {
    if (chunk.length === 0) return;
    statements.push(db.prepare(sql).bind(`[${chunk.join(",")}]`));
    chunk = [];
    size = 0;
  };
  for (const row of rows) {
    const json = JSON.stringify(row);
    chunk.push(json);
    size += json.length;
    if (size >= INSERT_CHUNK_CHARS) flush();
  }
  flush();
  return statements;
}

/** What the import would do, without doing it. */
export interface ImportPreview {
  comp_id: number;
  name: string;
  test: boolean;
  replaces: string | null;
  tasks: number;
  pilots: number;
  tracks: number;
  track_bytes: number;
  audit_entries: number;
}

export async function previewImport(db: D1Database, manifest: CompManifest): Promise<ImportPreview> {
  const comp = checkedComp(manifest);
  await assertSameSchema(db, manifest);
  const existing = await db
    .prepare(`SELECT "name" FROM "comp" WHERE "comp_id" = ?`)
    .bind(manifest.comp_id)
    .first<{ name: string }>();
  return {
    comp_id: manifest.comp_id,
    name: String(comp.name),
    test: Number(comp.test) === 1,
    replaces: existing?.name ?? null,
    tasks: manifest.tables.task!.length,
    pilots: manifest.tables.comp_pilot!.length,
    tracks: manifest.track_batches.reduce((n, b) => n + b.count, 0),
    track_bytes: manifest.track_batches.reduce((n, b) => n + b.bytes, 0),
    audit_entries: manifest.tables.audit_log!.length,
  };
}

function checkedComp(manifest: CompManifest): TransferRow {
  if (manifest?.format !== TRANSFER_FORMAT) {
    throw new TransferError(
      `The source sent export format ${String(manifest?.format)}; this instance reads format ${TRANSFER_FORMAT}. The two run different versions of GlideComp.`
    );
  }
  const comp = manifest.tables?.comp?.[0];
  if (!comp || comp.comp_id !== manifest.comp_id || !Number.isInteger(manifest.comp_id)) {
    throw new TransferError("The export does not describe a competition.");
  }
  return comp;
}

/**
 * Write the competition. `importerUserId` is the local account doing the
 * copy, which becomes one of its organisers: otherwise a copy made by
 * somebody whose local account has another email could not be opened by them.
 */
export async function importCompRows(
  db: D1Database,
  manifest: CompManifest,
  importerUserId: string,
  nonce: string,
  now: Date = new Date()
): Promise<ImportResult> {
  const comp = checkedComp(manifest);
  await assertSameSchema(db, manifest);
  const compId = manifest.comp_id;
  const stamp = now.toISOString();
  const statements: D1PreparedStatement[] = [];

  const existing = await db.prepare(`SELECT "name" FROM "comp" WHERE "comp_id" = ?`).bind(compId).first<{ name: string }>();
  // First in the batch, and the cascade takes every child row with it.
  statements.push(db.prepare(`DELETE FROM "comp" WHERE "comp_id" = ?`).bind(compId));

  const maps: IdMaps = {
    user: new Map(),
    pilot: new Map(),
    task: new Map(),
    comp_pilot: new Map(),
    task_track: new Map(),
  };

  // ── Accounts: the local one with the same email, or a new bare one ──
  const emails = manifest.users.map((u) => u.email.trim().toLowerCase());
  const byEmail = new Map(
    (
      await selectIn<{ id: string; email: string }>(
        db,
        (marks) => `SELECT "id", "email" FROM "user" WHERE lower("email") IN (${marks})`,
        emails
      )
    ).map((u) => [u.email.trim().toLowerCase(), u.id])
  );
  const takenIds = new Set(
    (
      await selectIn<{ id: string }>(
        db,
        (marks) => `SELECT "id" FROM "user" WHERE "id" IN (${marks})`,
        manifest.users.map((u) => u.id)
      )
    ).map((u) => u.id)
  );
  const takenUsernames = new Set(
    (
      await selectIn<{ username: string }>(
        db,
        (marks) => `SELECT "username" FROM "user" WHERE "username" IN (${marks})`,
        manifest.users.map((u) => u.username).filter((n): n is string => !!n)
      )
    ).map((u) => u.username)
  );
  let accountsCreated = 0;
  for (const user of manifest.users) {
    const local = byEmail.get(user.email.trim().toLowerCase());
    if (local) {
      maps.user.set(user.id, local);
      continue;
    }
    const id = takenIds.has(user.id) ? crypto.randomUUID() : user.id;
    const username = user.username && !takenUsernames.has(user.username) ? user.username : null;
    if (username) takenUsernames.add(username);
    statements.push(
      db
        .prepare(
          `INSERT INTO "user" ("id", "name", "email", "emailVerified", "username", "createdAt", "updatedAt")
           VALUES (?, ?, ?, 0, ?, ?, ?)`
        )
        .bind(id, user.name, user.email, username, stamp, stamp)
    );
    maps.user.set(user.id, id);
    accountsCreated++;
  }

  // ── Pilot profiles: an account has at most one, so reuse it ──
  const localPilots = new Map(
    (
      await selectIn<{ pilot_id: number; user_id: string }>(
        db,
        (marks) => `SELECT "pilot_id", "user_id" FROM "pilot" WHERE "user_id" IN (${marks})`,
        [...new Set(manifest.pilots.map((p) => String(maps.user.get(p.user_id) ?? "")).filter(Boolean))]
      )
    ).map((p) => [p.user_id, p.pilot_id])
  );
  let nextPilot = await nextId(db, "pilot", "pilot_id");
  for (const pilot of manifest.pilots) {
    const userId = maps.user.get(pilot.user_id);
    // A profile whose account did not travel cannot be linked to anything.
    if (userId === undefined) continue;
    const local = localPilots.get(String(userId));
    if (local !== undefined) {
      maps.pilot.set(pilot.pilot_id, local);
      continue;
    }
    const id = nextPilot++;
    statements.push(
      db.prepare(`INSERT INTO "pilot" ("pilot_id", "user_id", "name") VALUES (?, ?, ?)`).bind(id, userId, pilot.name)
    );
    localPilots.set(String(userId), id);
    maps.pilot.set(pilot.pilot_id, id);
  }

  // ── The competition's own rows, parents before children ──
  let tracks = 0;
  for (const table of TRANSFER_TABLES) {
    const source = manifest.tables[table.name]!;
    let next = table.key ? await nextId(db, table.name, table.key.column) : 0;
    const rows: TransferRow[] = [];

    for (const original of source) {
      const row: TransferRow = { ...original };

      for (const [column, kind] of Object.entries(table.refs)) {
        const value = row[column];
        if (value === null || value === undefined) continue;
        const mapped = maps[kind].get(value);
        if (mapped !== undefined) {
          row[column] = mapped;
        } else if (kind === "user" || kind === "pilot") {
          // An account that did not travel: somebody who uploaded a track or
          // set a status and is neither an organiser nor a linked pilot. The
          // row keeps their name in its own `…_name` column.
          row[column] = null;
        } else {
          throw new TransferError(`The export is inconsistent: ${table.name}.${column} names ${kind} ${String(value)}, which it does not contain.`);
        }
      }

      if (table.name === "audit_log" && row.subject_id !== null) {
        const kind = AUDIT_SUBJECT_REFS[String(row.subject_type)];
        // An entry about something since deleted names an id nothing has now.
        if (kind) row.subject_id = maps[kind].get(row.subject_id!) ?? null;
      }

      if (table.name === "task_track" && typeof original.igc_filename === "string" && original.igc_filename !== "") {
        row.igc_filename = copiedTrackKey(compId, nonce, original.igc_filename);
        tracks++;
      }

      if (table.key) {
        const id = next++;
        if (table.key.mints) maps[table.key.mints].set(original[table.key.column]!, id);
        row[table.key.column] = id;
      }
      rows.push(row);
    }

    if (table.name === "comp_admin") {
      // An organiser row whose account did not travel cannot be kept, and the
      // account doing the copy is always one.
      // The others keep their order; the importer goes last unless already
      // listed. An export from before `position` has none, and no column for
      // it in `manifest.columns`, so the database's default stands.
      const admins = new Map<string, number>();
      for (const r of rows) {
        if (typeof r.user_id === "string" && !admins.has(r.user_id)) {
          admins.set(r.user_id, Number(r.position ?? 0));
        }
      }
      if (!admins.has(importerUserId)) {
        admins.set(importerUserId, Math.max(-1, ...admins.values()) + 1);
      }
      rows.length = 0;
      for (const [userId, position] of admins) {
        rows.push({ comp_id: compId, user_id: userId, position });
      }
    }

    statements.push(...insertStatements(db, table.name, manifest.columns[table.name]!, rows));
  }

  await db.batch(statements);

  return {
    comp_id: compId,
    name: String(comp.name),
    test: Number(comp.test) === 1,
    share_key: typeof comp.share_key === "string" ? comp.share_key : null,
    replaced: existing?.name ?? null,
    counts: {
      tasks: manifest.tables.task!.length,
      pilots: manifest.tables.comp_pilot!.length,
      tracks,
      audit_entries: manifest.tables.audit_log!.length,
      accounts_created: accountsCreated,
    },
  };
}

/**
 * Store one task's tracklogs as they arrive. A file the source's rows name
 * but its storage has lost is skipped here and reported by
 * removeOtherFiles(), which compares the rows with what is stored.
 */
export async function importTrackBatch(
  r2: R2Bucket,
  stream: ReadableStream<Uint8Array>,
  compId: number,
  nonce: string
): Promise<{ copied: number }> {
  let copied = 0;
  for await (const { header, body } of decodeTrackFrames(stream)) {
    if (header.missing) continue;
    await r2.put(copiedTrackKey(compId, nonce, header.key), body, { httpMetadata: header.httpMetadata });
    copied++;
  }
  return { copied };
}

/** R2's delete() takes at most 1000 keys per call. */
const R2_DELETE_BATCH = 1000;

/**
 * After the rows are in: remove every file under the competition that no row
 * names (the replaced competition's, and an earlier copy that did not
 * finish), and say which files the rows name that are not stored.
 */
export async function removeOtherFiles(
  db: D1Database,
  r2: R2Bucket,
  compId: number
): Promise<{ removed: number; missing: string[] }> {
  const rows = await db
    .prepare(
      `SELECT tt."igc_filename" AS key, cp."registered_pilot_name" AS pilot, t."name" AS task
         FROM "task_track" tt
         JOIN "task" t ON t."task_id" = tt."task_id"
         JOIN "comp_pilot" cp ON cp."comp_pilot_id" = tt."comp_pilot_id"
        WHERE t."comp_id" = ? AND tt."igc_filename" IS NOT NULL AND tt."igc_filename" != ''`
    )
    .bind(compId)
    .all<{ key: string; pilot: string; task: string }>();
  const named = new Map(rows.results.map((r) => [r.key, `${r.pilot} (${r.task})`]));

  const stored = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await r2.list({ prefix: `c/${compId}/`, cursor });
    for (const object of page.objects) stored.add(object.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const other = [...stored].filter((key) => !named.has(key));
  for (let i = 0; i < other.length; i += R2_DELETE_BATCH) {
    await r2.delete(other.slice(i, i + R2_DELETE_BATCH));
  }
  return {
    removed: other.length,
    missing: [...named].filter(([key]) => !stored.has(key)).map(([, label]) => label),
  };
}
