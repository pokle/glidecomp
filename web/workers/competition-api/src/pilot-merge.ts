/**
 * Merging two entries for one pilot (issue #1048).
 *
 * A pilot can be on a competition's list twice: the organiser entered a first
 * name, and the pilot then registered under their full one. Here the two
 * become one. The organiser says which entry stays, and, for each task where
 * both have something, whose result counts. Nothing is decided for them: a
 * name may propose two entries, never join them.
 *
 * What happens to everything that refers to an entry:
 *
 *   task_track          Moves. Where both have one, the track of the result
 *                       chosen stays on file, and the other becomes one of its
 *                       earlier tracks (track-versions.ts). Where the result
 *                       chosen has no track, the other's is on file and does
 *                       not count, as after a Did Not Fly.
 *   task_track_version  Moves with the track it is under.
 *   track_analysis      Stays with its track. It names no entry.
 *   task_manual_flight  Moves. The one not chosen no longer counts.
 *   task_pilot_status   Moves. The one not chosen is removed, and the log says
 *                       what it was.
 *   comp_pilot_unlinked Moves: an organiser's unlink stands.
 *   official_results    JSON on `task`, by entry: renamed to the entry kept.
 *   search_doc          Goes with the entry; triggers index the one kept.
 *   audit_log           Stays as it was written. It is the record.
 *
 * A penalty belongs to the track it was given to. It moves with a track that
 * moves, and not with one that becomes an earlier track.
 *
 * ## One transaction, or none of it
 *
 * The page shows a plan and the organiser acts on it, so the plan carries a
 * hash of every row it was made from (`state`). The merge reads those rows
 * again, compares, and sends one batch whose first statement compares them
 * once more and FAILS if any has changed, which rolls the batch back. So an
 * upload or a ruling that lands in between is never merged unseen, and no
 * later statement needs a guard of its own.
 */

import {
  linkEntryStatement,
  type LinkBasis,
} from "@glidecomp/worker-kit/entry-links";
import { auditStatement, type AuditEntry } from "./audit";
import type { AuthUser } from "./env";
import { afterResponse } from "./lib/after-response";
import { sha256Hex } from "./lib/sha256";
import { describePenalty } from "./penalty-audit";
import { pilotStatusLabel } from "./pilot-statuses";
import {
  COMP_PILOT_COLUMNS,
  LINKED_ACCOUNT_COLUMNS,
  TRACK_COUNT_COLUMN,
  type CompPilotRow,
  type LinkedAccount,
} from "./routes/pilot";
import { bumpAndRevalidateScores, type ScoreStoreContext } from "./score-store";
import type { StoredOfficialResults } from "./scoring/types";
import { TeamSpellings, rosterTeamNames } from "./team-name";
import { KEPT_DAYS, endRestoreLinks, keepTrackUnder } from "./track-versions";

export type MergeEntry = CompPilotRow & LinkedAccount;

export interface MergeTrack {
  task_track_id: number;
  task_id: number;
  comp_pilot_id: number;
  active: number;
  uploaded_at: string;
  uploaded_by_name: string | null;
  igc_pilot_name: string | null;
  igc_sha256: string | null;
  penalty_points: number;
  penalty_percent: number;
  penalty_reason: string | null;
  /** Earlier tracks kept under this one. */
  earlier: number;
}

interface MergeManualFlight {
  task_id: number;
  comp_pilot_id: number;
  active: number;
  made_goal: number;
  computed_distance: number;
  set_by_name: string;
}

interface MergeStatus {
  task_id: number;
  comp_pilot_id: number;
  status_key: string;
  note: string | null;
}

/** What one entry has on one task. */
export interface TaskRecord {
  track: MergeTrack | null;
  /** The one that counts. Those that do not are kept, and never clash. */
  manualFlight: MergeManualFlight | null;
  status: MergeStatus | null;
}

export interface MergeTask {
  task_id: number;
  name: string;
  task_date: string;
  /** The classes the task scores. */
  classes: string[];
  /** By comp_pilot_id. Null: nothing but Present, the default. */
  records: Map<number, TaskRecord | null>;
  /** Both have something, and it is not the same thing: the organiser chooses. */
  clash: boolean;
}

export interface MergeRefusal {
  code: "different_accounts" | "account_unlinked" | "both_in_official_results";
  message: string;
}

export interface MergePlan {
  state: string;
  entries: [MergeEntry, MergeEntry];
  /** The tasks where either has something, in date order. */
  tasks: MergeTask[];
  /** Why these two cannot be merged, whichever stays. */
  refusal: MergeRefusal | null;
  /** The unit of a penalty. */
  unit: "points" | "m";
}

interface LoadedPlan extends MergePlan {
  /** The text `state` is the hash of. */
  snapshot: string;
  officialResults: { task_id: number; raw: string; parsed: StoredOfficialResults }[];
  /** Every task either entry has a row on, those that do not count too. */
  touched: Map<number, Set<number>>;
}

// ---------------------------------------------------------------------------
// The rows a merge rests on
// ---------------------------------------------------------------------------

/**
 * Every row a merge reads or writes, as one text. Binds: ?1 the competition,
 * ?2 and ?3 the two entries, lower id first.
 */
const SNAPSHOT_SQL = `json_array(
  (SELECT json_group_array(json_array(
      comp_pilot_id, pilot_id, link_basis, registered_pilot_name, registered_pilot_email,
      registered_pilot_civl_id, registered_pilot_safa_id, registered_pilot_ushpa_id,
      registered_pilot_bhpa_id, registered_pilot_dhv_id, registered_pilot_ffvl_id,
      registered_pilot_fai_id, registered_pilot_glider, pilot_class, team_name,
      driver_contact, wprs_points, civl_ranking_slug, civl_ranking_date, first_start_order))
   FROM (SELECT * FROM comp_pilot WHERE comp_id = ?1 AND comp_pilot_id IN (?2, ?3)
         ORDER BY comp_pilot_id)),
  (SELECT json_group_array(json_array(comp_pilot_id, pilot_id))
   FROM (SELECT * FROM comp_pilot_unlinked WHERE comp_pilot_id IN (?2, ?3)
         ORDER BY comp_pilot_id, pilot_id)),
  (SELECT json_group_array(json_array(
      task_track_id, task_id, comp_pilot_id, igc_filename, active, penalty_points,
      penalty_percent, penalty_reason, quality_override, replace_needs_sign_in))
   FROM (SELECT * FROM task_track WHERE comp_pilot_id IN (?2, ?3) ORDER BY task_track_id)),
  (SELECT json_group_array(json_array(task_manual_flight_id, task_id, comp_pilot_id, active, set_at))
   FROM (SELECT * FROM task_manual_flight WHERE comp_pilot_id IN (?2, ?3)
         ORDER BY task_manual_flight_id)),
  (SELECT json_group_array(json_array(task_id, comp_pilot_id, status_key, note, set_at))
   FROM (SELECT * FROM task_pilot_status WHERE comp_pilot_id IN (?2, ?3)
         ORDER BY task_id, comp_pilot_id)),
  (SELECT json_group_array(json_array(task_id, official_results))
   FROM (SELECT task_id, official_results FROM task
         WHERE comp_id = ?1 AND official_results IS NOT NULL ORDER BY task_id)))`;

function snapshotStatement(db: D1Database, compId: number, ids: [number, number]) {
  return db.prepare(`SELECT ${SNAPSHOT_SQL} AS snapshot`).bind(compId, ...ids);
}

/**
 * Fails, and takes its batch back with it, unless every row is as `snapshot`
 * has it. D1 has no conditional transaction and a SELECT cannot RAISE, so this
 * asks SQLite to parse the snapshot with a word in front of it, which is not
 * JSON.
 */
function guardStatement(db: D1Database, compId: number, ids: [number, number], snapshot: string) {
  return db
    .prepare(
      `SELECT CASE WHEN ${SNAPSHOT_SQL} = ?4 THEN 1
              ELSE json_extract('changed' || ?4, '$') END AS unchanged`
    )
    .bind(compId, ...ids, snapshot);
}

const inOrder = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);

/** Read both entries and everything that is theirs. Null when either is not
 * in this competition. */
export async function loadMergePlan(
  db: D1Database,
  compId: number,
  a: number,
  b: number
): Promise<LoadedPlan | null> {
  const ids = inOrder(a, b);
  const of = (sql: string) => db.prepare(sql).bind(...ids);
  const [snap, entryRows, trackRows, manualRows, statusRows, unlinkedRows, taskRows, classRows, compRows] =
    await db.batch([
      snapshotStatement(db, compId, ids),
      db
        .prepare(
          `SELECT ${COMP_PILOT_COLUMNS.join(", ")}, ${TRACK_COUNT_COLUMN}, ${LINKED_ACCOUNT_COLUMNS}
           FROM comp_pilot cp
           LEFT JOIN pilot p ON cp.pilot_id = p.pilot_id
           LEFT JOIN "user" u ON p.user_id = u.id
           WHERE cp.comp_id = ? AND cp.comp_pilot_id IN (?, ?)`
        )
        .bind(compId, ...ids),
      of(
        `SELECT task_track_id, task_id, comp_pilot_id, active, uploaded_at, uploaded_by_name,
                igc_pilot_name, igc_sha256, penalty_points, penalty_percent, penalty_reason,
                (SELECT COUNT(*) FROM task_track_version v
                 WHERE v.task_track_id = task_track.task_track_id) AS earlier
         FROM task_track WHERE comp_pilot_id IN (?, ?)`
      ),
      of(
        `SELECT task_id, comp_pilot_id, active, made_goal, computed_distance, set_by_name
         FROM task_manual_flight WHERE comp_pilot_id IN (?, ?)`
      ),
      of(
        `SELECT task_id, comp_pilot_id, status_key, note
         FROM task_pilot_status WHERE comp_pilot_id IN (?, ?)`
      ),
      of("SELECT comp_pilot_id, pilot_id FROM comp_pilot_unlinked WHERE comp_pilot_id IN (?, ?)"),
      db
        .prepare(
          `SELECT task_id, name, task_date, official_results FROM task
           WHERE comp_id = ? ORDER BY task_date, task_id`
        )
        .bind(compId),
      db
        .prepare(
          `SELECT tc.task_id, tc.pilot_class FROM task_class tc
           JOIN task t ON t.task_id = tc.task_id WHERE t.comp_id = ?`
        )
        .bind(compId),
      db.prepare("SELECT scoring_format FROM comp WHERE comp_id = ?").bind(compId),
    ]);

  const entryOf = (id: number) =>
    (entryRows.results as MergeEntry[]).find((e) => e.comp_pilot_id === id);
  const first = entryOf(a);
  const second = entryOf(b);
  if (a === b || !first || !second) return null;

  const tracks = trackRows.results as MergeTrack[];
  const manuals = manualRows.results as MergeManualFlight[];
  const statuses = statusRows.results as MergeStatus[];
  const allTasks = taskRows.results as {
    task_id: number;
    name: string;
    task_date: string;
    official_results: string | null;
  }[];

  const touched = new Map<number, Set<number>>([
    [a, new Set()],
    [b, new Set()],
  ]);
  for (const row of [...tracks, ...manuals, ...statuses]) {
    touched.get(row.comp_pilot_id)!.add(row.task_id);
  }

  const recordOf = (taskId: number, id: number): TaskRecord | null => {
    const here = (r: { task_id: number; comp_pilot_id: number }) =>
      r.task_id === taskId && r.comp_pilot_id === id;
    const track = tracks.find(here) ?? null;
    const manualFlight = manuals.find((m) => here(m) && m.active === 1) ?? null;
    const status = statuses.find(here) ?? null;
    return track || manualFlight || status ? { track, manualFlight, status } : null;
  };

  const tasks = allTasks.flatMap((t): MergeTask[] => {
    const ra = recordOf(t.task_id, a);
    const rb = recordOf(t.task_id, b);
    if (!ra && !rb) return [];
    return [
      {
        task_id: t.task_id,
        name: t.name,
        task_date: t.task_date,
        classes: (classRows.results as { task_id: number; pilot_class: string }[])
          .filter((c) => c.task_id === t.task_id)
          .map((c) => c.pilot_class),
        records: new Map([
          [a, ra],
          [b, rb],
        ]),
        clash: !!ra && !!rb && !sameStatusOnly(ra, rb),
      },
    ];
  });

  const officialResults = allTasks.flatMap((t) => {
    if (!t.official_results) return [];
    try {
      const parsed = JSON.parse(t.official_results) as StoredOfficialResults;
      return Array.isArray(parsed.results)
        ? [{ task_id: t.task_id, raw: t.official_results, parsed }]
        : [];
    } catch {
      // The scores route shows nothing for one it cannot read either.
      return [];
    }
  });

  const unlinked = unlinkedRows.results as { comp_pilot_id: number; pilot_id: number }[];
  const snapshot = (snap.results[0] as { snapshot: string }).snapshot;
  const bothOfficial = officialResults.find(({ parsed }) =>
    [a, b].every((id) => parsed.results.some((r) => r.comp_pilot_id === id))
  );
  return {
    state: await sha256Hex(snapshot),
    snapshot,
    entries: [first, second],
    tasks,
    refusal:
      accountRefusal(first, second, unlinked) ??
      (bothOfficial
        ? {
            code: "both_in_official_results",
            message:
              `The official results of ${allTasks.find((t) => t.task_id === bothOfficial.task_id)!.name} ` +
              `list ${quoted(first)} and ${quoted(second)} as two pilots, so they cannot be merged.`,
          }
        : null),
    unit:
      (compRows.results[0] as { scoring_format: string | null }).scoring_format === "open_distance"
        ? "m"
        : "points",
    officialResults,
    touched,
  };
}

/** The same status, the same note and no flight on either side: there is
 * nothing to choose between. */
function sameStatusOnly(a: TaskRecord, b: TaskRecord): boolean {
  return (
    !a.track &&
    !b.track &&
    !a.manualFlight &&
    !b.manualFlight &&
    a.status?.status_key === b.status?.status_key &&
    (a.status?.note ?? "") === (b.status?.note ?? "")
  );
}

const quoted = (e: CompPilotRow) => `"${e.registered_pilot_name}"`;

/**
 * An account has one entry, and an entry one account. Two accounts say two
 * people, and so does an organiser who unlinked from one entry the account the
 * other has. Either may be out of date, and only the organiser can say so, by
 * unlinking. Neither message names an account.
 */
function accountRefusal(
  a: MergeEntry,
  b: MergeEntry,
  unlinked: { comp_pilot_id: number; pilot_id: number }[]
): MergeRefusal | null {
  if (a.pilot_id !== null && b.pilot_id !== null) {
    return {
      code: "different_accounts",
      message:
        `${quoted(a)} and ${quoted(b)} are linked to different GlideComp accounts, so they cannot ` +
        `be merged. If they are the same pilot, open the entry with the account they do not use, ` +
        `press Unlink account, then merge.`,
    };
  }
  for (const [linked, other] of [
    [a, b],
    [b, a],
  ]) {
    if (
      linked.pilot_id !== null &&
      unlinked.some((u) => u.comp_pilot_id === other.comp_pilot_id && u.pilot_id === linked.pilot_id)
    ) {
      return {
        code: "account_unlinked",
        message:
          `An organiser unlinked from ${quoted(other)} the GlideComp account that ${quoted(linked)} ` +
          `is linked to, so they cannot be merged. If they are the same pilot, unlink the account ` +
          `from ${quoted(linked)} too, then merge.`,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// The details of the entry
// ---------------------------------------------------------------------------

/** What an entry says about its pilot, with the words for it. A group is
 * filled as one: a ranking score means nothing without the list it is from. */
const DETAILS: { label: string; columns: (keyof CompPilotRow)[]; private?: true }[] = [
  { label: "name", columns: ["registered_pilot_name"] },
  { label: "class", columns: ["pilot_class"] },
  { label: "email", columns: ["registered_pilot_email"], private: true },
  { label: "CIVL ID", columns: ["registered_pilot_civl_id"] },
  { label: "SAFA ID", columns: ["registered_pilot_safa_id"] },
  { label: "USHPA ID", columns: ["registered_pilot_ushpa_id"] },
  { label: "BHPA ID", columns: ["registered_pilot_bhpa_id"] },
  { label: "DHV ID", columns: ["registered_pilot_dhv_id"] },
  { label: "FFVL ID", columns: ["registered_pilot_ffvl_id"] },
  { label: "FAI ID", columns: ["registered_pilot_fai_id"] },
  { label: "glider", columns: ["registered_pilot_glider"] },
  { label: "team", columns: ["team_name"] },
  { label: "driver", columns: ["driver_contact"], private: true },
  { label: "WPRS points", columns: ["wprs_points", "civl_ranking_slug", "civl_ranking_date"] },
  { label: "first-start order", columns: ["first_start_order"] },
];

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/**
 * What the entry kept takes from the other: what it has no answer for itself.
 * Where both have one and they differ, its own stands and the other's goes.
 */
export function mergedDetails(
  keep: CompPilotRow,
  remove: CompPilotRow
): { filled: typeof DETAILS; lost: typeof DETAILS } {
  const has = (e: CompPilotRow, d: (typeof DETAILS)[number]) => !blank(e[d.columns[0]]);
  const text = (e: CompPilotRow, d: (typeof DETAILS)[number]) => {
    const value = String(e[d.columns[0]]).trim();
    return d.label === "email" ? value.toLowerCase() : value;
  };
  return {
    filled: DETAILS.filter((d) => !has(keep, d) && has(remove, d)),
    lost: DETAILS.filter((d) => has(keep, d) && has(remove, d) && text(keep, d) !== text(remove, d)),
  };
}

// ---------------------------------------------------------------------------
// The merge
// ---------------------------------------------------------------------------

export type MergeOutcome =
  | { ok: true }
  | {
      ok: false;
      status: 400 | 404 | 409;
      body: { error: string; code?: string; field?: string };
    };

const CHANGED: MergeOutcome = {
  ok: false,
  status: 409,
  body: {
    error:
      "One of these entries has changed since you opened this page. Nothing was merged. " +
      "Reload the page, look again, then merge.",
    code: "entries_changed",
  },
};

interface MergeRequest {
  compId: number;
  keepId: number;
  removeId: number;
  /** `MergePlan.state`, as the page was given it. */
  state: string;
  /** Whose result counts, by task, for each that clashes. */
  results: Map<number, number>;
  user: AuthUser;
  /** The public id of a task, for the `field` of a refusal. */
  taskRef: (taskId: number) => string;
}

export function mergePilots(c: ScoreStoreContext, request: MergeRequest): Promise<MergeOutcome> {
  // Finished even if the browser goes away in the middle: the merge and the
  // new scores belong together.
  const work = merge(c, request);
  afterResponse(c, work.catch(() => {}));
  return work;
}

async function merge(c: ScoreStoreContext, request: MergeRequest): Promise<MergeOutcome> {
  const db = c.env.DB;
  const { compId, keepId, removeId, results } = request;

  const plan = await loadMergePlan(db, compId, keepId, removeId);
  if (!plan) {
    return { ok: false, status: 404, body: { error: "Pilot not found in this competition" } };
  }
  if (plan.state !== request.state) return CHANGED;
  if (plan.refusal) {
    const { message, code } = plan.refusal;
    return { ok: false, status: 409, body: { error: message, code } };
  }
  const unanswered = plan.tasks.find((t) => t.clash && !t.records.get(results.get(t.task_id) ?? -1));
  if (unanswered) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `Choose whose result counts for ${unanswered.name}.`,
        code: "choose_result",
        field: `result:${request.taskRef(unanswered.task_id)}`,
      },
    };
  }

  const statements = await mergeStatements(db, request, plan);
  // The tasks whose scores this changes: those the removed entry was on.
  const affected = [...plan.touched.get(removeId)!];
  try {
    await db.batch(statements);
  } catch (err) {
    const now = await snapshotStatement(db, compId, inOrder(keepId, removeId)).first<{
      snapshot: string;
    }>();
    if (now?.snapshot === plan.snapshot) throw err;
    // The guard refused it, or it happened and only the answer was lost. The
    // log went in with it if so, and the scores have to follow.
    await bumpAndRevalidateScores(c, affected);
    return CHANGED;
  }
  await bumpAndRevalidateScores(c, affected);
  return { ok: true };
}

async function mergeStatements(
  db: D1Database,
  { compId, keepId, removeId, results, user }: MergeRequest,
  plan: LoadedPlan
): Promise<D1PreparedStatement[]> {
  const now = new Date().toISOString();
  const keep = plan.entries.find((e) => e.comp_pilot_id === keepId)!;
  const remove = plan.entries.find((e) => e.comp_pilot_id === removeId)!;
  const other = (id: number) => (id === keepId ? removeId : keepId);
  const sql = (text: string, ...binds: unknown[]) => db.prepare(text).bind(...binds);

  const perTask: D1PreparedStatement[] = [];
  const moved: string[] = [];
  const log: AuditEntry[] = [];
  const say = (subject: Omit<AuditEntry, "subject_name">) =>
    log.push({ ...subject, subject_name: keep.registered_pilot_name });

  for (const task of plan.tasks) {
    const mine = task.records.get(keepId) ?? null;
    const theirs = task.records.get(removeId) ?? null;
    if (!theirs) continue;
    if (!mine) {
      moved.push(`${task.name} (${describeRecord(theirs, plan.unit)})`);
      continue;
    }
    const winnerId = task.clash ? results.get(task.task_id)! : keepId;
    const loserId = other(winnerId);
    const winner = task.records.get(winnerId)!;
    const loser = task.records.get(loserId)!;

    // The organiser has ruled on the pilot's result, so no link sent before
    // may undo it.
    perTask.push(
      endRestoreLinks(db, task.task_id, keepId),
      endRestoreLinks(db, task.task_id, removeId),
      sql(
        "UPDATE task_manual_flight SET active = 0 WHERE task_id = ? AND comp_pilot_id = ? AND active = 1",
        task.task_id,
        loserId
      ),
      sql(
        "DELETE FROM task_pilot_status WHERE task_id = ? AND comp_pilot_id = ?",
        task.task_id,
        loserId
      )
    );
    if (loser.track && winner.track) {
      perTask.push(
        ...keepTrackUnder(db, loser.track.task_track_id, winner.track.task_track_id, now)
      );
    } else if (loser.track) {
      perTask.push(
        sql("UPDATE task_track SET active = 0 WHERE task_track_id = ?", loser.track.task_track_id)
      );
    }
    if (task.clash) {
      const name = (id: number) => quoted(id === keepId ? keep : remove);
      say({
        subject_type: loser.track || winner.track ? "track" : "pilot",
        subject_id: winner.track?.task_track_id ?? loser.track?.task_track_id ?? keepId,
        description:
          `Merging ${quoted(remove)} into ${quoted(keep)}: for ${task.name}, kept the result of ` +
          `${name(winnerId)} (${describeRecord(winner, plan.unit)}) and not that of ` +
          `${name(loserId)} (${describeRecord(loser, plan.unit)})${afterwards(winner, loser, plan.unit)}`,
      });
    }
  }

  const { filled, lost } = mergedDetails(keep, remove);
  const columns = filled.flatMap((d) => d.columns);
  // Under the spelling the rest of the roster uses, as every write of a team.
  const teams = filled.some((d) => d.label === "team")
    ? new TeamSpellings(await rosterTeamNames(db, compId, [keepId]))
    : null;
  const value = (column: keyof CompPilotRow) =>
    column === "team_name" && teams ? teams.spell(remove.team_name) : (remove[column] ?? null);

  const list = (items: string[]) => items.join(", ");
  // Labels only for what the public roster withholds (SEC-15), and for what
  // was lost the value too, because this line is where it can still be read.
  const withValue = (d: (typeof DETAILS)[number]) =>
    d.private ? d.label : `${d.label} "${String(remove[d.columns[0]])}"`;
  const lostDetails = lost.filter((d) => d.label !== "name");
  const linkMoves = remove.pilot_id !== null;
  log.unshift({
    subject_type: "pilot",
    subject_id: keepId,
    subject_name: keep.registered_pilot_name,
    description:
      `Merged the entry ${quoted(remove)} into ${quoted(keep)}, as the same pilot, and removed ${quoted(remove)}` +
      (moved.length ? `. Moved its results: ${list(moved)}` : "") +
      (filled.length ? `. Filled in from it: ${list(filled.map((d) => d.label))}` : "") +
      (lostDetails.length ? `. Not kept from it: ${list(lostDetails.map(withValue))}` : ""),
  });

  const basis = linkMoves ? movedBasis(keep, remove) : null;
  if (linkMoves) {
    say({
      subject_type: "pilot",
      subject_id: keepId,
      description:
        `Moved the GlideComp account linked to ${quoted(remove)} to ${quoted(keep)}` +
        (basis === null ? " (not confirmed)" : ""),
    });
  }

  return [
    guardStatement(db, compId, inOrder(keepId, removeId), plan.snapshot),
    ...perTask,
    // One row a task for each of these by now, and all that is left is kept.
    sql("UPDATE task_track SET comp_pilot_id = ? WHERE comp_pilot_id = ?", keepId, removeId),
    sql("UPDATE task_manual_flight SET comp_pilot_id = ? WHERE comp_pilot_id = ?", keepId, removeId),
    sql("UPDATE task_pilot_status SET comp_pilot_id = ? WHERE comp_pilot_id = ?", keepId, removeId),
    sql(
      `INSERT OR IGNORE INTO comp_pilot_unlinked (comp_pilot_id, pilot_id)
       SELECT ?, pilot_id FROM comp_pilot_unlinked WHERE comp_pilot_id = ?`,
      keepId,
      removeId
    ),
    ...plan.officialResults.flatMap(({ task_id, parsed }) => {
      if (!parsed.results.some((r) => r.comp_pilot_id === removeId)) return [];
      const renamed = {
        ...parsed,
        results: parsed.results.map((r) =>
          r.comp_pilot_id === removeId ? { ...r, comp_pilot_id: keepId } : r
        ),
      };
      return [
        sql(
          "UPDATE task SET official_results = ? WHERE task_id = ? AND comp_id = ?",
          JSON.stringify(renamed),
          task_id,
          compId
        ),
      ];
    }),
    // Before its account is linked to the other: an account has one entry here.
    sql("DELETE FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?", removeId, compId),
    ...(columns.length
      ? [
          sql(
            `UPDATE comp_pilot SET ${columns.map((column) => `${column} = ?`).join(", ")}
             WHERE comp_pilot_id = ? AND comp_id = ?`,
            ...columns.map(value),
            keepId,
            compId
          ),
        ]
      : []),
    ...(linkMoves
      ? [
          linkEntryStatement(db, remove.pilot_id!, {
            comp_pilot_id: keepId,
            comp_id: compId,
            registered_pilot_name: keep.registered_pilot_name,
            linked_to: null,
            basis,
          }),
        ]
      : []),
    ...log.map((entry) => auditStatement(db, user, compId, entry, now)),
  ];
}

/**
 * What a link rests on once it has moved (entry-links.ts). A merge never
 * confirms one: not confirmed there is not confirmed here. One that was
 * confirmed is the account's address on the entry where that is still so, and
 * otherwise the organiser's word, who has just said that the two entries are
 * one pilot. "Registered themselves" is not true of an entry they did not make.
 */
function movedBasis(keep: MergeEntry, remove: MergeEntry): LinkBasis | null {
  if (remove.link_basis === null) return null;
  const address = blank(keep.registered_pilot_email)
    ? remove.registered_pilot_email
    : keep.registered_pilot_email;
  return !!address && address.toLowerCase() === remove.linked_email?.toLowerCase()
    ? "email"
    : "organiser";
}

/** "a track with a penalty of 10 points, Landed", for the log. */
function describeRecord(record: TaskRecord, unit: "points" | "m"): string {
  const { track, manualFlight, status } = record;
  const parts: string[] = [];
  if (track) {
    const penalty = trackPenalty(track, unit);
    parts.push(
      (track.active ? "a track" : "a track that does not count") + (penalty ? ` with a ${penalty}` : "")
    );
  }
  if (manualFlight) parts.push("a manual flight");
  parts.push(status ? pilotStatusLabel(status.status_key) : "Present");
  return parts.join(", ");
}

/** "penalty of 10 points", or null. */
export function trackPenalty(track: MergeTrack, unit: "points" | "m"): string | null {
  return describePenalty({ points: track.penalty_points, percent: track.penalty_percent }, unit);
}

/** Where what was not chosen went, as the end of its line in the log. */
function afterwards(winner: TaskRecord, loser: TaskRecord, unit: "points" | "m"): string {
  const ends: string[] = [];
  if (loser.track && winner.track) {
    ends.push(`The track not chosen is kept as an earlier track for ${KEPT_DAYS} days`);
    const penalty = trackPenalty(loser.track, unit);
    if (penalty) {
      const reason = loser.track.penalty_reason?.trim();
      ends.push(`Its ${penalty}${reason ? ` (${reason})` : ""} did not move`);
    }
  } else if (loser.track) {
    ends.push("The track not chosen stays on file and does not count");
  }
  if (loser.manualFlight) ends.push("The manual flight not chosen no longer counts");
  return ends.map((e) => `. ${e}`).join("");
}
