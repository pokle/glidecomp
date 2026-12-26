/**
 * Reverse direction of `resolvePilotId`: given an existing `pilot` row, find
 * the `comp_pilot` entries an organiser made for the same person, and link
 * them to the account by setting their `pilot_id`.
 *
 * This is how a user who signed up AFTER an organiser registered them from a
 * spreadsheet gets their own entry.
 *
 * Asked in two places (see docs/competition-spec.md, Iteration 8g):
 *
 *   1. `PATCH /api/comp/pilot` — after the user saves their pilot
 *      profile, in ALL competitions. Closed comps are included deliberately:
 *      a link is a statement about identity, not a competition mutation (it
 *      never touches scores), and the "My Flights" competition-flights
 *      list is mostly about historical comps — a pilot who signs up
 *      after the season must still be able to claim their record.
 *   2. The upload path (roster-entry.ts) — before a fresh comp_pilot row is
 *      made, in the SAME comp, so the pilot's own entry is used instead of a
 *      duplicate.
 *
 * In this order:
 *   1. The email the organiser entered. This match confirms the link, and
 *      takes the entry over from an account whose link is not confirmed
 *      (worker-kit's entry-links.ts, which auth-api applies at sign-in).
 *   2. The federation IDs. Only an entry nobody is linked to, and only when
 *      `resolvePilotId` asked about that entry names this account: an ID two
 *      accounts hold, or an entry whose IDs name two accounts, links nobody.
 *      This link is not confirmed.
 *
 * Name-only matches are intentionally excluded — same rationale as the
 * resolver: two people can share a name. The admin will still need to
 * fix up name-only pre-registrations by hand.
 */

import {
  emailLinkSentence,
  entriesByEmail,
  linkEntry,
  noOtherEntrySql,
  notUnlinkedSql,
  type EntryLink,
} from "@glidecomp/worker-kit/entry-links";
import { mapWithConcurrency } from "./lib/concurrency";
import { resolvePilotId } from "./pilot-resolver";

/** How many entries are asked about at once. */
const RESOLVE_CONCURRENCY = 10;

/** An entry that matches the account, and by what. */
export interface EntryMatch extends EntryLink {
  matched_by: IdField | "email";
}

interface PilotIdentity {
  civl_id: string | null;
  safa_id: string | null;
  ushpa_id: string | null;
  bhpa_id: string | null;
  dhv_id: string | null;
  ffvl_id: string | null;
  fai_id: string | null;
  email: string | null;
}

/** The national and federation IDs a pilot and a roster entry both carry. */
export const ID_FIELDS = [
  "civl_id",
  "safa_id",
  "ushpa_id",
  "bhpa_id",
  "dhv_id",
  "ffvl_id",
  "fai_id",
] as const;

type IdField = (typeof ID_FIELDS)[number];

/**
 * Look up a pilot's identity fields (the ones used for matching) in one
 * query. Email comes via the user table join.
 */
async function loadPilotIdentity(
  db: D1Database,
  pilotId: number
): Promise<PilotIdentity | null> {
  return db
    .prepare(
      `SELECT p.civl_id, p.safa_id, p.ushpa_id, p.bhpa_id,
              p.dhv_id, p.ffvl_id, p.fai_id, u.email
       FROM pilot p
       LEFT JOIN "user" u ON p.user_id = u.id
       WHERE p.pilot_id = ?`
    )
    .bind(pilotId)
    .first<PilotIdentity>();
}

/**
 * The entries the account may be linked to, by the order and the rules at the
 * top of this file. READ-ONLY: `linkEntry()` makes the link.
 *
 * @param scope
 *   - `"all-comps"`: search every competition, closed ones included
 *     (see the header note). Used by profile updates.
 *   - `{ comp_id }`: search only within the given competition. Used by
 *     the upload path so we scope to the comp being uploaded to.
 */
export async function entriesToLink(
  db: D1Database,
  pilotId: number,
  scope: "all-comps" | { comp_id: number }
): Promise<EntryMatch[]> {
  const identity = await loadPilotIdentity(db, pilotId);
  if (!identity) return [];
  const compId = scope === "all-comps" ? undefined : scope.comp_id;

  const byEmail: EntryMatch[] = identity.email
    ? (await entriesByEmail(db, { pilot_id: pilotId, email: identity.email }, compId)).map(
        (link) => ({ ...link, matched_by: "email" as const })
      )
    : [];

  const held = ID_FIELDS.filter((f) => identity[f] !== null);
  if (held.length === 0) return byEmail;

  const candidates = await db
    .prepare(
      `SELECT cp.comp_pilot_id, cp.comp_id, cp.registered_pilot_name, cp.registered_pilot_email,
              ${ID_FIELDS.map((f) => `cp.registered_pilot_${f}`).join(", ")}
       FROM comp_pilot cp
       WHERE cp.pilot_id IS NULL
         AND (${held.map((f, i) => `cp.registered_pilot_${f} = ?${i + 2}`).join(" OR ")})
         AND ${notUnlinkedSql("?1")}
         AND ${noOtherEntrySql("?1")}
         ${compId === undefined ? "" : `AND cp.comp_id = ?${held.length + 2}`}
       ORDER BY cp.comp_pilot_id`
    )
    .bind(pilotId, ...held.map((f) => identity[f]), ...(compId === undefined ? [] : [compId]))
    .all<
      { comp_pilot_id: number; comp_id: number; registered_pilot_name: string } & {
        registered_pilot_email: string | null;
      } & Record<`registered_pilot_${IdField}`, string | null>
    >();

  const emailed = new Set(byEmail.map((link) => link.comp_pilot_id));
  const byId = await mapWithConcurrency(
    candidates.results.filter((row) => !emailed.has(row.comp_pilot_id)),
    RESOLVE_CONCURRENCY,
    async (row): Promise<EntryMatch | null> => {
      const { pilot_id, matched_by } = await resolvePilotId(db, {
        email: row.registered_pilot_email,
        ...Object.fromEntries(ID_FIELDS.map((f) => [f, row[`registered_pilot_${f}`]])),
      });
      if (pilot_id !== pilotId || matched_by === null || matched_by === "email") return null;
      return {
        comp_pilot_id: row.comp_pilot_id,
        comp_id: row.comp_id,
        registered_pilot_name: row.registered_pilot_name,
        linked_to: null,
        basis: null,
        matched_by,
      };
    }
  );
  return [...byEmail, ...byId.filter((link) => link !== null)];
}

/**
 * Link every entry `entriesToLink()` finds, at most one per competition (the
 * database allows no more), and return those that were linked so the caller
 * can write audit entries.
 */
export async function linkExistingRegistrations(
  db: D1Database,
  pilotId: number,
  scope: "all-comps" | { comp_id: number }
): Promise<EntryMatch[]> {
  const linked: EntryMatch[] = [];
  const done = new Set<number>();
  for (const link of await entriesToLink(db, pilotId, scope)) {
    if (done.has(link.comp_id)) continue;
    if (!(await linkEntry(db, pilotId, link))) continue;
    done.add(link.comp_id);
    linked.push(link);
  }
  return linked;
}

/** The audit line for a link, whichever way it was made. `when` as in
 * `emailLinkSentence()`. */
export function linkSentence(link: EntryMatch, pilotId: number, when = ""): string {
  if (link.matched_by === "email") return emailLinkSentence(link, pilotId, when);
  const how = `matched by ${PILOT_IDENTIFIER_LABELS[link.matched_by]}${when ? ` ${when}` : ""}`;
  return (
    `Linked pre-registered pilot "${link.registered_pilot_name}" to GlideComp account ` +
    `(${how}, not confirmed)`
  );
}

/**
 * The entries on one competition's roster that are this account's: the one
 * already linked to it, or unclaimed ones that carry exactly its IDs or its
 * address. READ-ONLY, for a caller that wants to PROPOSE the pilot to somebody
 * (track-logger.ts) and must leave no trace if they say no.
 *
 * Never a name, for the reason at the top of this file. Returns every match:
 * a pilot entered in two classes has two, and which one is meant is not for
 * this function to guess.
 */
export async function findRegistrationsOfPilot(
  db: D1Database,
  pilotId: number,
  compId: number
): Promise<{ comp_pilot_id: number; registered_pilot_name: string; pilot_class: string }[]> {
  const identity = await loadPilotIdentity(db, pilotId);
  if (!identity) return [];

  const conditions: string[] = [];
  const bindings: unknown[] = [compId, pilotId];
  for (const field of ID_FIELDS) {
    const value = identity[field];
    if (value === null) continue;
    bindings.push(value);
    conditions.push(`registered_pilot_${field} = ?${bindings.length}`);
  }
  if (identity.email) {
    bindings.push(identity.email);
    conditions.push(`registered_pilot_email = ?${bindings.length} COLLATE NOCASE`);
  }
  const unclaimed =
    conditions.length > 0
      ? `OR (pilot_id IS NULL AND ${notUnlinkedSql("?2")} AND (${conditions.join(" OR ")}))`
      : "";

  const rows = await db
    .prepare(
      `SELECT comp_pilot_id, registered_pilot_name, pilot_class
       FROM comp_pilot cp
       WHERE comp_id = ?1 AND (pilot_id = ?2 ${unclaimed})
       ORDER BY comp_pilot_id`
    )
    .bind(...bindings)
    .all<{ comp_pilot_id: number; registered_pilot_name: string; pilot_class: string }>();
  return rows.results;
}

/**
 * The identifier kinds a person can be asked to type to name themselves.
 *
 * Same vocabulary and same priority as the linker above, so the two never
 * drift. `name` is deliberately absent and must stay absent: two people share
 * a name, which is why neither the linker nor the resolver will auto-link on
 * one, and an anonymous caller has strictly less standing than either.
 */
export const PILOT_IDENTIFIER_KINDS = [...ID_FIELDS, "email"] as const;

export type PilotIdentifierKind = (typeof PILOT_IDENTIFIER_KINDS)[number];

export function isPilotIdentifierKind(v: string): v is PilotIdentifierKind {
  return (PILOT_IDENTIFIER_KINDS as readonly string[]).includes(v);
}

/** How each kind reads in a sentence a human is going to be shown. */
export const PILOT_IDENTIFIER_LABELS: Record<PilotIdentifierKind, string> = {
  civl_id: "CIVL ID",
  safa_id: "SAFA ID",
  ushpa_id: "USHPA ID",
  bhpa_id: "BHPA ID",
  dhv_id: "DHV ID",
  ffvl_id: "FFVL ID",
  fai_id: "FAI ID",
  email: "email address",
};

export interface CompPilotMatch {
  comp_pilot_id: number;
  registered_pilot_name: string;
  pilot_class: string;
  /** Set once the registration has been claimed by a GlideComp account. */
  pilot_id: number | null;
  /** Where to write to this pilot, preferring what the organiser registered
   * over the account address. Null when neither exists. */
  notify_email: string | null;
}

/**
 * Find the registrations in ONE competition that answer to a single typed
 * identifier — the question "who on this comp's roster is this?".
 *
 * Deliberately NOT the linker's query, though it shares its vocabulary:
 *
 *   - the linker reads only `registered_pilot_*` and only on rows nobody has
 *     claimed yet, because its job is to claim them. This has to see claimed
 *     rows too: a pilot who has an account but is at launch with no session
 *     must still be able to submit.
 *   - so it also has to look at the linked account's own identity, because
 *     once a row is claimed the ids may live on `pilot`/`user` rather than on
 *     the registration the organiser typed.
 *
 * Comparison is case-insensitive. A person typing their own email address at
 * the end of a flying day will get the case wrong, and a match that fails on
 * capitalisation reads to them as "the organiser never registered me".
 *
 * Returns every match. Deciding what to do with none, one, or several is the
 * caller's — an ambiguous roster is a thing to report, never to guess at.
 */
export async function findCompPilotsByIdentifier(
  db: D1Database,
  compId: number,
  kind: PilotIdentifierKind,
  value: string
): Promise<CompPilotMatch[]> {
  const trimmed = value.trim();
  if (trimmed === "") return [];

  // The column name comes from the ID_FIELDS whitelist via the kind union,
  // never from the request, so it cannot carry an injection.
  const condition =
    kind === "email"
      ? `(cp.registered_pilot_email = ?2 COLLATE NOCASE OR u.email = ?2 COLLATE NOCASE)`
      : `(cp.registered_pilot_${kind} = ?2 COLLATE NOCASE OR p.${kind} = ?2 COLLATE NOCASE)`;

  const rows = await db
    .prepare(
      `SELECT cp.comp_pilot_id, cp.registered_pilot_name, cp.pilot_class,
              cp.pilot_id, cp.registered_pilot_email, u.email AS account_email
       FROM comp_pilot cp
       LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id
       LEFT JOIN "user" u ON u.id = p.user_id
       WHERE cp.comp_id = ?1 AND ${condition}`
    )
    .bind(compId, trimmed)
    .all<{
      comp_pilot_id: number;
      registered_pilot_name: string;
      pilot_class: string;
      pilot_id: number | null;
      registered_pilot_email: string | null;
      account_email: string | null;
    }>();

  return rows.results.map((r) => ({
    comp_pilot_id: r.comp_pilot_id,
    registered_pilot_name: r.registered_pilot_name,
    pilot_class: r.pilot_class,
    pilot_id: r.pilot_id,
    notify_email: r.registered_pilot_email ?? r.account_email ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Names may propose, never dispose
// ---------------------------------------------------------------------------

/**
 * How alike two pilot names look. Higher is more alike; 0 is "nothing".
 *
 * READ THIS BEFORE USING IT. Everything else in this file refuses to match on
 * names, and that refusal is correct: two people share a name, so a name is
 * never proof of identity. This function does NOT change that rule. It exists
 * only to ORDER a list that a human is about to choose from — the pilot's own
 * likely registration first, so they are not scrolling a roster of two hundred
 * looking for themselves.
 *
 * Nothing may branch on it. The decision of whether to ASK at all is "does the
 * comp have an unclaimed registration", which involves no names whatsoever
 * (see `findUnclaimedRegistrations`). If you find yourself writing
 * `if (nameAffinity(a, b) > n)` to link, claim, or skip something, that is the
 * bug this comment is here to prevent.
 *
 *   2 — the same words in some order ("SMITH, Jane" / "jane smith" / "Müller")
 *   1 — same last word, and one first name is the other's initial ("J Smith")
 *   0 — anything else
 */
export function nameAffinity(a: string, b: string): 0 | 1 | 2 {
  const at = nameTokens(a);
  const bt = nameTokens(b);
  if (at.length === 0 || bt.length === 0) return 0;

  if (at.length === bt.length && at.every((t, i) => t === bt[i])) return 2;

  // Surname plus an initial. Compare the ORIGINAL order for this one — the
  // sorted form has already lost which token was the family name.
  const ao = nameTokensOrdered(a);
  const bo = nameTokensOrdered(b);
  if (ao.length >= 2 && bo.length >= 2) {
    const sameLast = ao[ao.length - 1] === bo[bo.length - 1];
    const initialOf = (x: string, y: string) => x.length === 1 && y.startsWith(x);
    if (sameLast && (initialOf(ao[0], bo[0]) || initialOf(bo[0], ao[0]))) return 1;
  }
  return 0;
}

/** Casefolded, de-accented, punctuation-free words, in their original order. */
function nameTokensOrdered(name: string): string[] {
  return name
    .normalize("NFD")
    // Strip combining marks so "Müller" and "Muller" are the same word. A
    // roster imported from a spreadsheet loses accents constantly.
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** The same words, sorted, so "SMITH, Jane" and "Jane Smith" agree. */
function nameTokens(name: string): string[] {
  return nameTokensOrdered(name).sort();
}

/** A registration nobody has claimed yet — someone the pilot might be. */
export interface UnclaimedRegistration {
  comp_pilot_id: number;
  registered_pilot_name: string;
  pilot_class: string;
  registered_pilot_email: string | null;
}

/**
 * Every registration in this comp that no account has claimed, without the
 * ones an organiser has unlinked this account from: those are not its to pick
 * (worker-kit's entry-links.ts).
 *
 * This is what makes the duplicate impossible: if the answer is non-empty, the
 * upload route asks the pilot which of these they are rather than guessing.
 * Deliberately NOT filtered by name — filtering here would mean a pilot whose
 * organiser spelled them "Mick" instead of "Michael" silently gets the
 * duplicate again, which is the whole bug.
 */
export async function findUnclaimedRegistrations(
  db: D1Database,
  compId: number,
  /** Null for an account that has no `pilot` row yet. */
  pilotId: number | null
): Promise<UnclaimedRegistration[]> {
  const rows = await db
    .prepare(
      `SELECT cp.comp_pilot_id, cp.registered_pilot_name, cp.pilot_class,
              cp.registered_pilot_email
       FROM comp_pilot cp
       WHERE cp.comp_id = ?1 AND cp.pilot_id IS NULL AND ${notUnlinkedSql("?2")}
       ORDER BY cp.registered_pilot_name`
    )
    .bind(compId, pilotId)
    .all<UnclaimedRegistration>();
  return rows.results;
}

/** Most-likely-you first, then alphabetical. Ordering only — see nameAffinity. */
export function orderByLikelihood<T extends { registered_pilot_name: string }>(
  rows: T[],
  accountName: string
): T[] {
  return [...rows].sort(
    (a, b) =>
      nameAffinity(b.registered_pilot_name, accountName) -
        nameAffinity(a.registered_pilot_name, accountName) ||
      a.registered_pilot_name.localeCompare(b.registered_pilot_name)
  );
}
