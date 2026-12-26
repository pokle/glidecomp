import { Hono } from "hono";
import type { AuthedEnv } from "../env";
import { encodeId, decodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { allRows, readVisibleComp } from "../comp-visibility";
import {
  updateCompPilotSchema,
  createCompPilotSchema,
  bulkPilotsSchema,
  civlRankingLookupSchema,
  linkedAccountSchema,
  validated,
  MAX_PILOTS_PER_COMP,
} from "../validators";
import { notUnlinkedSql, type LinkBasis } from "@glidecomp/worker-kit/entry-links";
import { matchRoster, type RankedEntry } from "../civl-ranking-match";
import { resolvePilotId, type MatchedBy } from "../pilot-resolver";
import { audit, auditAll, describeChange, describePrivateChange } from "../audit";
import { mapWithConcurrency } from "../lib/concurrency";
import { bumpAndRevalidateScores, taskIdsForPilots } from "../score-store";
import { deleteWithTrackFiles, trackFilesOfPilots } from "../track-files";
import { TeamSpellings, rosterTeamNames } from "../team-name";
import { bindList, chunkForBinds } from "../lib/bind-chunks";

/** How many pilot-link lookups to run at once on a bulk roster import. */
const PILOT_RESOLVE_CONCURRENCY = 10;

/**
 * Each list we hold, mapped to its newest snapshot date.
 *
 * The importer writes a new month before deleting the old one (migration
 * 0025), so the table transiently holds two for a list. Every reader has to
 * drop the outgoing month, or a pilot's best rank could be one they no longer
 * hold — which is exactly the sort of number nobody could reproduce later.
 */
async function latestSnapshots(db: D1Database): Promise<Map<string, string>> {
  const rows = await db
    .prepare(
      `SELECT ranking_slug, MAX(ranking_date) AS ranking_date
         FROM pilot_ranking GROUP BY ranking_slug`
    )
    .all<{ ranking_slug: string; ranking_date: string }>();
  return new Map(rows.results.map((r) => [r.ranking_slug, r.ranking_date]));
}

/**
 * Ranked rows that could match this roster, from every list at once.
 *
 * Chunked because D1 allows at most 100 bound parameters per statement and a
 * full roster is 250 names plus 250 ids; the whole batch is still one round
 * trip. Rows outside a list's latest snapshot are dropped here, and a row
 * fetched twice (a pilot matched by BOTH their id and their name) is
 * de-duplicated on the table's own unique key — left in, it would read as two
 * ranked pilots and the matcher would refuse a perfectly good name.
 */
async function rankedCandidates(
  db: D1Database,
  opts: { names: string[]; ids: string[]; lists: Map<string, string> }
): Promise<RankedEntry[]> {
  const sql = (column: string, count: number) =>
    `SELECT ranking_slug, ranking_name, ranking_date, "rank", points, civl_id, pilot_name
     FROM pilot_ranking
     WHERE ${column} IN (${bindList(count)})`;
  const statements = [
    ...chunkForBinds(opts.ids).map((values) =>
      db.prepare(sql("civl_id", values.length)).bind(...values)
    ),
    ...chunkForBinds(opts.names).map((values) =>
      db.prepare(sql("pilot_name COLLATE NOCASE", values.length)).bind(...values)
    ),
  ];
  if (statements.length === 0) return [];

  const batched = await db.batch<RankedEntry>(statements);
  const seen = new Set<string>();
  const entries: RankedEntry[] = [];
  for (const row of batched.flatMap((r) => r.results)) {
    if (opts.lists.get(row.ranking_slug) !== row.ranking_date) continue;
    const key = `${row.ranking_slug}|${row.civl_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(row);
  }
  return entries;
}

const COMP_PILOT_COLUMNS = [
  "cp.comp_pilot_id",
  "cp.comp_id",
  "cp.pilot_id",
  "cp.link_basis",
  "cp.registered_pilot_name",
  "cp.registered_pilot_email",
  "cp.registered_pilot_civl_id",
  "cp.registered_pilot_safa_id",
  "cp.registered_pilot_ushpa_id",
  "cp.registered_pilot_bhpa_id",
  "cp.registered_pilot_dhv_id",
  "cp.registered_pilot_ffvl_id",
  "cp.registered_pilot_fai_id",
  "cp.registered_pilot_glider",
  "cp.pilot_class",
  "cp.team_name",
  "cp.driver_contact",
  "cp.wprs_points",
  "cp.civl_ranking_slug",
  "cp.civl_ranking_date",
  "cp.first_start_order",
] as const;

/**
 * How many tracks a roster row holds, as a column of the row's own SELECT.
 *
 * Removing a pilot deletes their tracks with them (the cascade, plus
 * deleteWithTrackFiles), so an editor that offers Remove needs this number to
 * say what Remove costs. Served by idx_task_track_by_pilot (migration 0020).
 */
const TRACK_COUNT_COLUMN =
  "(SELECT COUNT(*) FROM task_track tt WHERE tt.comp_pilot_id = cp.comp_pilot_id) AS track_count";

interface CompPilotRow {
  comp_pilot_id: number;
  comp_id: number;
  pilot_id: number | null;
  link_basis: LinkBasis | null;
  registered_pilot_name: string;
  registered_pilot_email: string | null;
  registered_pilot_civl_id: string | null;
  registered_pilot_safa_id: string | null;
  registered_pilot_ushpa_id: string | null;
  registered_pilot_bhpa_id: string | null;
  registered_pilot_dhv_id: string | null;
  registered_pilot_ffvl_id: string | null;
  registered_pilot_fai_id: string | null;
  registered_pilot_glider: string | null;
  pilot_class: string;
  team_name: string | null;
  driver_contact: string | null;
  wprs_points: number | null;
  civl_ranking_slug: string | null;
  civl_ranking_date: string | null;
  first_start_order: number | null;
  /** Present when the SELECT included TRACK_COUNT_COLUMN. */
  track_count?: number;
}

/** The linked account, as the SELECT's join reads it. */
type LinkedAccount = {
  linked_email?: string | null;
  linked_name?: string | null;
  linked_username?: string | null;
  /** Present when the SELECT included LINKED_ACCOUNT_COLUMNS. */
  address_unlinked?: number;
};

/**
 * The linked account's columns, for a SELECT that joins `pilot` and `"user"`
 * as `p` and `u`. The last says that the entry has nobody, and that an
 * organiser unlinked the account which has the address on it.
 */
const LINKED_ACCOUNT_COLUMNS = `u.email AS linked_email, u.name AS linked_name, u.username AS linked_username,
  (cp.pilot_id IS NULL AND EXISTS (
     SELECT 1 FROM comp_pilot_unlinked un
     JOIN pilot up ON up.pilot_id = un.pilot_id
     JOIN "user" uu ON uu.id = up.user_id
     WHERE un.comp_pilot_id = cp.comp_pilot_id
       AND uu.email = cp.registered_pilot_email COLLATE NOCASE)) AS address_unlinked`;

/** An account's address is shown only to an organiser who already has it: the
 * one they entered on the entry themselves. */
function knownEmail(row: CompPilotRow & LinkedAccount): string | null {
  const known =
    row.linked_email?.toLowerCase() === row.registered_pilot_email?.toLowerCase();
  return known ? (row.linked_email ?? null) : null;
}

function serializeCompPilot(alphabet: string, row: CompPilotRow & LinkedAccount) {
  const linked = row.pilot_id !== null;
  return {
    comp_pilot_id: encodeId(alphabet, row.comp_pilot_id),
    linked,
    /**
     * How sure it is that the account is this pilot's (worker-kit's
     * entry-links.ts): "confirmed", "self" (they registered themselves) or
     * "unconfirmed". With no link, null, or "unlinked" where the account that
     * has the address on the entry was unlinked, and `…/link` puts it back.
     */
    link_state: !linked
      ? row.address_unlinked
        ? ("unlinked" as const)
        : null
      : row.link_basis === null
        ? ("unconfirmed" as const)
        : row.link_basis === "self"
          ? ("self" as const)
          : ("confirmed" as const),
    /** Names the linked account to Confirm and Unlink, and nothing else. */
    linked_account: row.pilot_id === null ? null : encodeId(alphabet, row.pilot_id),
    linked_name: row.linked_name ?? null,
    linked_email: knownEmail(row),
    linked_username: row.linked_username ?? null,
    name: row.registered_pilot_name,
    email: row.registered_pilot_email,
    civl_id: row.registered_pilot_civl_id,
    safa_id: row.registered_pilot_safa_id,
    ushpa_id: row.registered_pilot_ushpa_id,
    bhpa_id: row.registered_pilot_bhpa_id,
    dhv_id: row.registered_pilot_dhv_id,
    ffvl_id: row.registered_pilot_ffvl_id,
    fai_id: row.registered_pilot_fai_id,
    glider: row.registered_pilot_glider,
    pilot_class: row.pilot_class,
    team_name: row.team_name,
    driver_contact: row.driver_contact,
    // The WPRS score the organiser is running this comp off, plus where it
    // came from. Both source fields are null when the number was typed in by
    // hand — that difference is what the roster renders as "set by organiser",
    // so it must survive the round trip.
    wprs_points: row.wprs_points,
    civl_ranking_slug: row.civl_ranking_slug,
    civl_ranking_date: row.civl_ranking_date,
    first_start_order: row.first_start_order,
    track_count: row.track_count ?? 0,
  };
}

/**
 * Public serialiser for the read-only pilot list. SEC-15: the admin-only
 * fields are PII (admin-entered email, Better Auth account email, and the
 * emergency-contact phone in `driver_contact`), or the organiser's business
 * (which links are confirmed). National-body IDs and
 * glider model are left in — they are intentionally public on every comp
 * results page and the public table column-renders `civl_id` / `safa_id`.
 *
 * Returns the same key set as `serializeCompPilot` so the frontend type
 * stays valid; redacted fields are emitted as `null`.
 */
function serializeCompPilotPublic(
  alphabet: string,
  row: CompPilotRow & LinkedAccount
) {
  const full = serializeCompPilot(alphabet, row);
  full.email = null;
  full.link_state = null;
  full.linked_account = null;
  full.linked_name = null;
  full.linked_email = null;
  full.linked_username = null;
  full.driver_contact = null;
  return full;
}

// The columns that both the INSERT and the UPDATE write. The two SQL
// templates below and the bound values (writeValues) are built from this
// list. The link is not among them: an INSERT names it as well, and an UPDATE
// leaves it to linkStatements().
const COMP_PILOT_WRITE_COLUMNS = [
  "registered_pilot_name",
  "registered_pilot_email",
  "registered_pilot_civl_id",
  "registered_pilot_safa_id",
  "registered_pilot_ushpa_id",
  "registered_pilot_bhpa_id",
  "registered_pilot_dhv_id",
  "registered_pilot_ffvl_id",
  "registered_pilot_fai_id",
  "registered_pilot_glider",
  "pilot_class",
  "team_name",
  "driver_contact",
  "wprs_points",
  "civl_ranking_slug",
  "civl_ranking_date",
  "first_start_order",
] as const;

interface WritableFields {
  registered_pilot_name: string;
  registered_pilot_email?: string | null;
  registered_pilot_civl_id?: string | null;
  registered_pilot_safa_id?: string | null;
  registered_pilot_ushpa_id?: string | null;
  registered_pilot_bhpa_id?: string | null;
  registered_pilot_dhv_id?: string | null;
  registered_pilot_ffvl_id?: string | null;
  registered_pilot_fai_id?: string | null;
  registered_pilot_glider?: string | null;
  pilot_class: string;
  team_name?: string | null;
  driver_contact?: string | null;
  wprs_points?: number | null;
  civl_ranking_slug?: string | null;
  civl_ranking_date?: string | null;
  first_start_order?: number | null;
}

const INSERT_COMP_PILOT_SQL = `INSERT INTO comp_pilot (
  comp_id, pilot_id, link_basis, ${COMP_PILOT_WRITE_COLUMNS.join(", ")}
) VALUES (?, ?, ?, ${COMP_PILOT_WRITE_COLUMNS.map(() => "?").join(", ")})`;

const UPDATE_COMP_PILOT_SQL = `UPDATE comp_pilot SET ${COMP_PILOT_WRITE_COLUMNS
  .map((c) => `${c} = ?`)
  .join(", ")} WHERE comp_pilot_id = ? AND comp_id = ?`;

/** The values to bind for COMP_PILOT_WRITE_COLUMNS, in the same order. A
 * column added to that list is bound here without further change. */
function writeValues(row: WritableFields): unknown[] {
  return COMP_PILOT_WRITE_COLUMNS.map((column) => row[column] ?? null);
}

function buildInsertValues(compId: number, link: Link, row: WritableFields): unknown[] {
  return [compId, link.pilot_id, link.link_basis, ...writeValues(row)];
}

/** The statement that stores an edited entry's fields, and not its link. */
function updateStatement(
  db: D1Database,
  compId: number,
  compPilotId: number,
  row: WritableFields
): D1PreparedStatement {
  return db.prepare(UPDATE_COMP_PILOT_SQL).bind(...writeValues(row), compPilotId, compId);
}

/** An entry whose link a save changes. */
interface LinkChange {
  compPilotId: number;
  before: Link;
  after: NextLink;
}

/**
 * The statements that change the links a save changes. Only those: an edit of
 * anything else leaves the link as it is NOW, which may not be as the save
 * read it. For the same reason a link that has changed since stays, and the
 * pilot who signed in or the organiser who unlinked meanwhile is not undone.
 *
 * In two parts, because an account holds one entry in a competition and a save
 * can swap two pilots' addresses: every entry lets go of its account
 * (`release`) before any takes one (`take`). A batch ends with `take`, whose
 * results `linksChanged()` reads.
 */
function linkStatements(
  db: D1Database,
  changes: LinkChange[]
): { release: D1PreparedStatement[]; take: D1PreparedStatement[] } {
  const release = changes.map(({ compPilotId, before }) =>
    db
      .prepare(
        `UPDATE comp_pilot SET pilot_id = NULL, link_basis = NULL
         WHERE comp_pilot_id = ? AND pilot_id IS ? AND link_basis IS ?`
      )
      .bind(compPilotId, before.pilot_id, before.link_basis)
  );
  const take = [
    // Entering an account's address is how an organiser links it again.
    ...changes.flatMap(({ compPilotId, after }) =>
      after.matched_by === "email"
        ? [
            db
              .prepare("DELETE FROM comp_pilot_unlinked WHERE comp_pilot_id = ? AND pilot_id = ?")
              .bind(compPilotId, after.pilot_id),
          ]
        : []
    ),
    ...changes.map(({ compPilotId, after }) =>
      db
        .prepare(
          `UPDATE comp_pilot AS cp SET pilot_id = ?1, link_basis = ?2
           WHERE cp.comp_pilot_id = ?3 AND cp.pilot_id IS NULL
             AND (?1 IS NULL OR ${notUnlinkedSql("?1")})`
        )
        .bind(after.pilot_id, after.link_basis, compPilotId)
    ),
  ];
  return { release, take };
}

/** The changes that happened, from the results of a batch that ended with
 * their `take`. */
const linksChanged = (changes: LinkChange[], results: D1Result[]): LinkChange[] =>
  changes.filter(
    (_, i) => results[results.length - changes.length + i].meta.changes > 0
  );

const sameLink = (a: Link, b: Link): boolean =>
  a.pilot_id === b.pilot_id && a.link_basis === b.link_basis;

/** How a change of link reads in the audit log. The log is public: it does
 * not say which account. */
function linkChangeSentence(name: string, { before, after }: LinkChange): string {
  if (after.pilot_id === null) return `Unlinked "${name}" from GlideComp account`;
  if (after.pilot_id !== before.pilot_id) {
    return `Linked "${name}" to existing GlideComp account${matchNote(after)}`;
  }
  return after.link_basis
    ? `Confirmed the GlideComp account linked to "${name}"${matchNote(after)}`
    : `The GlideComp account linked to "${name}" is no longer confirmed`;
}

async function fetchCompPilot(
  db: D1Database,
  compPilotId: number
): Promise<(CompPilotRow & LinkedAccount) | null> {
  return db
    .prepare(
      `SELECT ${COMP_PILOT_COLUMNS.join(", ")}, ${TRACK_COUNT_COLUMN}, ${LINKED_ACCOUNT_COLUMNS}
       FROM comp_pilot cp
       LEFT JOIN pilot p ON cp.pilot_id = p.pilot_id
       LEFT JOIN "user" u ON p.user_id = u.id
       WHERE cp.comp_pilot_id = ?`
    )
    .bind(compPilotId)
    .first<CompPilotRow & LinkedAccount>();
}

/**
 * The roster fields an account link can be resolved from. The name is not one
 * of them: the resolver never links on a name alone, so a name can neither
 * make a link nor undo one.
 */
const LINK_IDENTITY_FIELDS = [
  "registered_pilot_email",
  "registered_pilot_civl_id",
  "registered_pilot_safa_id",
  "registered_pilot_ushpa_id",
  "registered_pilot_bhpa_id",
  "registered_pilot_dhv_id",
  "registered_pilot_ffvl_id",
  "registered_pilot_fai_id",
] as const;

type LinkIdentity = Pick<WritableFields, "registered_pilot_name" | (typeof LINK_IDENTITY_FIELDS)[number]>;

function resolverFields(row: LinkIdentity) {
  return {
    name: row.registered_pilot_name,
    email: row.registered_pilot_email ?? null,
    civl_id: row.registered_pilot_civl_id ?? null,
    safa_id: row.registered_pilot_safa_id ?? null,
    ushpa_id: row.registered_pilot_ushpa_id ?? null,
    bhpa_id: row.registered_pilot_bhpa_id ?? null,
    dhv_id: row.registered_pilot_dhv_id ?? null,
    ffvl_id: row.registered_pilot_ffvl_id ?? null,
    fai_id: row.registered_pilot_fai_id ?? null,
  };
}

/** A row's link to an account, and what confirms it (entry-links.ts). */
interface Link {
  pilot_id: number | null;
  link_basis: LinkBasis | null;
}

/** A row's next link, and the field that made it when this save did. */
type NextLink = Link & { matched_by: MatchedBy };

/** The accounts an organiser has unlinked from the comp's entries. */
async function unlinkedAccounts(
  db: D1Database,
  compId: number
): Promise<(compPilotId: number, pilotId: number) => boolean> {
  const rows = await db
    .prepare(
      `SELECT un.comp_pilot_id, un.pilot_id FROM comp_pilot_unlinked un
       JOIN comp_pilot cp ON cp.comp_pilot_id = un.comp_pilot_id
       WHERE cp.comp_id = ?`
    )
    .bind(compId)
    .all<{ comp_pilot_id: number; pilot_id: number }>();
  const pairs = new Set(rows.results.map((r) => `${r.comp_pilot_id}:${r.pilot_id}`));
  return (compPilotId, pilotId) => pairs.has(`${compPilotId}:${pilotId}`);
}

/**
 * Which GlideComp account a roster row is linked to once it holds `next`, and
 * what confirms it.
 *
 * Shared by the single-pilot PATCH and the bulk save. A row can be linked in
 * four ways: the organiser's email or ID matched the account
 * (pilot-resolver.ts), the pilot chose the row themselves when uploading, the
 * pilot joined through open registration and the row was created already
 * linked (both roster-entry.ts), or an organiser confirmed the link. The last
 * three leave the organiser's identity columns untouched — a self-registered
 * row has no email at all — so the resolver cannot explain them, and re-running
 * it is not evidence against them. A save that re-ran it on every row would
 * unlink every self-registered pilot, and their next upload would ask them
 * which registration was theirs — about a row they had made themselves.
 *
 * An unlinked row whose identity is unchanged is not re-resolved either. An
 * account that turns up later finds its rows itself: entry-links.ts runs when
 * the pilot signs in, and pilot-linker.ts when they save their profile and
 * when they upload.
 *
 * So:
 *   - An edit that leaves the identity alone leaves the link alone.
 *   - An email that the organiser enters, and that is an account's, links the
 *     row to that account, whoever had it, and confirms the link: the
 *     organiser has said whose the entry is. (An organiser who then unlinks
 *     that account is taken at their word until they link it again.)
 *   - Nothing but an email they enter moves a row from an account that is
 *     confirmed. The address that was there already is not a new statement.
 *   - An ID that is an account's links a row that nobody has. It takes the row
 *     only from an account that the OLD identity put there, never from one
 *     that chose the row, and it never confirms.
 *   - An identity that matches nobody drops the link only if the old identity
 *     is what made it. That keeps "I typed the wrong email, and it linked to
 *     the wrong person" fixable, without letting an organiser adding a SAFA
 *     number undo a pilot's own claim.
 *
 * `before` is null for a row being created.
 */
async function nextPilotLink(
  db: D1Database,
  before: (LinkIdentity & Link & { comp_pilot_id: number }) | null,
  next: LinkIdentity,
  isUnlinked: (compPilotId: number, pilotId: number) => boolean
): Promise<NextLink> {
  // Blank and absent are the same fact: the column is empty either way. An
  // address in other capitals is the same address.
  const held = (row: LinkIdentity | null, field: (typeof LINK_IDENTITY_FIELDS)[number]) =>
    (field === "registered_pilot_email" ? row?.[field]?.toLowerCase() : row?.[field]) || null;
  const same = (field: (typeof LINK_IDENTITY_FIELDS)[number]) =>
    held(before, field) === held(next, field);
  const keep: NextLink = {
    pilot_id: before?.pilot_id ?? null,
    link_basis: before?.pilot_id == null ? null : before.link_basis,
    matched_by: null,
  };
  if (before && LINK_IDENTITY_FIELDS.every(same)) return keep;
  const emailEntered = !same("registered_pilot_email");
  if (keep.link_basis !== null && !emailEntered) return keep;

  const { pilot_id, matched_by } = await resolvePilotId(db, resolverFields(next));
  const byEmail = matched_by === "email";
  const refused =
    before !== null &&
    pilot_id !== null &&
    isUnlinked(before.comp_pilot_id, pilot_id) &&
    !(byEmail && emailEntered);

  if (pilot_id !== null && !refused) {
    if (byEmail) {
      // The account of a pilot who registered themselves, or whom an organiser
      // confirmed. Entering its address is an organiser's word too, and one
      // that stands when the address goes.
      const stands = pilot_id === keep.pilot_id && keep.link_basis !== null;
      return {
        pilot_id,
        link_basis: stands && keep.link_basis !== "email" ? "organiser" : "email",
        matched_by,
      };
    }
    if (keep.pilot_id === null) return { pilot_id, link_basis: null, matched_by };
  }

  if (before === null || keep.pilot_id === null) return NOBODY;
  if (keep.link_basis === "organiser" || keep.link_basis === "self") return keep;
  // The email that confirmed the link is no longer on the row, or an ID that
  // made it is not.
  const madeByOldIdentity =
    keep.link_basis === "email" ||
    (await resolvePilotId(db, resolverFields(before))).pilot_id === keep.pilot_id;
  if (!madeByOldIdentity) return keep;
  return pilot_id !== null && !refused ? { pilot_id, link_basis: null, matched_by } : NOBODY;
}

const NOBODY: NextLink = { pilot_id: null, link_basis: null, matched_by: null };

/** How a link made by a match reads in the audit log, after the words for it. */
function matchNote({ matched_by, link_basis }: NextLink): string {
  if (!matched_by) return "";
  const { noun } = MATCHED_FIELD[matched_by];
  return ` (matched by ${noun}${link_basis === null ? ", not confirmed" : ""})`;
}

/** What the resolver matched on, as the request field and the words for it. */
const MATCHED_FIELD: Record<
  NonNullable<MatchedBy>,
  { field: (typeof LINK_IDENTITY_FIELDS)[number]; noun: string }
> = {
  email: { field: "registered_pilot_email", noun: "email" },
  civl_id: { field: "registered_pilot_civl_id", noun: "CIVL ID" },
  safa_id: { field: "registered_pilot_safa_id", noun: "SAFA ID" },
  ushpa_id: { field: "registered_pilot_ushpa_id", noun: "USHPA ID" },
  bhpa_id: { field: "registered_pilot_bhpa_id", noun: "BHPA ID" },
  dhv_id: { field: "registered_pilot_dhv_id", noun: "DHV ID" },
  ffvl_id: { field: "registered_pilot_ffvl_id", noun: "FFVL ID" },
  fai_id: { field: "registered_pilot_fai_id", noun: "FAI ID" },
};

/**
 * The refusal for a row whose email or ID belongs to a pilot already on the
 * roster: who they are, and which field said so — so the form can put it
 * under that field ("Tushar Pokle is already registered with this email.")
 * instead of leaving the organiser to work out which of eight fields it means.
 *
 * Where the other entry does not carry that email or ID itself, its account
 * does, and it may be on the wrong pilot: the way on is to unlink it there.
 */
async function alreadyRegistered(
  db: D1Database,
  compId: number,
  link: NextLink,
  entered: LinkIdentity,
  exceptCompPilotId: number | null = null
): Promise<{ error: string; field?: string }> {
  const matched = link.matched_by ? MATCHED_FIELD[link.matched_by] : null;
  const row = await db
    .prepare(
      `SELECT registered_pilot_name, ${LINK_IDENTITY_FIELDS.join(", ")} FROM comp_pilot
        WHERE comp_id = ? AND pilot_id = ? AND comp_pilot_id IS NOT ?`
    )
    .bind(compId, link.pilot_id, exceptCompPilotId)
    .first<LinkIdentity>();
  const who = row?.registered_pilot_name ?? "This pilot";
  if (!matched) return { error: `${who} is already registered in this competition.` };
  const { field, noun } = matched;
  const onTheirEntry = row?.[field]?.toLowerCase() === entered[field]?.toLowerCase();
  return {
    error: onTheirEntry
      ? `${who} is already registered with this ${noun}.`
      : `The GlideComp account with this ${noun} is linked to ${who}. If ${who} is somebody else, ` +
        `unlink it on their page first.`,
    field,
  };
}

/** The entry changed hands after the organiser's page was loaded. */
const LINK_CHANGED =
  "This entry is linked to a different account now. Reload the page to see which.";

/**
 * The entry whose link an organiser confirms or drops, or the refusal. They
 * name the account they were looking at: the entry may have passed to the
 * pilot who signed in with the address on it since the page was loaded, and
 * neither press was about that account.
 */
async function linkedEntry(
  c: { env: AuthedEnv["Bindings"] },
  compId: number,
  compPilotId: number,
  linkedAccount: string
): Promise<{ pilotId: number; name: string } | { refusal: string; status: 404 | 409 }> {
  const row = await c.env.DB.prepare(
    "SELECT pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
  )
    .bind(compPilotId, compId)
    .first<{ pilot_id: number | null; registered_pilot_name: string }>();
  if (!row) return { refusal: "Pilot not found in this competition", status: 404 };
  if (row.pilot_id === null) {
    return { refusal: "This pilot is not linked to an account.", status: 409 };
  }
  if (row.pilot_id !== decodeId(c.env.SQIDS_ALPHABET, linkedAccount)) {
    return { refusal: LINK_CHANGED, status: 409 };
  }
  return { pilotId: row.pilot_id, name: row.registered_pilot_name };
}

export const pilotRoutes = new Hono<AuthedEnv>()
  // ── GET /api/comp/pilot ── Get current user's pilot profile
  // (literal path — must be registered before /api/comp/:comp_id/pilot)
  // ── GET /api/comp/:comp_id/pilot ── List registered pilots for a comp
  .get(
    "/api/comp/:comp_id/pilot",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // One D1 round trip: the gate, the caller's admin flag and the roster
      // in one batch.
      const read = await readVisibleComp(
        c,
        compId,
        "name",
        c.env.DB.prepare(
          `SELECT ${COMP_PILOT_COLUMNS.join(", ")}, ${TRACK_COUNT_COLUMN}, ${LINKED_ACCOUNT_COLUMNS}
           FROM comp_pilot cp
           LEFT JOIN pilot p ON cp.pilot_id = p.pilot_id
           LEFT JOIN "user" u ON p.user_id = u.id
           WHERE cp.comp_id = ?
           ORDER BY cp.registered_pilot_name COLLATE NOCASE ASC`
        ).bind(compId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const pilots = {
        results: allRows<CompPilotRow & LinkedAccount>(read.rows[0]),
      };

      // SEC-15: PII (admin-entered email, linked Better Auth email,
      // driver_contact phone) must only be returned to a comp admin — on a
      // hidden comp too, where a share-link visitor reads the same redacted
      // roster as the public does on a published one. Names/IDs/classes stay
      // visible; the PII fields go via `serializeCompPilotPublic`.
      const isAdmin = read.comp.is_admin;

      const serialize = isAdmin ? serializeCompPilot : serializeCompPilotPublic;
      return c.json({
        pilots: pilots.results.map((p) => serialize(alphabet, p)),
      });
    }
  )

  // ── POST /api/comp/:comp_id/pilot ── Admin: create a single pilot
  .post(
    "/api/comp/:comp_id/pilot",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", createCompPilotSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      // Validate pilot_class
      const comp = await c.env.DB.prepare(
        "SELECT pilot_classes FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ pilot_classes: string }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);

      const compClasses = JSON.parse(comp.pilot_classes) as string[];
      if (!compClasses.includes(body.pilot_class)) {
        return c.json(
          {
            error: `Invalid pilot class. Must be one of: ${compClasses.join(", ")}`,
          },
          400
        );
      }

      // Enforce 250 pilots per comp cap
      const countRow = await c.env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM comp_pilot WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ cnt: number }>();
      if (countRow && countRow.cnt >= MAX_PILOTS_PER_COMP) {
        return c.json(
          { error: `Maximum ${MAX_PILOTS_PER_COMP} pilots per competition` },
          400
        );
      }

      // Attempt to link to an existing pilot
      const link = await nextPilotLink(c.env.DB, null, body, () => false);

      // Guard against linking to a pilot already registered in this comp
      if (link.pilot_id !== null) {
        const dupe = await c.env.DB.prepare(
          "SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?"
        )
          .bind(compId, link.pilot_id)
          .first();
        if (dupe) {
          return c.json(
            await alreadyRegistered(c.env.DB, compId, link, body),
            409
          );
        }
      }

      // A team goes in under the spelling the roster already uses for it.
      const team_name = new TeamSpellings(await rosterTeamNames(c.env.DB, compId)).spell(
        body.team_name
      );
      const insertValues = buildInsertValues(compId, link, { ...body, team_name });
      const res = await c.env.DB.prepare(INSERT_COMP_PILOT_SQL)
        .bind(...insertValues)
        .run();

      const newCompPilotId = res.meta.last_row_id;

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "pilot",
        subject_id: newCompPilotId,
        subject_name: body.registered_pilot_name,
        description: link.pilot_id
          ? `Registered pilot "${body.registered_pilot_name}" (class: ${body.pilot_class}, linked to existing account)${matchNote(link)}`
          : `Registered pilot "${body.registered_pilot_name}" (class: ${body.pilot_class})`,
      });

      const row = await fetchCompPilot(c.env.DB, newCompPilotId);
      return c.json(serializeCompPilot(alphabet, row!), 201);
    }
  )

  // ── POST /api/comp/:comp_id/pilot/bulk ── Admin: bulk upsert pilots
  .post(
    "/api/comp/:comp_id/pilot/bulk",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", bulkPilotsSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const { pilots, remove } = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      const comp = await c.env.DB.prepare(
        "SELECT pilot_classes FROM comp WHERE comp_id = ?"
      )
        .bind(compId)
        .first<{ pilot_classes: string }>();
      if (!comp) return c.json({ error: "Competition not found" }, 404);
      const compClasses = JSON.parse(comp.pilot_classes) as string[];

      // The rows the caller asked to remove, decoded once. Undefined is the
      // older whole-roster contract (see bulkPilotsSchema).
      let removeIds: Set<number> | undefined;
      if (remove !== undefined) {
        removeIds = new Set();
        for (const sqid of remove) {
          const id = decodeId(alphabet, sqid);
          if (id === null) {
            return c.json({ error: `Invalid comp_pilot_id in remove: ${sqid}` }, 400);
          }
          removeIds.add(id);
        }
      }

      // Decode every row's id ONCE, up front, into a plan that says what each
      // row IS. Everything downstream — the delete set, the score-affected
      // set, the statements, the audit — reads the plan rather than decoding
      // the same sqid again behind another `!`, which is how the handler used
      // to do it six times per row.
      type PlannedRow =
        | { kind: "update"; index: number; id: number; row: (typeof pilots)[number] }
        | { kind: "insert"; index: number; row: (typeof pilots)[number] };

      const errors: { index: number; error: string }[] = [];
      const planned: PlannedRow[] = [];
      const idsSeen = new Set<number>();

      // Validate every row up front. Return all errors at once so the admin
      // can fix them in one pass.
      for (const [index, row] of pilots.entries()) {
        if (!compClasses.includes(row.pilot_class)) {
          errors.push({
            index,
            error: `Invalid pilot class "${row.pilot_class}". Must be one of: ${compClasses.join(", ")}`,
          });
          continue;
        }
        if (!row.comp_pilot_id) {
          planned.push({ kind: "insert", index, row });
          continue;
        }
        const id = decodeId(alphabet, row.comp_pilot_id);
        if (id === null) {
          errors.push({ index, error: "Invalid comp_pilot_id" });
          continue;
        }
        if (idsSeen.has(id)) {
          errors.push({ index, error: "Duplicate comp_pilot_id in payload" });
          continue;
        }
        if (removeIds?.has(id)) {
          errors.push({ index, error: "The same pilot is both updated and removed" });
          continue;
        }
        idsSeen.add(id);
        planned.push({ kind: "update", index, id, row });
      }

      if (errors.length > 0) {
        return c.json({ errors }, 400);
      }

      // Load current state: existing comp_pilot rows for this comp.
      const existingRows = await c.env.DB.prepare(
        `SELECT ${COMP_PILOT_COLUMNS.join(", ")}
         FROM comp_pilot cp
         WHERE cp.comp_id = ?`
      )
        .bind(compId)
        .all<CompPilotRow>();

      const existingById = new Map<number, CompPilotRow>(
        existingRows.results.map((row) => [row.comp_pilot_id, row])
      );

      for (const p of planned) {
        if (p.kind === "update" && !existingById.has(p.id)) {
          errors.push({
            index: p.index,
            error: "comp_pilot_id does not exist in this competition",
          });
        }
      }
      if (errors.length > 0) {
        return c.json({ errors }, 400);
      }

      const updatedIds = new Set(
        planned.flatMap((p) => (p.kind === "update" ? [p.id] : []))
      );
      // Who goes. With a `remove` list, exactly the rows it names — and only
      // those still here: a pilot another organiser already removed is gone,
      // which is what was asked. Without one, the older contract: every row
      // the payload does not mention.
      //
      // The older contract is the reason `remove` exists. It deletes rows the
      // caller never saw — a pilot who joined through open registration while
      // an organiser had the editor open was deleted by that organiser's next
      // save, and their tracks with them.
      const toDelete = removeIds
        ? [...removeIds].filter((id) => existingById.has(id))
        : [...existingById.keys()].filter((id) => !updatedIds.has(id));
      const deleting = new Set(toDelete);

      // Teams go in under the spelling the roster already uses — the roster
      // as this save leaves it, so the rows it rewrites can rename a team
      // (an import that corrects "alpha" to "Alpha" for all five members),
      // and two new rows spelling one new team two ways become one team.
      const spellings = new TeamSpellings(
        existingRows.results
          .filter((r) => !updatedIds.has(r.comp_pilot_id) && !deleting.has(r.comp_pilot_id))
          .map((r) => r.team_name)
      );
      for (const p of planned) {
        if (p.row.team_name !== undefined) {
          p.row = { ...p.row, team_name: spellings.spell(p.row.team_name) };
        }
      }

      // Resolve linking for each row that needs one. Each resolution is an
      // independent D1 read, so they overlap rather than queueing: a 250-row
      // roster paste used to be 250 strictly serialized round trips.
      const isUnlinked = await unlinkedAccounts(c.env.DB, compId);
      const links = await mapWithConcurrency(
        planned,
        PILOT_RESOLVE_CONCURRENCY,
        async (p) =>
          nextPilotLink(
            c.env.DB,
            p.kind === "update" ? existingById.get(p.id)! : null,
            p.row,
            isUnlinked
          )
      );

      // Enforce the partial unique index: no two rows may end up linked to
      // the same pilot. That includes the rows this save leaves alone, which
      // only exist under a `remove` list — the older contract deletes them.
      const untouchedByPilot = new Map<number, string>(); // pilot_id → name
      for (const row of existingById.values()) {
        if (row.pilot_id === null) continue;
        if (updatedIds.has(row.comp_pilot_id) || deleting.has(row.comp_pilot_id)) continue;
        untouchedByPilot.set(row.pilot_id, row.registered_pilot_name);
      }
      const linkedSeen = new Map<number, number>(); // pilot_id → row index
      for (const [i, { pilot_id: pilotId }] of links.entries()) {
        if (pilotId === null) continue;
        const untouched = untouchedByPilot.get(pilotId);
        if (untouched !== undefined) {
          errors.push({
            index: planned[i].index,
            error: `Resolved to the same pilot as "${untouched}", who is already registered`,
          });
          continue;
        }
        const first = linkedSeen.get(pilotId);
        if (first !== undefined) {
          errors.push({
            index: planned[i].index,
            error: `Two rows resolved to the same pilot (also row ${first})`,
          });
        } else {
          linkedSeen.set(pilotId, planned[i].index);
        }
      }
      if (errors.length > 0) {
        return c.json({ errors }, 400);
      }

      // Enforce cap on post-write size
      const inserts = planned.filter((p) => p.kind === "insert").length;
      const finalSize = existingById.size - toDelete.length + inserts;
      if (finalSize > MAX_PILOTS_PER_COMP) {
        return c.json(
          { error: `Maximum ${MAX_PILOTS_PER_COMP} pilots per competition` },
          400
        );
      }

      // Scores embed each pilot's name and class, and deleting a pilot
      // cascade-deletes their tracks — resolve which tasks that touches
      // BEFORE the batch runs (the cascade removes the task_track rows this
      // looks at), then mark them stale after it commits. A new pilot has no
      // tracks yet, so only updates that move a name or class count.
      const scoreAffectedTaskIds = await taskIdsForPilots(c.env.DB, [
        ...toDelete,
        ...planned.flatMap((p) => {
          if (p.kind !== "update") return [];
          const old = existingById.get(p.id)!;
          return old.registered_pilot_name !== p.row.registered_pilot_name ||
            old.pilot_class !== p.row.pilot_class
            ? [p.id]
            : [];
        }),
      ]);

      const linkChanges = planned.flatMap((p, i): LinkChange[] => {
        if (p.kind === "insert") return [];
        const { pilot_id, link_basis } = existingById.get(p.id)!;
        const before = { pilot_id, link_basis: pilot_id === null ? null : link_basis };
        return sameLink(before, links[i])
          ? []
          : [{ compPilotId: p.id, before, after: links[i] }];
      });

      const linking = linkStatements(c.env.DB, linkChanges);

      // Build the batch. All statements execute atomically in D1.batch().
      const statements: D1PreparedStatement[] = [
        ...toDelete.map((id) =>
          c.env.DB.prepare(
            "DELETE FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
          ).bind(id, compId)
        ),
        ...planned.flatMap((p) =>
          p.kind === "update" ? [updateStatement(c.env.DB, compId, p.id, p.row)] : []
        ),
        ...linking.release,
        ...planned.flatMap((p, i) =>
          p.kind === "insert"
            ? [
                c.env.DB.prepare(INSERT_COMP_PILOT_SQL).bind(
                  ...buildInsertValues(compId, links[i], p.row)
                ),
              ]
            : []
        ),
        ...linking.take,
      ];

      // The removed pilots' track files, named before the cascade drops the
      // rows that point at them.
      const results = await deleteWithTrackFiles(
        c.env.DB,
        c.env.R2,
        trackFilesOfPilots(c.env.DB, toDelete),
        statements
      );
      const relinked = linksChanged(linkChanges, results);

      await bumpAndRevalidateScores(c, scoreAffectedTaskIds);

      // Audit: one per change up to 5 total, otherwise a single rollup. A
      // change of link is a line of its own, as it is from the pilot's page.
      const updates = planned.length - inserts;
      const totalChanges = planned.length + toDelete.length;
      if (totalChanges > 0) {
        await auditAll(
          c.env.DB,
          c.var.user,
          compId,
          totalChanges <= 5
            ? [
                ...planned.map((p) => ({
                  subject_type: "pilot" as const,
                  subject_id: p.kind === "update" ? p.id : null,
                  subject_name: p.row.registered_pilot_name,
                  description:
                    p.kind === "update"
                      ? `Updated pilot "${p.row.registered_pilot_name}"`
                      : `Registered pilot "${p.row.registered_pilot_name}" (class: ${p.row.pilot_class})`,
                })),
                ...toDelete.map((id) => ({
                  subject_type: "pilot" as const,
                  subject_id: id,
                  subject_name: existingById.get(id)!.registered_pilot_name,
                  description: `Removed pilot "${existingById.get(id)!.registered_pilot_name}"`,
                })),
                ...relinked.map((change) => {
                  const name = planned.find(
                    (p) => p.kind === "update" && p.id === change.compPilotId
                  )!.row.registered_pilot_name;
                  return {
                    subject_type: "pilot" as const,
                    subject_id: change.compPilotId,
                    subject_name: name,
                    description: linkChangeSentence(name, change),
                  };
                }),
              ]
            : [
                {
                  subject_type: "pilot" as const,
                  subject_id: null,
                  subject_name: null,
                  description: `Bulk pilot update: ${[
                    inserts > 0 ? `${inserts} added` : null,
                    updates > 0 ? `${updates} updated` : null,
                    toDelete.length > 0 ? `${toDelete.length} removed` : null,
                    relinked.length > 0
                      ? `${relinked.length} GlideComp account link${relinked.length === 1 ? "" : "s"} changed`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}`,
                },
              ]
        );
      }

      // Return the new state of all pilots in the comp.
      const after = await c.env.DB.prepare(
        `SELECT ${COMP_PILOT_COLUMNS.join(", ")}, ${TRACK_COUNT_COLUMN}, ${LINKED_ACCOUNT_COLUMNS}
         FROM comp_pilot cp
         LEFT JOIN pilot p ON cp.pilot_id = p.pilot_id
         LEFT JOIN "user" u ON p.user_id = u.id
         WHERE cp.comp_id = ?
         ORDER BY cp.registered_pilot_name COLLATE NOCASE ASC`
      )
        .bind(compId)
        .all<CompPilotRow & LinkedAccount>();

      return c.json({
        pilots: after.results.map((p) => serializeCompPilot(alphabet, p)),
        deleted: toDelete.length,
        total: after.results.length,
      });
    }
  )

  // ── GET /api/comp/:comp_id/pilot/civl-rankings ── Admin: the "Fill from
  // CIVL" page's whole plan in one request, over the roster as stored.
  //
  // The fill puts CIVL IDs against names, then scores against IDs — and the
  // scores are matched by ID only, so the rows that just gained an ID have to
  // be asked about BY it. The page used to make that two POSTs in series,
  // each sending names this worker already holds. Here both passes run on
  // the stored roster: `first` is what the lists say about it as it is,
  // `second` what they say once every name-only match has lent its ID (the
  // same rule as the page's fillCivlIds: only a `name` match, only into an
  // empty ID). Indices are into `comp_pilot_ids`. Nothing is written; the
  // page's Fill does that through the roster save, which audits and bumps.
  .get(
    "/api/comp/:comp_id/pilot/civl-rankings",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const alphabet = c.env.SQIDS_ALPHABET;
      const [stored, lists] = await Promise.all([
        c.env.DB.prepare(
          `SELECT comp_pilot_id, registered_pilot_name AS name,
                  registered_pilot_civl_id AS civl_id
           FROM comp_pilot WHERE comp_id = ? ORDER BY comp_pilot_id`
        )
          .bind(compId)
          .all<{ comp_pilot_id: number; name: string; civl_id: string | null }>(),
        latestSnapshots(c.env.DB),
      ]);
      const roster = stored.results;
      const none = { matches: {}, matched_count: 0, rankable_count: 0 };
      const comp_pilot_ids = roster.map((p) => encodeId(alphabet, p.comp_pilot_id));
      c.header("Cache-Control", "private, no-store");
      if (roster.length === 0 || lists.size === 0) {
        return c.json({ comp_pilot_ids, first: none, second: none });
      }

      const names = [...new Set(roster.map((p) => p.name.trim()).filter(Boolean))];
      const ownIds = roster.flatMap((p) => (p.civl_id?.trim() ? [p.civl_id.trim()] : []));
      const first = matchRoster(
        roster,
        await rankedCandidates(c.env.DB, { names, ids: [...new Set(ownIds)], lists })
      );

      const withIds = roster.map((p, i) => {
        const match = first.matches[i];
        return !p.civl_id?.trim() && match?.matched_by === "name"
          ? { ...p, civl_id: match.civl_id }
          : p;
      });
      const lentIds = withIds.flatMap((p) => (p.civl_id?.trim() ? [p.civl_id.trim()] : []));
      const second = matchRoster(
        withIds,
        await rankedCandidates(c.env.DB, { names, ids: [...new Set(lentIds)], lists })
      );

      return c.json({ comp_pilot_ids, first, second });
    }
  )

  // ── POST /api/comp/:comp_id/pilot/civl-rankings ── Admin: what the CIVL
  // world ranking lists say about this roster.
  //
  // A read that takes a body, because what it reads about is the roster
  // sitting UNSAVED in the editor's grid: an organiser types names and ids,
  // then asks what the rankings make of them. Answering from the stored roster
  // instead would answer about a state they are in the middle of leaving.
  //
  // Every list we hold is returned, matched or not, so the picker can show
  // "0 of 24" for the wrong discipline rather than hiding it.
  .post(
    "/api/comp/:comp_id/pilot/civl-rankings",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", civlRankingLookupSchema),
    async (c) => {
      const roster = c.req.valid("json").pilots;
      if (roster.length === 0) {
        return c.json({ matches: {}, matched_count: 0, rankable_count: 0 });
      }

      // The catalogue first: one row per list, at its latest snapshot. The
      // table transiently holds two months for a list (the importer writes the
      // new one before deleting the old — migration 0025), so "latest" is a
      // MAX, not an assumption. It is also how the outgoing month's rows are
      // kept out of a pilot's best rank.
      const lists = await latestSnapshots(c.env.DB);
      if (lists.size === 0) {
        return c.json({ matches: {}, matched_count: 0, rankable_count: 0 });
      }

      const entries = await rankedCandidates(c.env.DB, {
        names: [...new Set(roster.map((p) => p.name.trim()).filter(Boolean))],
        ids: [...new Set(roster.flatMap((p) => (p.civl_id ? [p.civl_id.trim()] : [])))],
        lists,
      });

      // Each match carries its own list, which is what the roster stores and
      // shows per row. No roster-wide list summary: the editor stopped naming
      // lists when it stopped asking anyone to choose one.
      return c.json(matchRoster(roster, entries));
    }
  )

  // ── PATCH /api/comp/:comp_id/pilot/:comp_pilot_id ── Admin: sparse update
  .patch(
    "/api/comp/:comp_id/pilot/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", updateCompPilotSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const body = c.req.valid("json");
      const alphabet = c.env.SQIDS_ALPHABET;

      const existing = await c.env.DB.prepare(
        `SELECT * FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?`
      )
        .bind(compPilotId, compId)
        .first<CompPilotRow>();

      if (!existing) {
        return c.json({ error: "Pilot not found in this competition" }, 404);
      }

      if (body.pilot_class !== undefined) {
        const comp = await c.env.DB.prepare(
          "SELECT pilot_classes FROM comp WHERE comp_id = ?"
        )
          .bind(compId)
          .first<{ pilot_classes: string }>();
        const compClasses = JSON.parse(comp!.pilot_classes) as string[];
        if (!compClasses.includes(body.pilot_class)) {
          return c.json(
            {
              error: `Invalid pilot class. Must be one of: ${compClasses.join(", ")}`,
            },
            400
          );
        }
      }

      // The stored row with the body laid over it. A field the body names
      // wins, null included — null is how a field is cleared. Only a field
      // the body leaves out keeps its stored value. (This was
      // `body.x ?? existing.x`, which read null as "leave it alone", so no
      // field could ever be cleared: a driver's number, once typed, stayed.)
      const overlay = <T,>(sent: T | undefined, stored: T): T =>
        sent !== undefined ? sent : stored;
      // A team goes in under the spelling the REST of the roster uses for it
      // — this pilot's own row left out, so a team of one can still have its
      // capitals corrected.
      const teamName =
        body.team_name === undefined
          ? existing.team_name
          : new TeamSpellings(await rosterTeamNames(c.env.DB, compId, [compPilotId])).spell(
              body.team_name
            );
      const merged = {
        registered_pilot_name: overlay(body.registered_pilot_name, existing.registered_pilot_name),
        registered_pilot_email: overlay(body.registered_pilot_email, existing.registered_pilot_email),
        registered_pilot_civl_id: overlay(body.registered_pilot_civl_id, existing.registered_pilot_civl_id),
        registered_pilot_safa_id: overlay(body.registered_pilot_safa_id, existing.registered_pilot_safa_id),
        registered_pilot_ushpa_id: overlay(body.registered_pilot_ushpa_id, existing.registered_pilot_ushpa_id),
        registered_pilot_bhpa_id: overlay(body.registered_pilot_bhpa_id, existing.registered_pilot_bhpa_id),
        registered_pilot_dhv_id: overlay(body.registered_pilot_dhv_id, existing.registered_pilot_dhv_id),
        registered_pilot_ffvl_id: overlay(body.registered_pilot_ffvl_id, existing.registered_pilot_ffvl_id),
        registered_pilot_fai_id: overlay(body.registered_pilot_fai_id, existing.registered_pilot_fai_id),
        registered_pilot_glider: overlay(body.registered_pilot_glider, existing.registered_pilot_glider),
        pilot_class: overlay(body.pilot_class, existing.pilot_class),
        team_name: teamName,
        driver_contact: overlay(body.driver_contact, existing.driver_contact),
        wprs_points: overlay(body.wprs_points, existing.wprs_points),
        // The source travels with the number: a PATCH that moves the score
        // without naming a list is a hand override, and leaving the old list
        // and month attached would date-stamp a value CIVL never published.
        civl_ranking_slug:
          body.wprs_points !== undefined
            ? (body.civl_ranking_slug ?? null)
            : overlay(body.civl_ranking_slug, existing.civl_ranking_slug),
        civl_ranking_date:
          body.wprs_points !== undefined
            ? (body.civl_ranking_date ?? null)
            : overlay(body.civl_ranking_date, existing.civl_ranking_date),
        first_start_order: overlay(body.first_start_order, existing.first_start_order),
      };

      // See nextPilotLink: an edit that leaves the identity alone leaves the
      // link alone, and a pilot's own claim survives an identity that
      // matches nobody.
      const link = await nextPilotLink(
        c.env.DB,
        existing,
        merged,
        await unlinkedAccounts(c.env.DB, compId)
      );
      const newPilotId = link.pilot_id;
      if (newPilotId !== null && newPilotId !== existing.pilot_id) {
        const dupe = await c.env.DB.prepare(
          "SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ? AND comp_pilot_id != ?"
        )
          .bind(compId, newPilotId, compPilotId)
          .first();
        if (dupe) {
          return c.json(
            await alreadyRegistered(c.env.DB, compId, link, merged, compPilotId),
            409
          );
        }
      }

      const before: Link = {
        pilot_id: existing.pilot_id,
        link_basis: existing.pilot_id === null ? null : existing.link_basis,
      };
      const linkChanges = sameLink(before, link) ? [] : [{ compPilotId, before, after: link }];
      const linking = linkStatements(c.env.DB, linkChanges);
      const relinked = linksChanged(
        linkChanges,
        await c.env.DB.batch([
          updateStatement(c.env.DB, compId, compPilotId, merged),
          ...linking.release,
          ...linking.take,
        ])
      );

      // Scores embed the pilot's name and are grouped by class — a change to
      // either marks every task holding one of their tracks stale.
      if (
        merged.registered_pilot_name !== existing.registered_pilot_name ||
        merged.pilot_class !== existing.pilot_class
      ) {
        await bumpAndRevalidateScores(
          c,
          await taskIdsForPilots(c.env.DB, [compPilotId])
        );
      }

      // Audit per changed field
      const auditFields: Array<[keyof typeof merged, string]> = [
        ["registered_pilot_name", "name"],
        ["registered_pilot_email", "email"],
        ["registered_pilot_civl_id", "CIVL ID"],
        ["registered_pilot_safa_id", "SAFA ID"],
        ["registered_pilot_ushpa_id", "USHPA ID"],
        ["registered_pilot_bhpa_id", "BHPA ID"],
        ["registered_pilot_dhv_id", "DHV ID"],
        ["registered_pilot_ffvl_id", "FFVL ID"],
        ["registered_pilot_fai_id", "FAI ID"],
        ["registered_pilot_glider", "glider"],
        ["pilot_class", "class"],
        ["team_name", "team"],
        ["driver_contact", "driver"],
        ["wprs_points", "WPRS points"],
        ["civl_ranking_slug", "CIVL ranking list"],
        ["civl_ranking_date", "CIVL ranking date"],
        ["first_start_order", "first-start order"],
      ];
      // The two fields the public roster withholds (SEC-15). The audit log is
      // public on every non-test comp, so for these it says that the field
      // changed and never what it held.
      const privateFields = new Set<keyof typeof merged>([
        "registered_pilot_email",
        "driver_contact",
      ]);
      const subjectName = merged.registered_pilot_name;
      for (const [key, label] of auditFields) {
        if (body[key as keyof typeof body] === undefined) continue;
        const oldVal = existing[key as keyof CompPilotRow];
        const newVal = merged[key];
        if (oldVal === newVal) continue;
        const change = privateFields.has(key)
          ? describePrivateChange(label, oldVal, newVal)
          : describeChange(label, oldVal, newVal);
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: subjectName,
          description: `${subjectName}: ${change}`,
        });
      }
      for (const change of relinked) {
        await audit(c.env.DB, c.var.user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: subjectName,
          description: linkChangeSentence(subjectName, change),
        });
      }

      const row = await fetchCompPilot(c.env.DB, compPilotId);
      return c.json(serializeCompPilot(alphabet, row!));
    }
  )

  // ── POST /api/comp/:comp_id/pilot/:comp_pilot_id/confirm-link ── Admin:
  // this account is this pilot's
  //
  // For a link made from an ID, or chosen by the pilot, which says nothing by
  // itself about whose account it is (entry-links.ts). Until somebody who
  // knows the pilot confirms it, the account cannot change what others entered
  // for them, and notices about their tracks go to the address on the entry.
  //
  // Not a scoring input: nothing to bump.
  .post(
    "/api/comp/:comp_id/pilot/:comp_pilot_id/confirm-link",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", linkedAccountSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const entry = await linkedEntry(c, compId, compPilotId, c.req.valid("json").linked_account);
      if ("refusal" in entry) return c.json({ error: entry.refusal }, entry.status);

      const res = await c.env.DB.prepare(
        `UPDATE comp_pilot SET link_basis = 'organiser'
         WHERE comp_pilot_id = ? AND comp_id = ? AND pilot_id = ?`
      )
        .bind(compPilotId, compId, entry.pilotId)
        .run();
      if (!res.meta.changes) return c.json({ error: LINK_CHANGED }, 409);
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: entry.name,
        description: `Confirmed the GlideComp account linked to "${entry.name}"`,
      });

      const row = await fetchCompPilot(c.env.DB, compPilotId);
      return c.json(serializeCompPilot(c.env.SQIDS_ALPHABET, row!));
    }
  )

  // ── POST /api/comp/:comp_id/pilot/:comp_pilot_id/unlink ── Admin: drop the account link
  //
  // The one way to undo a link the identity columns cannot explain. A pilot
  // who CLAIMED an entry while uploading (roster-entry.ts) is linked with the
  // organiser's email and IDs untouched, and nextPilotLink deliberately never
  // drops such a link on an edit. Big K 2026: an organiser filing for a pilot
  // answered "Which of these is you?" with that pilot's entry, and from then
  // on every "Myself" upload of theirs went to the pilot.
  //
  // Only the link goes. The entry, its tracks and its scores stay; pilot_id
  // is not a scoring input, so there is nothing to bump. The account does not
  // link to this entry again, by its email, by an ID or by choosing it, until
  // an organiser enters its address here, or links it below
  // (`comp_pilot_unlinked`).
  .post(
    "/api/comp/:comp_id/pilot/:comp_pilot_id/unlink",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", linkedAccountSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const entry = await linkedEntry(c, compId, compPilotId, c.req.valid("json").linked_account);
      if ("refusal" in entry) return c.json({ error: entry.refusal }, entry.status);

      const [, unlinked] = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO comp_pilot_unlinked (comp_pilot_id, pilot_id)
           SELECT comp_pilot_id, pilot_id FROM comp_pilot
           WHERE comp_pilot_id = ? AND comp_id = ? AND pilot_id = ?`
        ).bind(compPilotId, compId, entry.pilotId),
        c.env.DB.prepare(
          `UPDATE comp_pilot SET pilot_id = NULL, link_basis = NULL
           WHERE comp_pilot_id = ? AND comp_id = ? AND pilot_id = ?`
        ).bind(compPilotId, compId, entry.pilotId),
      ]);
      if (!unlinked.meta.changes) return c.json({ error: LINK_CHANGED }, 409);
      // The same line as an unlink by an identity edit, so both read alike.
      // The account is not named: the audit log is public.
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: entry.name,
        description: `Unlinked "${entry.name}" from GlideComp account`,
      });

      const row = await fetchCompPilot(c.env.DB, compPilotId);
      return c.json(serializeCompPilot(c.env.SQIDS_ALPHABET, row!));
    }
  )

  // ── POST /api/comp/:comp_id/pilot/:comp_pilot_id/link ── Admin: put the
  // link back
  //
  // Unlink pressed by mistake, or an answer that has changed. The account is
  // the one that has the address already on the entry (`link_state` is
  // "unlinked"): with the address there, there is nothing to enter again.
  .post(
    "/api/comp/:comp_id/pilot/:comp_pilot_id/link",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const entry = await c.env.DB.prepare(
        `SELECT pilot_id, registered_pilot_name, registered_pilot_email
         FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?`
      )
        .bind(compPilotId, compId)
        .first<LinkIdentity & { pilot_id: number | null }>();
      if (!entry) return c.json({ error: "Pilot not found in this competition" }, 404);
      if (entry.pilot_id !== null) return c.json({ error: LINK_CHANGED }, 409);

      const { pilot_id } = await resolvePilotId(c.env.DB, {
        email: entry.registered_pilot_email ?? null,
      });
      if (pilot_id === null) {
        return c.json({ error: "No GlideComp account has the email address on this entry." }, 409);
      }
      const after: NextLink = { pilot_id, link_basis: "email", matched_by: "email" };
      const dupe = await c.env.DB.prepare(
        "SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?"
      )
        .bind(compId, pilot_id)
        .first();
      if (dupe) return c.json(await alreadyRegistered(c.env.DB, compId, after, entry), 409);

      const change: LinkChange = {
        compPilotId,
        before: { pilot_id: null, link_basis: null },
        after,
      };
      const results = await c.env.DB.batch(linkStatements(c.env.DB, [change]).take);
      if (linksChanged([change], results).length === 0) {
        return c.json({ error: LINK_CHANGED }, 409);
      }
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: entry.registered_pilot_name,
        description: linkChangeSentence(entry.registered_pilot_name, change),
      });

      const row = await fetchCompPilot(c.env.DB, compPilotId);
      return c.json(serializeCompPilot(c.env.SQIDS_ALPHABET, row!));
    }
  )

  // ── DELETE /api/comp/:comp_id/pilot/:comp_pilot_id ── Admin: delete
  .delete(
    "/api/comp/:comp_id/pilot/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;

      const existing = await c.env.DB.prepare(
        "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
      )
        .bind(compPilotId, compId)
        .first<{ comp_pilot_id: number; registered_pilot_name: string }>();

      if (!existing) {
        return c.json({ error: "Pilot not found in this competition" }, 404);
      }

      // Resolve which tasks lose a track before the cascade removes the
      // task_track rows this looks at.
      const affectedTaskIds = await taskIdsForPilots(c.env.DB, [compPilotId]);

      // Cascade deletes task_track rows for this comp_pilot.
      await deleteWithTrackFiles(c.env.DB, c.env.R2, trackFilesOfPilots(c.env.DB, [compPilotId]), [
        c.env.DB.prepare("DELETE FROM comp_pilot WHERE comp_pilot_id = ?").bind(compPilotId),
      ]);

      await bumpAndRevalidateScores(c, affectedTaskIds);
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "pilot",
        subject_id: compPilotId,
        subject_name: existing.registered_pilot_name,
        description: `Removed pilot "${existing.registered_pilot_name}"`,
      });

      return c.json({ success: true });
    }
  );
