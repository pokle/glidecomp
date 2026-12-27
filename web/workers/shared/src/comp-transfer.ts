/**
 * Copying one competition between GlideComp instances (docs/comp-transfer.md).
 *
 * Two halves read this file. competition-api's export routes
 * (routes/comp-export.ts) send a competition's rows as they sit in the
 * database; the dev-only import (dev-router/src/comp-import.ts) writes them
 * into a local database under new ids. Neither half knows a table's columns:
 * a row travels whole, so a column added next year travels too.
 *
 * What both halves DO need is which tables belong to a competition and which
 * of their columns hold another row's id. That is this list. A table that
 * names a competition, task, roster entry or track and is on neither list
 * here fails competition-api's test/comp-export.test.ts, and so does a column
 * that references another table without saying so below.
 */

/** Bumped when a manifest an older importer would misread is introduced. */
export const TRANSFER_FORMAT = 1;

/** The kinds of id a transferred row can hold. */
export type TransferRef = "user" | "pilot" | "task" | "comp_pilot" | "task_track";

export interface TransferTable {
  name: string;
  /** A WHERE clause over the table, taking the comp id as its one bind. */
  where: string;
  /** How the export orders rows, so two exports of one comp are identical. */
  orderBy: string;
  /**
   * The integer key the import renumbers. Absent for a table keyed by its
   * parent's id (`task_weather`) or by a pair. `mints` says which kind of id
   * the new key is, when another table's `refs` point at it.
   */
  key?: { column: string; mints?: TransferRef };
  /** Columns that hold another row's id, and the kind of id each holds. */
  refs: Record<string, TransferRef>;
}

const IN_COMP = `"comp_id" = ?`;
const IN_COMP_TASKS = `"task_id" IN (SELECT "task_id" FROM "task" WHERE "comp_id" = ?)`;

/**
 * Every table that travels, in an order a foreign key never breaks: a row is
 * inserted after every row it points at. `comp_id` is in no `refs` because
 * the competition keeps its id, the one id that does.
 */
export const TRANSFER_TABLES: readonly TransferTable[] = [
  { name: "comp", where: IN_COMP, orderBy: `"comp_id"`, refs: {} },
  { name: "comp_admin", where: IN_COMP, orderBy: `"user_id"`, refs: { user_id: "user" } },
  { name: "comp_waypoints", where: IN_COMP, orderBy: `"comp_id"`, refs: {} },
  { name: "comp_area_features", where: IN_COMP, orderBy: `"comp_id"`, refs: {} },
  {
    name: "comp_pilot",
    where: IN_COMP,
    orderBy: `"comp_pilot_id"`,
    key: { column: "comp_pilot_id", mints: "comp_pilot" },
    refs: { pilot_id: "pilot" },
  },
  {
    name: "task",
    where: IN_COMP,
    orderBy: `"task_id"`,
    key: { column: "task_id", mints: "task" },
    refs: {},
  },
  { name: "task_class", where: IN_COMP_TASKS, orderBy: `"task_id", "pilot_class"`, refs: { task_id: "task" } },
  {
    name: "task_track",
    where: IN_COMP_TASKS,
    orderBy: `"task_track_id"`,
    key: { column: "task_track_id", mints: "task_track" },
    refs: { task_id: "task", comp_pilot_id: "comp_pilot", uploaded_by_user_id: "user" },
  },
  {
    name: "task_pilot_status",
    where: IN_COMP,
    orderBy: `"task_pilot_status_id"`,
    key: { column: "task_pilot_status_id" },
    refs: { task_id: "task", comp_pilot_id: "comp_pilot", set_by_user_id: "user" },
  },
  {
    name: "task_manual_flight",
    where: IN_COMP_TASKS,
    orderBy: `"task_manual_flight_id"`,
    key: { column: "task_manual_flight_id" },
    refs: { task_id: "task", comp_pilot_id: "comp_pilot", set_by_user_id: "user" },
  },
  { name: "task_weather", where: IN_COMP_TASKS, orderBy: `"task_id"`, refs: { task_id: "task" } },
  {
    name: "audit_log",
    where: IN_COMP,
    orderBy: `"audit_id"`,
    key: { column: "audit_id" },
    // `subject_id` is a fifth reference, whose kind is the row's own
    // `subject_type`: see AUDIT_SUBJECT_REFS.
    refs: { actor_user_id: "user" },
  },
];

/**
 * What an audit row's `subject_id` is the id of, by its `subject_type`.
 * "comp" is absent: the competition keeps its id.
 */
export const AUDIT_SUBJECT_REFS: Record<string, TransferRef> = {
  task: "task",
  pilot: "comp_pilot",
  track: "task_track",
};

/**
 * Tables that name a competition's rows and deliberately do not travel, each
 * with the reason. The derived ones are rebuilt by the instance that receives
 * the competition, from the rows that do travel.
 */
export const NOT_TRANSFERRED: Record<string, string> = {
  task_scores: "derived: the receiving instance scores the task itself",
  task_analysis: "derived: the receiving instance analyses the task itself",
  track_analysis: "derived: a per-track cache keyed by a track id that changes",
  task_track_version: "temporary: the tracks that were replaced, kept 30 days so the source can undo it",
  comp_pilot_unlinked: "the accounts it names are linked to nothing here, so they do not travel",
  search_doc: "derived: the search index maintains itself from triggers",
  comp_map: "derived: the receiving instance paints its own picture",
  comp_map_dirty: "derived: triggers queue the received competition's picture",
  task_reach: "derived: measured from the tracks when they are first drawn",
  comp_deletion: "private: the record of deleted competitions, which have nothing left to export",
};

/** A database row as SQLite returns it. No transferred table holds a BLOB. */
export type TransferRow = Record<string, string | number | null>;

/**
 * What stands in the export for the address of an account whose own the
 * organisers do not hold. `.invalid` can never be a real domain (RFC 2606), so
 * the importer makes a bare account that no mail reaches.
 */
export const withheldEmail = (userId: string): string => `${userId.toLowerCase()}@withheld.invalid`;

/** An account a transferred row points at: an organiser, or a pilot who claimed a registration. */
export interface TransferUser {
  id: string;
  name: string;
  /** The account's address, or `withheldEmail()`. */
  email: string;
  username: string | null;
}

/**
 * The account-side profile behind a claimed registration. Only what links
 * the registration to its account: the profile's phone number and emergency
 * contact are the pilot's own and are not an organiser's to copy.
 */
export interface TransferPilot {
  pilot_id: number;
  user_id: string;
  name: string;
}

/** One request's worth of tracklogs: a task's. */
export interface TransferTrackBatch {
  task_id: number;
  task_name: string;
  /** The path to fetch on the source, already carrying the source's own ids. */
  path: string;
  count: number;
  bytes: number;
}

/** Everything about one competition except the tracklog files. */
export interface CompManifest {
  format: number;
  exported_at: string;
  comp_id: number;
  /** Each table's columns as the source's schema declares them. */
  columns: Record<string, string[]>;
  tables: Record<string, TransferRow[]>;
  users: TransferUser[];
  pilots: TransferPilot[];
  track_batches: TransferTrackBatch[];
}

/**
 * How tracklogs travel: one response per task, each file framed as a 4-byte
 * big-endian header length, a JSON header, then `size` bytes exactly as the
 * source stores them. A file the source's rows name but its storage lacks is
 * a header with `missing` and no bytes.
 */
export interface TrackFrameHeader {
  key: string;
  size: number;
  missing?: true;
  httpMetadata?: { contentType?: string; contentEncoding?: string };
}

export const TRACK_STREAM_CONTENT_TYPE = "application/vnd.glidecomp.tracks";

export function encodeTrackFrame(header: TrackFrameHeader, body?: ArrayBuffer): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const frame = new Uint8Array(4 + head.length + (body?.byteLength ?? 0));
  new DataView(frame.buffer).setUint32(0, head.length);
  frame.set(head, 4);
  if (body) frame.set(new Uint8Array(body), 4 + head.length);
  return frame;
}

/** Reads frames off a response body as they arrive, one file in memory at a time. */
export async function* decodeTrackFrames(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<{ header: TrackFrameHeader; body: Uint8Array }> {
  const reader = stream.getReader();
  let buffered = new Uint8Array(0);
  let ended = false;

  async function need(length: number): Promise<boolean> {
    while (buffered.length < length && !ended) {
      const { value, done } = await reader.read();
      if (done) {
        ended = true;
        break;
      }
      const joined = new Uint8Array(buffered.length + value.length);
      joined.set(buffered);
      joined.set(value, buffered.length);
      buffered = joined;
    }
    return buffered.length >= length;
  }

  function take(length: number): Uint8Array {
    const out = buffered.slice(0, length);
    buffered = buffered.slice(length);
    return out;
  }

  for (;;) {
    if (!(await need(4))) {
      if (buffered.length > 0) throw new Error("The tracklog stream ended inside a frame");
      return;
    }
    const headLength = new DataView(buffered.buffer, buffered.byteOffset, 4).getUint32(0);
    take(4);
    if (!(await need(headLength))) throw new Error("The tracklog stream ended inside a frame header");
    const header = JSON.parse(new TextDecoder().decode(take(headLength))) as TrackFrameHeader;
    if (!(await need(header.size))) throw new Error(`The tracklog stream ended inside ${header.key}`);
    yield { header, body: take(header.size) };
  }
}
